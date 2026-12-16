"""Check Splash effort and account for work up to the 900-second cutoffs."""

import re
from datetime import time

from retail import plan
from retail.restart import trial
from retail.runtime.results import usage


def requests(logs):
    """Keep token counts, elapsed whole seconds and local cancellation status.

    Link the two records by request ID. A cancelled request can finish logging
    after the client exits and the next workspace opens.
    """

    def seconds(line):
        clock = time.fromisoformat(line[:8])
        return 3600 * clock.hour + 60 * clock.minute + clock.second

    result = {}
    for path in logs:
        key = None
        pending = {}
        for line in path.read_text(errors="replace").splitlines():
            match = re.search(r" (Start|Recorded) [0-9]+/32 ([^ ]+)", line)
            if match:
                key = match[2] if match[1] == "Start" else None
                if key:
                    result.setdefault(key, [])
            n = re.search(r"Started · request ([0-9]+) · input ([0-9,]+)", line)
            if n and key is not None:
                if n[1] in pending:
                    raise ValueError("Duplicate local request")
                if not re.search(r"· effort xhigh · thinking on(?:\s|$)", line):
                    raise ValueError("Splash did not confirm xhigh reasoning")
                info = {
                    "input": int(n[2].replace(",", "")),
                    "cached": None,
                    "output": None,
                    "cancelled": None,
                    "effort": "xhigh",
                }
                pending[n[1]] = (info, seconds(line))
                result[key].append(info)
            end = re.search(
                r"(Done|Cancelled) · request ([0-9]+) · input ([0-9,]+) .*?output ([0-9,]+)",
                line,
            )
            if end and end[2] in pending:
                info, start = pending.pop(end[2])
                if info["input"] != int(end[3].replace(",", "")):
                    raise ValueError("Input size changed within a request")
                cache = re.search(r"· cached ([0-9,]+)", line)
                if cache:
                    info["cached"] = int(cache[1].replace(",", ""))
                    if info["cached"] > info["input"]:
                        raise ValueError("Cached tokens exceed input tokens")
                info.update(
                    output=int(end[4].replace(",", "")),
                    cancelled=end[1] == "Cancelled",
                    seconds=(seconds(line) - start) % 86400,
                )
    return result


def checked(root, logs):
    records = trial.complete(root)
    launches = requests(logs)
    if set(launches) != {r["slot"]["id"] for _, r in records}:
        raise ValueError("Missing or unexpected Splash launch headers")
    output = {}
    for folder, r in records:
        name = r["slot"]["id"]
        calls = launches[name]
        receipt = plan.read(folder / "activation.json")
        if r["slot"]["arm"] == "sol":
            if calls or receipt is not None:
                raise ValueError("Unexpected local relay record on a hosted attempt")
        else:
            if not calls or len(calls) != len(receipt["streams"]):
                raise ValueError("Request count differs from the relay for " + name)
            for i, (call, stream) in enumerate(
                zip(calls, receipt["streams"], strict=True)
            ):
                cutoff = i == len(calls) - 1 and r["exit"] == 124
                if stream.get("status") != 200 or (
                    "error" in stream
                    and not (cutoff and stream["error"] == "disconnected")
                ):
                    raise ValueError("Review relay error in " + name)
                if call["cancelled"] and not cutoff:
                    raise ValueError("Unexpected cancellation in " + name)
                if call["input"] >= trial.harness.COMPACT:
                    raise ValueError("Check compaction status in " + name)
        if any(c["cancelled"] is None for c in calls):
            raise ValueError("Missing completion or cancellation in " + name)
        totals = usage(folder, r, calls)
        if totals is None:
            # A hosted cutoff can precede the turn-level usage event. Keep the
            # attempt and show missing usage instead of charging zero tokens.
            if calls or r["exit"] == 0:
                raise ValueError("Unexpected missing usage for " + name)
        elif any(totals[k] is None for k in ("input", "cached", "output")):
            raise ValueError("Incomplete token counts for " + name)
        output[name] = {"usage": totals, "localRequests": calls or None}
    return output
