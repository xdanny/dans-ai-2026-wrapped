# Dan’s AI 2026 wrapped

[![Taxi and Retail, two Qwen training experiments and The Gravity Orchard](shared/cover.svg)](https://xdanny.github.io/dans-ai-2026-wrapped/)

[GitHub Pages](https://xdanny.github.io/dans-ai-2026-wrapped/) · [DuckDB SQL editor](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/sql/) · [The Gravity Orchard](https://xdanny.github.io/dans-ai-2026-wrapped/03-hyperplane/play/)

## 1. [dbt skill distillation](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/)

Ten headless Sol agents built the same dbt project for taxi trips. I added six checks from their [command traces](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#traces) to a base dbt and DuckDB skill. I tested both versions on new retail data with different requirements.

Across [32 builds](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#results) with a 15-minute limit, Qwen4 passed 3 of 8 with the base skill and 6 of 8 with the extra checks loaded at runtime. Qwen4 alone also passed 6 of 8. Headless Sol passed all 8. On both retail projects, Qwen4 alone used slightly less Mac time per pass than Qwen4 with the extra checks.

[Trace extraction skill](01-skill-distillation/skills/trace-extraction/) · [Compare the skills](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#traces) · [Query a refund across four deliveries](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/sql/?dataset=deliveries&example=refund)

**Proposed follow-up.** I’d compare a skill written from Sol’s commands alone with one written from matched Sol and Qwen4 traces. The [experiment design](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#follow-up) separates Taxi traces, permit data for testing revisions and unseen inventory and subscription projects for final scoring. [Draft protocol](01-skill-distillation/follow-up.json)

## 2. [Post-training Qwen for SQL and coding](https://xdanny.github.io/dans-ai-2026-wrapped/02-fine-tuning/)

**SQL follow-ups.** I used LoRA to compare direct SQL, planning before writing SQL and query repair. With its own previous queries as history, Qwen3.5-9B improved from 33 to 61 matching answers in 680 turns after direct supervised fine-tuning (SFT). The planning run also restored missing table definitions, so the effect of planning remains uncertain.

**Coding with RLVR.** Project tests supplied the reward for training a loop bridge and a tool-use adapter in Pi. [Stock and adapted Qwen4](https://xdanny.github.io/dans-ai-2026-wrapped/02-fine-tuning/#coding) each solved 3 of 107 DeepSWE tasks. They solved different tasks.

## 3. [Game development with Hyperplane](https://xdanny.github.io/dans-ai-2026-wrapped/03-hyperplane/)

Two Codex agents reviewed the design and played each build. The designer assessed the controls. The gamer assessed replay value. The orchestrator filed revision tickets and sent each build back to both agents.

Both approved version three in all three runs. Release stayed on hold because the team lacked evidence for a projection of 20 million players.

---

The demos run entirely in the browser. For local preview, run `node .github/package.mjs --serve` and open [the local site](http://127.0.0.1:8714/).

[Experiment code and frozen inputs](https://github.com/xdanny/dans-ai-2026-wrapped/tree/7618d5be274d02a123a5ca53091857f72c8ef0c9/retail/restart) · [Data and credits](shared/credits.txt)
