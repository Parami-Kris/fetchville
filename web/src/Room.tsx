import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { HouseId } from './houses'
import { Interior, SPOTS, type Furniture } from './interior'

export interface Desk {
  id: string
  name: string
  about: string
  kind: Furniture
  content: ReactNode
}
interface Props {
  house: HouseId
  name: string
  hidden: boolean
  /** Shown at the counter, before a desk is chosen. */
  welcome: ReactNode
  desks: Desk[]
  desk: string | null
  onDesk: (id: string | null) => void
  onExit: () => void
  /** The clerk's bar; left out until the visitor may use the desks. */
  clerk?: { hint: string; ask: (text: string) => Promise<ReactNode>; examples: string[] }
}

export function Room({ house, name, hidden, welcome, desks, desk, onDesk, onExit, clerk }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const room = useRef<Interior | null>(null)
  const top = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ scale: 0, x: 0, y: 0 })
  const [near, setNear] = useState<number | 'door' | null>(null)
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<ReactNode>(null)
  const [busy, setBusy] = useState(false)
  const replied = useRef(0)
  const at = desks.findIndex((d) => d.id === desk)
  const open = desks[at]
  const latest = useRef({ desks, onDesk, onExit, desk })
  latest.current = { desks, onDesk, onExit, desk }

  const use = useCallback((what: number | 'door') => {
    const { desks, onDesk, onExit } = latest.current
    if (what === 'door') onExit()
    else if (desks[what]) onDesk(desks[what].id)
  }, [])

  useEffect(() => {
    const r = new Interior(canvas.current!, house, { onLayout: setView, onNear: setNear, onUse: use })
    room.current = r
    return () => r.destroy()
  }, [house, use])
  useEffect(() => {
    const r = room.current!
    r.desks = desks.map((d) => d.kind)
    r.active = at < 0 ? null : at
    r.busy = busy
    r.paused = hidden
  })
  useEffect(() => {
    if (hidden) return
    room.current!.arrive()
    top.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.target instanceof HTMLSelectElement) return
      const { desk, onDesk, onExit } = latest.current
      if (desk) onDesk(null)
      else onExit()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [hidden])
  const first = useRef(true)
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
    // A reply belongs to the desk it was given at; moving on clears it.
    if (!busy && performance.now() - replied.current > 500) setReply(null)
    if (first.current) first.current = false
    else {
      room.current?.walkTo(at < 0 ? null : at)
      top.current?.focus({ preventScroll: true })
    }
  }, [desk]) // eslint-disable-line react-hooks/exhaustive-deps

  async function ask(text: string) {
    text = text.trim()
    if (!clerk || busy || text.length < 2) return
    setBusy(true)
    setReply(null)
    try {
      setReply(await clerk.ask(text))
      setDraft('')
    } catch (error) {
      setReply((error as Error).message)
    } finally {
      setBusy(false)
      replied.current = performance.now()
    }
  }

  return (
    <section className={`room ${house}`} hidden={hidden} aria-label={name}>
      <div className="scene">
        <canvas ref={canvas} aria-hidden="true" />
        {view.scale > 0 &&
          desks.map((d, i) => (
            <button
              key={d.id}
              className="sign"
              aria-pressed={i === at}
              style={{ left: view.x + SPOTS[i].x * view.scale, top: view.y + (SPOTS[i].y - 56) * view.scale }}
              onClick={() => onDesk(d.id)}
            >
              {d.name}
            </button>
          ))}
        {near !== null && near !== at && view.scale > 0 && (
          <p className="prompt" aria-hidden="true">
            {near === 'door' ? 'Press Enter to leave' : `Press Enter for ${desks[near]?.name}`}
          </p>
        )}
        <button className="exit" onClick={onExit}>
          Exit house <kbd>Esc</kbd>
        </button>
      </div>
      <div className="work">
        <div className="head">
          {open && (
            <button className="back" onClick={() => onDesk(null)}>
              All desks
            </button>
          )}
          <h2 ref={top} tabIndex={-1}>
            {open?.name ?? name}
          </h2>
        </div>
        <div className="paper" ref={scroller} data-scroll>
          {/* Desks stay mounted, so half-finished work is still there on return. */}
          <div hidden={!!open}>
            {welcome}
            {desks.length > 0 && (
              <ul className="menu">
                {desks.map((d) => (
                  <li key={d.id}>
                    <button onClick={() => onDesk(d.id)}>
                      <strong>{d.name}</strong>
                      <span>{d.about}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {desks.map((d) => (
            <div key={d.id} hidden={d.id !== desk}>
              {d.content}
            </div>
          ))}
        </div>
        {clerk && (
          <div className="clerk">
            {(reply || busy) && (
              <div className="says" role="status">
                {busy ? <p className="thinking">On it</p> : typeof reply === 'string' ? <p>{reply}</p> : reply}
                {!busy && (
                  <button onClick={() => setReply(null)} aria-label="Dismiss">
                    ×
                  </button>
                )}
              </div>
            )}
            {!open && !reply && !busy && (
              <div className="examples">
                {clerk.examples.map((e) => (
                  <button key={e} onClick={() => ask(e)}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                ask(draft)
              }}
            >
              <input value={draft} maxLength={400} onChange={(e) => setDraft(e.target.value)} aria-label="Tell the clerk what you need" placeholder={clerk.hint} />
              <button className="go" disabled={busy || draft.trim().length < 2}>
                Tell
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  )
}
