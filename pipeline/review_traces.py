"""Review completed Taxi tool calls without exposing the treatment or verifier outcomes."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "distill"))
import quail_bridge  # noqa: E402

SCHEMA = "taxi-command-review-v1"
CATEGORIES = (
    "inputs",
    "dbt",
    "quarantine",
    "metrics",
    "exports",
    "analyst",
    "execution",
    "coverage",
)
INSTRUCTION = (
    "Review one Taxi dbt tool trace. Each anchor identifies one completed shell command. "
    "An anchor ending in NONE indicates no recorded commands. Only cite it if all are empty. "
    "Mentions are hints, not proof of execution. A command with no recorded exit is unknown. "
    "Choose one specific check or improvement grounded in the visible evidence. "
    "Prioritize data risks over unrelated git errors. The contract calls for five serving "
    "tables, one Parquet file per table, raw rows equal valid plus quarantined rows, "
    "first applicable rejection reason, and three deterministic Analyst queries. "
    "Do not give a verdict or infer the author. Return only one JSON object. "
    'Use "anchor" copied exactly from the list, "category" chosen from '
    + ", ".join(CATEGORIES)
    + ', and "recommendation" with one concrete test or fix in 8 to 35 words.'
)


def query(retry=False):
    instruction = INSTRUCTION
    if retry:
        instruction += (
            ' Copy an existing anchor as a string. Use exactly the three keys "anchor", '
            '"category", "recommendation". No markdown or extra text.'
        )
    return (
        "SELECT t.row_key, AI.MAP(t.document, '"
        + instruction.replace("'", "''")
        + "', 144) AS note FROM traces t WHERE t.reviewable"
    )


# A closed vocabulary prevents paths, prompts, arbitrary output and account details
# from entering a review, even when a command prints a receipt or a skill file.
MENTIONS = {
    "list or read files": r"\b(?:ls|cat|head|find|rg|sed)\b",
    "requirements": r"analyst-requirement|product-contract|review-rubric",
    "tool versions": r"--version\b",
    "raw trips": r"taxi_trips\.parquet|read_parquet\s*\(",
    "zone lookup": r"taxi_zones\.csv|read_csv",
    "schema inspection": r"\b(?:describe|pragma table_info|show tables)\b",
    "dbt configuration": r"dbt_project\.yml|profiles\.yml",
    "dbt build": r"\bdbt\s+build\b",
    "dbt run": r"\bdbt\s+run\b",
    "dbt test": r"\bdbt\s+test\b|\btests/|data_tests:",
    "dbt diagnostics": r"\bdbt\s+(?:debug|parse|compile)\b|run_results\.json",
    "DuckDB": r"\bduckdb\b",
    "trip facts": r"\btrip_facts\b",
    "quarantine": r"\bquarantined_trips\b|\bdata_quality_summary\b",
    "competing rejection reasons": r"\binvalid_duration\b.*\bnegative_fare\b",
    "zone joins": r"\b(?:left|inner|outer)\s+join\b",
    "revenue": r"\btotal_revenue\b|\bfare_amount\b.*\btip_amount\b",
    "hourly zone metrics": r"\bhourly_zone_metrics\b",
    "daily route metrics": r"\bdaily_route_metrics\b",
    "row counts": r"\bcount\s*\(",
    "Parquet export": r"\bcopy\s*\(|\bexports/|\bto_parquet\b|format\s+parquet|export_\w+\.",
    "Analyst queries": r"analyst-questions\.sql|busiest_pickup_hours|slowest_daily_routes",
    "ordering": r"\border\s+by\b",
    "assertion": r"\bassert\b|except\s+all\b",
}
SIGNALS = {
    "dbt started": r"Running with dbt=",
    "dbt completion summary": r"Done\.\s+PASS=\d+\s+WARN=\d+\s+ERROR=\d+",
    "dbt reports errors": r"\bERROR=[1-9]\d*\b|Compilation Error|Database Error in model",
    "SQL diagnostic": r"\b(?:Binder|Catalog|Parser|Conversion|Constraint) Error:",
    "missing file or command": r"no such file or directory|command not found|file not found",
    "not a git repository": r"fatal: not a git repository",
    "Python traceback": r"Traceback \(most recent call last\)",
}


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def matches(text, vocabulary):
    return [label for label, pattern in vocabulary.items() if re.search(pattern, text, re.I | re.S)]


def project(path):
    record = json.loads((path / "run.json").read_text(encoding="utf-8"))
    run_id = record["run_id"]
    if record.get("schema_version") != 1 or not re.fullmatch(r"[a-zA-Z0-9._-]{1,160}", run_id):
        raise ValueError("Expected a version 1 Taxi run and a simple run_id.")
    rows = []
    for number, attempt in enumerate(record["attempts"], 1):
        events = path / attempt["events_file"]
        if attempt["attempt"] != number or events.resolve().parent != path.resolve():
            raise ValueError(f"{run_id} has an invalid attempt number or event path.")
        if events.suffix != ".jsonl" or events.is_symlink():
            raise ValueError(f"{run_id} needs a local JSONL file for each attempt.")
        ordinal = 0
        with events.open(encoding="utf-8") as source:
            for line in source:
                if not line.strip():
                    continue
                event = json.loads(line)
                item = event.get("item")
                if not (
                    event.get("type") == "item.completed"
                    and isinstance(item, dict)
                    and item.get("type") == "command_execution"
                ):
                    continue
                code = item.get("exit_code")
                if code is not None and (type(code) is not int or not -255 <= code <= 255):
                    raise ValueError(f"{run_id} has an invalid command exit code.")
                command = item.get("command") or ""
                output = item.get("aggregated_output") or ""
                if re.search(r"verifier-findings|\.verification\.json", command, re.I):
                    output = ""
                rows.append(
                    {
                        "anchor": f"A{number}C{ordinal}",
                        "attempt": number,
                        "command": ordinal,
                        "exit": code,
                        "mentions": matches(command, MENTIONS),
                        "signals": matches(output, SIGNALS),
                    }
                )
                ordinal += 1
        if not ordinal:
            rows.append(
                {
                    "anchor": f"A{number}NONE",
                    "attempt": number,
                    "command": None,
                    "exit": None,
                    "mentions": [],
                    "signals": ["no completed command"],
                }
            )
    if not rows:
        raise ValueError(f"{run_id} has no attempts.")
    return run_id, rows


def discover(paths):
    selected = {}
    seen = set()
    for path in paths:
        manifests = (
            [path / "run.json"]
            if (path / "run.json").is_file()
            else sorted(path.glob("*/run.json"))
        )
        if not manifests:
            raise ValueError(f"No completed Taxi runs under {path}.")
        for manifest in manifests:
            if manifest.resolve() in seen:
                continue
            seen.add(manifest.resolve())
            run_id, rows = project(manifest.parent)
            if run_id in selected:
                raise ValueError(f"Different folders share run_id {run_id}.")
            selected[run_id] = rows
    return selected


def parse_note(text, rows):
    text = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", text.strip(), flags=re.I)
    note = json.loads(text)
    if not isinstance(note, dict) or set(note) != {"anchor", "category", "recommendation"}:
        raise ValueError("Expected one anchored recommendation.")
    if not all(isinstance(value, str) for value in note.values()):
        raise ValueError("Expected string values.")
    point = next((r for r in rows if r["anchor"] == note["anchor"].strip().upper()), None)
    if point is None or (point["command"] is None and any(r["command"] is not None for r in rows)):
        raise ValueError("The cited command is not in this trace.")
    category = note["category"].lower().strip()
    advice = " ".join(note["recommendation"].split())
    if category not in CATEGORIES or not 5 <= len(advice.split()) <= 60 or len(advice) > 450:
        raise ValueError("Expected a known category and a concise check.")
    if re.search(r"<\||</?think|/Users/|/home/|https?://|\b(?:Qwen\w*|Sol|Codex)\b", advice, re.I):
        raise ValueError("Unexpected identity or markup in the recommendation.")
    return {
        "anchor": point["anchor"],
        "attempt": point["attempt"],
        "command": point["command"],
        "category": category,
        "recommendation": advice,
    }


def review_one(rows, model):
    # The row key is local to this query. AI.MAP only receives the document.
    table = [{"row_key": "0", "reviewable": True, "document": canonical(rows)}]
    rejected = []
    for retry in (False, True):
        notes, audit = quail_bridge.review(table, model=model, sql=query(retry))
        try:
            note = parse_note(notes["0"], rows)
        except ValueError:
            rejected.append({"response_sha256": digest(notes["0"]), "requests": audit["requests"]})
            continue
        return {**note, "audit": {**audit, "rejected": rejected}}
    return {"rejected": rejected}


def checkpoint(path, book):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as dest:
        try:
            json.dump(book, dest, indent=2, ensure_ascii=False, allow_nan=False)
            dest.write("\n")
            dest.close()
            os.replace(dest.name, path)
        finally:
            Path(dest.name).unlink(missing_ok=True)


def validate_rows(rows):
    number, ordinal = 0, 0
    for row in rows:
        if set(row) != {"anchor", "attempt", "command", "exit", "mentions", "signals"}:
            raise ValueError("Unexpected projection keys.")
        if type(row["attempt"]) is not int or row["attempt"] < 1:
            raise ValueError("Invalid attempt number.")
        if row["exit"] is not None and (
            type(row["exit"]) is not int or not -255 <= row["exit"] <= 255
        ):
            raise ValueError("Invalid exit code.")
        if row["attempt"] == number + 1:
            number += 1
            ordinal = 0
        if row["attempt"] != number or not number or ordinal is None:
            raise ValueError("Invalid attempt sequence.")
        if row["command"] is None:
            if (
                ordinal
                or row["anchor"] != f"A{number}NONE"
                or row["signals"] != ["no completed command"]
                or row["mentions"]
                or row["exit"] is not None
            ):
                raise ValueError("Invalid empty-attempt marker.")
            ordinal = None
        else:
            if (
                type(row["command"]) is not int
                or row["command"] != ordinal
                or row["anchor"] != f"A{number}C{ordinal}"
            ):
                raise ValueError("Invalid command sequence.")
            if set(row["mentions"]) - MENTIONS.keys() or set(row["signals"]) - SIGNALS.keys():
                raise ValueError("Unknown observation in review.")
            ordinal += 1


def verify(book, sources, *, complete=True):
    if book.get("schema") != SCHEMA or not isinstance(book.get("reviews"), dict):
        raise ValueError("Expected a Taxi review file. Choose a different --out for a new review.")
    reviews = book["reviews"]
    if complete and (not reviews or sources.keys() - reviews.keys()):
        raise ValueError("The review file does not cover every supplied run.")
    for run_id, entry in reviews.items():
        rows = entry["projection"]
        validate_rows(rows)
        if (
            not rows
            or entry["projection_sha256"] != digest(rows)
            or sources.get(run_id, rows) != rows
        ):
            raise ValueError(f"Projection changed for {run_id}. Use a new --out.")
        if entry["status"] == "pending" and not complete:
            continue
        if entry["status"] != "reviewed":
            raise ValueError(f"{run_id} still needs a review.")
        audit = entry["audit"]
        note = parse_note(
            canonical({k: entry[k] for k in ("anchor", "category", "recommendation")}), rows
        )
        if (
            any(entry[k] != value for k, value in note.items())
            or audit["requests"] != 1
            or audit["backend"] != "splash"
            or audit["quail_revision"] != quail_bridge.LOCK["quail"]
            or audit["protocol"] != quail_bridge.LOCK["wire"]
            or audit["server_model"] != book["model"]
            or audit["query"] != query(bool(audit["rejected"]))
            or entry["review_sha256"] != digest([run_id, entry["projection_sha256"], note, audit])
        ):
            raise ValueError(f"Inconsistent review for {run_id}.")


def run(paths, output, *, model=quail_bridge.MODEL, check=False, project_only=False):
    sources = discover(paths)
    if not sources and not check:
        raise ValueError("Supply a runs directory or individual run folders.")
    book = {"schema": SCHEMA, "model": model, "reviews": {}}
    if output.exists() or check:
        book = json.loads(output.read_text(encoding="utf-8"))
        verify(book, sources, complete=check)
        if not check and book["model"] != model:
            raise ValueError("The reviewer changed. Choose a new --out.")
    reviews = book["reviews"]
    if check:
        print(f"Verified {len(reviews)} reviews, including {len(sources)} source comparisons.")
        return
    for run_id, rows in sources.items():
        reviews.setdefault(
            run_id, {"status": "pending", "projection": rows, "projection_sha256": digest(rows)}
        )
    checkpoint(output, book)
    if project_only:
        print(f"Projected {len(sources)} traces. No model requests.")
        return
    for run_id, rows in sources.items():
        entry = reviews[run_id]
        if entry["status"] == "reviewed":
            continue
        result = review_one(rows, model)
        if "rejected" in result:
            entry.setdefault("prior_rejections", []).extend(result["rejected"])
            checkpoint(output, book)
            print(f"{run_id}  pending after two invalid responses", flush=True)
            continue
        entry.update(result, status="reviewed")
        note = {key: value for key, value in result.items() if key != "audit"}
        entry["review_sha256"] = digest([run_id, entry["projection_sha256"], note, entry["audit"]])
        verify(book, sources, complete=False)
        checkpoint(output, book)
        print(f"{run_id}  {entry['anchor']}  {entry['category']}", flush=True)
    missing = [key for key in sources if reviews[key]["status"] != "reviewed"]
    if missing:
        raise ValueError(
            f"{len(missing)} selected traces still need review. Resume with --out {output}."
        )
    print(f"Reviewed all {len(sources)} selected traces. Saved {output}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="*", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--model", default=quail_bridge.MODEL)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--project-only", action="store_true")
    mode.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    try:
        run(
            args.paths,
            args.out,
            model=args.model,
            check=args.verify,
            project_only=args.project_only,
        )
    except (ImportError, KeyError, TypeError, ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
