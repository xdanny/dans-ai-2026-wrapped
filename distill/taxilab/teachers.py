"""Launch isolated, read-only headless Sol teachers. Keep only observable work."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import time

from .cases import cases, database, fixture
from .grader import score


MODEL = "gpt-6.2-sol"
SCHEMA = {"type":"object", "properties":{"sql":{"type":"string"}, "procedure":{"type":"string"}},
          "required":["sql","procedure"], "additionalProperties":False}
TEACH = """Solve the analyst question below. You may only run sqlite3 -readonly trips.db with SELECT statements in this directory. Use it at least once to test your complete SQL. Do not write files, inspect any other directory, use web or call other agents. Respond with a single executable SQLite SELECT/WITH query in sql and a short transferable checklist (under 110 words) in procedure. Do not include numeric answers, actual sample values or finished SQL in the checklist. State useful ordering and data grain rules. Only your public answer and commands will be shown.

"""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def public(text, directory):
    s = str(text).replace(directory, ".").replace(str(Path.home()), "~")
    s = re.sub(r"/(?:private/)?var/folders/[^\s'\"]+", "[temporary]", s)
    return s[:3600]


def one(case, out):
    with TemporaryDirectory(prefix="taxi-") as directory:
        root = Path(directory)
        with closing(database(fixture(case), str(root/"trips.db"))):
            pass
        (root/"shape.json").write_text(json.dumps(SCHEMA))
        args = ["codex","exec","--ephemeral","--ignore-user-config","--skip-git-repo-check",
                "-c",'approval_policy="never"',"-c",'model_reasoning_effort="low"',
                "-s","read-only","-m",MODEL,"--output-schema","shape.json","--json","-"]
        started = now()
        before = time.monotonic()
        result = subprocess.run(args,cwd=root,input=TEACH+case.prompt,text=True,
                                capture_output=True,timeout=420)
        seconds = round(time.monotonic()-before,3)
        finished = now()
        events = [{"kind":"task", "text":case.prompt}]
        usage = {}
        answer = {}
        for line in result.stdout.splitlines():
            if not line.startswith("{"):
                continue
            row = json.loads(line)
            if row["type"] == "turn.completed":
                usage = row["usage"]
            elif row["type"] == "item.completed":
                item = row["item"]
                if item["type"] == "command_execution":
                    events.extend([{"kind":"command","text":public(item.get("command",""),directory)},
                                   {"kind":"result","text":public(item.get("aggregated_output",""),directory),
                                    "exit":item.get("exit_code")}])
                if item["type"] == "agent_message" and item.get("phase") != "commentary":
                    try:
                        answer = json.loads(item["text"])
                    except ValueError:
                        continue
        if result.returncode or not isinstance(answer,dict) or not answer.get("sql") or not usage:
            raise RuntimeError(f"{case.id} needs a new attempt. Codex exit {result.returncode}. "
                               + public(result.stderr[-350:], directory))
        events += [{"kind":"answer","text":answer["sql"]},
                   {"kind":"procedure","text":answer["procedure"]}]
        run = dict(id=case.id, task=case.id, family=case.family, condition="teacher",
                   prompt=case.prompt, model=MODEL, seconds=seconds, started=started, finished=finished,
                   tokens={"input":usage["input_tokens"], "output":usage["output_tokens"],
                           "cached":usage.get("cached_input_tokens",0)}, events=events)
        score(run,case,answer["sql"])
        (out/(case.id+".json")).write_text(json.dumps(run,indent=2)+"\n")
        print(case.id, run["passed"], seconds, run["error"], flush=True)
        return run


def peak(runs):
    active = maximum = 0
    for _, delta in sorted((r[k],delta) for r in runs for k,delta in (("started",1),("finished",-1))):
        active += delta
        maximum = max(maximum, active)
    return maximum


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--parallel",type=int,default=10,choices=range(1,11))
    args = parser.parse_args()
    for tool in ("codex","sqlite3"):
        if not shutil.which(tool):
            parser.error(f"{tool} missing from PATH")
    args.out.mkdir(parents=True,exist_ok=True)
    work = [c for c in cases(True) if not (args.out/(c.id+".json")).exists()]
    with ThreadPoolExecutor(max_workers=args.parallel) as pool:
        futures = [pool.submit(one,c,args.out) for c in work]
        for future in futures:
            future.result()
    runs = [json.loads((args.out/(c.id+".json")).read_text()) for c in cases(True)]
    print("Maximum concurrent Codex jobs",peak(runs))


if __name__ == "__main__":
    main()
