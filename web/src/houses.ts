export type HouseId = 'market' | 'career' | 'data'

export interface House {
  id: HouseId
  name: string
  project: string
  about: string
  can: string[]
  ask: string[]
}

export const HOUSES: House[] = [
  {
    id: 'market',
    name: 'Market house',
    project: 'MyMarketBuddy',
    about: 'Live Indian stock prices, and a trained model that says how risky each NIFTY 50 stock looks.',
    can: ['Prices', 'Risk levels', 'Biggest movers'],
    ask: ['How risky is Infosys?', 'What were the three worst NIFTY 50 stocks this week?'],
  },
  {
    id: 'career',
    name: 'Career house',
    project: 'AI Talent Intelligence Platform',
    about: 'Finds real openings, scores them against a CV and shows which skills are missing. Visitors use a sample CV.',
    can: ['Job search', 'CV match', 'Skills gap'],
    ask: ['Which AI engineer jobs in Dublin fit my CV?', 'What skills am I missing for the best AI engineer job in Dublin?'],
  },
  {
    id: 'data',
    name: 'Data house',
    project: 'Bring your own data',
    about: 'Upload any CSV or SQLite file and ask about it in plain English. No file? Try the sample: a made-up event guest list.',
    can: ['Your files', 'Totals and averages', 'Read-only'],
    ask: ['How many people registered, and how many have paid?', 'Which five countries have the most guests?'],
  },
]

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
