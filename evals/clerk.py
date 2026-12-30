"""Does the clerk pick the right action?  python -m evals.clerk [provider:model ...]"""

import asyncio
import sys

from hub.agent import LLM
from hub.clerk import direct
from hub.providers import route

BOARD = ["Data Analyst at Acme, Cork", "Python Developer at Globex, Dublin", "ML Engineer at Initech, Remote"]
CASES = [  # room, request, action, arguments that must match
    ("job_seeker", "find me data analyst jobs in Cork", "find_jobs", {"query": "data analyst", "location": "cork", "country": "ie"}),
    ("job_seeker", "any python roles in Bangalore that suit my cv?", "find_jobs", {"country": "in", "match_cv": True}),
    ("job_seeker", "i wanna be a nurse in london", "find_jobs", {"query": "nurse", "country": "gb"}),
    ("job_seeker", "am I good enough for the second one?", "check_fit", {"job": 2}),
    ("job_seeker", "rewrite my cv for the Initech job", "tailor_cv", {"job": 3}),
    ("job_seeker", "I want to upload my resume", "open_desk", {"desk": "resume"}),
    ("job_seeker", "I have a job description to check myself against", "open_desk", {"desk": "fit"}),
    ("job_seeker", "what did I save last time", "open_desk", {"desk": "saved"}),
    ("job_seeker", "what's the capital of France?", None, {}),
    ("recruiter", "I've got ten CVs to upload", "open_desk", {"desk": "candidates"}),
    ("recruiter", "who's the best candidate?", "rank_candidates|open_desk|say", {}),
    ("recruiter", "let me add the job description", "open_desk", {"desk": "role"}),
    ("recruiter", "show my old shortlists", "open_desk", {"desk": "shortlists"}),
    ("market", "how is infosys doing", "show_stock", {"stock": "inf"}),
    ("market", "which is riskier, TCS or Wipro?", "ask_analyst", {}),
    ("market", "biggest losers today", "open_desk", {"desk": "movers"}),
    ("market", "is my portfolio too risky", "open_desk", {"desk": "portfolio"}),
    ("market", "what does PE ratio mean", "open_desk", {"desk": "library"}),
]


async def run(model: str) -> None:
    passed, lines = 0, []
    for room, text, action, args in CASES:
        got = await direct(room, text, "", BOARD if room == "job_seeker" else [], LLM([route(model)], max_wait=30))
        right = got.get("action") in (action.split("|") if action else [None])
        right |= 'say' in got and 'say' in (action or '')
        for key, want in args.items():
            have = got.get("args", {}).get(key)
            right &= str(want).lower() in have.lower() if isinstance(want, str) and isinstance(have, str) else have == want
        passed += right
        if not right:
            lines.append(f"  FAIL {text!r} -> {got}")
    print(f"{model}: {passed} of {len(CASES)}", *lines, sep="\n", flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    models = sys.argv[1:] or ["cloudflare:@cf/google/gemma-4-26b-a4b-it"]

    async def main():
        await asyncio.gather(*map(run, models))

    asyncio.run(main())
