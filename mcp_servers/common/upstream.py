"""Shared HTTP client for the MCP servers that wrap an existing project's API.

The backends are small (MyMarketBuddy runs on a 1 GB VM), so every call goes
through a cache, a concurrency cap and a per-minute budget.
"""

import asyncio
import logging
import time
from collections import deque
from typing import Any

import httpx

from mcp_servers.common.tls import tls_context

log = logging.getLogger(__name__)


class UpstreamError(Exception):
    """A failure with a message that is safe and useful to show the agent."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class Upstream:
    def __init__(
        self,
        name: str,
        base_url: str,
        *,
        max_concurrent: int = 2,
        max_per_minute: int = 30,
        max_per_day: int | None = None,
        retry_delay: float = 1.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.name = name
        self.base_url = base_url
        self.max_per_minute = max_per_minute
        self.max_per_day = max_per_day
        self.retry_delay = retry_delay
        self._transport = transport
        self._slots = asyncio.Semaphore(max_concurrent)
        self._sent: deque[float] = deque()
        self._cache: dict[tuple, tuple[float, Any]] = {}
        self._locks: dict[tuple, asyncio.Lock] = {}

    async def post(self, path: str, *, timeout: float = 20, **request: Any) -> Any:
        """POST and return JSON. Never cached or retried."""
        async with self._slots:
            return await self._fetch("POST", path, timeout, request)

    async def get(
        self,
        path: str,
        params: dict[str, str] | None = None,
        *,
        ttl: float,
        timeout: float = 20,
        headers: dict[str, str] | None = None,
    ) -> Any:
        """GET JSON. Identical concurrent calls share one upstream request.
        Headers are not part of the cache key: use one Upstream per account."""
        key = (path, tuple(sorted((params or {}).items())))
        lock = self._locks.setdefault(key, asyncio.Lock())
        try:
            async with lock:
                hit = self._cache.get(key)
                if hit and hit[0] > time.monotonic():
                    return hit[1]
                async with self._slots:
                    value = await self._fetch("GET", path, timeout, {"params": params, "headers": headers})
                self._prune()
                self._cache[key] = (time.monotonic() + ttl, value)
                return value
        finally:
            if not lock.locked() and key not in self._cache:
                self._locks.pop(key, None)

    def _prune(self) -> None:
        now = time.monotonic()
        for key in [k for k, (expires, _) in self._cache.items() if expires <= now]:
            del self._cache[key]
            if key in self._locks and not self._locks[key].locked():
                del self._locks[key]

    def _spend(self) -> None:
        now = time.monotonic()
        while self._sent and now - self._sent[0] > 86400:
            self._sent.popleft()
        if self.max_per_day is not None and len(self._sent) >= self.max_per_day:
            raise UpstreamError(f"{self.name} daily limit reached; try again tomorrow.")
        if sum(now - t <= 60 for t in self._sent) >= self.max_per_minute:
            raise UpstreamError(f"{self.name} request limit reached; try again in a minute.")
        self._sent.append(now)

    async def _fetch(self, method: str, path: str, timeout: float, request: dict[str, Any]) -> Any:
        """One retry for GETs on connection errors and 5xx. Timeouts are not retried:
        the backend is probably still working and a repeat adds load."""
        for attempt in (1, 2):
            self._spend()
            try:
                async with httpx.AsyncClient(
                    base_url=self.base_url, timeout=timeout, transport=self._transport, verify=tls_context()
                ) as client:
                    response = await client.request(method, path, **request)
            except httpx.TimeoutException as exc:
                raise UpstreamError(
                    f"{self.name} did not answer within {timeout:g}s; it may be warming up. Try again in a minute."
                ) from exc
            except httpx.TransportError as exc:
                log.warning("%s %s %s: %r", self.name, method, path, exc)
                if attempt == 1 and method == "GET":
                    await asyncio.sleep(self.retry_delay)
                    continue
                raise UpstreamError(f"{self.name} is unreachable right now.") from exc
            if response.status_code >= 500:
                if attempt == 1 and method == "GET":
                    await asyncio.sleep(self.retry_delay)
                    continue
                raise UpstreamError(f"{self.name} is having problems (HTTP {response.status_code}).", response.status_code)
            if response.status_code >= 400:
                raise UpstreamError(f"{self.name}: {self._detail(response)}", response.status_code)
            try:
                return response.json()
            except ValueError as exc:
                raise UpstreamError(f"{self.name} returned an unreadable response.") from exc
        raise AssertionError("unreachable")

    @staticmethod
    def _detail(response: httpx.Response) -> str:
        try:
            detail = response.json().get("detail")
        except (ValueError, AttributeError):
            detail = None
        return detail if isinstance(detail, str) else f"request rejected (HTTP {response.status_code})"
