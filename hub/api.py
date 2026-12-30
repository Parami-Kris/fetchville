"""Web API for the hub: python -m uvicorn hub.api:app --port 8001
Streams each tool call as it happens, and serves the built site from web/dist."""

import asyncio
import json
import logging
import os
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from mcp import Client
from pydantic import BaseModel, Field

from hub.agent import LLM, Agent
from hub.limits import LimitReached, Limits
from hub.uploads import Uploads
from mcp_servers.data.dataset import MAX_BYTES, DataError, Dataset
from mcp_servers.data.server import make_server, sample
from mcp_servers.market import server as market
from mcp_servers.talent import server as talent

log = logging.getLogger(__name__)
HOUSES = {"market": market.mcp, "career": talent.mcp}
HEARTBEAT = 10  # seconds; the page gives up after 35 without hearing anything
SITE = Path(__file__).parents[1] / "web" / "dist"

app = FastAPI(title="Fetch Ville", docs_url=None, redoc_url=None)
# Sites on other addresses, such as GitHub Pages, whose pages may use this API.
if origins := [o.strip() for o in os.environ.get("HUB_ORIGINS", "").split(",") if o.strip()]:
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"])
limits = Limits(
    per_day=int(os.environ.get("HUB_VISITOR_PER_DAY", "20")),
    everyone_per_day=int(os.environ.get("HUB_TOTAL_PER_DAY", "300")),
)
upload_limits = Limits(per_minute=4, per_day=20, everyone_per_day=300, running=2)
uploads = Uploads()
talent.talent.public = True  # visitors get the sample CV, even if the owner's login is configured


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=1500)


class Ask(BaseModel):
    question: str = Field(min_length=2, max_length=400)
    history: list[Turn] = Field(default=[], max_length=6)
    house: Literal["market", "career", "data"] | None = None
    data: str | None = Field(default=None, max_length=64)  # id of an uploaded file


def _visitor(request: Request) -> str:
    # Behind a host's proxy the real address is the first forwarded one. It can
    # be faked, which is why there is also a limit for everyone together.
    if os.environ.get("HUB_BEHIND_PROXY") and (forwarded := request.headers.get("x-forwarded-for")):
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.post("/api/data")
async def upload(request: Request, name: str = Query(max_length=200)):
    """The raw file is the request body."""
    try:
        upload_limits.start(_visitor(request))
    except LimitReached as exc:
        raise HTTPException(429, "Too many uploads right now. Try again later.") from exc
    try:
        content = bytearray()
        async for chunk in request.stream():
            content += chunk
            if len(content) > MAX_BYTES:
                raise HTTPException(413, f"That file is too big. The limit is {MAX_BYTES // 1024 // 1024} MB.")
        data = await asyncio.to_thread(Dataset.load, name, bytes(content))
    except DataError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        upload_limits.finish()
    tables = [{"name": t["name"], "rows": t["rows"], "columns": [c["name"] for c in t["columns"]]} for t in data.tables]
    return {"id": uploads.add(data), "name": data.name, "tables": tables, "ask": data.suggestions()}


@app.delete("/api/data/{key}", status_code=204)
async def forget(key: str):
    uploads.remove(key)


@app.post("/api/ask")
async def ask(body: Ask, request: Request):
    question = body.question.strip()
    if len(question) < 2:
        raise HTTPException(422, "Type a question first.")
    data = uploads.get(body.data) if body.data else None
    if body.data and data is None:
        raise HTTPException(410, "Your file has expired. Upload it again.")
    houses = {**HOUSES, "data": make_server(data or sample(), uploaded=data is not None)}
    try:
        left = limits.start(_visitor(request))
    except LimitReached as exc:
        raise HTTPException(429, str(exc)) from exc

    events: asyncio.Queue[dict | None] = asyncio.Queue()

    async def work():
        try:
            async with AsyncExitStack() as stack:
                llm = LLM()
                stack.push_async_callback(llm.aclose)
                servers = [houses[body.house]] if body.house else houses.values()
                clients = [await stack.enter_async_context(Client(s)) for s in servers]
                history = [t.model_dump() for t in body.history]
                result = await Agent(llm, clients).run(question, history, events.put)
                await events.put(
                    {"type": "answer", "text": result.answer, "ok": result.stopped == "done", "seconds": result.seconds}
                )
        except Exception:
            log.exception("question failed")
            await events.put({"type": "answer", "text": "Something went wrong. Please try again.", "ok": False, "seconds": 0})
        finally:
            limits.finish()
            await events.put(None)

    task = asyncio.create_task(work())

    async def stream():
        try:
            yield f":{' ' * 2048}\n\n"  # filler and heartbeats: hosts' proxies may hold back small or quiet replies
            yield _line({"type": "start", "left": left})
            while True:
                try:
                    event = await asyncio.wait_for(events.get(), HEARTBEAT)
                except TimeoutError:
                    yield ": still working\n\n"
                    continue
                if event is None:
                    break
                yield _line(event)
        finally:
            task.cancel()  # the visitor left: stop spending

    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return StreamingResponse(stream(), media_type="text/event-stream", headers=headers)


def _line(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


if SITE.exists():
    app.mount("/", StaticFiles(directory=SITE, html=True))
else:

    @app.get("/")
    async def home():
        return {"status": "ok", "message": "Fetch Ville backend is running"}
