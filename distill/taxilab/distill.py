"""Turn successful teachers' transferable procedures into a frozen skill."""

import argparse
from pathlib import Path

from .cases import cases
from .local import MODEL, completion, digest, load, save
from .teachers import peak

SYSTEM = """You edit a short reusable skill for a SQLite analyst working on versioned taxi data. Work only from the accepted procedures below. Produce concise Markdown containing practical reasoning steps and broadly reusable SQLite idioms. Start with a heading. Highlight ordering pitfalls, aggregation grain, money, sequence windows, empty groups, and service-day fences that the teachers mention. Under 360 words. No case names, sample numbers, literal thresholds, row values, completed queries, grading instructions or task-specific answers. No preamble or code fences."""
FRONT = """---
name: taxi-dispatch
description: Use when analyzing corrected dispatch and payment records in SQLite.
---

"""


def sources(directory):
    teachers = [load(directory/(case.id+".json")) for case in cases(True)]
    notes = []
    for t in teachers:
        if t["passed"]:
            note = next(ev["text"] for ev in t["events"] if ev["kind"] == "procedure")
            notes.append({"source":t["id"], "procedure":note})
    if not notes:
        raise RuntimeError("No verified teacher procedures to distill")
    return teachers, notes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--teachers",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    parser.add_argument("--model",default=MODEL)
    args = parser.parse_args()
    if (args.out/"SKILL.md").exists():
        parser.error("Choose an empty output directory to avoid changing a frozen skill")
    teachers, notes = sources(args.teachers)
    prompt = "\n\n".join(n["procedure"] for n in notes)
    text, log = completion(SYSTEM,prompt,args.model,1200)
    if not text.strip() or log["finish"] != "stop":
        raise RuntimeError("Distillation incomplete")
    skill = FRONT + text.strip() + "\n"
    args.out.mkdir(exist_ok=True,parents=True)
    (args.out/"SKILL.md").write_text(skill,encoding="utf-8")
    save(args.out/"teachers.json", teachers)
    save(args.out/"distillation.json",dict(log, sources=[n["source"] for n in notes],
         system=SYSTEM, proceduresSha256=digest(prompt), skillSha256=digest(skill),
         peakJobs=peak(teachers)))
    print(skill)


if __name__ == "__main__":
    main()
