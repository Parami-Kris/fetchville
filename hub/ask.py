"""Ask the hub one question and see every tool call: python -m hub.ask "How risky is TCS?" """

import asyncio
import sys

from mcp import Client

from hub.agent import LLM, Agent
from mcp_servers.data.server import make_server, sample
from mcp_servers.market import server as market
from mcp_servers.talent import server as talent


async def main(question: str):
    async with Client(market.mcp) as market_client, Client(talent.mcp) as talent_client, Client(make_server(sample(), uploaded=False)) as data_client:
        result = await Agent(LLM(), [market_client, talent_client, data_client]).run(question)
    for entry in result.trace:
        if "tool" in entry:
            print(f"  step {entry['step']}: {entry['tool']} {entry['args']} {'ok' if entry['ok'] else entry['output']}")
        else:
            print(f"  step {entry['step']}: {entry['error']}")
    print(f"\n{result.answer}\n\n{result.seconds}s, {result.tokens} tokens, {[c['model'] for c in result.llm_calls]}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(" ".join(sys.argv[1:])))
