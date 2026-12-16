"""Verify the frozen CoSQL roster and execute one read-only SQLite statement at a time."""

from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
import sys
import time
import zipfile
from contextlib import ExitStack, closing, contextmanager
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lab.sql import MAX_SQL, _authorize, extract
from reproduction import references
from reproduction.prepare import BRIEF, EXPECTED, HOLDOUT, PREP, require, sha

from lab import read


@dataclass(frozen=True)
class Dialog:
    uid: str
    database: str
    system: str
    questions: tuple[str, ...]
    keys: tuple[str, ...]

    def turn_id(self, turn):
        return f"{self.uid}:{turn}"


def load_dialogs(work, edition):
    path = (
        BRIEF / (HOLDOUT + ".structured_brief.jsonl")
        if edition == "brief"
        else PREP / (HOLDOUT + ".jsonl")
    )
    with (work / edition / path).open("rb") as stream:
        raw = stream.read(2_000_000)
    require(sha(raw) == EXPECTED[edition][HOLDOUT], "Wrong prepared holdout SHA-256")
    dialogs, roster, ids = [], [], []
    for row in map(json.loads, raw.splitlines()):
        messages = row["messages"]
        n = row["assistant_turn_count"]
        require(
            row["split_id"] == HOLDOUT
            and row["split_role"] == "clean_local_holdout"
            and not row["uses_oracle_planning_hints"]
            and not row["semantic_context_pruned_by_oracle_labels"]
            and [m["role"] for m in messages] == ["system"] + ["user", "assistant"] * n,
            "Unexpected dialogue format, split or oracle metadata",
        )
        # Drop all annotations and separate the key from the prompt at ingestion.
        dialog = Dialog(
            row["split_row_id"],
            row["database_id"],
            messages[0]["content"],
            tuple(m["content"] for m in messages[1::2]),
            tuple(m["content"] for m in messages[2::2]),
        )
        dialogs.append(dialog)
        for i, sql in enumerate(dialog.keys):
            ids.append(dialog.turn_id(i))
            roster.append((HOLDOUT, row["split_role"], dialog.uid, dialog.database, i, sql))
    expected = references.read("verified.json")["endpoint_rosters"]["reference"]
    identity = read("sft")["endpoint_identity"]["reference"]
    require(
        len(dialogs) == expected["dialogs"] == 193
        and len(set(ids)) == len(ids) == 680
        and references.digest(roster) == expected["references_sha256"]
        and references.digest([d.uid for d in dialogs]) == identity["split_row_ids_sha256"]
        and references.digest(ids) == identity["split_eval_turn_ids_sha256"],
        "The 193 dialogues or 680 ordered turn IDs and targets changed",
    )
    return dialogs


def limit_heap():
    """Apply once in the dedicated command process. SQLite heap limits are process-wide."""
    with closing(sqlite3.connect(":memory:")) as conn:
        limit = conn.execute("PRAGMA hard_heap_limit=402653184").fetchone()
        require(limit and 0 < limit[0] <= 384 * 1024**2, "SQLite heap limit unavailable")


def restrict(conn):
    conn.execute("PRAGMA trusted_schema=OFF")
    conn.execute("PRAGMA temp_store=MEMORY")
    conn.execute("PRAGMA query_only=ON")
    for name, value in {
        "LENGTH": 64_000,
        "SQL_LENGTH": MAX_SQL,
        "COLUMN": 32,
        "EXPR_DEPTH": 60,
        "COMPOUND_SELECT": 10,
        "VDBE_OP": 20_000,
        "LIKE_PATTERN_LENGTH": 512,
        "ATTACHED": 0,
        "VARIABLE_NUMBER": 0,
        "TRIGGER_DEPTH": 0,
        "FUNCTION_ARG": 16,
    }.items():
        conn.setlimit(getattr(sqlite3, "SQLITE_LIMIT_" + name), value)
    conn.set_authorizer(_authorize)


