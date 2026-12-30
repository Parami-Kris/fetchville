import { useCallback, useEffect, useRef, useState } from 'react'
import { Answer } from './Answer'
import { HubError, ask, forget, upload, wake, type Turn, type Upload } from './ask'
import { HOUSES, describe, houseFor, type House, type HouseId } from './houses'
import { PLACES, Town } from './town'

interface Step {
  id: number
  house?: HouseId
  label: string
  state: 'running' | 'done' | 'failed'
  seconds?: number
}
interface Message {
  question: string
  steps: Step[]
  answer?: string
  failed?: boolean
  seconds?: number
}

const STARTERS = [
  'Compare the risk of TCS and Infosys. Which one dropped more this week?',
  'Which AI engineer jobs in Dublin fit my CV?',
  'Which NIFTY 50 stock fell the most today, and how risky is it?',
]
const isNight = () => {
  const hour = new Date().getHours()
  return hour < 7 || hour >= 18
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const town = useRef<Town | null>(null)
  const stop = useRef<AbortController | null>(null)
  const [view, setView] = useState({ scale: 0, x: 0, y: 0 })
  const [night, setNight] = useState(isNight)
  const [house, setHouse] = useState<House | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [file, setFile] = useState<Upload | null>(null)
  const [fileNote, setFileNote] = useState('')
  const [dragging, setDragging] = useState(false)
  const [waking, setWaking] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const [left, setLeft] = useState<number | null>(null)
  const busy = messages.length > 0 && messages.at(-1)!.answer === undefined
  const doing = messages.at(-1)?.steps.findLast((s) => s.state === 'running')?.label

  const openHouse = useCallback((id: HouseId, walk = true) => {
    setHouse(HOUSES.find((h) => h.id === id)!)
    if (walk) town.current?.visit(id)
  }, [])

  useEffect(() => {
    const t = new Town(
      canvas.current!,
      {
        onLayout: setView,
        onRunner: ({ x, y }) => bubble.current?.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`),
        onHouse: (id) => openHouse(id),
      },
      isNight(),
    )
    town.current = t
    return () => t.destroy()
  }, [openHouse])

  useEffect(() => {
    if (town.current) town.current.night = night
  }, [night])
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [messages])
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => {
    const slow = setTimeout(() => setWaking(true), 2500)
    const done = () => {
      clearTimeout(slow)
      setWaking(false)
    }
    wake().then(done, done)
    return () => clearTimeout(slow)
  }, [])
  // On phones the house card sits just above the question box, whose height changes.
  useEffect(() => {
    const form = composer.current!
    const measure = () => document.documentElement.style.setProperty('--composer', `${Math.round(innerHeight - form.getBoundingClientRect().top)}px`)
    const watch = new ResizeObserver(measure)
    watch.observe(form)
    addEventListener('resize', measure)
    return () => {
      watch.disconnect()
      removeEventListener('resize', measure)
    }
  }, [])

  async function addFile(chosen?: File) {
    if (!chosen || busy) return
    setFileNote(`Reading ${chosen.name}`)
    town.current?.visit('data')
    town.current?.setBusy('data', true)
    try {
      const added = await upload(chosen)
      if (file) forget(file.id)
      setFile(added)
      setFileNote('')
      setHouse(HOUSES.find((h) => h.id === 'data')!)
    } catch (error) {
      setFileNote(error instanceof HubError ? error.message : 'The upload did not go through. Try again.')
    } finally {
      town.current?.setBusy('data', false)
      if (picker.current) picker.current.value = ''
    }
  }
  function removeFile() {
    setFileNote('')
    if (file) forget(file.id)
    setFile(null)
  }

  async function send(question: string, only?: HouseId) {
    question = question.trim()
    if (question.length < 2 || busy) return
    const history: Turn[] = messages
      .filter((m) => m.answer && !m.failed)
      .slice(-3)
      .flatMap((m) => [
        { role: 'user', content: m.question },
        { role: 'assistant', content: m.answer!.slice(0, 1500) },
      ])
    const update = (change: (m: Message) => Message) => setMessages((all) => [...all.slice(0, -1), change(all.at(-1)!)])
    const open = new Map<number, HouseId | undefined>()
    setMessages((all) => [...all, { question, steps: [] }])
    setDraft('')
    setFileNote('')
    setHouse(null)
    const control = new AbortController()
    stop.current = control
    try {
      await ask(
        { question, history, house: only, data: file?.id },
        (e) => {
          if (e.type === 'start') setLeft(e.left)
          else if (e.type === 'tool_start') {
            const at = houseFor(e.tool)
            open.set(e.id, at)
            if (at) {
              town.current?.visit(at)
              town.current?.setBusy(at, true)
            }
            update((m) => ({ ...m, steps: [...m.steps, { id: e.id, house: at, label: describe(e.tool, e.args), state: 'running' }] }))
          } else if (e.type === 'tool_end') {
            const at = open.get(e.id)
            open.delete(e.id)
            if (at) town.current?.setBusy(at, false)
            update((m) => ({
              ...m,
              steps: m.steps.map((s) => (s.id === e.id ? { ...s, state: e.ok ? 'done' : 'failed', seconds: e.seconds } : s)),
            }))
          } else update((m) => ({ ...m, answer: e.text, failed: !e.ok, seconds: e.seconds }))
        },
        control.signal,
      )
    } catch (error) {
      if (error instanceof HubError && error.status === 410) setFile(null)
      const text = control.signal.aborted ? 'Stopped.' : error instanceof TypeError ? 'Cannot reach the hub. Check your connection.' : (error as Error).message
      update((m) => ({ ...m, answer: text, failed: true, steps: m.steps.map((s) => (s.state === 'running' ? { ...s, state: 'failed' } : s)) }))
    } finally {
      for (const at of open.values()) if (at) town.current?.setBusy(at, false)
      town.current?.goHome()
      input.current?.focus({ preventScroll: true })
    }
  }

  return (
    <main
      className={`app${night ? ' night' : ''}${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        addFile(e.dataTransfer.files[0])
      }}
    >
      <section className="town" aria-label="Town map">
        <header className="bar">
          <div className="title">
            <h1>Fetch Ville</h1>
            <p>One question. Every project.</p>
          </div>
          <button className="sky" onClick={() => setNight(!night)} aria-label={night ? 'Switch to day' : 'Switch to night'}>
            {night ? 'Day' : 'Night'}
          </button>
        </header>
        <div className="map">
        <canvas ref={canvas} aria-hidden="true" />
        {view.scale > 0 &&
          HOUSES.map((h) => {
            const b = PLACES[h.id]
            return (
              <button
                key={h.id}
                className={`sign ${h.id}`}
                aria-expanded={house?.id === h.id}
                style={{ left: view.x + (b.x + b.w / 2) * view.scale, top: view.y + (b.y - (h.id === 'data' ? 6 : 4)) * view.scale }}
                onClick={() => openHouse(h.id)}
              >
                {h.name}
              </button>
            )
          })}
        <div ref={bubble} className="follow" aria-hidden="true">
          {(doing || (busy && 'Hmm, let me think')) && <span className="bubble">{doing ?? 'Hmm, let me think'}</span>}
        </div>
        </div>
        {house && (
          <aside className={`card ${house.id}`} aria-label={house.name}>
            <button className="close" onClick={() => setHouse(null)} aria-label="Close">
              ×
            </button>
            <h2>{house.name}</h2>
            <p className="project">{house.id === 'data' && file ? file.name : house.project}</p>
            {house.id === 'data' && file ? (
              <ul className="tables">
                {file.tables.map((t) => (
                  <li key={t.name}>
                    <strong>
                      {t.name}, {t.rows.toLocaleString()} rows
                    </strong>
                    {t.columns.slice(0, 12).join(', ')}
                    {t.columns.length > 12 && ` and ${t.columns.length - 12} more`}
                  </li>
                ))}
              </ul>
            ) : (
              <>
                <p>{house.about}</p>
                <ul className="can">
                  {house.can.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </>
            )}
            {house.id === 'data' && (
              <>
                <button className="add" disabled={busy} onClick={() => picker.current?.click()}>
                  {file ? 'Use a different file' : 'Upload a file'}
                </button>
                <p className="care">
                  Files are kept in memory and forgotten after an idle hour or sooner. Column names, example values and results are sent to Groq and
                  Cloudflare AI, so don't upload anything private.
                </p>
              </>
            )}
            <div className="try">
              {(house.id === 'data' && file ? file.ask : house.ask).map((q) => (
                <button key={q} disabled={busy} onClick={() => send(q, house.id)}>
                  {q}
                </button>
              ))}
            </div>
          </aside>
        )}
      </section>

      <section className="chat" aria-label="Ask the hub">
        <div className="log" ref={log} data-scroll tabIndex={0} role="log" aria-live="polite">
          {messages.length === 0 ? (
            <div className="hello">
              <h2>Ask once. I'll run the errands.</h2>
              <p>I walk to the right houses, bring back real answers and show you every stop.</p>
              <div className="starters">
                {STARTERS.map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <article key={i}>
                <p className="question">{m.question}</p>
                {m.steps.length > 0 && (
                  <ol className="steps">
                    {m.steps.map((s) => (
                      <li key={s.id} className={`${s.state} ${s.house ?? ''}`}>
                        <span>{s.label}</span>
                        <small>{s.state === 'running' ? 'on it' : s.state === 'failed' ? 'no luck' : `${s.seconds}s`}</small>
                      </li>
                    ))}
                  </ol>
                )}
                {m.answer !== undefined ? (
                  <div className={m.failed ? 'answer failed' : 'answer'}>
                    <Answer text={m.answer} />
                  </div>
                ) : (
                  m.steps.every((s) => s.state !== 'running') && <p className="thinking">{waking ? 'Waking up' : 'Thinking it over'}</p>
                )}
              </article>
            ))
          )}
        </div>
        <form
          ref={composer}
          onSubmit={(e) => {
            e.preventDefault()
            send(draft)
          }}
        >
          <input ref={picker} type="file" hidden accept=".csv,.tsv,.txt,.db,.sqlite,.sqlite3" onChange={(e) => addFile(e.target.files?.[0])} />
          {waking && (
            <p className="file" role="status">
              The town is waking up. This can take a minute.
            </p>
          )}
          {fileNote && (
            <p className="file" role="status">
              {fileNote}
            </p>
          )}
          {file && (
            <p className="file">
              <span>{file.name}</span>
              <button type="button" onClick={removeFile} aria-label={`Remove ${file.name}`}>
                ×
              </button>
            </p>
          )}
          <button type="button" className="plus" disabled={busy} onClick={() => picker.current?.click()} aria-label="Upload a CSV or SQLite file">
            +
          </button>
          <textarea
            ref={input}
            value={draft}
            maxLength={400}
            rows={2}
            aria-label="Your question"
            placeholder={file ? 'Ask about your file' : 'Ask about stocks, jobs or your own data'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send(draft)
              }
            }}
          />
          {busy ? (
            <button type="button" className="go" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="go" disabled={draft.trim().length < 2}>
              Ask
            </button>
          )}
        </form>
        <p className="fine">
          {left === null ? 'Free to try, with a daily limit.' : `${left} question${left === 1 ? '' : 's'} left today.`} Uses a sample CV. Not
          investment advice.
        </p>
      </section>
    </main>
  )
}

