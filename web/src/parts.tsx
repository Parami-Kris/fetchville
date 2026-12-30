/** Small pieces shared by the rooms. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Grid } from './ask'

export function Chips({ items, tone = '', limit = 30 }: { items?: string[]; tone?: '' | 'good' | 'bad'; limit?: number }) {
  if (!items?.length) return null
  return (
    <ul className={`chips ${tone}`}>
      {items.slice(0, limit).map((s) => (
        <li key={s}>{s}</li>
      ))}
      {items.length > limit && <li>and {items.length - limit} more</li>}
    </ul>
  )
}

/** Runs one job at a time and keeps its progress and error message. */
export function useTask() {
  const [doing, setDoing] = useState('')
  const [error, setError] = useState('')
  async function run<T>(label: string, job: () => Promise<T>): Promise<T | undefined> {
    setDoing(label)
    setError('')
    try {
      return await job()
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'That did not work. Try again.')
    } finally {
      setDoing('')
    }
  }
  const status = (
    <>
      {doing && (
        <p className="thinking" role="status">
          {doing}
        </p>
      )}
      {error && (
        <p className="oops" role="alert">
          {error}
        </p>
      )}
    </>
  )
  return { run, busy: !!doing, status, setError }
}

interface DropProps {
  label: string
  accept: string
  many?: boolean
  disabled?: boolean
  /** Also offer a box for pasted text. */
  paste?: string
  onFiles: (files: (File | string)[]) => void
  children?: ReactNode
}
export function Drop({ label, accept, many, disabled, paste, onFiles, children }: DropProps) {
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [text, setText] = useState('')
  const [pasting, setPasting] = useState(false)
  const take = (list: FileList | null) => {
    if (disabled || !list?.length) return
    onFiles(many ? [...list] : [list[0]])
  }
  return (
    <div
      className={over ? 'drop over' : 'drop'}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer.files)
      }}
    >
      <input
        ref={picker}
        type="file"
        hidden
        accept={accept}
        multiple={many}
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
      <div className="row">
        <button className="main" disabled={disabled} onClick={() => picker.current?.click()}>
          {label}
        </button>
        {paste && (
          <button className="plain" disabled={disabled} aria-expanded={pasting} onClick={() => setPasting(!pasting)}>
            {paste}
          </button>
        )}
        {children}
      </div>
      {pasting && (
        <div className="paste">
          <textarea rows={6} value={text} maxLength={20000} aria-label={paste} onChange={(e) => setText(e.target.value)} />
          <button
            className="main"
            disabled={disabled || text.trim().length < 40}
            onClick={() => {
              onFiles([text])
              setPasting(false)
              setText('')
            }}
          >
            Use this text
          </button>
        </div>
      )}
    </div>
  )
}

export const safeUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined)

/** Loads something whenever `key` changes; an empty key loads nothing. */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; value?: T; error?: string }>({ key: '' })
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!key) return
    let current = true
    setState({ key })
    load().then(
      (value) => current && setState({ key, value }),
      (e: Error) => current && setState({ key, error: e.message || 'That did not load.' }),
    )
    return () => {
      current = false
    }
  }, [key, tries]) // eslint-disable-line react-hooks/exhaustive-deps
  const value = state.key === key ? state.value : undefined
  const error = state.key === key ? state.error : undefined
  const status = !key ? null : error ? (
    <p className="oops" role="alert">
      {error}{' '}
      <button className="link" onClick={() => setTries(tries + 1)}>
        Try again
      </button>
    </p>
  ) : value === undefined ? (
    <p className="thinking">Fetching</p>
  ) : null
  return { value, status }
}

export function GridTable({ grid, start = 0 }: { grid: Grid; start?: number }) {
  return (
    <div className="grid" tabIndex={0} data-scroll role="region" aria-label="Rows">
      <table>
        <thead>
          <tr>
            {grid.columns.map((c, i) => (
              <th key={i}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((row, i) => (
            <tr key={start + i}>
              {row.map((v, j) => (
                <td key={j} className={typeof v === 'number' ? 'num' : undefined}>
                  {v ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
