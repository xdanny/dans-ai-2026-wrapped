# Quail review, native Splash

The [Taxi transfer study](../../pipeline/README.md) is the main experiment. Its command reviewer imports this module, and the earlier SQLite appendix uses it to annotate proposed queries. The runtime entry point is [native/runtime.py](../../native/runtime.py). There is no separate model gateway or API key to configure.

## Verify the recorded SQL notes offline

~~~sh
cd distill
python3 -m quail_bridge.verify study/runs.json
python3 -m unittest quail_bridge.test_bridge
~~~

The verifier reconstructs each model document from the question and proposed SQL. It checks hashes, coverage and the taxonomy. It cannot certify that a suggestion is correct. SQLite and the reference calculation decide whether the query passed.

## Generate a new set of notes

Follow [native setup](../../native/README.md). From the repository root, finish the agent job before launching the review job. Quail uses its own native Splash process and a pinned revision in `vendor/quail-mlx`. These commands create new files outside the signed-off recordings.

~~~sh
mkdir -p .local/sqlite
cd distill
python3 ../native/runtime.py agent python3 -m taxilab.evaluate --out ../.local/sqlite
python3 ../native/runtime.py review ../vendor/quail-mlx/.venv-splash/bin/python \
    -m quail_bridge ../.local/sqlite/runs.json ../.local/sqlite/reviewed.json
python3 -m quail_bridge.verify ../.local/sqlite/reviewed.json
~~~

`AI.MAP` receives the same question and proposed answer for each eligible row. It sees no score, expected result or condition name. Teacher runs and missing answers are excluded. `tag` and `analysis` are model suggestions, distinct from the user’s browser annotations. For the dbt trace projection and its narrower set of observables, read [Trace review](../../pipeline/TRACE_REVIEW.md).
