"""Turns an uploaded CSV or SQLite file into a private, read-only, in-memory database.

Uploads and the SQL run on them are both untrusted. Rows are copied into a fresh
database, so nothing else in an uploaded file (views, triggers) is ever used, and
queries can only read: SQLite itself refuses anything else.
"""

import csv
import io
import re
import sqlite3
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS, MAX_COLUMNS, MAX_TABLES = 100_000, 80, 12
SHOWN_ROWS, CELL_CHARS, RESULT_CHARS = 50, 200, 6000
SECONDS = 3.0
READS = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
INTEGER = re.compile(r"[+-]?(?:0|[1-9]\d{0,17})")
DECIMAL = re.compile(r"[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d{1,3})?")
MONEY = re.compile(r"[+-]?[$€£₹]?\s?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?")
SLASH_DATE = re.compile(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})")


class DataError(Exception):
    """A problem with the file or query, worded for the person or the model."""


class Dataset:
    def __init__(self, name: str):
        self.name = name
        self.tables: list[dict[str, Any]] = []
        self.answers: dict[str, dict] = {}  # repeat questions, kept with the file they belong to
        self._db = sqlite3.connect(":memory:", check_same_thread=False)
        self._lock = threading.Lock()

    @classmethod
    def load(cls, filename: str, content: bytes) -> "Dataset":
        name = re.sub(r"[^\w .()-]", "_", Path(filename.replace("\\", "/")).name)[-80:] or "data"
        if len(content) > MAX_BYTES:
            raise DataError(f"That file is too big. The limit is {MAX_BYTES // 1024 // 1024} MB.")
        if not content.strip():
            raise DataError("That file is empty.")
        data = cls(name)
        if content.startswith(b"SQLite format 3\x00"):
            data._add_sqlite(content)
        elif name.lower().endswith((".csv", ".tsv", ".txt")):
            data._add_csv(content)
        else:
            raise DataError("Upload a CSV file or a SQLite database (.db or .sqlite).")
        data._lock_down()
        return data

    # Loading -----------------------------------------------------------

    def _add_csv(self, content: bytes) -> None:
        text = _decode(content)
        try:
            dialect: Any = csv.Sniffer().sniff(text[:20_000], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        try:
            rows = [r for r in csv.reader(io.StringIO(text, newline=""), dialect) if any(c.strip() for c in r)]
        except csv.Error as exc:
            raise DataError("That CSV could not be read. Check that every row has the same columns.") from exc
        if len(rows) < 2:
            raise DataError("The CSV needs a header row and at least one row of data.")
        header, body = rows[0], rows[1:]
        width = max(len(header), max(map(len, body)))
        header += [""] * (width - len(header))
        columns = [[(r[i].strip() or None) if i < len(r) else None for r in body] for i in range(width)]
        self._add_table(Path(self.name).stem, header, columns)

    def _add_sqlite(self, content: bytes) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            path = Path(folder) / "upload.db"
            path.write_bytes(content)
            source = sqlite3.connect(f"{path.as_uri()}?mode=ro&immutable=1", uri=True)
            try:
                source.execute("PRAGMA trusted_schema=OFF")
                source.execute("PRAGMA cell_size_check=ON")
                source.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_BYTES)
                deadline = time.monotonic() + 10
                source.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)
                source.text_factory = lambda raw: raw.decode("utf-8", "replace")
                names = source.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                    "AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name"
                ).fetchall()
                if not names:
                    raise DataError("That database has no tables.")
                if len(names) > MAX_TABLES:
                    raise DataError(f"That database has {len(names)} tables. The limit is {MAX_TABLES}.")
                for (table,) in names:
                    cursor = source.execute(f"SELECT * FROM {_quote(table)}")
                    rows = cursor.fetchmany(MAX_ROWS + 1)
                    header = [d[0] for d in cursor.description]
                    values = [[_plain(r[i]) for r in rows] for i in range(len(header))]
                    self._add_table(table, header, values)
            except sqlite3.Error as exc:
                raise DataError("That database could not be read. It may be damaged or encrypted.") from exc
            finally:
                source.close()

    def _add_table(self, name: str, header: list[str], columns: list[list]) -> None:
        rows = len(columns[0]) if columns else 0
        if len(columns) > MAX_COLUMNS:
            raise DataError(f"That table has {len(columns)} columns. The limit is {MAX_COLUMNS}.")
        if rows + sum(t["rows"] for t in self.tables) > MAX_ROWS:
            raise DataError(f"That file has too many rows. The limit is {MAX_ROWS:,}.")
        table = _unique(_identifier(name, "data"), {t["name"] for t in self.tables})
        described, taken = [], set()
        for i, title in enumerate(header):
            column = _unique(_identifier(title, f"column_{i + 1}"), taken)
            taken.add(column)
            columns[i], kind = _typed(columns[i])
            described.append({"name": column, "type": kind, "values": _examples(columns[i], kind)})
        types = {"integer": "INTEGER", "decimal": "REAL"}
        definition = ", ".join(f"{_quote(c['name'])} {types.get(c['type'], 'TEXT')}" for c in described)
        self._db.execute(f"CREATE TABLE {_quote(table)} ({definition})")
        marks = ", ".join("?" * len(described))
        self._db.executemany(f"INSERT INTO {_quote(table)} VALUES ({marks})", zip(*columns))
        self._db.commit()
        self.tables.append({"name": table, "rows": rows, "columns": described})

    def _lock_down(self) -> None:
        def allow(action, first, second, *_):
            if action not in READS or (action == sqlite3.SQLITE_FUNCTION and second == "load_extension"):
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK

        self._db.execute("PRAGMA query_only=ON")
        self._db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
        self._db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 5000)
        self._db.set_authorizer(allow)

    # Using -------------------------------------------------------------

    def schema(self) -> str:
        """Table and column names with example values, for the model."""
        lines = []
        for t in self.tables:
            lines.append(f"{t['name']} ({t['rows']} rows)")
            for c in t["columns"]:
                lines.append(f"  {c['name']} {c['type']}" + (f": {c['values']}" if c["values"] else ""))
        text = "\n".join(lines)
        return text if len(text) <= 5000 else text[:5000] + "\n  ..."

    def query(self, sql: str) -> dict[str, Any]:
        sql = sql.strip().rstrip(";").strip()
        with self._lock:
            deadline = time.monotonic() + SECONDS
            self._db.set_progress_handler(lambda: time.monotonic() > deadline, 1000)
            try:
                cursor = self._db.execute(sql)
                rows = cursor.fetchmany(SHOWN_ROWS + 1)
                columns = [d[0] for d in cursor.description or []]
            except (sqlite3.Error, sqlite3.Warning) as exc:
                message = str(exc)
                if "interrupted" in message:
                    raise DataError("That query took too long. Use a simpler one.") from exc
                if "not authorized" in message or "prohibited" in message:
                    raise DataError("Only SELECT queries on the listed tables are allowed.") from exc
                raise DataError(f"SQL error: {message[:200]}") from exc
        if not columns:
            raise DataError("Write a SELECT query.")
        shown, size = [], 0
        for row in rows[:SHOWN_ROWS]:
            cells = [_plain(v) for v in row]
            size += sum(len(str(v)) + 3 for v in cells)
            if size > RESULT_CHARS and shown:
                break
            shown.append(cells)
        return {"columns": columns, "rows": shown, "more_rows_not_shown": len(shown) < len(rows)}

    def suggestions(self) -> list[str]:
        """Three questions that make sense for this data."""
        t = max(self.tables, key=lambda t: t["rows"])
        words = lambda c: c["name"].replace("_", " ")  # noqa: E731
        groups = [c for c in t["columns"] if c["type"] == "text" and c["values"].startswith("one of")]
        label = r"(^|_)(id|no|num|number|index|code)$|year|zip|phone|postcode"
        numbers = [
            c for c in t["columns"]
            if c["type"] in ("integer", "decimal") and c["values"] != "0 to 1" and not re.search(label, c["name"])
        ]
        found = []
        if groups:
            found.append(f"How many rows are there for each {words(groups[0])}?")
        if numbers and groups:
            found.append(f"What is the average {words(numbers[0])} by {words(groups[-1])}?")
        elif numbers:
            found.append(f"What are the average, lowest and highest {words(numbers[0])}?")
        return [*found, "What is in this data? Give me a quick summary."]


