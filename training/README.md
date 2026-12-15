# Dan’s AI 2026 wrapped · Teaching SQL, testing code

Open [index.html](index.html) directly in a current browser. No installation, server, credentials or model weights are needed. The page carries its own data, fonts and SQLite engine. Use **←** and **→** to advance, **Chapters** to jump and **Escape** to close details.

[Read the experiment report](report.html) · [Printable PDF](report.pdf) · [Run local inference](LIVE.md) · [Rebuild the SQL data](reproduction/README.md) · [Evaluate both histories](evaluation/README.md) · [Sources and licenses](NOTICE.md)

## A 90-second route

1. **Start with the swimmers.** Six have records, two have none. Ask “What are their names?” The filter survives the follow-up. These are supervised training targets. Open the plan to see exactly what the adapter was taught.
2. **[Fix the extra row](index.html#pets).** A recorded base-model query counted 34 students without cats. Student 1002 owns two dogs. Choose **Fix the count in SQLite**, then **Try DISTINCT**. The browser executes the edit and gets 33. The archival answer stays unchanged.
3. **[Try France](index.html#repair).** Two five-step adapters made the same column error on a seeded failure. The later prompt supplied the value and column rules. It recovered Alice and 100 on this one synthetic example.
4. **[Switch the history](index.html#scores).** With previous reference SQL, the brief pipeline got 392 of 680 turns right. The direct control’s inputs lacked schema context. Switch to **Model’s own SQL** to show the direct adapter falling from 237 to 61. The full brief rollout is missing.
5. **[Loop Qwen4](index.html#loop).** Switch between one and four passes. Throughput roughly halved. In the [hypothetical reward calculator](index.html#reward), fail the tests. A small editing bonus survives. A solve still needs the verifier.
6. **[Finish with the tie](index.html#paired).** The gate tied at 6 of 16. On DeepSWE each solved 3 of 107 complete pairs, with no shared solves. Click a repository to inspect its actual verdicts.

The integrated lab also links to the [5090 checklist](rebuild/index.html) and the [T4 sidecar and native runtime](adapter/index.html). These companion pages are separate contributions. Neither is required to run the replay.

## Show a fresh result when a local model is available

[Verify and serve the intended checkpoint](LIVE.md) first. Then run `python3 -B demo.py live-sql swimming --arm brief --html "$HOME/swimming-run.html"`. The new page shows each returned query and its SQLite check. It requires a working loopback server and never fills in a missing prediction from the replay. The code-model smoke test has the same `--html` option.

## Verify or replay from the terminal

Run from this directory with Python 3.11 or newer. These commands use the standard library only. You can substitute `uv run --no-project python` for `python3`.

```bash
python3 -B demo.py verify
python3 -B demo.py replay swimming
python3 -B demo.py replay pets
python3 -B demo.py replay repair
python3 -B demo.py query pets "SELECT StuID, count(*) FROM Has_Pet GROUP BY StuID HAVING count(*) > 1"
python3 -B demo.py query revenue "SELECT name, country_code FROM customers ORDER BY id"
python3 -B -m unittest discover -s tests -v
python3 -B tools/build.py --check
```

`verify` re-executes 16 SQLite statements, checks the compact scores, recomputes paired statistics from the recorded tasks and validates the historical source files. Known SQL errors must still occur. `query` accepts one bounded read on a new in-memory database. Its three database names are `swimming`, `pets` and `revenue`. The browser’s editor has stricter limits.

With the [original CoSQL ZIP](reproduction/README.md), `python3 -B demo.py verify --archive "$ARCHIVE"` adds nine checks against the complete swimmer and pet databases. The `replay`, `query` and `live-sql` commands also accept `--archive` for these two examples. This option validates each database digest before use.

The optional browser test uses an existing Chromium executable and the Python Playwright package. It runs the HTML as a local file with networking disabled. First-time dependency resolution by `uv` needs a package cache or a network connection.

```bash
uv run tests/browser.py --chromium "$(command -v chromium)"
```

Omit `--chromium` if a matching Playwright browser is already installed. The HTTP tests use an ephemeral loopback stub to check message boundaries and errors. No test stub contributes to the recorded results.

## Audit or rebuild the artifact

* `python3 -B tools/derive.py --online` reads the pinned public run cards, training summaries and task records, then checks [SQL counts](data/sft.json), [paired trials](data/loop.json) and [source digests](data/sources.json). It does not retrieve SQL weights or private records. Two optional arguments, `--sql` and `--loop`, accept corresponding public source trees in place of `--online`.
* `python3 -B tools/models.py` checks six pinned Hugging Face revisions, the LFS metadata for the SQL and adapter tensors, and the published profiles. It downloads metadata only.
* [The data recipe](reproduction/README.md) independently compares the nine swimmer and pet statements to the complete CoSQL databases and validates all 7,343 assistant targets. Its [saved receipt](reproduction/verified.json) contains no machine paths.
* With the original CoSQL archive, `python3 -B reproduction/references.py --archive "$ARCHIVE"` independently executes all 1,007 development answer keys. Compare the output with [the reference audit](data/references.json). No model is involved.
* Edit the readable sources under [web](web/) or [data](data/), then run `python3 -B tools/build.py`. The builder reuses digest-checked assets inside the existing page. For a build without that page, `--fetch-assets` reads the three pinned public npm archives in [assets.json](web/assets.json). It checks integrity before extracting only the fonts and inline SQLite runtime in memory. An offline alternative is `--archives DIR` with `dm-sans.tgz`, `newsreader.tgz` and `sql.js.tgz`.
* To refresh the optional printable report, run `uv run tools/print_report.py --chromium "$(command -v chromium)"` after building the HTML. The tagged PDF preserves external citations. Local links stay in the HTML edition so that the PDF carries no machine paths.

## What passed on the CPU host

* All 32 Python tests passed. They cover SQLite outcomes, paired statistics, split records, model prompt boundaries, checkpoint checks, the HTTP client, saved response pages and packaged links.
* Offline Chromium ran the 16 saved statements and the `DISTINCT` correction. The browser test checked ten scenes at seven viewport sizes, compared the calculator with Python on 336 inputs and found no HTTP requests. Automated axe-core scans found no violations in 23 views at each of three widths. Separate checks exercised saved response pages with a labeled loopback stub. The stub pages are excluded from the package.
* A separate comparison with the pinned `shaped_reward` and `episode_behavior_metrics` functions matched the Python reward on 7,296 synthetic inputs. This tests the rule. The historical evaluation summaries lack the full behavior traces needed to reconstruct each episode’s training reward.
* Rebuilding the four SQL data paths matched all nine expected file digests and all three original direct input manifest hashes. We also verified six model revisions against Hugging Face metadata. The [report](report.html#sources) lists the evidence for each experiment.

## Where the evidence ends

The June SQL run cards report aggregate scores. Their full prediction files and the original local adapter weights are absent. The November pet excerpts come from a separate base-model run with fixed reference history. The May repair outputs are real recorded predictions on a synthetic fixture. The Qwen4 panels retain task IDs, verifier outcomes and compact counters, without patches or trajectories. The code client runs a small new arithmetic check. It cannot reproduce the original repository-level evaluations by itself.

No new training, cloud runs or full-weight inference were performed to build this package. Keep model files, working environments, original archives and live outputs outside the delivery directory.
