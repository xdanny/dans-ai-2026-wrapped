"""Reproduce the 24 held-out inputs from NYC TLC's 2025 monthly Parquet files."""

from __future__ import annotations

import argparse
import csv
import shutil
import tempfile
import urllib.request
from datetime import date
from pathlib import Path

import duckdb

from .domain import read_json, sha256_file, write_json

ORIGIN = "https://d37ci6vzurychx.cloudfront.net/"
SERVICE = {"green": "lpep", "yellow": "tpep"}
SAMPLE_SIZE = 4096
SEED = 26001215


def acquire(folder: Path, key: str) -> Path:
    folder.mkdir(exist_ok=True, parents=True)
    file = folder / Path(key).name
    if not file.exists():
        temp = file.with_suffix(".partial")
        with urllib.request.urlopen(ORIGIN + key, timeout=180) as source, temp.open("wb") as target:
            shutil.copyfileobj(source, target)
        temp.replace(file)
    return file


def zone_table(source: Path, target: Path) -> int:
    with source.open(encoding="utf-8-sig", newline="") as file:
        zones = [(int(r["LocationID"]), r["Zone"]) for r in csv.DictReader(file)]
    assert len({k for k, _ in zones}) == len(zones) and all(z for _, z in zones)
    with target.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(["location_id", "zone"])
        writer.writerows(sorted(zones))
    return len(zones)