def _decode(content: bytes) -> str:
    if content.startswith((b"\xff\xfe", b"\xfe\xff")):
        encodings = ["utf-16"]
    else:
        encodings = ["utf-8-sig", "cp1252"]
    for encoding in encodings:
        try:
            text = content.decode(encoding)
        except UnicodeDecodeError:
            continue
        if "\x00" not in text:
            return text
    raise DataError("That does not look like a text CSV file.")


def _identifier(title: str, fallback: str) -> str:
    name = re.sub(r"\W+", "_", str(title).strip().lower()).strip("_")[:40]
    if not name:
        return fallback
    return f"c_{name}" if name[0].isdigit() else name


def _unique(name: str, taken: set[str]) -> str:
    candidate, n = name, 2
    while candidate in taken:
        candidate, n = f"{name}_{n}", n + 1
    return candidate


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _plain(value: Any) -> Any:
    if isinstance(value, bytes):
        return "[binary]"
    if isinstance(value, float):
        return round(value, 6)
    return value[:CELL_CHARS] if isinstance(value, str) else value


def _typed(values: list) -> tuple[list, str]:
    """Convert a column to numbers or ISO dates when every value allows it."""
    present = [v for v in values if v is not None]
    if not present:
        return values, "text"
    if all(isinstance(v, (int, float)) for v in present):
        return values, "integer" if all(isinstance(v, int) for v in present) else "decimal"
    if not all(isinstance(v, str) for v in present):
        return [None if v is None else str(v) for v in values], "text"
    if all(INTEGER.fullmatch(v) for v in present):
        return [None if v is None else int(v) for v in values], "integer"
    # A leading zero (007, 0861234567) means a code or phone number, not an amount.
    if not any(re.match(r"[+-]?0\d", v) for v in present):
        if all(DECIMAL.fullmatch(v) for v in present) and any("." in v for v in present):
            return [None if v is None else float(v) for v in values], "decimal"
        if all(MONEY.fullmatch(v) for v in present) and any(re.search(r"[$€£₹,]", v) for v in present):
            return [None if v is None else float(re.sub(r"[^\d.+-]", "", v)) for v in values], "decimal"
    dates = [SLASH_DATE.fullmatch(v) for v in present]
    if all(dates):
        month_first = any(int(m[2]) > 12 for m in dates)  # otherwise read as day first
        try:
            order = "%m-%d-%Y" if month_first else "%d-%m-%Y"
            to_iso = lambda v: datetime.strptime(re.sub(r"[/.]", "-", v), order).date().isoformat()  # noqa: E731
            return [None if v is None else to_iso(v) for v in values], "date"
        except ValueError:
            pass
    if all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", v) for v in present):
        return values, "date"
    return values, "text"


def _examples(values: list, kind: str) -> str:
    present = [v for v in values if v is not None]
    if not present:
        return "always empty"
    if kind in ("integer", "decimal", "date"):
        return f"{min(present)} to {max(present)}"
    different = list(dict.fromkeys(str(v)[:40] for v in present))
    if len(different) <= 12 and len(different) < max(len(present), 2):
        return "one of " + ", ".join(map(repr, different))
    return "e.g. " + ", ".join(map(repr, different[:2]))
