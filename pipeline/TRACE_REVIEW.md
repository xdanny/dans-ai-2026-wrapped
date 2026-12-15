# Review the Taxi dbt traces

Use the review to pick one command to investigate in each build. Qwen4 suggests a check. Only the independent verifier decides whether a build passed. Keep the notes out of skill extraction, training and scoring.

## Inspect the evidence before inference

Run the commands below from `pipeline/`. After the Taxi runner finishes, select the experiment whose runs you want to examine.

```sh
runs=".demo/experiments/$(cat .demo/active-experiment)/runs"
out="../.local/taxi-reviews.json"
python3 review_traces.py "$runs" --project-only --out "$out"
```

Open the JSON and look under `reviews[run_id].projection`. The top-level keys let the viewer find the original runs. The reviewer sees only the projected list. You can also supply individual run directories or several containers in one command. A container contributes only its immediate children that already have a `run.json`. Check the count when collecting a batch because unfinished runs have no final manifest.

Each entry represents one completed shell command. The first command of attempt 2 has anchor `A2C0`, `attempt: 2` and `command: 0`. To find it in the source, open that attempt’s events file and count only `item.completed` events whose item type is `command_execution`, starting from zero. If an attempt has no completed commands, its marker ends in `NONE` and the command number is null. A reviewer can cite that marker only when the entire run lacks commands.

The projection contains the command exit code and a fixed vocabulary of terms found in the command and its output. For example, a command that mentions `dbt build` might only be writing a script. Even a zero exit code on a compound shell command can hide an earlier error. Revisit the original command before drawing a conclusion.

The model receives no run ID, model identity, treatment label, skill text, user prompt, agent message, private reasoning, raw command or output, verifier result, or expected table rows. Command patterns and repair attempts can still give clues about the treatment.

## Ask local Qwen4 for one check per run

Prepare the [pinned Quail submodule and native Splash](../native/README.md) once. Run one writer per output file. Finish the direct model job first so Quail can hold the engine lock. From `pipeline/` with the shell variables above, run the following.

```sh
../vendor/quail-mlx/.venv-splash/bin/python --version
python3 ../native/runtime.py review ../vendor/quail-mlx/.venv-splash/bin/python review_traces.py "$runs" --out "$out"
python3 review_traces.py "$runs" --verify --out "$out"
```

For the recorded transfer design set `runs=.demo/transfer/runs` instead. For multiple cohorts you can pass the directories together. The projection is the only input to the local model.

Each trace gets its own Quail `AI.MAP` query. The script accepts a recommendation only if its anchor exists, the category is known and the response has the expected fields. It saves each result atomically. After an interruption, repeat the command to resume. To add students to a teacher review, supply their run directories with the same `--out`. Existing completed entries are reused. A changed projection or reviewer model requires a fresh output file.

An invalid response gets one retry. If both responses are invalid, the entry stays pending while other traces continue. The command exits unsuccessfully when any selected trace still needs review. No placeholder recommendations count as completed. A transport failure stops the command and leaves earlier results intact.

## Verify the saved file offline

```sh
python3 review_traces.py --verify --out "$out"
python3 -m unittest -v test_review_traces
```

Verification checks the recorded projection, command numbering, cited anchors, query, model, and review digests. Supplying the original directories also checks the projections against the source events. The digests cover the projected observations and review, so changes invisible to the projection cannot be detected. They do not authenticate the file or establish that a recommendation is correct.

The audit stores the query plan and usage for a valid response. A rejected reply leaves only its digest and request count under `audit.rejected` or `prior_rejections`. The tests use fixtures and an in-memory HTTP transport. They exercise Quail without making any inference calls.
