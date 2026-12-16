"""Fresh fifteen-minute runs with a non-interactive five-minute file checkpoint."""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import shutil
import stat
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path

from retail import experiment, grade, plan, probe
from retail.runtime import harness, trial

HERE = Path(__file__).resolve().parent
LIMIT = 900
MARK = 300
PARENT = "f3013a154fe5a31d284c19a022679f4e989e1e4f46398fd8ec26e4b2c064b858"
FILES = (".git", ".venv", "__pycache__", "logs", "*.log")
SKIP = shutil.ignore_patterns(*FILES)


def registration():
    short, pin = trial.checked()
    if pin != PARENT or short["budgetSeconds"] != MARK:
        raise ValueError("The original five-minute registration changed")
    return {
        **short,
        "parentPlanSha256": pin,
        "budgetSeconds": LIMIT,
        "checkpointSeconds": MARK,
        "extension": {
            f: grade.digest(HERE / f) for f in ("long_trial.py", "time_budget.md")
        },
    }


def checked():
    f = HERE / "long_plan.json"
    frozen = plan.read(f)
    if registration() != frozen:
        raise ValueError("The fifteen-minute registration changed")
    return frozen, grade.digest(f)


def inventory(root, *, content=False):
    """Fingerprint regular data without following symbolic links."""
    result = {}

    def walk(directory):
        names = [p.name for p in directory.iterdir()]
        for name in sorted(names if content else set(names) - SKIP(directory, names)):
            f = directory / name
            info = f.lstat()
            key = str(f.relative_to(root))
            if stat.S_ISLNK(info.st_mode):
                if content:
                    result[key] = "link:" + os.readlink(f)
                    continue
                raise ValueError("Symbolic link in snapshot")
            if stat.S_ISDIR(info.st_mode):
                walk(f)
            elif stat.S_ISREG(info.st_mode):
                result[key] = (
                    grade.digest(f)
                    if content
                    else (info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
                )
            else:
                raise ValueError("Unexpected file type")

    walk(root)
    return result


def tree_hash(root):
    return plan.sha(
        json.dumps(
            inventory(root, content=True), sort_keys=True, separators=(",", ":")
        ).encode()
    )


def capture(workspace, folder, cancel, observed, mark=MARK):
    """Observe from outside the agent. Do not pause it, query its live DB or grade it."""
    req = folder / "request.json"
    try:
        while not req.exists():
            if cancel.wait(0.02):
                return
        started = datetime.fromisoformat(plan.read(req)["start"]).timestamp()
        if cancel.wait(max(0, started + mark - time.time())):
            return
        dest = folder / "checkpoint" / "project"
        a = time.time() - started
        before = inventory(workspace)
        shutil.copytree(workspace, dest, symlinks=True, ignore=SKIP)
        after = inventory(workspace)
        b = time.time() - started
        observed.update(start=round(a, 4), end=round(b, 4))
        if before != after:
            observed["mode"] = "changing"
        elif not (mark - 0.05 <= a <= b <= mark + 1):
            observed["mode"] = "late"
        else:
            observed.update(mode="snapshot", sha256=tree_hash(dest))
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        observed["mode"] = "unavailable"


def launch(folder, slot, digest, local):
    arm = slot["arm"]
    with (
        trial.temporary_build() as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
    ):
        work = Path(tmp) / "workspace"
        staged = experiment.stage(work, slot["panel"])
        mounted = {}
        if arm in trial.SKILLS:
            file = work / trial.MOUNT
            file.parent.mkdir(parents=True)
            shutil.copyfile(trial.SKILLS[arm], file)
            staged[trial.MOUNT] = grade.digest(file)
            mounted["dbt-duckdb"] = trial.MOUNT
        experiment.write(folder / "receipt.json", staged)
        observed = {"mode": "unavailable"}
        cancel = threading.Event()
        worker = threading.Thread(target=capture, args=(work, folder, cancel, observed))
        worker.start()
        try:
            info = harness.invoke(
                folder,
                work,
                Path(client),
                trial.MODELS[arm],
                trial.prompt(arm),
                mounted,
                LIMIT,
                local,
            )
        finally:
            cancel.set()
            worker.join()
        if info["elapsed"] <= MARK:
            observed = {"mode": "finished"}
        shutil.copytree(work, folder / "project", symlinks=True, ignore=SKIP)
        experiment.write(
            folder / "submission.json",
            {
                "slot": slot,
                "planSha256": digest,
                "receiptSha256": grade.digest(folder / "receipt.json"),
                "projectSha256": tree_hash(folder / "project"),
                "checkpoint": observed,
                **info,
            },
        )


def verify(folder, slot, sig):
    record = trial.verify(folder, slot, sig)
    if record["projectSha256"] != tree_hash(folder / "project"):
        raise ValueError("Changed submission")
    obs = record["checkpoint"]
    mode = obs["mode"]
    if mode not in {"finished", "snapshot", "changing", "late", "unavailable"}:
        raise ValueError("Unknown observation type")
    if (mode == "finished") != (record["elapsed"] <= MARK):
        raise ValueError("Mismatched finish time")
    if mode == "snapshot":
        if not (MARK - 0.05 <= obs["start"] <= obs["end"] <= MARK + 1):
            raise ValueError("Snapshot outside its window")
        if tree_hash(folder / "checkpoint" / "project") != obs["sha256"]:
            raise ValueError("Changed checkpoint")
    return record


def verify_grades(folder, record):
    final = plan.read(folder / "run.json")
    saved = plan.read(folder / "five.json")
    if {k: v for k, v in final.items() if k != "verdict"} != record:
        raise ValueError("Run differs from submission")
    if saved["checkpoint"] != record["checkpoint"]:
        raise ValueError("Observation differs from submission")
    earlier = saved["verdict"]
    mode = record["checkpoint"]["mode"]
    if mode == "finished" and earlier != final["verdict"]:
        raise ValueError("Changed early finish")
    if (mode in ("snapshot", "finished")) != (earlier is not None):
        raise ValueError("Inconsistent checkpoint grade")
    for verdict in [final["verdict"]] + ([] if earlier is None else [earlier]):
        if not isinstance(verdict.get("pass"), bool):
            raise TypeError("Missing grade")
    hashes = {f: grade.digest(folder / f) for f in ("run.json", "five.json")}
    if (folder / "grades.json").exists() and hashes != plan.read(
        folder / "grades.json"
    ):
        raise ValueError("Changed grade files")
    return hashes


def check_submissions(folder, slot, sig, challenge):
    record = verify(folder, slot, sig)
    src = plan.HERE / "data" / slot["panel"]
    receipt = plan.read(folder / "receipt.json")

    def score(directory):
        return grade.grade(directory / "project", src, receipt, directory, challenge)

    # No feedback or grading while the agent is working. The secondary
    # observation cannot change the primary outcome or trigger another run.
    if not (folder / "run.json").exists():
        experiment.write(folder / "run.json", {**record, "verdict": score(folder)})
    final = plan.read(folder / "run.json")
    if {k: v for k, v in final.items() if k != "verdict"} != record:
        raise ValueError("Run differs from submission")
    path = folder / "five.json"
    mode = record["checkpoint"]["mode"]
    if not path.exists():
        verdict = None
        if mode == "finished":
            verdict = final["verdict"]
        elif mode == "snapshot":
            verdict = score(folder / "checkpoint")
        experiment.write(path, {"checkpoint": record["checkpoint"], "verdict": verdict})
    hashes = verify_grades(folder, record)
    if not (folder / "grades.json").exists():
        experiment.write(folder / "grades.json", hashes)
    return record


def execute(root):
    root = root.resolve()
    root.mkdir(exist_ok=True, parents=True)
    with (root / "run.lock").open("w") as lock, tempfile.TemporaryDirectory() as temp:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        design, sig = checked()
        challenge = Path(temp) / "probe"
        probe.make(challenge)
        with harness.engine() as local:
            settings = trial.setup(local)
            if settings["planSha256"] != PARENT:
                raise ValueError("Unexpected baseline")
            settings.update(
                planSha256=sig,
                parentPlanSha256=PARENT,
                budgetSeconds=LIMIT,
                checkpointSeconds=MARK,
            )
            path = root / "setup.json"
            if path.exists() and plan.read(path) != settings:
                raise RuntimeError("Client or model settings changed")
            if not path.exists():
                experiment.write(path, settings)
            print(experiment.timestamp(), "Starting extended pilot", sig, flush=True)
            for slot in design["slots"]:
                folder = root / "runs" / slot["id"]
                if checked()[1] != sig:
                    raise RuntimeError("Changed plan")
                if (folder / "grades.json").exists():
                    verify_grades(folder, verify(folder, slot, sig))
                    continue
                tag = f"{slot['sequence']}/16"
                print(experiment.timestamp(), "Start", tag, slot["id"], flush=True)
                if not (folder / "submission.json").exists():
                    folder.mkdir(parents=True, exist_ok=False)
                    launch(folder, slot, sig, local)
                record = check_submissions(folder, slot, sig, challenge)
                print(
                    experiment.timestamp(),
                    "Recorded",
                    tag,
                    record["elapsed"],
                    "s",
                    record["commands"],
                    "commands",
                    record["checkpoint"]["mode"],
                    flush=True,
                )
            print(experiment.timestamp(), "Complete", sig, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path)
    args = parser.parse_args()
    if args.run:
        execute(args.run)
    else:
        print(checked()[1])
