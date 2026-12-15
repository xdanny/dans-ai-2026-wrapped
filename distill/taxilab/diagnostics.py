"""Measure sensitivity to wording and to a second run with identical requests."""

import argparse
from pathlib import Path

from .cases import cases
from .clarify import comparison, subset
from .evaluate import CONDITIONS, STUDY, material, plan
from .grader import grade
from .local import load, save
from .report import answer, check, paired


def repeat(data, pilot):
    complete = {r["id"]:r for r in data["runs"] if r["condition"]!="teacher"}
    by_id = {c.id:c for c in cases()}
    matched = {condition:{} for condition in CONDITIONS}
    for r in pilot["runs"]:
        new = complete[r["id"]]
        check(new["requestSha256"]==r["requestSha256"], "Pilot request changed")
        check(grade(by_id[new["task"]],r["sql"])["passed"]==r["passed"], "Pilot score changed")
        group=matched[new["condition"]]
        check(new["task"] not in group,"Duplicate pilot answer")
        group[new["task"]]={"first":r,"second":new}
    check(all(set(g)==set(matched["base"]) for g in matched.values()),"Incomplete pilot group")
    result={}
    for name,pairs in matched.items():
        result[name]=dict(paired(pairs,"first","second"),
            before=sum(p["first"]["passed"] for p in pairs.values()),
            after=sum(p["second"]["passed"] for p in pairs.values()),
            sameSql=sum(p["first"]["sql"]==answer(p["second"]) for p in pairs.values()))
    return result


def diagnostics(study):
    data = load(study/"runs.json")
    clarified=load(study/"clarified.json")
    check(clarified["plan"]==plan(data["model"],material(study),subset()),"Follow-up plan differs")
    return {"clarified":comparison(data,clarified), "repeat":repeat(data,load(study/"pilot.json"))}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study",type=Path,default=STUDY)
    parser.add_argument("--write",action="store_true")
    args=parser.parse_args()
    result=diagnostics(args.study)
    file=args.study/"diagnostics.json"
    if args.write:
        save(file,result)
    else:
        check(load(file)==result,"Diagnostic summary is out of date")
    for group,comparison in result.items():
        for name,stats in comparison.items():
            print(group, name, stats["before"],"→",stats["after"], "of",stats["n"])


if __name__=="__main__":
    main()
