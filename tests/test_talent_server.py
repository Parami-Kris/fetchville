import json

import httpx
import pytest
from mcp import Client

from mcp_servers.talent import server


def job(n, **extra):
    base = {"source": "indeed", "id": f"id{n}", "title": f"AI Engineer {n}", "company": "Co", "location": "Dublin"}
    return {**base, "description": f"Needs Python {n}", "url": f"http://job/{n}", "posted_at": None, **extra}


class Api:
    def __init__(self):
        self.calls, self.expired = [], False

    def __call__(self, request):
        path = request.url.path
        self.calls.append((request.method, path))
        self.last = request
        if path in ("/auth/guest", "/auth/login"):
            self.expired = False
            return httpx.Response(200, json={"access_token": "tok"})
        if path == "/jobs/search":
            return httpx.Response(200, json={"count": 7, "results": [job(n) for n in range(7)]})
        if request.headers.get("authorization") != "Bearer tok" or self.expired:
            return httpx.Response(401, json={"detail": "expired"})
        if path == "/job-seeker/matches":
            return httpx.Response(200, json={"results": [job(1, match_percentage=80, match_reason="Python")]})
        if path == "/job-seeker/resume":
            return httpx.Response(200, json={"parsed_resume": server.SAMPLE_CV})
        return httpx.Response(200, json={
            "candidate_name": "Private Name", "current_fit": "partial", "role_readiness_score": 50,
            "eligibility": {"meets_experience": True},
            "qualification_gaps": {"matched_skills": ["Python"], "missing_required_skills": ["Go"]},
            "recommended_actions": {"learning_focus": ["Go"]},
        })


@pytest.fixture
def api(monkeypatch):
    fake = Api()
    fake.reader = '```json\n{"required_skills": ["Python", "Go"], "preferred_skills": null}\n```'
    fake.prompts = []

    async def chat(self, messages, tools):
        fake.prompts.append(json.dumps(messages))
        return {"content": fake.reader}, {}

    monkeypatch.setattr(server.LLM, "chat", chat)
    monkeypatch.setattr(server, "route", lambda spec: spec)
    monkeypatch.setattr(server, "talent", server.Talent(httpx.MockTransport(fake)))
    return fake


async def call(tool, **args):
    async with Client(server.mcp) as client:
        result = await client.call_tool(tool, args)
    return result.structured_content if not result.is_error else result.content[0].text


async def test_search_defaults_to_ireland_and_limits_output(api):
    data = await call("search_jobs", query="AI  Engineer", limit=2)
    assert dict(api.last.url.params) == {"query": "ai engineer", "country": "ie"}
    assert data["total_found"] == 7 and len(data["jobs"]) == 2 and data["jobs"][0]["excerpt"] == "Needs Python 0"


async def test_daily_search_cap_ignores_cached_repeats(api):
    for _ in range(3):
        await call("search_jobs", query="ai engineer")
    await call("search_jobs", query="data engineer")
    await call("match_resume_to_jobs", query="ai engineer")
    assert "daily limit" in await call("search_jobs", query="nurse")
    assert "jobs" in await call("search_jobs", query="AI engineer")


async def test_guest_match_then_gap(api):
    matched = await call("match_resume_to_jobs", query="ai engineer")
    assert api.calls[:2] == [("POST", "/auth/guest"), ("PUT", "/job-seeker/resume")]
    assert "sample" in matched["cv"] and matched["jobs"][0]["match_pct"] == 80
    gap = await call("skills_gap", job_id=matched["jobs"][0]["job_id"])
    assert gap["missing_required_skills"] == ["Go"] and "Private Name" not in json.dumps(gap)
    assert json.loads(api.last.content)["jd"]["required_skills"] == ["Python", "Go"]
    assert "Needs Python 1" in api.prompts[0] and "Sample Candidate" not in api.prompts[0]  # advert only, no CV
    count = len(api.calls)
    assert await call("skills_gap", job_id=matched["jobs"][0]["job_id"]) == gap and len(api.calls) == count


async def test_expired_session_logs_in_again(api):
    await call("match_resume_to_jobs", query="data engineer")
    api.expired = True
    assert "jobs" in await call("match_resume_to_jobs", query="ai engineer")
    assert [p for _, p in api.calls].count("/auth/guest") == 2


async def test_own_account_is_used_when_configured(api, monkeypatch):
    monkeypatch.setenv("TALENT_EMAIL", "a@b.c")
    monkeypatch.setenv("TALENT_PASSWORD", "x")
    assert (await call("match_resume_to_jobs", query="ai engineer"))["cv"] == "the user's saved CV"
    assert ("PUT", "/job-seeker/resume") not in api.calls  # never overwrite the real CV


async def test_gap_needs_a_known_job(api):
    assert "Unknown job_id" in await call("skills_gap", job_id="nope")
    assert not api.calls


@pytest.mark.parametrize("reply", ["sorry", '{"required_skills": []}', "[1]"])
async def test_unreadable_advert_is_reported(api, reply):
    api.reader = reply
    found = await call("search_jobs", query="ai engineer")
    assert "advert" in await call("skills_gap", job_id=found["jobs"][0]["job_id"])
