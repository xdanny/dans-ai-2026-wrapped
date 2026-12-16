"""Recover omitted dbt manifests from saved passing projects using the original sandbox."""

import argparse
import re
import shutil
import tempfile
from pathlib import Path

from retail import grade, plan


def rebuild(folder, destination):
    project = folder / "project"
    if (project / "target/manifest.json").exists():
        return
    row = plan.read(folder / "run.json")
    if row["verdict"].get("clean", {}).get("pass") is not True:
        return
    panel = row["slot"]["panel"]
    if panel not in ("2011-03-b", "2011-08-b") or not re.fullmatch(
        rf"[12]-{panel}-(base|general|skill|sol)", folder.name
    ):
        raise ValueError("Unexpected panel or folder")
    if folder.name != row["slot"]["id"] or not grade.verify_files(
        project, plan.read(folder / "receipt.json")
    ):
        raise ValueError("Staged files changed")
    if project.is_symlink() or any(p.is_symlink() for p in project.rglob("*")):
        raise ValueError("Links in project")
    source = plan.HERE / "data" / panel
    recover_manifest(folder, destination, source)


def recover_manifest(folder, destination, source):
    project = folder / "project"
    with tempfile.TemporaryDirectory(prefix="replay-dbt-") as name:
        work = Path(name).resolve() / "project"
        shutil.copytree(
            project,
            work,
            symlinks=True,
            ignore=shutil.ignore_patterns(
                *grade.SKIP, "*.duckdb", "*.duckdb.wal", "*.log", "*.parquet"
            ),
        )
        shutil.copytree(source, work / "input")
        hashes = {f.name: grade.digest(f) for f in source.iterdir()}
        code = grade.run_build(work, work.parent / "compile.log")
        manifest = work / "target/manifest.json"
        if (
            code
            or any(p.is_symlink() for p in work.rglob("*"))
            or not grade.verify_files(work / "input", hashes)
            or not grade.dbt_results(work)["pass"]
            or not manifest.is_file()
        ):
            raise ValueError("Isolated rebuild failed for " + folder.name)
        shutil.copyfile(manifest, destination / (folder.name + ".json"))
        print("Recovered", folder.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    args.destination.mkdir(parents=True, exist_ok=False)
    for folder in sorted(args.runs.iterdir()):
        if folder.is_dir() and not folder.name.startswith("."):
            rebuild(folder, args.destination)
