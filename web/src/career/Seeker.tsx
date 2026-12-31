import { useEffect, useRef, useState } from 'react'
import { readDocument, samples, type ClerkReply } from '../ask'
import { Chips, Drop, safeUrl, useTask } from '../parts'
import type { Desk } from '../Room'
import { readFile, talent, type Cv, type Gap, type Jd, type Job, type Tailored, type User } from './talent'

export const DOCS = '.pdf,.docx,.txt,.md'
const COUNTRIES: [string, string][] = [
  ['ie', 'Ireland'], ['in', 'India'], ['gb', 'United Kingdom'], ['us', 'United States'], ['au', 'Australia'], ['at', 'Austria'], ['br', 'Brazil'],
  ['ca', 'Canada'], ['fr', 'France'], ['de', 'Germany'], ['it', 'Italy'], ['mx', 'Mexico'], ['nl', 'Netherlands'], ['nz', 'New Zealand'],
  ['pl', 'Poland'], ['ru', 'Russia'], ['sg', 'Singapore'], ['za', 'South Africa'],
]
const keyOf = (j: Job) => `${j.source}:${j.id}`
/** A new Irish search can cost the Talent platform about 44 of its 5,000 free monthly page fetches. */
const SEARCHES_A_DAY = 6
function spendSearch(search: string) {
  const today = new Date().toDateString()
  let spent = { day: today, done: [] as string[] }
  try {
    const saved = JSON.parse(localStorage.getItem('fetchville-searches') ?? 'null')
    if (saved?.day === today && Array.isArray(saved.done)) spent = saved
  } catch {} // unreadable: start again
  if (spent.done.includes(search)) return // repeats are cached there, so they are free
  if (spent.done.length >= SEARCHES_A_DAY) throw new Error(`That's ${SEARCHES_A_DAY} new searches today, which is the limit here. Your earlier searches still work.`)
  localStorage.setItem('fetchville-searches', JSON.stringify({ day: today, done: [...spent.done, search] }))
}
const NEED_CV = 'I need your CV for that. Add it here first, then ask me again.'

