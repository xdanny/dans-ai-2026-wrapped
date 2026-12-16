"""Run the nine independent examples used to review the proposed skill.

Use DuckDB 1.5.5 and fsspec 2026.7.0. The nine default cases run in memory.
Pass --dbt for two isolated builds with synthetic data on macOS. Neither
option uses the study inputs, executes recorded commands or runs a model.
"""

import argparse
import json
from collections import Counter

import duckdb
from fsspec.implementations.memory import MemoryFileSystem

CONFIG = {
    "threads": "1",
    "autoinstall_known_extensions": "false",
    "autoload_known_extensions": "false",
}
reviews = {}


def connection():
    return duckdb.connect(":memory:", config=CONFIG)


def record(key, verdict, recommendation, limit, **observed):
    assert key not in reviews
    reviews[key] = {
        "verdict": verdict,
        "recommendation": recommendation,
        "limit": limit,
        "observed": observed,
    }


def results(db):
    db.execute("CREATE TEMP TABLE trays AS SELECT 'N;3' AS shelf")
    batch = """-- shelf; current
        SELECT shelf FROM trays WHERE shelf = 'N;3';
        -- missing
        SELECT shelf AS unfilled FROM trays WHERE false;"""
    last = db.execute(batch).fetchall()
    all_results = []
    for stmt in db.extract_statements(batch):
        cursor = db.execute(stmt)
        all_results.append(([c[0] for c in cursor.description], cursor.fetchall()))
    assert last == [] and all_results == [(["shelf"], [("N;3",)]), (["unfilled"], [])]
    db.execute("CREATE TABLE shared(id INT)")
    with db.cursor() as fresh:
        visible = fresh.execute("""SELECT table_name FROM information_schema.tables
          WHERE table_name IN ('shared','trays')""").fetchall()
        assert visible == [("shared",)]
    record(
        "duckdb-results",
        "narrow",
        "For approved multi-query reads, preserve the session and fetch each result with its headers in order. Use DuckDB's parser if the client exposes only the last set. Retry only independent read-only probes.",
        "This Python client exposes only the last result of a batch. CLI flag support depends on the environment. A new session loses temporary state.",
        batch_rows=last,
        parser_results=all_results,
        same_database_new_session_visible=visible,
    )


def coverage(db):
    db.execute("""CREATE TEMP TABLE orders AS SELECT * FROM (VALUES
      (11, 'x', 2), (12, 'x', 5), (13, NULL, 7), (14, 'z', 8)) AS v(id, code, day_no)""")
    db.execute("""CREATE TEMP TABLE prices AS SELECT * FROM (VALUES
      ('x',1,4,10), ('x',3,6,11), ('x',5,9,12), (NULL,1,9,NULL)) AS v(code,lo,hi,amount)""")
    match = """o.code IS NOT DISTINCT FROM p.code AND o.day_no >= p.lo AND o.day_no < p.hi"""
    inner = db.execute(
        f"SELECT count(*) FROM orders o JOIN prices p ON {match}"
    ).fetchone()[0]
    detail = db.execute(f"""SELECT id,count(p.hit), count(p.code), count(p.amount)
       FROM orders o LEFT JOIN (SELECT *, 1 hit FROM prices) p ON {match}
       GROUP BY id ORDER BY id""").fetchall()
    assert inner == 4 and detail == [
        (11, 1, 1, 1),
        (12, 2, 2, 2),
        (13, 1, 0, 0),
        (14, 0, 0, 0),
    ]
    combined = db.execute("""WITH
        task AS (SELECT 1 AS id, 11 AS owner_id, 22 AS reviewer_id),
        roles AS (SELECT * FROM (VALUES (11),(22),(22)) AS v(role_id))
        SELECT count(o.role_id), count(r.role_id) FROM task t
        LEFT JOIN roles o ON o.role_id=t.owner_id
        LEFT JOIN roles r ON r.role_id=t.reviewer_id""").fetchone()
    separate = db.execute("""WITH
        task AS (SELECT 1 AS id, 11 AS owner_id, 22 AS reviewer_id),
        roles AS (SELECT * FROM (VALUES (11),(22),(22)) AS v(role_id))
        SELECT (SELECT count(*) FROM roles WHERE role_id=t.owner_id),
               (SELECT count(*) FROM roles WHERE role_id=t.reviewer_id)
        FROM task t""").fetchone()
    assert combined == (2, 2) and separate == (1, 2)
    record(
        "lookup-coverage",
        "keep",
        "For many-to-one joins, count matches per source row and role using the actual join predicate and a non-null hit marker. Investigate zero and multiple matches under the contract.",
        "Raw business keys may repeat across validity windows. A valid null-safe match can have no populated key or label. This fixture allows a null key.",
        input_rows=4,
        inner_rows=inner,
        id_hits_nonnull_keys_nonnull_prices=detail,
        combined_roles=combined,
        separate_roles=separate,
    )


