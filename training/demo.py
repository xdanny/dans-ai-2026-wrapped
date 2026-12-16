#!/usr/bin/env python3
"""Replay recordings, run isolated SQLite, verify releases or query an existing local model."""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from lab.audit import replay, verify
from lab.checkpoints import PROFILES, verify_brief_manifests, verify_weights
from lab.live import CODE_MODEL, SQL_MODELS, LocalModel, live_code, live_sql
from lab.readout import new_path, write_readout
from lab.sql import DATABASES, original_database, query


def parser():
    top = argparse.ArgumentParser(description=__doc__)
    subs = top.add_subparsers(dest="action", required=True)
    audit = subs.add_parser(
        "verify", help="Re-execute recorded SQL and audit data, counts and source pins"
    )
    play = subs.add_parser("replay", help="Run stored SQL on the included in-memory data")
    play.add_argument("case", choices=("swimming", "pets", "repair"))
    sql = subs.add_parser("query", help="Try one read-only SQLite statement")
    sql.add_argument("database", choices=DATABASES)
    sql.add_argument("statement", help="Quote the full SELECT or WITH statement")
    weights = subs.add_parser("weights", help="Compare local adapter files to historical SHA-256")
    weights.add_argument("profile", choices=PROFILES)
    weights.add_argument("directory", type=Path)
    manifests = subs.add_parser(
        "brief-inputs", help="Verify recovered June train and eval manifests"
    )
    manifests.add_argument("directory", type=Path)
    live = subs.add_parser(
        "live-sql", help="Ask a local model. Carries the model's own SQL forward"
    )
    live.add_argument("case", choices=("swimming", "pets", "repair"))
    live.add_argument("--arm", choices=SQL_MODELS, default="base")
    for cmd in (live, sql, play, audit):
        cmd.add_argument(
            "--archive",
            type=Path,
            help="Use verified original tables from the CoSQL ZIP for swimming or pets",
        )
    live.add_argument(
        "--prompt",
        choices=("recovery", "schema", "value", "roles"),
        help="For the seeded repair case only. Default is the shared adapter prompt.",
    )
    code = subs.add_parser("live-code", help="Try a new arithmetic task against a local code model")
    for cmd, port in [(live, 18135), (code, 18142)]:
        cmd.add_argument(
            "--html", type=Path, help="Present the local response in a new self-contained HTML file"
        )
        cmd.add_argument("--port", type=int, default=port, help=f"127.0.0.1 port, default {port}")
        cmd.add_argument(
            "--model", help="Exact name listed by /v1/models, if different from default"
        )
        cmd.add_argument(
            "--timeout", type=float, default=180, help="Per-request timeout in seconds"
        )
    return top


def main():
    args = parser().parse_args()
    if args.action == "verify":
        return verify(archive=args.archive)
    if args.action == "brief-inputs":
        return verify_brief_manifests(args.directory)
    if args.action == "weights":
        return verify_weights(args.profile, args.directory)
    if args.action == "replay":
        return replay(args.case, archive=args.archive)
    if args.action == "query":
        return query(
            args.database, args.statement, image=original_database(args.database, args.archive)
        )
    if args.html:
        new_path(args.html)
    if args.action == "live-sql":
        client = LocalModel(args.port, args.model or SQL_MODELS[args.arm], args.timeout)
        response = live_sql(client, args.case, args.arm, prompt=args.prompt, archive=args.archive)
    else:
        response = live_code(LocalModel(args.port, args.model or CODE_MODEL, args.timeout))
    if args.html:
        write_readout(response, args.html)
    return response


if __name__ == "__main__":
    try:
        # JSON escapes terminal control characters in arbitrary model text.
        print(json.dumps(main(), indent=2, ensure_ascii=False, allow_nan=False))
    except (ValueError, KeyError, OSError, sqlite3.Error) as exc:
        sys.exit(json.dumps({"error": str(exc)}))
