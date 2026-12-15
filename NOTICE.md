# Credits and scope

Dan Suman created this team presentation, its experiments and the accompanying project notebook. The component notices below stay with the corresponding code, data and media. No model weights are distributed.

## Taxi pipeline

* [Original dbt assignment and examples](https://github.com/xdanny/codex-taxi-distillation-demo/tree/0af5c11670349f7697a338d148dc0d00247abcb7) by Dan Suman, 2026. [MIT notice](pipeline/LICENSE). This edition adds matched experiments, sampled inputs, frozen instructions, evidence and independent rebuild checks.
* [NYC Taxi & Limousine Commission, Trip Record Data](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page). The Green and Yellow taxi samples cover January through December 2025. The [manifest](pipeline/study/heldout/manifest.json) records the source files and hashes. [The study protocol](pipeline/study/PROTOCOL.md) describes the sampling, column mappings, rounding and assigned IDs. The sample and derived answers do not represent all New York trips. The publisher does not guarantee their accuracy.
* [DuckDB-Wasm and the signed Parquet extension](pipeline/browser-build/README.md) allow the two browser replays to work offline. See [the bundled notices](pipeline/timing/engine/notices.txt), [DuckDB license](pipeline/browser-build/DUCKDB-LICENSE.txt) and [shipped file hashes](pipeline/browser-build/checksums.txt).
* [Quail](https://github.com/xdanny/quail-mlx/tree/3a1436a707ec43ea179206013c2fa6618e1c5a4c) is a pinned Git submodule. The checkout includes its own terms. Live generation and review use a separately installed [Splash engine](https://github.com/incoai/splash/releases/tag/1.8.0) and [model files](native/weights/README.md).

## Training

The [training notices](training/NOTICE.md) and [adapter notices](training/adapter/NOTICES.md) cover the public SQL and Looped Pi source revisions, Jason Titus’s looped model work, adapted CoSQL examples, SWE-rebench, DeepSWE, SQL.js and the embedded fonts. Retain the named attribution and share-alike terms for the adapted CoSQL material. Historical summaries, live Mac measurements and proposed reconstruction work are labeled separately.

## The Gravity Orchard

Pippa Thrum and the game concept are original to this workshop. The blue hedgehog illustration was created for the project with OpenAI ImageGen. The AI reviewers represent design and play perspectives. Their statements are simulated reviews.

The [separate fresh-pitch game](hyperplane-proof/README.md) shares the portrait, fonts and Three.js distribution with the original builds. The [four-frame example](workshop/index.html) uses real captures from that run and its follow-up tests.

See the [workshop sources](hyperplane/docs/SOURCES.md) for the public [Hyperplane workflows revision](https://github.com/xdanny/hyperplane-workflows/tree/2eb7bd2ef5d8c20262e569e897ef3d2c4227db57), [MIT notice](hyperplane/vendor/hyperplane/LICENSE), [Three.js](hyperplane/game/lib/LICENSE), [Bricolage Grotesque](hyperplane/game/assets/fonts/bricolage-grotesque-OFL.txt), [Space Grotesk](hyperplane/game/assets/fonts/space-grotesk-OFL.txt) and [film production](hyperplane/film/README.md).
