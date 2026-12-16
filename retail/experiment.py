"""Run one fresh, timed headless Codex process per frozen slot on the Mac."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time

from codex_taxi_distillation_demo import codex_runner as cli
from codex_taxi_distillation_demo.splash_client import tools_home
from codex_taxi_distillation_demo.workspace import stage_candidate_toolchain

from retail import grade, probe
from retail.plan import BUDGET, HERE, QWEN, SOL, checked, prompt, read, sha


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def write(path, obj):
    tmp = path.with_suffix(".pending")
    tmp.write_text(json.dumps(obj, indent=2, sort_keys=True, allow_nan=False) + "\n")
    tmp.replace(path)


def stage(folder, panel):
    if folder.exists():
        raise FileExistsError("Already used")
    folder.mkdir()
    shutil.copytree(HERE / "data" / panel, folder / "input")
    shutil.copytree(HERE / "brief", folder / "brief")
    stage_candidate_toolchain(folder)
    return {
        str(p.relative_to(folder)): grade.digest(p)
        for p in sorted(folder.rglob("*"))
        if p.is_file()
    }


def environment(work, client, local):
    tools = tools_home() / "bin"
    if (
        not (tools / "dbt").is_file()
        or not (tools / "python").is_file()
        or (tools / "taxi-demo").exists()
    ):
        raise RuntimeError("Run native/setup.sh to provision a clean toolchain")
    env = {
        "PATH": os.pathsep.join(
            [
                str(work / ".tools/bin"),
                str(tools),
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
            ]
        ),
        "LANG": "en_US.UTF-8",
        "HOME": str(client),
        "TMPDIR": str(client),
        "SHELL": "/bin/zsh",
        "TAXI_DEMO_PYTHON": str(tools / "python"),
        "TAXI_DEMO_DBT": str(tools / "dbt"),
        "PIP_NO_INDEX": "1",
        "UV_OFFLINE": "1",
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    if local:
        if (
            os.getenv("WRAPPED_SPLASH") != "1"
            or not os.environ.get("TAXI_API_KEY")
            or os.getenv("TAXI_PORT") != "8317"
        ):
            raise RuntimeError("Launch via native/runtime.py agent")
        env.update(CODEX_HOME=str(client), TAXI_API_KEY=os.environ["TAXI_API_KEY"])
    else:
        # Keep the existing sign-in where it is. Never copy credentials into a project.
        env["CODEX_HOME"] = str(
            Path(os.getenv("CODEX_HOME", Path.home() / ".codex")).absolute()
        )
    return env


def invoke(folder, work, client, arm, request, seconds):
    local = arm != "sol"
    command = cli.command_for(
        model=QWEN if local else SOL,
        provider="splash" if local else "openai",
        workspace=work,
        output=folder / "last.txt",
    )
    if not local:
        command[-1:] = [
            "-c",
            'web_search="disabled"',
            "-c",
            "features.multi_agent=false",
            "-c",
            'shell_environment_policy.exclude=["*API_KEY*", "*AUTH*", "*TOKEN*", "*SECRET*", "*PASSWORD*", "CODEX_HOME"]',
            "-",
        ]
    launch = {
        "promptSha256": sha(request.encode()),
        "command": command,
        "start": timestamp(),
        "client": str(client),
        "directory": str(work),
    }
    write(folder / "request.json", launch)
    env = environment(work, client, local)
    with (
        (folder / "events.jsonl").open("wb") as stream,
        (folder / "stderr.log").open("wb") as err,
    ):
        started = time.monotonic()
        p = subprocess.Popen(
            command,
            env=env,
            cwd=work,
            stdin=subprocess.PIPE,
            stdout=stream,
            stderr=err,
            start_new_session=True,
        )
        try:
            p.communicate(request.encode(), timeout=seconds)
            code = p.returncode
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            p.wait()
            code = 124
        except BaseException:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGKILL)
                p.wait()
            raise
        elapsed = time.monotonic() - started
    response = []
    raw = (folder / "events.jsonl").read_bytes()
    for line in raw.split(b"\n"):
        if not line:
            continue
        try:
            response.append(json.loads(line))
        except ValueError:
            if code != 124:
                raise
    outputs = [
        e
        for e in response
        if e.get("type") == "item.completed"
        and e.get("item", {}).get("type")
        in ("command_execution", "agent_message", "file_change", "todo_list")
    ]
    usage = [e["usage"] for e in response if e.get("type") == "turn.completed"]
    if not outputs and not usage and code != 124:
        raise RuntimeError(
            "No model output or chargeable usage. Retain interruption and inspect the private log."
        )
    return {
        "start": launch["start"],
        "finish": timestamp(),
        "elapsed": round(elapsed, 4),
        "exit": code,
        "promptSha256": launch["promptSha256"],
        "eventsSha256": sha(raw),
        "commands": sum(e["item"]["type"] == "command_execution" for e in outputs),
        "inputTokens": sum(x.get("input_tokens", 0) for x in usage) if usage else None,
        "outputTokens": sum(x.get("output_tokens", 0) for x in usage)
        if usage
        else None,
    }


def run_slot(slot, root, sig, challenge):
    folder = root / "runs" / slot["id"]
    folder.mkdir(parents=True, exist_ok=True)
    delivered = folder / "project"
    marker = folder / "submission.json"
    if not marker.exists() and any(folder.iterdir()):
        raise RuntimeError(
            f"Interrupted generation at {slot['id']}. Inspect before restarting."
        )
    if not marker.exists():
        with (
            tempfile.TemporaryDirectory(prefix="taxi-build-") as tmp,
            tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
        ):
            work = Path(tmp) / "workspace"
            receipt = stage(work, slot["panel"])
            write(folder / "receipt.json", receipt)
            info = invoke(
                folder, work, Path(client), slot["arm"], prompt(slot["arm"]), BUDGET
            )
            shutil.copytree(
                work,
                delivered,
                symlinks=True,
                ignore=shutil.ignore_patterns(
                    ".git", ".venv", "__pycache__", "logs", "*.log"
                ),
            )
            write(
                marker,
                {
                    "slot": slot,
                    "planSha256": sig,
                    "receiptSha256": grade.digest(folder / "receipt.json"),
                    **info,
                },
            )
    record = read(marker)
    if (
        record["slot"] != slot
        or record["planSha256"] != sig
        or record["receiptSha256"] != grade.digest(folder / "receipt.json")
        or record["eventsSha256"] != grade.digest(folder / "events.jsonl")
    ):
        raise ValueError("Mismatched or damaged submission")
    verdict = grade.grade(
        delivered,
        HERE / "data" / slot["panel"],
        read(folder / "receipt.json"),
        folder,
        challenge,
    )
    write(folder / "run.json", {**record, "verdict": verdict})
    return record


def check_tokens():
    from tokenizers import Tokenizer
    from native.runtime import assembly

    tokenizer = Tokenizer.from_file(str(assembly() / "tokenizer/tokenizer.json"))
    lengths = [
        len(
            tokenizer.encode(
                (HERE / "skill" / path).read_text(), add_special_tokens=False
            ).ids
        )
        for path in ["procedure.md", "general.md"]
    ]
    if lengths != [515, 515]:
        raise RuntimeError("Unexpected guide length")
    return lengths


def execute(root):
    root = root.resolve()
    root.mkdir(exist_ok=True, parents=True)
    with (root / "run.lock").open("w") as lock, tempfile.TemporaryDirectory() as temp:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        design, sig = checked()
        challenge = Path(temp) / "probe"
        probe.make(challenge)
        versions = {
            "planSha256": sig,
            "codex": subprocess.check_output(
                [cli.resolve_codex_executable(), "--version"], text=True
            ).strip(),
            "tokens": check_tokens(),
            "models": design["models"],
        }
        config = root / "setup.json"
        if config.is_file() and read(config) != versions:
            raise RuntimeError("Different client or setup")
        if not config.is_file():
            write(config, versions)
        print(
            timestamp(),
            "Running",
            len(design["slots"]),
            "frozen tasks",
            sig,
            flush=True,
        )
        for slot in design["slots"]:
            complete = root / "runs" / slot["id"] / "run.json"
            if complete.exists():
                result = read(complete)
                if result["planSha256"] != sig or result["slot"] != slot:
                    raise RuntimeError("Stale result")
                continue
            if checked()[1] != sig:
                raise RuntimeError("Source changed during run")
            mark = f"{slot['sequence']}/{len(design['slots'])}"
            print(timestamp(), "Start", mark, slot["id"], flush=True)
            result = run_slot(slot, root, sig, challenge)
            print(
                timestamp(),
                "Recorded",
                mark,
                result["elapsed"],
                "s",
                result["commands"],
                "commands",
                flush=True,
            )
        print(timestamp(), "Complete", sig, flush=True)


def exercise_client(root):
    # No evaluation data or business requirements. Confirm authentication and
    # shell provisioning before freezing, without feedback about the assignment.
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=False)
    with (
        tempfile.TemporaryDirectory(prefix="taxi-build-") as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as client,
    ):
        work = Path(tmp) / "workspace"
        work.mkdir()
        stage_candidate_toolchain(work)
        info = invoke(
            root,
            work,
            Path(client),
            "sol",
            "Run duckdb --version and dbt --version. Answer with both versions only. No other actions.",
            90,
        )
        if not info["commands"] or info["exit"] != 0:
            raise RuntimeError("Client failed")
        print(info["commands"], "tool checks,", info["exit"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--client-only", action="store_true")
    args = parser.parse_args()
    if args.client_only:
        exercise_client(args.out)
    else:
        execute(args.out)
