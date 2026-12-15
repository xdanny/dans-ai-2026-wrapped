"""Verify the recording, rescore a formatting change and embed the offline replay."""

import argparse
import json
from pathlib import Path

if __package__:
    from .runtime.reward import TASKS
    from .runtime.verify_policy import DEFAULT_PATH, read_record, verify
else:
    from runtime.reward import TASKS
    from runtime.verify_policy import DEFAULT_PATH, read_record, verify


PAGE = Path(__file__).with_name("policy.html")
START = '<script id="replay" type="application/json">'
END = "</script>"


def remove_backticks(reply):
    """Only unwrap one complete inline code span. Never extract or rewrite code."""
    if len(reply) > 2 and reply.startswith("`") and reply.endswith("`") and reply.count("`") == 2:
        return reply[1:-1]
    return reply


def result(score):
    return {
        "reward": score["reward"],
        "error": score.get("error"),
        "actual": [test["actual"] for test in score["tests"]],
    }


def build(record):
    checked = verify(record)  # Recompute every original score using runtime/reward.py.
    rows = {(row["name"], row["passes"]): row for row in record["runs"]}
    tasks = []
    edited = 0
    revised = [0, 0]
    for task in TASKS:
        pair = []
        for column, depth in enumerate((1, 4)):
            row = rows[task.name, depth]
            reply = row["reply"]
            revised_reply = remove_backticks(reply)
            edited += int(revised_reply != reply)
            score = task.score(revised_reply)
            revised[column] += score["reward"]
            pair.append({
                "depth": depth,
                "tokens": row["usage"]["completion_tokens"],
                "finish": row["finish"],
                "reply": reply,
                "unwrapped": revised_reply,
                "recorded": result(row["score"]),
                "diagnostic": result(score),
            })
        tasks.append({
            "name": task.name,
            "question": task.question,
            "fields": task.fields,
            "cases": task.tests,
            "pair": pair,
        })
    return {
        "system": record["system"],
        "timestamp": record["timestamp"],
        "recorded": [checked["base_passes"], checked["adapter_passes"]],
        "diagnostic": revised,
        "edited": edited,
        "tasks": tasks,
    }


def render(html, data):
    if html.count(START) != 1:
        raise ValueError("Expected one embedded replay in policy.html")
    head, tail = html.split(START)
    _, marker, foot = tail.partition(END)
    if not marker:
        raise ValueError("Missing closing script tag")
    # Keep model replies inert even when they contain literal HTML.
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return head + START + encoded + END + foot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Report stale data without writing.")
    args = parser.parse_args()
    data = build(read_record(DEFAULT_PATH))
    html = PAGE.read_text(encoding="utf-8")
    updated = render(html, data)
    if args.check and html != updated:
        parser.exit(1, "The replay is stale. Run build_replay.py to refresh it.\n")
    if not args.check:
        PAGE.write_text(updated, encoding="utf-8")
    print(json.dumps({key: data[key] for key in ("recorded", "diagnostic", "edited")}))


if __name__ == "__main__":
    main()
