"""Build the December retail reference with python -m retail.restart.single_browser DEST."""

import argparse
import csv
import json
from collections import Counter
from datetime import date
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from textwrap import indent

import duckdb

from retail import oracle

HERE = Path(__file__).resolve().parent
PLAN = "fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a"
TABLES = ["cashbook", "product_leaders", "ledger", "exceptions", "lines"]


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read_inputs():
    manifest = HERE / "plan.json"
    if digest(manifest) != PLAN:
        raise ValueError("The December study plan changed")
    plan = json.loads(manifest.read_bytes())
    # Only the single-file reference inputs are needed. Never open a submission.
    prefixes = ["retail/restart/brief/single/", "retail/solution/"]
    prefixes.extend("retail/restart/data/" + p + "/" for p in plan["panels"]["single"])
    for name, fingerprint in plan["files"].items():
        required = name.startswith(tuple(prefixes)) or name in {
            "retail/oracle.py",
            "retail/restart/inputs.json",
            "retail/restart/preflight.json",
        }
        if required and digest(HERE.parents[1] / name) != fingerprint:
            raise ValueError(f"{name} differs from the frozen study plan")
    brief = HERE / "brief/single"
    questions = (brief / "questions.sql").read_text().strip().split("\n\n")
    if (
        len(questions) != 3
        or json.loads((brief / "tables.json").read_bytes())["tables"] != oracle.TABLES
    ):
        raise ValueError(
            "Expected the three frozen queries and the single-file table contract"
        )
    inputs = json.loads((HERE / "inputs.json").read_bytes())["panels"]
    checks = json.loads((HERE / "preflight.json").read_bytes())["panels"]
    return plan, questions, inputs, checks


def pounds(pence):
    whole, part = divmod(abs(pence), 100)
    return f"{'−' if pence < 0 else ''}£{whole:,}.{part:02d}"


def examples_for(ref):
    # Choose the day whose refunds exceed half of sales in each sample.
    [(day, sales, refunds, net, _)] = [r for r in ref["cashbook"] if 2 * r[2] > r[1]]
    [(quiet, balance)] = oracle.answers(ref)[0]
    if quiet != date(2011, 12, 3) or any(
        r != "bad_price" for _, r in ref["exceptions"]
    ):
        raise ValueError(
            "The example about quiet days or exception reasons needs updating"
        )
    leaders = ref["product_leaders"]
    first = {market: sku for market, sku, *_, rank in leaders if rank == 1}
    units, amounts, kinds = Counter(), Counter(), Counter()
    for _, invoice, _, _, _, kind, items, amount in ref["ledger"]:
        kinds[kind] += 1
        if kind == "refund":
            units[invoice] += items
            amounts[invoice] -= amount
    invoice = min(units, key=lambda key: (-units[key], key))
    values = {
        "day": day,
        "day_number": day.day,
        "gross": pounds(sales),
        "refunds": pounds(refunds),
        "net": pounds(net),
        "quiet_balance": pounds(balance),
        "uk_first": first["UK"],
        "overseas_first": first["Overseas"],
        "top_five": sum(r[-1] <= 5 for r in leaders),
        "invoice": invoice,
        "items": f"{units[invoice]:,}",
        "credit": pounds(amounts[invoice]),
        "sales_count": f"{kinds['sale']:,}",
        "refund_count": f"{kinds['refund']:,}",
        "rejected": len(ref["exceptions"]),
    }
    template = json.loads((HERE / "single_examples.json").read_bytes())
    for example in template["examples"]:
        for variant in [example] + ([example["try"]] if "try" in example else []):
            variant["sql"] = variant["sql"].format_map(values)
            variant["note"] = variant["note"].format_map(values)
    for step in template["steps"]:
        step["rule"] = step["rule"].format_map(values)
    return template


def compile_steps(db, steps, rows, ref, first, last):
    """Inline only the two input paths, dbt refs and the ephemeral classified model."""
    replacements = {
        "read_parquet('input/lines.parquet')": "lines",
        "read_csv_auto('input/period.csv')": f"(\n        select date '{first}' as first_day,\n               date '{last}' as last_day\n    ) as period",
        **{"{{ ref('" + name + "') }}": name for name in [*ref, "classified"]},
    }
    rejected = dict(ref["exceptions"])
    classified = [(*row, rejected.get(row[0])) for row in rows]
    prep = ""
    for step in steps:
        name = step["model"]
        step["original"] = (HERE.parent / "solution" / step["path"]).read_text()
        sql = step["original"].strip()
        for source, target in replacements.items():
            sql = sql.replace(source, target)
        if "from classified" in sql:
            sql = f"with classified as (\n{indent(prep, '    ')}\n)\n{sql}"
        if name == "classified":
            prep = sql
        step["sql"] = sql + ";"
        if step["test"]:
            if db.execute(sql).fetchall():
                raise ValueError(f"{name} returned failed checks")
            step["rows"] = 0
            continue
        expected = classified if name == "classified" else ref[name]
        order = oracle.ORDERS.get(name, "line_id")
        if db.execute(f"FROM ({sql}) ORDER BY {order}").fetchall() != expected:
            raise ValueError(f"{name} disagrees with the Python reference")
        step["rows"] = len(expected)
        if name in ref:
            fields = ", ".join(
                f"{col}::{oracle.TYPES[col]} AS {col}" for col in oracle.TABLES[name]
            )
            db.execute(
                f"CREATE TABLE {name} AS SELECT {fields} FROM ({sql}) ORDER BY {order}"
            )
            if db.execute(f"FROM {name} ORDER BY {order}").fetchall() != expected:
                raise ValueError(f"{name} changed during serialization")


