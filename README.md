# Dan’s AI 2026 wrapped

[![Taxi and Retail, two Qwen training experiments and The Gravity Orchard](shared/cover.svg)](https://xdanny.github.io/dans-ai-2026-wrapped/)

[GitHub Pages](https://xdanny.github.io/dans-ai-2026-wrapped/) · [DuckDB SQL editor](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/sql/) · [The Gravity Orchard](https://xdanny.github.io/dans-ai-2026-wrapped/03-hyperplane/play/)

## 1. [dbt skill distillation](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/)

Ten headless Sol agents built a dbt project for taxi trips. An agent adapted their two starting skills into a base skill. After independent reviews of [their command traces](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#traces), I added six checks, including tests for missed joins and lost precision in Parquet exports.

The retail test is in progress. It uses two new dbt projects and four samples of previously unseen invoices. One project calculates daily balances and product rankings. The other processes updates, duplicates and corrections. Each build has 15 minutes. I’ll compare local Qwen4 alone, Qwen4 with each skill loaded at runtime and headless Sol after all 32 builds finish.

[Trace extraction skill](01-skill-distillation/skills/trace-extraction/) · [Compare the skills](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/#traces) · [Query a refund across four deliveries](https://xdanny.github.io/dans-ai-2026-wrapped/01-skill-distillation/sql/?dataset=deliveries&example=refund)

## 2. [Post-training Qwen for SQL and coding](https://xdanny.github.io/dans-ai-2026-wrapped/02-fine-tuning/)

**SQL follow-ups.** I used LoRA to compare direct SQL, planning before writing SQL and query repair. With its own previous queries as history, Qwen3.5-9B improved from 33 to 61 matching answers in 680 turns after direct supervised fine-tuning (SFT). The planning run also restored missing table definitions, so the effect of planning remains uncertain.

**Coding with RLVR.** Project tests supplied the reward for training a loop bridge and a tool-use adapter in Pi. [Stock and adapted Qwen4](https://xdanny.github.io/dans-ai-2026-wrapped/02-fine-tuning/#coding) each solved 3 of 107 DeepSWE tasks. They solved different tasks.

## 3. [Game development with Hyperplane](https://xdanny.github.io/dans-ai-2026-wrapped/03-hyperplane/)

Two Codex agents reviewed the design and played each build. The designer assessed the controls. The gamer assessed replay value. The orchestrator filed revision tickets and sent each build back to both agents.

Both approved version three in all three runs. Release stayed on hold because the team lacked evidence for a projection of 20 million players.

---

The demos run entirely in the browser. For local preview, run `node .github/package.mjs --serve` and open [the local site](http://127.0.0.1:8714/).

[Experiment code and frozen inputs](https://github.com/xdanny/dans-ai-2026-wrapped/tree/7618d5be274d02a123a5ca53091857f72c8ef0c9/retail/restart) · [Data and credits](shared/credits.txt)
