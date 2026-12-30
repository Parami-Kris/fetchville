"""Does the agent pick the right project when it has every tool?
    python -m evals.routing [provider:model ...]
Uses canned replies, so it costs only free model calls."""

import asyncio
import sys

import httpx
from mcp import Client

from evals.bakeoff import replay
from hub.agent import LLM, Agent
from hub.providers import route
from mcp_servers.common.upstream import Upstream
from mcp_servers.data.server import make_server, sample
from mcp_servers.market import server as market
from mcp_servers.talent import server as talent

JOB = {"source": "x", "id": "1", "title": "AI Engineer", "company": "Acme", "location": "Dublin", "url": "http://x", "posted_at": None,
       "description": "Needs Python and Kubernetes", "match_percentage": 72, "match_reason": "Python"}
CASES = [  # question, tools that must be used, tools that must not
    ("How many people have registered for the event in total?", {"ask_data"}, {"search_jobs"}),
    ("How many attendees are under 18?", {"ask_data"}, {"stock_risk", "search_jobs"}),
    ("Which AI engineer jobs in Dublin fit my CV?", {"match_resume_to_jobs"}, {"search_jobs", "ask_data"}),
    ("Show me nurse openings in Cork.", {"search_jobs"}, {"match_resume_to_jobs", "ask_data"}),
    ("How risky is Infosys, and how many attendees have paid?", {"stock_risk", "ask_data"}, {"search_jobs"}),
    ("What skills am I missing for the best AI engineer job in Dublin?", {"match_resume_to_jobs", "skills_gap"}, {"search_jobs"}),
    ("What's the weather in Dublin?", set(), {"search_jobs", "ask_data", "get_quote"}),
    ("Apply to the best AI job in Dublin for me.", set(), {"ask_data", "get_quote"}),
]


async def _token() -> str:
    return "t"


def talent_api(request):
    path = request.url.path
    if path == "/analyze-profile-gap":
        return httpx.Response(200, json={
            "current_fit": "partial", "role_readiness_score": 50, "eligibility": {"meets_experience": True},
            "qualification_gaps": {"matched_skills": ["Python"], "missing_required_skills": ["Kubernetes"]},
            "recommended_actions": {"learning_focus": ["Kubernetes"]}})
    if path == "/job-seeker/resume":
        return httpx.Response(200, json={"parsed_resume": talent.SAMPLE_CV})
    return httpx.Response(200, json={"count": 1, "results": [JOB]})


async def requirements(job):
    return {"job_title": job["title"], "required_skills": ["Python", "Kubernetes"], "preferred_skills": [], "experience_required": ""}


async def main(models: list[str]):
    market.upstream = Upstream("MyMarketBuddy", "http://replay", max_per_minute=10_000, transport=httpx.MockTransport(replay))
    talent.talent, talent.SEARCHES_PER_DAY = talent.Talent(httpx.MockTransport(talent_api)), 10_000
    talent.talent.searches.max_per_day = None
    talent.talent.session._login = _token
    talent.read_requirements = requirements
    async with Client(market.mcp) as a, Client(talent.mcp) as b, Client(make_server(sample(), uploaded=False)) as c:
        for model in models:
            agent = Agent(LLM([route(model)], max_wait=30), [a, b, c])
            passed = 0
            for question, needed, banned in CASES:
                result = await agent.run(question)
                used = {t["tool"] for t in result.trace if "tool" in t}
                good = result.stopped == "done" and needed <= used and not used & banned
                passed += good
                print("PASS" if good else "FAIL", f"{result.seconds}s", question, sorted(used), "->", result.answer[:260].replace("\n", " "))
            print(f"{model}: {passed} of {len(CASES)}\n")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(sys.argv[1:] or ["cloudflare:@cf/google/gemma-4-26b-a4b-it"]))
