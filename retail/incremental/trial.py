"""Freeze and run the incremental study. Grade only after all 16 agents exit."""

import argparse
import fcntl
import json
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

from codex_taxi_distillation_demo.workspace import stage_candidate_toolchain

from retail import experiment, grade, plan
from retail.incremental import grader, inputs
from retail.runtime import harness, long_trial
from retail.runtime import trial as runtime

HERE = inputs.HERE
REGISTRATION = HERE / "plan.json"
BASELINE = "52da600300dce207f87d34ed24b3214f3f144b66f158c6464d0436035becfd60"
LIMIT = 900


def prompt(arm):
    if arm not in runtime.ARMS:
        raise ValueError(arm)
    return (runtime.PREFIX if arm in runtime.SKILLS else "") + (
        HERE / "brief/request.txt"
    ).read_text()


def schedule():
    # Reverse each panel on its second pass. Across the four blocks every
    # condition occupies each position once and precedes every other once.
    orders = (("sol", "skill", "general", "base"), ("general", "sol", "base", "skill"))
    slots = []
    for rep, index in ((1, 0), (1, 1), (2, 1), (2, 0)):
        panel = inputs.PANELS[index]
        order = orders[index] if rep == 1 else orders[index][::-1]
        for pos, arm in enumerate(order, 1):
            slots.append(
                {
                    "panel": panel,
                    "rep": rep,
                    "arm": arm,
                    "position": pos,
                    "id": f"{rep}-{panel}-{arm}",
                    "sequence": len(slots) + 1,
                }
            )
    return slots


def registration():
    initial, sha = long_trial.checked()
    if sha != BASELINE or initial["budgetSeconds"] != LIMIT:
        raise ValueError("Unexpected baseline")
    shared = (
        "models",
        "context",
        "autoCompact",
        "effort",
        "skillTokens",
        "bodyTokens",
        "skillSha256",
        "mount",
        "teacherEffort",
        "extractionInputSha256",
    )
    files = [
        HERE / name
        for name in (
            "trial.py",
            "inputs.py",
            "oracle.py",
            "grader.py",
            "preflight.py",
            "preflight.json",
            "protocol.md",
            "test_oracle.py",
            "test_trial.py",
        )
    ]
    for name in ("brief", "solution", "data"):
        files.extend(
            p
            for p in (HERE / name).rglob("*")
            if p.is_file() and not p.name.startswith(".")
        )
    return {
        **{k: initial[k] for k in shared},
        "sourcePlanSha256": sha,
        "budgetSeconds": LIMIT,
        "rebuildSeconds": 60,
        "primary": "intact inputs, submitted database and exports, four dbt builds, all tables and queries, unchanged repeat",
        "deliveryOrder": list(inputs.STEPS),
        "requestHashes": {arm: plan.sha(prompt(arm).encode()) for arm in runtime.ARMS},
        "files": {str(p.relative_to(HERE)): grade.digest(p) for p in sorted(files)},
        "slots": schedule(),
    }


def checked():
    design = plan.read(REGISTRATION)
    if design != registration():
        raise ValueError("Incremental task changed after registration")
    return design, grade.digest(REGISTRATION)


def stage(work, slot):
    work.mkdir()
    grader.install_input(slot["panel"], 0, work)
    shutil.copytree(HERE / "brief", work / "brief")
    stage_candidate_toolchain(work)
    arm = slot["arm"]
    mounted = {}
    if arm in runtime.SKILLS:
        file = work / runtime.MOUNT
        file.parent.mkdir(parents=True)
        shutil.copyfile(runtime.SKILLS[arm], file)
        mounted["dbt-duckdb"] = runtime.MOUNT
    receipt = {
        str(p.relative_to(work)): grade.digest(p)
        for p in sorted(work.rglob("*"))
        if p.is_file()
    }
    return receipt, mounted


def launch(folder, slot, sha, local):
    with (
        runtime.temporary_build() as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
    ):
        work = Path(tmp) / "workspace"
        receipt, mounted = stage(work, slot)
        experiment.write(folder / "receipt.json", receipt)
        arm = slot["arm"]
        info = harness.invoke(
            folder,
            work,
            Path(client),
            runtime.MODELS[arm],
            prompt(arm),
            mounted,
            LIMIT,
            local,
        )
        shutil.copytree(work, folder / "project", symlinks=True, ignore=long_trial.SKIP)
        experiment.write(
            folder / "submission.json",
            {
                "slot": slot,
                "planSha256": sha,
                "budgetSeconds": LIMIT,
                "receiptSha256": grade.digest(folder / "receipt.json"),
                "projectSha256": long_trial.tree_hash(folder / "project"),
                **info,
            },
        )


