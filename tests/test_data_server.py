import sqlite3
import time

import pytest
from mcp import Client

from mcp_servers.data.dataset import DataError, Dataset
from mcp_servers.data import pipeline
from mcp_servers.data.server import make_server, sample


def load(text, name="sales.csv"):
    return Dataset.load(name, text.encode() if isinstance(text, str) else text)


def types(data):
    return {c["name"]: c["type"] for c in data.tables[0]["columns"]}


def test_csv_types_and_messy_headers():
    data = load("Order ID;Price (€);Price (€);Code;When;;Qty\n1;€1,200.50;3.5;007;25/12/2026;x;\n2;€90;4;012;01/02/2026;y;5\n")
    assert types(data) == {
        "order_id": "integer", "price": "decimal", "price_2": "decimal", "code": "text", "when": "date", "column_6": "text", "qty": "integer"
    }
    assert data.query("SELECT price, code, \"when\", qty FROM sales ORDER BY order_id")["rows"] == [
        [1200.5, "007", "2026-12-25", None], [90.0, "012", "2026-02-01", 5]
    ]


def test_month_first_dates_and_encodings():
    assert load("d\n12/25/2026\n01/02/2026\n").query("SELECT d FROM sales")["rows"] == [["2026-12-25"], ["2026-01-02"]]
    assert load("city\nMálaga\nKöln\n".encode("cp1252")).query("SELECT city FROM sales")["rows"][0] == ["Málaga"]
    assert load("a,b\n1,2\n3,4\n".encode("utf-16")).tables[0]["rows"] == 2


@pytest.mark.parametrize("sql", [
    "DELETE FROM sales", "DROP TABLE sales", "INSERT INTO sales VALUES (1)", "UPDATE sales SET a=2", "PRAGMA query_only=OFF",
    "ATTACH 'C:/x.db' AS x", "CREATE TABLE t(a)", "SELECT 1; DROP TABLE sales", "SELECT load_extension('x')", "VACUUM INTO 'x'", "", "SELECT nope FROM sales",
])
def test_only_reading_is_possible(sql):
    data = load("a\n1\n2\n")
    with pytest.raises(DataError):
        data.query(sql)
    assert data.query("SELECT COUNT(*) FROM sales")["rows"] == [[2]]


def test_runaway_queries_stop():
    data = load("a\n1\n2\n")
    started = time.monotonic()
    with pytest.raises(DataError, match="too long"):
        data.query("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT COUNT(*) FROM n")
    assert time.monotonic() - started < 6
    with pytest.raises(DataError):
        data.query("SELECT length(zeroblob(900000000))")


def test_results_are_capped():
    result = load("a\n" + "\n".join(map(str, range(500)))).query("SELECT a FROM sales")
    assert len(result["rows"]) == 50 and result["more_rows_not_shown"]
    long = load("a\n" + "\n".join("x" * 900 for _ in range(60))).query("SELECT a FROM sales")
    assert len(str(long)) < 8000 and long["more_rows_not_shown"]


def test_sqlite_upload_copies_tables_only(tmp_path):
    path = tmp_path / "shop.db"
    db = sqlite3.connect(path)
    db.executescript('CREATE TABLE "My Orders"(id INTEGER, total REAL, pic BLOB); INSERT INTO "My Orders" VALUES (1, 9.5, x\'00\');'
                     "CREATE TABLE empty(a); CREATE VIEW sneaky AS SELECT * FROM \"My Orders\";")
    db.close()
    data = load(path.read_bytes(), "shop.db")
    assert [t["name"] for t in data.tables] == ["my_orders", "empty"] or [t["name"] for t in data.tables] == ["empty", "my_orders"]
    assert data.query("SELECT * FROM my_orders")["rows"] == [[1, 9.5, "[binary]"]]
    with pytest.raises(DataError):
        data.query("SELECT * FROM sneaky")


@pytest.mark.parametrize("name,content", [
    ("x.db", b"SQLite format 3\x00" + b"junk" * 500), ("x.xlsx", b"PK\x03\x04"), ("x.csv", b"\x00\x01\x02" * 50), ("x.csv", b"only,header\n"),
    ("x.csv", (",".join("abc" for _ in range(90)) + "\n1\n").encode()),
])
def test_unusable_files_are_explained(name, content):
    with pytest.raises(DataError):
        load(content, name)


class Writer:
    """Stands in for the model: replies with each text in turn."""

    def __init__(self, monkeypatch, *replies):
        self.replies, self.seen = list(replies), []
        monkeypatch.setattr(pipeline, "route", lambda name: name)
        monkeypatch.setattr(pipeline, "LLM", lambda *a, **k: self)

    async def chat(self, messages, tools):
        self.seen.append(messages)
        return {"content": self.replies.pop(0)}, {}

    async def aclose(self):
        pass


async def test_server_writes_runs_and_remembers_sql(monkeypatch):
    writer = Writer(monkeypatch, "```sql\nSELECT COUNT(*) AS paid FROM sample_event_guests WHERE payment_status='paid';\n```")
    sample().answers.clear()
    async with Client(make_server(sample(), uploaded=False)) as client:
        tool = (await client.list_tools()).tools[0]
        first = await client.call_tool("ask_data", {"question": "How many paid?"})
        again = await client.call_tool("ask_data", {"question": "how many  PAID"})
    sample().answers.clear()
    assert "payment_status" in tool.description and "made-up" in tool.description
    assert "one of 'paid', 'unpaid'" in writer.seen[0][0]["content"]
    assert first.structured_content["rows"] == [[487]] == again.structured_content["rows"] and len(writer.seen) == 1
    assert len(sample().suggestions()) == 3


async def test_failed_sql_is_corrected_once(monkeypatch):
    data = load(b"a,b\n1,2\n3,4\n")
    writer = Writer(monkeypatch, "SELECT nope FROM shop", "SELECT SUM(a) AS total FROM " + data.tables[0]["name"])
    assert (await pipeline.answer(data, "sum of a?"))["rows"] == [[4]]
    assert "no such" in writer.seen[1][-1]["content"]


@pytest.mark.parametrize("sql", ["DROP TABLE x", "PRAGMA table_info(x)", "SELECT 1; SELECT 2", "Sure! Here you go"])
async def test_only_one_select_ever_runs(monkeypatch, sql):
    data = load(b"a,b\n1,2\n3,4\n")
    Writer(monkeypatch, sql, sql)
    with pytest.raises(DataError):
        await pipeline.answer(data, "do it")
    assert not data.answers


async def test_missing_information_is_said(monkeypatch):
    Writer(monkeypatch, "NOT IN DATA: there is no salesperson column")
    assert "salesperson" in (await pipeline.answer(load(b"a,b\n1,2\n"), "best salesperson?"))["not_in_data"]


def test_suggestions_skip_row_labels_and_yes_no_numbers():
    rows = "\n".join(f"{i},{'ab'[i % 2]},{i % 2},{i * 3}" for i in range(1, 30))
    asked = " ".join(Dataset.load("orders.csv", f"Order No,Shop,Returned,Price\n{rows}".encode()).suggestions())
    assert "average price by shop" in asked and "order no" not in asked and "returned" not in asked
