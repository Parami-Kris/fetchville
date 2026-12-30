import json

import httpx
import pytest
from mcp import Client

from mcp_servers.sql import server


class Api:
    def __init__(self):
        self.calls, self.role, self.reply, self.expired = [], "readonly", {"answer": "12 groups", "sql": "SELECT 1"}, False

    def __call__(self, request):
        self.calls.append(request.url.path)
        if request.url.path == "/auth/login":
            self.expired = False
            return httpx.Response(200, json={"token": "tok", "role": self.role})
        if self.expired or request.headers.get("authorization") != "Bearer tok":
            return httpx.Response(401, json={"error": "expired"})
        if request.url.path == "/dashboard":
            return httpx.Response(200, json={"totals": [{"total_groups": 5}]})
        self.question = json.loads(request.content)["question"]
        return httpx.Response(200, json=self.reply)


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("SQL_EMAIL", "a@b.c")
    monkeypatch.setenv("SQL_PASSWORD", "x")
    fake = Api()
    monkeypatch.setattr(server, "portal", server.Portal(httpx.MockTransport(fake)))
    return fake


async def call(tool, **args):
    async with Client(server.mcp) as client:
        result = await client.call_tool(tool, args)
    return result.structured_content if not result.is_error else result.content[0].text


async def test_answers_and_reuses_repeats(api):
    first = await call("ask_database", question="How many  groups are unpaid?")
    assert first == {"answer": "12 groups", "sql": "SELECT 1"} and api.question == "How many groups are unpaid?"
    assert await call("ask_database", question="how many groups are unpaid") == first
    assert api.calls == ["/auth/login", "/query"]


async def test_overview_and_expired_login(api):
    assert (await call("database_overview"))["totals"][0]["total_groups"] == 5
    api.expired = True
    assert "answer" in await call("ask_database", question="How many are under 18?")
    assert api.calls.count("/auth/login") == 2


async def test_contact_details_are_hidden(api):
    api.reply = {"answer": "Ann: ann.b@example.com, +19 386-402-7536, born 17-11-1984, 1200 people, GRP0000", "sql": "s"}
    answer = (await call("ask_database", question="List the contacts"))["answer"]
    assert "example.com" not in answer and "402" not in answer and "1200 people" in answer and "GRP0000" in answer


async def test_failures_are_errors_not_answers(api, monkeypatch):
    api.reply = {"answer": "Sorry, I couldn't answer that: secret detail"}
    message = await call("ask_database", question="What is love?")
    assert "could not answer" in message and "secret" not in message
    monkeypatch.setattr(server.portal.questions, "max_per_day", 1)
    assert "daily limit" in await call("ask_database", question="Another question?")


async def test_refuses_admin_or_missing_login(api, monkeypatch):
    api.role = "admin"
    assert "read-only user" in await call("database_overview")
    monkeypatch.delenv("SQL_EMAIL")
    assert "not connected yet" in await call("database_overview")
