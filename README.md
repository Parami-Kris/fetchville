# Fetch Ville

One agent that uses my projects as tools.

## Status

| MCP server | Tools | State |
|---|---|---|
| `mcp_servers/market` (MyMarketBuddy) | `get_quote`, `stock_risk`, `market_movers` | Working locally |
| `mcp_servers/talent` (AI Talent Intelligence Platform) | `search_jobs`, `match_resume_to_jobs`, `skills_gap` | Working locally |
| `mcp_servers/data` (any CSV or SQLite file) | `ask_data` | Working locally; this is the Data house on the website |
| `mcp_servers/sql` (SQL Query Portal) | `database_overview`, `ask_database` | Standalone only, not used by the hub; needs `SQL_EMAIL` and `SQL_PASSWORD` (a readonly portal user) |

The agent loop is in `hub/agent.py`; try it with `python -m hub.ask "How risky is TCS?"`. Compare models with `python -m evals.bakeoff <provider:model> ...`. Keys go in `.env`: `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`.

`fund_risk` is not included yet: MyMarketBuddy has a trained fund model but no code that serves predictions from it.

## Setup (Windows)

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest            # offline tests
.venv\Scripts\python -m pytest -m live    # calls the real API
```

## Use in Claude Desktop

Settings > Developer > Edit Config, merge this in, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "market": {
      "command": "C:\\Plums Hub\\.venv\\Scripts\\python.exe",
      "args": ["-m", "mcp_servers.market.server"],
      "env": { "PYTHONPATH": "C:\\Plums Hub" }
    }
  }
}
```

For the Talent tools add a second entry named `talent` with `mcp_servers.talent.server`. It uses a made-up sample CV
unless `TALENT_EMAIL` and `TALENT_PASSWORD` (a job seeker account with a saved CV) are set in `.env` or its environment.

## The website

```
cd web && npm install && npm run build && cd ..
.venv\Scripts\python -m uvicorn hub.api:app --port 8001
```

Then open http://127.0.0.1:8001. Visitors get 20 questions a day each (`HUB_VISITOR_PER_DAY`) and 300 between them
(`HUB_TOTAL_PER_DAY`). Behind a proxy such as Render's, set `HUB_BEHIND_PROXY=1` so visitors are told apart.
The site always uses the sample CV. `node web/shot.mjs <folder>` takes design screenshots.

## Putting it online

The page goes on GitHub Pages and the backend on Render. One GitHub repository holds both.

1. **Backend:** in Render, New > Blueprint, pick the repository and paste the three keys it asks for. The free plan has 512 MB
   and sleeps after 15 idle minutes; the page wakes it.
2. **Page:** in GitHub, Settings > Pages > Source: GitHub Actions. Add the repository variable `HUB_API_URL` with the backend's
   address, then run the frontend workflow.

The keys are `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`; nothing else in `.env` belongs online.
`HUB_ORIGINS` in the Dockerfile lists the sites whose pages may call the backend; change it if the page's address changes.
Usage counts and uploaded files are kept in memory, so they reset whenever the backend sleeps or restarts.

## Your own data

Upload a CSV, TSV or SQLite file (up to 5 MB, 100,000 rows, 12 tables) with the + button, by dropping it on the page, or
in the Data house. Excel files and connections to live databases are not supported.

Files stay in the server's memory, are read-only, and are forgotten after an hour without questions or when the server
restarts. Column names, example values and query results go to the AI providers (Groq and Cloudflare), so keep private data out.

It follows the LLM SQL Query project's flow (`mcp_servers/data/pipeline.py`): a model writes the SQL from the schema, the SQL is
checked, it runs read-only, and the rows become a short answer; repeat questions are cached. In-memory SQLite replaces MySQL.

Who writes the SQL was chosen with `python -m evals.sql_writers` (20 questions, same synthetic guest list, December 2026):

| Model | Setup | Right |
|---|---|---|
| Gemma 4 26B (free) | hub | 20 of 20 |
| Qwen 3.8 27B (free) | hub | 20 of 20 |
| Gemma 4 26B (free) | the SQL project's own prompt, on SQLite | 18 of 20 |
| Claude Haiku 4.5 (paid) | the live SQL project | 16 of 20 |

Without the website: `python -m mcp_servers.data.server path/to/file.csv`. With no file it serves a made-up event guest list.
Check SQL accuracy with `python -m evals.data_questions <provider:model> ...`.

## Usage limits

Job searches are capped at 3 a day (`TALENT_SEARCHES_PER_DAY`): one new Irish search can use about 44 of the
Talent platform's 5,000 free monthly Bright Data requests. Repeats within 6 hours are cached and free.

Each server process caches replies, sends at most 2 requests at a time and 30 a minute to the backend.

`ask_database` is capped at 20 new questions a day (`SQL_QUESTIONS_PER_DAY`): each makes two paid Claude Haiku calls
on the portal. `database_overview` uses no AI.
