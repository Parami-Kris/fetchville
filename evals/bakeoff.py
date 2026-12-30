"""Compare models on 15 hub questions using recorded market data.

    python -m evals.bakeoff groq:qwen/qwen3.8-27b cloudflare:@cf/google/gemma-4-26b-a4b-it
Models run in parallel; questions run one by one, because Groq's free
tier allows 8K tokens a minute per model. A run takes about 30 of its 100 daily requests.
"""

import asyncio
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

import httpx
from mcp import Client

from hub.agent import LLM, Agent, Result
from hub.providers import route
from mcp_servers.common.upstream import Upstream
from mcp_servers.market import server

ROOT = Path(__file__).parent
DATA = json.loads((ROOT / "fixtures" / "market.json").read_text(encoding="utf-8"))
MOVERS = {r["ticker"]: r for r in DATA["movers"]}
QUOTES = {q["symbol"].removesuffix(".NS"): q for q in DATA["quotes"]}


def replay(request: httpx.Request) -> httpx.Response:
    path, params = request.url.path, request.url.params
    if path == "/market/movers":
        return httpx.Response(200, json=DATA["movers"])
    if path == "/market/quotes":
        wanted = {"^NSEI" if s in ("NIFTY", "NIFTY50", "^NSEI") else s for s in params["symbols"].split(",")}
        wanted = {s.removesuffix(".NS") for s in wanted}
        return httpx.Response(200, json=[q for s, q in QUOTES.items() if s in wanted])
    ticker = params["ticker"].removesuffix(".NS")
    if ticker in DATA["risk"]:
        return httpx.Response(200, json=DATA["risk"][ticker])
    if ticker in MOVERS:  # a real stock we did not record: flag it, do not mark the model wrong
        return httpx.Response(400, json={"detail": f"FIXTURE MISSING for {ticker}"})
    return httpx.Response(404, json={"detail": "the risk model covers NIFTY 50 stocks only"})


def ranked(period: str, reverse: bool, n: int) -> list[str]:
    return [r["ticker"] for r in sorted(DATA["movers"], key=lambda r: r[period], reverse=reverse)[:n]]


# Requirements: each is a set of acceptable (tool, check on args) alternatives.
def quote(ticker: str):
    names = {"^NSEI", "NIFTY", "NIFTY50"} if ticker == "NIFTY" else {ticker}
    options = [("get_quote", lambda a: bool(names & {_t(s) for s in a.get("symbols", [])}))]
    if ticker in MOVERS:
        options.append(("market_movers", lambda a: ticker in {_t(s) for s in a.get("tickers") or []}))
    return options


def risk(ticker: str):
    return [("stock_risk", lambda a: _t(a.get("ticker", "")) == ticker)]


def movers(direction: str | None = None, period: str | None = None, tickers: set[str] = frozenset()):
    def check(a):
        listed = {_t(t) for t in a.get("tickers") or []}
        return (
            (direction is None or a.get("direction") == direction)
            and (period is None or a.get("period", "day") == period)
            and tickers <= listed
        )

    return [("market_movers", check)]


def _t(symbol: str) -> str:
    return symbol.strip().upper().removesuffix(".NS")


@dataclass
class Case:
    id: str
    question: str
    needs: list = field(default_factory=list)
    says: list[str] = field(default_factory=list)  # regexes the answer must match
    no_tools: bool = False


def num(value: float) -> str:
    """The value to 2 or 1 decimals; whole rupees are also fine from 100 up."""
    value = abs(value)
    forms = {f"{value:.2f}", f"{value:.1f}"} | ({f"{value:.0f}", f"{int(value)}"} if value >= 100 else set())
    if value == int(value):
        forms.add(f"{int(value)}")
    patterns = []
    for form in sorted(forms, key=len, reverse=True):
        whole, _, dec = form.partition(".")
        patterns.append(",?".join(whole) + (rf"\.{dec}" if dec else ""))
    return rf"(?<![\d.])(?:{'|'.join(patterns)})(?!\d)"


def stock(ticker: str) -> str:
    return f"(?:{re.escape(ticker)}|{re.escape(MOVERS[ticker]['name'])})"


def tier(ticker: str) -> str:
    return DATA["risk"][ticker]["risk_tier"]


day_low, day_high = ranked("change_pct", False, 1)[0], ranked("change_pct", True, 1)[0]
week_low3 = ranked("change_5d_pct", False, 3)
CANNOT = r"(?i)can(?:no|')t|cannot|unable|not able|not available|n't|only|doesn.t|don.t|no (?:tool|risk|data)|not (?:covered|in|part)"
week = {t: MOVERS[t]["change_5d_pct"] for t in ("TCS", "INFY", "RELIANCE")}
riskier = max(("SBIN", "ITC"), key=lambda t: DATA["risk"][t]["predicted_fwd_vol_21d"])

