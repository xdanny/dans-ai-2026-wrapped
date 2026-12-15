# Does the 9B model keep the right SQL in a conversation?

Run this **new evaluation** from `training/` after preparing the
[reconstructed inputs](../reproduction/README.md) and starting the
[local SQL server](../LIVE.md). The evaluator sends 680 requests with
reference history, then 680 with the model’s own SQL. It never trains a model.

Use Python 3.12 with SQLite deserialization and the standard library.
`WORK` is the output of `reproduction/prepare.py`. `ARCHIVE` is the
original [CoSQL ZIP](../reproduction/README.md), including the 20 development
databases. Use a private Linux filesystem outside the checkout for `NEW_RUN`.

```bash
export NAME=structured_brief_sql_full_20260602
python3.12 evaluation/evaluate.py --prepared "$WORK" --archive "$ARCHIVE" \
  --arm brief --model "$NAME" --port 18135 --out "$NEW_RUN/eval-brief"
```

Set `NAME` to the exact served ID, for example `brief-9b` for newly trained
weights. The name alone cannot identify a checkpoint. Preserve the adapter
hashes and server settings alongside the run. Use a fresh output directory
for every arm.

| Arm | Default input | Expected response |
|---|---|---|
| `brief` | Rebuilt schema and brief instruction | `QUERY_BRIEF:` followed by a separate `SQL:` line |
| `base`, `direct` | Rebuilt May input, which omitted the schema | Direct SQL |

Add `--schema fixed` for a separate base or direct run with the repaired
schema. Use this control to investigate the context difference. Changing
both schema and training prevents attributing a score change to training alone.

## Read the results

- **Reference history** supplies each earlier answer key verbatim. **Own history**
  carries the model’s extracted SQL, including queries that fail in SQLite.
  If a reply is truncated or yields no single query, the next prompt has an
  empty assistant slot. `missing_prior_sql` counts those slots. Neither mode
  sends the current answer key, future turns, plans or scorer labels.
- **Values** compares executed rows including duplicate counts and column
  positions. An outer `ORDER BY` or `LIMIT` on the reference preserves row
  order. Numeric tolerance is `1e-6` relative and absolute. **Strict** also
  requires matching column names. No string comparison can earn credit.
- **Coverage** is 678 scorable turns out of 680. Turn `cosql_dev:0100:car_1:1`
  has invalid reference syntax. Turn `cosql_dev:0144:wta_1:1` fails UTF-8
  decoding. Both stay in each file with null scores. The 13 empty results
  remain scorable. Report matches alongside both denominators. A fully solved
  dialogue requires every turn to match, so 191 of 193 can qualify.
- **Output** includes private `reference.jsonl` and `own.jsonl` files keyed by
  the same turn IDs. They contain generated SQL, prompt and reply hashes,
  usage, latency and separate generation, extraction, execution and reference
  errors. They omit raw prompts and result rows. `summary.json` appears only
  after both rosters pass validation. It includes file digests, follow-up
  counts, whole dialogues and paired wins. Keep these files private.

The client uses loopback only, temperature zero, thinking off, 512 output
tokens and a 180-second request timeout. Transport errors or a wrong model
stop the run. The two modes run sequentially, so server caching may affect
latency. These are new measurements. They cannot restore missing historical
requests or replace an earlier score.

Before any request, the evaluator checks the original ZIP digest, database
digests, input bytes, ordered IDs and reference outcomes. It executes one
read-only statement at a time in memory with a function allowlist, a 384 MiB
SQLite heap ceiling, a four-second progress deadline, about 25 million VM
instructions, 20,000 rows and 1 MiB of returned cell data per statement.
Only the pinned references receive CoSQL’s split-operator cleanup.

## Test on CPU

```bash
WORK="$WORK" ARCHIVE="$ARCHIVE" python3.12 -B -m unittest -v evaluation.test_evaluation
```

The full test supplies a constant SQL reply for all 1,360 requests, checks
both output files and removes the temporary results. It makes no HTTP calls.
Without the two environment variables the small tests run on synthetic data.
