"""Build or verify the small, public replay from the local game archives.

Use python3 -B site/workflows/checks/extract.py for a read-only check.
Pass --write to regenerate the presentation data and selected unedited stills.
No evaluator, model, game code, browser or network access required.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re


HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
LAB = ROOT / "hyperplane"
ORIGINAL = LAB / "evidence"
RERUN = ORIGINAL / "reproduction" / "evidence"
FRESH = ROOT / "hyperplane-proof" / "evidence"
ROLES = ("designer", "gamer")
SOURCES = (ORIGINAL, RERUN, FRESH)
# These shots carry the comparison in each round. Other flights show a
# representative moment during play. Every image is copied byte for byte.
MOMENTS = {
    (1, 1): ("designer", 1, "aim"),
    (1, 2): ("designer", 4, "aim"),
    (1, 3): ("designer", 4, "aim"),
    (2, 1): ("gamer", 2, "aim"),
    (2, 2): ("gamer", 2, "aim"),
    (2, 3): ("gamer", 2, "aim"),
    (3, 1): ("gamer", 2, "flight"),
    (3, 2): ("gamer", 2, "result"),
    (3, 3): ("gamer", 2, "recovery"),
}


def require(ok, label):
    if not ok:
        raise ValueError(f"Bad replay record ({label})")


def read(path):
    return json.loads(path.read_bytes())


def take(source, *keys):
    return {k: source[k] for k in keys}


def ref(value):
    """Keep equality links without shipping session or SDK identifiers."""
    require(isinstance(value, str) and value, "reference")
    return hashlib.sha256(("workflow:" + value).encode()).hexdigest()[:12]


def roles():
    code = (LAB / "scripts/reviewer.mjs").read_text()
    prompts = read(LAB / "workflow/concept.json")["nodes"]
    return {
        role: {
            "concept": next(n["instruction"] for n in prompts if n["id"] == role),
            "play": re.search(rf"\b{role}:\s*'([^']+)'", code).group(1),
        }
        for role in ROLES
    }


def pitch(root):
    folder = root / "concept"
    record = read(folder / "run.json")
    nodes = record["nodes"]
    require(record["passed"] and record["model"] == "gpt-6.3-astra", "pitch")
    require([n["id"] for n in nodes] == ["pitch", *ROLES], "routing")
    require(all(n["phase"] == "passed" for n in nodes), "concept approvals")
    require(len({n["conversation"] for n in nodes}) == 3, "concept independence")
    extract = take(record, "model", "runtime", "workflow", "phase", "state", "passed", "endedAt")
    extract["line"] = (folder / "pitch.md").read_text().split("**")[1]
    extract["nodes"] = []
    for node in nodes:
        body = (folder / (node["id"] + ".md")).read_bytes()
        require(hashlib.sha256(body).hexdigest() == node["document"]["sha256"], "concept document")
        extract["nodes"].append({
            **take(node, "id", "phase"),
            "conversation": ref(node["conversation"]),
            "findings": [item.split(" — ")[0] for item in node.get("findings", [])],
        })
    for role in ROLES:
        text = (folder / f"{role}.md").read_text()
        require("Model review: passed." in text, role)
        risk = text.split("## Caveats\n\n- ")[1]
        extract[role] = re.split(r"(?<=\.) |(?<=\.”) ", risk, maxsplit=1)[0]
        require(extract[role] in text, "verbatim pitch critique")
    return extract


def board(root):
    archive = root / "board"
    catalog = read(root / "catalog.json")["board"]
    items = catalog["tickets"]
    require(len(items) == 6, "six committed tickets")
    final = read(archive / "revision-v2-accepted.json")
    finished = {t["id"]: t for t in final["tickets"]}
    require(len(finished) == len(items) and final["lane"] == catalog["id"], "lane")
    checked = []
    for pos, entry in enumerate(items):
        key = entry["key"]
        ticket = finished[entry["id"]]
        check = read(root / f"checks/{key}.json")
        require(ticket["title"] == entry["title"] and ticket["status"] == "done", key)
        require(ticket["deps"] == ([items[pos - 1]["id"]] if pos else []), "sequence")
        require(check["decision"] == "advance" and check["runId"] == ticket["sdkRunId"], "checks")
        job = read(root / "runs" / (ticket["sdkRunId"] + ".json"))
        require(job["ticket"]["id"] == ticket["id"] and job["ticket"]["status"] == "review", "worker")
        require(job["workspaceSha256"] == check["workspaceSha256"], "current inspection")
        handoff = {
            **take(entry, "key", "title", "id"),
            "deps": ticket["deps"],
            "worker": ref(ticket["sdkRunId"]),
            "state": job["state"],
            "workspace": job["workspaceSha256"][:12],
            "inspection": {
                "worker": ref(check["runId"]),
                "workspace": check["workspaceSha256"][:12],
                **take(check, "checks", "decision"),
            },
            "moves": [],
        }
        for stamp, status in (("working", "in_progress"), ("review", "review"), ("accepted", "done")):
            # The original first Board approval was made by the supervisor in
            # the UI. The next snapshot contains its preserved update time.
            file = archive / f"{key}-{stamp}.json"
            if key == "motion" and stamp == "accepted" and root == ORIGINAL:
                file = archive / "pilot-working.json"
                handoff["observedDuring"] = "pilot"
            snapshot = read(file)
            row = next(t for t in snapshot["tickets"] if t["id"] == ticket["id"])
            require(snapshot["lane"] == catalog["id"] and row["status"] == status, "snapshot")
            require(row["updatedAt"].startswith("2026-12-15T") and row["updatedAt"].endswith("Z"), "UTC date")
            saved = {t["id"]: t["status"] for t in snapshot["tickets"]}
            require(set(saved) == {t["id"] for t in items[:max(4, pos + 1)]}, "visible tickets")
            require(set(saved.values()) <= {"todo", "in_progress", "review", "done"}, "Board states")
            handoff["moves"].append([row["status"], row["updatedAt"][11:19]])
        times = [move[1] for move in handoff["moves"]]
        require(sorted(times) == times and ticket["updatedAt"][11:19] == times[-1], "Board time")
        if pos >= 4:
            version = f"v{pos - 3}"
            change = read(root / f"changes/{key}.json")
            require(change["basedOn"] == read(root / version / "build.json")["sha256"], "parent build")
            require(change["id"] == ticket["id"] and change["reviewIds"] == entry["reviewIds"], "review link")
            for role, review_id in zip(ROLES, change["reviewIds"]):
                vote = read(root / version / f"{role}.json")
                require(vote["conversation"] == review_id, "review identity")
                require(all(issue in change["detail"] for issue in vote["changes"]), "review request")
            handoff["basedOn"] = change["basedOn"][:12]
            handoff["reviewIds"] = list(map(ref, change["reviewIds"]))
        checked.append(handoff)
    return checked, [finished[t["id"]]["sdkRunId"] for t in items]


def flight(folder, raw, run, ver, role, number, photos):
    focus = MOMENTS[run, ver]
    moment = focus[2] if focus[:2] == (role, number) else "flight"
    if moment == "recovery":
        shot = raw["recovery"]
    else:
        shot = next(f for f in raw["frames"] if f["path"] == f"frames/{role}-{number}-{moment}.jpg")
    require(shot["path"] == f"frames/{role}-{number}-{moment}.jpg", "frame")
    image = (folder / shot["path"]).read_bytes()
    require(hashlib.sha256(image).hexdigest() == shot["sha256"], "frame digest")
    name = f"r{run}-v{ver}-{role[0]}{number}.jpg"
    photos[name] = image
    keys = {e["type"] for e in raw["inputs"] if e["key"] == "Space"}
    launch = keys >= {"keydown", "keyup"} and all(e["trusted"] for e in raw["inputs"])
    require(launch, "browser inputs")
    speed = max(f["speed"] for f in raw["frames"] if f["phase"] == "flying" and f["t"] > 0)
    control = raw["controls"]
    return {
        "decisions": [ref(raw["conversation"]), ref(raw["steerConversation"])],
        "trustedLaunch": launch,
        "observedSpeed": speed,
        "shot": name,
        "moment": moment,
        "course": shot["course"] + 1,
        "hop": shot["hop"] + 1,
        "name": shot["title"],
        **take(raw, "intent", "inFlight", "outcome"),
        **take(control, "angle", "steer", "ms"),
        "charge": round(100 * control["charge"]),
        "seconds": round(raw["flightSeconds"], 2),
    }


def build(root, run, ver, workers, photos):
    folder = root / f"v{ver}"
    version = read(folder / "build.json")
    require(version["ticketRunIds"] == workers[:ver + 3], "frozen source")
    result = read(folder / "release.json")["result"]
    require(result["blocked"] == (["reach"] if ver == 3 else ["reviews", "duration", "reach"]), "hold")
    focus = MOMENTS[run, ver]
    item = {
        **take(version, "name", "capturedAt"),
        "sha": version["sha256"][:12],
        "workers": list(map(ref, version["ticketRunIds"])),
        "focus": list(focus[:2]),
    }
    sessions = set()
    for role in ROLES:
        review = read(folder / f"{role}.json")
        require(review["sha256"] == version["sha256"], "same build")
        require(review["role"] == role and review["model"] == "gpt-6.3-astra", "persona")
        sessions.add(review["session"])
        ok = review["verdict"] == "approve"
        require(ok == (role in result["checks"]["reviews"]["approved"]), "vote counted")
        require(ok == (not review["changes"]) and len(review["trials"]) == 4, "trial count")
        item[role] = {
            "sha": review["sha256"][:12],
            "session": ref(review["session"]),
            "conversation": ref(review["conversation"]),
            **take(review, "role", "model", "version", "startedAt", "endedAt", "verdict", "summary", "changes"),
            "flights": [
                flight(folder, t, run, ver, role, i, photos)
                for i, t in enumerate(review["trials"], 1)
            ],
        }
    require(len(sessions) == 2, "two different playtest sessions")
    require([[f["course"] for f in item[role]["flights"]] for role in ROLES] == [
        [1, 1, 7, 25], [1, 1, 13, 20]
    ], "reviewers chose different courses")
    return item


def campaign(root, run, photos):
    tickets, workers = board(root)
    builds = [build(root, run, version, workers, photos) for version in (1, 2, 3)]
    timed = read(root / "v3/duration.json")
    rule = read(root / "v3/release.json")["result"]["checks"]["duration"]
    flights = timed["flights"]
    require(timed["speed"] == 1 and len(flights) == rule["flights"] == 216, "campaign")
    require(len(set(f["course"] for f in flights)) == 30, "course count")
    require(all(f["outcome"] == "bloom" and f["trustedLaunch"] for f in flights), "deliveries")
    credited = sum(min(f["flightMs"], f["finishMs"] - f["releaseMs"]) for f in flights)
    require(credited == rule["activeMs"] and timed["sha256"][:12] == builds[2]["sha"], "duration")
    require(all(f["pauses"] == 0 for f in flights), "no paused timing")
    builds[2]["campaign"] = {
        **take(timed, "method", "speed", "startedAt", "endedAt"),
        "sha": timed["sha256"][:12],
        "errors": len(timed["browserErrors"]),
        **take(timed["controls"], "allTrusted", "launches"),
        "flights": [[f[key] for key in ("course", "hop", "branch", "releaseMs", "finishMs", "flightMs")]
                    for f in flights],
    }
    projection = read(FRESH.parent / "reach.json" if root == FRESH else LAB / "workflow/reach.json")
    require(projection["titleEvidence"] is None, "audience study")
    return {"pitch": pitch(root), "tickets": tickets, "builds": builds,
            "reach": take(projection, "goal", "horizonMonths", "titleEvidence")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    stills = {}
    runs = [campaign(root, i, stills) for i, root in enumerate(SOURCES, 1)]
    require(runs[0]["pitch"] == runs[1]["pitch"] != runs[2]["pitch"], "second pitch")
    require([[tuple(b[r]["verdict"] == "approve" for r in ROLES) for b in c["builds"]] for c in runs] == [
        [(False, True), (False, True), (True, True)],
        [(True, False), (True, False), (True, True)],
        [(False, False), (True, False), (True, True)],
    ], "editorial vote descriptions")
    require(len(stills) == 72, "AI trial count")
    # Keep both ends of each comparison. The retry diagnostic is separate
    # from the 72 operator-assisted AI flights.
    for root, role, number, phase, name in [
        (ORIGINAL, "designer", 1, "aim", "r1-v2-preview.jpg"),
        (FRESH, "gamer", 2, "flight", "r3-v2-steer.jpg"),
    ]:
        trial = read(root / "v2" / f"{role}.json")["trials"][number-1]
        key = f"frames/{role}-{number}-{phase}.jpg"
        image = (root / "v2" / key).read_bytes()
        frame = next(f for f in trial["frames"] if f["path"] == key)
        require(hashlib.sha256(image).hexdigest() == frame["sha256"], "comparison frame")
        stills[name] = image
    reset = read(FRESH.parent / "diagnostics.json")["reset"]
    require(reset["sha256"][:12] == runs[2]["builds"][1]["sha"], "v2 diagnostic")
    image = (FRESH.parent / "reset-retry.jpg").read_bytes()
    retry = next(f for f in reset["frames"] if f["tag"] == "retry")
    require(hashlib.sha256(image).hexdigest() == retry["sha256"], "retry frame")
    stills["r3-v2-diagnostic.jpg"] = image
    for ver, count in [(2, 5), (3, 0)]:
        check = read(ORIGINAL / f"original/cue-v{ver}.json")
        require(check["sha256"][:12] == runs[0]["builds"][ver-1]["sha"], "cue version")
        require(len(check["mismatches"]) == count, "cue check")
    data = {"roles": roles(), "runs": runs}
    raw = json.dumps(data, ensure_ascii=False, indent=2)
    # Keep one line per timed delivery in the compact public record.
    raw = re.sub(r"\[\s*\d+(?:,\s*\d+){5}\s*\]", lambda m: " ".join(m[0].split()), raw)
    require(not re.search(r"(?:/(?:home|Users|private|var/folders)/|://|[\w+.-]+@[\w.-]+\.|[\da-f]{32,})", raw), "no machine data")
    outputs = {HERE / "data.js": ("// Generated by checks/extract.py\nexport default " + raw + ";\n").encode()}
    outputs.update({HERE / "scenes" / name: body for name, body in stills.items()})
    for path, body in outputs.items():
        if write and (not path.exists() or path.read_bytes() != body):
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(body)
        require(path.read_bytes() == body, f"source mismatch for {path.name}")
    require(set((HERE / "scenes").iterdir()) == set(outputs) - {HERE / "data.js"}, "extra files")
    print("Verified 3 supervised campaigns, 18 tickets, 18 independent votes, 72 AI flights,")
    print("75 original frames and 648 timed deliveries. Total bytes", sum(map(len, outputs.values())))


if __name__ == "__main__":
    main()
