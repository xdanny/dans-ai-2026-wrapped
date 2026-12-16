"""Replay the released 26 August 300-trip qwen-skill attempt with local Qwen4.

The two original digests and the unchanged outside verifier are checked before
inference. The model, provider, client version and hardware are allowed to differ.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import duckdb

from pipeline import recheck
from retail import experiment, grade, plan
from retail.runtime import harness

TAXI = plan.PROJECT / "pipeline"
EXAMPLE = TAXI / "examples/qwen-skill"
RECORD = plan.read(EXAMPLE / "evidence/provenance.json")
SKILLS = {s: f".codex/skills/{s}/SKILL.md" for s in RECORD["selectedSkills"]}
VERIFIER = TAXI / "src/codex_taxi_distillation_demo/verify.py"
VERIFY_SHA = "725664daff57fd3c141c55daf7f53c5d61e51bd270895e0357f30e4d12b1bcc8"
PROMPT = (
    "Invoke $dbt-data-product and $duckdb-analysis, then $taxi-data-product-delivery. "
    "Build the Taxi analytics product in this workspace from "
    "model-inputs/ANALYST-REQUIREMENT.md and model-inputs/product-contract.json. "
    "Use only the staged input and project-local skills. Run dbt and the frozen Analyst SQL. "
    "Write every required candidate file and export. Use `uv run` for Python and dbt commands. "
    "Do not edit model-inputs, .codex/skills, input, the staged src runtime stub, "
    "pyproject.toml, uv.lock, or workspace-receipt.json. Report only results you executed."
)


def receipt(work):
    return {
        "schemaVersion": 1,
        "selectedSkills": list(SKILLS),
        "files": {
            p.relative_to(work).as_posix(): grade.digest(p)
            for p in sorted(work.rglob("*"))
            if p.is_file() and p.name != "workspace-receipt.json"
        },
    }


def stage(work):
    if plan.sha(PROMPT.encode()) != RECORD["promptSha256"] or grade.digest(VERIFIER) != VERIFY_SHA:
        raise ValueError("The original prompt or verifier changed")
    work.mkdir()
    for name in (".codex/skills", "model-inputs"):
        shutil.copytree(EXAMPLE / name, work / name)
    for name in ("pyproject.toml", "uv.lock"):
        shutil.copyfile(TAXI / name, work / name)
    stub = work / "src/codex_taxi_distillation_demo"
    stub.mkdir(parents=True)
    (stub / "__init__.py").write_text(
        '"""Installable stub for the isolated Taxi candidate workspace."""\n'
    )
    (stub / "cli.py").write_text(
        '"""The experiment CLI runs outside candidate workspaces."""\n\n'
        'import typer\n\napp = typer.Typer(help="Candidate workspace runtime stub.")\n'
    )
    (work / ".gitignore").write_text(".venv/\nlogs/\n")
    (work / "README.md").write_text(
        "# Isolated Taxi candidate\n\nAll candidate work stays in this directory.\n"
    )
    # The published sample was later extended. Restore the original first 300 IDs
    # and the CSV's original CRLF bytes, then compare the entire input manifest.
    target = work / "input"
    target.mkdir()
    source = EXAMPLE / "input"
    trips, zones = "taxi_trips.parquet", "taxi_zones.csv"
    (target / zones).write_bytes((source / zones).read_text().replace("\n", "\r\n").encode())
    with duckdb.connect() as con:
        con.read_parquet(str(source / trips)).filter("trip_id < 300").order("trip_id").to_parquet(
            str(target / trips)
        )
    manifest = plan.read(source / "dataset-manifest.json")
    manifest["fixtureRevision"] = "taxi-shaped-v1"
    manifest["files"][trips]["rows"] = RECORD["sourceFixture"]["rows"]
    for name in (trips, zones):
        manifest["files"][name]["sha256"] = grade.digest(target / name)
    experiment.write(target / "dataset-manifest.json", manifest)
    original = work / "workspace-receipt.json"
    files = receipt(work)
    experiment.write(original, files)
    if len(files["files"]) != 19 or grade.digest(original) != RECORD["inputReceiptSha256"]:
        raise ValueError("Reconstructed workspace does not match the August receipt")
    return files


def prepare(work, home):
    uv = shutil.which("uv")
    if not uv:
        raise FileNotFoundError("uv is required by the original task")
    venv = home / "environment"
    env = {
        "UV_PROJECT_ENVIRONMENT": str(venv),
        "UV_PYTHON_DOWNLOADS": "never",
        "UV_OFFLINE": "1",
        "UV_PYTHON": str(Path(sys.executable).resolve()),
    }
    subprocess.run(
        [uv, "sync", "--frozen", "--no-dev", "--offline", "--quiet"],
        cwd=work,
        env={**os.environ, **env},
        check=True,
        timeout=180,
    )
    env.update(
        PATH=f"{Path(uv).parent}:{venv}/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        UV_CACHE_DIR=str(home / "cache"),
        UV_NO_SYNC="1",
    )
    test = {**experiment.environment(work, home, False), **env, "CODEX_HOME": str(home)}
    for cmd in (
        ["python", "-c", "import duckdb; print('DuckDB', duckdb.__version__)"],
        ["dbt", "--version"],
    ):
        subprocess.run(["uv", "run", *cmd], cwd=work, env=test, check=True, timeout=25)
    if plan.read(work / "workspace-receipt.json") != receipt(work):
        raise ValueError("Toolchain modified the August inputs")
    return env


def run(folder):
    folder.mkdir(exist_ok=False, parents=True)
    with (
        tempfile.TemporaryDirectory(prefix="taxi-build-") as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as cfg,
    ):
        work, home = Path(tmp) / "workspace", Path(cfg)
        files = stage(work)
        experiment.write(folder / "receipt.json", files)
        env = prepare(work, home)
        with harness.engine() as local:
            info = harness.invoke(folder, work, home, plan.QWEN, PROMPT, SKILLS, 3600, local, env)
            experiment.write(folder / "submission.json", info)
            shutil.copytree(
                work,
                folder / "project",
                symlinks=True,
                ignore=shutil.ignore_patterns(".git", ".venv", "__pycache__", "logs"),
            )
    print("Recorded one attempt", info["elapsed"], "seconds", info["commands"], "commands")


def verify(folder):
    """Run the original verifier on a disposable copy with no network access."""
    submission = plan.read(folder / "submission.json")
    active = plan.read(folder / "activation.json")
    staged = plan.read(folder / "receipt.json")["files"]
    if (
        grade.digest(VERIFIER) != VERIFY_SHA
        or grade.digest(folder / "receipt.json") != RECORD["inputReceiptSha256"]
        or grade.digest(folder / "events.jsonl") != submission["eventsSha256"]
        or grade.digest(folder / "activation.json") != submission["activationSha256"]
        or active
        != {
            "promptSha256": RECORD["promptSha256"],
            "model": plan.QWEN,
            "reasoning": harness.EFFORT,
            "httpStatus": 200,
            "skills": {s: staged[path] for s, path in SKILLS.items()},
        }
    ):
        raise ValueError("Unverified replay")
    return verify_project(folder)


def verify_project(folder):
    """Run the pinned Taxi verifier against a copy of one agent's submission."""
    if grade.digest(VERIFIER) != VERIFY_SHA:
        raise ValueError("Unexpected Taxi verifier")
    if any(p.is_symlink() for p in (folder / "project").rglob("*")):
        raise ValueError("Symbolic link in submission")
    with tempfile.TemporaryDirectory(prefix="taxi-vfy-") as tmp:
        base = Path(tmp).resolve()
        work = base / "candidate"
        shutil.copytree(folder / "project", work)
        dbt_report = work / "target/run_results.json"
        original_hash = grade.digest(dbt_report) if dbt_report.is_file() else None
        package = base / "vfy"
        package.mkdir()
        for name in ("verify.py", "domain.py"):
            shutil.copyfile(VERIFIER.parent / name, package / name)
        (package / "__init__.py").touch()
        shutil.copyfile(folder / "receipt.json", base / "receipt.json")
        binary = experiment.tools_home() / "bin/dbt"
        env = {
            "HOME": str(base),
            "TMPDIR": str(base),
            "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
            "PATH": f"{binary.parent}:/usr/bin:/bin",
            "PYTHONDONTWRITEBYTECODE": "1",
            "LANG": "en_US.UTF-8",
        }
        # Import copied files as a private package. No search path for candidate code.
        driver = (
            "from pathlib import Path\n"
            "from vfy.verify import verify_candidate\n"
            "d = Path.cwd()\n"
            "verify_candidate(d / 'candidate', output=d / 'verification.json', "
            "expected_receipt=d / 'receipt.json')\n"
        )
        subprocess.run(
            [
                "/usr/bin/sandbox-exec",
                "-p",
                grade.sandbox_profile(base, binary),
                str(binary.parent / "python"),
                "-B",
                "-c",
                driver,
            ],
            cwd=base,
            env=env,
            check=True,
            timeout=240,
        )
        report = plan.read(base / "verification.json")
        shutil.copyfile(base / "verification.json", folder / "verification.json")
        # A failed dbt invocation may leave the agent's old test report intact.
        outside = folder / "outside-build.json"
        outside.unlink(missing_ok=True)
        if (
            any(f["name"] == "outside dbt build passed" and f["pass"] for f in report["findings"])
            and dbt_report.is_file()
            and not dbt_report.is_symlink()
            and dbt_report.resolve().is_relative_to(work)
            and grade.digest(dbt_report) != original_hash
        ):
            shutil.copyfile(dbt_report, outside)
    print("Original verifier", report["accepted"])
    for item in report["findings"]:
        print(item["pass"], item["name"])
    return report


