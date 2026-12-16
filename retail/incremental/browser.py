"""Build the worked June 2011 incremental DuckDB-WASM bundle from the reference dbt project."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

import duckdb

from pipeline.evidence import ensure_public
from retail import grade
from retail.incremental import grader, inputs, oracle

DATASET_ID = "deliveries"
PANEL = "2011-06-b"
DB_NAME = "deliveries.duckdb"
META_NAME = "dataset.json"
TABLES = ("cashbook", "ledger", "exceptions", "events", "deliveries")

MISSING_SALE_SQL = """\
SELECT r.step,
       r.units,
       s.unit_pence AS sale_pence,
       CASE
         WHEN r.voided THEN 'voided'
         WHEN l.event_id IS NOT NULL THEN 'ledger'
         ELSE x.reason
       END AS status,
       l.market,
       l.net_pence
FROM events r
LEFT JOIN events s
  ON s.step_no = r.step_no
 AND s.event_id = r.sale_id
 AND NOT s.voided
LEFT JOIN exceptions x
  ON x.step_no = r.step_no AND x.event_id = r.event_id
LEFT JOIN ledger l
  ON l.step_no = r.step_no AND l.event_id = r.event_id
WHERE r.event_id = 102287931
ORDER BY r.step_no;"""

RESTORED_SALE_SQL = MISSING_SALE_SQL.replace("102287931", "102289631")


def _repeat_check_sql() -> str:
    blocks = []
    for index, table in enumerate(("events", "ledger", "exceptions", "cashbook")):
        head = f"'{table}' AS table_name" if index == 0 else f"'{table}'"
        r1 = " AS first_rows" if index == 0 else ""
        r2 = " AS second_rows" if index == 0 else ""
        o1 = " AS first_only" if index == 0 else ""
        o2 = " AS second_only" if index == 0 else ""
        blocks.append(
            f"SELECT {head},\n"
            f"  (SELECT count(*) FROM {table}, pair WHERE step = first_step){r1},\n"
            f"  (SELECT count(*) FROM {table}, pair WHERE step = second_step){r2},\n"
            f"  (SELECT count(*) FROM (\n"
            f"    SELECT t.* EXCLUDE (step_no, step)\n"
            f"    FROM {table} t, pair WHERE t.step = first_step\n"
            f"    EXCEPT ALL\n"
            f"    SELECT t.* EXCLUDE (step_no, step)\n"
            f"    FROM {table} t, pair WHERE t.step = second_step\n"
            f"  )){o1},\n"
            f"  (SELECT count(*) FROM (\n"
            f"    SELECT t.* EXCLUDE (step_no, step)\n"
            f"    FROM {table} t, pair WHERE t.step = second_step\n"
            f"    EXCEPT ALL\n"
            f"    SELECT t.* EXCLUDE (step_no, step)\n"
            f"    FROM {table} t, pair WHERE t.step = first_step\n"
            f"  )){o2}"
        )
    return (
        "WITH pair AS (\n"
        "  SELECT 'update' AS first_step, 'repeat' AS second_step\n"
        ")\n" + "\nUNION ALL\n".join(blocks) + ";"
    )


REPEAT_UPDATE_SQL = _repeat_check_sql()

BALANCE_RECONCILE_SQL = """\
WITH scope AS (
  SELECT 'initial' AS before_step, 'correction' AS after_step,
         'UK' AS market, DATE '2011-06-30' AS cutoff_day
), delta AS (
  SELECT coalesce(n.event_id, o.event_id) AS event_id,
         coalesce(n.net_pence, 0) - coalesce(o.net_pence, 0) AS diff_pence
  FROM (
    SELECT l.* FROM ledger l, scope s
    WHERE l.step = s.before_step
      AND l.market = s.market AND l.booked_on <= s.cutoff_day
  ) o
  FULL JOIN (
    SELECT l.* FROM ledger l, scope s
    WHERE l.step = s.after_step
      AND l.market = s.market AND l.booked_on <= s.cutoff_day
  ) n USING (event_id)
  WHERE coalesce(n.net_pence, 0) <> coalesce(o.net_pence, 0)
), causes AS (
  SELECT CASE
           WHEN e0.event_id IS NULL THEN 'new_arrival'
           WHEN e1.voided THEN 'voided_event'
           WHEN e1.version_no > e0.version_no THEN 'version_update'
           ELSE 'linked_refund'
         END AS change_kind,
         1 AS section,
         count(*) AS events,
         sum(d.diff_pence)::BIGINT AS delta_pence
  FROM delta d
  CROSS JOIN scope s
  LEFT JOIN events e0
    ON e0.step = s.before_step AND e0.event_id = d.event_id
  LEFT JOIN events e1
    ON e1.step = s.after_step AND e1.event_id = d.event_id
  GROUP BY change_kind
), book AS (
  SELECT (a.balance_pence - b.balance_pence)::BIGINT AS delta_pence
  FROM scope s
  JOIN cashbook b
    ON b.step = s.before_step
   AND b.market = s.market AND b.booked_on = s.cutoff_day
  JOIN cashbook a
    ON a.step = s.after_step
   AND a.market = s.market AND a.booked_on = s.cutoff_day
)
SELECT change_kind, events, delta_pence
FROM (
  SELECT change_kind, section, events, delta_pence FROM causes
  UNION ALL
  SELECT 'cashbook_delta', 2, NULL, delta_pence FROM book
  UNION ALL
  SELECT 'balance_gap', 3, NULL,
         ((SELECT coalesce(sum(delta_pence), 0) FROM causes) - delta_pence)::BIGINT
  FROM book
)
ORDER BY section, change_kind;"""

EXAMPLES = [
    {
        "id": "refund",
        "name": "Refund history",
        "question": "Refund for a voided and restored sale",
        "sql": RESTORED_SALE_SQL,
        "note": (
            "The update voided sale 228963. Its £6.30 refund moved from the ledger "
            "to exceptions with the reason missing_sale. When a later correction "
            "restored the sale, the refund returned to the ledger once."
        ),
        "try": {
            "label": "Trace a refund that arrived before its sale",
            "sql": MISSING_SALE_SQL,
            "note": "The first file contained refund 102287931. Sale 228793 arrived in the update. The ledger then included one refund for six units at £1.45 each.",
        },
    },
    {
        "id": "repeat-update",
        "name": "Repeated update",
        "question": "Rows that changed when dbt repeated the update",
        "sql": REPEAT_UPDATE_SQL,
        "note": (
            "The second and third builds used the same 9,120 rows. EXCEPT ALL checks "
            "for differences in both directions, including duplicate rows. "
            "Change 'repeat' to 'correction' in the second line to see which tables changed."
        ),
    },
    {
        "id": "balance-reconcile",
        "name": "Market balance changes",
        "question": "Changes to the UK closing balance",
        "sql": BALANCE_RECONCILE_SQL,
        "note": (
            "The June 30 closing balance rose from £184,030.31 to £200,289.10. "
            "The ledger changes add up to the £16,258.79 difference, leaving a balance_gap of zero. "
            "Change 'UK' to 'Overseas' to check the other market."
        ),
    },
]


def _replay_reference_steps(sandbox_root: Path) -> tuple[dict, Path]:
    stats = inputs.attest(PANEL)
    batches, first, last = inputs.read(PANEL)
    if (str(first), str(last)) != ("2011-06-16", "2011-06-30"):
        raise ValueError(f"Unexpected reporting period for {PANEL}: {first}..{last}")
    refs = [
        oracle.expected(batches[: index + 1], first, last)
        for index in range(len(inputs.STEPS))
    ]

    work = sandbox_root / "workspace"
    logs = sandbox_root / "logs"
    snapshots = sandbox_root / "snapshots"
    logs.mkdir()
    snapshots.mkdir()
    shutil.copytree(
        inputs.HERE / "solution",
        work,
        symlinks=True,
        ignore=shutil.ignore_patterns(
            *grade.SKIP, "*.duckdb", "*.duckdb.wal", "*.log", "*.parquet"
        ),
    )
    if grader.has_links(sandbox_root):
        raise ValueError("Refusing symlink inside reference workspace")

    recorded = {}
    for index, (step, ref) in enumerate(zip(inputs.STEPS, refs, strict=True)):
        if (sandbox_root / "tmp").is_dir():
            shutil.rmtree(sandbox_root / "tmp")
        if index:
            shutil.rmtree(work / "input")
            (work / "target/run_results.json").unlink(missing_ok=True)
        hashes = grader.install_input(PANEL, index, work)
        code = grade.run_build(work, logs / f"{step}.log")
        if code != 0:
            raise RuntimeError(
                f"Reference dbt build failed on step {step} (exit {code})"
            )
        if grader.has_links(sandbox_root) or not grade.verify_files(
            work / "input", hashes
        ):
            raise ValueError(f"Inputs changed during sandboxed build on step {step}")
        tests = grade.dbt_results(work)
        if not tests["pass"]:
            raise ValueError(f"Reference dbt tests failed on step {step}: {tests}")
        audit = grader.database(work / "serving.duckdb", ref)
        if not audit["pass"]:
            raise ValueError(
                f"Reference database differed from Python oracle on {step}: {audit}"
            )
        recorded[step] = audit

        with duckdb.connect(str(work / "serving.duckdb"), read_only=True) as serving:
            for name, expected_rows in ref.items():
                order = oracle.ORDERS[name]
                actual_rows = serving.execute(
                    f"SELECT * FROM main.{name} ORDER BY {order}"
                ).fetchall()
                if actual_rows != expected_rows:
                    raise ValueError(
                        f"Step {step} table {name} differed from Python oracle"
                    )
                serving.execute(
                    f"COPY (SELECT * FROM main.{name} ORDER BY {order}) TO ? (FORMAT PARQUET)",
                    [str(snapshots / f"{step}_{name}.parquet")],
                )

    if recorded["update"] != recorded["repeat"]:
        raise ValueError("Repeated update altered the reference database state")
    return stats, snapshots


def _verify_bundle(db: duckdb.DuckDBPyConnection, stats: dict) -> None:
    batches, first, last = inputs.read(PANEL)
    refs = [
        oracle.expected(batches[: index + 1], first, last)
        for index in range(len(inputs.STEPS))
    ]

    for index, (step, ref, batch) in enumerate(
        zip(inputs.STEPS, refs, batches, strict=True), 1
    ):
        delivered = db.execute(
            f"SELECT {', '.join(oracle.TABLES['events'])} FROM deliveries WHERE step_no = ? AND step = ?",
            [index, step],
        ).fetchall()
        if sorted(delivered) != sorted(batch):
            raise ValueError(f"Packaged deliveries rows mismatch on step {step}")
        for name, expected_rows in ref.items():
            cols = ", ".join(oracle.TABLES[name])
            order = oracle.ORDERS[name]
            actual = db.execute(
                f"SELECT {cols} FROM {name} WHERE step_no = ? AND step = ? ORDER BY {order}",
                [index, step],
            ).fetchall()
            if actual != expected_rows:
                raise ValueError(f"Packaged {name} rows mismatch on step {step}")

    expected_counts = {
        name: sum(stats["steps"][step]["tables"][name] for step in inputs.STEPS)
        for name in oracle.TABLES
    }
    expected_counts["deliveries"] = sum(
        stats["steps"][step]["delivered"] for step in inputs.STEPS
    )
    for name in TABLES:
        (count,) = db.execute(f"SELECT count(*) FROM {name}").fetchone()
        if count != expected_counts[name]:
            raise ValueError(f"Unexpected total row count for {name}: {count}")

    restored_rows = db.execute(RESTORED_SALE_SQL).fetchall()
    if restored_rows != [
        ("initial", 3, 210, "ledger", "UK", -630),
        ("update", 3, None, "missing_sale", None, None),
        ("repeat", 3, None, "missing_sale", None, None),
        ("correction", 3, 210, "ledger", "UK", -630),
    ]:
        raise ValueError(f"Unexpected restored-sale trace rows: {restored_rows}")

    missing_rows = db.execute(MISSING_SALE_SQL).fetchall()
    if missing_rows != [
        ("initial", 6, None, "missing_sale", None, None),
        ("update", 6, 145, "ledger", "UK", -870),
        ("repeat", 6, 145, "ledger", "UK", -870),
        ("correction", 6, 145, "ledger", "UK", -870),
    ]:
        raise ValueError(f"Unexpected missing-sale trace rows: {missing_rows}")

    repeat_rows = db.execute(REPEAT_UPDATE_SQL).fetchall()
    if repeat_rows != [
        ("events", 25393, 25393, 0, 0),
        ("ledger", 19047, 19047, 0, 0),
        ("exceptions", 3390, 3390, 0, 0),
        ("cashbook", 30, 30, 0, 0),
    ]:
        raise ValueError(f"Unexpected repeat-update verification rows: {repeat_rows}")

    reconcile_rows = db.execute(BALANCE_RECONCILE_SQL).fetchall()
    if reconcile_rows != [
        ("linked_refund", 1658, -537848),
        ("new_arrival", 3668, 2095204),
        ("version_update", 1309, -1507422),
        ("voided_event", 2382, 1575945),
        ("cashbook_delta", None, 1625879),
        ("balance_gap", None, 0),
    ]:
        raise ValueError(
            f"Unexpected market balance reconciliation rows: {reconcile_rows}"
        )


def build(destination: Path) -> dict:
    destination = destination.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise FileExistsError("Choose an empty directory for the SQL bundle")

    with tempfile.TemporaryDirectory(prefix="delivery-browser-") as sandbox_tmp:
        stats, snapshots = _replay_reference_steps(Path(sandbox_tmp).resolve())
        with tempfile.TemporaryDirectory(dir=destination) as stage_tmp:
            stage = Path(stage_tmp)
            db_file = stage / DB_NAME
            # Match retail/runtime/browser_sql.py: default backwards-compatible
            # on-disk format for DuckDB-WASM 1.4.3, 64 KiB blocks, and FSST
            # disabled so string compression stays deterministic across builds.
            with duckdb.connect(
                str(db_file), config={"threads": 1, "default_block_size": 65536}
            ) as db:
                db.execute("SET disabled_compression_methods='fsst'")
                for name in ("cashbook", "ledger", "exceptions", "events"):
                    order = oracle.ORDERS[name]
                    selects = [
                        f"SELECT {idx}::INTEGER AS step_no, {step!r}::VARCHAR AS step, * "
                        f"FROM read_parquet({str(snapshots / f'{step}_{name}.parquet')!r})"
                        for idx, step in enumerate(inputs.STEPS, 1)
                    ]
                    db.execute(
                        f"CREATE TABLE {name} AS "
                        + " UNION ALL ".join(selects)
                        + f" ORDER BY step_no, {order}"
                    )

                event_cols = ", ".join(oracle.TABLES["events"])
                delivery_selects = [
                    f"SELECT {idx}::INTEGER AS step_no, {step!r}::VARCHAR AS step, {event_cols} "
                    f"FROM read_parquet({str(inputs.DATA / PANEL / filename)!r})"
                    for idx, (step, filename) in enumerate(
                        zip(inputs.STEPS, inputs.FILES, strict=True), 1
                    )
                ]
                db.execute(
                    "CREATE TABLE deliveries AS "
                    + " UNION ALL ".join(delivery_selects)
                    + " ORDER BY ALL"
                )
                _verify_bundle(db, stats)

            sha256 = hashlib.sha256(db_file.read_bytes()).hexdigest()
            dataset = {
                "id": DATASET_ID,
                "title": "Incremental reference · Jun 16–30, 2011",
                "source": (
                    f"The reference dbt project used {stats['sourceSales']:,} UCI Online Retail sale lines "
                    "from June 16–30, 2011. I simulated refunds, voids, corrections and delivery order. "
                    "An independent Python calculation checked the tables after each build."
                ),
                "link": "../transfer/#deliveries",
                "linkLabel": "Incremental delivery task",
                "file": DB_NAME,
                "sha256": sha256,
                "tables": list(TABLES),
                "examples": EXAMPLES,
            }
            text = (
                json.dumps(dataset, indent=2, ensure_ascii=False, allow_nan=False)
                + "\n"
            )
            ensure_public(text, META_NAME)
            db_file.rename(destination / DB_NAME)
            (destination / META_NAME).write_text(text, encoding="utf-8")
    print(
        f"{DB_NAME} {dataset['sha256']} ({(destination / DB_NAME).stat().st_size:,} bytes)"
    )
    return dataset


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
