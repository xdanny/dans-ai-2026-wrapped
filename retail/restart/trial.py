"""Run one pre-registered 32-attempt comparison on fresh, disjoint invoices."""

from __future__ import annotations

import argparse
import fcntl
import itertools
import json
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from datetime import datetime
from pathlib import Path

from codex_taxi_distillation_demo.workspace import stage_candidate_toolchain

from native import runtime
from retail import experiment, grade, plan
from retail.incremental import grader
from retail.restart import client as isolated
from retail.restart import grading, inputs, journal
from retail.runtime import harness, long_trial
from retail.runtime.trial import temporary_build

HERE = Path(__file__).resolve().parent
REGISTRATION = HERE / "plan.json"
ARMS = ("alone", "base", "augmented", "sol")
TASKS = {"single": inputs.SINGLE, "incremental": inputs.INCREMENTAL}
MODELS = {arm: plan.SOL if arm == "sol" else plan.QWEN for arm in ARMS}
EFFORT = {arm: harness.effort_for(m) for arm, m in MODELS.items()}
MOUNT = ".agents/skills/dbt-duckdb/SKILL.md"
SKILLS = {arm: HERE / arm / "dbt-duckdb/SKILL.md" for arm in ("base", "augmented")}
LIMIT = 900
PREFIX = "Invoke $dbt-duckdb.\n\n"
TOKENS = {"base": 344, "augmented": 593}
BODY = {"base": 311, "augmented": 560}
CLIENT = "codex-cli 0.177.4"


def prompt(task, arm):
    if task not in TASKS or arm not in ARMS:
        raise ValueError("Invalid task or condition")
    return (PREFIX if arm in SKILLS else "") + (
        HERE / "brief" / task / "request.txt"
    ).read_text()


def schedule():
    # A balanced four-condition crossover for each task. Reverse every panel
    # on the second pass. Interleave tasks and avoid back-to-back conditions.
    orders = {
        "single": [
            ("augmented", "sol", "alone", "base"),
            ("alone", "augmented", "base", "sol"),
        ],
        "incremental": [
            ("alone", "base", "augmented", "sol"),
            ("augmented", "alone", "sol", "base"),
        ],
    }
    slots = []
    for rep, index in ((1, 0), (1, 1), (2, 1), (2, 0)):
        for task, panels in TASKS.items():
            panel = panels[index]
            order = orders[task][index]
            for pos, arm in enumerate(order if rep == 1 else order[::-1], 1):
                slots.append(
                    {
                        "sequence": len(slots) + 1,
                        "task": task,
                        "panel": panel,
                        "arm": arm,
                        "rep": rep,
                        "position": pos,
                        "id": f"{rep}-{panel}-{arm}",
                    }
                )
    if len({s["id"] for s in slots}) != 32 or any(
        a["arm"] == b["arm"] for a, b in itertools.pairwise(slots)
    ):
        raise ValueError("Duplicate attempt or adjacent repetition")
    for task in TASKS:
        rows = [s for s in slots if s["task"] == task]
        positions = Counter((s["arm"], s["position"]) for s in rows)
        pairs = Counter(
            (p["arm"], s["arm"])
            for p, s in itertools.pairwise(rows)
            if s["position"] != 1
        )
        if len(positions) != 16 or len(pairs) != 12 or set(pairs.values()) != {1}:
            raise ValueError("Unbalanced conditions")
    return slots


def files():
    roots = [
        HERE / f
        for f in (
            "brief",
            "base",
            "augmented",
            "data",
            "updates",
            "trace-extraction",
            "omit.json",
            "decisions.json",
            "client.py",
            "journal.py",
            "test_launch.py",
            "inputs.py",
            "inputs.json",
            "grading.py",
            "preflight.py",
            "preflight.json",
            "protocol.md",
            "lineage.mjs",
            "trial.py",
            "test_trial.py",
            "test_inputs.py",
            "test_grading.py",
            "__init__.py",
        )
    ]
    roots += [
        plan.HERE / f
        for f in (
            "plan.py",
            "grade.py",
            "oracle.py",
            "experiment.py",
            "probe.py",
            "inputs.py",
            "runtime/harness.py",
            "runtime/long_trial.py",
            "runtime/trial.py",
            "runtime/teachers.json",
            "runtime/check_additions.py",
            "incremental/grader.py",
            "incremental/oracle.py",
            "incremental/inputs.py",
            "incremental/test_oracle.py",
            "incremental/test_trial.py",
            "solution",
            "incremental/solution",
        )
    ]
    roots += [
        plan.PROJECT / f for f in plan.EXTERNAL if not f.startswith("pipeline/study/")
    ]
    roots += [
        plan.PROJECT / "pipeline/.codex/skills" / f / "SKILL.md"
        for f in ("dbt-data-product", "duckdb-analysis")
    ]
    paths = []
    for path in roots:
        if path.is_dir():
            paths.extend(
                p
                for p in path.rglob("*")
                if p.is_file()
                and not p.name.startswith(".")
                and "__pycache__" not in p.parts
            )
        else:
            paths.append(path)
    if any(f.is_symlink() for f in paths):
        raise ValueError("Registration requires ordinary files")
    return {
        f.relative_to(plan.PROJECT).as_posix(): grade.digest(f) for f in sorted(paths)
    }


