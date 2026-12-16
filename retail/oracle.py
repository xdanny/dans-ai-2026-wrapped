"""Independent expected results using integer arithmetic, Python dictionaries and dates."""

from __future__ import annotations

import csv
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
import json
import hashlib

import duckdb

ROOT = Path(__file__).resolve().parent
TABLES = json.loads((ROOT / "brief/tables.json").read_bytes())["tables"]
ORDERS = {
    k: ("market,sku" if k == "product_leaders" else cols[0])
    for k, cols in TABLES.items()
}
TEXT = {"invoice", "sku", "market", "kind", "reason"}
TYPES = {
    field: "VARCHAR" if field in TEXT else "DATE" if field == "sold_on" else "BIGINT"
    for columns in TABLES.values()
    for field in columns
}
QUERIES = (ROOT / "brief/questions.sql").read_text()


def load(source):
    with (source / "period.csv").open() as f:
        [bounds] = list(csv.DictReader(f))
    with duckdb.connect() as db:
        records = db.execute(
            """SELECT line_id,invoice,sku,sold_on,market,quantity,unit_pence
                                FROM read_parquet(?) ORDER BY line_id""",
            [str(source / "lines.parquet")],
        ).fetchall()
    return (
        records,
        date.fromisoformat(bounds["first_day"]),
        date.fromisoformat(bounds["last_day"]),
    )


def expected(rows, first, last):
    ledger, exceptions, cashbook, leaders = [], [], [], []
    days = {first + timedelta(days=n): [0, 0] for n in range((last - first).days + 1)}
    by_item = defaultdict(lambda: [0, 0])
    seen = set()
    for key, inv, item, when, market, qty, price in rows:
        if (
            key in seen
            or when not in days
            or inv[0] not in "ACS"
            or market not in ("UK", "Overseas")
        ):
            raise ValueError("Invalid input row")
        seen.add(key)
        credit = inv.startswith("C")
        if inv.startswith("A"):
            exceptions.append((key, "adjustment"))
        elif price <= 0:
            exceptions.append((key, "bad_price"))
        elif qty == 0 or (qty < 0) != credit:
            exceptions.append((key, "bad_sign"))
        else:
            amount = price * qty
            ledger.append(
                (
                    key,
                    inv,
                    item,
                    when,
                    market,
                    "refund" if credit else "sale",
                    abs(qty),
                    amount,
                )
            )
            days[when][int(credit)] += abs(amount)
            by_item[(market, item)][int(credit)] += abs(amount)
    balance = 0
    for day, (gross, credits) in days.items():
        balance += gross - credits
        cashbook.append((day, gross, credits, gross - credits, balance))
    ranks = {}
    for market in ("UK", "Overseas"):
        totals = sorted(
            {s - r for (m, _), (s, r) in by_item.items() if m == market}, reverse=True
        )
        ranks[market] = {v: i for i, v in enumerate(totals, 1)}
    for (market, item), (gross, credits) in sorted(by_item.items()):
        value = gross - credits
        leaders.append((market, item, gross, credits, value, ranks[market][value]))
    if sum(r[-1] for r in ledger) != balance or sum(r[-2] for r in leaders) != balance:
        raise ArithmeticError("Inconsistent totals")
    return dict(
        ledger=sorted(ledger),
        exceptions=sorted(exceptions),
        cashbook=cashbook,
        product_leaders=leaders,
    )


def answers(ref):
    q1 = [
        (day, balance)
        for day, paid, refund, _, balance in ref["cashbook"]
        if paid == refund == 0
    ]
    markets = defaultdict(lambda: [0, 0, 0])
    q3 = []
    for m, item, s, r, n, rank in ref["product_leaders"]:
        v = markets[m]
        v[0] += s
        v[1] += r
        v[2] += n
        if rank <= 3:
            q3.append((m, rank, item, n))
    return [q1, [(m, *v) for m, v in sorted(markets.items())], sorted(q3)]


def row_hash(rows):
    encoded = json.dumps(
        rows, separators=(",", ":"), default=str, ensure_ascii=True
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def fingerprints(ref):
    return {k: {"rows": len(v), "sha256": row_hash(v)} for k, v in ref.items()}


def build_reference(src, dst):
    """Export calculator for the browser. Outside all model workspaces."""
    ref = expected(*load(src))
    dst.mkdir(parents=True, exist_ok=True)
    with duckdb.connect() as db:
        db.execute("SET threads=1")
        for table, rows in ref.items():
            columns = TABLES[table]
            # Unlike the independent Python calculation, this is serialization only.
            with db.cursor() as c:
                names = ",".join(f"{col} {TYPES[col]}" for col in columns)
                c.execute(f"CREATE TABLE {table}({names})")
                if rows:
                    import tempfile

                    with tempfile.TemporaryDirectory() as td:
                        path = Path(td) / "transfer.csv"
                        with path.open("w", newline="") as out:
                            writer = csv.writer(out)
                            writer.writerows(rows)
                        c.execute(
                            f"COPY {table} FROM '{str(path).replace(chr(39), chr(39) * 2)}' (FORMAT CSV,HEADER false)"
                        )
                c.execute(
                    f"COPY {table} TO ? (FORMAT PARQUET, COMPRESSION ZSTD)",
                    [str(dst / (table + ".parquet"))],
                )
                if (
                    c.execute(
                        f"SELECT * FROM {table} ORDER BY {ORDERS[table]}"
                    ).fetchall()
                    != rows
                ):
                    raise ValueError("Reference export changed a value")
        if [
            db.execute(q).fetchall() for q in db.extract_statements(QUERIES)
        ] != answers(ref):
            raise ValueError(
                "Published queries disagree with the independent business answers"
            )
    (dst / "lines.parquet").write_bytes((src / "lines.parquet").read_bytes())
    return ref


if __name__ == "__main__":
    ref = build_reference(ROOT / "data/2010-12-a", ROOT.parent / "site/data/retail")
    print("Published first period", {name: len(rows) for name, rows in ref.items()})
    print("Quiet days", answers(ref)[0], "Market totals", answers(ref)[1])
