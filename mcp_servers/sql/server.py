"""MCP server for the SQL Query Portal: questions about its event attendee table.

Run over stdio:  python -m mcp_servers.sql.server
Needs SQL_EMAIL and SQL_PASSWORD for a portal user with the "readonly" role.
"""

import os
import re
from typing import Annotated, Any

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

from hub.providers import optional_setting
from mcp_servers.common.session import Session
from mcp_servers.common.upstream import Upstream, UpstreamError

API_URL = os.environ.get("SQL_API_URL", "https://plums2118-ssr-query-backend.hf.space")
# Each new question makes two paid Claude Haiku calls on the portal's side.
QUESTIONS_PER_DAY = int(os.environ.get("SQL_QUESTIONS_PER_DAY", "20"))
READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=False)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?<![\w-])\+?\d[\d ()-]{7,}\d(?![\w-])")

mcp = MCPServer("sql", instructions="Read-only questions about a sample event attendee database.")


class Portal:
    def __init__(self, transport=None):
        self.questions = Upstream("SQL portal", API_URL, max_per_minute=8, max_per_day=QUESTIONS_PER_DAY, transport=transport)
        self.api = Upstream("SQL portal", API_URL, max_per_minute=15, transport=transport)
        self.session = Session(self._login)
        self.answers: dict[str, dict] = {}

    async def _login(self) -> str:
        email, password = optional_setting("SQL_EMAIL"), optional_setting("SQL_PASSWORD")
        if not email or not password:
            raise UpstreamError("The SQL portal is not connected yet: its login has not been set up.")
        reply = await self.api.post("/auth/login", json={"email": email, "password": password}, timeout=60)
        if reply.get("role") != "readonly":
            raise UpstreamError("The SQL portal login must be a read-only user, not an admin.")
        return reply["token"]


portal = Portal()


def _hide_contacts(text: str) -> str:
    return PHONE.sub("[phone hidden]", EMAIL.sub("[email hidden]", text))


@mcp.tool(annotations=READ_ONLY)
async def database_overview() -> dict[str, Any]:
    """Totals from the event attendee database: number of groups and attendees,
    paid vs unpaid, room categories, gender and top 5 countries. Use this
    first; it is free and instant."""
    try:
        return await portal.session.run(lambda h: portal.api.get("/dashboard", ttl=3600, timeout=60, headers=h))
    except UpstreamError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(annotations=READ_ONLY)
async def ask_database(
    question: Annotated[str, Field(min_length=5, max_length=300, description="One complete question in plain English")],
) -> dict[str, Any]:
    """Ask the event attendee database something database_overview does not
    cover, such as ages, cities, shirt sizes, family sizes or filters that
    combine several of these. Returns the answer and the SQL used."""
    question = " ".join(question.split())
    key = question.lower().rstrip("?. ")
    if key in portal.answers:
        return portal.answers[key]
    try:
        data = await portal.session.run(
            lambda h: portal.questions.post("/query", json={"question": question}, headers=h, timeout=60)
        )
    except UpstreamError as exc:
        raise ToolError(str(exc)) from exc
    answer = data.get("answer") or ""
    if "sql" not in data:  # the portal reports failures with HTTP 200 and no SQL
        raise ToolError("The SQL portal could not answer that. Try rewording the question.")
    result = {"answer": _hide_contacts(answer), "sql": data["sql"]}
    if len(portal.answers) < 500:
        portal.answers[key] = result
    return result


if __name__ == "__main__":
    mcp.run()
