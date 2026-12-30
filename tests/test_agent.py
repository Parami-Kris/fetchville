import json
import ssl

import httpx
import pytest
from mcp import Client
from mcp.server import MCPServer

from hub.agent import LLM, Agent
from hub.providers import Route, route
from mcp_servers.common.tls import tls_context

mcp = MCPServer("fake")


@mcp.tool()
async def double(n: int) -> dict[str, int]:
    """Double a number."""
    return {"result": n * 2}


def says(text=None, calls=()):
    tool_calls = [
        {"id": f"c{i}", "type": "function", "function": {"name": n, "arguments": a}} for i, (n, a) in enumerate(calls)
    ]
    message = {"role": "assistant", "content": text, **({"tool_calls": tool_calls} if calls else {})}
    return httpx.Response(200, json={"choices": [{"message": message}], "usage": {"total_tokens": 100}})


async def run(replies, models=("a",), **limits):
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        return replies.pop(0) if len(replies) > 1 else replies[0]

    llm = LLM([Route(m, m, "http://llm/v1", "key") for m in models], transport=httpx.MockTransport(handler))
    async with Client(mcp) as client:
        return await Agent(llm, [client], **limits).run("q"), sent


async def test_runs_tools_then_answers():
    result, sent = await run([says(calls=[("double", '{"n":2}'), ("double", '{"n":5}')]), says("<think>x</think>4 and 10")])
    assert (result.answer, result.stopped, result.tokens) == ("4 and 10", "done", 200)
    assert [json.loads(c["output"]) for c in result.trace] == [{"result": 4}, {"result": 10}]
    assert [m["tool_call_id"] for m in sent[1]["messages"] if m["role"] == "tool"] == ["c0", "c1"]


@pytest.mark.parametrize("name,args", [("nope", "{}"), ("double", "{bad"), ("double", '{"n":"x"}')])
async def test_bad_tool_calls_go_back_to_the_model(name, args):
    result, sent = await run([says(calls=[(name, args)]), says("sorry")])
    assert result.stopped == "done" and not result.trace[0]["ok"]
    assert sent[1]["messages"][-1]["content"].startswith("ERROR")
    json.loads(sent[1]["messages"][-2]["tool_calls"][0]["function"]["arguments"])  # never echo broken JSON


async def test_glued_parallel_calls_are_split():
    result, sent = await run([says(calls=[("double", '{"n":2} {"n":5}')]), says("ok")])
    assert [json.loads(c["output"]) for c in result.trace] == [{"result": 4}, {"result": 10}]
    asked = [c["id"] for c in sent[1]["messages"][-3]["tool_calls"]]
    assert asked == [m["tool_call_id"] for m in sent[1]["messages"][-2:]] and len(set(asked)) == 2


async def test_stops_at_limits():
    loop = [says(calls=[("double", '{"n":1}')])]
    result, sent = await run(loop, max_steps=3)
    assert result.stopped == "step_limit" and len(sent) == 3 and "limits" in result.answer
    assert (await run(loop, max_tokens=150))[0].stopped == "token_limit"


async def test_falls_back_when_rate_limited():
    limited = httpx.Response(429, headers={"retry-after": "900"}, json={})
    result, sent = await run([limited, says("ok")], models=("a", "b"))
    assert [s["model"] for s in sent] == ["a", "b"] and result.llm_calls[0]["model"] == "b"
    assert (await run([limited], models=("a", "b")))[0].stopped == "llm_error"


async def test_route_extras_are_sent():
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        return says("ok")

    llm = LLM([Route("a", "a", "http://llm/v1", "key", {"flag": 1})], transport=httpx.MockTransport(handler))
    await llm.chat([], [])
    await llm.aclose()
    assert sent[0]["flag"] == 1


def test_routes_read_settings_and_hide_secrets(monkeypatch):
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acc123")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "tok456")
    target = route("cloudflare:@cf/x/y")
    assert target.model == "@cf/x/y" and "acc123" in target.base_url and target.api_key == "tok456"
    assert "acc123" not in repr(target) and "tok456" not in repr(target)
    with pytest.raises(ValueError):
        route("nope:x")


def test_certificate_checks_stay_on():
    context = tls_context()
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
