"""Web API for the hub: python -m uvicorn hub.api:app --port 8001
Streams each tool call as it happens, and serves the built site from web/dist."""

import asyncio
import json
import logging
import os
import re
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from mcp import Client
from pydantic import BaseModel, Field

from hub import clerk, reader
from hub.agent import LLM, Agent, LLMError
from hub.limits import LimitReached, Limits
from hub.uploads import Uploads
from mcp_servers.common.upstream import Upstream, UpstreamError
from mcp_servers.data import pipeline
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
reading_limits = Limits(per_minute=10, per_day=40, everyone_per_day=300, running=3)
clerk_limits = Limits(per_minute=10, per_day=60, everyone_per_day=400, running=4)
uploads = Uploads()
# MyMarketBuddy only answers its own site's pages, so the Market house's desks go through here.
desk_market = Upstream("MyMarketBuddy", market.API_URL, max_concurrent=4, max_per_minute=90)
MARKET_PAGES = {  # path: (query fields, seconds to keep)
    "market/universe": ((), 86400), "market/status": ((), 60), "market/indices": ((), 60), "market/movers": ((), 120),
    "market/results-calendar": ((), 3600), "market/instrument": (("symbol",), 60), "market/chart": (("symbol", "range"), 300),
    "stocks/risk": (("ticker",), 3600), "stocks/fundamentals": (("symbol",), 1800), "stocks/news": (("symbol",), 1800),
    "stocks/factors": (("symbol",), 3600), "kb/docs": ((), 86400),
}
SAMPLES = json.loads((Path(talent.__file__).parent / "sample_hiring.json").read_text(encoding="utf-8"))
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


def _start(limit: Limits, request: Request) -> None:
    try:
        limit.start(_visitor(request))
    except LimitReached as exc:
        raise HTTPException(429, str(exc)) from exc


def _dataset(key: str) -> Dataset:
    data = sample() if key == "sample" else uploads.get(key)
    if data is None:
        raise HTTPException(410, "Your file has expired. Upload it again.")
    return data


@app.get("/api/data/{key}")
async def describe_data(key: str):
    data = _dataset(key)
    tables = [{"name": t["name"], "rows": t["rows"], "columns": [c["name"] for c in t["columns"]]} for t in data.tables]
    return {"id": key, "name": "Sample guest list" if key == "sample" else data.name, "tables": tables, "ask": data.suggestions()}


@app.get("/api/data/{key}/rows")
async def rows(key: str, table: str = Query(max_length=60), offset: int = Query(0, ge=0, le=100_000)):
    data = _dataset(key)
    if table not in {t["name"] for t in data.tables}:
        raise HTTPException(404, "No such table.")
    try:
        return await asyncio.to_thread(data.query, f'SELECT * FROM "{table}" LIMIT 51 OFFSET {offset}')
    except DataError as exc:
        raise HTTPException(422, str(exc)) from exc


class Question(BaseModel):
    question: str = Field(min_length=2, max_length=400)


@app.post("/api/data/{key}/question")
async def question(key: str, body: Question, request: Request):
    data = _dataset(key)
    _start(limits, request)
    try:
        result = await pipeline.answer(data, body.question)
        return {**result, "answer": await pipeline.summarize(body.question, result)}
    except DataError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        limits.finish()


@app.get("/api/market/{path:path}")
async def market_page(path: str, request: Request):
    fields, ttl = MARKET_PAGES.get(path, ((), 86400))
    if path not in MARKET_PAGES and not re.fullmatch(r"kb/docs/[a-z0-9_]{1,60}", path):
        raise HTTPException(404, "No such page.")
    params = {f: request.query_params.get(f, "") for f in fields}
    if not all(re.fullmatch(r"[A-Za-z0-9^&.-]{1,20}", v) for v in params.values()):
        raise HTTPException(422, "Unknown stock.")
    return await _market(desk_market.get(f"/{path}", params, ttl=ttl, timeout=45))


class Holding(BaseModel):
    symbol: str = Field(pattern=r"^[A-Za-z0-9^&.-]{1,20}$")
    qty: float = Field(gt=0, le=1e9)
    avg_price: float | None = Field(default=None, gt=0, le=1e9)


class Portfolio(BaseModel):
    holdings: list[Holding] = Field(min_length=1, max_length=30)


@app.post("/api/market/portfolio")
async def portfolio(body: Portfolio, request: Request):
    _start(clerk_limits, request)
    try:
        return await _market(desk_market.post("/portfolio/analyze", json=body.model_dump(), timeout=60))
    finally:
        clerk_limits.finish()


async def _market(call):
    try:
        return await call
    except UpstreamError as exc:
        raise HTTPException(404 if exc.status == 404 else 502, str(exc)) from exc


@app.post("/api/read")
async def read(request: Request, kind: Literal["resume", "jd"], name: str = Query("text.txt", max_length=200)):
    """A CV or job description (the raw file is the body) as structured data. Not stored."""
    _start(reading_limits, request)
    try:
        content = bytearray()
        async for chunk in request.stream():
            content += chunk
            if len(content) > reader.MAX_BYTES:
                raise HTTPException(413, "That file is too big. The limit is 5 MB.")
        text = await asyncio.to_thread(reader.extract_text, name, bytes(content))
        return await reader.structure(kind, text)
    except reader.ReadError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        reading_limits.finish()


@app.get("/api/samples")
async def samples():
    """Made-up CVs and a job description, for trying the Career house."""
    return {"resume": talent.SAMPLE_CV, **SAMPLES}


class ClerkRequest(BaseModel):
    room: Literal["job_seeker", "recruiter", "market"]
    text: str = Field(min_length=2, max_length=400)
    desk: str = Field(default="", max_length=20)
    board: list[str] = Field(default=[], max_length=30)


@app.post("/api/clerk")
async def ask_clerk(body: ClerkRequest, request: Request):
    _start(clerk_limits, request)
    try:
        return await clerk.direct(body.room, body.text, body.desk, [b[:120] for b in body.board])
    except LLMError as exc:
        raise HTTPException(503, "The clerk is busy right now. The desks still work.") from exc
    finally:
        clerk_limits.finish()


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
