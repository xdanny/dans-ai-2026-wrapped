"""Run untrusted SELECTs over disposable in-memory databases with bounded work."""

import re
import sqlite3
from contextlib import closing

from .cases import database, expected, fixture


FUNCTIONS = set("""abs avg between cast changes char coalesce count cume_dist date datetime dense_rank
 first_value floor format glob group_concat hex ifnull iif instr json_extract julianday lag last_value
 lead length like lower ltrim max min mod nth_value ntile nullif percent_rank printf rank replace
 round row_number rtrim sign strftime substr substring sum time total trim typeof unixepoch upper
 ceiling ceil trunc pow power timediff unhex concat concat_ws""".split()) - {"changes"}


def authorize(action, a, b, _db, _source):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_READ and a in ("zones", "dispatch", "ledger"):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and (b or "").lower() in FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def clean_sql(text):
    text = text.strip()
    fenced = re.fullmatch(r"```(?:sqlite|sql)?\s*(.*?)\s*```", text, re.I | re.S)
    return fenced.group(1).strip() if fenced else text


def execute(data, sql):
    if len(sql) > 16000:
        raise ValueError("Answer exceeds 16,000 characters")
    with closing(database(data)) as conn:
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA temp_store=MEMORY")
        conn.execute("PRAGMA trusted_schema=OFF")
        if hasattr(conn, "setlimit"):
            conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 100000)
            conn.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 80)
            conn.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 100)
            conn.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 18000)
        conn.set_authorizer(authorize)
        ticks = iter(range(25000))
        conn.set_progress_handler(lambda: next(ticks, None) is None, 1000)
        rows = conn.execute(clean_sql(sql)).fetchmany(201)
        if len(rows) > 200:
            raise ValueError("More than 200 rows")
        if any(isinstance(v, bytes) or (isinstance(v, str) and len(v) > 1000)
               for row in rows for v in row):
            raise ValueError("Expected short labels and integer measures")
        return [list(row) for row in rows]


def grade(case, sql):
    details = []
    first = {}
    for replicate in range(3):
        data = fixture(case, replicate)
        target = expected(case, data)
        got = []
        error = ""
        try:
            got = execute(data, sql)
            try:
                got.sort()
            except TypeError:
                got.sort(key=repr)
        except (sqlite3.Error, sqlite3.Warning, ValueError, OverflowError) as e:
            error = str(e)[:350]
        ok = not error and target == got
        if not ok and not error:
            error = f"Row mismatch. Expected {len(target)} rows, got {len(got)}."
        details.append({"replicate": replicate, "passed": ok, "error": error})
        if not first or (first["examplePassed"] and not ok):
            first = {"expected":target, "actual":got, "columns":case.columns, "error":error,
                     "examplePassed":ok, "exampleIndex":replicate}
    passed = all(d["passed"] for d in details)
    return dict(first, passed=passed, checks=details)


def score(run, case, sql):
    result = grade(case, sql)
    run.update(result)
    count = sum(item["passed"] for item in result["checks"])
    run["events"].append({"kind":"check", "text":f"{count}/3 datasets matched. {result['error']}".strip()})
    return run
