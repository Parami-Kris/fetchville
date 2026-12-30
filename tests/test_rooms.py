"""The houses' desks: reading documents, the clerk, the market pass-through and data rows."""

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from hub import api, clerk, reader
from hub.limits import Limits
from mcp_servers.common.upstream import UpstreamError

CV = "Robin Example\nrobin@example.com\ngithub.com/robin-example\nData analyst with Python and SQL, Acme 2020 to 2024"


class FakeLLM:
    def __init__(self, *messages):
        self.messages, self.seen = list(messages), []

    async def chat(self, messages, tools):
        self.seen.append((messages, tools))
        return self.messages.pop(0), {}

    async def aclose(self):
        pass


def call(name, **args):
    return {"content": None, "tool_calls": [{"id": "1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


@pytest.fixture
def client(monkeypatch):
    for name in ("limits", "reading_limits", "clerk_limits"):
        monkeypatch.setattr(api, name, Limits(per_minute=50))
    return TestClient(api.app)


def docx(text):
    file = io.BytesIO()
    with zipfile.ZipFile(file, "w") as z:
        z.writestr("word/document.xml", "".join(f"<w:p><w:r><w:t>{line}</w:t></w:r></w:p>" for line in text.split("\n")))
    return file.getvalue()


def test_text_comes_out_of_word_and_text_files():
    assert reader.extract_text("cv.txt", CV.encode()) == CV
    assert reader.extract_text("cv.docx", docx(CV)).splitlines() == CV.splitlines()


@pytest.mark.parametrize(
    ("name", "content", "says"),
    [("cv.png", b"x" * 99, "Use a PDF"), ("cv.pdf", b"not a pdf at all" * 9, "could not be opened"), ("cv.docx", b"PK" * 50, "could not be opened"), ("cv.txt", b"hi", "No readable text")],
)
def test_unusable_documents_are_explained(name, content, says):
    with pytest.raises(reader.ReadError, match=says):
        reader.extract_text(name, content)


def test_reading_a_cv_keeps_the_talent_format(client, monkeypatch):
    reply = {"name": "Robin Example", "raw_skills": ["Python", "python", "SQL"], "experience": [{"job_title": "Analyst", "company": None}, "junk"]}
    fake = FakeLLM({"content": f"<think>{{}}</think>```json\n{json.dumps(reply)}\n```"})
    monkeypatch.setattr(reader, "LLM", lambda *a, **k: fake)
    monkeypatch.setattr(reader, "route", lambda m: m)
    body = client.post("/api/read?kind=resume&name=cv.txt", content=CV.encode()).json()
    assert body["raw_skills"] == body["normalized_skills"] == ["Python", "SQL"]
    assert body["email"] == "robin@example.com" and body["github"] == ["github.com/robin-example"]
    assert body["experience"] == [{"job_title": "Analyst", "company": "", "duration": "", "description": ""}]
    assert api.reading_limits.running == 0


def test_a_shopping_list_is_not_a_job_description(client, monkeypatch):
    monkeypatch.setattr(reader, "LLM", lambda *a, **k: FakeLLM({"content": '{"job_title": "Eggs"}'}))
    monkeypatch.setattr(reader, "route", lambda m: m)
    response = client.post("/api/read?kind=jd&name=a.txt", content=b"eggs milk bread butter cheese and many other things")
    assert response.status_code == 422 and "job description" in response.json()["detail"]


async def test_the_clerk_turns_words_into_an_action():
    llm = FakeLLM(call("find_jobs", query="python", country="ie", match_cv=True))
    reply = await clerk.direct("job_seeker", "python jobs that fit me", llm=llm)
    assert reply == {"action": "find_jobs", "args": {"query": "python", "country": "ie", "match_cv": True}}
    assert await clerk.direct("market", "hello", llm=FakeLLM({"content": "Hi there"})) == {"say": "Hi there"}


async def test_the_clerk_cannot_do_things_from_another_room():
    reply = await clerk.direct("recruiter", "x", llm=FakeLLM(call("show_stock", stock="TCS"), {"content": "Sorry"}))
    assert "action" not in reply


def test_market_pages_are_a_fixed_list(client, monkeypatch):
    asked = []

    async def get(path, params, **_):
        asked.append((path, params))
        return {"ok": True}

    monkeypatch.setattr(api.desk_market, "get", get)
    assert client.get("/api/market/market/instrument?symbol=TCS.NS&extra=1").json() == {"ok": True}
    assert client.get("/api/market/kb/docs/faq_ratios_glossary").status_code == 200
    assert asked == [("/market/instrument", {"symbol": "TCS.NS"}), ("/kb/docs/faq_ratios_glossary", {})]
    assert client.get("/api/market/admin/users").status_code == 404
    assert client.get("/api/market/kb/docs/..%2F..%2Fadmin").status_code == 404
    assert client.get("/api/market/market/instrument?symbol=a/b").status_code == 422
    assert len(asked) == 2


def test_a_broken_market_is_explained(client, monkeypatch):
    async def down(*_, **__):
        raise UpstreamError("MyMarketBuddy is not answering.")

    monkeypatch.setattr(api.desk_market, "get", down)
    assert client.get("/api/market/market/movers").status_code >= 500


def test_rows_can_be_paged_but_only_from_real_tables(client):
    about = client.get("/api/data/sample").json()
    table = about["tables"][0]
    first = client.get("/api/data/sample/rows", params={"table": table["name"]}).json()
    later = client.get("/api/data/sample/rows", params={"table": table["name"], "offset": len(first["rows"])}).json()
    assert first["rows"] and first["more_rows_not_shown"] and first["rows"][0] != later["rows"][0]
    assert client.get("/api/data/sample/rows", params={"table": 'x" UNION SELECT 1 --'}).status_code == 404
    assert client.get("/api/data/gone").status_code == 410


def test_example_people_are_made_up(client):
    body = client.get("/api/samples").json()
    assert body["jd"]["required_skills"] and len(body["candidates"]) == 4
    assert all((c.get("email") or "@example.com").endswith("@example.com") for c in body["candidates"])