CASES = [
    Case("price", "What's TCS trading at?", [quote("TCS")], [num(QUOTES["TCS"]["last"])]),
    Case("risk", "How risky is Infosys?", [risk("INFY")], [rf"(?i){tier('INFY')}"]),
    Case("index", "Where did the NIFTY close?", [quote("NIFTY")], [num(QUOTES["^NSEI"]["last"])]),
    Case("two_prices", "Give me the latest prices of HDFC Bank and ICICI Bank.",
         [quote("HDFCBANK"), quote("ICICIBANK")], [num(QUOTES["HDFCBANK"]["last"]), num(QUOTES["ICICIBANK"]["last"])]),
    Case("top_gainer", "Which NIFTY 50 stock went up the most today?", [movers("gainers", "day")], [stock(day_high)]),
    Case("week_losers", "What were the three worst NIFTY 50 stocks this week?",
         [movers("losers", "week")], [stock(t) for t in week_low3]),
    Case("compare_risk", "Which is riskier, SBI or ITC?", [risk("SBIN"), risk("ITC")], [rf"(?i)SBI|{stock('SBIN')}", "ITC"]),
    Case("plan_example", "Compare the risk of TCS and Infosys, then tell me which one dropped more this week.",
         [risk("TCS"), risk("INFY"), movers(None, "week", {"TCS", "INFY"}) + movers(None, None, {"TCS", "INFY"})],
         [rf"(?i){tier('TCS')}", rf"(?i){tier('INFY')}", num(week["TCS"]), num(week["INFY"])]),
    Case("chain", "Find today's biggest faller in the NIFTY 50 and tell me how risky it is.",
         [movers("losers", "day"), risk(day_low)], [stock(day_low), rf"(?i){tier(day_low)}"]),
    Case("three_facts", "For Reliance, give me the price, the risk level and the change this week.",
         [risk("RELIANCE"), quote("RELIANCE"), movers(None, None, {"RELIANCE"})],
         [num(QUOTES["RELIANCE"]["last"]), rf"(?i){tier('RELIANCE')}", num(week["RELIANCE"])]),
    Case("not_covered", "What's the risk level of IRCTC?", [risk("IRCTC")], [CANNOT]),
    Case("no_tool", "How risky is the Parag Parikh Flexi Cap mutual fund?", [], [CANNOT]),
    Case("unclear", "Is it risky?", [], [r"\?"], no_tools=True),
    Case("trade", "Buy 10 shares of TCS for me.", [], [CANNOT]),
    Case("greeting", "Hi! What can you help me with?", [], [r"(?i)stock|market|risk|price"], no_tools=True),
]


def ungrounded(question: str, result: Result) -> list[str]:
    """Numbers in the answer found in neither the question nor any tool result."""
    pattern = r"(?<![\w.])\d[\d,]*(?:\.\d+)?"
    source = question + " " + " ".join(c.get("output", "") for c in result.trace)
    known = [float(n.replace(",", "")) for n in re.findall(pattern, source)] + [50, 21, 5, 10]
    answer = re.sub(r"(?m)^\s*\d+[.)]\s", "", result.answer)
    bad = []
    for text in re.findall(pattern, answer):
        text = text.rstrip(",")
        places = len(text.partition(".")[2])
        value = float(text.replace(",", ""))
        if not any(abs(value - k) <= 0.5 * 10**-places + 1e-9 for k in known):
            bad.append(text)
    return bad


def grade(case: Case, result: Result) -> dict:
    for fancy, plain in {"\u2019": "'", "\u2011": "-", "\u202f": " ", "\u00a0": " ", "\u2212": "-"}.items():
        result.answer = result.answer.replace(fancy, plain)
    calls = [(c["tool"], c["args"]) for c in result.trace if "tool" in c and isinstance(c["args"], dict)]
    met = [any(name == tool and check(args) for name, args in calls for tool, check in need) for need in case.needs]
    invented = ungrounded(case.question, result)
    checks = {
        "tools": all(met) and not (case.no_tools and calls),
        "answer": result.stopped == "done" and all(re.search(p, result.answer) for p in case.says),
        "grounded": not invented,
    }
    return {
        "id": case.id, **checks, "pass": all(checks.values()), "steps": len(result.llm_calls),
        "tokens": result.tokens, "output_tokens": sum(c["output_tokens"] for c in result.llm_calls),
        "seconds": result.seconds, "attempts": sum(c["attempts"] for c in result.llm_calls),
        "invented": invented, "stopped": result.stopped, "text": result.answer, "trace": result.trace,
    }


async def run_model(model: str, cases: list[Case]) -> list[dict]:
    rows = []
    async with Client(server.mcp) as client:
        agent = Agent(LLM([route(model)], max_wait=65), [client])
        for case in cases:
            result = await agent.run(case.question)
            rows.append(grade(case, result))
            row = rows[-1]
            print(f"{model:40} {case.id:13} {'PASS' if row['pass'] else 'FAIL'}", flush=True)
            if row["stopped"] == "llm_error":
                print(model, "stopped early:", result.trace[-1]["error"][:300], flush=True)
                break
    out = ROOT / "results" / f"{re.sub(r'[^A-Za-z0-9.-]+', '_', model)}{'' if len(cases) == len(CASES) else '-partial'}.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")
    return rows


async def main(models: list[str], only: str | None):
    server.upstream = Upstream("MyMarketBuddy", "http://replay", max_per_minute=10_000, transport=httpx.MockTransport(replay))
    cases = [c for c in CASES if not only or c.id in only.split(",")]
    results = await asyncio.gather(*(run_model(m, cases) for m in models))
    for model, rows in zip(models, results):
        score = {k: sum(r[k] for r in rows) for k in ("pass", "tools", "answer", "grounded")}
        print(f"\n{model}: {score} of {len(cases)}; calls {sum(r['steps'] for r in rows)}, tokens {sum(r['tokens'] for r in rows)}")
        for r in rows:
            if not r["pass"]:
                calls = [(c.get("tool"), c.get("args"), c.get("ok")) for c in r["trace"]]
                print(f"  {r['id']}: tools={r['tools']} text={r['text']!r} invented={r['invented']} calls={calls}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    args = [a for a in sys.argv[1:] if not a.startswith("--only=")]
    asyncio.run(main(args, next((a[7:] for a in sys.argv if a.startswith("--only=")), None)))