def add_panel(db, panel, questions, inputs, checks):
    src = HERE / "data" / panel
    with (src / "period.csv").open() as f:
        [bounds] = list(csv.DictReader(f))
    first, last = (date.fromisoformat(bounds[key]) for key in ("first_day", "last_day"))
    db.execute(f'CREATE SCHEMA "{panel}"')
    db.execute("SET schema = ?", [panel])
    db.execute(
        "CREATE TABLE lines AS FROM read_parquet(?) ORDER BY line_id",
        [str(src / "lines.parquet")],
    )
    rows = db.execute("FROM lines ORDER BY line_id").fetchall()
    ref = oracle.expected(rows, first, last)
    clean = checks["steps"]["clean"]
    counts = {name: len(data) for name, data in ref.items()}
    if (
        len(rows) != inputs["rows"]
        or counts != inputs["tables"]
        or len({r[1] for r in rows}) != inputs["invoices"]
        or len({r[2] for r in rows}) != inputs["products"]
        or not checks["build"]["allPassed"]
        or oracle.fingerprints(ref) != clean["tables"]
    ):
        raise ValueError(f"{panel} failed the input or reference checks")
    template = examples_for(ref)
    compile_steps(db, template["steps"], rows, ref, first, last)
    answers = [db.execute(sql).fetchall() for sql in questions]
    if (
        answers != oracle.answers(ref)
        or list(map(len, answers)) != inputs["queries"]
        or list(map(oracle.row_hash, answers)) != clean["queries"]
    ):
        raise ValueError(f"{panel} failed the three frozen queries")
    for example in template["examples"]:
        for variant in [example] + ([example["try"]] if "try" in example else []):
            if not db.execute(variant["sql"]).fetchall():
                raise ValueError(f"{panel} returned no rows for {example['id']}")
    letter = panel[-1].upper()
    period = {
        "id": panel,
        "start": first.isoformat(),
        "end": last.isoformat(),
        "counts": {"lines": len(rows), **counts},
    }
    entry = {
        "id": "retail" if letter == "A" else "retail-" + panel,
        "title": f"Retail {letter} · Dec 1–9, 2011",
        "period": panel,
        "tables": TABLES,
        "source": f"Sample {letter} contains {len(rows):,} lines from {inputs['invoices']:,} whole invoices. Product and invoice IDs are aliases. The reference project puts {counts['ledger']:,} lines in the ledger and {counts['exceptions']:,} in exceptions.",
        "link": "../transfer/",
        "linkLabel": "Retail results",
        "examples": template["examples"],
        "pipeline": {
            "name": f"Reference dbt project · Sample {letter}",
            "default": "cashbook",
            "description": "The reference project reads invoice lines and the dates in period.csv. dbt includes the classification query in both the ledger and exceptions models. An independent Python calculation verifies every output row.",
            "steps": template["steps"],
        },
    }
    return period, entry


def build(destination):
    plan, questions, inputs, checks = read_inputs()
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise FileExistsError("Choose an empty directory for the DuckDB bundle")
    with TemporaryDirectory(dir=destination) as folder:
        file = Path(folder) / "pilot.duckdb"
        periods, catalog = [], []
        with duckdb.connect(
            str(file), config={"threads": 1, "default_block_size": 65536}
        ) as db:
            # FSST samples strings randomly when selecting a compression method.
            db.execute("SET disabled_compression_methods='fsst'")
            for panel in plan["panels"]["single"]:
                period, entry = add_panel(
                    db, panel, questions, inputs[panel], checks[panel]
                )
                periods.append(period)
                catalog.append(entry)
        source = {"file": file.name, "sha256": digest(file)}
        pilot = dict(
            **source,
            periods=periods,
            questions=questions,
            planSha256=PLAN,
            budgetSeconds=plan["budgetSeconds"],
        )
        for entry in catalog:
            entry.update(source)
        file.rename(destination / file.name)
        for name, data in [("catalog", catalog), ("pilot", pilot)]:
            (destination / f"{name}.json").write_text(
                json.dumps(data, ensure_ascii=False, indent=2) + "\n"
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