def rejects(db):
    db.execute("""CREATE TEMP TABLE stock AS SELECT * FROM (VALUES
       (1,'?',false),(2,'-4',true),(3,NULL,false),(4,'1',false),(5,'-7',false))
       AS v(id, qty, recalled)""")
    try:
        db.execute("SELECT recalled, CAST(qty AS INTEGER)<0 FROM stock").fetchall()
    except duckdb.ConversionException:
        eager = "ConversionException"
    else:
        raise AssertionError("Expected an unsafe predicate on malformed input")
    first = "WHEN recalled THEN 'recall'"
    next_rule = "WHEN CAST(qty AS INTEGER)<0 THEN 'negative'"

    def classify(a, b):
        return db.execute(f"""SELECT id, CASE WHEN try_cast(qty AS INTEGER) IS NULL
          THEN 'invalid' {a} {b} ELSE 'ok' END FROM stock ORDER BY id""").fetchall()

    good, reversed_rules = classify(first, next_rule), classify(next_rule, first)
    assert good == [
        (1, "invalid"),
        (2, "recall"),
        (3, "invalid"),
        (4, "ok"),
        (5, "negative"),
    ]
    assert reversed_rules[1] == (2, "negative") and len(good) == len(reversed_rules)
    exchanged = [(2, "negative"), (5, "recall")] + [
        row for row in good if row[0] not in (2, 5)
    ]
    assert Counter(dict(good).values()) == Counter(dict(exchanged).values()) and dict(
        good
    ) != dict(exchanged)
    record(
        "reject-precedence",
        "narrow",
        "When one reason is required, test priority on overlapping failures and check the reason per source row. Define null handling and guard dependent predicates. Preserve input multiplicities across outputs.",
        "Evaluating every predicate unconditionally can fail before the validity guard. Correct counts and source coverage alone can hide a reason swap.",
        unguarded_flags=eager,
        guarded_rows=good,
        reversed_priority_row=reversed_rules[1],
        swapped_reason_totals_equal=True,
    )


def boundaries(db):
    rows = db.execute("""SELECT epoch(b-a),date_diff('minute',a,b), date_diff('week',a,b),
       (date_trunc('week',b)::DATE-date_trunc('week',a)::DATE)//7
       FROM (VALUES (TIMESTAMP '2026-03-01 12:04:00',TIMESTAMP '2026-03-01 12:04:02'),
                    (TIMESTAMP '2026-03-01 23:59:59',TIMESTAMP '2026-03-02 00:00:01')) v(a,b)
       ORDER BY a""").fetchall()
    assert rows == [(2, 0, 0, 0), (2, 1, 0, 1)]
    record(
        "time-boundaries",
        "conditional",
        "If timing affects eligibility or metrics, distinguish elapsed time, calendar boundaries and the specified function's semantics. Test an interval within a bucket and one crossing its edge in the requested clock.",
        "DuckDB date_diff('week') and counting Monday rollovers by week truncation disagree here. Do not prescribe truncation for all units.",
        seconds_minutes_duckdb_weeks_monday_rollovers=rows,
    )


