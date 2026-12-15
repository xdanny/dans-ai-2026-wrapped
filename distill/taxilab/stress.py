"""Replay strict passes on larger fixtures and a five-ride follow-up probe.

Run after taxilab.report. This exploratory check never promotes a failed answer
or changes the grader, input traces, prompts, or recorded three-fixture scores.
"""

import argparse
from collections import Counter
import json
from pathlib import Path
import sqlite3

from .cases import cases, expected, fixture
from .evaluate import CONDITIONS
from .grader import execute
from .local import digest, load, save
from .report import answer, paired

REPLICATES = range(3, 35)
PROBE = "intervening-zone-and-equal-minute"
COMPARISONS = (("base", "skill"), ("base", "reviewed"), ("base", "control"),
               ("control", "skill"), ("control", "reviewed"), ("skill", "reviewed"))


def successor_fixture(case):
    """D visits A, B and A. E visits A twice in the same minute."""
    opening = case.low * 1440 + case.start
    visits = [(1, "A", "D"), (2, "B", "D"), (3, "A", "D"), (4, "A", "E"), (4, "A", "E")]
    rides = [(i, 1, i, opening + t, zone, who, who, "done", 100)
             for i, (t, zone, who) in enumerate(visits, 1)]
    payments = [(i, 1, i, i, "paid", value)
                for i, value in enumerate((20, 50, 80, 40, 60), 1)]
    return (["A", "B"], rides, payments)


def first_difference(case, wanted, got):
    """Find a missing or surplus row without relying on presentation order."""
    target, actual = Counter(map(tuple, wanted)), Counter(map(tuple, got))
    if target == actual:
        return None
    missing, extra = target - actual, actual - target
    before = next(iter(missing), None)
    width = 2 if case.family in ("coverage", "ranking") else 1
    after = next((row for row in extra if before and row[:width] == before[:width]),
                 next(iter(extra), None))
    fields = []
    for i in range(max(len(before or ()), len(after or ()))):
        if before is None or after is None or i >= min(len(before), len(after)) or before[i] != after[i]:
            fields.append(case.columns[i] if i < len(case.columns) else f"column {i + 1}")
    return {"columns": case.columns, "fields": fields,
            "expected": list(before) if before else None, "actual": list(after) if after else None,
            "expectedRows": len(wanted), "actualRows": len(got)}


def trials(case):
    for replicate in REPLICATES:
        yield replicate, fixture(case, replicate)
    if case.family == "comeback":
        yield PROBE, successor_fixture(case)


def replay(case, run):
    sql = answer(run)
    mismatches, errors = [], []
    first = {}
    for label, rows in trials(case):
        target = expected(case, rows)
        try:
            got = execute(rows, sql)
        except (sqlite3.Error, sqlite3.Warning, ValueError, OverflowError) as exc:
            errors.append(label)
            if "firstError" not in first:
                first["firstError"] = {"fixture": label, "message": str(exc)[:350]}
            continue
        diff = first_difference(case, target, got)
        if diff:
            mismatches.append(label)
            if "firstMismatch" not in first:
                first["firstMismatch"] = {"fixture": label, **diff}
            if label == PROBE:
                first["probeMismatch"] = diff
    if errors or mismatches:
        return {"id": run["id"], "task": case.id, "family": case.family,
                "condition": run["condition"], "mismatches": mismatches, "errors": errors, **first}
    return None


def matched(data):
    questions = {c.id: c for c in cases()}
    groups = {}
    for r in data["runs"]:
        condition = r["condition"]
        if condition == "teacher":
            continue
        task = r["task"]
        case = questions.get(task)
        if not case or condition not in CONDITIONS or r["id"] != f"{task}-{condition}":
            raise ValueError(f"Unknown question or condition at {r['id']}")
        if (r["prompt"] != case.prompt or r["model"] != data["model"]
                or r["family"] != case.family or type(r["passed"]) is not bool):
            raise ValueError(f"Invalid comparison at {r['id']}")
        group = groups.setdefault(task, {})
        if condition in group:
            raise ValueError(f"Repeated condition at {r['id']}")
        group[condition] = r
    if not groups or any(set(group) != set(CONDITIONS) for group in groups.values()):
        raise ValueError("Provide at least one task with every condition, without incomplete tasks.")
    return questions, groups


def stress(data):
    questions, strict = matched(data)
    scores = {cond: dict(n=len(strict), strictPassed=0, stressPassed=0, newFailures=0,
                         mismatches=0, errors=0, probeFailures=0, fixturesChecked=0)
              for cond in CONDITIONS}
    failures, identity, sensitivity = [], [], {}
    for task in sorted(strict):
        case = questions[task]
        sensitivity[task] = {}
        for cond in CONDITIONS:
            run = strict[task][cond]
            identity.append([run["id"], run["passed"], digest(answer(run))])
            sensitivity[task][cond] = {"passed": False}
            if not run["passed"]:
                continue
            row = scores[cond]
            row["strictPassed"] += 1
            row["fixturesChecked"] += len(REPLICATES) + int(case.family == "comeback")
            result = replay(case, run)
            if result is None:
                sensitivity[task][cond]["passed"] = True
                row["stressPassed"] += 1
            else:
                failures.append(result)
                row["newFailures"] += 1
                row["mismatches"] += bool(result["mismatches"])
                row["errors"] += bool(result["errors"])
                row["probeFailures"] += PROBE in result["mismatches"] + result["errors"]
    pairs = {f"{a}-{b}": {"strict": paired(strict, a, b), "stress": paired(sensitivity, a, b)}
             for a, b in COMPARISONS}
    return {
        "version": 1, "model": data["model"], "n": len(strict),
        "answersSha256": digest(json.dumps(identity, separators=(",", ":"))),
        "replicates": list(REPLICATES), "probe": PROBE,
        "method": "Exploratory replay of unchanged strict passes. Denominators include all matched "
                  "questions. Failures never become passes. Each comeback pass also faces five rides "
                  "testing an intervening zone and a shared minute. Execution errors count separately "
                  "from row mismatches. An answer can have both.",
        "conditions": scores, "pairs": pairs, "failures": failures,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error("Choose an output path distinct from the original evidence.")
    try:
        report = stress(load(args.input))
    except (OSError, KeyError, ValueError) as exc:
        parser.error(str(exc))
    save(args.output, report)
    for condition, row in report["conditions"].items():
        print(f"{condition:10} strict {row['strictPassed']}/{row['n']}  "
              f"stress {row['stressPassed']}/{row['n']}  "
              f"answers with mismatches {row['mismatches']}, errors {row['errors']}")


if __name__ == "__main__":
    main()
