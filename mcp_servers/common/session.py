"""Keeps one login to a project's API and renews it when it expires."""

from collections.abc import Awaitable, Callable
from typing import Any

from mcp_servers.common.upstream import UpstreamError

Headers = dict[str, str]


class Session:
    def __init__(self, login: Callable[[], Awaitable[str]]):
        self._login = login
        self._token: str | None = None

    async def run(self, call: Callable[[Headers], Awaitable[Any]]) -> Any:
        """Await call(headers), logging in first, and once more on HTTP 401."""
        for attempt in (1, 2):
            if self._token is None:
                self._token = await self._login()
            try:
                return await call(bearer(self._token))
            except UpstreamError as exc:
                if exc.status != 401 or attempt == 2:
                    raise
                self._token = None


def bearer(token: str) -> Headers:
    return {"Authorization": f"Bearer {token}"}