def public_record(folder):
    """Recheck the original submission separately from the outside dbt build."""
    verdict = verify(folder)
    work = folder.resolve() / "project"
    recheck.frozen_inputs(work, folder / "receipt.json")
    given = plan.read(folder / "receipt.json")["files"]
    info = plan.read(folder / "submission.json")
    activation = plan.read(folder / "activation.json")
    if info["promptSha256"] != RECORD["promptSha256"]:
        raise ValueError("Unexpected replay prompt")
    snapshot = recheck.snapshot(work) if (work / "serving.duckdb").is_file() else {}
    outside = folder / "outside-build.json"
    entries = plan.read(outside)["results"] if outside.is_file() else []
    return {
        "prompt": PROMPT,
        "promptSha256": info["promptSha256"],
        "inputReceiptSha256": grade.digest(folder / "receipt.json"),
        "files": len(given),
        "verifierSha256": VERIFY_SHA,
        "skills": [
            {"name": s, "loaded": activation["skills"][s], "staged": given[path]}
            for s, path in SKILLS.items()
        ],
        "model": activation["model"],
        "httpStatus": activation["httpStatus"],
        "reasoning": activation["reasoning"],
        "elapsed": info["elapsed"],
        "exit": info["exit"],
        "commands": info["commands"],
        "outputTokens": info["outputTokens"],
        "originalOutputTokens": RECORD["usage"]["outputTokens"],
        "accepted": verdict["accepted"],
        "audit": snapshot.get("pass", False),
        "checks": {item["name"]: item["pass"] for item in verdict["findings"]},
        "dbtTestsPassed": None
        if not entries
        else sum(
            row["unique_id"].startswith("test.") and row["status"] == "pass" for row in entries
        ),
        "raw": snapshot.get("raw"),
        "acceptedRows": snapshot.get("accepted"),
        "rejectedRows": snapshot.get("quarantined"),
        "queries": {name: v["pass"] for name, v in snapshot.get("queries", {}).items()},
        "tables": {name: v["pass"] for name, v in snapshot.get("tables", {}).items()},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true")
    action.add_argument("--run", type=Path)
    action.add_argument("--verify", type=Path)
    args = parser.parse_args()
    if args.check:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / "home"
            home.mkdir()
            stage(root / "workspace")
            print("Matched the August prompt, all 19 input files and the original verifier")
            prepare(root / "workspace", home)
    elif args.run:
        run(args.run.resolve())
    else:
        verify(args.verify.resolve())
