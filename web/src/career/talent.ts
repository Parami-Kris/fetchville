/** The AI Talent Intelligence Platform, called directly from the visitor's browser.
 *  Everyone has their own session there, so nothing here is shared between visitors. */
const BASE = (import.meta.env.VITE_TALENT_URL ?? 'https://plums2118-ai-resume-screening.hf.space').replace(/\/+$/, '')
/** The same key the platform's own site uses, so signing in on one signs you in on both. */
const TOKEN = 'authToken'

export type Role = 'job_seeker' | 'recruiter'
export interface User {
  id: number
  email: string
  role: Role
  display_name: string | null
  is_guest: boolean
}
export interface Cv {
  name: string
  email?: string | null
  raw_skills?: string[]
  normalized_skills?: string[]
  experience?: { job_title?: string; company?: string; duration?: string; description?: string }[]
  education?: { degree?: string; institution?: string; year?: string }[]
}
export interface Jd {
  job_title: string
  required_skills: string[]
  preferred_skills: string[]
  experience_required?: string
  education_required?: string
}
export interface Job {
  source: string
  id: string
  title: string | null
  company: string | null
  location: string | null
  description?: string | null
  url: string | null
  posted_at?: string | null
  match_percentage?: number | null
  match_reason?: string | null
}
export interface Gap {
  current_fit: string
  role_readiness_score: number | null
  eligibility: { meets_experience?: boolean | null; missing_must_haves?: string[] }
  qualification_gaps: { missing_required_skills?: string[]; missing_experience_signals?: string[]; matched_skills?: string[] }
  recommended_actions: { suggested_projects?: unknown[]; resume_improvements?: unknown[]; learning_focus?: unknown[] }
}
export interface Tailored {
  tailored_resume_text: string | null
  tailored_resume: object | null
  summary_of_changes: string[]
}
export interface Ranked {
  rank: number
  candidate_name: string
  email?: string | null
  is_eligible: boolean
  overall_score: number
  eligibility: { missing_must_haves?: string[] }
  match_scores: { skills?: { matched?: string[]; missing?: string[] }; experience?: { years_experience?: number | null } }
  job_stability?: { flag?: string; average_tenure_years?: number | null }
  candidate_id?: number
  is_shortlisted?: boolean
}
export interface Ranking {
  job_title: string | null
  results: Ranked[]
}
export interface Run {
  id: number
  run_name: string | null
  job_title: string | null
  created_at: string
  candidate_count: number
}
export interface Note {
  id: number
  comment_text: string
  is_caution: boolean
}

export class TalentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function send(path: string, options: RequestInit = {}, patience = 120_000): Promise<Response> {
  const token = localStorage.getItem(TOKEN)
  let response: Response
  try {
    response = await fetch(BASE + path, {
      ...options,
      signal: AbortSignal.timeout(patience),
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
  } catch {
    throw new TalentError('The career office is not answering. It may be waking up, so try again in a minute.', 0)
  }
  if (response.ok) return response
  const detail = await response.json().then((d) => d.detail, () => null)
  const text = typeof detail === 'string' ? detail : response.status === 422 ? 'Something in that form is not valid.' : 'The career office had a problem. Try again shortly.'
  throw new TalentError(text, response.status)
}
const get = <T,>(path: string, params: Record<string, string> = {}, patience?: number) => {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
  return send(query ? `${path}?${query}` : path, {}, patience).then((r) => r.json() as Promise<T>)
}
const put = <T,>(method: string, path: string, body: unknown) => send(path, { method, body: JSON.stringify(body) }).then((r) => r.json() as Promise<T>)

async function startSession(path: string, body: object): Promise<User> {
  const { access_token, user } = await put<{ access_token: string; user: User }>('POST', path, body)
  localStorage.setItem(TOKEN, access_token)
  return user
}

export const talent = {
  /** Whoever is already signed in, or null. */
  async me(): Promise<User | null> {
    if (!localStorage.getItem(TOKEN)) return null
    try {
      return await get<User>('/auth/me')
    } catch (error) {
      if (!(error instanceof TalentError) || error.status !== 401) throw error
      localStorage.removeItem(TOKEN)
      return null
    }
  },
  guest: (role: Role) => startSession('/auth/guest', { role }),
  login: (email: string, password: string) => startSession('/auth/login', { email, password }),
  keep: (email: string, password: string) => startSession('/auth/upgrade-guest', { email, password }),
  leave: () => localStorage.removeItem(TOKEN),

  resume: () => get<{ resume_filename: string | null; parsed_resume: Cv | null }>('/job-seeker/resume'),
  saveResume: (resume_filename: string, parsed_resume: Cv) =>
    put<{ resume_filename: string; parsed_resume: Cv }>('PUT', '/job-seeker/resume', { resume_filename, parsed_resume }),
  search: (query: string, location: string, country: string, user: User) =>
    get<{ results: Job[] }>('/jobs/search', { query, location, country, candidate_id: `user-${user.id}` }, 45_000),
  matches: (query: string, location: string, country: string) =>
    get<{ results: Job[]; quota_remaining_today: number }>('/job-seeker/matches', { query, location, country, top_n: '10' }),
  mark: (user: User, event_type: 'liked' | 'applied', job: Job) =>
    put('POST', '/jobs/events', {
      candidate_id: `user-${user.id}`, event_type, job_source: job.source, job_external_id: job.id,
      job_title: job.title, company: job.company, location: job.location, job_url: job.url,
    }),
  myJobs: (user: User) => get<{ liked: Job[]; applied: Job[] }>('/jobs/my-jobs', { candidate_id: `user-${user.id}` }),
  gap: (jd: Jd, candidate: Cv) => put<Gap>('POST', '/analyze-profile-gap', { jd, candidate }),
  tailor: (jd: Jd, candidate: Cv) => put<Tailored>('POST', '/tailor-resume', { jd, candidate }),
  download: (resume: object, format: 'pdf' | 'docx') => send('/tailor-resume/export', { method: 'POST', body: JSON.stringify({ resume, format }) }).then((r) => r.blob()),

  // Scoring a degree goes through a Gemini call there that currently fails the whole ranking, so it is left out and shown instead.
  rank: (jd: Jd, candidates: Cv[]) => put<Ranking>('POST', '/rank-candidates', { jd: { ...jd, education_required: '' }, candidates }),
  saveRanking: (rankings: Ranking, run_name: string) =>
    put<{ run_id: number }>('POST', '/save-rankings', { rankings, run_name, source_file: 'fetchville' }),
  runs: () => get<{ runs: Run[] }>('/runs').then((r) => r.runs),
  run: (id: number) => get<Run & { candidates: Ranked[] }>(`/runs/${id}`),
  shortlist: (run: number, candidate: number, is_shortlisted: boolean) => put('PATCH', `/runs/${run}/candidates/${candidate}/shortlist`, { is_shortlisted }),
  notes: (candidate: number) => get<{ comments: Note[] }>(`/candidates/${candidate}/comments`).then((r) => r.comments),
  addNote: (candidate: number, comment_text: string) => put<Note>('POST', `/candidates/${candidate}/comments`, { comment_text, is_caution: false }),
}
