"""Build the small, read-only browser data files from verified material.

The teacher evidence and question are available before the study ends. The
student comparison is all-or-nothing. Project files, logs, private agent
messages and session identifiers are never copied into the browser directory.
"""
from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import re

from pipeline.evidence import ensure_public, excerpt, public_text, SENSITIVITY
from retail import analyze, distill, oracle
from retail.plan import checked, sha, read, HERE, PROJECT


def write(folder, name, data):
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    ensure_public(text, name)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(text + "\n")
    print(f"{name} · {len(text.encode()):,} bytes")


def history():
    data = PROJECT / "pipeline/study"
    clocks = read(data / "pilot/builds.json")
    hosted = read(PROJECT / "pipeline/timing/august.json")
    first = read(data / "results/summary.json")
    if not first["complete"] or not clocks["pilot"]["accepted"]:
        raise ValueError("Incomplete supporting experiment")
    return {
        "clocks": {
            "localAugust": clocks["archive"]["elapsedSeconds"],
            "localDecember": clocks["pilot"]["attempts"][0]["elapsed_seconds"],
            "withSetup": clocks["slotSeconds"],
            "terra": hosted["standard"]["elapsedSeconds"],
            "terraSkill": hosted["earlierTaxiSkill"]["elapsedSeconds"],
        },
        "first": {
            a: {k: v["first"][k] for k in ("n", "accepted", "independent", "disagreements")}
            for a, v in first["conditions"].items()
        },
    }


def study():
    plan, sig = checked()
    guide = read(HERE / "skill/derived.json")
    if distill.sha(distill.prompt()) != guide["inputSha256"]:
        raise ValueError("Different extraction input")
    if distill.check(guide) != (HERE / "skill/procedure.md").read_text():
        raise ValueError("Different skill")
    manifest = read(HERE / "data/manifest.json")
    hands = {r["id"]: r for r in read(distill.TRACES / "index.json")["runs"]}
    teachers = distill.teacher_records()
    for r in teachers:
        r["seconds"] = round(hands[r["run"]]["elapsedSeconds"], 2)
    if max(datetime.fromisoformat(r["startedAt"]) for r in hands.values()) >= min(
        datetime.fromisoformat(r["finishedAt"]) for r in hands.values()
    ):
        raise ValueError("The ten runs did not overlap")
    panels = {k: {i: v[i] for i in ("start", "end", "rows")}
              for k, v in sorted(manifest["panels"].items())}
    home = HERE / "data/2010-12-a"
    products = oracle.expected(*oracle.load(home))
    return {
        "plan": sig,
        "order": [s["id"] for s in plan["slots"]],
        "prompts": plan["requestHashes"],
        "models": plan["models"],
        "teachers": teachers,
        "steps": guide["steps"],
        "extraction": distill.INSTRUCTION.strip(),
        "procedure": (HERE / "skill/procedure.md").read_text(),
        "checklist": (HERE / "skill/general.md").read_text(),
        "request": (HERE / "brief/request.txt").read_text(),
        "assignment": (HERE / "brief/assignment.md").read_text(),
        "questions": oracle.QUERIES,
        "schema": read(HERE / "brief/tables.json"),
        "panels": panels,
        "cashbook": [[d.isoformat(), *s] for d, *s in products["cashbook"]],
        "taxi": history(),
    }


# A command is shown as untrusted text. Withhold an entire command on a
# possible host or credential match. Never splice a guessed replacement.
PRIVATE = re.compile(
    r"(?i)(?:\b(?:authorization|passwd|secret|hostname|private_key|credentials?|"
    r"git-credential|printenv|env|keychain|token|password)\b|\.codex/.*\.json|"
    r"\.lan\b|(?:ssh|https?|file)://|\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b|"
    r"[a-zA-Z0-9+/=_-]{90}|\.ssh/|\.env\b|BEGIN [A-Z ]+ KEY)"
)