def verify(folder, slot, sha):
    arm = slot["arm"]
    r = plan.read(folder / "submission.json")
    request = plan.read(folder / "request.json")
    if (
        r["slot"] != slot
        or r["planSha256"] != sha
        or r["budgetSeconds"] != LIMIT
        or r["promptSha256"] != plan.sha(prompt(arm).encode())
        or r["start"] != request["start"]
        or request["promptSha256"] != r["promptSha256"]
        or r["elapsed"] <= 0
        or (r["exit"] == 124 and r["elapsed"] < LIMIT)
        or (datetime.fromisoformat(r["finish"]) <= datetime.fromisoformat(r["start"]))
    ):
        raise ValueError("Unexpected slot, prompt, registration, or elapsed time")
    for key, name in (
        ("events", "events.jsonl"),
        ("receipt", "receipt.json"),
        ("activation", "activation.json"),
    ):
        if r[key + "Sha256"] != grade.digest(folder / name):
            raise ValueError("Changed " + name)
    if r["projectSha256"] != long_trial.tree_hash(folder / "project"):
        raise ValueError("Project changed after submission")
    with tempfile.TemporaryDirectory() as tmp:
        receipt, mount = stage(Path(tmp) / "workspace", slot)
    if receipt != plan.read(folder / "receipt.json"):
        raise ValueError("Different staged files")
    args = request["command"]
    required = (
        "--ephemeral",
        "--ignore-user-config",
        'web_search="disabled"',
        "features.multi_agent=false",
        "model_context_window=500000",
        "model_auto_compact_token_limit=425000",
        "model_reasoning_effort=" + json.dumps(harness.effort_for(runtime.MODELS[arm])),
    )
    if (
        not all(args.count(arg) == 1 for arg in required)
        or args[args.index("--model") + 1] != runtime.MODELS[arm]
        or args[args.index("--sandbox") + 1] != "workspace-write"
        or args[args.index("--cd") + 1] != request["directory"]
    ):
        raise ValueError("Unexpected Codex settings")
    observed = plan.read(folder / "activation.json")
    expected = (
        None
        if arm == "sol"
        else {
            "model": plan.QWEN,
            "promptSha256": r["promptSha256"],
            "reasoning": "xhigh",
            "skills": {k: receipt[v] for k, v in mount.items()},
            "httpStatus": 200,
        }
    )
    if observed != expected:
        raise ValueError("Skill activation did not match the assignment")
    return r


def collect(root):
    design, sha = checked()
    (root / "runs").mkdir(exist_ok=True)
    with harness.engine() as local:
        setup = runtime.setup(local)
        if setup["codex"] != "codex-cli 0.177.4" or setup["splash"] != "1.8.0":
            raise ValueError("Runtime differs from study one")
        setup.update(planSha256=sha, budgetSeconds=LIMIT)
        if (root / "setup.json").exists() and plan.read(root / "setup.json") != setup:
            raise ValueError("Runtime changed while resuming")
        experiment.write(root / "setup.json", setup)
        for slot in design["slots"]:
            folder = root / "runs" / slot["id"]
            tag = f"{slot['sequence']}/16"
            if not (folder / "submission.json").exists():
                folder.mkdir(exist_ok=False)
                print(experiment.timestamp(), "Start", tag, slot["id"], flush=True)
                launch(folder, slot, sha, local)
                r = verify(folder, slot, sha)
                print(
                    experiment.timestamp(),
                    "Recorded",
                    tag,
                    r["elapsed"],
                    "s",
                    r["commands"],
                    "commands",
                    flush=True,
                )
            else:
                verify(folder, slot, sha)
    print(experiment.timestamp(), "Complete", sha, flush=True)


def complete(root):
    design, sha = checked()
    if plan.read(root / "setup.json")["planSha256"] != sha:
        raise ValueError("Wrong registration")
    folders = [root / "runs" / s["id"] for s in design["slots"]]
    if set(folders) != set((root / "runs").iterdir()) or not all(
        (p / "submission.json").is_file() for p in folders
    ):
        raise ValueError("Missing or unexpected launches. No grades.")
    previous = None
    used = set()
    rows = []
    for folder, s in zip(folders, design["slots"], strict=True):
        record = verify(folder, s, sha)
        req = plan.read(folder / "request.json")
        for key in ("directory", "client"):
            if req[key] in used:
                raise ValueError("Reused workspace")
            used.add(req[key])
        if previous and datetime.fromisoformat(req["start"]) < previous:
            raise ValueError("Overlap in timed runs")
        previous = datetime.fromisoformat(record["finish"])
        rows.append((folder, record))
    return rows


def score(root):
    # No partial grading. Previously saved results must be byte-for-byte intact.
    rows = complete(root)
    for folder, record in rows:
        path = folder / "run.json"
        if not path.exists():
            verdict = grader.assess(
                folder / "project",
                record["slot"]["panel"],
                plan.read(folder / "receipt.json"),
                folder,
            )
            experiment.write(path, {**record, "verdict": verdict})
        run = plan.read(path)
        v = run.pop("verdict")
        if run != record or v["pass"] is not grader.accepted(v):
            raise ValueError("Inconsistent grade")
        stamp = folder / "grades.json"
        pin = {"run.json": grade.digest(path)}
        if not stamp.exists():
            experiment.write(stamp, pin)
        if plan.read(stamp) != pin:
            raise ValueError("Archived grade changed")
        print(experiment.timestamp(), "Graded", record["slot"]["sequence"], flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    options = cli.add_mutually_exclusive_group()
    options.add_argument("--freeze", action="store_true")
    options.add_argument("--run", type=Path)
    options.add_argument("--grade", type=Path)
    args = cli.parse_args()
    if args.freeze:
        if REGISTRATION.exists():
            raise FileExistsError("A registration already exists")
        from retail.incremental.preflight import unit_checks

        report = plan.read(HERE / "preflight.json")
        if report["checks"] != unit_checks():
            raise ValueError("Missing or stale registration tests")
        for panel in inputs.PANELS:
            evaluation = report[panel]
            for step in inputs.STEPS:
                if evaluation["steps"][step].pop("tests") < 2:
                    raise ValueError("Insufficient dbt test coverage")
            if evaluation != inputs.attest(panel):
                raise ValueError("Different inputs than preflight")
        experiment.write(REGISTRATION, registration())
        print(checked()[1])
    elif args.run or args.grade:
        root = (args.run or args.grade).resolve()
        root.mkdir(exist_ok=True, parents=True)
        with (root / "run.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            (collect if args.run else score)(root)
    else:
        print(checked()[1])
