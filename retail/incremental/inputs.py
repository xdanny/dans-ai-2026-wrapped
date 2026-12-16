"""Versioned deliveries derived from two UCI Online Retail sale-line samples.

Only the original sale quantities, amounts, dates, aliased IDs and markets
come from UCI. Refunds, corrections, delivery order and voids are simulated.
"""

import csv
import json
import random
import shutil
import sys
import tempfile
from collections import Counter
from datetime import date as calendar_date
from datetime import timedelta
from pathlib import Path

import duckdb

from retail import grade, plan
from retail.incremental import oracle
from retail.oracle import load as source_rows

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
PANELS = ("2011-06-b", "2011-07-b")
STEPS = ("initial", "update", "repeat", "correction")
FILES = ("initial.parquet", "update.parquet", "update.parquet", "correction.parquet")


def deliveries(panel):
    raw, first, last = source_rows(plan.HERE / "data" / panel)
    # The input line_id is a surrogate from the source processing, not a customer ID.
    sales = [r for r in raw if r[1].startswith("S") and min(r[-2:]) > 0]
    rng = random.Random("retail-deltas-v1/" + panel)
    rng.shuffle(sales)
    groups = [[], [], []]
    for i, (key, _, _, date, market, qty, price) in enumerate(sales):
        sale = (key, 1, "sale", key, date, market, qty, price, False)
        start = 2 if i % 23 == 0 else 1 if i % 11 == 0 else 0
        groups[start].append(sale)
        # Exact duplicates, corrections in the same file and stale redelivery.
        if i % 29 == 0:
            groups[start].append(sale)
        if i % 7 == 0:
            next_market = "UK" if market == "Overseas" else "Overseas"
            moved = max(first, date - timedelta(days=1))
            v2 = (
                key,
                2,
                "sale",
                key,
                moved if moved.weekday() != 5 else date,
                next_market,
                qty + 1,
                price + 9,
                False,
            )
            groups[0 if i % 3 == 0 else 1].append(v2)
            groups[2].append(sale)
        if i % 13 == 0:
            groups[1].append((key, 3, *sale[2:-1], True))
            groups[2].append(sale)
            if i % 2:
                groups[2].append((key, 4, *sale[2:-1], False))

        def refund(n, day=date, units=1, ref=key, *, original=date, sale=key):
            # Keep the shop's Saturday gaps in the simulated activity.
            if day.weekday() == 5:
                day = (
                    day + timedelta(days=1)
                    if day >= original
                    else day - timedelta(days=1)
                )
                day = min(last, max(first, day))
            return (
                100_000_000 + 10 * sale + n,
                1,
                "refund",
                ref,
                day,
                "-",
                units,
                0,
                False,
            )

        if i % 5 == 0:
            # Some refunds precede the arrival of their underlying sale.
            credit = refund(1, min(last, date + timedelta(days=1)), max(qty // 2, 1))
            groups[0].append(credit)
            if i % 10 == 0:
                groups[1].append((credit[0], 2, *credit[2:-1], True))
                groups[2].append(credit)
        if i % 17 == 0:
            # Equal dates, deterministic ordering, more units than were sold.
            groups[0].extend((refund(2, units=qty), refund(3), refund(4)))
            groups[1].append(refund(2, units=qty))
            groups[2].append((refund(2)[0], 2, *refund(2)[2:-1], True))
        if i % 31 == 0 and date > first:
            groups[0].append(refund(5, date - timedelta(days=1)))
        if i % 43 == 0:
            groups[0].append(refund(6, ref=900_000_000 + key))
        if i % 8 == 0:
            # A later file can require recalculating a prior day's balance.
            groups[1].append(refund(7))
        if i % 19 == 0:
            groups[2].append(refund(8, units=qty))
    for group in groups:
        rng.shuffle(group)
    return groups, first, last, len(sales)


def write_parquet(rows, path):
    with (
        tempfile.TemporaryDirectory() as tmp,
        duckdb.connect(config={"threads": 1}) as db,
    ):
        fields = oracle.TABLES["events"]
        source = Path(tmp) / "events.csv"
        with source.open("w", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(fields)
            writer.writerows(rows)
        columns = {n: oracle.TYPES[n] for n in fields}
        db.execute(
            "CREATE TABLE delivery AS SELECT * FROM read_csv(?, header=true, columns=?)",
            [str(source), columns],
        )
        db.execute("COPY delivery TO ? (FORMAT PARQUET, COMPRESSION ZSTD)", [str(path)])


def read(panel):
    src = DATA / panel
    with (src / "period.csv").open() as f:
        [period] = list(csv.DictReader(f))
    first, last = (
        calendar_date.fromisoformat(period[k]) for k in ("first_day", "last_day")
    )
    return [oracle.load(src / name) for name in FILES], first, last


def attest(panel):
    groups, first, last, sales = deliveries(panel)
    actual, start, end = read(panel)
    assert (first, last) == (start, end) and actual == [
        groups[0],
        groups[1],
        groups[1],
        groups[2],
    ]
    summary = {}
    refs = []
    for i, step in enumerate(STEPS):
        tables = oracle.expected(actual[: i + 1], first, last)
        refs.append(tables)
        reasons = Counter(r for _, r in tables["exceptions"])
        assert set(reasons) == {"before_sale", "missing_sale", "over_limit"}
        assert any(balance != 0 for _, _, balance in oracle.answers(tables)[2])
        summary[step] = {
            "delivered": len(actual[i]),
            "tables": {name: len(rows) for name, rows in tables.items()},
            "reasons": dict(reasons),
            "queries": [len(a) for a in oracle.answers(tables)],
        }
    assert refs[1] == refs[2]
    for left, right in [(0, 1), (2, 3)]:
        assert all(refs[left][k] != refs[right][k] for k in oracle.TABLES)
    return {
        "sourceSales": sales,
        "first": str(first),
        "last": str(last),
        "steps": summary,
        "sourceSha256": grade.digest(plan.HERE / "data" / panel / "lines.parquet"),
    }


if __name__ == "__main__":
    if sys.argv[1:] == ["--generate"]:
        for panel in PANELS:
            folder = DATA / panel
            folder.mkdir(parents=True, exist_ok=False)
            shutil.copyfile(
                plan.HERE / "data" / panel / "period.csv", folder / "period.csv"
            )
            groups, _, _, _ = deliveries(panel)
            for name, group in zip(dict.fromkeys(FILES), groups, strict=True):
                write_parquet(group, folder / name)
    elif sys.argv[1:]:
        raise SystemExit(
            "Use --generate in an empty data directory or no flags to verify"
        )
    print(
        json.dumps({panel: attest(panel) for panel in PANELS}, sort_keys=True, indent=2)
    )
