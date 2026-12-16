"""Run the smaller, paired study using the existing plan and unchanged grader."""

from __future__ import annotations

import argparse
import fcntl
import json
from pathlib import Path
import subprocess
import tempfile

from retail.plan import ARMS, checked, read, sha

PLAN = "17d6ef54de7b27745ebc959620e0f50fda7b7ac394722837a6f9881b7a642b4d"


def selected():
    design, sig = checked()
    if sig != PLAN:
        raise ValueError("Wrong original schedule")
    # Define the subset from the committed order, never from scores or timing.
    panels = list(dict.fromkeys(r["panel"] for r in design["slots"][:32]))
    slots = [r for r in design["slots"] if r["panel"] in panels]
    if len(panels) != 8 or len(slots) != 64:
        raise ValueError("Expected eight matched files")
    for panel in panels:
        group = [r for r in slots if r["panel"] == panel]
        if [(r["rep"], r["position"]) for r in group] != [
            (n, k) for n in (1, 2) for k in range(1, 5)
        ]:
            raise ValueError("Incomplete block")
        order = [r["arm"] for r in group]
        if set(order[:4]) != set(ARMS) or order[:4] != order[:3:-1]:
            raise ValueError("Incorrect condition order")
    selection = {"planSha256": sig, "slots": slots}
    digest = sha(json.dumps(selection, sort_keys=True, separators=(",", ":")).encode())
    return selection, digest


def run(root):
    # Reuse the same configuration, saved submissions and execution path.
    from retail import experiment as runner
    from retail import probe

    root = root.resolve()
    root.mkdir(exist_ok=True, parents=True)
    with (root / "run.lock").open("w") as lock, tempfile.TemporaryDirectory() as temp:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        design, sig = checked()
        selection, digest = selected()
        setup = {
            "planSha256": sig,
            "codex": subprocess.check_output(
                [runner.cli.resolve_codex_executable(), "--version"], text=True
            ).strip(),
            "tokens": runner.check_tokens(),
            "models": design["models"],
        }
        for file, value in [("setup.json", setup), ("pilot.json", selection)]:
            config = root / file
            if config.exists() and read(config) != value:
                raise RuntimeError("Configuration changed in " + file)
            if not config.exists():
                runner.write(config, value)
        challenge = Path(temp) / "probe"
        probe.make(challenge)
        print(runner.timestamp(), "Running pilot", digest, flush=True)
        for i, slot in enumerate(selection["slots"], 1):
            complete = root / "runs" / slot["id"] / "run.json"
            if complete.exists():
                record = read(complete)
                if record["planSha256"] != sig or record["slot"] != slot:
                    raise RuntimeError("Stale result")
                continue
            if selected()[1] != digest:
                raise RuntimeError("Source changed during run")
            mark = f"{i}/64"
            print(runner.timestamp(), "Start", mark, slot["id"], flush=True)
            result = runner.run_slot(slot, root, sig, challenge)
            print(runner.timestamp(), "Recorded", mark, result["elapsed"],
                  "s", result["commands"], "commands", flush=True)
        print(runner.timestamp(), "Complete", digest, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, help="Local output directory for real model runs")
    args = parser.parse_args()
    if args.run is not None:
        run(args.run)
    else:
        subset, digest = selected()
        print(len(subset["slots"]), "slots, pilot SHA-256", digest)
        print("Files in first-run order:", *[s["panel"] for s in subset["slots"][:32:4]])