def artifacts(db):
    # Synthetic dictionaries exercise the acceptance logic only. No dbt code or artifacts used.
    db.execute("CREATE SCHEMA live")
    db.execute("CREATE SCHEMA archive")
    db.execute("CREATE TABLE live.cards(id INTEGER)")
    db.execute("CREATE VIEW live.helper AS SELECT * FROM live.cards")
    db.execute("CREATE TABLE archive.cards(id INTEGER)")
    expected = {"model.store.card_model": "success", "test.store.card_key": "pass"}
    target = db.execute("SELECT current_database()").fetchone()[0]

    def accepts(run, actual, resolved_schema="live"):
        exists = db.execute(
            """SELECT count(*) FROM information_schema.tables
          WHERE table_catalog=? AND table_schema='live' AND table_name='cards'
            AND table_type='BASE TABLE'""",
            [target],
        ).fetchone()[0]
        return (
            run == "current"
            and resolved_schema == "live"
            and expected.items() <= actual.items()
            and exists == 1
        )

    statuses = {
        "alias_plus_helper": accepts(
            "current", {**expected, "model.store.helper": "success"}
        ),
        "stale_artifact": accepts("previous", expected),
        "substituted": accepts(
            "current", {"model.store.other": "success", "test.store.card_key": "pass"}
        ),
        "wrong_target_with_stale_table": accepts("current", expected, "scratch"),
        "skipped": accepts("current", {**expected, "test.store.card_key": "skipped"}),
    }
    db.execute("DROP TABLE live.cards")
    db.execute("CREATE VIEW live.cards AS SELECT * FROM archive.cards")
    statuses["view_and_wrong_schema_table"] = accepts("current", expected)
    assert [k for k, v in statuses.items() if v] == ["alias_plus_helper"]
    record(
        "dbt-coverage",
        "keep",
        "Check required selected node IDs and allowed statuses from this invocation. Separately verify contracted relations and kinds in the target catalog and schema, resolving aliases.",
        "Synthetic status fixtures plus a real DuckDB catalog. No dbt invocation. Extra resources are allowed here. A clean status list and a matching name elsewhere can both be misleading.",
        acceptance=statuses,
    )


def reconcile(db):
    events = [
        (1, "a", 4),
        (1, "b", 7),
        (1, "c", None),
        (1, "d", 3),
        (1, "d", -3),
        (2, "a", 10),
    ]
    db.execute("CREATE TABLE readings(revision INTEGER, meter VARCHAR, units INTEGER)")
    db.executemany("INSERT INTO readings VALUES (?,?,?)", events)
    db.execute("""CREATE TEMP TABLE stale_keys AS SELECT CASE meter WHEN 'a' THEN 'b'
      WHEN 'b' THEN 'a' ELSE meter END AS meter_key, sum(units)::BIGINT AS net
      FROM readings WHERE revision <= 1 GROUP BY meter""")
    db.execute("COPY stale_keys TO 'memory://meters.parquet' (FORMAT parquet)")
    built = dict(db.execute("SELECT * FROM stale_keys ORDER BY meter_key").fetchall())
    exported = dict(
        db.execute("SELECT * FROM read_parquet('memory://meters.parquet')").fetchall()
    )

    def expected_as_of(revision):
        totals = {}
        for rev, meter, units in events:
            if rev <= revision:
                if units is None:
                    totals.setdefault(meter, None)
                else:
                    totals[meter] = (totals.get(meter) or 0) + units
        return totals

    cutoff = expected_as_of(1)
    assert cutoff == {"a": 4, "b": 7, "c": None, "d": 0}
    assert built == exported and built != cutoff
    assert (
        sum(x or 0 for x in built.values())
        == sum(x or 0 for x in cutoff.values())
        == 11
    )
    # A complete second snapshot has 14, but the new batch alone has only 10.
    delta = db.execute(
        "SELECT sum(units) FROM readings WHERE revision = 2 AND meter = 'a'"
    ).fetchone()[0]
    assert delta == 10 and expected_as_of(2)["a"] == cutoff["a"] + delta == 14
    record(
        "source-reconciliation",
        "keep",
        "Check material outputs independently at the contracted grain against the same source snapshot or cutoff. Preserve nulls, multiplicity and precision. State any sampling limits.",
        "The live source changed after the cutoff. The export repeats a group swap while totals still agree. Checking only c and d would miss it.",
        expected_at_cutoff=cutoff,
        built_and_exported=built,
        delta_alone_a=delta,
        later_source_a=expected_as_of(2)["a"],
        total_both=11,
    )


