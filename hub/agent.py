"""The hub agent: an LLM that loops over MCP tools until it can answer.

Works with any OpenAI-compatible provider; the models are configuration.
"""

import asyncio
import json
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import httpx
from mcp import Client

from hub.providers import Route, route
from mcp_servers.common.tls import tls_context

# From evals/bakeoff.py. Groq answers fastest but allows 100 requests a day per
# model; Gemma on Cloudflare then takes over with room for about 500 questions.
# Cloudflare's daily allowance is shared by all its models, so list only one.
DEFAULT_MODELS = [
    "groq:qwen/qwen3.8-27b",
    "cloudflare:@cf/google/gemma-4-26b-a4b-it",
    "groq:openai/gpt-oss-20b",
]

SYSTEM_PROMPT = """You are the assistant of Fetch Ville. You answer using the tools provided.
- Every price, percentage and risk level you state must come from a tool result in this conversation. Never guess or use memory for them.
- Call several tools at once when the calls do not depend on each other.
- If a tool fails, or no tool covers the request, say so plainly.
- If the request is unclear, ask one short question instead of guessing.
- You can only look things up. You cannot buy, sell, apply or send anything.
- Answer in one to four short plain sentences."""


Listener = Callable[[dict[str, Any]], Awaitable[None]]


async def _ignore(event: dict[str, Any]) -> None:
    pass


class LLMError(Exception):
    pass


@dataclass
class LLM:
    """Tries each model in order, moving on when one is rate limited or down."""

    routes: list[Route] = field(default_factory=lambda: [route(m) for m in DEFAULT_MODELS])
    max_wait: float = 1  # longest pause for a rate limit; the next model answers in about 2s
    transport: httpx.AsyncBaseTransport | None = None
    answer_tokens: int = 1500
    _client: httpx.AsyncClient | None = field(default=None, init=False, repr=False)

    async def aclose(self) -> None:
        if self._client:
            await self._client.aclose()
            self._client = None

    async def chat(self, messages: list[dict], tools: list[dict]) -> tuple[dict, dict]:
        """Returns (assistant message, {model, tokens, attempts})."""
        problems, attempts = [], 0
        if self._client is None:  # kept open: a new connection per call is slow
            self._client = httpx.AsyncClient(timeout=60, transport=self.transport, verify=tls_context())
        for target in self.routes:
            url, headers = f"{target.base_url}/chat/completions", {"Authorization": f"Bearer {target.api_key}"}
            body = {"model": target.model, "messages": messages, "temperature": 0, "max_completion_tokens": self.answer_tokens}
            body |= target.extra
            if tools:
                body["tools"] = tools
            for _ in range(4):
                attempts += 1
                try:
                    response = await self._client.post(url, json=body, headers=headers)
                except httpx.TransportError as exc:
                    problems.append(f"{target.name}: {type(exc).__name__}")
                    break
                if response.status_code == 200:
                    data = response.json()
                    info = {"model": target.name, "tokens": data["usage"]["total_tokens"], "attempts": attempts}
                    info["output_tokens"] = data["usage"].get("completion_tokens", 0)
                    return data["choices"][0]["message"], info
                problems.append(f"{target.name}: HTTP {response.status_code} {response.text[:200]}")
                if response.status_code == 429:
                    wait = float(response.headers.get("retry-after", 5))
                    if wait > self.max_wait:
                        break
                    await asyncio.sleep(wait)
                elif "tool_use_failed" not in response.text:  # malformed tool call: worth another try
                    break
        raise LLMError("; ".join(problems))


@dataclass
class Result:
    answer: str
    stopped: str  # "done", "step_limit", "token_limit" or "llm_error"
    trace: list[dict] = field(default_factory=list)
    llm_calls: list[dict] = field(default_factory=list)
    seconds: float = 0

    @property
    def tokens(self) -> int:
        return sum(c["tokens"] for c in self.llm_calls)


def _split_glued(calls: list[dict]) -> list[dict]:
    """Gemma on Cloudflare can merge parallel calls to one tool into a single
    call with arguments like {"ticker":"A"}{"ticker":"B"}. Undo that."""
    result = []
    for call in calls:
        text = (call["function"].get("arguments") or "").strip()
        parts, position = [], 0
        try:
            while position < len(text):
                value, position = json.JSONDecoder().raw_decode(text, position)
                parts.append(value)
                while position < len(text) and text[position].isspace():
                    position += 1
        except ValueError:
            parts = []
        if len(parts) > 1 and all(isinstance(p, dict) for p in parts):
            for number, part in enumerate(parts):
                function = {**call["function"], "arguments": json.dumps(part)}
                result.append({**call, "id": f"{call['id']}-{number}", "function": function})
        else:
            result.append(call)
    return result


