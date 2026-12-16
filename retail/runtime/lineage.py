"""Reconstruct the extraction prompt and identify teacher skill text in its examples."""

import argparse
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

from retail import experiment, export, grade, plan
from retail.runtime import extract, teachers


def audit(raw_teachers=None, recorded_answer=None):
    """Only the public teacher skills and event references leave this function."""
    source = plan.read(extract.BUNDLE)
    answer = plan.read(extract.DERIVED)
    prompt = extract.prompt(extract.BUNDLE)
    rendered = extract.render(extract.BUNDLE, answer)
    target = extract.HERE / "distilled/dbt-duckdb/SKILL.md"
    if rendered.encode() != target.read_bytes():
        raise ValueError("Skill body differs from the checked extraction")
    if recorded_answer is not None:
        raw = plan.read(recorded_answer / "answer.json")
        log = (recorded_answer / "events.jsonl").read_bytes()
        events = [json.loads(row) for row in log.split(b"\n") if row]
        if (
            raw != {"steps": answer["steps"]}
            or events[-1]["type"] != "turn.completed"
            or events[-1]["usage"] != answer["usage"]
            or any(
                e.get("item", {}).get("type")
                not in (None, "agent_message", "reasoning")
                for e in events
            )
            or target.read_bytes() != (recorded_answer / "SKILL.md").read_bytes()
        ):
            raise ValueError("Unexpected extraction messages, usage or final skill")

    return {**teacher_inputs(source, raw_teachers), "promptBytes": len(prompt)}


def teacher_inputs(source, raw_teachers=None):
    """Check the two inputs and their recorded reads independently of any proposed skill."""
    with TemporaryDirectory() as tmp:
        work = Path(tmp) / "workspace"
        receipt = teachers.stage(work)
        staged = Path(tmp) / "receipt.json"
        experiment.write(staged, receipt)
        digest = grade.digest(staged)
        skills = {}
        for name in receipt["selectedSkills"]:
            path = ".codex/skills/" + name + "/SKILL.md"
            body = (work / path).read_text()
            if receipt["files"][path] != plan.sha(body.encode()):
                raise ValueError("Incorrect skill digest")
            skills[name] = {"body": body, "sha256": receipt["files"][path]}

    reads = []
    for run in source["runs"]:
        if run["stagedSha256"] != digest:
            raise ValueError("Changed teacher workspace")
        commands = run["events"]
        captures = [
            event
            for event in commands
            if event["exit"] == 0
            and all(
                f".codex/skills/{name}/SKILL.md" in event["command"] for name in skills
            )
        ]
        if len(captures) != 1:
            raise ValueError("Expected one successful read of both skills")
        [read] = captures
        if raw_teachers is not None:
            folder = raw_teachers / run["run"]
            raw = (folder / "events.jsonl").read_bytes()
            if (
                plan.sha(raw) != run["eventsSha256"]
                or extract.events(raw) != commands
                or grade.digest(folder / "receipt.json") != digest
            ):
                raise ValueError("The projection differs from the recorded teacher run")
            command = json.loads(raw.split(b"\n")[read["line"] - 1])["item"]
            if not all(
                s["body"] in command["aggregated_output"] for s in skills.values()
            ):
                raise ValueError("The recorded read omitted a staged skill")
        matches = {}
        for name, skill in skills.items():
            body = skill["body"]
            lines = re.findall(r"^\d+\. .+$", body, re.MULTILINE)
            if len(lines) != 5:
                raise ValueError("Expected five numbered lines")
            matches[name] = {
                "header": f"name: {name}" in read["output"],
                "numberedLines": [
                    i
                    for i, line in enumerate(lines, 1)
                    if any(line in event["output"] for event in commands)
                ],
            }
        reads.append({"run": run["run"], "line": read["line"], "matches": matches})
    return {"skills": skills, "reads": reads}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--raw-teachers", type=Path)
    cli.add_argument("--recorded-answer", type=Path)
    args = cli.parse_args()
    evidence = audit(args.raw_teachers, args.recorded_answer)
    export.write(args.destination, "teacher-sources.json", evidence)
    for name in evidence["skills"]:
        observations = [read["matches"][name] for read in evidence["reads"]]
        print(
            name,
            sum(x["header"] for x in observations),
            "headers,",
            sum(len(x["numberedLines"]) == 5 for x in observations),
            "sets of numbered lines",
        )
