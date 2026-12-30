import { useEffect, useRef, useState, type RefObject } from 'react'
import { Answer } from './Answer'
import { HubError, ask, type Turn } from './ask'
import { HALL, describe, houseFor, type HouseId } from './houses'
import type { Town } from './town'
import { DATA_FILES, type FileDesk } from './useFile'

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
}
const STARTERS = [
  'Compare the risk of TCS and Infosys. Which one dropped more this week?',
  'Which AI engineer jobs in Dublin fit the sample CV?',
  'Which NIFTY 50 stock fell the most today, and how many guests have paid?',
]

interface Props {
  hidden: boolean
  onExit: () => void
  town: RefObject<Town | null>
  files: FileDesk
  waking: boolean
  /** What the runner says while on an errand; empty when idle. */
  onDoing: (text: string) => void
}

/** One question for every house: the runner visits each one and brings the answers back. */
export function Hall({ hidden, onExit, town, files, waking, onDoing }: Props) {
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const stop = useRef<AbortController | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [left, setLeft] = useState<number | null>(null)
  const busy = messages.length > 0 && messages.at(-1)!.answer === undefined
  const doing = messages.at(-1)?.steps.findLast((s) => s.state === 'running')?.label
  const exit = useRef(onExit)
  exit.current = onExit

  useEffect(() => void onDoing(busy ? (doing ?? 'Hmm, let me think') : ''), [busy, doing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [messages])
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => {
    if (hidden) return
    input.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && exit.current()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [hidden])

  async function send(question: string) {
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
    files.clearNote()
    const control = new AbortController()
    stop.current = control
    try {
      await ask(
        { question, history, data: files.file?.id },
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
            update((m) => ({ ...m, steps: m.steps.map((s) => (s.id === e.id ? { ...s, state: e.ok ? 'done' : 'failed', seconds: e.seconds } : s)) }))
          } else update((m) => ({ ...m, answer: e.text, failed: !e.ok }))
        },
        control.signal,
      )
    } catch (error) {
      if (error instanceof HubError && error.status === 410) files.expired()
      const text = control.signal.aborted ? 'Stopped.' : error instanceof TypeError ? 'Cannot reach the town. Check your connection.' : (error as Error).message
      update((m) => ({ ...m, answer: text, failed: true, steps: m.steps.map((s) => (s.state === 'running' ? { ...s, state: 'failed' } : s)) }))
    } finally {
      for (const at of open.values()) if (at) town.current?.setBusy(at, false)
      town.current?.goHome()
    }
  }

  return (
    <section className="hall" hidden={hidden} aria-label={HALL.name}>
      <div className="head">
        <h2>{HALL.name}</h2>
        <button className="exit" onClick={onExit}>
          Exit <kbd>Esc</kbd>
        </button>
      </div>
      <div className="log" ref={log} data-scroll tabIndex={0} role="log" aria-live="polite">
        {messages.length === 0 ? (
          <div className="stack">
            <p className="lead">Got a question for more than one house? Ask it here and watch me run the errands.</p>
            <div className="examples">
              {STARTERS.map((s) => (
                <button key={s} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
            <p className="care">Job answers here use a sample CV. For your own CV, go into the Career house.</p>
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
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          send(draft)
        }}
      >
        <input
          ref={picker}
          type="file"
          hidden
          accept={DATA_FILES}
          onChange={(e) => {
            files.add(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {files.note && (
          <p className="file" role="status">
            {files.note}
          </p>
        )}
        {files.file && (
          <p className="file">
            <span>{files.file.name}</span>
            <button type="button" onClick={files.remove} aria-label={`Remove ${files.file.name}`}>
              ×
            </button>
          </p>
        )}
        <button type="button" className="plus" disabled={busy || files.reading} onClick={() => picker.current?.click()} aria-label="Upload a CSV or SQLite file">
          +
        </button>
        <textarea
          ref={input}
          value={draft}
          maxLength={400}
          rows={2}
          aria-label="Your question"
          placeholder="Ask about stocks, jobs or your data"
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
        {left === null ? 'Free to try, with a daily limit.' : `${left} question${left === 1 ? '' : 's'} left today.`} Not investment advice.
      </p>
    </section>
  )
}
