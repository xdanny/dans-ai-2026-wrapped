"""Record every launch, including a failed transport before any model action."""

import json
import os
import re
from pathlib import Path

from retail import experiment, grade, plan
from retail.runtime import long_trial


def entries(root):
    path = root / "launches.jsonl"
    if not path.exists():
        return []
    rows = []
    for line in path.read_bytes().splitlines():
        obj = json.loads(line)
        if obj["previous"] != (
            plan.sha(json.dumps(rows[-1], sort_keys=True).encode()) if rows else None
        ):
            raise ValueError("Broken launch history")
        rows.append(obj)
    return rows


def append(root, slot, event, digest):
    rows = entries(root)
    previous = plan.sha(json.dumps(rows[-1], sort_keys=True).encode()) if rows else None
    record = {
        "previous": previous,
        "attempt": slot["id"],
        "event": event,
        "digest": digest,
        "at": experiment.timestamp(),
    }
    line = (json.dumps(record, sort_keys=True) + "\n").encode()
    fd = os.open(
        root / "launches.jsonl",
        os.O_APPEND | os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW,
        0o600,
    )
    try:
        if os.write(fd, line) != len(line):
            raise OSError("Incomplete launch record")
        os.fsync(fd)
    finally:
        os.close(fd)


def no_activity(folder):
    if (folder / "submission.json").exists():
        return False
    events = folder / "events.jsonl"
    if not events.exists():
        return not (folder / "request.json").exists()
    for line in events.read_bytes().splitlines():
        item = json.loads(line)
        if item.get("type") not in {
            "thread.started",
            "turn.started",
            "error",
            "turn.failed",
        }:
            return False
    activation = folder / "activation.json"
    return not (activation.exists() and plan.read(activation))


def check(root, slots, sha):
    """Count only sealed attempts. Require every extra start to be explained."""
    index = 0
    opened = False
    for i, rec in enumerate(entries(root)):
        if index >= len(slots) or rec["attempt"] != slots[index]["id"]:
            raise ValueError("Duplicate or reordered attempt")
        path = root / "runs" / rec["attempt"]
        if not opened and rec["event"] == "start" and rec["digest"] == sha:
            opened = True
        elif (
            opened
            and rec["event"] == "sealed"
            and rec["digest"] == grade.digest(path / "submission.json")
        ):
            index += 1
            opened = False
        elif opened and rec["event"] == "empty":
            folder = root / "interruptions" / str(i)
            if not no_activity(folder) or long_trial.tree_hash(folder) != rec["digest"]:
                raise ValueError("Retired launch changed or had model activity")
            opened = False
        else:
            raise ValueError("Unaccounted launch")
    return index, opened


def retire(root, slots, sha):
    index, opened = check(root, slots, sha)
    if not opened:
        raise ValueError("No outstanding launch")
    slot = slots[index]
    folder = root / "runs" / slot["id"]
    if not folder.is_dir() or not no_activity(folder):
        raise ValueError("Cannot replace a launch with work, usage, or activation")
    archive = root / "interruptions" / str(len(entries(root)))
    archive.parent.mkdir(exist_ok=True)
    folder.rename(archive)
    append(root, slot, "empty", long_trial.tree_hash(archive))
    check(root, slots, sha)


HIDDEN = re.compile(
    r"(?:retail[/\\](?:restart|incremental|solution|oracle|grade|runtime)|\.local[/\\]runtime-study|retail[/\\]preflight|(?:^|/)(?:auth\.json|online-retail\.zip)\b)",
    re.IGNORECASE,
)
OUTSIDE = re.compile(
    r"(?:\.\./|\b(?:find|ls|cd|cat|head|tail|less|rg)\s+(?:-[^\s]+\s+)*(?:/|~)|(?:https?|sftp)://|\b(?:wget|curl)\s)",
    re.IGNORECASE,
)


def scope_flags(path):
    """Return line numbers only. Never publish raw shell events from here."""
    hidden, review = [], []
    for number, line in enumerate(Path(path).read_bytes().splitlines(), 1):
        try:
            event = json.loads(line)
        except ValueError:
            continue  # a killed process can leave the final line incomplete
        item = event.get("item", {})
        if (
            event.get("type") not in {"item.completed", "item.started"}
            or item.get("type") != "command_execution"
        ):
            continue
        command = item.get("command", "")
        if HIDDEN.search(command) or str(plan.PROJECT) in command:
            hidden.append(number)
        elif OUTSIDE.search(command):
            review.append(number)
    return {"hidden": hidden, "review": review}
