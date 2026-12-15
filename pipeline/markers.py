"""Exploratory text matches in first submissions. These never enter the grader.

Rules chosen after inspecting early runs. Count presence, not correctness or
causation. A completed command can contain quoted code or multiple operations.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ARMS = ("standard", "general", "trace")
RULES = ("parse", "ids", "receipt")
PARSE = re.compile(r"\.extract_statements\s*\(")
HASH = re.compile(r"\b(?:sha256(?:sum)?|shasum\s+-a\s+256)\b", re.I)
EXCEPT_ALL = re.compile(r"\bexcept\s+all\b", re.I)
UNION_ALL = re.compile(r"\bunion\s+all\b", re.I)
TRIP_ID = re.compile(r"\btrip_id\b", re.I)
SLOT = re.compile(r"[12]-(?:green|yellow)-2025-(?:0[1-9]|1[0-2])-(?:standard|general|trace)")


def first_matches(attempt: dict) -> dict:
    """Find the earliest matching command or lexically first matching SQL file."""
    found = {}
    for event in attempt["events"]:
        if type(event["exit"]) is not int or event["exit"] != 0:
            continue
        command = event["command"]
        location = {"line": event["line"]}
        if "analyst-questions.sql" in command and PARSE.search(command):
            found.setdefault("parse", location)
        if "workspace-receipt.json" in command and HASH.search(command):
            found.setdefault("receipt", location)
    for name, sql in sorted(attempt["files"].items()):
        path = Path(name)
        if path.suffix.lower() != ".sql" or "tests" not in path.parts[:-1]:
            continue
        if TRIP_ID.search(sql) and UNION_ALL.search(sql) and len(EXCEPT_ALL.findall(sql)) >= 2:
            found["ids"] = {"file": name}
            break
    return found


def calculate(base: Path, public: dict) -> dict:
    """Publish every match, including rejected products, in scheduled order."""
    groups = {arm: {"n": 0, **{key: [] for key in RULES}} for arm in ARMS}
    seen = set()
    for run in sorted(public["runs"], key=lambda r: r["slot"]["number"]):
        slot = run["slot"]
        uid, condition = run["run_id"], slot["condition"]
        if (
            not SLOT.fullmatch(uid)
            or uid in seen
            or uid != slot["id"]
            or not uid.endswith("-" + condition)
            or condition not in groups
        ):
            raise ValueError("Invalid or duplicate marker source")
        seen.add(uid)
        path = base / "traces" / (uid + ".json")
        if path.is_symlink() or not path.resolve().is_relative_to(base.resolve()):
            raise ValueError("Untrusted marker source")
        trace = json.loads(path.read_text(encoding="utf-8"))
        if trace["id"] != uid or not trace["attempts"] or trace["attempts"][0]["number"] != 1:
            raise ValueError("Missing or mismatched first submission")
        group = groups[condition]
        group["n"] += 1
        for rule, where in first_matches(trace["attempts"][0]).items():
            group[rule].append({"id": uid, **where})
    return {
        "schema": 1,
        "scheduleSha256": public["scheduleSha256"],
        "exploratory": True,
        "attempt": 1,
        "groups": groups,
    }