def registration():
    lineage = json.loads(subprocess.check_output(["node", str(HERE / "lineage.mjs")]))
    return dict(
        study="taxi-transfer-v2",
        primary=["augmented", "base"],
        arms=list(ARMS),
        panels={k: list(v) for k, v in TASKS.items()},
        models=MODELS,
        effort=EFFORT,
        context=harness.CONTEXT,
        autoCompact=harness.COMPACT,
        budgetSeconds=LIMIT,
        rebuildSeconds=60,
        mount=MOUNT,
        prefix=PREFIX,
        skillTokens=TOKENS,
        bodyTokens=BODY,
        **lineage,
        requestHashes={
            task: {a: plan.sha(prompt(task, a).encode()) for a in ARMS}
            for task in TASKS
        },
        files=files(),
        slots=schedule(),
    )


def checked():
    frozen = plan.read(REGISTRATION)
    if frozen != registration():
        raise ValueError("The December registration changed")
    return frozen, grade.digest(REGISTRATION)


def check_tokens():
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(str(runtime.assembly() / "tokenizer/tokenizer.json"))
    for arm, path in SKILLS.items():
        s = path.read_text()
        body = s.split("---\n\n", 1)[1]
        if [len(tok.encode(v, add_special_tokens=False).ids) for v in (s, body)] != [
            TOKENS[arm],
            BODY[arm],
        ]:
            raise ValueError("Unexpected token count for " + arm)


def setup(local, sha):
    check_tokens()
    models = runtime.get("/v1/models", local["TAXI_API_KEY"])["data"]
    if not any(
        m["id"] == plan.QWEN and m.get("context_length") == harness.CONTEXT
        for m in models
    ):
        raise ValueError("Local model or context differs from plan")
    client = subprocess.check_output(
        [experiment.cli.resolve_codex_executable(), "--version"], text=True
    ).strip()
    if client != CLIENT or runtime.LOCK["version"] != "1.8.0":
        raise ValueError("Changed Codex or Splash version")
    return {
        "planSha256": sha,
        "models": MODELS,
        "effort": EFFORT,
        "tokens": TOKENS,
        "bodyTokens": BODY,
        "context": harness.CONTEXT,
        "autoCompact": harness.COMPACT,
        "codex": client,
        "splash": runtime.LOCK["version"],
        "budgetSeconds": LIMIT,
    }


def stage(work, slot):
    task, arm, panel = slot["task"], slot["arm"], slot["panel"]
    if panel not in TASKS[task] or arm not in ARMS:
        raise ValueError("Unexpected assignment")
    work.mkdir()
    grading.install_input(panel, 0, work)
    shutil.copytree(HERE / "brief" / task, work / "brief")
    stage_candidate_toolchain(work)
    mounted = {}
    if arm in SKILLS:
        file = work / MOUNT
        file.parent.mkdir(parents=True)
        shutil.copyfile(SKILLS[arm], file)
        mounted["dbt-duckdb"] = MOUNT
    receipt = {
        p.relative_to(work).as_posix(): grade.digest(p)
        for p in sorted(work.rglob("*"))
        if p.is_file()
    }
    return receipt, mounted


def launch(folder, slot, sha, local):
    with (
        temporary_build() as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
    ):
        work = Path(tmp) / "workspace"
        receipt, mounted = stage(work, slot)
        experiment.write(folder / "receipt.json", receipt)
        arm = slot["arm"]
        info = isolated.invoke(
            folder,
            work,
            Path(client),
            MODELS[arm],
            prompt(slot["task"], arm),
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
                "requestSha256": grade.digest(folder / "request.json"),
                "scopeFlags": journal.scope_flags(folder / "events.jsonl"),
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
        or r["promptSha256"] != plan.sha(prompt(slot["task"], arm).encode())
        or r["start"] != request["start"]
        or request["promptSha256"] != r["promptSha256"]
        or r["elapsed"] <= 0
        or (r["exit"] == 124 and r["elapsed"] < LIMIT)
        or r["elapsed"] > LIMIT + 10
        or (datetime.fromisoformat(r["finish"]) <= datetime.fromisoformat(r["start"]))
    ):
        raise ValueError("Unexpected slot, prompt, registration, or elapsed time")
    for key, name in (
        ("events", "events.jsonl"),
        ("request", "request.json"),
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
    if request["initialFiles"] != (["auth.json"] if arm == "sol" else []):
        raise ValueError("Unexpected client configuration")
    if r["scopeFlags"] != journal.scope_flags(folder / "events.jsonl"):
        raise ValueError("Changed command audit")
    args = request["command"]
    required = (
        "--ephemeral",
        "--ignore-user-config",
        'web_search="disabled"',
        "features.multi_agent=false",
        "model_context_window=500000",
        "model_auto_compact_token_limit=425000",
        "model_reasoning_effort=" + json.dumps(harness.effort_for(MODELS[arm])),
    )
    if (
        not all(args.count(arg) == 1 for arg in required)
        or args[args.index("--model") + 1] != MODELS[arm]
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
            "available": sorted([*isolated.SYSTEM_SKILLS, *mount]),
        }
    )
    if observed is not None:
        streams = observed.pop("streams")
        if (
            not streams
            or streams[0]["status"] != 200
            or not all(set(s) <= {"status", "error"} for s in streams)
        ):
            raise ValueError("Missing or invalid Splash stream records")
    if observed != expected:
        raise ValueError("Skill activation did not match the assignment")
    return r