def parquet(db, fs):
    ids = [2**53, 2**53 + 1, 2**53 + 1]
    db.execute("CREATE TEMP TABLE serials(serial HUGEINT)")
    db.executemany("INSERT INTO serials VALUES (?)", [(v,) for v in ids])

    def roundtrip(label, sql):
        path = f"memory://{label}.parquet"
        db.execute(f"COPY ({sql}) TO '{path}' (FORMAT parquet)")
        with connection() as fresh:
            fresh.register_filesystem(fs)
            cursor = fresh.execute(
                """SELECT serial FROM read_parquet(?,file_row_number=true)
              ORDER BY file_row_number""",
                [path],
            )
            return str(cursor.description[0][1]), [r[0] for r in cursor.fetchall()]

    raw_type, raw = roundtrip("native", "SELECT serial FROM serials ORDER BY serial")
    projection = "SELECT serial::DECIMAL(38,0) AS serial FROM serials"
    safe_type, safe = roundtrip("exact", projection + " ORDER BY serial")
    _, shuffled = roundtrip("reverse", projection + " ORDER BY serial DESC")
    _, swapped = roundtrip(
        "dup", "SELECT (18014398509481985-serial)::DECIMAL(38,0) AS serial FROM serials"
    )
    assert raw_type == "DOUBLE" and len(set(raw)) == 1
    assert safe_type == "DECIMAL(38,0)" and safe == ids
    assert Counter(safe) == Counter(shuffled) and safe != shuffled
    assert (
        set(safe) == set(swapped)
        and len(safe) == len(swapped)
        and Counter(safe) != Counter(swapped)
    )
    record(
        "export-assurance",
        "narrow",
        "Reopen required files and compare their inventory, schema and row multiplicities with the contracted export projection. Flag lossy conversions. Check order or bytes only if promised.",
        "DuckDB's native HUGEINT export merged distinct integers in DOUBLE. An explicitly permitted DECIMAL(38,0) worked over this bounded range. A contract requiring exact native types would fail.",
        native_type=raw_type,
        native_readback=[str(int(v)) for v in raw],
        permitted_type=safe_type,
        exact_readback=[str(v) for v in safe],
        reversed_same_bag=True,
        equal_length_same_set_but_wrong_multiplicities=True,
    )


def ranks(db):
    db.execute("""CREATE TEMP TABLE marks AS SELECT * FROM (VALUES
      ('A',8,2,true),('B',8,3,true),('C',8,1,true),('D',7,9,true),
      ('E',NULL,0,true),('F',10,10,false)) AS v(team,points,bonus,eligible)""")
    base = "FROM marks WHERE eligible AND points IS NOT NULL"
    head = db.execute(
        f"SELECT team,points {base} ORDER BY points DESC,bonus DESC LIMIT 2"
    ).fetchall()
    full = db.execute(f"""SELECT count(*) FILTER (WHERE points=(SELECT max(points) {base})),
      arg_max(team,bonus) {base}""").fetchone()
    assert head == [("B", 8), ("A", 8)] and full == (3, "D")
    # Prove the top-two decision against exhaustive small populations, including an empty field.
    from itertools import product

    count = 0
    for size in range(6):
        for scores in product(range(3), repeat=size):
            first_two = sorted(scores, reverse=True)[:2]
            unique = (
                len(first_two) == 1
                or len(first_two) == 2
                and first_two[0] != first_two[1]
            )
            assert unique == (bool(scores) and scores.count(max(scores)) == 1)
            count += 1
    record(
        "ranking-claims",
        "conditional",
        "For a uniqueness claim, inspect the top two eligible groups ordered by that metric before tie-breaks. Count all peers only to report the tie size. Verify any other claimed leader on its own metric.",
        "Two rows suffice only when each eligible group appears once and ordering, filters and null semantics match the claim. A supplied result meeting those conditions can suffice.",
        first_two=head,
        tied_leaders=full[0],
        bonus_leader=full[1],
        exhaustive_score_lists=count,
    )


