"""Generate and run the prospective, matched dbt transfer study. No implicit model calls."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import hashlib
import itertools
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

import recheck
from codex_taxi_distillation_demo.codex_runner import invoke_codex, now, resolve_codex_executable
from codex_taxi_distillation_demo.domain import read_json, sha256_file, write_json
from codex_taxi_distillation_demo.splash_client import MODEL
from codex_taxi_distillation_demo.tlc import verify
from codex_taxi_distillation_demo.verify import verify_candidate
from codex_taxi_distillation_demo.workspace import (
    BASE_SKILLS,
    build_prompt,
    prepare_run_workspace,
    repair_prompt,
)

HERE = Path(__file__).parent.resolve()
STUDY = HERE / "study"
HELDOUT = STUDY / "heldout"
PLAN = STUDY / "schedule.json"
CONDITIONS = ("standard", "general", "trace")
BUDGETS = (300, 120)
SEED = 26001215
TAIL = """
Work only in this directory. Keep all files recorded in workspace-receipt.json unchanged,
including README.md and .gitignore. Network access is unavailable. Use the installed tools.
After a successful build, exports, and analyst SQL checks, finish with one short sentence.
Do not repeat checks that already succeeded.
"""


def digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def intervention(condition: str) -> Path | None:
    if condition not in CONDITIONS:
        raise ValueError(f"Unknown condition {condition!r}")
    if condition == "standard":
        return None
    return STUDY / "interventions" / condition


def request(condition: str, repair: bool = False) -> str:
    extra = intervention(condition)
    intro = (
        repair_prompt(Path("verifier-findings-1.json"))
        if repair
        else build_prompt(use_distilled_skill=bool(extra))
    )
    suffix = ""
    if extra:
        suffix = (
            "\nThe full text of the additional project skill follows.\n\n"
            + (extra / "SKILL.md").read_text()
        )
    return intro + TAIL + suffix


def schedule() -> list[dict]:
    rng = random.Random(SEED)
    by_input = {}
    for service in ("green", "yellow"):
        orders = list(itertools.permutations(CONDITIONS)) * 2
        rng.shuffle(orders)
        for month, order in enumerate(orders, 1):
            by_input[f"{service}-2025-{month:02}"] = order
    slots = []
    for rep in (1, 2):
        ids = list(by_input)
        rng.shuffle(ids)
        for dataset in ids:
            order = by_input[dataset]
            if rep == 2:
                order = order[::-1]
            for position, condition in enumerate(order, 1):
                slots.append(
                    {
                        "id": f"{rep}-{dataset}-{condition}",
                        "number": len(slots) + 1,
                        "dataset": dataset,
                        "condition": condition,
                        "rep": rep,
                        "position": position,
                    }
                )
    return slots


def registration() -> dict:
    src = HERE / "src" / "codex_taxi_distillation_demo"
    files = [
        STUDY / "PROTOCOL.md",
        STUDY / "input-check.json",
        HELDOUT / "manifest.json",
        *sorted(HELDOUT.glob("*/dataset-manifest.json")),
        STUDY / "teaching" / "skill-validation.json",
        *sorted((HERE / "contracts").glob("*")),
        HERE / "uv.lock",
        HERE / "pyproject.toml",
        src / "verify.py",
        src / "tlc.py",
        src / "codex_runner.py",
        HERE / "transfer.py",
        HERE / "recheck.py",
        HERE.parent / "native/lock.json",
        HERE.parent / "native/runtime.py",
        src / "splash_client.py",
        src / "workspace.py",
        *(HERE / ".codex" / "skills" / s / "SKILL.md" for s in BASE_SKILLS),
        *(STUDY / "interventions" / s / "SKILL.md" for s in CONDITIONS[1:]),
        *sorted((STUDY / "teaching" / "taxi-data-product-delivery").rglob("*")),
    ]
    return {
        "version": 1,
        "model": MODEL,
        "seed": SEED,
        "budgetSeconds": list(BUDGETS),
        "inputs": {
            p.relative_to(HERE.parent).as_posix(): sha256_file(p) for p in files if p.is_file()
        },
        "prompts": {c: [digest(request(c, False)), digest(request(c, True))] for c in CONDITIONS},
        "slots": schedule(),
    }


def checked_plan() -> dict:
    stored = read_json(PLAN)
    if stored["design"] != registration():
        raise ValueError("Frozen experiment changed. Refusing to combine cohorts.")
    verify(HELDOUT)
    return stored["design"]


def stage(workspace: Path, slot: dict) -> dict:
    result = prepare_run_workspace(
        workspace,
        root=HERE,
        dataset=HELDOUT / slot["dataset"],
        distilled_skill=intervention(slot["condition"]),
    )
    files = result["files"]
    registered = read_json(HELDOUT / "manifest.json")["datasets"]
    frozen = next(d for d in registered if d["id"] == slot["dataset"])
    for filename, meta in frozen["files"].items():
        if files["input/" + filename] != meta["sha256"]:
            raise ValueError("Staged content differs from frozen input.")
    if read_json(workspace / "input/dataset-manifest.json")["files"] != frozen["files"]:
        raise ValueError("Unexpected staged data manifest.")
    allowed = {"taxi_trips.parquet", "taxi_zones.csv", "dataset-manifest.json"}
    if set(p.name for p in (workspace / "input").iterdir()) != allowed:
        raise ValueError("Unexpected student input")
    for path in (workspace / ".codex" / "skills").rglob("*"):
        if path.is_file() and path.name != "SKILL.md":
            raise ValueError("Unregistered attachment in study")
    if len(files) < 10 or (workspace / "serving.duckdb").exists():
        raise ValueError("Expected an empty new product workspace")
    return result


def responses(events: Path) -> int:
    count = 0
    for line in events.read_text().splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if event.get("type") == "item.completed" and event.get("item", {}).get("type") in (
            "agent_message",
            "command_execution",
            "file_change",
            "todo_list",
        ):
            count += 1
    return count


def snapshot(source: Path, target: Path) -> None:
    if target.exists():
        raise FileExistsError(target)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".saving-") as temp:
        copy = Path(temp) / "snapshot"
        shutil.copytree(
            source, copy, symlinks=True, ignore=shutil.ignore_patterns(".venv", "logs", "*.log")
        )
        if any(p.is_symlink() for p in copy.rglob("*")):
            raise RuntimeError("Unexpected symlink in candidate workspace.")
        copy.rename(target)


def restore(source: Path, workspace: Path) -> None:
    shutil.rmtree(workspace)
    shutil.copytree(source, workspace)
    (workspace / "target/partial_parse.msgpack").unlink(missing_ok=True)


def quarantine_interruption(folder: Path, stem: str) -> None:
    leftovers = list(folder.glob(f"{stem}.*"))
    if not leftovers:
        return
    archive = folder.parent.parent / "interruptions" / (folder.name + "-" + uuid.uuid4().hex)
    archive.mkdir(parents=True)
    for artifact in leftovers:
        artifact.rename(archive / artifact.name)


async def submit(slot: dict, folder: Path, workspace: Path, number: int) -> dict:
    stem = f"attempt-{number}"
    marker = folder / f"{stem}.agent.json"
    delivered = folder / f"{stem}.workspace"
    if marker.is_file() and delivered.is_dir():
        restore(delivered, workspace)
        return read_json(marker)
    if marker.is_file():
        prior = read_json(marker)
        transient = Path(prior["temporaryPath"])
        if (
            transient.name == "workspace"
            and transient.parent.name.startswith("taxi-build-")
            and transient.is_dir()
        ):
            snapshot(transient, delivered)
            restore(delivered, workspace)
            return prior
        raise RuntimeError(f"Delivery was interrupted while saving {stem}. Inspect {marker}.")
    quarantine_interruption(folder, stem)
    events = folder / f"{stem}.events.jsonl"
    instructions = request(slot["condition"], number == 2)
    seconds = BUDGETS[number - 1]
    with (
        (folder / f"{stem}.console.log").open("w") as log,
        contextlib.redirect_stdout(log),
        contextlib.redirect_stderr(log),
    ):
        code, elapsed, usage = await invoke_codex(
            prompt=instructions,
            model=MODEL,
            provider="splash",
            workspace=workspace,
            events_file=events,
            stderr_file=folder / f"{stem}.stderr.log",
            final_message_file=folder / f"{stem}.final.md",
            budget=seconds,
        )
    if not responses(events) and not usage.output_tokens:
        raise RuntimeError(
            f"No response in {slot['id']} {stem}. Inspect the private logs before resuming."
        )
    info = {
        "attempt": number,
        "exit_code": code,
        "elapsed_seconds": round(elapsed, 4),
        "events_file": events.name,
        "usage": asdict(usage),
        "budget": seconds,
        "promptSha256": digest(instructions),
        "workspace_snapshot": delivered.name,
        "timeout": code == 124,
        "temporaryPath": str(workspace),
    }
    write_json(marker, info)
    snapshot(workspace, delivered)
    return info


def grade(folder: Path, workspace: Path, info: dict, expected_hash: str) -> dict:
    stem = f"attempt-{info['attempt']}"
    receipt = folder / "input-receipt.json"
    if sha256_file(receipt) != expected_hash:
        raise ValueError("Changed external receipt")
    verify_file = folder / f"{stem}.verification.json"
    product = folder / info["workspace_snapshot"]
    safe_env = {
        "PATH": os.pathsep.join((str(Path(sys.executable).parent), "/usr/bin", "/bin")),
        "LANG": "en_US.UTF-8",
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
        "DBT_PARTIAL_PARSE": "false",
    }
    with tempfile.TemporaryDirectory() as home:
        safe_env.update(HOME=home, TMPDIR=home)
        with patch.dict(os.environ, safe_env, clear=True):
            original = verify_candidate(workspace, output=verify_file, expected_receipt=receipt)
            audit = recheck.check_candidate(product, rebuild=True, receipt=receipt)
    write_json(folder / f"{stem}.audit.json", audit)
    internal = product / "workspace-receipt.json"
    receipt_ok = internal.is_file() and sha256_file(internal) == expected_hash
    result = {k: v for k, v in info.items() if k != "temporaryPath"}
    result.update(
        verification_file=verify_file.name,
        accepted=bool(original["accepted"]),
        independent=audit["pass"],
        receiptIntact=receipt_ok,
        findings=[f["name"] for f in original["findings"] if not f["pass"]],
    )
    if not result["accepted"] and info["attempt"] == 1:
        if not receipt_ok:
            original["findings"].append(
                {"name": "workspace-receipt.json must be unchanged", "pass": False}
            )
        write_json(workspace / "verifier-findings-1.json", original)
        if not (folder / "repair-input").exists():
            snapshot(workspace, folder / "repair-input")
    write_json(folder / f"{stem}.result.json", result)
    return result


async def run_slot(slot: dict, folder: Path, signature: str) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    if (folder / "run.json").exists():
        raise FileExistsError(folder / "run.json")
    start = folder / "started.json"
    if not start.exists():
        write_json(
            start,
            {
                "schema_version": 1,
                "run_id": slot["id"],
                "slot": slot,
                "model": MODEL,
                "provider": "splash",
                "started_at": now(),
                "scheduleSha256": signature,
                "attempts": [],
            },
        )
    record = read_json(start)
    if record["slot"] != slot or record["scheduleSha256"] != signature:
        raise ValueError("Mismatched partial submission")
    # Keep an interrupted workspace available for copying if a save fails.
    parent = Path(tempfile.mkdtemp(prefix="taxi-build-"))
    workspace = parent / "workspace"
    receipt = stage(workspace, slot)
    external = folder / "input-receipt.json"
    if not external.is_file():
        shutil.copy2(workspace / "workspace-receipt.json", external)
    if read_json(external) != receipt:
        raise ValueError("Receipt drift on resume")
    record["input_receipt_sha256"] = sha256_file(external)
    record["selected_skills"] = receipt["selectedSkills"]
    for number in range(1, len(BUDGETS) + 1):
        saved = folder / f"attempt-{number}.result.json"
        if saved.is_file():
            item = read_json(saved)
        else:
            if number == 2:
                restore(folder / "repair-input", workspace)
            agent = await submit(slot, folder, workspace, number)
            item = grade(folder, workspace, agent, record["input_receipt_sha256"])
        record["attempts"].append(item)
        if item["accepted"]:
            break
    record["finished_at"] = now()
    record["accepted"] = record["attempts"][-1]["accepted"]
    write_json(folder / "run.json", record)
    shutil.rmtree(parent, ignore_errors=True)
    return record


def check_runtime(output: Path, signature: str) -> None:
    codex = resolve_codex_executable()
    if not os.environ.get("WRAPPED_SPLASH") or not os.environ.get("TAXI_API_KEY"):
        raise RuntimeError("Run via native/runtime.py agent.")
    if not codex:
        raise FileNotFoundError("Install Codex to run live builds")
    version = subprocess.check_output([codex, "--version"], text=True).strip()
    identity = {
        "codex": version,
        "endpoint": "http://127.0.0.1:8317/v1",
        "scheduleSha256": signature,
        "model": MODEL,
    }
    file = output / "identity.json"
    if file.exists() and read_json(file) != identity:
        raise ValueError("Client or design changed since last run. Use a new folder.")
    write_json(file, identity)


async def execute(output: Path, limit: int | None) -> None:
    import fcntl

    plan = checked_plan()
    signature = sha256_file(PLAN)
    output = output.resolve()
    output.mkdir(exist_ok=True, parents=True)
    os.environ["DBT_SEND_ANONYMOUS_USAGE_STATS"] = "false"
    with (output / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check_runtime(output, signature)
        count = 0
        for slot in plan["slots"]:
            if limit is not None and count >= limit:
                break
            if sha256_file(PLAN) != signature or plan != registration():
                raise RuntimeError("Frozen inputs changed during execution")
            folder = output / "runs" / slot["id"]
            if (folder / "run.json").is_file():
                saved = read_json(folder / "run.json")
                if saved["slot"] != slot or saved["scheduleSha256"] != signature:
                    raise RuntimeError("Conflicting output. Choose a new directory.")
                continue
            print(f"{now()} START {slot['number']}/{len(plan['slots'])} {slot['id']}", flush=True)
            before = time.monotonic()
            result = await run_slot(slot, folder, signature)
            flags = [(a["accepted"], a["independent"], a["exit_code"]) for a in result["attempts"]]
            print(
                f"{now()} DONE  {slot['id']}  {time.monotonic() - before:.1f}s  {flags}", flush=True
            )
            count += 1


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("command", choices=["freeze", "verify", "run"])
    cli.add_argument("--out", type=Path, default=HERE / ".demo" / "transfer")
    cli.add_argument("--limit", type=int, help="Maximum number of NEW slots to run")
    args = cli.parse_args()
    if args.command == "freeze":
        if PLAN.exists():
            cli.error("Frozen schedule already exists.")
        write_json(PLAN, {"registeredAt": now(), "design": registration()})
    if args.command == "run":
        if args.limit is not None and args.limit < 1:
            cli.error("Choose a positive limit")
        asyncio.run(execute(args.out, args.limit))
    else:
        plan = checked_plan()
        print(len(plan["slots"]), "slots, schedule", sha256_file(PLAN))


if __name__ == "__main__":
    main()
