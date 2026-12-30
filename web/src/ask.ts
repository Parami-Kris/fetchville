import type { HouseId } from './houses'
import type { Cv, Jd } from './career/talent'

export type HubEvent =
  | { type: 'start'; left: number }
  | { type: 'tool_start'; id: number; tool: string; args: Record<string, unknown> }
  | { type: 'tool_end'; id: number; tool: string; ok: boolean; seconds: number }
  | { type: 'answer'; text: string; ok: boolean; seconds: number }

export interface Turn {
  role: 'user' | 'assistant'
  content: string
}

export interface Upload {
  id: string
  name: string
  tables: { name: string; rows: number; columns: string[] }[]
  ask: string[]
}

export class HubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function fail(response: Response): Promise<never> {
  const detail = await response.json().then((d) => d.detail, () => null)
  throw new HubError(typeof detail === 'string' ? detail : 'The hub is not answering right now. Try again shortly.', response.status)
}

/** Empty when the backend also serves this page. */
const API = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
const PATIENCE = 180_000
const SILENCE = 35_000

let ready: Promise<void> | undefined

/** Resolves once the backend answers. Free hosts put it to sleep, and the first calls wake it. */
export function wake(): Promise<void> {
  return (ready ??= poll().catch((error) => {
    ready = undefined
    throw error
  }))
}

async function poll() {
  const start = Date.now()
  while (Date.now() - start < PATIENCE) {
    const up = await fetch(`${API}/api/health`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      .then((r) => r.ok && r.json())
      .then((body) => body?.status === 'ok')
      .catch(() => false)
    if (up) return
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new HubError('The hub did not wake up. Try again in a few minutes.', 503)
}

async function awake(signal?: AbortSignal | null) {
  signal?.throwIfAborted()
  await Promise.race([wake(), new Promise((_, stop) => signal?.addEventListener('abort', () => stop(signal.reason), { once: true }))])
}

async function call(path: string, options: RequestInit): Promise<Response> {
  await awake(options.signal)
  try {
    return await fetch(API + path, options)
  } catch (error) {
    ready = undefined // asleep again or offline: check before the next try
    throw error
  }
}

export async function upload(file: File): Promise<Upload> {
  if (file.size > 5 * 1024 * 1024) throw new HubError('That file is too big. The limit is 5 MB.', 413)
  const response = await call(`/api/data?name=${encodeURIComponent(file.name.slice(-150))}`, { method: 'POST', body: file })
  return response.ok ? response.json() : fail(response)
}

async function json<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await call(path, options)
  return response.ok ? response.json() : fail(response)
}
const post = <T,>(path: string, body: unknown) =>
  json<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export interface ClerkReply {
  action?: string
  args?: Record<string, string | number | boolean>
  say?: string
}
export const askClerk = (body: { room: string; text: string; desk?: string; board?: string[] }) => post<ClerkReply>('/api/clerk', body)

/** Reads a CV or job description, from a file or pasted text, into structured data. */
export function readDocument<T>(kind: 'resume' | 'jd', source: File | string): Promise<T> {
  if (source instanceof File && source.size > 5 * 1024 * 1024) throw new HubError('That file is too big. The limit is 5 MB.', 413)
  const name = source instanceof File ? source.name.slice(-150) : 'pasted.txt'
  return json<T>(`/api/read?kind=${kind}&name=${encodeURIComponent(name)}`, { method: 'POST', body: source })
}
export const samples = () => json<{ resume: Cv; jd: Jd; candidates: Cv[] }>('/api/samples')

export const market = <T,>(path: string, params: Record<string, string> = {}) => json<T>(`/api/market/${path}?${new URLSearchParams(params)}`)
export const checkPortfolio = <T,>(holdings: unknown[]) => post<T>('/api/market/portfolio', { holdings })

export interface Grid {
  columns: string[]
  rows: (string | number | null)[][]
  more_rows_not_shown: boolean
}
export const describeData = (id: string) => json<Upload>(`/api/data/${id}`)
export const dataRows = (id: string, table: string, offset: number) => json<Grid>(`/api/data/${id}/rows?${new URLSearchParams({ table, offset: String(offset) })}`)
export const dataQuestion = (id: string, question: string) =>
  post<Partial<Grid> & { sql?: string; answer: string; not_in_data?: string }>(`/api/data/${id}/question`, { question })

export const forget = (id: string) => fetch(`${API}/api/data/${id}`, { method: 'DELETE' }).catch(() => {})

/** Sends a question and calls onEvent for each step as it happens. */
export async function ask(
  body: { question: string; history: Turn[]; house?: HouseId; data?: string },
  onEvent: (event: HubEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  await awake(signal)
  // The backend sends something at least every 10 seconds, so a long silence means the reply is lost.
  const silence = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const heard = () => {
    clearTimeout(timer)
    timer = setTimeout(() => silence.abort(new HubError('The connection went quiet. Try asking again.', 504)), SILENCE)
  }
  heard()
  try {
    await listen(body, onEvent, AbortSignal.any([signal, silence.signal]), heard)
  } finally {
    clearTimeout(timer)
  }
}

async function listen(body: object, onEvent: (event: HubEvent) => void, signal: AbortSignal, heard: () => void): Promise<void> {
  const response = await call('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok || !response.body) return fail(response)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let answered = false
  for (;;) {
    const { value, done } = await reader.read()
    heard()
    if (done) break
    buffer += value
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      if (!part.startsWith('data: ')) continue
      const event = JSON.parse(part.slice(6)) as HubEvent
      answered ||= event.type === 'answer'
      onEvent(event)
    }
  }
  if (!answered) throw new Error('The connection dropped before the answer arrived. Try again.')
}
