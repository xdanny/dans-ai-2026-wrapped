"""Verify registration, staging and original run boundaries. No submitted code executes.

The public path re-creates every input receipt from the per-file hashes, checks
published data and measures actual rule coverage. The private path additionally
inspects request records and terminal events before producing the public ledger.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

import duckdb

if __package__:
    from . import analyze, evidence, rebuild
else:
    import analyze
    import evidence
    import rebuild

HERE = Path(__file__).parent.resolve()
STUDY = HERE / "study"
HELD = STUDY / "heldout"
INPUTS = ("dataset-manifest.json", "taxi_trips.parquet", "taxi_zones.csv")
SKILL = ".codex/skills/taxi-data-product-delivery/SKILL.md"
BASE = {
    ".gitignore",
    ".tools/toolchain.json",
    "README.md",
    "uv.lock",
    "pyproject.toml",
    *(".codex/skills/" + s + "/SKILL.md" for s in ("dbt-data-product", "duckdb-analysis")),
    *(
        ".tools/bin/" + s
        for s in ("dbt", "duckdb", "pip", "pip3", "python", "python3", "uv", "uvx")
    ),
    *("src/codex_taxi_distillation_demo/" + s for s in ("__init__.py", "cli.py")),
    *("model-inputs/" + s for s in rebuild.recheck.CONTRACT_HASHES),
}
FLAGS = {
    "toolError",
    "outsideMissing",
    "outsideTimeout",
    "outsideAbnormalExit",
    "unexpectedExit",
    "generationError",
    "missingTurnCompletion",
    "unexpectedTurnCount",
    "clockOverlap",
    "startsBeforeRegistration",
    "differentWorkspaceOnRepair",
    "metadataFallback",
}
LOAD = evidence.load
need = rebuild.require


def measure():
    """Count all violated rules separately, before applying reason precedence."""
    registered = analyze.registered()[1]["inputs"]
    manifest = LOAD(HELD / "manifest.json")
    by_file = {}
    with duckdb.connect(config={"threads": 1}) as con:
        con.execute("create temp table ids(trip_id bigint primary key)")
        for record in manifest["datasets"]:
            name = record["id"]
            need(
                re.fullmatch(r"(?:yellow|green)-2025-(?:0[1-9]|1[0-2])", name)
                and name not in by_file,
                "Invalid release name",
            )
            root = HELD / name
            meta = root / INPUTS[0]
            key = meta.relative_to(HERE.parent).as_posix()
            need(
                evidence.digest(meta) == registered[key] and LOAD(meta)["files"] == record["files"],
                "Changed dataset description",
            )
            for f in INPUTS[1:]:
                need(record["files"][f]["sha256"] == evidence.digest(root / f), "Changed dataset")
            files = [str(root / k) for k in INPUTS[1:]]
            con.execute("insert into ids select trip_id from read_parquet(?)", files[:1])
            cursor = con.execute(
                """
                with trips as (select * from read_parquet(?)),
                zones as (select location_id from read_csv_auto(?)),
                flags as (
                 select t.trip_id, dropoff_at<=pickup_at as invalid_duration,
                     p.location_id is null as missing_pickup,
                     d.location_id is null as missing_dropoff,
                     trip_distance<0 as negative_distance, fare_amount<0 as negative_fare,
                     date_diff('minute', pickup_at, dropoff_at)=0 as same_minute
                 from trips t left join zones p on p.location_id=t.pickup_location_id
                     left join zones d on d.location_id=t.dropoff_location_id),
                totals as (select *,invalid_duration::int+missing_pickup::int+
                            missing_dropoff::int+negative_distance::int+negative_fare::int as n
                          from flags)
                select count(*) as trips, countif(n=0) as accepted,
                      countif(n>0) as excluded, countif(n>1) as multiple,
                      countif(n=0 and same_minute) as valid_same_minute,
                      countif(invalid_duration) as invalid_duration,
                      countif(missing_pickup) as unknown_pickup_zone,
                      countif(missing_dropoff) as unknown_dropoff_zone,
                      countif(negative_distance) as negative_distance,
                      countif(negative_fare) as negative_fare
                from totals
            """,
                files,
            )
            counts = dict(zip((c[0] for c in cursor.description), cursor.fetchone(), strict=True))
            need(
                counts["trips"] == counts["accepted"] + counts["excluded"] == 4096,
                "Unexpected input or zone cardinality",
            )
            by_file[name] = counts
        need(len(by_file) == 24, "Incomplete sample")
    return {
        "byFile": by_file,
        "total": {k: sum(v[k] for v in by_file.values()) for k in counts},
    }


def files_for(record, common):
    slot = record["slot"]
    files = dict(common)
    for name in INPUTS:
        files["input/" + name] = evidence.digest(HELD / slot["dataset"] / name)
    if slot["condition"] != "standard":
        files[SKILL] = evidence.digest(STUDY / "interventions" / slot["condition"] / "SKILL.md")
    return {"schemaVersion": 1, "selectedSkills": record["selected_skills"], "files": files}


def request_checks(folder, run, a, flags):
    """Check the input to the launcher. Keep local paths and raw logs private."""
    stem = "attempt-" + str(a["attempt"])
    req = LOAD(folder / (stem + ".request.json"))
    cmd = req["command"]
    need(
        req["provider"] == "splash"
        and req["model"] == run["model"]
        and req["sandbox"] == "workspace-write"
        and hashlib.sha256(req["prompt"].encode()).hexdigest()
        == req["promptSha256"]
        == a["promptSha256"]
        and all(flag in cmd for flag in ("exec", "--ephemeral", "--ignore-user-config", "--json"))
        and cmd[cmd.index("--cd") + 1] == req["workingDirectory"]
        and any("127.0.0.1:8317/v1" in x for x in cmd),
        "Unexpected student request",
    )
    v = LOAD(folder / (stem + ".verification.json"))
    outside = next(f["evidence"] for f in v["findings"] if f["name"] == "outside dbt build passed")
    if "error" in outside:
        flags.add("outsideTimeout" if "timed out" in outside["error"] else "outsideMissing")
    elif outside["exitCode"] not in (0, 1, 2):
        flags.add("outsideAbnormalExit")
    if a["exit_code"] not in (0, 124):
        flags.add("unexpectedExit")
    turns = Counter()
    notice = (
        f"Model metadata for `{req['model']}` not found. Defaulting to fallback metadata; "
        "this can degrade performance and cause issues."
    )
    for line in (folder / (stem + ".events.jsonl")).read_text(encoding="utf-8").split("\n"):
        if not line.strip():
            continue
        ev = json.loads(line)
        turns[ev["type"]] += 1
        if ev["type"] in ("turn.failed", "error"):
            flags.add("generationError")
        if (ev.get("item") or {}).get("type") == "error":
            flags.add("metadataFallback" if ev["item"].get("message") == notice else "toolError")
    if not turns["turn.completed"] and not a["timeout"]:
        flags.add("missingTurnCompletion")
    if turns["turn.started"] != 1 or turns["turn.completed"] > 1:
        flags.add("unexpectedTurnCount")
    return req["workingDirectory"]


def capture(raw, root):
    signature, design = analyze.registered()
    stamp = LOAD(raw.parent / "identity.json")
    need(
        stamp["model"] == design["model"]
        and stamp["endpoint"] == "http://127.0.0.1:8317/v1"
        and stamp["scheduleSha256"] == signature,
        "Unexpected model server",
    )
    public = LOAD(root / "runs.json")
    complete = LOAD(root / "index.json")["complete"]
    analyze.analyze(public, partial=not complete)
    slots = public["runs"]
    need(
        slots and [r["slot"] for r in slots] == design["slots"][: len(slots)],
        "Unexpected order or missing project",
    )
    first = LOAD(raw / slots[0]["run_id"] / "input-receipt.json")
    common = {k: v for k, v in first["files"].items() if k in BASE}
    workspaces = set()
    flagged = {}
    last = datetime.fromisoformat(LOAD(analyze.SCHEDULE)["registeredAt"])
    for run in slots:
        uid = run["run_id"]
        folder = raw / uid
        expected = files_for(run, common)
        need(LOAD(folder / "input-receipt.json") == expected, "Different staged files in " + uid)
        checks = set()
        if datetime.fromisoformat(run["started_at"]) < last:
            checks.add("startsBeforeRegistration" if not workspaces else "clockOverlap")
        last = datetime.fromisoformat(run["finished_at"])
        for a in run["attempts"]:
            flags = set()
            path = request_checks(folder, run, a, flags)
            if a["attempt"] == 1:
                need(path not in workspaces, "Repeated initial workspace")
                workspaces.add(path)
                first_path = path
                flags.update(checks)
            elif first_path != path:
                flags.add("differentWorkspaceOnRepair")
            if flags:
                flagged[uid + "/" + str(a["attempt"])] = sorted(flags)
    interruptions = raw.parent / "interruptions"
    return {
        "schema": 1,
        "scheduleSha256": signature,
        "codex": stamp["codex"],
        "complete": complete,
        "sharedFileHashes": common,
        "initialWorkspaces": len(workspaces),
        "requests": sum(len(r["attempts"]) for r in slots),
        "interruptions": sum(p.is_dir() for p in interruptions.iterdir())
        if interruptions.exists()
        else 0,
        "flags": flagged,
        "coverage": measure(),
    }


def validate(report, root, partial=False):
    """Reconstruct every student's staged input hash from published files and fixed hashes."""
    signature, design = analyze.registered()
    public = LOAD(root / "runs.json")
    index = LOAD(root / "index.json")
    need(
        set(report)
        == {
            "schema",
            "scheduleSha256",
            "codex",
            "complete",
            "sharedFileHashes",
            "initialWorkspaces",
            "requests",
            "interruptions",
            "flags",
            "coverage",
        }
        and report["schema"] == 1
        and report["scheduleSha256"] == signature == public["scheduleSha256"]
        and report["complete"] is index["complete"]
        and (report["complete"] or partial)
        and re.fullmatch(r"codex-cli [0-9]+(?:[.][0-9]+){2}", report["codex"]),
        "Wrong cohort or launcher",
    )
    analyze.analyze(public, partial=not report["complete"])
    common = report["sharedFileHashes"]
    need(
        set(common) == BASE and all(re.fullmatch("[0-9a-f]{64}", v) for v in common.values()),
        "Unexpected shared files",
    )
    for name in ("uv.lock", "pyproject.toml", *(k for k in common if k.startswith(".codex/"))):
        need(
            common[name] == design["inputs"]["pipeline/" + name],
            "Different baseline skill or tooling",
        )
    for name, expected in rebuild.recheck.CONTRACT_HASHES.items():
        need(common["model-inputs/" + name] == expected, "Different contract")
    refs = set()
    for r in public["runs"]:
        need(
            r["input_receipt_sha256"] == rebuild.receipt_hash(files_for(r, common)),
            "Staging hash mismatch",
        )
        refs.update(r["run_id"] + "/" + str(a["attempt"]) for a in r["attempts"])
    need(
        report["initialWorkspaces"] == len(public["runs"])
        and report["requests"] == len(refs)
        and set(report["flags"]) <= refs
        and all(set(v) <= FLAGS for v in report["flags"].values())
        and type(report["interruptions"]) is int
        and report["interruptions"] >= 0,
        "Mistaken job counts or unknown flags",
    )
    need(report["coverage"] == measure(), "Rule coverage differs")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--root", type=Path, default=STUDY / "results")
    cli.add_argument("--raw", type=Path, help="Local raw runs path. Omit to check public evidence.")
    cli.add_argument("--report", type=Path, default=STUDY / "execution.json")
    cli.add_argument("--partial", action="store_true", help="Private rehearsal only")
    args = cli.parse_args()
    if args.raw:
        report = capture(args.raw, args.root)
        validate(report, args.root, args.partial)
        if (
            args.report.exists()
            or args.report.is_symlink()
            or (
                not report["complete"]
                and args.report.resolve() == (STUDY / "execution.json").resolve()
            )
        ):
            cli.error("Use a new report path. Only complete results belong in the study.")
        evidence.dump(args.report, report)
    else:
        report = LOAD(args.report)
        validate(report, args.root, args.partial)
    print(
        "Verified", report["initialWorkspaces"], "workspaces and", report["requests"], "attempts."
    )
    print(
        "Runner flags",
        Counter(k for g in report["flags"].values() for k in g),
        "interruption folders",
        report["interruptions"],
    )
    print("Coverage", report["coverage"]["total"])


if __name__ == "__main__":
    main()
