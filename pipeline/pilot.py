"""Run one synthetic build outside the transfer study via native/runtime.py agent."""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from pathlib import Path
from unittest.mock import patch

import transfer
from codex_taxi_distillation_demo.workspace import prepare_run_workspace


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=transfer.HERE / ".demo/new-pilot")
    args = parser.parse_args()
    output = args.out.resolve()
    if output.exists():
        parser.error("Use a new --out directory to preserve the earlier pilot.")
    if not os.getenv("WRAPPED_SPLASH") or not os.getenv("TAXI_API_KEY"):
        parser.error("Start via python3 native/runtime.py agent.")
    os.chdir(transfer.HERE)
    os.environ["PATH"] = str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"]
    os.environ["DBT_SEND_ANONYMOUS_USAGE_STATS"] = "false"
    slot = {
        "id": "synthetic-smoke",
        "dataset": "original-synthetic",
        "condition": "standard",
        "rep": 0,
    }

    def stage(workspace, _slot):
        return prepare_run_workspace(workspace, root=transfer.HERE)

    with patch.object(transfer, "stage", stage):
        result = asyncio.run(transfer.run_slot(slot, output, "engineering-smoke-only"))
    for entry in result["attempts"]:
        print(
            f"Attempt {entry['attempt']} took {entry['elapsed_seconds']:.2f} seconds. "
            f"Accepted {entry['accepted']}, independent check {entry['independent']}."
        )
    print(output / "run.json")
    return 0 if result["accepted"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
