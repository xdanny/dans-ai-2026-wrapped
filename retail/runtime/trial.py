"""Frozen 2 × 2 × 4 runtime skill experiment. No inline skill bodies."""

from __future__ import annotations

import argparse
import errno
import fcntl
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from native import runtime
from retail import experiment, grade, plan, probe
from retail.runtime import extract, harness

HERE = Path(__file__).parent.resolve()
ARMS = ("base", "skill", "general", "sol")
MODELS = {a: plan.SOL if a == "sol" else plan.QWEN for a in ARMS}
SKILLS = {
    a: HERE / kind / "dbt-duckdb/SKILL.md"
    for a, kind in (("skill", "distilled"), ("general", "general"))
}
MOUNT = ".agents/skills/dbt-duckdb/SKILL.md"
PREFIX = "Invoke $dbt-duckdb.\n\n"
PANELS = ("2011-03-b", "2011-08-b")
FILE_TOKENS, BODY_TOKENS = 554, 519


def prompt(arm):
    if arm not in ARMS:
        raise ValueError(arm)
    return (PREFIX if arm in SKILLS else "") + (
        plan.HERE / "brief/request.txt"
    ).read_text()


def registration():
    original, source = plan.checked()
    if source != "17d6ef54de7b27745ebc959620e0f50fda7b7ac394722837a6f9881b7a642b4d":
        raise ValueError("Unexpected original data or scorer")
    if tuple(s["panel"] for s in original["slots"][44:52:4]) != PANELS:
        raise ValueError("Expected the two next unused input files")
    slots = []
    for old in original["slots"]:
        if old["panel"] in PANELS:
            arm = "skill" if old["arm"] == "guide" else old["arm"]
            name = f"{old['rep']}-{old['panel']}-{arm}"
            slots.append({**old, "arm": arm, "id": name, "sequence": len(slots) + 1})
    if len(slots) != 16 or len({r["id"] for r in slots}) != 16:
        raise ValueError("Unexpected trial size")
    for panel in PANELS:
        subset = [s["arm"] for s in slots if s["panel"] == panel]
        if set(subset[:4]) != set(ARMS) or subset[:4] != subset[:3:-1]:
            raise ValueError("Unbalanced condition order")
    learned = plan.read(extract.DERIVED)
    if extract.render(extract.BUNDLE, learned) != SKILLS["skill"].read_text():
        raise ValueError("The distilled skill differs from the high-effort extraction")
    if not all(file.read_text().startswith(extract.HEAD) for file in SKILLS.values()):
        raise ValueError("Skill names or metadata differ")
    pins = [
        HERE / name
        for name in (
            "trial.py",
            "harness.py",
            "protocol.md",
            "teachers.py",
            "extract.py",
            "teachers.json",
            "derived.json",
            "review.py",
            "reviews.json",
        )
    ]
    return {
        "originalInputsAndGrader": source,
        "files": {p.name: grade.digest(p) for p in pins},
        "skillSha256": {a: grade.digest(f) for a, f in SKILLS.items()},
        "skillTokens": FILE_TOKENS,
        "bodyTokens": BODY_TOKENS,
        "teacherEffort": learned["effort"],
        "extractionInputSha256": learned["inputSha256"],
        "requestHashes": {a: plan.sha(prompt(a).encode()) for a in ARMS},
        "mount": MOUNT,
        "models": MODELS,
        "context": harness.CONTEXT,
        "autoCompact": harness.COMPACT,
        "effort": {a: harness.effort_for(model) for a, model in MODELS.items()},
        "budgetSeconds": plan.BUDGET,
        "slots": slots,
    }


def checked():
    path = HERE / "plan.json"
    frozen = plan.read(path)
    if frozen != registration():
        raise ValueError("The runtime experiment changed after registration")
    return frozen, grade.digest(path)


def setup(local):
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(str(runtime.assembly() / "tokenizer/tokenizer.json"))
    counts = [
        len(tok.encode(f.read_text(), add_special_tokens=False).ids)
        for f in SKILLS.values()
    ]
    bodies = [
        len(
            tok.encode(
                f.read_text().removeprefix(extract.HEAD), add_special_tokens=False
            ).ids
        )
        for f in SKILLS.values()
    ]
    if counts != [FILE_TOKENS] * 2 or bodies != [BODY_TOKENS] * 2:
        raise ValueError("Unexpected skill token counts")
    models = runtime.get("/v1/models", local["TAXI_API_KEY"])["data"]
    if not any(
        m["id"] == plan.QWEN and m.get("context_length") == harness.CONTEXT
        for m in models
    ):
        raise ValueError("Local model or context does not match the trial")
    design, sig = checked()
    return {
        "planSha256": sig,
        "tokens": counts,
        "bodyTokens": bodies,
        "models": MODELS,
        "context": design["context"],
        "autoCompact": design["autoCompact"],
        "effort": design["effort"],
        "splash": runtime.LOCK["version"],
        "codex": subprocess.check_output(
            [experiment.cli.resolve_codex_executable(), "--version"], text=True
        ).strip(),
    }


