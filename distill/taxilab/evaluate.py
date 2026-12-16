"""Run a reproducible, counterbalanced, single-attempt local analyst study."""

import argparse
from dataclasses import asdict
from pathlib import Path
import random

from .cases import cases
from .local import MODEL, completion, digest, load, save
from .grader import grade, score


CONDITIONS = ("base","skill","control","reviewed")
SYSTEM = """You are a SQLite analyst. Give just one SQLite query answering the question, no markdown or explanation. Use only the given schema. Return exactly four columns as requested. The analyst's question takes priority over any general advice."""
ROOT = Path(__file__).resolve().parents[1]
STUDY = ROOT/"study"


def material(folder=STUDY):
    raw = (folder/"SKILL.md").read_text(encoding="utf-8")
    if digest(raw) != load(folder/"distillation.json")["skillSha256"]:
        raise ValueError("Skill digest differs from the frozen distillation")
    return {"base":"", "skill":raw, "control":(folder/"CONTROL.md").read_text(encoding="utf-8"),
            "reviewed":(folder/"REVIEWED.md").read_text(encoding="utf-8")}


def order():
    rng = random.Random(73121)
    questions = list(cases())
    schedule = []
    for family in dict.fromkeys(c.family for c in questions):
        subset = [c for c in questions if c.family == family]
        rng.shuffle(subset)
        for i, c in enumerate(subset):
            pattern = (0, 1, 3, 2)
            schedule.append((c, [CONDITIONS[(i+x)%4] for x in pattern]))
    rng.shuffle(schedule)
    return schedule


def plan(model, guidance, sequence):
    return dict(model=model, system=SYSTEM, temperature=0, maxTokens=1800, replicates=3,
                materialSha256={k:digest(v) for k,v in guidance.items()},
                tasks=[dict(asdict(c),promptSha256=digest(c.prompt),order=conditions) for c, conditions in sequence])


def request(case, condition, guidance, model, journal=None):
    advice = guidance[condition]
    system = SYSTEM + ("\n\n"+advice if advice else "")
    if journal and journal.exists():
        attempt = load(journal)
        answer, metadata = attempt["answer"], attempt["metadata"]
    else:
        answer, metadata = completion(system,case.prompt,model)
        if journal:
            save(journal,{"answer":answer,"metadata":metadata})
    events = [{"kind":"task","text":case.prompt}]
    if advice:
        events.append({"kind":"guide","text":advice})
    events.append({"kind":"answer","text":answer})
    run = dict(metadata,id=case.id+"-"+condition,task=case.id,family=case.family,
               condition=condition,prompt=case.prompt,events=events)
    return score(run,case,answer)


def validate_run(run, case, condition, guidance, model):
    import json
    from .report import answer, check
    rid = case.id + "-" + condition
    check(run["id"] == rid and run["task"] == case.id and run["prompt"] == case.prompt,
          rid+" saved task differs")
    check(run["condition"] == condition and run["model"] == model,rid+" saved settings differ")
    guide = guidance[condition]
    system = SYSTEM+("\n\n"+guide if guide else "")
    body = {"model":model,"messages":[{"role":"system","content":system},
            {"role":"user","content":case.prompt}], "temperature":0, "max_tokens":1800,
            "reasoning_effort":"none","chat_template_kwargs":{"enable_thinking":False},"stream":False}
    check(run["requestSha256"] == digest(json.dumps(body,separators=(",",":"))), rid+" changed request")
    replay = grade(case,answer(run))
    check(all(run[k] == replay[k] for k in ("passed","expected","actual","columns","exampleIndex")),
          rid+" saved score differs")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True,help="Fresh folder. Reuse it to resume.")
    parser.add_argument("--study",type=Path,default=STUDY)
    parser.add_argument("--model",default=MODEL)
    parser.add_argument("--task",choices=[c.id for c in cases()],help="Only one matched group")
    args = parser.parse_args()
    guidance = material(args.study)
    sequence = [(c,o) for c,o in order() if not args.task or c.id==args.task]
    manifest = plan(args.model,guidance,sequence)
    file = args.out/"plan.json"
    if file.exists() and load(file)!=manifest:
        parser.error("Plan changed. Use a new directory.")
    save(file,manifest)
    runs = []
    for case, conditions in sequence:
        for condition in conditions:
            path = args.out/"answers"/(case.id+"-"+condition+".json")
            if not path.exists():
                result = request(case,condition,guidance,args.model,args.out/"raw"/path.name)
                save(path,result)
            run = load(path)
            validate_run(run,case,condition,guidance,args.model)
            runs.append(run)
            print(len(runs),run["id"],run["passed"],run["seconds"],run["error"][:120],flush=True)
    data = dict(version=1,title="Can Qwen4 reuse a procedure?",model=args.model,
                skill=guidance["skill"],control=guidance["control"],reviewedSkill=guidance["reviewed"],
                context="Analyst questions on synthetic taxi dispatch records. One query per condition, three datasets per query.",
                runs=load(args.study/"teachers.json")+runs)
    save(args.out/"runs.json",data)


if __name__ == "__main__":
    main()
