"""Save real MyMarketBuddy replies for the evals: python -m evals.record
One request at a time: the backend is a very small VM."""

import json
from pathlib import Path

import httpx

OUT = Path(__file__).parent / "fixtures" / "market.json"


def main():
    with httpx.Client(base_url="https://api.mymarketbuddy.co", timeout=45) as api:
        def get(path, **params):
            response = api.get(path, params=params)
            response.raise_for_status()
            return response.json()

        movers = get("/market/movers")
        by_day = sorted(movers, key=lambda r: r["change_pct"])
        by_week = sorted(movers, key=lambda r: r["change_5d_pct"])
        edges = [r["ticker"] for rows in (by_day, by_week) for r in (rows[0], rows[-1])]
        tickers = sorted({"TCS", "INFY", "SBIN", "ITC", "RELIANCE", *edges})
        risk = {t: get("/stocks/risk", ticker=t) for t in tickers}
        quotes = get("/market/quotes", symbols="NIFTY,TCS,INFY,HDFCBANK,ICICIBANK,RELIANCE")
        for quote in quotes:
            quote.pop("series", None)
    OUT.write_text(json.dumps({"movers": movers, "risk": risk, "quotes": quotes}, indent=1), encoding="utf-8")
    print(len(movers), "movers; risk:", {t: r["risk_tier"] for t, r in risk.items()})
    print("day low/high", by_day[0]["ticker"], by_day[-1]["ticker"], [q["symbol"] for q in quotes])


if __name__ == "__main__":
    main()
