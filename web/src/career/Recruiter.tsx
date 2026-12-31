import { useState } from 'react'
import { type ClerkReply } from '../ask'
import { Chips, Drop, useTask } from '../parts'
import type { Desk } from '../Room'
import { DOCS } from './Seeker'
import { readFile, talent, type Cv, type Jd, type Note, type Ranked, type Ranking, type Run } from './talent'

interface Entry {
  key: number
  file: string
  cv?: Cv
  error?: string
}
const MOST = 10
let counter = 0

export function useRecruiter(setDesk: (id: string | null) => void) {
  const [jd, setJd] = useState<Jd | null>(null)
  const [people, setPeople] = useState<Entry[]>([])
  const [ranking, setRanking] = useState<Ranking | null>(null)
  const [degreeSkipped, setDegreeSkipped] = useState(false)
  const [saved, setSaved] = useState(false)
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [run, setRun] = useState<(Run & { candidates: Ranked[] }) | null>(null)
  const roleTask = useTask()
  const peopleTask = useTask()
  const rankTask = useTask()
  const runTask = useTask()
  const ready = people.filter((p) => p.cv)

  const readRole = (source: File | string) =>
    roleTask.run('Reading the job description', async () => {
      setJd(await readFile<Jd>('jd', source))
      setRanking(null)
    })
  async function readPeople(sources: (File | string)[]) {
    const room = MOST - people.length
    const batch = sources.slice(0, room).map((source) => ({ source, entry: { key: ++counter, file: source instanceof File ? source.name : 'Pasted CV' } as Entry }))
    setPeople((all) => [...all, ...batch.map((b) => b.entry)])
    setRanking(null)
    // One at a time: the free AI models allow only so much a minute.
    for (const [i, { source, entry }] of batch.entries())
      await peopleTask.run(`Reading CV ${i + 1} of ${batch.length}`, async () => {
        const result: Partial<Entry> = await readFile<Cv>('resume', source).then((cv) => ({ cv }), (e: Error) => ({ error: e.message }))
        setPeople((all) => all.map((p) => (p.key === entry.key ? { ...p, ...result } : p)))
      })
    if (sources.length > room) peopleTask.setError(`Up to ${MOST} candidates at a time, so ${sources.length - room} were left out.`)
  }
  function rank(): string {
    if (!jd) {
      setDesk('role')
      return 'I need the job description first. Add it here.'
    }
    if (!ready.length) {
      setDesk('candidates')
      return 'Now I need some CVs to rank. Add them here.'
    }
    setDesk('ranking')
    rankTask.run(`Ranking ${ready.length} candidates`, async () => {
      const done = await talent.rank(jd, ready.map((p) => p.cv!))
      setRanking(done.ranking)
      setDegreeSkipped(done.degreeSkipped)
      setSaved(false)
    })
    return `Ranking ${ready.length} candidates for ${jd.job_title}.`
  }
  const loadRuns = () =>
    runTask.run('Opening the cabinet', async () => {
      setRun(null)
      setRuns(await talent.runs())
    })
  const openRun = (id: number) => runTask.run('Opening the shortlist', async () => setRun(await talent.run(id)))
  const save = () =>
    rankTask.run('Filing the shortlist. This can take up to a minute', async () => {
      const { run_id } = await talent.saveRanking(ranking!, ranking!.job_title ?? 'Shortlist')
      setSaved(true)
      setRuns(null)
      setRun(await talent.run(run_id))
      setDesk('shortlists')
    })
  const toggle = (p: Ranked) =>
    runTask.run('', async () => {
      await talent.shortlist(run!.id, p.candidate_id!, !p.is_shortlisted)
      setRun((r) => r && { ...r, candidates: r.candidates.map((c) => (c.candidate_id === p.candidate_id ? { ...c, is_shortlisted: !p.is_shortlisted } : c)) })
    })

  function act(reply: ClerkReply): string {
    // Going to an empty Ranking desk means "rank them", and the clerk sometimes picks that wording
    if (reply.action === 'rank_candidates' || (reply.args?.desk === 'ranking' && !ranking)) return rank()
    if (reply.action === 'open_desk') {
      setDesk(String(reply.args?.desk))
      if (reply.args?.desk === 'shortlists' && !runs) loadRuns()
      return ''
    }
    return reply.say ?? ''
  }
  function load(example: { jd: Jd; candidates: Cv[] }) {
    setJd(example.jd)
    setPeople(example.candidates.map((cv) => ({ key: ++counter, file: 'Made-up CV', cv })))
    setRanking(null)
  }

  const desks: Desk[] = [
    {
      id: 'role',
      name: 'Job description',
      kind: 'desk',
      about: jd ? `${jd.job_title} is loaded.` : 'Upload or paste the role you are hiring for.',
      content: (
        <div className="stack">
          <Drop label={jd ? 'Use a different one' : 'Upload the job description'} accept={DOCS} paste="Paste it instead" disabled={roleTask.busy} onFiles={([f]) => readRole(f)} />
          {roleTask.status}
          {jd && (
            <article className="sheet">
              <h3>{jd.job_title}</h3>
              {jd.experience_required && <p className="where">Experience: {jd.experience_required}</p>}
              {jd.education_required && <p className="where">Education: {jd.education_required}</p>}
              <h4>Must have</h4>
              <Chips items={jd.required_skills} />
              {!!jd.preferred_skills.length && <h4>Nice to have</h4>}
              <Chips items={jd.preferred_skills} />
              <button className="main" onClick={() => setDesk('candidates')}>
                Next: add candidates
              </button>
            </article>
          )}
        </div>
      ),
    },
    {
      id: 'candidates',
      name: 'Candidate CVs',
      kind: 'trays',
      about: ready.length ? `${ready.length} ready to rank.` : `Upload up to ${MOST} CVs.`,
      content: (
        <div className="stack">
          <Drop label="Upload CVs" many accept={DOCS} paste="Paste one instead" disabled={peopleTask.busy || people.length >= MOST} onFiles={readPeople} />
          <p className="care">
            PDF, Word or text, up to 5 MB each. The AI Talent Intelligence Platform reads them with Google Gemini and ranks them. If reading fails, Groq or Cloudflare AI does it. Only upload CVs you're
            allowed to share.
          </p>
          {peopleTask.status}
          {!!people.length && (
            <ul className="people">
              {people.map((p) => (
                <li key={p.key}>
                  <div>
                    <strong>{p.cv?.name ?? p.file}</strong>
                    <span className={p.error ? 'oops' : 'where'}>
                      {p.error ?? (p.cv ? `${p.cv.normalized_skills?.length ?? 0} skills, ${p.cv.experience?.length ?? 0} roles` : 'Waiting')}
                    </span>
                  </div>
                  <button
                    aria-label={`Remove ${p.cv?.name ?? p.file}`}
                    onClick={() => {
                      setPeople((all) => all.filter((x) => x.key !== p.key))
                      setRanking(null)
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!!ready.length && (
            <button className="main" disabled={peopleTask.busy} onClick={rank}>
              Rank {ready.length} {ready.length === 1 ? 'candidate' : 'candidates'}
            </button>
          )}
        </div>
      ),
    },
    {
      id: 'ranking',
      name: 'Ranking',
      kind: 'podium',
      about: 'Everyone scored against the role, with what they are missing.',
      content: (
        <div className="stack">
          <p className="where">
            {jd ? jd.job_title : 'No job description yet'}, {ready.length} {ready.length === 1 ? 'candidate' : 'candidates'}
          </p>
          <button className="main" disabled={rankTask.busy} onClick={rank}>
            {!jd ? 'Add the job description' : !ready.length ? 'Add candidates' : ranking ? 'Rank again' : 'Rank them now'}
          </button>
          {rankTask.status}
          {ranking && (
            <>
              <ol className="jobs">
                {ranking.results.map((p) => (
                  <Candidate key={p.rank} person={p} />
                ))}
              </ol>
              {!saved && (
                <button className="main" disabled={rankTask.busy} onClick={save}>
                  Save as a shortlist
                </button>
              )}
              <p className="care">
                Scores come from skills and experience in the CVs. Use them to decide who to read first, not who to reject.
                {degreeSkipped && ` The education requirement (${jd?.education_required}) could not be scored this time, so check it yourself.`}
              </p>
            </>
          )}
        </div>
      ),
    },
    {
      id: 'shortlists',
      name: 'Shortlists',
      kind: 'cabinet',
      about: 'Past rankings, who made the cut, and your notes.',
      content: (
        <div className="stack">
          <button className="plain" disabled={runTask.busy} onClick={loadRuns}>
            {run ? 'All shortlists' : runs ? 'Refresh' : 'Open the cabinet'}
          </button>
          {runTask.status}
          {!run && runs?.length === 0 && <p>No shortlists yet. Rank some candidates and save the result.</p>}
          {!run && !!runs?.length && (
            <ul className="menu">
              {runs.map((r) => (
                <li key={r.id}>
                  <button onClick={() => openRun(r.id)}>
                    <strong>{r.run_name || r.job_title}</strong>
                    <span>
                      {r.candidate_count} candidates, {new Date(r.created_at).toLocaleDateString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {run && (
            <>
              <h3>{run.job_title}</h3>
              <p className="care">Everyone starts on the shortlist. Remove the people you don't want to take further.</p>
              <ol className="jobs">
                {run.candidates.map((p) => (
                  <Candidate key={p.candidate_id} person={p}>
                    <button className="link" onClick={() => toggle(p)}>
                      {p.is_shortlisted ? 'Remove from shortlist' : 'Add to shortlist'}
                    </button>
                    <Notes candidate={p.candidate_id!} />
                  </Candidate>
                ))}
              </ol>
            </>
          )}
        </div>
      ),
    },
  ]
  return { desks, act, load, ready: !!jd && !!ready.length }
}

const tidy = (years: number) => Number(years.toFixed(1))

function Candidate({ person: p, children }: { person: Ranked; children?: React.ReactNode }) {
  const years = p.match_scores.experience?.years_experience
  return (
    <li className="job">
      <div className="top">
        <h3>
          <span className="number">{p.rank}</span>
          {p.candidate_name}
          {children && p.is_shortlisted && <small>Shortlisted</small>}
        </h3>
        <span className="score">{Math.round(p.overall_score)}%</span>
      </div>
      <p className="where">
        {p.is_eligible ? 'Meets the must-haves' : 'Missing a must-have'}
        {years != null && `, ${tidy(years)} years' experience`}
        {p.job_stability?.average_tenure_years != null && `, about ${tidy(p.job_stability.average_tenure_years)} years per job`}
      </p>
      {p.match_scores.education?.reason && p.match_scores.education.status !== 'not_specified' && <p>{p.match_scores.education.reason}</p>}
      {!!p.match_scores.skills?.missing?.length && <h4>Missing</h4>}
      <Chips tone="bad" items={p.match_scores.skills?.missing} limit={10} />
      <details>
        <summary>Skills that match ({p.match_scores.skills?.matched?.length ?? 0})</summary>
        <Chips tone="good" items={p.match_scores.skills?.matched} />
      </details>
      {children && <div className="row">{children}</div>}
    </li>
  )
}

function Notes({ candidate }: { candidate: number }) {
  const task = useTask()
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [text, setText] = useState('')
  if (!notes)
    return (
      <>
        <button className="link" disabled={task.busy} onClick={() => task.run('', async () => setNotes(await talent.notes(candidate)))}>
          Notes
        </button>
        {task.status}
      </>
    )
  return (
    <div className="notes">
      {notes.map((n) => (
        <p key={n.id}>{n.comment_text}</p>
      ))}
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault()
          task.run('Saving', async () => {
            const note = await talent.addNote(candidate, text.trim())
            setNotes([...notes, note])
            setText('')
          })
        }}
      >
        <input value={text} maxLength={500} aria-label="New note" placeholder="Add a note" onChange={(e) => setText(e.target.value)} />
        <button className="main" disabled={task.busy || !text.trim()}>
          Add
        </button>
      </form>
      {task.status}
    </div>
  )
}
