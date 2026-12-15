"""Exploratory follow-up. Change only the requested projection text in shifts."""

import argparse
from dataclasses import dataclass
from pathlib import Path

from .cases import Case
from .evaluate import CONDITIONS, STUDY, material, order, plan, request
from .grader import grade
from .local import MODEL, load, save
from .report import answer, check, paired


@dataclass(frozen=True)
class ExplicitCase(Case):
    @property
    def prompt(self):
        if self.family != "shifts":
            raise ValueError("This diagnostic is for session questions only")
        original = super().prompt
        prefix, suffix = original.split(f"Return each {self.axis} with rides, ")
        measure = suffix.split("greatest sum of ")[1].split(" for any one")[0]
        return (prefix + "Return exactly four columns in this order. "
                f"First, the {self.axis} ID. Second, the number of sessions. "
                f"Third, the largest number of rides in one session. Fourth, the greatest sum of {measure} "
                f"in one session. Only include a {self.axis} with eligible rides in the period. "
                "The two maxima are independent.\nReturn exactly the requested columns in order. Row order is irrelevant.")


def subset():
    return [(ExplicitCase(**vars(c)),conditions) for c,conditions in order() if c.family=="shifts"]


def comparison(original, diagnostic):
    rows = {r["id"]:r for r in original["runs"] if r["family"]=="shifts"}
    updated = {r["id"]:r for r in diagnostic["runs"]}
    required = {c.id+"-"+cond for c,conds in subset() for cond in conds}
    check(len(updated)==len(diagnostic["runs"]) and set(updated)==required, "Incomplete session diagnostic")
    result = {}
    for cond in CONDITIONS:
        pairs = {}
        for case, _ in subset():
            rid = case.id+"-"+cond
            old, new = rows[rid], updated[rid]
            check(new["prompt"] == case.prompt and old["model"] == new["model"],rid+" changed prompt or model")
            check(new["condition"] == cond and new["task"] == case.id,rid+" wrong condition")
            check(grade(case,answer(new))["passed"] == new["passed"],rid+" score differs")
            pairs[case.id] = {"original":old,"clear":new}
        result[cond] = dict(paired(pairs,"original","clear"),
                            before=sum(p["original"]["passed"] for p in pairs.values()),
                            after=sum(p["clear"]["passed"] for p in pairs.values()))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",required=True,type=Path)
    parser.add_argument("--study",default=STUDY,type=Path)
    parser.add_argument("--model",default=MODEL)
    args = parser.parse_args()
    guidance = material(args.study)
    sequence = subset()
    manifest = plan(args.model,guidance,sequence)
    file = args.out/"plan.json"
    if file.exists() and load(file)!=manifest:
        parser.error("Plan changed. Choose a new directory.")
    save(file,manifest)
    runs = []
    for case,conditions in sequence:
        for condition in conditions:
            path = args.out/"answers"/(case.id+"-"+condition+".json")
            if not path.exists():
                save(path,request(case,condition,guidance,args.model,args.out/"raw"/path.name))
            run = load(path)
            runs.append(run)
            print(run["id"],run["passed"],flush=True)
    save(args.out/"clarified.json",{"version":1,"plan":manifest,"runs":runs})


if __name__=="__main__":
    main()
