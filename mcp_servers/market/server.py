"""MCP server for MyMarketBuddy: quotes, stock risk and market movers.

Run over stdio:  python -m mcp_servers.market.server
"""

import os
import re
from typing import Annotated, Any, Literal

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

from mcp_servers.common.upstream import Upstream, UpstreamError

API_URL = os.environ.get("MARKET_API_URL", "https://api.mymarketbuddy.co")
SYMBOL = re.compile(r"^\^?[A-Z0-9][A-Z0-9&.\-]{0,19}$")
READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=True)

upstream = Upstream("MyMarketBuddy", API_URL)
mcp = MCPServer(
    "market",
    instructions="Indian (NSE) stock market data from MyMarketBuddy. Prices are in INR. "
    "Report numbers exactly as returned. This is information, not investment advice.",
)


async def _get(path: str, params: dict[str, str] | None = None, **kwargs):
    try:
        return await upstream.get(path, params, **kwargs)
    except UpstreamError as exc:
        raise ToolError(str(exc)) from exc


def _symbol(raw: str) -> str:
    symbol = raw.strip().upper()
    if not SYMBOL.match(symbol):
        raise ToolError(f"{raw!r} is not a valid symbol. Use an NSE ticker such as TCS or INFY.")
    return symbol


async def _suggest(symbol: str) -> str:
    """' Did you mean ...?' for near misses such as SBI -> SBIN, or ''."""
    try:
        rows = await upstream.get("/market/movers", ttl=30)
    except UpstreamError:
        return ""
    query = symbol.removesuffix(".NS")
    close = [r for r in rows if query != r["ticker"] and (r["ticker"].startswith(query) or query in r["name"].upper())]
    names = " or ".join(f"{r['ticker']} ({r['name']})" for r in close[:3])
    return f" Did you mean {names}?" if close else ""


def _pct(fraction: float | None) -> float | None:
    return None if fraction is None else round(fraction * 100, 2)


@mcp.tool(annotations=READ_ONLY)
async def get_quote(
    symbols: Annotated[
        list[str], Field(min_length=1, max_length=10, description="NSE tickers, e.g. ['TCS', 'INFY'], or 'NIFTY'")
    ],
) -> dict[str, Any]:
    """Latest price and today's change for up to 10 NSE stocks or indices.
    For the change over the past week, use market_movers with tickers."""
    wanted = sorted({_symbol(s) for s in symbols})
    rows = await _get("/market/quotes", {"symbols": ",".join(wanted)}, ttl=10)
    fields = ("symbol", "name", "last", "prev_close", "change", "change_pct", "open", "high", "low", "volume", "updated")
    quotes = [{f: row.get(f) for f in fields} for row in rows]
    for quote in quotes:
        # Outside market hours the backend sends 0 for these, meaning "no data".
        for field in ("open", "high", "low", "volume"):
            quote[field] = quote[field] or None
    # Indices come back under another name (NIFTY -> ^NSEI), so only check when some are missing.
    found = {q["symbol"].removesuffix(".NS") for q in quotes}
    missing = [w for w in wanted if w.removesuffix(".NS") not in found] if len(quotes) < len(wanted) else []
    notes = [f"No data for {w}.{await _suggest(w)}" for w in missing]
    if not quotes:
        raise ToolError(" ".join(notes))
    return {"currency": "INR", "quotes": quotes, "notes": notes}


@mcp.tool(annotations=READ_ONLY)
async def stock_risk(ticker: Annotated[str, Field(description="NIFTY 50 ticker, e.g. TCS")]) -> dict[str, Any]:
    """Risk tier (Low, Medium or High) for one NIFTY 50 stock, from a trained model
    that predicts annualised volatility over the next 21 trading days. Higher is riskier."""
    symbol = _symbol(ticker)
    try:
        data = await upstream.get("/stocks/risk", {"ticker": symbol}, ttl=3600, timeout=45)
    except UpstreamError as exc:
        hint = await _suggest(symbol) if "NIFTY 50 stocks only" in str(exc) else ""
        raise ToolError(f"{symbol}: {exc}{hint}") from exc
    thresholds = data["tier_thresholds"]
    return {
        "ticker": data["ticker"],
        "sector": data["sector"],
        "as_of": data["as_of"],
        "risk_tier": data["risk_tier"],
        "predicted_volatility_pct": _pct(data["predicted_fwd_vol_21d"]),
        "current_volatility_21d_pct": _pct(data["current_vol_21d"]),
        "current_volatility_63d_pct": _pct(data["current_vol_63d"]),
        "beta_vs_nifty": None if data["beta_126d"] is None else round(data["beta_126d"], 2),
        "tier_limits_pct": {"low_up_to": _pct(thresholds["low_max"]), "medium_up_to": _pct(thresholds["medium_max"])},
    }


@mcp.tool(annotations=READ_ONLY)
async def market_movers(
    direction: Annotated[Literal["gainers", "losers"], Field(description="Sort biggest rise or biggest fall first")],
    period: Annotated[Literal["day", "week"], Field(description="'week' is the last 5 trading sessions")] = "day",
    tickers: Annotated[
        list[str] | None, Field(max_length=10, description="Only compare these stocks, e.g. ['TCS', 'INFY']")
    ] = None,
    limit: Annotated[int, Field(ge=1, le=20)] = 5,
) -> dict[str, Any]:
    """Biggest NIFTY 50 risers or fallers over a day or week. Pass tickers to
    compare specific stocks, e.g. which of TCS and INFY fell more this week."""
    rows = await _get("/market/movers", ttl=30)
    field = "change_5d_pct" if period == "week" else "change_pct"
    missing: list[str] = []
    if tickers:
        wanted = {_symbol(t).removesuffix(".NS") for t in tickers}
        rows = [r for r in rows if r["ticker"] in wanted]
        missing = sorted(wanted - {r["ticker"] for r in rows})
        if not rows:
            raise ToolError(f"Not in the NIFTY 50 list: {', '.join(missing)}.")
    else:
        # A quiet or one-sided day should not list risers as "losers".
        rows = [r for r in rows if (r[field] > 0 if direction == "gainers" else r[field] < 0)]
    rows = sorted(rows, key=lambda r: r[field], reverse=direction == "gainers")[: max(limit, len(tickers or []))]
    fields = ("ticker", "name", "sector", "last", "change_pct", "change_5d_pct")
    return {
        "direction": direction,
        "period": period,
        "movers": [{f: r[f] for f in fields} for r in rows],
        "not_found": missing,
    }


if __name__ == "__main__":
    mcp.run()
