"""Resolve the same narrow set of files for the local server and static edition.

There is deliberately no traversal of working directories and no extension glob.
Only declared files, teacher evidence and complete student results are allowed.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = "pages/assets.txt"
TEACHERS = "pipeline/study/teaching/traces/"
STUDENTS = "pipeline/study/results/"
SCHEDULE = "pipeline/study/schedule.json"
TEACHER_INDEX = "e02a7e9e7fce5d0d57e90f6a1dd1a46cf46ecc83d978a011e31723f6b41bf193"
REGISTRATION = "34a5e0f1159feec50f2c0f747c7a6eb40847cc5100b2c55fc09c6c02a0b855d9"
DIGEST = re.compile(r"[0-9a-f]{64}")
TEACHER_ROW = re.compile(
    r"\d{8}-\d{6}-sol-[a-f0-9]{8}/attempt-1\."
    r"(?:events\.jsonl|verification\.json|workspace/(?:models|tests)/[-A-Za-z0-9_/]+\.(?:sql|ya?ml))"
)
OBJECT = re.compile(r"objects/([a-f0-9]{64})\.parquet")
REMEMBER = {"index.json", "runs.json", "markers.json", "summary.json"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_name(name):
    """Reject alternate spellings even if the kernel would normalize them."""
    parts = name.split("/")
    require(
        all(
            re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", p)
            and p not in {"node_modules", "__pycache__", "vendor"}
            for p in parts
        ),
        f"Invalid site path {name!r}",
    )
    return name


def regular(root: Path, name: str):
    check_name(name)
    p = root
    for part in name.split("/"):
        p = p / part
        require(not p.is_symlink(), f"Symlink in published path {name}")
    require(p.is_file(), f"Missing file {name}")
    return p


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read(root, name, pin=None):
    f = regular(root, name)
    require(not pin or sha(f) == pin, f"Source hash changed for {name}")
    return json.loads(f.read_text(encoding="utf-8"))


def student_files(root: Path, final: bool) -> dict[str, str | None]:
    ready = read(root, STUDENTS + "index.json")
    if ready.get("complete") is not True:
        require(
            not final,
            "Missing completed Taxi evaluation. Refusing to stage partial data.",
        )
        return {STUDENTS + "index.json": None}
    schedule = read(root, SCHEDULE, REGISTRATION)
    slots = {s["id"] for s in schedule["design"]["slots"]}
    launch = read(root, "pipeline/study/execution.json")
    require(
        len(slots) == 144
        and ready["planned"] == 144
        and ready["scheduleSha256"] == REGISTRATION == launch["scheduleSha256"]
        and launch["complete"] is True
        and launch["initialWorkspaces"] == len(slots),
        "Wrong Taxi schedule or workspace count",
    )
    entries = read(root, STUDENTS + "integrity.json")
    required = REMEMBER | {f"traces/{s}.json" for s in slots}
    require(required <= entries.keys(), "Missing registered results or traces")
    result = {STUDENTS + "integrity.json": None}
    for path, digest in entries.items():
        obj = OBJECT.fullmatch(path)
        require(
            DIGEST.fullmatch(digest)
            and (path in required or (obj and obj.group(1) == digest)),
            f"Unrecognized or unpinned evidence {path}",
        )
        result[STUDENTS + check_name(path)] = digest
    return result


def files(root=ROOT, *, final=False) -> dict[str, str | None]:
    rows = regular(root, ASSETS).read_text(encoding="utf-8").splitlines()
    result = {}
    for value in rows:
        name = value.strip()
        if not name or name.startswith("#"):
            continue
        require(
            name not in result and not name.startswith((TEACHERS, STUDENTS)),
            f"Duplicate or reserved path {name}",
        )
        result[check_name(name)] = None
    engine = "pipeline/timing/engine/"
    for value in (
        regular(root, "pipeline/browser-build/checksums.txt").read_text().splitlines()
    ):
        digest, name = value.split()
        require(
            engine + name in result and DIGEST.fullmatch(digest),
            f"Invalid engine asset {name}",
        )
        result[engine + name] = digest
    result[SCHEDULE] = REGISTRATION
    result["pipeline/study/pilot/product/serving.duckdb"] = (
        "4ffccaee4a2d1b12e87a0d9216027c578c552b7298a6e2e7c1a9fb51fd06e0e4"
    )
    result["pipeline/study/pilot/product/model-inputs/analyst-questions.sql"] = (
        "d2e6a86d8b364f65a1a49bb4b7e29ecf11cb929063ae778bf4ba7c9ac5c4778c"
    )
    index = read(root, TEACHERS + "index.json", TEACHER_INDEX)
    result[TEACHERS + "index.json"] = TEACHER_INDEX
    for name, digest in index["files"].items():
        require(
            TEACHER_ROW.fullmatch(name) and DIGEST.fullmatch(digest),
            "Invalid teacher record",
        )
        result[TEACHERS + check_name(name)] = digest
    result.update(student_files(root, final))
    require(
        len(result) == len({p.lower() for p in result}),
        "Case-insensitive path collision",
    )
    return result
