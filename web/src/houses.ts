export type HouseId = 'market' | 'career' | 'data'

export interface House {
  id: HouseId
  name: string
  about: string
}

export const HOUSES: House[] = [
  { id: 'market', name: 'Market house', about: 'Indian stocks: prices, risk, movers and your portfolio.' },
  { id: 'career', name: 'Career house', about: 'Find a job that fits your CV, or rank candidates for a role.' },
  { id: 'data', name: 'Data house', about: 'Bring a CSV or SQLite file and ask about it.' },
]
export const HALL = { id: 'tower' as const, name: 'Town hall', about: 'Ask one question that needs several houses.' }

const TOOL_HOUSE: Record<string, HouseId> = {
  get_quote: 'market',
  stock_risk: 'market',
  market_movers: 'market',
  search_jobs: 'career',
  match_resume_to_jobs: 'career',
  skills_gap: 'career',
  ask_data: 'data',
}

export const houseFor = (tool: string): HouseId | undefined => TOOL_HOUSE[tool]

type Args = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).join(' and ') : '')

/** What the runner is doing, in plain words. */
export function describe(tool: string, a: Args): string {
  const place = text(a.location) ? ` in ${text(a.location)}` : ''
  switch (tool) {
    case 'get_quote':
      return `Checking the price of ${list(a.symbols) || 'a stock'}`
    case 'stock_risk':
      return `Checking how risky ${text(a.ticker) || 'it'} is`
    case 'market_movers': {
      const when = a.period === 'week' ? 'this week' : 'today'
      return list(a.tickers) ? `Checking how ${list(a.tickers)} moved ${when}` : `Finding the biggest ${text(a.direction) || 'movers'} ${when}`
    }
    case 'search_jobs':
      return `Looking for ${text(a.query)} jobs${place}`
    case 'match_resume_to_jobs':
      return `Matching the CV to ${text(a.query)} jobs${place}`
    case 'skills_gap':
      return 'Comparing skills with the job'
    case 'ask_data':
      return 'Searching the data'
    default:
      return 'Working on it'
  }
}
