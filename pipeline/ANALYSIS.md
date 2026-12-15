# Reproduce the Taxi comparison

The [protocol](study/PROTOCOL.md) asks whether a trace-derived skill helps Qwen4
deliver a working dbt project in its first 300 seconds. Run these commands from
the repository root with Python 3.9 or later. They use the standard library and
work offline.

```sh
python3 pipeline/analyze.py
python3 -B pipeline/test_analyze.py
```

The analyzer reads `pipeline/study/results/runs.json` and writes
`pipeline/study/results/summary.json`. To inspect an incomplete cohort, provide
a separate output path and opt in to a partial report.

```sh
python3 pipeline/analyze.py --partial --in /tmp/runs.json --out /tmp/partial.json
```

For a site build, import `analyze` from `pipeline.analyze` and call
`analyze(payload, partial=False)` on the parsed JSON object. It returns a
dictionary and raises `ValueError` on invalid records. It never calls a model
or reruns the grader.

## What goes in

The input object has `schema` equal to 1, `scheduleSha256` for the exact bytes
of [schedule.json](study/schedule.json), and a `runs` array of completed
`run.json` records. Each attempt also has an integer `commands` count of
completed command executions. Preserve failed commands in that count.

The analyzer checks the slot assignment, model, provider, skills, prompt hashes,
budgets, attempt sequence, outcome flags, timestamps and repeated input receipt
hashes. It rejects duplicate or unknown slots. The records alone cannot
authenticate the underlying files or establish how the attempts were run.
Use [recheck.py](recheck.py) to inspect the delivered database and exports.

Full mode requires all 144 projects. Partial mode accepts any subset of finished
projects, including an empty set. A rejected first attempt must include its
completed repair. Leave interrupted projects out until they finish. Missing
projects stay visible in coverage and contribute no score. Interrupted attempts
that were later rerun require the runner's separate interruption log.

## Read the summary

`schema`, `scheduleSha256`, `model` and `complete` identify the cohort.
`coverage` reports planned and completed projects, the count excluded, every
missing slot ID in schedule order, total attempts and timeouts, and counts of
complete, partial and empty three-condition blocks. An empty denominator yields
`null` for a rate, difference or percentile.

### Results by condition

Each of `conditions.standard`, `conditions.general` and `conditions.trace` has
four entries.

| Entry | Unit and denominator |
| --- | --- |
| `first` | First attempt of every completed project |
| `repair` | Second attempt of projects rejected on their first attempt |
| `final` | Last decision per project, with time, commands and recorded token use summed across its attempts |
| `stability.first`, `stability.final` | Repetition two minus repetition one on the same input. `changedInputs` lists the inputs whose decisions changed. |

`n`, `accepted` and `pct` report the original verifier's results. A valid
delivery at timeout still counts. `normal`, `timeouts` and `otherExits` count
exit codes 0, 124 and all others respectively. Their matching successes are
`normalAccepted`, `timeoutAccepted` and `otherAccepted`. For `final`, these
describe the last attempt. `hadTimeout` counts projects with any timeout in
the group.

`seconds` gives `min`, `p25`, `median`, `p75`, `max` and `total` from recorded
agent elapsed times including tools and timeouts. Outside verification time is
excluded. Quartiles interpolate linearly at index `(n - 1) × q` in sorted data.
`commands` totals the completed commands. `tokens.reported` and `tokens.missing`
count attempts. The runner emits all zeros when no usage event arrives, so an
absent, empty or all-zero usage record contributes no token counts. `input`,
`cachedInput` and `output` sum only reported usage and are `null` if none exists.
Cached input is part of input. Timing and usage are descriptive.

`independent` counts successful clean audits. `disagreements` and
`receiptChanges` count conflicts with the original verifier and changes to
the workspace receipt. `diagnostics` lists the affected slot IDs and attempts
under `auditDisagreements`, `receiptChanges` and `otherExits`. In a disagreement,
`accepted` is the original verifier's decision. These flags never alter a grade.

### Matched differences

The primary estimate is `comparisons["trace-standard"].first.deltaPp`.
`trace-general` compares the trace skill with the similarly sized checklist.
Each comparison reports `first` and `final`. Each matches only runs with the
same service, month and repetition. Partial comparisons can have different
pair counts when a third condition is missing.

A gain means only the trace project passed. A loss means only the comparison
project passed. Ties split into `bothAccepted` and `bothRejected`.
`deltaPp` equals `100 × (gains − losses) / pairs`. The breakdowns are
`byService`, `byRep` and `byServiceRep`, keyed by `green` or `yellow` and
repetition strings `1` or `2`. Stability uses the same counts with repetition
two in the trace position.

Each first-attempt comparison includes twelve `months` with `month`, `pairs`
and `deltaPp`. A full month has four paired differences. Incomplete cohorts
have `uncertainty` equal to `null`. Full cohorts use the schedule seed for
20,000 draws of twelve whole months with replacement, in January-to-December
index order using Python's `random.Random(seed).randrange(12)`. `ci95Pp` holds
the interpolated 2.5th and 97.5th percentiles. The two comparisons use identical
resampling indices.

`signFlipP` is the fraction of all 4,096 month sign assignments with an absolute
effect at least as large as observed. `extremeAssignments` and `signAssignments`
give the numerator and denominator. Every zero-effect month retains both signs.
This reference assumes symmetry within months. Dependence over time and the
single engineering task limit how broadly these results apply.
