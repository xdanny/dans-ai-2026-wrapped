"""Check which questions and queries the saved review covers without model access."""

import argparse
import json
from pathlib import Path

from . import LOCK, SQL, TOPICS, documents_hash, project


def verify(data):
    rows = project(data)
    audit = data["quail"]
    requests = sum(r["reviewable"] for r in rows)
    teachers = sum(r["condition"] == "teacher" for r in data["runs"])
    checks = {
        "query": SQL,
        "backend": "splash",
        "quail_revision": LOCK["quail"],
        "protocol": LOCK["wire"],
        "requests": requests,
        "documents_sha256": documents_hash(rows),
        "teachers_excluded": teachers,
        "missing_answers": len(rows) - requests - teachers,
    }
    for key, expected in checks.items():
        if audit.get(key) != expected:
            raise ValueError(f"Review metadata differs at {key}.")
    for run, row in zip(data["runs"], rows):
        if run["condition"] == "teacher":
            continue
        allowed = (*TOPICS, "other") if row["reviewable"] else ("no answer",)
        if run.get("tag") not in allowed or not run.get("analysis", "").strip():
            raise ValueError(f"Missing review at row {row['row_key']}.")
    return requests


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    try:
        count = verify(json.loads(args.file.read_text(encoding="utf-8")))
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))
    print(f"Review metadata matches {count} task and SQL pairs.")


if __name__ == "__main__":
    main()
