"""Build the December 1–9, 2011 incremental DuckDB-WASM bundles from the reference dbt project."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path

import duckdb

from pipeline.evidence import ensure_public
from retail import grade
from retail.incremental import grader, oracle
from retail.restart import grading, inputs, preflight

PLAN_SHA256 = "fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a"
CATALOG_NAME = "catalog.json"
TABLES = ("cashbook", "ledger", "exceptions", "events", "deliveries")
SOLUTION = inputs.HERE.parent / "incremental" / "solution"


def _refund_trace_sql(event_id: int) -> str:
    return (
        "SELECT r.step,\n"
        "       r.units,\n"
        "       s.unit_pence AS sale_pence,\n"
        "       CASE\n"
        "         WHEN r.voided THEN 'voided'\n"
        "         WHEN l.event_id IS NOT NULL THEN 'ledger'\n"
        "         ELSE x.reason\n"
        "       END AS status,\n"
        "       l.market,\n"
        "       l.net_pence\n"
        "FROM events r\n"
        "LEFT JOIN events s\n"
        "  ON s.step_no = r.step_no\n"
        " AND s.event_id = r.sale_id\n"
        " AND NOT s.voided\n"
        "LEFT JOIN exceptions x\n"
        "  ON x.step_no = r.step_no AND x.event_id = r.event_id\n"
        "LEFT JOIN ledger l\n"
        "  ON l.step_no = r.step_no AND l.event_id = r.event_id\n"
        f"WHERE r.event_id = {event_id}\n"
        "ORDER BY r.step_no;"
    )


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
         'UK' AS market, DATE '2011-12-09' AS cutoff_day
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


@dataclass(frozen=True)
class DatasetSpec:
    dataset_id: str
    sample: str
    panel: str
    db_name: str
    restored_refund_id: int
    restored_note: str
    expected_restored: list[tuple]
    missing_refund_id: int
    missing_note: str
    expected_missing: list[tuple]
    repeat_note: str
    expected_repeat: list[tuple]
    reconcile_note: str
    expected_reconcile: list[tuple]


SPECS = (
    DatasetSpec(
        dataset_id="deliveries",
        sample="C",
        panel="2011-12-c",
        db_name="deliveries.duckdb",
        restored_refund_id=105180701,
        restored_note=(
            "The update voided sale 518070. Its £11.25 refund moved from the ledger "
            "to exceptions with the reason missing_sale. When the correction "
            "restored the sale, the refund returned to the ledger once."
        ),
        expected_restored=[
            ("initial", 3, 375, "ledger", "UK", -1125),
            ("update", 3, None, "missing_sale", None, None),
            ("repeat", 3, None, "missing_sale", None, None),
            ("correction", 3, 375, "ledger", "UK", -1125),
        ],
        missing_refund_id=105213571,
        missing_note=(
            "The first file contained refund 105213571. Sale 521357 arrived in the "
            "update. The ledger then booked one refund for five units at £1.95 each."
        ),
        expected_missing=[
            ("initial", 5, None, "missing_sale", None, None),
            ("update", 5, 195, "ledger", "UK", -975),
            ("repeat", 5, 195, "ledger", "UK", -975),
            ("correction", 5, 195, "ledger", "UK", -975),
        ],
        repeat_note=(
            "The second and third builds read the same 3,950 delivery rows. "
            "EXCEPT ALL checks both directions, including duplicates. "
            "Change 'repeat' to 'correction' on line 2 to see which tables changed."
        ),
        expected_repeat=[
            ("events", 10983, 10983, 0, 0),
            ("ledger", 8241, 8241, 0, 0),
            ("exceptions", 1461, 1461, 0, 0),
            ("cashbook", 18, 18, 0, 0),
        ],
        reconcile_note=(
            "The Dec 9 UK closing balance rose from £89,393.55 to £92,493.20. "
            "The ledger changes add up to £3,099.65, leaving a balance_gap of zero. "
            "Change 'UK' to 'Overseas' on line 3 to check the other market."
        ),
        expected_reconcile=[
            ("linked_refund", 717, -192635),
            ("new_arrival", 1670, 669071),
            ("version_update", 566, -697407),
            ("voided_event", 1101, 530936),
            ("cashbook_delta", None, 309965),
            ("balance_gap", None, 0),
        ],
    ),
    DatasetSpec(
        dataset_id="deliveries-d",
        sample="D",
        panel="2011-12-d",
        db_name="deliveries-d.duckdb",
        restored_refund_id=105188611,
        restored_note=(
            "The update voided sale 518861. Its £8.25 refund moved from the ledger "
            "to exceptions with the reason missing_sale. When the correction "
            "restored the sale, the refund returned to the ledger once."
        ),
        expected_restored=[
            ("initial", 5, 165, "ledger", "UK", -825),
            ("update", 5, None, "missing_sale", None, None),
            ("repeat", 5, None, "missing_sale", None, None),
            ("correction", 5, 165, "ledger", "UK", -825),
        ],
        missing_refund_id=105197881,
        missing_note=(
            "The first file contained refund 105197881. Sale 519788 arrived in the "
            "update. The ledger then booked one refund for six units at £2.10 each."
        ),
        expected_missing=[
            ("initial", 6, None, "missing_sale", None, None),
            ("update", 6, 210, "ledger", "UK", -1260),
            ("repeat", 6, 210, "ledger", "UK", -1260),
            ("correction", 6, 210, "ledger", "UK", -1260),
        ],
        repeat_note=(
            "The second and third builds read the same 3,207 delivery rows. "
            "EXCEPT ALL checks both directions, including duplicates. "
            "Change 'repeat' to 'correction' on line 2 to see which tables changed."
        ),
        expected_repeat=[
            ("events", 8922, 8922, 0, 0),
            ("ledger", 6696, 6696, 0, 0),
            ("exceptions", 1186, 1186, 0, 0),
            ("cashbook", 18, 18, 0, 0),
        ],
        reconcile_note=(
            "The Dec 9 UK closing balance fell from £237,062.44 to £73,127.31 "
            "after version updates moved sales to Overseas. The ledger changes "
            "add up to -£163,935.13, leaving a balance_gap of zero. "
            "Change 'UK' to 'Overseas' on line 3 to check the other market."
        ),
        expected_reconcile=[
            ("linked_refund", 581, -141695),
            ("new_arrival", 1273, 666206),
            ("version_update", 460, -17580570),
            ("voided_event", 849, 662546),
            ("cashbook_delta", None, -16393513),
            ("balance_gap", None, 0),
        ],
    ),
)


def _examples(spec: DatasetSpec) -> list[dict]:
    return [
        {
            "id": "refund",
            "name": "Refund history",
            "question": "Refund for a voided and restored sale",
            "sql": _refund_trace_sql(spec.restored_refund_id),
            "note": spec.restored_note,
            "try": {
                "label": "Trace a refund that arrived before its sale",
                "sql": _refund_trace_sql(spec.missing_refund_id),
                "note": spec.missing_note,
            },
        },
        {
            "id": "repeat-update",
            "name": "Repeated update",
            "question": "Rows that changed when dbt repeated the update",
            "sql": REPEAT_UPDATE_SQL,
            "note": spec.repeat_note,
        },
        {
            "id": "balance-reconcile",
            "name": "Market balance changes",
            "question": "Changes to the UK closing balance",
            "sql": BALANCE_RECONCILE_SQL,
            "note": spec.reconcile_note,
        },
    ]


def _replay_reference_steps(panel: str, sandbox_root: Path) -> tuple[dict, Path]:
    stats = inputs.attest(panel)
    batches, first, last = inputs.read(panel)
    if (str(first), str(last)) != ("2011-12-01", "2011-12-09"):
        raise ValueError(f"Unexpected reporting period for {panel}: {first}..{last}")
    refs = grading.expected(panel)
    direct = [
        oracle.expected(batches[: index + 1], first, last)
        for index in range(len(inputs.STEPS))
    ]
    if refs != direct:
        raise ValueError(f"Grader and Python oracle differed on {panel}")

    work = sandbox_root / "workspace"
    logs = sandbox_root / "logs"
    snapshots = sandbox_root / "snapshots"
    logs.mkdir()
    snapshots.mkdir()
    shutil.copytree(
        SOLUTION,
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
        hashes = grading.install_input(panel, index, work)
        code = grade.run_build(work, logs / f"{step}.log")
        if code != 0:
            raise RuntimeError(
                f"Reference dbt build failed on {panel} step {step} (exit {code})"
            )
        if grader.has_links(sandbox_root) or not grade.verify_files(
            work / "input", hashes
        ):
            raise ValueError(
                f"Inputs changed during sandboxed build on {panel} step {step}"
            )
        tests = grade.dbt_results(work)
        if tests != {"pass": True, "models": 4, "tests": 4, "allPassed": True}:
            raise ValueError(
                f"Reference dbt tests failed on {panel} step {step}: {tests}"
            )
        audit = grader.database(work / "serving.duckdb", ref)
        if not audit["pass"]:
            raise ValueError(
                f"Reference database differed from Python oracle on {panel} {step}: {audit}"
            )
        recorded[step] = audit

        with duckdb.connect(
            str(work / "serving.duckdb"), read_only=True, config={"threads": 1}
        ) as serving:
            for name, expected_rows in ref.items():
                order = oracle.ORDERS[name]
                actual_rows = serving.execute(
                    f"SELECT * FROM main.{name} ORDER BY {order}"
                ).fetchall()
                if actual_rows != expected_rows:
                    raise ValueError(
                        f"Panel {panel} step {step} table {name} differed from Python oracle"
                    )
                serving.execute(
                    f"COPY (SELECT * FROM main.{name} ORDER BY {order}) TO ? (FORMAT PARQUET)",
                    [str(snapshots / f"{step}_{name}.parquet")],
                )

    if recorded["update"] != recorded["repeat"]:
        raise ValueError(
            f"Repeated update altered the reference database state on {panel}"
        )
    return stats, snapshots


def _verify_bundle(
    db: duckdb.DuckDBPyConnection, spec: DatasetSpec, stats: dict
) -> None:
    batches, first, last = inputs.read(spec.panel)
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
            raise ValueError(
                f"Packaged deliveries rows mismatch on {spec.panel} step {step}"
            )
        for name, expected_rows in ref.items():
            cols = ", ".join(oracle.TABLES[name])
            order = oracle.ORDERS[name]
            actual = db.execute(
                f"SELECT {cols} FROM {name} WHERE step_no = ? AND step = ? ORDER BY {order}",
                [index, step],
            ).fetchall()
            if actual != expected_rows:
                raise ValueError(
                    f"Packaged {name} rows mismatch on {spec.panel} step {step}"
                )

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
            raise ValueError(
                f"Unexpected total row count for {spec.panel} {name}: {count}"
            )

    restored_rows = db.execute(_refund_trace_sql(spec.restored_refund_id)).fetchall()
    if restored_rows != spec.expected_restored:
        raise ValueError(
            f"Unexpected restored-sale trace rows on {spec.panel}: {restored_rows}"
        )

    missing_rows = db.execute(_refund_trace_sql(spec.missing_refund_id)).fetchall()
    if missing_rows != spec.expected_missing:
        raise ValueError(
            f"Unexpected missing-sale trace rows on {spec.panel}: {missing_rows}"
        )

    repeat_rows = db.execute(REPEAT_UPDATE_SQL).fetchall()
    if repeat_rows != spec.expected_repeat:
        raise ValueError(
            f"Unexpected repeat-update verification rows on {spec.panel}: {repeat_rows}"
        )

    reconcile_rows = db.execute(BALANCE_RECONCILE_SQL).fetchall()
    if reconcile_rows != spec.expected_reconcile:
        raise ValueError(
            f"Unexpected market balance reconciliation rows on {spec.panel}: {reconcile_rows}"
        )


def _package_dataset(spec: DatasetSpec, stage: Path) -> dict:
    with tempfile.TemporaryDirectory(prefix=f"delivery-browser-{spec.sample.lower()}-") as tmp:
        stats, snapshots = _replay_reference_steps(spec.panel, Path(tmp).resolve())
        db_file = stage / spec.db_name
        # Keep the backwards-compatible DuckDB-WASM block format (64 KiB blocks
        # and FSST disabled) so packaged binaries stay deterministic across builds.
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
                f"FROM read_parquet({str(inputs.DATA / spec.panel / filename)!r})"
                for idx, (step, filename) in enumerate(
                    zip(inputs.STEPS, inputs.FILES, strict=True), 1
                )
            ]
            db.execute(
                "CREATE TABLE deliveries AS "
                + " UNION ALL ".join(delivery_selects)
                + " ORDER BY ALL"
            )
            _verify_bundle(db, spec, stats)

        sha256 = hashlib.sha256(db_file.read_bytes()).hexdigest()
        return {
            "id": spec.dataset_id,
            "title": f"Incremental reference · Sample {spec.sample} · Dec 1–9, 2011",
            "source": (
                f"Sample {spec.sample} ({spec.panel}) uses {stats['sourceSales']:,} "
                f"positive sale lines from actual Dec 1–9, 2011 UCI Online Retail "
                f"receipts (plan {PLAN_SHA256[:8]}). Refunds, version changes, voids, "
                "duplicates and delivery order are synthetic updates. This file "
                "includes only raw deliveries and reference dbt tables, with aliased "
                "IDs and no customer fields or model submissions. An independent "
                "Python calculation checked every table after each build."
            ),
            "link": "../transfer/#deliveries",
            "linkLabel": "Incremental delivery task",
            "file": spec.db_name,
            "sha256": sha256,
            "tables": list(TABLES),
            "examples": _examples(spec),
        }


def build(destination: Path) -> list[dict]:
    destination = destination.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise FileExistsError("Choose an empty directory for the SQL bundle")

    preflight.verify()
    inputs.check()

    with tempfile.TemporaryDirectory(dir=destination) as stage_tmp:
        stage = Path(stage_tmp)
        catalog = [_package_dataset(spec, stage) for spec in SPECS]
        text = (
            json.dumps(catalog, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
        )
        ensure_public(text, CATALOG_NAME)
        for spec in SPECS:
            (stage / spec.db_name).rename(destination / spec.db_name)
        (destination / CATALOG_NAME).write_text(text, encoding="utf-8")

    for entry in catalog:
        db_path = destination / entry["file"]
        print(f"{entry['file']} {entry['sha256']} ({db_path.stat().st_size:,} bytes)")
    return catalog


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
