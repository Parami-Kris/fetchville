import asyncio
import sys
from pathlib import Path

import httpx
import pytest
from mcp import Client, StdioServerParameters

from mcp_servers.common.upstream import Upstream
from mcp_servers.market import server

MOVERS = [
    {"ticker": t, "name": t, "sector": "IT", "last": 100.0, "change_pct": d, "change_5d_pct": w}
    for t, d, w in [("TCS", -1.0, -2.56), ("INFY", -2.03, -1.4), ("SBIN", 1.5, 3.0), ("ITC", 0.0, 0.0)]
]
RISK = {
    "ticker": "TCS", "as_of": "2026-12-24", "sector": "IT", "predicted_fwd_vol_21d": 0.21534, "risk_tier": "Low",
    "current_vol_21d": 0.2, "current_vol_63d": 0.25, "beta_126d": None, "sector_corr_63d": 0.7, "india_vix": 12.0,
    "tier_thresholds": {"low_max": 0.22, "medium_max": 0.3},
}


class Api:
    """Fake MyMarketBuddy backend. `replies` override the defaults in order."""

    def __init__(self):
        self.calls, self.replies, self.active, self.peak = [], [], 0, 0

    async def __call__(self, request):
        self.calls.append(request.url)
        self.active += 1
        self.peak = max(self.peak, self.active)
        await asyncio.sleep(0.01)
        self.active -= 1
        if self.replies:
            reply = self.replies.pop(0)
            if isinstance(reply, Exception):
                raise reply
            return reply
        path = request.url.path
        if path == "/market/movers":
            return httpx.Response(200, json=MOVERS)
        if path == "/stocks/risk":
            return httpx.Response(200, json=RISK)
        symbols = request.url.params["symbols"].split(",")
        return httpx.Response(200, json=[{"symbol": f"{s}.NS", "last": 10.5} for s in symbols if s != "NOPE"])


@pytest.fixture
def api(monkeypatch):
    fake = Api()
    monkeypatch.setattr(
        server, "upstream", Upstream("MyMarketBuddy", "http://test", retry_delay=0, transport=httpx.MockTransport(fake))
    )
    return fake


async def call(tool, **args):
    async with Client(server.mcp) as client:
        return await client.call_tool(tool, args)


async def ok(tool, **args):
    result = await call(tool, **args)
    assert not result.is_error, result.content
    return result.structured_content


async def error(tool, **args):
    result = await call(tool, **args)
    assert result.is_error
    return result.content[0].text


async def test_lists_exactly_the_working_tools():
    async with Client(server.mcp) as client:
        tools = (await client.list_tools()).tools
    assert {t.name for t in tools} == {"get_quote", "stock_risk", "market_movers"}
    assert all(t.description and t.annotations.read_only_hint for t in tools)


async def test_quote_normalises_symbols(api):
    data = await ok("get_quote", symbols=[" tcs", "TCS", "infy"])
    assert api.calls[0].params["symbols"] == "INFY,TCS"
    assert [q["last"] for q in data["quotes"]] == [10.5, 10.5]


async def test_quote_zero_means_missing_when_market_is_closed(api):
    api.replies = [httpx.Response(200, json=[{"symbol": "TCS.NS", "last": 10.5, "change": 0, "low": 0.0, "volume": 0}])]
    quote = (await ok("get_quote", symbols=["TCS"]))["quotes"][0]
    assert (quote["low"], quote["volume"], quote["change"]) == (None, None, 0)


async def test_quote_errors(api):
    assert "No data for NOPE" in await error("get_quote", symbols=["NOPE"])
    assert "not a valid symbol" in await error("get_quote", symbols=["TCS,INFY"])
    await error("get_quote", symbols=[])
    await error("get_quote", symbols=["TCS"] * 11)
    assert [c.path for c in api.calls] == ["/market/quotes", "/market/movers"]


async def test_near_miss_tickers_get_a_suggestion(api):
    api.replies = [httpx.Response(404, json={"detail": "the risk model covers NIFTY 50 stocks only"})]
    assert "Did you mean SBIN (SBIN)?" in await error("stock_risk", ticker="SBI")
    partial = await ok("get_quote", symbols=["NOPE", "TCS"])
    assert len(partial["quotes"]) == 1 and partial["notes"] == ["No data for NOPE."]


async def test_risk_converts_to_percent_and_keeps_missing_values(api):
    data = await ok("stock_risk", ticker="tcs")
    assert (data["risk_tier"], data["predicted_volatility_pct"], data["beta_vs_nifty"]) == ("Low", 21.53, None)


async def test_risk_passes_on_the_backend_reason(api):
    api.replies = [httpx.Response(404, json={"detail": "the risk model covers NIFTY 50 stocks only"})]
    assert "NIFTY 50 stocks only" in await error("stock_risk", ticker="ZZZZ")
    assert [c.path for c in api.calls] == ["/stocks/risk", "/market/movers"]


async def test_movers_sorting_and_filtering(api):
    day = await ok("market_movers", direction="losers")
    assert [m["ticker"] for m in day["movers"]] == ["INFY", "TCS"]
    week = await ok("market_movers", direction="losers", period="week", tickers=["INFY", "TCS", "ZZZ"])
    assert [m["ticker"] for m in week["movers"]] == ["TCS", "INFY"]
    assert week["not_found"] == ["ZZZ"]
    assert len(api.calls) == 1  # second call came from the cache


async def test_retries_server_errors_once(api):
    api.replies = [httpx.Response(502)]
    await ok("market_movers", direction="gainers")
    assert len(api.calls) == 2


async def test_reports_outage_after_one_retry(api):
    api.replies = [httpx.ConnectError("x"), httpx.ConnectError("x")]
    assert "unreachable" in await error("market_movers", direction="gainers")
    assert len(api.calls) == 2


async def test_timeout_is_not_retried(api):
    api.replies = [httpx.ReadTimeout("x")]
    assert "warming up" in await error("stock_risk", ticker="TCS")
    assert len(api.calls) == 1


async def test_usage_limits(api):
    server.upstream.max_per_minute = 3
    results = await asyncio.gather(
        *(server.upstream.get("/market/quotes", {"symbols": s}, ttl=60) for s in "ABCDE"), return_exceptions=True
    )
    assert sum(isinstance(r, Exception) for r in results) == 2
    assert len(api.calls) == 3 and api.peak == 2


async def test_identical_concurrent_calls_share_one_request(api):
    await asyncio.gather(*(server.upstream.get("/market/movers", ttl=60) for _ in range(5)))
    assert len(api.calls) == 1


@pytest.mark.live
async def test_live_multi_step_question():
    """Compare TCS and INFY risk, and which fell more this week. Sequential on
    purpose: the real backend is a very small VM. Runs over stdio, as Claude
    Desktop would."""
    params = StdioServerParameters(
        command=sys.executable, args=["-m", "mcp_servers.market.server"], cwd=Path(__file__).parents[1]
    )
    async with Client(params) as client:
        for tool, args in [
            ("market_movers", {"direction": "losers", "period": "week", "tickers": ["TCS", "INFY"]}),
            ("get_quote", {"symbols": ["TCS", "INFY"]}),
            ("stock_risk", {"ticker": "TCS"}),
            ("stock_risk", {"ticker": "INFY"}),
        ]:
            result = await client.call_tool(tool, args)
            print(tool, result.structured_content or result.content)
            assert not result.is_error, result.content
