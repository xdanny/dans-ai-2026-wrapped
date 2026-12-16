# Source and credits

The lab runs entirely from this folder plus public dependencies installed by `./lab setup`. The film, replay, game, tests and verifier need no package install. The game has its own local copy of Three.js, two fonts and the pilot art.

## Hyperplane

The runnable source is [xdanny/hyperplane-workflows at 2eb7bd2ef5d8c20262e569e897ef3d2c4227db57](https://github.com/xdanny/hyperplane-workflows/tree/2eb7bd2ef5d8c20262e569e897ef3d2c4227db57), © 2026 Dan Suman, [MIT](../vendor/hyperplane/LICENSE).

All **714** included files in [vendor/hyperplane](../vendor/hyperplane/) match that archive byte for byte. It contains the Go API and CLI, React Board, SDK runner, schemas, tests, manifests, module sums and npm lockfiles. The export omits the top-level deployment files `.dockerignore` and `.env.deploy.example`, CI, `Makefile`, `docs`, `evals`, `examples`, `infra` and `scripts`. No external checkout is mounted. Setup builds a disposable copy. The presentation script adds a [local stylesheet](../studio/board.css) and local fonts to that build. The Board still reads the actual database.

- Downloaded GitHub tarball SHA-256 `00b606e5eca26767e6a775128359c8cba7a958e93b14f9d4388cf6e16e1780c5`
- Included source tree SHA-256 `54c08797144f72e08038c424cbf49ede727f75fae5439b77119ce9f860bc5125`
- Each line for the tree hash is the relative path, a zero byte, lowercase file SHA-256 and LF, in ordinal path order. Archive compression can change without altering this tree digest.

The demonstration uses the public workflow release above. It needs no separate product checkout or deployment credentials.

## Dependency pins

| Component | Version | Source commit |
|---|---|---|
| Three.js | 0.180.0 | [0af9729d0c143a86a1d725d6e2c3ad83301f3f34](https://github.com/mrdoob/three.js/tree/0af9729d0c143a86a1d725d6e2c3ad83301f3f34) |
| Microsoft Playwright | 1.66.0 | [3c14ce782706e0a5c474a7034e5eafbd4fe0b7a4](https://github.com/microsoft/playwright/tree/3c14ce782706e0a5c474a7034e5eafbd4fe0b7a4) |
| Embedded PostgreSQL npm distribution | 17.12.0-beta.19 | [6678ea0446776d14ad2abddc0f11fc16badf42e4](https://github.com/leinelissen/embedded-postgres/tree/6678ea0446776d14ad2abddc0f11fc16badf42e4) |
| OpenAI Codex SDK | 0.153.4 | [3d2ee51ca2d5db578f328aa75e20aa22c0197c9a](https://github.com/openai/codex/tree/3d2ee51ca2d5db578f328aa75e20aa22c0197c9a) |
| OpenAI Codex executable | 0.177.4 | [50c90d2e9294930c2a5ee77eb106498f1e2a096e](https://github.com/openai/codex/tree/50c90d2e9294930c2a5ee77eb106498f1e2a096e) |

The [lab lockfile](../package-lock.json), [SDK lockfile](../vendor/hyperplane/packages/agents/package-lock.json), [web lockfile](../vendor/hyperplane/apps/web/package-lock.json) and [Go checksums](../vendor/hyperplane/go.sum) pin the dependencies. Linux x86-64 setup can download the official Go 1.26.12 archive, SHA-256 `625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f`. The recorded environment used Node 22.23.3, npm 10.9.9, Chromium 160.0.8195.19 and SwiftShader software WebGL2 on Linux.

The host distributes the unmodified minified Three.js module and core from the npm package with their [MIT license](../game/lib/LICENSE). One early import map used a shorter filename for the same module. [The packager](../scripts/library.mjs) verifies both files and the license against pinned SHA-256 values.

All model calls used `gpt-6.3-astra`. The [Hyperplane node runtime](../vendor/hyperplane/packages/agents/src/workflows/nodes.mjs) sets low effort for document work and high effort for independent reviews. [The launcher](../scripts/codex-clean.mjs) selects the pinned executable through Hyperplane’s supported override. It requests ephemeral turns and removes reasoning events from the protocol stream. The original CLI failed before generating a pitch. See [the recorded interruption](../evidence/interruptions.json).

## Art, type and music

- [Pippa’s portrait](../game/assets/pilot.png) was generated with ImageGen for this project. The original transparent PNG is unchanged, SHA-256 `1675fbb018f5d6dd1201ea2b47a052e56564a559d1ffe73e4f1f369e28aff56b`. [Pippa in flight](../game/pilot.mjs) is a procedural 3D model with her own rig and expressions.
- The game worker also drew [a vector fallback](../studio/pippa.svg). The replay server can serve it when the portrait is absent. It lives outside the sealed game, which included the PNG on every measured flight.
- Bricolage Grotesque, © 2022 The Bricolage Grotesque Project Authors. [SIL Open Font License 1.1](../game/assets/fonts/bricolage-grotesque-OFL.txt). Fontsource variable `bricolage-grotesque@5.3.2` [tarball](https://registry.npmjs.org/@fontsource-variable/bricolage-grotesque/-/bricolage-grotesque-5.3.2.tgz) SHA-256 `fb4cf592e32dabc927cd1bd872d0e45081cb9b87e50d6f79fad5072de2cda74d`.
- Space Grotesk, © 2020 The Space Grotesk Project Authors. [SIL Open Font License 1.1](../game/assets/fonts/space-grotesk-OFL.txt). Fontsource variable `space-grotesk@5.3.1` [tarball](https://registry.npmjs.org/@fontsource-variable/space-grotesk/-/space-grotesk-5.3.1.tgz) SHA-256 `8f21672d900221b9cdb50aeadbe1d8d29009c3008e66afae066fb49e69d98616`.
- The fonts are the original Latin variable weight WOFF2 files and licenses with shorter filenames. Those two npm releases do not advertise a gitHead. The archive hashes above identify the exact sources.
- [Game audio](../game/sound.mjs) and the [film score](../film/score.py) synthesize their own sounds. The market figures and the limits of each claim are in the [reach study](REACH.md).

No additional license is asserted here for Dan’s supplied material, the game, the recording or the private collection.
