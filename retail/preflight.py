"""Verify the frozen answer key two ways before any participant sees an input."""

from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
import tempfile

from retail import grade, inputs, oracle, probe

ROOT = Path(__file__).resolve().parent


def run(output):
    rows = {}
    with tempfile.TemporaryDirectory() as work:
        micro = Path(work) / "challenge"
        probe.make(micro)
        for label in [*(x[0] for x in inputs.panels()), "challenge"]:
            source = micro if label == "challenge" else ROOT / "data" / label
            recs, first, last = oracle.load(source)
            ref = oracle.expected(recs, first, last)
            result = grade.rebuild(
                ROOT / "solution", source, ref, output.parent / (label + ".log")
            )
            if not result["pass"]:
                raise RuntimeError(f"Reference build failed on {label}: {result}")
            rows[label] = {
                "inputs": len(recs),
                "tables": oracle.fingerprints(ref),
                "queries": [oracle.row_hash(table) for table in oracle.answers(ref)],
                "quietDays": len(oracle.answers(ref)[0]),
                "reasons": dict(Counter(r[1] for r in ref["exceptions"])),
                "referenceBuild": result["build"],
            }
            print(label, len(recs), "rows, both calculations agree", flush=True)
    output.write_text(json.dumps(rows, indent=2) + "\n")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    run(args.out)