def sample(source: Path, target: Path, service: str, month: int) -> dict[str, int]:
    prefix = SERVICE[service]
    batch = (100 if service == "green" else 200) + month
    start = date(2025, month, 1)
    finish = date(2025 + month // 12, month % 12 + 1, 1)
    # Pin file row numbers, ordering, hashes and Parquet layout to the lockfile.
    with duckdb.connect(config={"threads": 1}) as db:
        db.execute(
            f"""
        CREATE TABLE sample AS
        WITH mapped AS (
         SELECT file_row_number AS file_row,
                {prefix}_pickup_datetime::timestamp AS pickup_at,
                {prefix}_dropoff_datetime::timestamp AS dropoff_at,
                PULocationID::integer AS pickup_location_id,
                DOLocationID::integer AS dropoff_location_id,
                trip_distance::decimal(18,2) AS trip_distance,
                fare_amount::decimal(18,2) AS fare_amount,
                tip_amount::decimal(18,2) AS tip_amount,
                passenger_count::integer AS passenger_count
         FROM read_parquet(?,file_row_number=true)
         WHERE {prefix}_pickup_datetime >= ? AND {prefix}_pickup_datetime < ?
             AND {prefix}_dropoff_datetime IS NOT NULL AND PULocationID IS NOT NULL
             AND DOLocationID IS NOT NULL AND passenger_count IS NOT NULL
             AND isfinite(trip_distance) AND isfinite(fare_amount) AND isfinite(tip_amount)
        )
        SELECT ?::bigint * 1000000000 + file_row AS trip_id, * EXCLUDE(file_row)
        FROM mapped ORDER BY hash(file_row,?::bigint,?::bigint),file_row LIMIT {SAMPLE_SIZE}
        """,
            [str(source), start, finish, batch, SEED, batch],
        )
        counts = db.execute("""
        SELECT count(*), count(distinct trip_id), max(trip_id) // 1000000000,
               count(*) filter (where dropoff_at <= pickup_at),
               count(*) filter (where fare_amount < 0),
               count(*) filter (where trip_distance < 0)
        FROM sample
        """).fetchone()
        if not counts or tuple(counts[:3]) != (SAMPLE_SIZE, SAMPLE_SIZE, batch):
            raise ValueError(f"Insufficient unique rows for {service} month {month}")
        db.execute("COPY sample TO ? (FORMAT PARQUET, COMPRESSION ZSTD)", [str(target)])
    return dict(
        zip(("nonpositiveDuration", "negativeFare", "negativeDistance"), counts[3:], strict=True)
    )


def build(cache: Path, out: Path) -> None:
    out.mkdir(exist_ok=False, parents=True)
    lookup = "misc/taxi_zone_lookup.csv"
    zone_source = acquire(cache, lookup)
    records = []
    for month in range(1, 13):
        for service in SERVICE:
            identifier = f"{service}-2025-{month:02}"
            key = f"trip-data/{service}_tripdata_2025-{month:02}.parquet"
            source = acquire(cache, key)
            folder = out / identifier
            folder.mkdir()
            dataset = folder / "taxi_trips.parquet"
            zones = folder / "taxi_zones.csv"
            zone_count = zone_table(zone_source, zones)
            counts = sample(source, dataset, service, month)
            files = {
                f.name: {"sha256": sha256_file(f), "rows": n}
                for f, n in [(dataset, SAMPLE_SIZE), (zones, zone_count)]
            }
            write_json(
                folder / "dataset-manifest.json",
                {
                    "schemaVersion": 1,
                    "fixtureRevision": identifier,
                    "classification": "NYC TLC trip record sample normalized to the Taxi contract",
                    "files": files,
                },
            )
            records.append(
                {
                    "id": identifier,
                    "service": service,
                    "month": month,
                    "source": ORIGIN + key,
                    "sourceSha256": sha256_file(source),
                    "files": files,
                    "sourceFlags": counts,
                }
            )
            print(identifier, counts, flush=True)
    write_json(
        out / "manifest.json",
        {
            "schemaVersion": 1,
            "seed": SEED,
            "n": SAMPLE_SIZE,
            "duckdb": duckdb.__version__,
            "zones": ORIGIN + lookup,
            "zonesSha256": sha256_file(zone_source),
            "datasets": records,
        },
    )


def verify(folder: Path) -> None:
    manifest = read_json(folder / "manifest.json")
    records = manifest["datasets"]
    expected = {f"{s}-2025-{m:02}" for s in SERVICE for m in range(1, 13)}
    if len(records) != len(expected) or {r["id"] for r in records} != expected:
        raise ValueError("Expected 12 months per service.")
    with duckdb.connect() as db:
        db.execute("create temp table ids(trip_id bigint primary key)")
        for record in records:
            data = folder / record["id"]
            metadata = read_json(data / "dataset-manifest.json")
            if metadata["files"] != record["files"] or metadata["fixtureRevision"] != data.name:
                raise ValueError(f"Unexpected manifest: {data}")
            for name in ("taxi_zones.csv", "taxi_trips.parquet"):
                if record["files"][name]["sha256"] != sha256_file(data / name):
                    raise ValueError(f"File checksum mismatch: {data / name}")
            db.execute(
                "insert into ids select trip_id from read_parquet(?)",
                [str(data / "taxi_trips.parquet")],
            )
            count = db.execute(
                "select count(*) from read_parquet(?)", [str(data / "taxi_trips.parquet")]
            ).fetchone()
            if not count or count[0] != SAMPLE_SIZE:
                raise ValueError(f"Row count mismatch: {data}")
    print("Verified 24 disjoint inputs and 98,304 unique trip ids.")


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    cli.add_argument("--cache", type=Path, default=Path(".demo/source-cache"))
    command = cli.add_mutually_exclusive_group()
    command.add_argument("--create", action="store_true")
    command.add_argument("--reproduce", action="store_true")
    args = cli.parse_args()
    if args.create:
        build(args.cache, args.folder)
    if args.reproduce:
        with tempfile.TemporaryDirectory() as temp:
            fresh = Path(temp) / "heldout"
            build(args.cache, fresh)
            if read_json(fresh / "manifest.json") != read_json(args.folder / "manifest.json"):
                raise ValueError(
                    "Source or output has drifted. Do not mix with the registered study."
                )
    verify(args.folder)


if __name__ == "__main__":
    main()
