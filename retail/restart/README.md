# December retail study

[Study design](protocol.md) · [Frozen plan](plan.json) · [Independent reference checks](preflight.json)

The two assignments test whether six checks observed in a different dbt project help Qwen4 build retail pipelines. The [base](base/dbt-duckdb/SKILL.md) adapts two existing Taxi skills. The [augmented skill](augmented/dbt-duckdb/SKILL.md) adds six reviewed instructions. The [decision record](decisions.json) links the proposals to the [ten Taxi traces](../runtime/teachers.json). No retail grades appear in this revision.

From the root of this revision, verify the citations and rebuild the exact skill with Node.js.

```sh
node retail/restart/lineage.mjs
```

To check the registration and generate the browser examples, use the [Mac toolchain](../../native/README.md) with the locked Python environment. The second example runs dbt against four deliveries. Use new output directories.

```sh
(cd pipeline && uv sync --frozen --all-groups)
pipeline/.venv/bin/python -B -m retail.restart.trial
pipeline/.venv/bin/python -B -m retail.restart.single_browser .local/examples/single
pipeline/.venv/bin/python -B -m retail.restart.delivery_browser .local/examples/incremental
```

Running the agents requires local [Qwen4 weights](../../native/weights/README.md), Splash 1.8.0, Codex CLI 0.177.4 and access to hosted Sol. Use an isolated development account. Agents run shell commands and the grader executes their projects. Keep the working directories and logs private.

```sh
mkdir -p .local
caffeinate -i pipeline/.venv/bin/python -Bu -m retail.restart.trial --run .local/december > .local/december.log 2>&1
```

After all 32 submissions are sealed, inspect the scope flags and commands as described in the [protocol](protocol.md). Then run `pipeline/.venv/bin/python -B -m retail.restart.trial --grade .local/december`. Each attempt has 15 minutes. A timeout can still pass if the submitted files meet all requirements.
