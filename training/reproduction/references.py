"""Execute all 1,007 CoSQL dev references on the pinned original SQLite databases.

The counts describe the answer keys in this copy of CoSQL. Nothing is generated,
no result rows are retained, and none of the historical model scores change.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import zipfile
from collections import defaultdict
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read(name):
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def checked(archive, member, expected):
    info = archive.getinfo("cosql_dataset/" + member)
    if info.file_size > 110_000_000:
        raise ValueError(f"Unexpected size of {member}")
    raw = archive.read(info)
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f"Unexpected SHA-256 for {member}")
    return raw


def clean(text):
    """Match the historical tokenization cleanup for the SELECT-only dev set."""
    sql = text.strip().split(";", 1)[0].strip()
    if not sql.upper().startswith("SELECT "):
        raise ValueError("This audit expects the original SELECT-only development split.")
    return sql.replace("> =", ">=").replace("< =", "<=").replace("! =", "!=").replace("= =", "==")


def digest(rows):
    return hashlib.sha256(
        json.dumps(rows, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def measure(archive):
    entries = defaultdict(list)
    source = read("inputs.json")["raw"]
    receipts = read("verified.json")["endpoint_rosters"]
    dev = "sql_state_tracking/cosql_dev.json"
    records = json.loads(checked(archive, dev, source[dev]))
    stats = {}
    for panel, split in [
        ("reference", "cosql_dev_clean_holdout_v1"),
        ("proxy", "cosql_dev_100_proxy_seen_v1"),
    ]:
        manifest = read("source/data/splits/" + split + ".json")
        settings = manifest["selection"]
        identities = []
        for i in range(settings["start_inclusive"], settings["end_exclusive"]):
            db = records[i]["database_id"]
            uid = f"cosql_dev:{i:04d}:{db}"
            for turn, row in enumerate(records[i]["interaction"]):
                identities.append((split, manifest["role"], uid, db, turn, row["query"]))
                entries[db].append((panel, uid, turn, clean(row["query"])))
        if digest(identities) != receipts[panel]["references_sha256"]:
            raise ValueError("Reference identity check failed")
        stats[panel] = {"turns": len(identities), "executed": 0, "empty": 0, "failures": []}

    pins = read("dev_databases.json")
    if set(entries) != set(pins):
        raise ValueError("Unexpected database roster")
    for db, items in sorted(entries.items()):
        member = f"database/{db}/{db}.sqlite"
        with closing(sqlite3.connect(":memory:")) as conn:
            conn.deserialize(checked(archive, member, pins[db]))
            conn.execute("PRAGMA query_only=ON")
            conn.execute("PRAGMA trusted_schema=OFF")
            for panel, uid, turn, statement in items:
                budget = iter(range(20_000))
                conn.set_progress_handler(lambda budget=budget: next(budget, None) is None, 10_000)
                try:
                    n = sum(1 for _ in conn.execute(statement))
                    stats[panel]["executed"] += 1
                    stats[panel]["empty"] += int(n == 0)
                except sqlite3.Error as exc:
                    # Never serialize raw database values in codec errors.
                    if "decode to UTF-8" in str(exc):
                        kind = "utf8_decode"
                    elif "syntax error" in str(exc):
                        kind = "sqlite_syntax"
                    else:
                        raise
                    stats[panel]["failures"].append({"row": uid, "turn_index": turn, "kind": kind})
    return {"sqlite_version": sqlite3.sqlite_version, "databases": len(pins), "panels": stats}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    args = parser.parse_args()
    with zipfile.ZipFile(args.archive) as z:
        print(json.dumps(measure(z), indent=2))


if __name__ == "__main__":
    main()
