import { useEffect, useState, type ReactNode } from 'react'
import { Answer } from '../Answer'
import { ask, askClerk, checkPortfolio, market } from '../ask'
import { safeUrl, useLoad, useTask } from '../parts'
import { Room, type Desk } from '../Room'
import { Chart, type Bar } from './Chart'

interface Listing {
  symbol: string
  ticker: string
  name: string
  kind: 'stock' | 'index'
  sector: string | null
}
interface Quote {
  symbol: string
  name: string
  last: number
  change: number
  change_pct: number
  change_5d_pct?: number | null
}
interface Instrument extends Quote {
  ticker: string
  open: number | null
  high: number | null
  low: number | null
  week52_high: number | null
  week52_low: number | null
  in_risk_universe: boolean
  updated: string
  status: { open: boolean }
}
interface Fundamentals {
  trailing_pe: number | null
  trailing_eps: number | null
  profit_margin: number | null
  analyst_recommendation: string | null
  analyst_target_mean_price: number | null
}
interface Factor {
  label: string
  what: string
  beta: number
  strength: string
}
interface News {
  title: string
  source: string
  published: string
  link: string
}
interface Holding {
  symbol: string
  name: string
  qty: number
  avg_price?: number
}
interface Checked {
  summary: { value: number; day_pnl: number; day_pnl_pct: number; pnl: number | null; pnl_pct?: number | null }
  holdings: { symbol: string; name: string; value: number; weight: number; pnl: number | null }[]
  sectors: { sector: string; weight: number }[]
  risk: { beta?: number; annual_vol?: number; nifty_vol?: number; typical_bad_month_pct?: number; max_drawdown_1y?: number } | null
  warnings: string[]
}

const RANGES = ['1D', '1M', '6M', '1Y', '5Y']
const HELD = 'fetchville-holdings'
const rupees = (v: number | null | undefined, digits = 2) => (v == null ? 'n/a' : `₹${v.toLocaleString('en-IN', { maximumFractionDigits: digits })}`)
const percent = (v: number, digits = 2) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`
const share = (v: number) => `${Math.round(v * 100)}%`

function Change({ value }: { value: number }) {
  return <span className={value < 0 ? 'down' : 'up'}>{percent(value)}</span>
}

function resolve(text: string, all: Listing[]): Listing | undefined {
  const t = text.trim().toLowerCase()
  if (!t) return
  const words = (l: Listing) => [l.ticker, l.symbol, l.name].map((s) => s.toLowerCase())
  return (
    all.find((l) => words(l).includes(t)) ??
    all.find((l) => words(l).some((s) => s.startsWith(t))) ??
    (t.length > 2 ? all.find((l) => words(l).some((s) => s.includes(t))) : undefined)
  )
}
function held(): Holding[] {
  try {
    const saved = JSON.parse(localStorage.getItem(HELD) ?? '[]')
    return Array.isArray(saved) ? saved.filter((h) => typeof h?.symbol === 'string' && h.qty > 0) : []
  } catch {
    return []
  }
}

let stocks: Promise<Listing[]> | undefined
const listings = () =>
  (stocks ??= market<Listing[]>('market/universe').catch((e) => {
    stocks = undefined
    throw e
  }))

export function Market({ hidden, onExit }: { hidden: boolean; onExit: () => void }) {
  const [desk, setDesk] = useState<string | null>(null)
  const [stock, setStock] = useState<Listing | null>(null)
  const universe = useLoad('universe', listings)
  const all = universe.value ?? []
  const show = (l: Listing) => {
    setStock(l)
    setDesk('stock')
  }

  async function clerk(text: string): Promise<ReactNode> {
    const all = await listings()
    const direct = resolve(text, all)
    if (direct && [direct.ticker, direct.name].some((s) => s.toLowerCase() === text.toLowerCase())) return (show(direct), '')
    const { action, args = {}, say } = await askClerk({ room: 'market', text, desk: desk ?? '' })
    if (action === 'open_desk') return (setDesk(String(args.desk)), '')
    if (action === 'show_stock') {
      const found = resolve(String(args.stock), all)
      if (!found) return `I don't have ${args.stock}. I cover ${all.filter((l) => l.kind === 'stock').length} large Indian stocks and the main indices.`
      return (show(found), '')
    }
    if (action === 'ask_analyst') {
      let answer = ''
      await ask({ question: String(args.question || text), history: [], house: 'market' }, (e) => e.type === 'answer' && (answer = e.text), new AbortController().signal)
      return <Answer text={answer} />
    }
    return say ?? ''
  }

  const names = (
    <datalist id="stocks">
      {all.map((l) => (
        <option key={l.symbol} value={l.name}>
          {l.ticker}
        </option>
      ))}
    </datalist>
  )
  const desks: Desk[] = [
    {
      id: 'stock',
      name: 'Stock screen',
      kind: 'screen',
      about: 'One stock up close: price, chart, risk, what moves it, and news.',
      content: (
        <div className="stack">
          <Finder all={all} label="Show" onFound={show} />
          {universe.status}
          {stock && <Stock key={stock.symbol} stock={stock} />}
        </div>
      ),
    },
    {
      id: 'movers',
      name: 'Movers board',
      kind: 'movers',
      about: 'The indices, the biggest rises and falls, and who reports next.',
      content: desk === 'movers' ? <Movers onPick={(symbol) => show(all.find((l) => l.symbol === symbol)!)} /> : null,
    },
    { id: 'portfolio', name: 'Portfolio safe', kind: 'safe', about: 'Enter what you own and see how risky the mix is.', content: <Portfolio all={all} /> },
    { id: 'library', name: 'Library', kind: 'shelf', about: 'Short guides to investing in India.', content: desk === 'library' ? <Library /> : null },
  ]
  return (
    <>
      {names}
      <Room
        house="market"
        name="Market house"
        hidden={hidden}
        onExit={onExit}
        desk={desk}
        onDesk={setDesk}
        desks={desks}
        welcome={
          <div className="stack">
            <p className="lead">Welcome to the trading floor. Pick a desk, or tell me a stock.</p>
            <p className="care">From MyMarketBuddy. For learning, not investment advice.</p>
          </div>
        }
        clerk={{
          hint: 'Name a stock, or ask "is TCS riskier than Infosys?"',
          examples: ['Show me Infosys', 'What fell the most today?', 'Is TCS riskier than Infosys?'],
          ask: clerk,
        }}
      />
    </>
  )
}

