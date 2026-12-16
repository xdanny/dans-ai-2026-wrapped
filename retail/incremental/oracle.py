"""Independent Python accounting for every delivery prefix. DuckDB only reads Parquet."""

import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from typing import NamedTuple

import duckdb

BRIEF = Path(__file__).resolve().parent / "brief"
TABLES = json.loads((BRIEF / "tables.json").read_bytes())["tables"]
ORDERS = {name: "event_id" for name in TABLES}
ORDERS["cashbook"] = "booked_on, market"
TYPES = {field: "BIGINT" for columns in TABLES.values() for field in columns}
TYPES.update(
    booked_on="DATE",
    voided="BOOLEAN",
    kind="VARCHAR",
    market="VARCHAR",
    reason="VARCHAR",
)
QUERIES = (BRIEF / "questions.sql").read_text()
MARKETS = ("Overseas", "UK")
INTEGERS = {
    "TINYINT",
    "SMALLINT",
    "INTEGER",
    "BIGINT",
    "HUGEINT",
    "UTINYINT",
    "USMALLINT",
    "UINTEGER",
    "UBIGINT",
    "UHUGEINT",
}


class Event(NamedTuple):
    event_id: int
    version_no: int
    kind: str
    sale_id: int
    booked_on: date
    market: str
    units: int
    unit_pence: int
    voided: bool


def load(path):
    """Read one delivery, checking its physical schema before projecting column order."""
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(path)
    columns = TABLES["events"]
    with duckdb.connect() as conn:
        rows = conn.read_parquet(str(path), hive_partitioning=False)
        if sorted(rows.columns) != sorted(columns):
            raise ValueError("Unexpected delivery columns")
        for field, dtype in zip(rows.columns, rows.types, strict=True):
            actual = str(dtype)
            if actual != TYPES[field] and not (
                TYPES[field] == "BIGINT" and actual in INTEGERS
            ):
                raise ValueError(f"Unexpected type for {field}: {actual}")
        return rows.project(", ".join(columns)).fetchall()


def _current(batches, first, last):
    if type(first) is not date or type(last) is not date or first > last:
        raise ValueError("Invalid inclusive reporting period")
    versions, latest = {}, {}
    for batch in batches:
        for row in batch:
            if len(row) != len(Event._fields):
                raise ValueError("Unexpected number of event fields")
            event = Event(*row)
            for name, value in zip(Event._fields, event, strict=True):
                # isinstance(True, int) would allow a boolean in a money or ID field.
                if type(value) is not Event.__annotations__[name]:
                    raise ValueError(f"Invalid or missing {name}")
            key = event.event_id
            if (
                not first <= event.booked_on <= last
                or event.version_no < 1
                or event.units < 1
            ):
                raise ValueError(f"Invalid date, version or units for event {key}")
            if event.kind == "sale":
                if (
                    event.sale_id != key
                    or event.market not in MARKETS
                    or event.unit_pence <= 0
                ):
                    raise ValueError(f"Invalid sale {key}")
            elif event.kind == "refund":
                if event.market != "-" or event.unit_pence != 0:
                    raise ValueError(f"Invalid refund {key}")
            else:
                raise ValueError(f"Unknown kind for event {key}")

            # Keep old versions here too. A contradictory stale delivery is still invalid.
            if versions.setdefault((key, event.version_no), event) != event:
                raise ValueError(
                    f"Conflicting rows for event {key}, version {event.version_no}"
                )
            old = latest.get(key)
            if old and (old.kind != event.kind or old.sale_id != event.sale_id):
                raise ValueError(f"Changed kind or sale ID for event {key}")
            if not old or event.version_no > old.version_no:
                latest[key] = event
    for event in latest.values():
        sale = latest.get(event.sale_id)
        if sale and sale.kind != "sale":
            raise ValueError(f"Sale ID {event.sale_id} belongs to a refund")
    return [latest[key] for key in sorted(latest)]


def expected(batches, first, last):
    """Reconstruct the full state from all deliveries seen so far, in any arrival order."""
    events = _current(batches, first, last)
    sales = {e.event_id: e for e in events if e.kind == "sale" and not e.voided}
    attempted = defaultdict(int)
    ledger, exceptions = [], []
    for e in sorted(events, key=lambda e: (e.booked_on, e.event_id)):
        if e.voided:
            continue
        sale = sales.get(e.sale_id)
        if sale is None:
            exceptions.append((e.event_id, "missing_sale"))
            continue
        if e.booked_on < sale.booked_on:
            exceptions.append((e.event_id, "before_sale"))
            continue
        net = e.units * sale.unit_pence
        if e.kind == "refund":
            # All eligible candidates consume capacity, even a rejected oversized return.
            attempted[e.sale_id] += e.units
            if attempted[e.sale_id] > sale.units:
                exceptions.append((e.event_id, "over_limit"))
                continue
            net = -net
        ledger.append(
            (e.event_id, e.sale_id, e.booked_on, sale.market, e.kind, e.units, net)
        )

    totals = defaultdict(lambda: [0, 0])
    for _, _, day, market, kind, _, net in ledger:
        totals[day, market][0 if kind == "sale" else 1] += abs(net)
    balances = dict.fromkeys(MARKETS, 0)
    cashbook = []
    for i in range((last - first).days + 1):
        day = first + timedelta(days=i)
        for market in MARKETS:
            gross, refunded = totals[day, market]
            net = gross - refunded
            balances[market] += net
            cashbook.append((day, market, gross, refunded, net, balances[market]))
    return {
        "events": [tuple(e) for e in events],
        "ledger": sorted(ledger),
        "exceptions": sorted(exceptions),
        "cashbook": cashbook,
    }


def answers(tables):
    """Compute each of the three ordered result sets without executing the SQL."""
    markets = defaultdict(lambda: [0, 0, 0])
    quiet = []
    for day, market, gross, refunded, net, balance in tables["cashbook"]:
        totals = markets[market]
        totals[0] += gross
        totals[1] += refunded
        totals[2] += net
        if gross == refunded == 0:
            quiet.append((day, market, balance))
    rejected = defaultdict(list)
    for event_id, reason in tables["exceptions"]:
        rejected[reason].append(event_id)
    return [
        [(market, *markets[market]) for market in sorted(markets)],
        [(reason, len(ids), min(ids)) for reason, ids in sorted(rejected.items())],
        sorted(quiet),
    ]
