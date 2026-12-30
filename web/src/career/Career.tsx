import { useEffect, useState } from 'react'
import { askClerk, samples } from '../ask'
import { Room } from '../Room'
import { useTask } from '../parts'
import { useRecruiter } from './Recruiter'
import { useSeeker } from './Seeker'
import { talent, type Role, type User } from './talent'

export function Career({ hidden, onExit }: { hidden: boolean; onExit: () => void }) {
  const [user, setUser] = useState<User | null | undefined>()
  const [round, setRound] = useState(0)
  const task = useTask()
  useEffect(() => {
    task.run('Checking whether you have been here before', talent.me).then((u) => setUser(u ?? null))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (user?.role === 'job_seeker' || user?.role === 'recruiter') {
    const Office = user.role === 'recruiter' ? RecruiterOffice : SeekerOffice
    const leave = () => {
      talent.leave()
      setUser(null)
      setRound(round + 1)
    }
    return <Office key={`${user.id}-${round}`} user={user} onUser={setUser} onLeave={leave} hidden={hidden} onExit={onExit} />
  }
  return (
    <Room
      house="career"
      name="Career house"
      hidden={hidden}
      onExit={onExit}
      desks={[]}
      desk={null}
      onDesk={() => {}}
      welcome={user === undefined ? task.status : <Greeting onUser={setUser} />}
    />
  )
}

function Greeting({ onUser }: { onUser: (u: User) => void }) {
  const task = useTask()
  const [signing, setSigning] = useState(false)
  const start = async (role: Role) => {
    const u = await task.run('Setting up your desk. The first visit of the day can take a minute', () => talent.guest(role))
    if (u) onUser(u)
  }
  return (
    <div className="stack">
      <p className="lead">Welcome! First time here? Tell me what brings you in and I'll open the right desks. No account needed.</p>
      <div className="choices">
        <button disabled={task.busy} onClick={() => start('job_seeker')}>
          <strong>I'm looking for a job</strong>
          <span>Add your CV, search jobs that fit it, see what you're missing and tailor your CV.</span>
        </button>
        <button disabled={task.busy} onClick={() => start('recruiter')}>
          <strong>I'm hiring</strong>
          <span>Add a job description and candidate CVs, then rank and shortlist them.</span>
        </button>
      </div>
      {task.status}
      {signing ? (
        <AccountForm label="Sign in" onSubmit={async (e, p) => onUser(await talent.login(e, p))} />
      ) : (
        <button className="plain" onClick={() => setSigning(true)}>
          I already have an account
        </button>
      )}
    </div>
  )
}

function AccountForm({ label, onSubmit }: { label: string; onSubmit: (email: string, password: string) => Promise<void> }) {
  const task = useTask()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const isNew = label !== 'Sign in'
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault()
        task.run('One moment', () => onSubmit(email.trim(), password))
      }}
    >
      <label>
        Email
        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Password
        <input type="password" required minLength={isNew ? 8 : 1} autoComplete={isNew ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button className="main" disabled={task.busy}>
        {label}
      </button>
      {task.status}
    </form>
  )
}

interface OfficeProps {
  user: User
  onUser: (u: User) => void
  onLeave: () => void
  hidden: boolean
  onExit: () => void
}

function Badge({ user, onUser, onLeave }: OfficeProps) {
  const [keeping, setKeeping] = useState(false)
  const [sure, setSure] = useState(false)
  return (
    <div className="badge">
      <p>
        {user.is_guest ? 'You are here as a guest.' : `Signed in as ${user.display_name || user.email}.`}{' '}
        {user.is_guest && (
          <button className="link" onClick={() => setKeeping(!keeping)}>
            Keep my work with an account
          </button>
        )}{' '}
        <button className="link" onClick={() => (user.is_guest && !sure ? setSure(true) : onLeave())}>
          {sure ? 'Yes, leave my guest work behind' : user.is_guest ? 'Switch between job hunting and hiring' : 'Sign out'}
        </button>
      </p>
      {keeping && <AccountForm label="Create account" onSubmit={async (e, p) => onUser(await talent.keep(e, p))} />}
    </div>
  )
}

function SeekerOffice(props: OfficeProps) {
  const [desk, setDesk] = useState<string | null>(null)
  const office = useSeeker(props.user, setDesk)
  return (
    <Room
      house="career"
      name="Career house"
      hidden={props.hidden}
      onExit={props.onExit}
      desk={desk}
      onDesk={setDesk}
      desks={office.desks}
      welcome={
        <div className="stack">
          <p className="lead">{office.hasCv ? 'Good to see you. Your CV is on file, so where shall we start?' : 'Start with your CV, or go straight to the job board.'}</p>
          <Badge {...props} />
        </div>
      }
      clerk={{
        hint: 'Tell me what you need, like "data jobs in Cork that fit my CV"',
        examples: ['Find data analyst jobs in Dublin', 'Python jobs in Cork that fit my CV', 'I have a job description to check'],
        ask: async (text) => office.act(await askClerk({ room: 'job_seeker', text, desk: desk ?? '', board: office.board })),
      }}
    />
  )
}

function RecruiterOffice(props: OfficeProps) {
  const [desk, setDesk] = useState<string | null>(null)
  const office = useRecruiter(setDesk)
  const demo = useTask()
  return (
    <Room
      house="career"
      name="Career house"
      hidden={props.hidden}
      onExit={props.onExit}
      desk={desk}
      onDesk={setDesk}
      desks={office.desks}
      welcome={
        <div className="stack">
          <p className="lead">Hiring? Add the job description, then the CVs, and I'll rank everyone against the role.</p>
          <Badge {...props} />
          {!office.ready && (
            <button
              className="plain"
              disabled={demo.busy}
              onClick={() =>
                demo.run('Fetching the examples', async () => {
                  office.load(await samples())
                  setDesk('ranking')
                })
              }
            >
              Try it with a made-up job and four made-up candidates
            </button>
          )}
          {demo.status}
        </div>
      }
      clerk={{
        hint: 'Tell me what you need, like "rank my candidates"',
        examples: ['Let me add a job description', 'I have CVs to upload', 'Show my old shortlists'],
        ask: async (text) => office.act(await askClerk({ room: 'recruiter', text, desk: desk ?? '' })),
      }}
    />
  )
}