def _loads(text: str | None) -> dict:
    try:
        value = json.loads(text or "{}")
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def _valid_json(function: dict) -> str:
    try:
        json.loads(function["arguments"])
        return function["arguments"]
    except (KeyError, TypeError, ValueError):
        return "{}"


class Agent:
    def __init__(self, llm: LLM, clients: list[Client], *, max_steps: int = 6, max_tokens: int = 15000):
        self.llm, self.clients = llm, clients
        self.max_steps, self.max_tokens = max_steps, max_tokens
        self._owner: dict[str, Client] = {}
        self._tools: list[dict] = []

    async def load_tools(self) -> None:
        self._owner, self._tools = {}, []
        for client in self.clients:
            for tool in (await client.list_tools()).tools:
                if tool.name in self._owner:
                    raise ValueError(f"two servers offer a tool named {tool.name}")
                self._owner[tool.name] = client
                function = {"name": tool.name, "description": tool.description, "parameters": tool.input_schema}
                self._tools.append({"type": "function", "function": function})

    async def run(self, question: str, history: list[dict] | None = None, on_event: Listener = _ignore) -> Result:
        """history: earlier {"role", "content"} turns. on_event hears each tool start and end."""
        if not self._tools:
            await self.load_tools()
        started = time.monotonic()
        result = Result("", "step_limit")
        messages: list[dict] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            *(history or []),
            {"role": "user", "content": question},
        ]
        for step in range(1, self.max_steps + 1):
            try:
                message, info = await self.llm.chat(messages, self._tools)
            except LLMError as exc:
                result.stopped, result.answer = "llm_error", "The assistant is busy right now. Please try again later."
                result.trace.append({"step": step, "error": str(exc)})
                break
            result.llm_calls.append(info)
            calls = _split_glued(message.get("tool_calls") or [])
            if not calls:
                content = re.sub(r"<think>.*?</think>", "", message.get("content") or "", flags=re.S)
                result.stopped, result.answer = "done", content.strip()
                break
            if result.tokens >= self.max_tokens:
                result.stopped = "token_limit"
                break
            outputs = await asyncio.gather(*(self._call(step, c["function"], result.trace, on_event) for c in calls))
            # Providers reject a conversation that contains malformed arguments, so blank those out.
            echoed = [{**c, "function": {**c["function"], "arguments": _valid_json(c["function"])}} for c in calls]
            messages.append({"role": "assistant", "content": message.get("content") or "", "tool_calls": echoed})
            for call, output in zip(calls, outputs):
                messages.append({"role": "tool", "tool_call_id": call["id"], "content": output})
        if result.stopped in ("step_limit", "token_limit"):
            result.answer = "I couldn't finish this within my limits. Try a smaller question."
        result.seconds = round(time.monotonic() - started, 2)
        return result

    async def _call(self, step: int, function: dict, trace: list[dict], on_event: Listener) -> str:
        name = function["name"]
        entry: dict[str, Any] = {"step": step, "tool": name, "args": function.get("arguments"), "ok": False}
        trace.append(entry)
        number, started = len(trace), time.monotonic()
        await on_event({"type": "tool_start", "id": number, "tool": name, "args": _loads(function.get("arguments"))})
        try:
            entry["args"] = json.loads(function.get("arguments") or "{}") or {}
            if name not in self._owner:
                raise ValueError(f"there is no tool named {name}")
            reply = await self._owner[name].call_tool(name, entry["args"])
            entry["ok"] = not reply.is_error
            if reply.structured_content is not None and entry["ok"]:
                output = json.dumps(reply.structured_content, ensure_ascii=False, separators=(",", ":"))
            else:
                output = "\n".join(getattr(c, "text", "") for c in reply.content)
        except Exception as exc:  # noqa: BLE001 - the model gets the reason and can recover
            output = f"{type(exc).__name__}: {exc}"
        entry["output"] = output if entry["ok"] else f"ERROR: {output}"
        seconds = round(time.monotonic() - started, 1)
        await on_event({"type": "tool_end", "id": number, "tool": name, "ok": entry["ok"], "seconds": seconds})
        return entry["output"]
