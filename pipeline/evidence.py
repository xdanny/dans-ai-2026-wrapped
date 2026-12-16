"""Package observable actions and checked products. Never publish raw sessions.

The projected command sequence is aligned with review_traces.project. Commands are
data only. An example product contains no logs, compiled cache or tool wrappers.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import re
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

if __package__:
    from . import review_traces
else:
    import review_traces

HERE = Path(__file__).resolve().parent
STUDY = HERE / "study"
REGISTRATION = STUDY / "schedule.json"
HISTORY = HERE / "examples/qwen-skill/evidence/provenance.json"
ARTIFACT = STUDY / "pilot"
EXCLUDED = {
    ".tools",
    ".codex",
    "target",
    "logs",
    "input",
    "model-inputs",
    "src",
    "exports",
    "dbt_packages",
    "__pycache__",
    "build",
    "dist",
}
SUFFIXES = {".sql", ".yaml", ".yml", ".py", ".sh", ".csv"}
TABLES = set(
    load_name + ".parquet"
    for load_name in json.loads((HERE / "contracts/product-contract.json").read_text())[
        "requiredTables"
    ]
)
BASENAMES = {"dbt_project.yml", "profiles.yml", "dbt_project.yaml", "profiles.yaml"}
SENSITIVITY = re.compile(
    r"(?i)(?:/(?:Users|home|var/folders|private|opt/homebrew|Applications|tmp)/|"
    r"\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b|"
    r"\b(?:gh[pousr]_|github_pat_|sk-[a-z0-9_-]{16}|AKIA[A-Z0-9]{12}|"
    r"-----BEGIN |bearer\s+\S{8}|"
    r"(?:key|password|token|secret)[\"']?\s*[:=]\s*[\"']?[a-z0-9_-]{12})|"
    r"(?:https?|ssh)://[^/ \n]*@|(?:localhost|127\.0\.0\.1):\d+|\.local/|\.cache/wrapped-student)"
)
ANSI = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]")
SIMPLE_PATH = re.compile(r"[_a-zA-Z0-9][-a-zA-Z0-9_.]{0,135}")
WORK = re.compile(
    r"(?:/private)?/var/folders/[^/\s]+/[^/\s]+/T/taxi-build-[a-zA-Z0-9_-]+/workspace"
)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def public_text(value):
    """Treat new, unrecognized host-specific command content as a review blocker."""
    clean = ANSI.sub("", WORK.sub("<workspace>", value)).replace("\r", "")
    clean = re.sub(
        r"/(?:Users|home)/[^/\s\"']+/\.cache/wrapped-student/[a-f0-9]+", "<python-env>", clean
    )
    clean = re.sub(
        r"/(?:Users|home)/[\w.-]+/\.cache/wrapped-student(?=\s|$)", "<python-envs>", clean
    )
    # Keep the DuckDB extension searches visible without identifying the host.
    # All other home paths, including any search results, still trigger screening.
    clean = re.sub(
        r"(?<=find )/(?:Users|home)/[\w.-]+"
        r"(?=/\.duckdb -maxdepth | -path '\*/duckdb/\*parquet\*'|"
        r" -type f [\\( ]+-name 'parquet\.duckdb_extension')",
        "<home>",
        clean,
    )
    clean = re.sub(
        r"(?:/private)?/var/folders/[^/\s]+/[^/\s]+/T/taxi-client-[a-zA-Z0-9_-]+", "<client>", clean
    )
    clean = re.sub(
        r"(?:/private)?/var/folders/[^/\s]+/[^/\s]+/T/taxi-build-[a-zA-Z0-9_-]+(?=\s|$)",
        "<build-root>",
        clean,
    )
    clean = re.sub(r"/private/tmp(?=\s|$)", "<temp>", clean)
    clean = re.sub(r"(?:/private)?/tmp/", "<temp>/", clean)
    clean = re.sub(r"\b(?:localhost|127\.0\.0\.1):\d+", "<loopback>", clean)
    clean = re.sub(r"(?i)\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b", "<id>", clean)
    clean = "".join(c for c in clean if c in "\t\n" or (ord(c) >= 32 and ord(c) != 127))
    return clean


def ensure_public(text, label):
    if SENSITIVITY.search(text):
        raise ValueError(f"{label}: possible private material. Inspect locally.")
    return text


def dump(path, obj):
    is_summary = path.name == "summary.json"
    text = (
        json.dumps(obj, sort_keys=is_summary, ensure_ascii=is_summary, indent=2, allow_nan=False)
        + "\n"
    )
    ensure_public(text, str(path))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def excerpt(output):
    """Only keep bounded console excerpts. Drop host paths, long random data and ls ownership."""
    # DuckDB's settings dump includes the host's default time zone. Leave the
    # setting name visible without changing SQL literals elsewhere in a trace.
    output = re.sub(
        r"(\('TimeZone', ')[^'\r\n]+(', 'The current time zone')",
        r"\g<1><host timezone>\g<2>",
        output,
    )
    lines = []
    removed = False
    for line in public_text(output).splitlines():
        if (
            SENSITIVITY.search(line)
            or re.match(r"^[dl-][rwx@+-]{8,}", line)
            or re.search(
                r"(?i)(?:\bpassword|\bauth(?:orization)?\b|env\(|\bcredentials?\b|\.codex/.*\.json|\bhostname\b|\.lan\b)",
                line,
            )
            or re.search(r"[a-zA-Z0-9+/=_-]{90}", line)
        ):
            removed = True
            continue
        if line.strip():
            lines.append(line[:380])
            removed |= len(line) > 380
    result = "\n".join(lines)
    if len(result) > 950:
        problems = [
            line
            for line in lines
            if re.search(r"(?:error:|error in |exception:)", line, re.I)
            and line not in result[-650:]
        ]
        middle = "\n".join(problems[:4])
        result = result[:260] + "\n…\n" + (middle + "\n…\n" if middle else "") + result[-650:]
        removed = True
    return result, bool(removed)


def actions(path, projection, attempt):
    by_index = {p["command"]: p for p in projection if p["attempt"] == attempt}
    commands = []
    # JSON strings may contain a literal U+0085, which splitlines() treats as a newline.
    for line, raw in enumerate(path.read_text(encoding="utf-8").split("\n"), 1):
        if not raw.strip():
            continue
        event = json.loads(raw)
        item = event.get("item") or {}
        if event["type"] != "item.completed" or item.get("type") != "command_execution":
            continue
        observation = by_index[len(commands)]
        if observation["exit"] != item.get("exit_code"):
            raise ValueError("Command numbering drift")
        command = ensure_public(
            public_text(item["command"]), f"{path.parent.name}/{path.name} line {line}"
        )
        snippet, shortened = excerpt(item.get("aggregated_output") or "")
        commands.append(
            {
                "line": line,
                "id": item["id"],
                "anchor": observation["anchor"],
                "command": command,
                "exit": item.get("exit_code"),
                "mentions": observation["mentions"],
                "signals": observation["signals"],
                "output": snippet,
                "excerpt": shortened,
            }
        )
    if len(commands) != sum(index is not None for index in by_index):
        raise ValueError("Command sequence incomplete")
    return commands


def source_files(workspace, dataset=None):
    if workspace.is_symlink() or not workspace.is_dir():
        raise ValueError("Missing or linked workspace")
    payload = {}
    for file in sorted(workspace.rglob("*")):
        name = file.relative_to(workspace)
        if file.is_symlink():
            raise ValueError("Cannot publish workspace symlinks")
        if not file.is_file():
            continue
        if (
            name.parts[0] in EXCLUDED
            or any(p.startswith(".") for p in name.parts)
            or (file.suffix not in SUFFIXES and name.as_posix() not in BASENAMES)
        ):
            continue
        if not all(SIMPLE_PATH.fullmatch(p) for p in name.parts):
            raise ValueError("Unexpected source path")
        if file.stat().st_size > 500_000:
            raise ValueError("Inspect unusually large source file")
        data = file.read_bytes()
        if len(data) > 250_000:
            if __package__:
                from .rebuild import check_project_size
            else:
                from rebuild import check_project_size
            check_project_size(name.as_posix(), data, dataset)
        text = ensure_public(data.decode("utf-8"), str(file))
        payload[name.as_posix()] = text
    return payload


def sample_check(rows):
    if rows is None:
        return None
    compact = {key: rows[key] for key in ("raw", "accepted", "quarantined", "pass") if key in rows}
    keys = ("pass", "serving", "expected", "parquet", "exportDelta", "contractDelta")
    compact["tables"] = {
        name: {k: table[k] for k in keys if k in table}
        for name, table in rows.get("tables", {}).items()
    }
    keys = ("pass", "rowCount", "columns", "rows", "expected")
    compact["queries"] = {
        name: {k: query[k] for k in keys if k in query}
        for name, query in rows.get("queries", {}).items()
    }
    return compact


def details(path, record, reviews):
    run_id, projection = review_traces.project(path)
    if (
        run_id != record["run_id"]
        or digest(path / "input-receipt.json") != record["input_receipt_sha256"]
    ):
        raise ValueError(f"{run_id}: run or input receipt mismatch")
    result = {"id": run_id, "sourceSha256": digest(path / "run.json"), "attempts": []}
    for number, item in enumerate(record["attempts"], 1):
        stem = f"attempt-{number}"
        files = [
            path / f"{stem}.{s}"
            for s in ("events.jsonl", "verification.json", "audit.json", "result.json")
        ]
        if (
            any(p.is_symlink() for p in files)
            or item != load(files[3])
            or item["events_file"] != files[0].name
            or item["verification_file"] != files[1].name
            or item["workspace_snapshot"] != f"{stem}.workspace"
        ):
            raise ValueError(f"{run_id}: noncanonical attempt")
        workspace = path / item["workspace_snapshot"]
        verification = load(files[1])
        audit = load(files[2])
        if (
            item["accepted"] is not verification["accepted"]
            or item["independent"] is not audit["pass"]
            or item["findings"] != [f["name"] for f in verification["findings"] if not f["pass"]]
        ):
            raise ValueError(f"{run_id}: outside decision mismatch")
        events = actions(files[0], projection, number)
        item["commands"] = len(events)
        sources = source_files(workspace, record["slot"]["dataset"])
        findings = [{"name": f["name"], "pass": f["pass"]} for f in verification["findings"]]
        hashes = {p.name: digest(p) for p in files}
        for f in sorted(
            [workspace / "serving.duckdb", *(workspace / "exports" / n for n in TABLES)]
        ):
            if f.is_file() and not f.is_symlink() and SIMPLE_PATH.fullmatch(f.name):
                hashes[f.relative_to(workspace).as_posix()] = digest(f)
        detail = {
            "number": number,
            "events": events,
            "files": sources,
            "checks": findings,
            "hashes": hashes,
            "submitted": sample_check(audit["before"]),
            "rebuilt": sample_check(audit["after"]),
            "build": audit["build"],
            "auditProblems": [excerpt(error)[0] for error in audit["errors"]],
        }
        result["attempts"].append(detail)
    if reviews is not None:
        note = reviews[run_id]
        if note["status"] != "reviewed" or note["projection"] != projection:
            raise ValueError("Cannot match Quail review to observed commands")
        result["review"] = {
            k: note[k]
            for k in (
                "anchor",
                "attempt",
                "command",
                "category",
                "recommendation",
                "projection_sha256",
                "review_sha256",
                "audit",
            )
        }
    return result


def pack_pilot(path, out):
    record = load(path / "run.json")
    if (
        record["slot"]["dataset"] != "original-synthetic"
        or record["slot"]["rep"] != 0
        or record["scheduleSha256"] != "engineering-smoke-only"
    ):
        raise ValueError("Only a separate synthetic pilot is eligible")
    trace = details(path, record, None)
    if len(trace["attempts"]) != 1:
        raise ValueError("Pilot comparison requires a single attempt")
    attempt = trace["attempts"][0]
    workspace = path / "attempt-1.workspace"
    out.mkdir(parents=True, exist_ok=True)
    files = list(attempt["files"]) + [
        "serving.duckdb",
        "input/dataset-manifest.json",
        "input/taxi_trips.parquet",
        "input/taxi_zones.csv",
        *(f"model-inputs/{p.name}" for p in (HERE / "contracts").iterdir() if p.is_file()),
        *(f"exports/{t}.parquet" for t in attempt["submitted"]["tables"]),
    ]
    if not record["accepted"] or not record["attempts"][0]["independent"]:
        raise ValueError("Incomplete pilot")
    entries = {}
    for name in sorted(files):
        target = out / "product" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(workspace / name, target)
        entries[name] = digest(target)
    current = load(workspace / "target/run_results.json")
    counts = collections.Counter()
    for r in current["results"]:
        if r["status"] not in {"pass", "success"}:
            raise ValueError("Reported run status is inconsistent")
        counts[r["unique_id"].split(".")[0]] += 1
    elapsed = (
        datetime.fromisoformat(record["finished_at"]) - datetime.fromisoformat(record["started_at"])
    ).total_seconds()
    facts = {
        "schema": 1,
        "archive": load(HISTORY),
        "archiveSha256": digest(HISTORY),
        "pilot": record,
        "slotSeconds": elapsed,
        "dbt": dict(counts),
        "files": entries,
    }
    dump(out / "builds.json", facts)
    dump(out / "actions.json", trace)
    dump(out / "run.json", load(path / "run.json"))
    verify_pilot(out)
    print("Published both build receipts, pilot source, commands, serving tables and exports.")


def verify_pilot(out=ARTIFACT):
    facts = load(out / "builds.json")
    record = load(out / "run.json")
    trace = load(out / "actions.json")
    if not (facts["archive"] == load(HISTORY) and facts["archiveSha256"] == digest(HISTORY)):
        raise ValueError("Historical receipt changed")
    if record != {
        **facts["pilot"],
        "attempts": [
            {k: v for k, v in a.items() if k != "commands"} for a in facts["pilot"]["attempts"]
        ],
    }:
        raise ValueError("Pilot receipt mismatch")
    actions_taken = trace["attempts"][0]
    if len(actions_taken["events"]) != facts["pilot"]["attempts"][0]["commands"]:
        raise ValueError("Missing pilot commands")
    elapsed = (
        datetime.fromisoformat(record["finished_at"]) - datetime.fromisoformat(record["started_at"])
    ).total_seconds()
    if (
        not math.isclose(elapsed, facts["slotSeconds"])
        or elapsed < record["attempts"][0]["elapsed_seconds"]
    ):
        raise ValueError("Elapsed time mismatch")
    files = list((out / "product").rglob("*"))
    if (
        out.is_symlink()
        or (out / "product").is_symlink()
        or any(p.is_symlink() for p in files)
        or {p.relative_to(out / "product").as_posix() for p in files if p.is_file()}
        != set(facts["files"])
    ):
        raise ValueError("Unexpected pilot file or link")
    if (
        trace["id"] != record["run_id"]
        or trace["sourceSha256"] != digest(out / "run.json")
        or len(trace["attempts"]) != 1
        or len(record["attempts"]) != 1
        or not record["accepted"]
        or not record["attempts"][0]["independent"]
    ):
        raise ValueError("Pilot trace does not match the recorded run")
    for name, expected in facts["files"].items():
        if (
            not all(SIMPLE_PATH.fullmatch(p) for p in Path(name).parts)
            or digest(out / "product" / name) != expected
        ):
            raise ValueError("Pilot product changed")
    if source_files(out / "product") != actions_taken["files"]:
        raise ValueError("Pilot code in viewer differs from the checked project")


def install_package(base, out):
    """Refuse to replace an older or edited study, or to mix release files."""
    if out.is_symlink() or (out.exists() and not out.is_dir()):
        raise ValueError("Choose a new publication directory.")
    if out.exists():
        entries = list(out.iterdir())
        waiting = (
            out == STUDY / "results"
            and entries == [out / "index.json"]
            and not entries[0].is_symlink()
            and load(entries[0]) == {"schema": 1, "complete": False, "planned": 144}
        )
        if entries and not waiting:
            raise FileExistsError("Keep the previous output intact. Pass a new --out.")
        if waiting:
            # Keep the draft recoverable in the staging area until the final rename.
            out.rename(base.parent / "draft")
    try:
        base.rename(out)
    except OSError:
        if (base.parent / "draft").exists() and not out.exists():
            (base.parent / "draft").rename(out)
        raise


def pack_study(raw, out, review_path, partial=False):
    plan = load(REGISTRATION)["design"]
    signature = digest(REGISTRATION)
    reviews = None
    if review_path:
        book = load(review_path)
        review_traces.verify(book, review_traces.discover([raw]))
        reviews = book["reviews"]
    if not partial and reviews is None:
        raise ValueError("Provide verified reviews before releasing")
    public = {"schema": 1, "scheduleSha256": signature, "runs": []}
    evidence = {}
    ids = {slot["id"] for slot in plan["slots"]}
    if any(p.parent.name not in ids for p in raw.glob("*/run.json")):
        raise ValueError("Unregistered run")
    for slot in plan["slots"]:
        folder = raw / slot["id"]
        if folder.is_symlink() or any(
            (folder / f).is_symlink() for f in ("run.json", "input-receipt.json")
        ):
            raise ValueError("Linked run or receipt")
        if partial and not (folder / "run.json").exists():
            continue
        record = load(folder / "run.json")
        if (
            record["slot"] != slot
            or record["run_id"] != slot["id"]
            or record["scheduleSha256"] != signature
        ):
            raise ValueError("Unregistered or altered run")
        evidence[slot["id"]] = details(folder, record, reviews)
        public["runs"].append(record)
    if not partial:
        if __package__:
            from .analyze import analyze
        else:
            from analyze import analyze

        summary = analyze(public)
        if not summary["complete"]:
            raise ValueError("Refusing to release incomplete study")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent, prefix=".pack-") as working:
        base = Path(working) / "ready"
        base.mkdir()
        (base / "objects").mkdir()
        for key, value in evidence.items():
            for a in value["attempts"]:
                workspace = raw / key / f"attempt-{a['number']}.workspace"
                for name, fingerprint in a["hashes"].items():
                    if not name.startswith("exports/"):
                        continue
                    src = workspace / name
                    if (
                        src.is_symlink()
                        or src.parent.is_symlink()
                        or src.name not in TABLES
                        or digest(src) != fingerprint
                        or src.stat().st_size > 8_000_000
                    ):
                        raise ValueError(f"{key}: suspicious export")
                    target = base / "objects" / (fingerprint + ".parquet")
                    if not target.exists():
                        shutil.copyfile(src, target)
            dump(base / "traces" / (key + ".json"), value)
        dump(base / "runs.json", public)
        dump(
            base / "index.json",
            {
                "schema": 1,
                "complete": not partial,
                "planned": len(plan["slots"]),
                "scheduleSha256": signature,
            },
        )
        if not partial:
            if __package__:
                from .markers import calculate
            else:
                from markers import calculate
            dump(base / "summary.json", summary)
            dump(base / "markers.json", calculate(base, public))
        dump(
            base / "integrity.json",
            {
                p.relative_to(base).as_posix(): digest(p)
                for p in sorted(base.rglob("*"))
                if p.is_file()
            },
        )
        if __package__:
            from .release_checks import verify
        else:
            from release_checks import verify
        print("Checked evidence", verify(base, allow_partial=partial))
        install_package(base, out)
    print(f"Packaged {len(public['runs'])} observed runs.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("pilot", "verify-pilot", "study"))
    parser.add_argument("--source", type=Path)
    parser.add_argument("--reviews", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--partial", action="store_true", help="Private inspection only")
    args = parser.parse_args()
    if args.command == "pilot":
        if not args.source:
            parser.error("Pass --source pointing to the synthetic pilot")
        pack_pilot(args.source, args.out or ARTIFACT)
    elif args.command == "verify-pilot":
        verify_pilot(args.out or ARTIFACT)
        print("Verified both timers, source files and product hashes.")
    else:
        if args.partial and (
            not args.out
            or (STUDY.resolve() in args.out.resolve().parents)
            or args.out.resolve() == STUDY.resolve()
        ):
            parser.error("Use an explicit scratch output for partial runs outside study/")
        pack_study(
            args.source or HERE / ".demo/transfer/runs",
            args.out or STUDY / "results",
            args.reviews,
            partial=args.partial,
        )


if __name__ == "__main__":
    main()
