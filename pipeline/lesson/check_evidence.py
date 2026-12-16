"""Verify every row and aggregate fact shown in pipeline/lesson/index.html against DuckDB."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import duckdb

LESSON_DIR = Path(__file__).resolve().parent
PIPELINE_DIR = LESSON_DIR.parent
HELDOUT_DIR = PIPELINE_DIR / "study" / "heldout"
INPUT_CHECK_PATH = PIPELINE_DIR / "study" / "input-check.json"
TERRA_DIR = PIPELINE_DIR / "examples" / "terra"
SKILL_VAL_PATH = PIPELINE_DIR / "study" / "teaching" / "skill-validation.json"
INDEX_HTML_PATH = LESSON_DIR / "index.html"

FEATURED_TRIP_IDS = (101000037039, 101000027559, 101000020263, 101000013294)


def query_dataset_summary(con: duckdb.DuckDBPyConnection, folder: Path) -> dict:
    trips = str(folder / "taxi_trips.parquet")
    zones = str(folder / "taxi_zones.csv")
    row = con.execute(
        f"""
        WITH zones AS (SELECT location_id, zone FROM read_csv_auto(?)),
        classified AS (
            SELECT
                t.*,
                pz.zone AS pickup_zone,
                dz.zone AS dropoff_zone,
                CAST(t.pickup_at AS DATE) AS service_date,
                date_diff('second', t.pickup_at, t.dropoff_at) AS trip_seconds,
                date_diff('minute', t.pickup_at, t.dropoff_at) AS trip_minutes,
                CASE
                    WHEN t.dropoff_at <= t.pickup_at THEN 'invalid_duration'
                    WHEN pz.location_id IS NULL THEN 'unknown_pickup_zone'
                    WHEN dz.location_id IS NULL THEN 'unknown_dropoff_zone'
                    WHEN t.trip_distance < 0 THEN 'negative_distance'
                    WHEN t.fare_amount < 0 THEN 'negative_fare'
                END AS reason
            FROM read_parquet(?) AS t
            LEFT JOIN zones AS pz ON t.pickup_location_id = pz.location_id
            LEFT JOIN zones AS dz ON t.dropoff_location_id = dz.location_id
        ),
        routes AS (
            SELECT
                service_date,
                pickup_zone,
                dropoff_zone,
                COUNT(*) AS trip_count,
                AVG(trip_minutes) AS avg_trip_minutes
            FROM classified
            WHERE reason IS NULL
            GROUP BY 1, 2, 3
        )
        SELECT
            COUNT(*) AS raw_rows,
            COUNT(*) FILTER (WHERE reason IS NULL) AS accepted,
            COUNT(*) FILTER (WHERE reason IS NOT NULL) AS quarantined,
            COUNT(*) FILTER (WHERE reason IS NULL AND trip_minutes = 0) AS zero_min_accepted,
            COUNT(*) FILTER (WHERE reason IS NULL AND trip_seconds < 60 AND trip_minutes = 1) AS under_60s_cross_min,
            COUNT(*) FILTER (WHERE reason = 'invalid_duration') AS invalid_duration,
            COUNT(*) FILTER (WHERE reason = 'negative_fare') AS negative_fare,
            COUNT(*) FILTER (WHERE reason = 'negative_fare' AND trip_minutes = 0) AS negative_fare_zero_min,
            COUNT(*) FILTER (WHERE reason = 'negative_distance') AS negative_distance,
            COUNT(*) FILTER (WHERE reason = 'unknown_pickup_zone') AS unknown_pickup_zone,
            COUNT(*) FILTER (WHERE reason = 'unknown_dropoff_zone') AS unknown_dropoff_zone,
            (SELECT COUNT(*) FROM routes) AS total_routes,
            (SELECT COUNT(*) FROM routes WHERE avg_trip_minutes = 0) AS zero_avg_routes
        FROM classified
        """,
        [zones, trips],
    ).fetchone()
    keys = [
        "raw",
        "accepted",
        "quarantined",
        "zeroMinAccepted",
        "under60sCrossMin",
        "invalidDuration",
        "negativeFare",
        "negativeFareZeroMin",
        "negativeDistance",
        "unknownPickupZone",
        "unknownDropoffZone",
        "totalRoutes",
        "zeroAvgRoutes",
    ]
    return dict(zip(keys, row))


def query_featured_trips(con: duckdb.DuckDBPyConnection) -> list[dict]:
    folder = HELDOUT_DIR / "green-2025-01"
    trips = str(folder / "taxi_trips.parquet")
    zones = str(folder / "taxi_zones.csv")
    rows = con.execute(
        f"""
        WITH zones AS (SELECT location_id, zone FROM read_csv_auto(?))
        SELECT
            t.trip_id,
            strftime(t.pickup_at, '%Y-%m-%d %H:%M:%S') AS pickup_at,
            strftime(t.dropoff_at, '%Y-%m-%d %H:%M:%S') AS dropoff_at,
            pz.zone AS pickup_zone,
            dz.zone AS dropoff_zone,
            CAST(t.trip_distance AS VARCHAR) AS trip_distance,
            CAST(t.fare_amount AS VARCHAR) AS fare_amount,
            CAST(t.tip_amount AS VARCHAR) AS tip_amount,
            t.passenger_count,
            date_diff('second', t.pickup_at, t.dropoff_at) AS trip_seconds,
            date_diff('minute', t.pickup_at, t.dropoff_at) AS trip_minutes,
            CASE
                WHEN t.dropoff_at <= t.pickup_at THEN 'invalid_duration'
                WHEN pz.location_id IS NULL THEN 'unknown_pickup_zone'
                WHEN dz.location_id IS NULL THEN 'unknown_dropoff_zone'
                WHEN t.trip_distance < 0 THEN 'negative_distance'
                WHEN t.fare_amount < 0 THEN 'negative_fare'
                ELSE 'accept'
            END AS contract_verdict,
            CASE
                WHEN date_diff('minute', t.pickup_at, t.dropoff_at) <= 0 THEN 'invalid_duration'
                WHEN pz.location_id IS NULL THEN 'unknown_pickup_zone'
                WHEN dz.location_id IS NULL THEN 'unknown_dropoff_zone'
                WHEN t.trip_distance < 0 THEN 'negative_distance'
                WHEN t.fare_amount < 0 THEN 'negative_fare'
                ELSE 'accept'
            END AS buggy_verdict
        FROM read_parquet(?) AS t
        LEFT JOIN zones AS pz ON t.pickup_location_id = pz.location_id
        LEFT JOIN zones AS dz ON t.dropoff_location_id = dz.location_id
        WHERE t.trip_id IN ({",".join(str(i) for i in FEATURED_TRIP_IDS)})
        """,
        [zones, trips],
    ).fetchall()
    cols = [
        "tripId",
        "pickupAt",
        "dropoffAt",
        "pickupZone",
        "dropoffZone",
        "tripDistance",
        "fareAmount",
        "tipAmount",
        "passengerCount",
        "tripSeconds",
        "tripMinutes",
        "contractVerdict",
        "buggyVerdict",
    ]
    by_id = {r[0]: dict(zip(cols, r)) for r in rows}
    return [by_id[i] for i in FEATURED_TRIP_IDS]


def compute_evidence() -> dict:
    con = duckdb.connect()
    featured = query_featured_trips(con)

    # Verify Hamilton Heights sole-trip daily route for trip 101000037039
    green01 = HELDOUT_DIR / "green-2025-01"
    hh_route = con.execute(
        """
        WITH zones AS (SELECT location_id, zone FROM read_csv_auto(?))
        SELECT COUNT(*), AVG(date_diff('minute', t.pickup_at, t.dropoff_at))
        FROM read_parquet(?) AS t
        LEFT JOIN zones AS pz ON t.pickup_location_id = pz.location_id
        LEFT JOIN zones AS dz ON t.dropoff_location_id = dz.location_id
        WHERE CAST(t.pickup_at AS DATE) = DATE '2025-01-26'
          AND pz.zone = 'Hamilton Heights'
          AND dz.zone = 'Hamilton Heights'
          AND t.dropoff_at > t.pickup_at
          AND t.trip_distance >= 0
          AND t.fare_amount >= 0
        """,
        [str(green01 / "taxi_zones.csv"), str(green01 / "taxi_trips.parquet")],
    ).fetchone()
    assert hh_route == (1, 0.0), f"Unexpected Hamilton Heights daily route: {hh_route}"

    synthetic = query_dataset_summary(con, TERRA_DIR / "input")
    assert synthetic["raw"] == 1000
    assert synthetic["accepted"] == 995
    assert synthetic["quarantined"] == 5
    assert synthetic["zeroMinAccepted"] == 0
    assert synthetic["zeroAvgRoutes"] == 0

    input_check = {entry["id"]: entry for entry in json.loads(INPUT_CHECK_PATH.read_text())}
    datasets = sorted(p for p in HELDOUT_DIR.iterdir() if p.is_dir())
    assert len(datasets) == 24, f"Expected 24 held-out datasets, found {len(datasets)}"

    monthly = []
    totals = {
        "files": 0,
        "raw": 0,
        "accepted": 0,
        "quarantined": 0,
        "zeroMinAccepted": 0,
        "under60sCrossMin": 0,
        "invalidDuration": 0,
        "negativeFare": 0,
        "negativeFareZeroMin": 0,
        "zeroAvgRoutes": 0,
        "archivedFailCount": 0,
        "referencePassCount": 0,
    }
    for folder in datasets:
        stats = query_dataset_summary(con, folder)
        check = input_check[folder.name]
        assert stats["raw"] == check["accounting"]["raw"] == 4096
        assert stats["accepted"] == check["accounting"]["accepted"]
        assert stats["quarantined"] == check["accounting"]["quarantined"]
        assert check["archivedPass"] is False
        assert check["failedTests"] == ["expression_is_true_trip_facts_trip_minutes___0"]
        assert check["accepted"] is True
        assert stats["zeroMinAccepted"] > 0
        assert stats["zeroAvgRoutes"] > 0

        service, year, month = folder.name.split("-")
        monthly.append(
            {
                "id": folder.name,
                "service": service,
                "month": int(month),
                "raw": stats["raw"],
                "accepted": stats["accepted"],
                "quarantined": stats["quarantined"],
                "zeroMinAccepted": stats["zeroMinAccepted"],
                "zeroAvgRoutes": stats["zeroAvgRoutes"],
                "archivedPass": check["archivedPass"],
                "referencePass": check["accepted"],
            }
        )
        totals["files"] += 1
        for k in (
            "raw",
            "accepted",
            "quarantined",
            "zeroMinAccepted",
            "under60sCrossMin",
            "invalidDuration",
            "negativeFare",
            "negativeFareZeroMin",
            "zeroAvgRoutes",
        ):
            totals[k] += stats[k]
        totals["archivedFailCount"] += int(not check["archivedPass"])
        totals["referencePassCount"] += int(check["accepted"])

    green01_stats = query_dataset_summary(con, green01)
    assert green01_stats["raw"] == 4096
    assert green01_stats["accepted"] == 4078
    assert green01_stats["quarantined"] == 18
    assert green01_stats["zeroMinAccepted"] == 90
    assert green01_stats["under60sCrossMin"] == 29
    assert green01_stats["invalidDuration"] == 5
    assert green01_stats["negativeFare"] == 13
    assert green01_stats["negativeFareZeroMin"] == 9
    assert green01_stats["totalRoutes"] == 2952
    assert green01_stats["zeroAvgRoutes"] == 72

    # Check Terra schema.yml has exactly two strict '> 0' test bounds
    schema_text = (TERRA_DIR / "models" / "schema.yml").read_text()
    assert schema_text.count('expression: "> 0"') == 2

    # Check teaching skill metadata
    skill_val = json.loads(SKILL_VAL_PATH.read_text())
    assert len(skill_val["sourceRunIds"]) == 10
    assert skill_val["procedureCount"] == 9
    assert skill_val["transferEstablished"] is False

    return {
        "featuredTrips": featured,
        "green202501": {
            "raw": green01_stats["raw"],
            "accepted": green01_stats["accepted"],
            "quarantined": green01_stats["quarantined"],
            "zeroMinAccepted": green01_stats["zeroMinAccepted"],
            "under60sCrossMin": green01_stats["under60sCrossMin"],
            "invalidDuration": green01_stats["invalidDuration"],
            "negativeFare": green01_stats["negativeFare"],
            "negativeFareZeroMin": green01_stats["negativeFareZeroMin"],
            "buggyAccepted": green01_stats["accepted"] - green01_stats["zeroMinAccepted"],
            "buggyInvalidDuration": green01_stats["invalidDuration"]
            + green01_stats["zeroMinAccepted"]
            + green01_stats["negativeFareZeroMin"],
            "buggyNegativeFare": green01_stats["negativeFare"] - green01_stats["negativeFareZeroMin"],
            "totalRoutes": green01_stats["totalRoutes"],
            "zeroAvgRoutes": green01_stats["zeroAvgRoutes"],
        },
        "synthetic": {
            "raw": synthetic["raw"],
            "accepted": synthetic["accepted"],
            "quarantined": synthetic["quarantined"],
            "zeroMinAccepted": synthetic["zeroMinAccepted"],
            "zeroAvgRoutes": synthetic["zeroAvgRoutes"],
        },
        "heldoutTotals": totals,
        "monthly": monthly,
    }


def verify_embedded_html(expected: dict) -> None:
    if not INDEX_HTML_PATH.exists():
        print("index.html not yet present; skipped embedded JSON check.")
        return
    html = INDEX_HTML_PATH.read_text()
    match = re.search(
        r'<script\s+type="application/json"\s+id="lesson-evidence">\s*(\{.*?\})\s*</script>',
        html,
        re.DOTALL,
    )
    assert match, "Could not find <script type='application/json' id='lesson-evidence'> in index.html"
    embedded = json.loads(match.group(1))
    assert embedded == expected, "Embedded lesson-evidence JSON in index.html does not match DuckDB output"

    # Also guard against forbidden remote links or machine paths
    assert "http://" not in html and "https://" not in html, "Found remote URL in index.html"
    assert "/Users/" not in html, "Found raw machine path in index.html"
    print("Embedded HTML evidence JSON matches DuckDB exactly (no remote URLs or machine paths).")


def main() -> None:
    evidence = compute_evidence()
    if "--dump" in sys.argv:
        print(json.dumps(evidence, separators=(",", ":")))
        return
    verify_embedded_html(evidence)
    t = evidence["heldoutTotals"]
    g = evidence["green202501"]
    print(
        f"OK: {t['files']} held-out files ({t['raw']:,} rows: {t['accepted']:,} accepted, "
        f"{t['quarantined']:,} quarantined; {t['zeroMinAccepted']:,} zero-minute accepted trips; "
        f"{t['zeroAvgRoutes']:,} zero-average daily routes)."
    )
    print(
        f"OK: green-2025-01 ({g['raw']:,} rows: {g['accepted']:,} accepted, {g['quarantined']} quarantined, "
        f"{g['zeroMinAccepted']} zero-minute accepted, {g['negativeFareZeroMin']} same-minute negative-fare)."
    )
    print(
        f"OK: archived Terra fails {t['archivedFailCount']}/24; "
        f"two-bound reference copy passes {t['referencePassCount']}/24."
    )


if __name__ == "__main__":
    main()
