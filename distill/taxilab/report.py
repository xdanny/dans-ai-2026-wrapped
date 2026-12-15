"""Recompute the evidence, including SQL execution, with no network or model."""

import argparse
from collections import Counter
import json
from pathlib import Path
from statistics import median

from .cases import FAMILIES, cases
from .evaluate import CONDITIONS, STUDY, SYSTEM, material, order, plan
from .grader import grade
from .local import digest, load, save
from .teachers import peak


def answer(run):
    texts = [e["text"] for e in run["events"] if e["kind"] == "answer"]
    if len(texts) != 1:
        raise ValueError(f"{run['id']} needs exactly one answer")
    return texts[0]


def check(value, detail):
    if not value:
        raise ValueError(detail)


def verify(study):
    data = load(study/"runs.json")
    meta = load(study/"distillation.json")
    guides = material(study)
    manifest = load(study/"plan.json")
    schedule = order()
    check(manifest == plan(data["model"],guides,schedule), "Plan does not match frozen tasks and guides")
    check(guides["skill"] == data["skill"] and guides["reviewed"] == data["reviewedSkill"]
          and guides["control"] == data["control"],"Viewer materials differ from the frozen files")
    teachers = load(study/"teachers.json")
    check(teachers == data["runs"][:len(teachers)],"Teacher traces differ")
    check(peak(teachers) == meta["peakJobs"],"Teacher concurrency mismatch")
    sources = [r for r in teachers if r["passed"]]
    check(meta["sources"] == [r["id"] for r in sources], "Teacher admission mismatch")
    notes = "\n\n".join(next(e["text"] for e in r["events"] if e["kind"]=="procedure") for r in sources)
    check(digest(notes) == meta["proceduresSha256"],"Teacher procedure digest mismatch")
    by_task = {case.id:case for case in [*cases(True), *cases()]}
    ordered = [case.id for case in cases(True)] + [case.id+"-"+condition
                for case,conditions in schedule for condition in conditions]
    check(ordered == [r["id"] for r in data["runs"]], "Run order or coverage changed")
    for run in data["runs"]:
        rid = run["id"]
        c = by_task[run["task"]]
        check(run["prompt"] == c.prompt and run["family"] == c.family, rid+" question mismatch")
        if run["condition"] == "teacher":
            check(c.id==rid and rid.startswith("sol-"),rid+" teacher mismatch")
        else:
            guide = guides[run["condition"]]
            check(rid == c.id+"-"+run["condition"],rid+" task mismatch")
            check(run["model"] == data["model"],rid+" changed model")
            check([e["text"] for e in run["events"] if e["kind"]=="guide"] == ([guide] if guide else []),
                  rid+" guidance mismatch")
            system = SYSTEM+("\n\n"+guide if guide else "")
            body = {"model":data["model"],"messages":[{"role":"system","content":system},
                    {"role":"user","content":c.prompt}], "temperature":0, "max_tokens":1800,
                    "reasoning_effort":"none","chat_template_kwargs":{"enable_thinking":False},"stream":False}
            check(digest(json.dumps(body,separators=(",",":")))==run["requestSha256"],rid+" request mismatch")
        replay = grade(c, answer(run))
        for key in ("passed","expected","actual","columns","exampleIndex"):
            check(run[key] == replay[key],f"{rid} replay mismatch at {key}")
        check([d["passed"] for d in run["checks"]] == [d["passed"] for d in replay["checks"]],
              rid+" dataset mismatch")
    if "quail" in data:
        from quail_bridge.verify import verify as check_annotations
        check_annotations(data)
    return data


def distribution(runs):
    n = len(runs)
    return {"n":n,"passed":sum(r["passed"] for r in runs),
            "seconds":round(sum(r["seconds"] for r in runs),3),
            "medianSeconds":round(median(r["seconds"] for r in runs),3) if runs else None,
            "input":sum(r["tokens"]["input"] for r in runs),
            "output":sum(r["tokens"]["output"] for r in runs),
            "families":{f:sum(r["passed"] for r in runs if r["family"]==f) for f in FAMILIES}}


def paired(by_task, left, right):
    counts = Counter()
    wins, losses = [], []
    for task in sorted(by_task):
        pair = by_task[task]
        values = (pair[left]["passed"],pair[right]["passed"])
        label = {(False,False):"neither",(True,True):"both",(False,True):"wins",(True,False):"losses"}[values]
        counts[label] += 1
        if label == "wins":
            wins.append(task)
        if label == "losses":
            losses.append(task)
    n = len(by_task)
    return {"n":n,"net":len(wins)-len(losses),"wins":wins,"losses":losses,
            "neither":counts["neither"],"both":counts["both"]}


def summary(data):
    all_runs = data["runs"]
    by_task = {}
    groups = {c:[] for c in ("teacher",*CONDITIONS)}
    for run in all_runs:
        condition = run["condition"]
        if condition != "teacher":
            entry = by_task.setdefault(run["task"],{})
            check(condition not in entry, "Duplicate query")
            entry[condition] = run
        groups[condition].append(run)
    check(all(set(row)==set(CONDITIONS) for row in by_task.values()), "Unmatched query")
    return {"version":1,"model":data["model"], "n":len(by_task),
            "conditions":{k:distribution(v) for k,v in groups.items()},
            "pairs":{f"{a}-{b}":paired(by_task,a,b) for a,b in (
                ("base","skill"),("base","reviewed"),("base","control"),
                ("control","skill"),("control","reviewed"),("skill","reviewed"))},
            "quailRequests":data.get("quail",{}).get("requests",0)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study",type=Path,default=STUDY)
    parser.add_argument("--write",action="store_true",help="Save summary after verification")
    args = parser.parse_args()
    data = verify(args.study)
    result = summary(data)
    dest = args.study/"summary.json"
    if args.write:
        save(dest,result)
    else:
        check(result == load(dest),"Stored summary differs")
    print(f"Verified {len(data['runs'])} answers on three datasets each.")
    for name,row in result["conditions"].items():
        print(f"{name:10} {row['passed']}/{row['n']}  median {row['medianSeconds']} s")
    for pair,row in result["pairs"].items():
        print(f"{pair:18} {len(row['wins'])} gained, {len(row['losses'])} lost")
    print(f"Quail reviewed {result['quailRequests']} answers.")


if __name__ == "__main__":
    main()