def grain(db):
    db.execute("""CREATE TEMP TABLE totals AS SELECT skill,grouping(skill) AS is_total,sum(qty) AS n
      FROM (VALUES (NULL::VARCHAR,4),('MRI',5)) AS v(skill,qty) GROUP BY GROUPING SETS ((skill),())""")

    def duplicates(key):
        return db.execute(
            f"SELECT count(*) FROM (SELECT {key} FROM totals GROUP BY {key} HAVING count(*)>1)"
        ).fetchone()[0]

    before = [duplicates("skill"), duplicates("skill,is_total")]
    db.execute("INSERT INTO totals VALUES (NULL,0,8)")
    after = [duplicates("skill,is_total"), duplicates("skill,is_total,n")]
    assert before == [1, 0] and after == [1, 0]
    record(
        "aggregate-grain",
        "merge",
        "Extend the control's key test to each declared aggregate grain, including any subtotal discriminator. Test required fields for nulls separately. Exclude measures from the key.",
        "A genuine null dimension and the grand total share a displayed value. Grouping by the apparent dimension alone rejects valid output. This SQL check does not exercise dbt test code.",
        valid_duplicate_groups_by_skill=before[0],
        valid_duplicate_groups_by_declared_key=before[1],
        corrupt_duplicate_groups_by_declared_key=after[0],
        corrupt_duplicate_groups_including_measure=after[1],
    )


def alias_example():
    """Verify target and alias handling on two actual dbt builds, offline on macOS."""
    from pathlib import Path
    from tempfile import TemporaryDirectory

    from retail import grade

    with TemporaryDirectory() as tmp:

        def build(name):
            project = Path(tmp) / name / "project"
            models, tests = project / "models", project / "tests"
            models.mkdir(parents=True)
            tests.mkdir()
            (project / "dbt_project.yml").write_text(
                "name: meters\nversion: '1.0.0'\nprofile: meters\nconfig-version: 2\n"
            )
            (project / "profiles.yml").write_text(
                "meters:\n  target: dev\n  outputs:\n    dev:\n      type: duckdb\n"
                f"      path: {name}.duckdb\n      threads: 1\n"
            )
            (
                models / "daily.sql"
            ).write_text("""{{ config(materialized='table',alias='energy') }}
              select meter, day_no, sum(wh)::bigint as wh
              from (values (1,1,7), (1,1,3), (2,1,8), (2,2,2)) t(meter, day_no, wh)
              group by meter, day_no
            """)
            (tests / "grain.sql").write_text(
                "select meter, day_no from {{ ref('daily') }} group by meter, day_no having count(*) > 1"
            )
            (tests / "keys.sql").write_text(
                "select * from {{ ref('daily') }} where meter is null or day_no is null"
            )
            assert grade.run_build(project, project.parent / "dbt.log") == 0
            assert grade.dbt_results(project)["pass"]

            def read(file):
                return json.loads((project / "target" / file).read_bytes())

            return project, read("run_results.json"), read("manifest.json")

        project, live, manifest = build("serving")
        _, scratch, other = build("scratch")
        with duckdb.connect(
            str(project / "serving.duckdb"), read_only=True, config=CONFIG
        ) as db:
            assert db.execute(
                "select * from energy order by meter, day_no"
            ).fetchall() == [(1, 1, 10), (2, 1, 8), (2, 2, 2)]
            target = db.execute("""select table_catalog, table_schema, table_name
                from information_schema.tables where table_name='energy' and table_type='BASE TABLE'""").fetchone()
            assert target == ("serving", "main", "energy")

        def accepts(results, metadata):
            statuses = {r["unique_id"]: r["status"] for r in results["results"]}
            model = metadata["nodes"]["model.meters.daily"]
            return (
                metadata["metadata"]["invocation_id"]
                == results["metadata"]["invocation_id"]
                and statuses
                == {
                    "model.meters.daily": "success",
                    "test.meters.grain": "pass",
                    "test.meters.keys": "pass",
                }
                and (model["database"], model["schema"], model["alias"]) == target
            )

        assert accepts(live, manifest)
        assert not accepts(scratch, other) and not accepts(live, other)
        return {
            "builds": 2,
            "passed_tests_per_build": 2,
            "matched_alias": True,
            "rejected_other_target": True,
            "rejected_mixed_invocations": True,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dbt",
        action="store_true",
        help="Also build the aliased table and check mixed run records",
    )
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run without -O so checks execute")
    reviews.clear()
    with connection() as db:
        assert db.execute("SELECT current_setting('threads')").fetchone()[0] == 1
        fs = MemoryFileSystem()
        db.register_filesystem(fs)
        results(db)
        coverage(db)
        rejects(db)
        boundaries(db)
        artifacts(db)
        reconcile(db)
        parquet(db, fs)
        ranks(db)
        grain(db)
    assert len(reviews) == 9
    report = {"duckdb": duckdb.__version__, "examples": reviews}
    if args.dbt:
        report["dbt"] = alias_example()
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