export function useSeeker(user: User, setDesk: (id: string | null) => void) {
  const [cv, setCv] = useState<{ name: string; cv: Cv } | null>(null)
  const [fresh, setFresh] = useState<{ name: string; cv: Cv } | null>(null)
  const [form, setForm] = useState({ query: '', location: '', country: 'ie', match: false })
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [quota, setQuota] = useState<number | null>(null)
  const [mine, setMine] = useState<{ liked: Job[]; applied: Job[] } | null>(null)
  const [marked, setMarked] = useState<Record<string, 'liked' | 'applied'>>({})
  const [role, setRole] = useState<{ title: string; jd: Jd } | null>(null)
  const [gap, setGap] = useState<Gap | null>(null)
  const [tailored, setTailored] = useState<Tailored | null>(null)
  const adverts = useRef(new Map<string, Jd>())
  const oldCv = useTask()
  const cvTask = useTask()
  const jobTask = useTask()
  const fitTask = useTask()
  const mineTask = useTask()

  useEffect(() => {
    oldCv.run('Looking for your CV', talent.resume).then((r) => r?.parsed_resume && setCv({ name: r.resume_filename ?? 'Your CV', cv: r.parsed_resume }))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const readCv = (source: File | string) =>
    cvTask.run('Reading your CV', async () => {
      const read = await readFile<Cv>('resume', source)
      setFresh({ name: source instanceof File ? source.name : 'Pasted CV', cv: read })
    })
  const saveCv = () =>
    cvTask.run('Saving your CV', async () => {
      const saved = await talent.saveResume(fresh!.name, fresh!.cv)
      setCv({ name: saved.resume_filename, cv: saved.parsed_resume })
      setFresh(null)
      setGap(null)
      setTailored(null)
    })

  function find(next: typeof form) {
    setForm(next)
    setDesk('jobs')
    return jobTask.run(next.match ? 'Finding jobs and scoring each one against your CV. This can take half a minute' : 'Searching job boards', async () => {
      spendSearch([next.query, next.location, next.country].join('|').toLowerCase())
      setJobs(null)
      if (next.match) {
        const found = await talent.matches(next.query, next.location, next.country)
        setJobs(found.results)
        setQuota(found.quota_remaining_today)
      } else setJobs((await talent.search(next.query, next.location, next.country, user)).results)
    })
  }

  async function advert(job: Job): Promise<Jd> {
    const known = adverts.current.get(keyOf(job))
    if (known) return known
    const text = `${job.title ?? ''}\n\n${job.description ?? ''}`
    if (text.length < 120) throw new Error('This advert has no description to compare with. Open it and paste the text here instead.')
    // The hub reads adverts, which leaves the visitor's hourly AI allowance there for fit checks and tailoring
    const jd = await readDocument<Jd>('jd', text)
    adverts.current.set(keyOf(job), jd)
    return jd
  }
  function check(title: string, getJd: () => Promise<Jd>, tailor = false) {
    if (!cv) return setDesk('resume')
    setDesk('fit')
    setGap(null)
    setTailored(null)
    setRole(null)
    fitTask.run('Comparing the job with your CV', async () => {
      const jd = await getJd()
      setRole({ title: title || jd.job_title, jd })
      setGap(await talent.gap(jd, cv.cv))
      if (tailor) setTailored(await talent.tailor(jd, cv.cv))
    })
  }
  const checkJob = (job: Job, tailor = false) => check([job.title, job.company].filter(Boolean).join(', '), () => advert(job), tailor)

  const loadMine = () => mineTask.run('Opening your folder', async () => setMine(await talent.myJobs(user)))
  const mark = (job: Job, how: 'liked' | 'applied') =>
    jobTask.run('', async () => {
      await talent.mark(user, how, job)
      setMarked((m) => ({ ...m, [keyOf(job)]: how }))
      setMine(null)
    })
  const download = (format: 'pdf' | 'docx') =>
    fitTask.run('Preparing the file', async () => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await talent.download(tailored!.tailored_resume!, format))
      link.download = `tailored-cv.${format}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
    })

  function act(reply: ClerkReply): string {
    const a = reply.args ?? {}
    if (reply.action === 'open_desk') {
      setDesk(String(a.desk))
      return ''
    }
    if (reply.action === 'find_jobs') {
      const match = a.match_cv === true
      if (match && !cv) {
        setDesk('resume')
        return NEED_CV
      }
      const next = { query: String(a.query), location: String(a.location ?? ''), country: String(a.country ?? form.country), match }
      find(next)
      return `Looking for ${next.query} jobs${next.location ? ` in ${next.location}` : ''}${match ? ', scored against your CV' : ''}.`
    }
    if (reply.action === 'check_fit' || reply.action === 'tailor_cv') {
      const job = jobs?.[Number(a.job) - 1]
      if (!job) return 'Search for jobs first, then tell me which one.'
      checkJob(job, reply.action === 'tailor_cv')
      return cv ? `Comparing ${job.title} with your CV.` : NEED_CV
    }
    return reply.say ?? ''
  }

  const jobCard = (job: Job, number?: number) => (
    <li key={keyOf(job)} className="job">
      <div className="top">
        <h3>
          {number && <span className="number">{number}</span>}
          {job.title ?? 'Untitled job'}
        </h3>
        {job.match_percentage != null && <span className="score">{job.match_percentage}%</span>}
      </div>
      <p className="where">{[job.company, job.location, job.posted_at].filter(Boolean).join(', ')}</p>
      {job.match_reason && <p>{job.match_reason}</p>}
      <div className="row">
        {safeUrl(job.url) && (
          <a href={safeUrl(job.url)} target="_blank" rel="noreferrer nofollow">
            Open advert
          </a>
        )}
        {number && (
          <>
            <button className="link" disabled={fitTask.busy} onClick={() => checkJob(job)}>
              Check my fit
            </button>
            <button className="link" disabled={!!marked[keyOf(job)]} onClick={() => mark(job, 'liked')}>
              {marked[keyOf(job)] ? 'Saved' : 'Save'}
            </button>
            <button className="link" disabled={marked[keyOf(job)] === 'applied'} onClick={() => mark(job, 'applied')}>
              {marked[keyOf(job)] === 'applied' ? 'Marked as applied' : 'I applied'}
            </button>
          </>
        )}
      </div>
    </li>
  )

  const shown = fresh ?? cv
  const desks: Desk[] = [
    {
      id: 'resume',
      name: 'CV desk',
      kind: 'desk',
      about: cv ? `${cv.name} is on file. View or replace it.` : 'Upload your CV so I can match jobs to it.',
      content: (
        <div className="stack">
          <Drop label={shown ? 'Upload a different CV' : 'Upload your CV'} accept={DOCS} paste="Paste it instead" disabled={cvTask.busy} onFiles={([f]) => readCv(f)}>
            {!shown && (
              <button className="plain" disabled={cvTask.busy} onClick={() => cvTask.run('Fetching the example', async () => setFresh({ name: 'Sample CV', cv: (await samples()).resume }))}>
                Try a sample CV
              </button>
            )}
          </Drop>
          <p className="care">
            PDF, Word or text, up to 5 MB. The AI Talent Intelligence Platform reads it with Google Gemini and saves it to your own session. If that fails, Groq or Cloudflare AI reads it.
          </p>
          {oldCv.status}
          {cvTask.status}
          {shown && (
            <article className="sheet">
              <h3>{shown.cv.name}</h3>
              <p className="where">{fresh ? 'Not saved yet. Does this look right?' : `On file: ${shown.name}`}</p>
              {fresh && (
                <div className="row">
                  <button className="main" disabled={cvTask.busy} onClick={saveCv}>
                    Save this CV
                  </button>
                  <button className="plain" onClick={() => setFresh(null)}>
                    Discard
                  </button>
                </div>
              )}
              <h4>Skills</h4>
              <Chips items={shown.cv.normalized_skills ?? shown.cv.raw_skills} />
              {!!shown.cv.experience?.length && <h4>Experience</h4>}
              {shown.cv.experience?.map((e, i) => (
                <p key={i}>
                  <strong>{e.job_title}</strong>
                  {e.company && `, ${e.company}`} <span className="where">{e.duration}</span>
                </p>
              ))}
            </article>
          )}
          {cv && !fresh && (
            <button className="main" onClick={() => setDesk('jobs')}>
              Find jobs for this CV
            </button>
          )}
        </div>
      ),
    },
    {
      id: 'jobs',
      name: 'Job board',
      kind: 'board',
      about: 'Search real openings, and score them against your CV.',
      content: (
        <div className="stack">
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault()
              find(form)
            }}
          >
            <label>
              Job or skill
              <input required value={form.query} maxLength={100} placeholder="Data analyst" onChange={(e) => setForm({ ...form, query: e.target.value })} />
            </label>
            <div className="pair">
              <label>
                Place
                <input value={form.location} maxLength={80} placeholder="Dublin" onChange={(e) => setForm({ ...form, location: e.target.value })} />
              </label>
              <label>
                Country
                <select value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })}>
                  {COUNTRIES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="tick">
              <input type="checkbox" checked={form.match && !!cv} disabled={!cv} onChange={(e) => setForm({ ...form, match: e.target.checked })} />
              Score each job against my CV {!cv && '(add your CV first)'}
            </label>
            <button className="main" disabled={jobTask.busy}>
              Search
            </button>
          </form>
          <p className="care">Or just tell the clerk below what you're after. Once there are jobs up, try "am I a fit for number 2?"</p>
          {jobTask.status}
          {jobs?.length === 0 && <p>Nothing came up. Try a broader title or a bigger city.</p>}
          {!!jobs?.length && <ol className="jobs">{jobs.slice(0, 20).map((j, i) => jobCard(j, i + 1))}</ol>}
          {quota !== null && form.match && <p className="care">{quota} CV scores left today.</p>}
        </div>
      ),
    },
    {
      id: 'fit',
      name: 'Fitting room',
      kind: 'mirror',
      about: 'Bring a job description: see how you fit, what is missing, and get a tailored CV.',
      content: (
        <div className="stack">
          {cv ? (
            <Drop label="Upload a job description" accept={DOCS} paste="Paste it instead" disabled={fitTask.busy} onFiles={([f]) => check('', () => readFile<Jd>('jd', f))} />
          ) : (
            <div className="row">
              <p>I need your CV before I can compare it with a job.</p>
              <button className="main" onClick={() => setDesk('resume')}>
                Go to the CV desk
              </button>
            </div>
          )}
          {fitTask.status}
          {role && gap && (
            <article className="sheet">
              <div className="top">
                <h3>{role.title}</h3>
                {gap.role_readiness_score != null && <span className="score">{Math.round(gap.role_readiness_score)}% ready</span>}
              </div>
              <p className="where">
                {gap.current_fit && `Fit: ${gap.current_fit}. `}
                {gap.eligibility.meets_experience === true && 'You meet the experience asked for.'}
                {gap.eligibility.meets_experience === false && 'It asks for more experience than your CV shows.'}
              </p>
              {!!gap.qualification_gaps.matched_skills?.length && <h4>You have</h4>}
              <Chips tone="good" items={gap.qualification_gaps.matched_skills} />
              {!!gap.qualification_gaps.missing_required_skills?.length && <h4>Missing from your CV</h4>}
              <Chips tone="bad" items={gap.qualification_gaps.missing_required_skills} />
              <Advice title="Learn next" items={gap.recommended_actions.learning_focus} />
              <Advice title="Improve your CV" items={gap.recommended_actions.resume_improvements} />
              {!tailored && (
                <button className="main" disabled={fitTask.busy} onClick={() => fitTask.run('Tailoring your CV', async () => setTailored(await talent.tailor(role.jd, cv!.cv)))}>
                  Tailor my CV for this job
                </button>
              )}
            </article>
          )}
          {tailored && (
            <article className="sheet">
              <h3>Your tailored CV</h3>
              {tailored.tailored_resume ? (
                <>
                  <div className="row">
                    <button className="main" disabled={fitTask.busy} onClick={() => download('docx')}>
                      Download Word
                    </button>
                    <button className="main" disabled={fitTask.busy} onClick={() => download('pdf')}>
                      Download PDF
                    </button>
                  </div>
                  <Advice title="What changed" items={tailored.summary_of_changes} />
                  <pre>{tailored.tailored_resume_text}</pre>
                </>
              ) : (
                <p>The tailoring desk is out of free AI calls for now. Try again later.</p>
              )}
            </article>
          )}
        </div>
      ),
    },
    {
      id: 'saved',
      name: 'My jobs',
      kind: 'cabinet',
      about: 'Jobs you saved or applied to.',
      content: (
        <div className="stack">
          <button className="plain" disabled={mineTask.busy} onClick={loadMine}>
            {mine ? 'Refresh' : 'Open my folder'}
          </button>
          {mineTask.status}
          {mine && (
            <>
              <h3>Saved</h3>
              {mine.liked.length ? <ul className="jobs">{mine.liked.map((j) => jobCard(j))}</ul> : <p>Nothing saved yet. Use Save on the job board.</p>}
              <h3>Applied</h3>
              {mine.applied.length ? <ul className="jobs">{mine.applied.map((j) => jobCard(j))}</ul> : <p>No applications marked yet.</p>}
            </>
          )}
        </div>
      ),
    },
  ]
  const board = (jobs ?? []).slice(0, 20).map((j) => [j.title, j.company, j.location].filter(Boolean).join(', '))
  return { desks, act, board, hasCv: !!cv }
}

export function Advice({ title, items }: { title: string; items?: unknown[] }) {
  const lines = (items ?? []).map((i) => (typeof i === 'string' ? i : i && typeof i === 'object' ? Object.values(i).filter((v) => typeof v === 'string').join(': ') : '')).filter(Boolean)
  if (!lines.length) return null
  return (
    <>
      <h4>{title}</h4>
      <ul className="plainlist">
        {lines.slice(0, 8).map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </>
  )
}
