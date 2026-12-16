# Dan's AI 2026 wrapped

What can an AI agent do better on its next run? This is the working notebook behind a team presentation. Open a real taxi database, replay a SQL follow-up that loses its context, then take a shot at a gravity game built through two AI reviewers’ objections.

## Run the demos on your laptop

You need Python 3.9 or newer and a recent browser. Use a browser with WebAssembly and WebGL 2 for the database and game. The presentation, saved traces, SQL engines, reports, game and recording ship with the project. They work without an account, weights, a GPU service or an internet connection after checkout.

~~~sh
git clone --recurse-submodules https://github.com/xdanny/dans-ai-2026-wrapped.git
cd dans-ai-2026-wrapped
python3 -B lab.py --open
~~~

Open [the notebook on this machine](http://127.0.0.1:8714/) if the tab doesn't appear. Choose `--port 8715` if the first port is busy. Press Ctrl+C in the terminal to stop. The server listens on loopback and serves an explicit list of demo files. Opening a local HTML file directly can block the requests for data and workers.

An existing checkout can install Quail with `git submodule update --init vendor/quail-mlx`. The recorded demos work without that checkout. New Quail reviews use it.

**Presenting to the team?** Use the [18-minute run sheet](guide/index.html) or its six-minute route. The [browser deck](guide/deck.html) has 16 slides. Use the arrow keys to advance, G to jump, D to open the current demo, F for full screen and N for notes. Browser notes appear on the shared display. For a projector you can also use the [editable PowerPoint with speaker notes](output/slides/dans-ai-2026-wrapped.pptx) or the [PDF](output/pdf/dans-ai-2026-wrapped.pdf).

## Three things to try

### 1 · Give the same model a different month of trips

The team once watched an agent build a dbt pipeline for about ten minutes. [Run December’s three original queries](pipeline/timing/index.html#queries) against a build that took **73.03 seconds**. Count the five trips it set aside. The earlier hosted runs took 11m 56s and 8m 20s. A separate local build took 17m 40s. The model, runtime, instructions and input changed, so the timings alone cannot tell us why.

The skill experiment starts separately. Ten GPT-6.2 Sol agents built complete projects in parallel on a synthetic fixture. A separate Sol call turned their commands and checks into a guide. We gave local Qwen4 a clean start for every project and changed the data to [NYC Green and Yellow taxi trips](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page). Qwen’s weights stayed fixed.

**Qwen4 passed 34 of 48 first attempts with standard skills, 41 with a general checklist and 42 with the trace guide.** The guide led the checklist by three on the first repetition and fell two behind on the second. Its most visible effect was on how the model worked. All 48 guided submissions included a successful command mentioning the suggested SQL parser and the question file. Only one standard submission did. The [full results](pipeline/study/FINDINGS.md) include all failures, uncertainty by month and 19 accepted projects that failed the clean rebuild.

* [Predict which trips count](pipeline/lesson/index.html#predict). A valid 56-second trip can take zero clock minutes.
* [Compare 48 matched sets](pipeline/studio/index.html#results). Two fresh repetitions of 24 files under three conditions give 144 builds. The general checklist controls for most of the extra reading.
* [Inspect a command](pipeline/studio/traces.html). Follow the procedure back to its teacher evidence, compare student projects and attach annotations. Notes stay in your browser unless you export them.
* [Run the checks or repeat the study](pipeline/README.md). See the [frozen protocol](pipeline/study/PROTOCOL.md), [Mac setup for native Splash and Quail](native/README.md) and [model file instructions](native/weights/README.md).

The earlier [SQLite question exercise](distill/README.md) has its own data and scores. The live option on `lab.py` is only for that appendix.

### 2 · Let the SQL assistant continue from its own mistake

[Walk through the training story](training/story/index.html), then [execute the examples](training/index.html). The same direct SQL adapter scored 237/680 with expert history and 61/680 following its own replies. Reconstructing the training inputs showed that the later planning pipeline also restored missing schema context. Both changes matter when interpreting the score.

In the Qwen4 reinforcement learning experiment, stock and the adapter each solved 3 of 107 paired DeepSWE tasks. They solved different tasks. Try changing the rule for an answer left behind at the time limit. Separately, [inspect eight fresh Mac replies](training/adapter/policy.html).

[Full report](training/report.html) · [13-page PDF](training/report.pdf) · [Recorded and live modes](training/README.md) · [Model setup](training/LIVE.md) · [RTX 5090 recovery plan](training/rebuild/index.html) · [Rebuild the inputs](training/reproduction/README.md) · [Evaluate a checkpoint](training/evaluation/README.md)

The original 9B checkpoint and complete prediction files were unavailable. The SQL demo uses documented recordings and executable examples. A future RTX 5090 run starts with recovery, then reconstruction under a new experiment ID if needed.

### 3 · Watch a reviewer change a game

[Try The Gravity Orchard](hyperplane/game/index.html). Press Enter, hold Space until fully charged and release to launch Pippa Thrum. Use the arrows to aim or steer, R to retry and P to pause. [Open the workshop](hyperplane/studio/index.html) to follow the pitch, reviewer decisions, tickets and playtests. If the projection machine lacks WebGL, use the [96-second film](hyperplane/film/hyperplane.mp4) with [captions](hyperplane/film/hyperplane.vtt).

Two installations took one approved Astra concept through four implementation tickets and two revisions apiece. An AI game designer and an avid gamer flew 48 trials. Both approved the final versions. A separate automated pilot cleared all 216 deliveries in each build, recording 34m 49s and 34m 11s of successful flight, rounded down.

**Release is on hold.** The [audience model](hyperplane/docs/REACH.md) shows assumptions that could yield 20 million distinct players. No acquisition study or distribution agreement supports that result. The campaign tests also leave human playtime open.

[Setup and controls](hyperplane/README.md) · [Run the workflow](hyperplane/docs/WORKFLOW.md) · [Tickets and intervention log](hyperplane/docs/EVIDENCE.md) · [Flight physics](hyperplane/docs/PHYSICS.md)

**What changed on a fresh pitch?** In a [separate supervised campaign](hyperplane-proof/README.md), the gamer wanted to know how to recover from a miss. [See the frame the reviewer missed](workshop/index.html). Version three kept the correction on screen until the next attempt. Both reviewers approved it. The timed pilot completed 216 deliveries and earned 33m 53s of flight time. The run needed a ticket requeue, two supervisor reloads and two timing restarts. It ended with the same hold on audience evidence.

From the project root, run `(cd hyperplane && ./lab test && ./lab verify)` with Node 22.23 or later to verify the recorded builds. A new live Board needs an isolated single-user machine and Codex access. It can execute jobs and expose a terminal on that machine.

## Read, verify or rebuild

* The [project report](report/index.html) brings the cases together. The [eight-page PDF](output/pdf/project-report.pdf) shows both states of each interactive example. [Source credits and terms](NOTICE.md) identify components, data and adaptations.
* [Site packaging](pages/README.md) describes the static edition, portable ZIP, browser tests, publication checks and manual GitHub Pages step. Building locally never publishes.
* [PowerPoint export](quality/powerpoint/README.md) explains how to regenerate and check the slides after an edit.
* These checks use local files and Python’s standard library. Run them in the project root.

~~~sh
python3 -B -m unittest discover -s tests
python3 -B pipeline/evidence.py verify-pilot
python3 -B pipeline/teacher_evidence.py verify
python3 -B report/compose.py --check
python3 -B pages/build.py --check
~~~

For an independent check of the launch record and submitted data, follow the [locked dbt environment setup](pipeline/README.md#check-the-records-offline) and run `pipeline/.venv/bin/python -B pipeline/closeout.py`.

Weights, API credentials, raw session logs, private prompts from other projects and personal browser notes do not belong in the repository. Use a disposable workspace for new agent runs. Review any generated code before executing it.