@contextmanager
def databases(archive):
    """Verify the ZIP and every member before any inference. Never extract a path."""
    with ExitStack() as stack:
        f = stack.enter_context(archive.open("rb"))
        digest = hashlib.file_digest(f, "sha256").hexdigest()
        require(digest == read("case_sources")["cosql_archive_sha256"], "Wrong CoSQL ZIP SHA-256")
        f.seek(0)
        dbs = {}
        with zipfile.ZipFile(f) as z:
            for name, pin in references.read("dev_databases.json").items():
                conn = stack.enter_context(
                    closing(sqlite3.connect(":memory:", cached_statements=0))
                )
                conn.deserialize(references.checked(z, f"database/{name}/{name}.sqlite", pin))
                restrict(conn)
                dbs[name] = conn
        yield dbs


class LimitError(ValueError):
    pass


def query(conn, sql):
    """Enforce limits throughout both execution and row retrieval."""
    statement = extract(sql)
    deadline = time.monotonic() + 4
    steps = iter(range(25_000))
    conn.set_progress_handler(
        lambda: next(steps, None) is None or time.monotonic() >= deadline, 1000
    )
    rows = []
    size = 0
    try:
        with closing(conn.execute(statement)) as cursor:
            columns = [column[0] for column in cursor.description]
            for row in cursor:
                for cell in row:
                    if (
                        isinstance(cell, bytes)
                        or isinstance(cell, float)
                        and not math.isfinite(cell)
                    ):
                        raise LimitError("invalid_cell")
                    size += len(cell.encode("utf-8")) if isinstance(cell, str) else 8
                # The known corrupt WTA key decodes 15,237 rows before the bad text.
                if len(rows) >= 20_000 or size > 1_048_576:
                    raise LimitError("result_limit")
                rows.append(row)
        return {"columns": columns, "rows": rows}
    finally:
        conn.set_progress_handler(None, 0)


def execute(conn, sql):
    """Return coarse error classes. SQLite errors may contain private table values."""
    try:
        return query(conn, sql), None
    except LimitError as exc:
        return None, str(exc)
    except (MemoryError, OverflowError):
        return None, "memory_limit"
    except sqlite3.Error as exc:
        message = str(exc).lower()
        for text, kind in [
            ("decode to utf-8", "utf8_decode"),
            ("syntax error", "sqlite_syntax"),
            ("incomplete input", "sqlite_syntax"),
            ("unrecognized token", "sqlite_syntax"),
            ("interrupted", "operation_limit"),
            ("not authorized", "denied"),
            ("prohibited", "denied"),
            ("no such column", "unknown_column"),
            ("no such table", "unknown_table"),
            ("one statement", "multiple_statements"),
        ]:
            if text in message:
                return None, kind
        return None, "sqlite_error"


def ordered(sql):
    """Check only the pinned reference SQL for an outer ORDER BY or LIMIT."""
    depth = 0
    for token in re.findall(
        r"""'(?:''|[^'])*'|"(?:""|[^"])*"|\[[^\]]*\]|[()]|\b(?:ORDER\s+BY|LIMIT)\b""",
        sql,
        re.IGNORECASE,
    ):
        if token == "(":
            depth += 1
        elif token == ")":
            depth -= 1
        elif depth == 0 and token[0].isalpha():
            return True
    return False


def answer_keys(dialogs, dbs):
    """Run the pinned keys once. Any change in the known unscorable set stops the run."""
    keys = {}
    errors = {}
    for dialog in dialogs:
        for i, reference in enumerate(dialog.keys):
            uid = dialog.turn_id(i)
            sql = references.clean(reference)
            value, error = execute(dbs[dialog.database], sql)
            keys[uid] = (value, error, ordered(sql))
            if error:
                errors[uid] = error
    audit = read("references")["panels"]["reference"]
    expected = {f"{e['row']}:{e['turn_index']}": e["kind"] for e in audit["failures"]}
    empty = sum(value is not None and not value["rows"] for value, _, _ in keys.values())
    require(
        errors == expected
        and len(keys) - len(errors) == audit["executed"] == 678
        and empty == audit["empty"] == 13,
        f"Reference execution drift on SQLite {sqlite3.sqlite_version}. Check the reference audit.",
    )
    return keys
