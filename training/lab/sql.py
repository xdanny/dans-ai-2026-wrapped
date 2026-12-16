"""Small, bounded SQLite reader for the three packaged databases.

Inputs are model text. Only a single read query is allowed. The trusted database
seeds are loaded in a fresh in-memory connection, never into a user's database.
"""

from __future__ import annotations

import hashlib
import math
import re
import sqlite3
import zipfile
from contextlib import closing

from . import DATA, read

DATABASES = ("swimming", "pets", "revenue")
MAX_SQL = 12_000
MAX_ROWS = 100
SAFE_FUNCTIONS = frozenset(
    "abs avg coalesce count date datetime dense_rank ifnull instr length like "
    "lower ltrim max min nullif rank replace round row_number rtrim strftime "
    "substr substring sum total trim typeof upper".split()
)


def _authorize(action, first, second, database, trigger):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_RECURSIVE):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and (second or "").lower() in SAFE_FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def extract(response: str, *, brief: bool = False) -> str:
    """Fail closed on ambiguous multiple answers. Do not truncate at a semicolon."""
    if not isinstance(response, str) or not response.strip():
        raise ValueError("The model returned no SQL.")
    text = response.strip()
    if brief:
        parts = re.split(r"(?im)^\s*SQL:\s*", text)
        if len(parts) != 2 or not text.upper().startswith("QUERY_BRIEF:"):
            raise ValueError("Expected a visible QUERY_BRIEF: followed by a single SQL: section.")
        text = parts[1].strip()
    if text.startswith(chr(96) * 3):
        match = re.fullmatch(r"\x60{3}(?:sql|sqlite)?\s*(.*?)\s*\x60{3}", text, re.I | re.S)
        if not match:
            raise ValueError("Expected one complete SQL code block.")
        text = match[1].strip()
    if len(text) > MAX_SQL or "\0" in text or not re.match(r"^(SELECT|WITH)\b", text, re.I):
        raise ValueError("Only one bounded SELECT or WITH query is allowed.")
    return text


def original_database(database, archive):
    """Read one pinned SQLite image. Never extract paths or use an external database."""
    if archive is None:
        return None
    if database not in ("pets", "swimming"):
        raise ValueError("The CoSQL archive supplies only the pet and swimmer examples.")
    if not hasattr(sqlite3.Connection, "deserialize"):
        raise ValueError("Full CoSQL tables require a Python SQLite build with deserialize().")
    key = "pets_1" if database == "pets" else database
    filename = key + ".sqlite"
    expected = read("case_sources")["original_databases_sha256"][filename]
    try:
        with zipfile.ZipFile(archive) as source:
            member = source.getinfo(f"cosql_dataset/database/{key}/{filename}")
            if member.file_size > 1_000_000:
                raise ValueError("Unexpected CoSQL database size.")
            image = source.read(member)
    except (zipfile.BadZipFile, KeyError) as exc:
        raise ValueError("Use the original CoSQL archive with its database/ directory.") from exc
    if hashlib.sha256(image).hexdigest() != expected:
        raise ValueError("CoSQL database SHA-256 mismatch.")
    return image


def query(database: str, statement: str, *, image: bytes | None = None) -> dict:
    if database not in DATABASES:
        raise ValueError("Unknown demo database.")
    sql = extract(statement)
    with closing(sqlite3.connect(":memory:")) as db:
        if image is None:
            db.executescript((DATA / (database + ".sql")).read_text(encoding="utf-8"))
        else:
            db.deserialize(image)
        db.execute("PRAGMA trusted_schema = OFF")
        db.execute("PRAGMA query_only = ON")
        for limit, value in [
            (sqlite3.SQLITE_LIMIT_LENGTH, 64_000),
            (sqlite3.SQLITE_LIMIT_COLUMN, 32),
            (sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 60),
            (sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 10),
            (sqlite3.SQLITE_LIMIT_SQL_LENGTH, MAX_SQL),
            (sqlite3.SQLITE_LIMIT_VDBE_OP, 20_000),
            (sqlite3.SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 512),
            (sqlite3.SQLITE_LIMIT_ATTACHED, 0),
        ]:
            db.setlimit(limit, value)
        db.set_authorizer(_authorize)
        budget = iter(range(500))
        db.set_progress_handler(lambda: next(budget, None) is None, 1000)
        try:
            cursor = db.execute(sql)
            rows = cursor.fetchmany(MAX_ROWS + 1)
        except MemoryError as exc:
            raise ValueError("Query exceeds the SQLite instruction limit.") from exc
        if len(rows) > MAX_ROWS:
            raise ValueError(f"Result exceeds {MAX_ROWS} rows.")
        for row in rows:
            for cell in row:
                if isinstance(cell, bytes) or (isinstance(cell, float) and not math.isfinite(cell)):
                    raise ValueError("Binary and non-finite results are unsupported.")
        return {"columns": [c[0] for c in cursor.description], "rows": [list(r) for r in rows]}


def _key(row):
    # The source scorer normalizes integers to floats before unordered sorting.
    return tuple(
        ("float:" + repr(float(v))) if isinstance(v, (int, float)) else f"{type(v).__name__}:{v!r}"
        for v in row
    )


def _equal(left, right):
    if isinstance(left, (float, int)) and isinstance(right, (float, int)):
        return math.isclose(left, right, rel_tol=1e-6, abs_tol=1e-6)
    return left == right


def compare(actual: dict, expected: dict, *, ordered: bool) -> dict:
    """Check selected column order and duplicate rows. Strict also checks aliases."""
    left, right = actual["rows"], expected["rows"]
    if not ordered:
        left, right = sorted(left, key=_key), sorted(right, key=_key)
    values = (
        len(left) == len(right)
        and len(actual["columns"]) == len(expected["columns"])
        and all(
            len(a) == len(b) and all(_equal(x, y) for x, y in zip(a, b, strict=True))
            for a, b in zip(left, right, strict=True)
        )
    )
    return {"value": values, "strict": values and actual["columns"] == expected["columns"]}


def grade(
    db: str, statement: str, reference: str, *, ordered: bool, image: bytes | None = None
) -> dict:
    """Run the reference outside the error handler so broken answer keys fail loudly."""
    expected = query(db, reference, image=image)
    try:
        actual = query(db, statement, image=image)
    except (ValueError, sqlite3.Error) as exc:
        return {"error": str(exc), "strict": False, "value": False}
    return {**actual, **compare(actual, expected, ordered=ordered)}
