# Two clocks, one engineering task

On August 26 the archived [Qwen3.8 27B receipt](../../examples/qwen-skill/evidence/provenance.json) recorded 1,059.5783 agent seconds on 300 synthetic trips. The larger fixture distributed in the old example is a later rebuild. The December 15 native Splash pilot took 73.0303 agent seconds on 1,000 synthetic trips. The outer clock in [run.json](run.json) took 76.64266 seconds including setup, submission and two outside checks, with the model already loaded.

These were separate builds with different models, servers, instructions, data sizes and output lengths. Neither timer measures induction time or the causal effect of a skill. Another earlier December [engineering run](preflight.json) used a different backend and prompt and took 227.07 seconds. The December pilot here tests the native runtime and shared prompt that went into the registered study. Neither December pilot was a held-out result.

[Build records](builds.json) preserves both source timings. [Actions](actions.json) contains the 27 completed commands, including seven with nonzero exit codes. Workspace paths have been removed, output is excerpted and no internal messages are included. [Product](product/) contains the model’s actual source, seeds, inputs, serving database and five exports. We omit machine-specific caches, compiled files and logs. A clean rebuild regenerates dbt’s results in a temporary directory.

~~~sh
# From the repository root
python3 pipeline/evidence.py verify-pilot
cd pipeline
uv run --frozen python recheck.py study/pilot/product
~~~

The [browser version](../../timing/) checks the database and fixed SQL hashes before opening a read-only database with DuckDB-Wasm. It compares every column and ordered value against the saved audit. Use HTTPS or loopback so the browser can check SHA-256.
