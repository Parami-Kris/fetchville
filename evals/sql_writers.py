"""Which model writes the best SQL? The same questions on the same synthetic guest list.
    python -m evals.sql_writers haiku                     # the live SQL portal: 2 paid Haiku calls a question
    python -m evals.sql_writers <provider:model> ...      # the hub's data house: free
Haiku runs behind the portal's own prompt on MySQL; the others behind the hub's on SQLite.
Right answers are worked out here with hand-written SQL. Results go to evals/results."""

import asyncio
import json
import sys
import time
from pathlib import Path

from evals.data_questions import says
from hub.agent import LLM
from hub.providers import route
from mcp_servers.data import pipeline
from mcp_servers.data.server import sample
from mcp_servers.sql.server import portal

G = "FROM sample_event_guests"
AGE = "(strftime('%Y','now') - strftime('%Y', date_of_birth) - (strftime('%m-%d','now') < strftime('%m-%d', date_of_birth)))"
CASES = [  # question, SQL giving one row whose values must all appear in the answer
    ("How many groups are there?", f"SELECT COUNT(DISTINCT group_id) {G}"),
    ("How many groups have not paid yet?", f"SELECT COUNT(DISTINCT group_id) {G} WHERE payment_status='unpaid'"),
    ("Which country has the most attendees, and how many?", f"SELECT country, COUNT(*) n {G} GROUP BY 1 ORDER BY n DESC LIMIT 1"),
    ("How many attendees are over 60 years old?", f"SELECT COUNT(*) {G} WHERE {AGE} > 60"),
    ("How many attendees were born in the 1990s?", f"SELECT COUNT(*) {G} WHERE strftime('%Y', date_of_birth) BETWEEN '1990' AND '1999'"),
    ("How many women who have paid wear size M?", f"SELECT COUNT(*) {G} WHERE gender='Female' AND payment_status='paid' AND shirt_size='M'"),
    ("What percentage of attendees have paid, to one decimal place?", f"SELECT ROUND(100.0*SUM(payment_status='paid')/COUNT(*),1) {G}"),
    ("How many groups have more than 3 attendees listed?", f"SELECT COUNT(*) FROM (SELECT 1 {G} GROUP BY group_id HAVING COUNT(*) > 3)"),
    ("What is the largest number of attendees listed in any one group?", f"SELECT MAX(n) FROM (SELECT COUNT(*) n {G} GROUP BY group_id)"),
    ("How many different countries do attendees come from?", f"SELECT COUNT(DISTINCT country) {G}"),
    ("Which shirt size is most common among men, and how many need it?", f"SELECT shirt_size, COUNT(*) n {G} WHERE gender='Male' GROUP BY 1 ORDER BY n DESC LIMIT 1"),
    ("In which month are the most attendees born, and how many? Give the month's name.",
     f"SELECT CASE strftime('%m', date_of_birth) {' '.join(f'''WHEN '{i:02d}' THEN '{m}' ''' for i, m in enumerate('January February March April May June July August September October November December'.split(), 1))} END, COUNT(*) n {G} GROUP BY 1 ORDER BY n DESC LIMIT 1"),
    ("What is the average age of attendees, to one decimal place?", f"SELECT ROUND(AVG({AGE}),1) {G}"),
    ("How many attendees need accommodation but have not paid?", f"SELECT COUNT(*) {G} WHERE accommodation='y' AND payment_status='unpaid'"),
    ("What is the second most popular room category, and how many attendees chose it?", f"SELECT room_category, COUNT(*) n {G} GROUP BY 1 ORDER BY n DESC LIMIT 1 OFFSET 1"),
    ("How many attendees have an email address ending in example.org?", f"SELECT COUNT(*) {G} WHERE email LIKE '%example.org'"),
    ("How many groups include people from more than one country?", f"SELECT COUNT(*) FROM (SELECT 1 {G} GROUP BY group_id HAVING COUNT(DISTINCT country) > 1)"),
    ("What is the full legal name of the oldest attendee?", f"SELECT legal_name {G} ORDER BY date_of_birth LIMIT 1"),
    ("Among attendees who have not paid, which gender is the largest and how many are there?", f"SELECT gender, COUNT(*) n {G} WHERE payment_status='unpaid' GROUP BY 1 ORDER BY n DESC LIMIT 1"),
    ("How many first names are shared by more than 5 attendees? Use the spiritual name.", f"SELECT COUNT(*) FROM (SELECT 1 {G} GROUP BY spiritual_name HAVING COUNT(*) > 5)"),
]


# "Over 60" can mean past the 60th birthday or aged 61 and up, so either count is right.
# Two countries tie for the most attendees.
ALSO_RIGHT = {
    "How many attendees are over 60 years old?": f"SELECT COUNT(*) {G} WHERE {AGE} >= 60",
    "Which country has the most attendees, and how many?": f"SELECT country, COUNT(*) n {G} GROUP BY 1 ORDER BY n DESC LIMIT 1 OFFSET 1",
}


def is_right(question: str, answer: str) -> bool:
    golds = [g for q, g in CASES if q == question] + [g for q, g in ALSO_RIGHT.items() if q == question]
    return any(all(says(answer, w) for w in sample().query(g)["rows"][0]) for g in golds)


async def by_portal(question: str) -> tuple[str, str]:
    data = await portal.session.run(lambda h: portal.questions.post("/query", json={"question": question}, headers=h, timeout=60))
    return data.get("answer") or "", data.get("sql") or ""


def by_hub(model: str):
    """The project's summarize step, with the same wording, so only the model and database differ."""
    async def ask(question: str) -> tuple[str, str]:
        result = await pipeline.answer(sample(), question, [model], max_wait=65)
        if "sql" not in result:
            return result["not_in_data"], ""
        llm = LLM([route(model)], max_wait=65)
        prompt = (f"Question: {question}\nSQL used: {result['sql']}\nResult rows: {json.dumps(result['rows'])} (columns {result['columns']})\n\n"
                  "Answer the question in one short, natural sentence using only this result.")
        try:
            message, _ = await llm.chat([{"role": "user", "content": prompt}], [])
        finally:
            await llm.aclose()
        return message.get("content") or "", result["sql"]
    return ask


async def run(name: str) -> None:
    ask, gap = (by_portal, 7.8) if name == "haiku" else (by_hub(name), 0)
    rows = []
    for question, gold in CASES:
        wanted, start = sample().query(gold)["rows"][0], time.monotonic()
        try:
            answer, sql = await ask(question)
        except Exception as exc:
            answer, sql = f"ERROR {type(exc).__name__}: {exc}", ""
        took = time.monotonic() - start
        rows.append({"question": question, "wanted": wanted, "ok": is_right(question, answer), "seconds": round(took, 1), "answer": answer, "sql": sql})
        await asyncio.sleep(max(0, gap - took))
    seconds = sorted(r["seconds"] for r in rows)
    print(f"{name}: {sum(r['ok'] for r in rows)} of {len(rows)}, median {seconds[len(rows) // 2]}s")
    for r in rows:
        if not r["ok"]:
            print(f"  FAIL {r['question']} wanted {r['wanted']}\n    {r['answer'][:250]!r}\n    {' '.join(r['sql'].split())[:400]}")
    out = Path(__file__).parent / "results" / f"sql_{name.replace(':', '_').replace('/', '_').replace('@', '')}.json"
    out.write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")


async def main(names: list[str]):
    sample().answers.clear()
    # one at a time per process: models would otherwise share the cache of answers
    for name in names:
        await run(name)
        sample().answers.clear()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(sys.argv[1:] or pipeline.SQL_MODELS))