def project(raw, timeout):
    events = []
    parser_marker = False
    for line, blob in enumerate(raw.split(b"\n"), 1):
        if not blob:
            continue
        try:
            event = json.loads(blob)
        except ValueError:
            if timeout:
                continue
            raise
        item = event.get("item", {})
        if event.get("type") != "item.completed" or item.get("type") != "command_execution":
            continue
        command, status = item["command"], item.get("exit_code")
        parser_marker |= status == 0 and "extract_statements" in command
        public = public_text(command)
        if PRIVATE.search(public) or SENSITIVITY.search(public):
            public = "[Command withheld during privacy review]"
            output = ""
            trimmed = True
        else:
            output, trimmed = excerpt(item.get("aggregated_output", ""))
            kept = [v for v in output.splitlines() if not PRIVATE.search(v)]
            trimmed = trimmed or len(kept) != len(output.splitlines())
            output = "\n".join(kept)
        entry = {"line": line, "exit": status, "command": public, "output": output}
        if trimmed:
            entry["excerpt"] = True
        events.append(entry)
    return events, parser_marker


def reconciles(root):
    # Literal marker only. Require all three expressions in one SQL test.
    tests = root / "tests"
    if tests.is_symlink() or not tests.is_dir():
        return False
    for f in tests.rglob("*.sql"):
        if (f.is_symlink() or not f.resolve().is_relative_to(root.resolve())
                or not f.is_file() or f.stat().st_size > 16_000_000):
            continue
        text = f.read_text(errors="replace").upper()
        if re.search(r"\bUNION\s+ALL\b", text) and len(re.findall(r"\bEXCEPT\s+ALL\b", text)) >= 2:
            return True
    return False


def report(v):
    """Keep grade observations. The underlying full row contents stay private."""
    if isinstance(v, dict):
        return {k: report(c) for k, c in v.items() if k not in ("fileSha256", "sha256")}
    if isinstance(v, list):
        return [report(c) for c in v]
    if v is not None and type(v) not in (str, bool, int):
        raise ValueError("Unexpected type in grade")
    return v


def extract(folder, r):
    raw = (folder / "events.jsonl").read_bytes()
    receipt = (folder / "receipt.json").read_bytes()
    if sha(raw) != r["eventsSha256"] or sha(receipt) != r["receiptSha256"]:
        raise ValueError("Run differs from the submitted bytes")
    submission = read(folder / "submission.json")
    if submission != {k: v for k, v in r.items() if k != "verdict"}:
        raise ValueError("Submission and result are inconsistent")
    actions, parser = project(raw, r["exit"] == 124)
    if len(actions) != r["commands"]:
        raise ValueError("Missing or repeated commands")
    result = {
        **r["slot"],
        "pass": r["verdict"]["pass"],
        "elapsed": r["elapsed"],
        "exit": r["exit"],
        "commands": r["commands"],
        "verdict": report(r["verdict"]),
        "parser": parser,
        "reconcile": reconciles(folder / "project"),
    }
    if "interruption" in r:
        # Never pass free-text incident notes through to a public page.
        if (result["id"], result["sequence"], result["exit"], len(actions)) != (
            "1-2011-01-a-base", 22, -15, 36
        ) or not r["interruption"].startswith("User pause."):
            raise ValueError("Unreviewed interruption in this submission")
        result["interruption"] = "manual_pause"
    return result, actions


def outcomes(source):
    rows = analyze.from_directory(source)
    summary = analyze.analyze(rows)
    setup = read(source / "setup.json")
    if setup["planSha256"] != summary["planSha256"] or setup["tokens"] != [515, 515]:
        raise ValueError("Unexpected run configuration")
    attempts, commands = [], {}
    for row in rows:
        key = row["slot"]["id"]
        attempt, actions = extract(source / "runs" / key, row)
        attempts.append(attempt)
        commands[key] = actions
    return {"setup": setup, "scores": summary, "runs": attempts}, commands


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--complete", type=Path, help="Local directory with finished runs")
    args = parser.parse_args()
    destination = args.destination
    source = study()
    if args.complete:
        attempts, commands = outcomes(args.complete)
        write(destination, "traces.json", commands)
        write(destination, "results.json", attempts)
    write(destination, "study.json", source)


if __name__ == "__main__":
    main()