@contextmanager
def temporary_build():
    directory = tempfile.TemporaryDirectory(prefix="taxi-build-")
    try:
        yield directory.name
    finally:
        # A stopped dbt child can still close target files during cleanup.
        # Only retry deletion of the disposable copy, never the submission.
        for attempt in range(5):
            try:
                directory.cleanup()
                break
            except OSError as exc:
                if exc.errno != errno.ENOTEMPTY or attempt == 4:
                    raise
                time.sleep(0.25)


def launch(folder, slot, digest, local):
    with (
        temporary_build() as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
    ):
        workspace = Path(tmp) / "workspace"
        staged = experiment.stage(workspace, slot["panel"])
        arm = slot["arm"]
        mounted = {}
        if arm in SKILLS:
            file = workspace / MOUNT
            file.parent.mkdir(parents=True)
            shutil.copyfile(SKILLS[arm], file)
            staged[MOUNT] = grade.digest(file)
            mounted["dbt-duckdb"] = MOUNT
        experiment.write(folder / "receipt.json", staged)
        info = harness.invoke(
            folder,
            workspace,
            Path(client),
            MODELS[arm],
            prompt(arm),
            mounted,
            plan.BUDGET,
            local,
        )
        shutil.copytree(
            workspace,
            folder / "project",
            symlinks=True,
            ignore=shutil.ignore_patterns(
                ".git", ".venv", "__pycache__", "logs", "*.log"
            ),
        )
        experiment.write(
            folder / "submission.json",
            {
                "slot": slot,
                "planSha256": digest,
                "receiptSha256": grade.digest(folder / "receipt.json"),
                **info,
            },
        )


def verify(folder, slot, digest):
    record = plan.read(folder / "submission.json")
    if (
        record["slot"] != slot
        or record["planSha256"] != digest
        or record["promptSha256"] != plan.sha(prompt(slot["arm"]).encode())
    ):
        raise ValueError("Wrong launch or prompt")
    for key, name in (
        ("events", "events.jsonl"),
        ("receipt", "receipt.json"),
        ("activation", "activation.json"),
    ):
        if record[key + "Sha256"] != grade.digest(folder / name):
            raise ValueError("Changed " + name)
    seen = plan.read(folder / "activation.json")
    if slot["arm"] == "sol":
        if seen is not None:
            raise ValueError("Unexpected local receipt for hosted Sol")
    else:
        expected = {}
        if slot["arm"] in SKILLS:
            expected["dbt-duckdb"] = grade.digest(SKILLS[slot["arm"]])
        if seen != {
            "model": plan.QWEN,
            "promptSha256": record["promptSha256"],
            "reasoning": harness.EFFORT,
            "skills": expected,
            "httpStatus": 200,
        }:
            raise ValueError("Unverified skill delivery")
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
            settings = setup(local)
            path = root / "setup.json"
            if path.exists() and plan.read(path) != settings:
                raise RuntimeError("Client or model settings changed")
            if not path.exists():
                experiment.write(path, settings)
            print(experiment.timestamp(), "Starting runtime pilot", sig, flush=True)
            for slot in design["slots"]:
                folder = root / "runs" / slot["id"]
                if checked()[1] != sig:
                    raise RuntimeError("Changed plan")
                if (folder / "run.json").is_file():
                    verify(folder, slot, sig)
                    continue
                tag = f"{slot['sequence']}/16"
                print(experiment.timestamp(), "Start", tag, slot["id"], flush=True)
                if not (folder / "submission.json").exists():
                    folder.mkdir(parents=True, exist_ok=False)
                    launch(folder, slot, sig, local)
                record = verify(folder, slot, sig)
                verdict = grade.grade(
                    folder / "project",
                    plan.HERE / "data" / slot["panel"],
                    plan.read(folder / "receipt.json"),
                    folder,
                    challenge,
                )
                experiment.write(folder / "run.json", {**record, "verdict": verdict})
                print(
                    experiment.timestamp(),
                    "Recorded",
                    tag,
                    record["elapsed"],
                    "s",
                    record["commands"],
                    "commands",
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