function Finder({ all, label, onFound, children }: { all: Listing[]; label: string; onFound: (l: Listing) => void; children?: ReactNode }) {
  const [text, setText] = useState('')
  const [missed, setMissed] = useState(false)
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault()
        const found = resolve(text, all)
        setMissed(!found)
        if (found) {
          onFound(found)
          setText('')
        }
      }}
    >
      <label>
        Stock
        <input required list="stocks" value={text} placeholder="Infosys" onChange={(e) => setText(e.target.value)} />
      </label>
      {children}
      <button className="main" disabled={!all.length}>
        {label}
      </button>
      {missed && (
        <p className="oops" role="alert">
          I don't cover that one. Try a large Indian company.
        </p>
      )}
    </form>
  )
}

function Stock({ stock }: { stock: Listing }) {
  const [range, setRange] = useState('1Y')
  const symbol = stock.symbol
  const isStock = stock.kind === 'stock'
  const quote = useLoad(symbol, () => market<Instrument>('market/instrument', { symbol }))
  const chart = useLoad(`${symbol}/${range}`, () => market<Bar[]>('market/chart', { symbol, range }))
  const risk = useLoad(quote.value?.in_risk_universe ? symbol : '', () => market<{ risk_tier: string; predicted_fwd_vol_21d: number; as_of: string }>('stocks/risk', { ticker: stock.ticker }))
  const facts = useLoad(isStock ? symbol : '', () => market<Fundamentals>('stocks/fundamentals', { symbol }))
  const factors = useLoad(isStock ? symbol : '', () => market<{ factors: Factor[]; market_share: number }>('stocks/factors', { symbol }))
  const news = useLoad(isStock ? symbol : '', () => market<News[]>('stocks/news', { symbol }))
  const q = quote.value
  const strong = factors.value?.factors.filter((f) => f.strength !== 'weak') ?? []
  return (
    <article className="sheet">
      <div className="top">
        <h3>{stock.name}</h3>
        {risk.value && <span className={`risk ${risk.value.risk_tier.toLowerCase()}`}>{risk.value.risk_tier} risk</span>}
      </div>
      {quote.status}
      {q && (
        <>
          <p className="price">
            {isStock ? rupees(q.last) : q.last.toLocaleString('en-IN')} <Change value={q.change_pct} />
          </p>
          <p className="where">{q.status.open ? 'Market open' : 'Market closed'}{stock.sector && `, ${stock.sector.toLowerCase() === 'it' ? 'IT' : stock.sector.toLowerCase()}`}</p>
        </>
      )}
      <div className="tabs" role="group" aria-label="Chart period">
        {RANGES.map((r) => (
          <button key={r} aria-pressed={r === range} onClick={() => setRange(r)}>
            {r}
          </button>
        ))}
      </div>
      {chart.status}
      {chart.value && <Chart bars={chart.value} range={range} name={stock.name} />}
      {risk.status}
      {risk.value && (
        <p>
          The model expects price swings of about {share(risk.value.predicted_fwd_vol_21d)} a year over the next month, which puts it in the{' '}
          <strong>{risk.value.risk_tier.toLowerCase()}</strong> risk group.
        </p>
      )}
      {q && facts.value && (
        <dl>
          <Fact name="52-week range" value={`${rupees(q.week52_low, 0)} to ${rupees(q.week52_high, 0)}`} />
          <Fact name="Price to earnings" value={facts.value.trailing_pe?.toFixed(1)} />
          <Fact name="Profit margin" value={facts.value.profit_margin != null ? share(facts.value.profit_margin) : null} />
          <Fact name="Analysts' average target" value={facts.value.analyst_target_mean_price ? rupees(facts.value.analyst_target_mean_price, 0) : null} />
        </dl>
      )}
      {!!strong.length && (
        <>
          <h4>What moves it</h4>
          <ul className="plainlist">
            {strong.map((f) => (
              <li key={f.label}>
                When {f.what} rises 1%, it tends to {f.beta < 0 ? 'fall' : 'rise'} {Math.abs(f.beta).toFixed(2)}%.
              </li>
            ))}
          </ul>
        </>
      )}
      {!!news.value?.length && (
        <>
          <h4>News</h4>
          <ul className="plainlist">
            {news.value.slice(0, 5).map((n) => (
              <li key={n.link}>
                <a href={safeUrl(n.link)} target="_blank" rel="noreferrer nofollow">
                  {n.title}
                </a>{' '}
                <span className="where">
                  {n.source}, {new Date(n.published).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  )
}
const Fact = ({ name, value }: { name: string; value?: string | null }) =>
  value ? (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  ) : null

function Movers({ onPick }: { onPick: (symbol: string) => void }) {
  const [week, setWeek] = useState(false)
  const indices = useLoad('indices', () => market<Quote[]>('market/indices'))
  const movers = useLoad('movers', () => market<Quote[]>('market/movers'))
  const results = useLoad('results', () => market<{ symbol: string; name: string; earnings_date: string }[]>('market/results-calendar'))
  const change = (q: Quote) => (week ? q.change_5d_pct : q.change_pct) ?? 0
  const sorted = [...(movers.value ?? [])].sort((a, b) => change(b) - change(a))
  const list = (title: string, items: Quote[]) => (
    <section>
      <h4>{title}</h4>
      {!items.length && <p className="where">None.</p>}
      <ul className="quotes">
        {items.map((q) => (
          <li key={q.symbol}>
            <button onClick={() => onPick(q.symbol)}>
              <span>{q.name}</span>
              <Change value={change(q)} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <div className="stack">
      {indices.status}
      <dl>
        {indices.value?.map((q) => (
          <div key={q.symbol}>
            <dt>{q.name}</dt>
            <dd>
              {q.last.toLocaleString('en-IN')} <Change value={q.change_pct} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="tabs" role="group" aria-label="Period">
        <button aria-pressed={!week} onClick={() => setWeek(false)}>
          Today
        </button>
        <button aria-pressed={week} onClick={() => setWeek(true)}>
          This week
        </button>
      </div>
      {movers.status}
      {movers.value && (
        <div className="split">
          {list('Rose most', sorted.filter((q) => change(q) > 0).slice(0, 6))}
          {list('Fell most', sorted.filter((q) => change(q) < 0).slice(-6).reverse())}
        </div>
      )}
      {!!results.value?.length && (
        <>
          <h4>Reporting results next</h4>
          <ul className="plainlist">
            {results.value.slice(0, 6).map((r) => (
              <li key={r.symbol}>
                {r.name} <span className="where">{new Date(r.earnings_date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function Portfolio({ all }: { all: Listing[] }) {
  const [holdings, setHoldings] = useState(held)
  const [qty, setQty] = useState('')
  const [price, setPrice] = useState('')
  const [checked, setChecked] = useState<Checked | null>(null)
  const task = useTask()
  useEffect(() => localStorage.setItem(HELD, JSON.stringify(holdings)), [holdings])
  const change = (next: Holding[]) => {
    setHoldings(next)
    setChecked(null)
  }
  const risk = checked?.risk
  return (
    <div className="stack">
      <Finder
        all={all.filter((l) => l.kind === 'stock')}
        label="Add"
        onFound={(l) => {
          change([...holdings.filter((h) => h.symbol !== l.symbol), { symbol: l.symbol, name: l.name, qty: Number(qty), ...(Number(price) > 0 ? { avg_price: Number(price) } : {}) }].slice(-30))
          setQty('')
          setPrice('')
        }}
      >
        <div className="pair">
          <label>
            Shares
            <input required type="number" min="0.001" step="any" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <label>
            Price you paid (optional)
            <input type="number" min="0" step="any" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
        </div>
      </Finder>
      <p className="care">Your holdings stay in this browser. They are sent to MyMarketBuddy only when you check them.</p>
      {!!holdings.length && (
        <ul className="people">
          {holdings.map((h) => (
            <li key={h.symbol}>
              <div>
                <strong>{h.name}</strong>
                <span className="where">
                  {h.qty} shares{h.avg_price ? ` at ${rupees(h.avg_price)}` : ''}
                </span>
              </div>
              <button aria-label={`Remove ${h.name}`} onClick={() => change(holdings.filter((x) => x.symbol !== h.symbol))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {holdings.length > 0 && (
        <button
          className="main"
          disabled={task.busy}
          onClick={() => task.run('Checking the mix', async () => setChecked(await checkPortfolio<Checked>(holdings.map(({ symbol, qty, avg_price }) => ({ symbol, qty, avg_price })))))}
        >
          Check my portfolio
        </button>
      )}
      {task.status}
      {checked && (
        <article className="sheet">
          <p className="price">
            {rupees(checked.summary.value, 0)} <Change value={checked.summary.day_pnl_pct} />
          </p>
          {checked.summary.pnl != null && (
            <p className="where">
              {checked.summary.pnl < 0 ? 'Down' : 'Up'} {rupees(Math.abs(checked.summary.pnl), 0)} on the holdings you gave a price for.
            </p>
          )}
          {!!checked.warnings.length && <h4>Watch out</h4>}
          <ul className="plainlist">
            {checked.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {risk && (
            <dl>
              {risk.annual_vol != null && risk.nifty_vol != null && <Fact name="Yearly swings" value={`${share(risk.annual_vol)}, NIFTY ${share(risk.nifty_vol)}`} />}
              {risk.typical_bad_month_pct != null && <Fact name="A typical bad month" value={percent(risk.typical_bad_month_pct, 1)} />}
              {risk.max_drawdown_1y != null && <Fact name="Worst fall in a year" value={share(risk.max_drawdown_1y)} />}
              {risk.beta != null && <Fact name="If NIFTY moves 1%" value={`moves about ${risk.beta.toFixed(2)}%`} />}
            </dl>
          )}
          <h4>Where your money is</h4>
          <ul className="bars">
            {[...checked.holdings].sort((a, b) => b.weight - a.weight).map((h) => (
              <li key={h.symbol}>
                <span>{h.name}</span>
                <span>{share(h.weight)}</span>
                <i style={{ width: `${h.weight * 100}%` }} />
              </li>
            ))}
          </ul>
        </article>
      )}
    </div>
  )
}

/** The guides are wrapped at a fixed width, so their lines are joined back together. */
function unwrap(text: string): string {
  const lines: string[] = []
  for (const line of text.split('\n')) {
    const last = lines.at(-1) ?? ''
    const starts = !line.trim() || /^\s*(#|[-*|] ?|\d+[.)]\s)/.test(line)
    // A heading only runs on when the next line picks up mid-sentence
    if (starts || !last.trim() || (last.startsWith('#') && !/^[a-z]/.test(line))) lines.push(line)
    else if (last.startsWith('#') && line.includes('? ')) {
      const end = line.indexOf('? ') + 1
      lines[lines.length - 1] = `${last} ${line.slice(0, end)}`
      lines.push(line.slice(end).trim())
    } else lines[lines.length - 1] = `${last} ${line.trim()}`
  }
  return lines.join('\n').replace(/(^|[^*])\*([^*\s][^*\n]*)\*(?!\*)/g, '$1$2')
}

function Library() {
  const [slug, setSlug] = useState('')
  const docs = useLoad('docs', () => market<{ slug: string; title: string }[]>('kb/docs'))
  const doc = useLoad(slug, () => market<{ title: string; content: string }>(`kb/docs/${slug}`))
  if (slug)
    return (
      <div className="stack">
        <button className="plain" onClick={() => setSlug('')}>
          All guides
        </button>
        {doc.status}
        {doc.value && (
          <article className="sheet">
            <h3>{doc.value.title}</h3>
            <Answer text={unwrap(doc.value.content.replace(/^# .*\n/, ''))} />
          </article>
        )}
      </div>
    )
  return (
    <div className="stack">
      {docs.status}
      <ul className="menu">
        {docs.value?.map((d) => (
          <li key={d.slug}>
            <button onClick={() => setSlug(d.slug)}>
              <strong>{d.title}</strong>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
