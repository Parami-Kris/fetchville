"""Does the agent write the right SQL? Answers are worked out here from the same file.
    python -m evals.data_questions [provider:model ...]"""

import asyncio
import re
import sys

from mcp import Client

from hub.agent import LLM, Agent
from hub.providers import route
from mcp_servers.data.dataset import Dataset
from mcp_servers.data.server import make_server

SHOP = "Order No,Customer,City,Product,Category,Qty,Unit Price,Order Date,Status\n" + "\n".join(
    f"{i},{['Aoife','Ben','Chen','Dara','Eva'][i * 7 % 5]},{['Dublin','Cork','Galway'][(i + i // 7) % 3]},"
    f"{['Desk','Lamp','Chair','Pen'][i * 3 % 4]},{['Furniture','Lighting','Furniture','Stationery'][i * 3 % 4]},{i % 6 + 1},"
    f"\"€{(i * 37 % 900) + 1000 * (i % 9 == 0):,}.50\",{i % 28 + 1:02d}/{i % 12 + 1:02d}/2026,{['shipped','pending','returned'][(i + i // 5) % 3]}"
    for i in range(1, 241)
)
CASES = [
    ("How many orders are there?", "SELECT COUNT(*) FROM shop"),
    ("How many orders were shipped?", "SELECT COUNT(*) FROM shop WHERE status='shipped'"),
    ("What is the total revenue?", "SELECT ROUND(SUM(qty*unit_price),2) FROM shop"),
    ("Which city had the most revenue, and how much?", "SELECT city, ROUND(SUM(qty*unit_price),2) r FROM shop GROUP BY 1 ORDER BY r DESC LIMIT 1"),
    ("What's the average unit price of furniture?", "SELECT ROUND(AVG(unit_price),2) FROM shop WHERE category='Furniture'"),
    ("How many orders were placed in March 2026?", "SELECT COUNT(*) FROM shop WHERE order_date LIKE '2026-03%'"),
    ("Who is the customer with the most orders from cork?", "SELECT customer, COUNT(*) n FROM shop WHERE city='Cork' GROUP BY 1 ORDER BY n DESC LIMIT 1"),
    ("What was the most expensive order in total, by order number?", "SELECT order_no FROM shop ORDER BY qty*unit_price DESC LIMIT 1"),
    ("How many different products do we sell?", "SELECT COUNT(DISTINCT product) FROM shop"),
    ("What percentage of orders are pending?", "SELECT ROUND(100.0*SUM(status='pending')/COUNT(*),1) FROM shop"),
    ("How many lamps did we sell in Dublin?", "SELECT SUM(qty) FROM shop WHERE product='Lamp' AND city='Dublin'"),
    ("Which salesperson closed the most orders?", None),  # not in the file: must say so
]


def says(answer: str, value) -> bool:
    if isinstance(value, str):
        return value.lower() in answer.lower()
    if not value and re.search(r"\b(no|none|zero)\b", answer, re.I):
        return True
    numbers = [float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*(?:\.\d+)?", answer) if n.strip(",")]
    return any(abs(n - float(value)) <= max(0.06, abs(value) * 1e-5) for n in numbers)


async def run(model: str) -> None:
    data = Dataset.load("shop.csv", SHOP.encode())
    passed, lines = 0, []
    async with Client(make_server(data)) as client:
        agent = Agent(LLM([route(model)], max_wait=30), [client])
        for question, sql in CASES:
            result = await agent.run(question)
            wanted = data.query(sql)["rows"][0][:2 if "how much" in question else 1] if sql else None
            if wanted is None:
                good = bool(re.search(r"n't|not|no ", result.answer.replace("’", "'"), re.I))
            elif wanted[0] in (None, 0):
                good = bool(re.search(r"\b(0|no|none|zero)\b", result.answer, re.I))
            else:
                good = all(says(result.answer, w) for w in wanted)
            passed += good
            if not good:
                lines.append(f"  FAIL {question} wanted {wanted}: {result.answer[:300]!r} {[t.get('args') for t in result.trace]}")
    print(f"{model}: {passed} of {len(CASES)}", *lines, sep="\n", flush=True)


async def main(models: list[str]):
    await asyncio.gather(*map(run, models))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(sys.argv[1:] or ["cloudflare:@cf/google/gemma-4-26b-a4b-it"]))