def collect(root):
    design, sha = checked()
    (root / "runs").mkdir(exist_ok=True)
    sealed, opened = journal.check(root, design["slots"], sha)
    if opened:
        raise ValueError("An interrupted launch needs review before continuing")
    if {p.name for p in (root / "runs").iterdir()} != {
        s["id"] for s in design["slots"][:sealed]
    }:
        raise ValueError("Workspace and launch journal disagree")
    with harness.engine() as local:
        settings = setup(local, sha)
        if (root / "setup.json").exists() and plan.read(
            root / "setup.json"
        ) != settings:
            raise ValueError("Runtime changed while resuming")
        experiment.write(root / "setup.json", settings)
        for slot in design["slots"]:
            if checked()[1] != sha:
                raise ValueError("Changed registration")
            folder = root / "runs" / slot["id"]
            tag = f"{slot['sequence']}/32"
            if not (folder / "submission.json").exists():
                journal.append(root, slot, "start", sha)
                folder.mkdir(exist_ok=False)
                print(experiment.timestamp(), "Start", tag, slot["id"], flush=True)
                launch(folder, slot, sha, local)
                r = verify(folder, slot, sha)
                journal.append(
                    root, slot, "sealed", grade.digest(folder / "submission.json")
                )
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
    complete(root)
    print(experiment.timestamp(), "Complete", sha, flush=True)


def complete(root):
    design, sha = checked()
    if plan.read(root / "setup.json")["planSha256"] != sha:
        raise ValueError("Wrong registration")
    if journal.check(root, design["slots"], sha) != (len(design["slots"]), False):
        raise ValueError("Incomplete launch log. No grades.")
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


def accepted(task, v):
    if v.get("intact") is not True:
        return False
    if task == "incremental":
        return grader.accepted(v)
    return bool(
        v["intact"]
        and v["submitted"]["pass"]
        and v["exports"]["pass"]
        and v["clean"]["pass"]
    )


def score(root):
    # All 32 submissions are required. No partial grades or retry after failures.
    rows = complete(root)
    if any(record["scopeFlags"]["hidden"] for _, record in rows):
        raise ValueError(
            "Possible access to hidden study files. Suspend grading for audit."
        )
    for folder, record in rows:
        path = folder / "run.json"
        if not path.exists():
            verdict = grading.assess(
                folder / "project",
                record["slot"]["panel"],
                plan.read(folder / "receipt.json"),
                folder,
            )
            experiment.write(path, {**record, "verdict": verdict})
        run = plan.read(path)
        v = run.pop("verdict")
        if run != record or v["pass"] is not accepted(record["slot"]["task"], v):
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
    opts = cli.add_mutually_exclusive_group()
    opts.add_argument("--freeze", action="store_true")
    opts.add_argument("--run", type=Path)
    opts.add_argument("--grade", type=Path)
    opts.add_argument("--retire-empty", type=Path)
    args = cli.parse_args()
    if args.freeze:
        if REGISTRATION.exists():
            raise FileExistsError("A registration already exists")
        from retail.restart import preflight

        inputs.check()
        preflight.verify()
        check_tokens()
        subprocess.run(
            [
                sys.executable,
                "-B",
                "-m",
                "unittest",
                "retail.restart.test_trial",
                "retail.restart.test_launch",
            ],
            check=True,
        )
        experiment.write(REGISTRATION, registration())
        print(checked()[1])
    elif args.run or args.grade or args.retire_empty:
        root = (args.run or args.grade or args.retire_empty).resolve()
        root.mkdir(exist_ok=True, parents=True, mode=0o700)
        with (root / "run.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.retire_empty:
                design, sha = checked()
                journal.retire(root, design["slots"], sha)
            else:
                (collect if args.run else score)(root)
    else:
        print(checked()[1])
