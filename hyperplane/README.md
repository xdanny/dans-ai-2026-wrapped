# Hyperplane · The Gravity Orchard

*Dan’s AI 2026 wrapped*

**Can AI ship a game?** Hyperplane turned an Astra pitch into a playable Three.js adventure. Two AI playtesters sent builds back to the Board. They eventually agreed on the game. The release check still asked for evidence that it could reach 20 million distinct players.

## Try it now

In this directory, with Node.js 22.23 or later and Bash, run

```sh
./lab
```

Open [the replay](http://127.0.0.1:46250/). **Watch the build** plays the 96-second walkthrough. **Explore the evidence** lets you compare the three versions, inspect actual tickets, scrub a recorded flight and change the audience assumptions. **Play the game** opens [The Gravity Orchard](http://127.0.0.1:46250/game/) in another tab.

No package install, account, model calls, database or external assets are needed for the replay. The [MP4](film/hyperplane.mp4) also plays on its own. Use Ctrl+C to stop the server. To use a different local port, run `REPLAY_PORT=47000 ./lab`.

**First flight.** Press Enter. Hold Space until the charge fills, then release. Tap Space as the gold ring sweeps past Pippa to harvest bonus pollen. Use the arrows to aim or to steer in flight. Press R to retry and P to pause. On a touchscreen use the on-screen launch and arrow controls. Open the course selector to practice a later garden without changing the campaign.

**Another pitch.** A [separate supervised run](../hyperplane-proof/README.md) tested the workflow with a new idea under the same title and campaign constraints. It includes a playable build, a log of interventions and a replay of the failed timing checks. This case is separate from the two installations in the film.

## Verify the result

Two installations each built three versions from the same approved idea. The AI reviewers flew 48 trials between them. A separate Chromium pilot completed all 216 deliveries in each final build. It logged **34 min 49.912 sec** and **34 min 11.864 sec** of successful flight. Neither figure includes charging or menus. See [the two runs](docs/EVIDENCE.md) for all 12 tickets and both campaigns.

```sh
./lab test
./lab verify
```

The tests cover flight physics, workflow rules, evidence handling, server boundaries and reset. The verifier checks the source export and archived builds, traces Board tickets to their SDK runs, replays measured flight data and recomputes each release decision. A successful verification means the recorded outcomes match the evidence. **Release remains on hold.** No title-specific audience study or distribution agreement supports the target.

To play an earlier build, run `./lab replay v1` or `./lab replay v2` and open the printed URL. To try the independent implementation, run `./lab replay second` or choose its earlier version with `./lab replay second v1`. Each build has its own port so the two games keep separate browser saves. To repeat the opening flight on the main replay, [manage its browser save](http://127.0.0.1:46250/studio/#reset).

For an optional browser check on a machine that already has Chrome, run `npm ci --ignore-scripts --omit=optional` here followed by `BROWSER_CHANNEL=chrome ./lab smoke`. This opens a temporary headless profile, plays the first flight on all six builds and checks the workshop links and film. It uses no Codex calls. Use the full setup below before a new live build.

To exercise the integrated pilot, run `BROWSER_CHANNEL=chrome node ../quality/flight.mjs` after that install. A new browser profile flies the first two deliveries of each final build, including the fresh pitch. It uses the visible aim, charge and bonus cues. These checks do not contribute any votes or playtime.

## Start a real supervised build

Choose a dedicated single-user machine or an isolated VM. The Board includes terminal access and trusts direct loopback connections. Keep its ports local. The replay works without running a Board.

Use a non-root account on Linux x86-64, a current Codex login with access to `gpt-6.3-astra`, public dependency downloads and a free local workspace. The live workflow spends real Codex usage. Allow time for several rounds of implementation and browser play. The recording is the short presentation path.

```sh
./lab setup
./lab run
```

Open [the live view](http://127.0.0.1:46252/) or [the real Hyperplane Board](http://127.0.0.1:46251/board). The default reuses the original approved pitch and starts with an empty implementation workspace. On a fresh lab, `./lab run --fresh-pitch` asks Astra to develop a new interpretation of the supplied title, pilot and campaign brief. Both concept reviewers must approve before implementation starts.

The [supervisor](scripts/autonomy.mjs) issues real tickets, inspects work, freezes each build, gives it to two independent AI playtesters and routes requested changes into subsequent tickets. It stops for an unresolved infrastructure error, an exhausted budget, missing market evidence or a complete release check. It never publishes. Live output stays under `.lab/`. Ctrl+C stops the private server. `./lab reset` removes local runs and any local exports after shutdown. The bundled replay and browser saves are separate.

## Where to look

- [Two-minute presenter guide](docs/DEMO.md)
- [How the supervisor and release gate work](docs/WORKFLOW.md)
- [What happened in both installations](docs/EVIDENCE.md)
- [How to interpret the 20 million player scenario](docs/REACH.md)
- [Flight physics and garden design](docs/PHYSICS.md)
- [Source commits, assets and licenses](docs/SOURCES.md)
- [Film credits, captions and recording method](film/README.md)

Keep this folder together as one subdirectory. It contains no nested repository and needs no private product checkout.
