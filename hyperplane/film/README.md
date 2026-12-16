# Hyperplane · The Gravity Orchard

*Dan’s AI 2026 wrapped*

[Play the 96-second walkthrough](hyperplane.mp4) · [English captions](hyperplane.vtt) · [Opening frame](poster.png)

Explanatory titles carry the story. The audio is an original instrumental score, with no spoken narration. The local replay loads the caption track automatically and offers it in the player controls.

The [verification record](checks.json) includes the video digest and 11 chapter markers. A full decode checked 2,880 frames and the stereo track. The embedded subtitle stream contains the same 24 cues as the separate caption file.

## Screen transcript

| Time | Picture and meaning |
|---|---|
| 00:00 | Pippa Thrum floats beside the question “Can AI ship a game?” She slips past a fruit moon and accelerates. |
| 00:06 | A real Hyperplane document shows the headless Astra pitch. The concept graph shows separate approvals from a game designer and a gamer. Both are AI roles. |
| 00:15 | Four tickets appear on the Board. The supervisor opens the gravity ticket and moves it to Done after seven passing physics tests. |
| 00:23 | The title screen leads to a first launch. On build one, the AI gamer reached a blossom at 68% charge. The designer saw a misleading route through a moving moon. |
| 00:35 | Hyperplane opens a revision ticket. Build two adds an outline at the predicted closest pass. On Falling Apples the prompt asks for left while the right control glows. |
| 00:46 | A new ticket calls for another fix. The prompt and highlighted control agree in build three. Both AI playtesters approve after separate browser sessions. |
| 00:57 | In Cherry Sisters, Pippa harvests pollen and catches two consecutive gravity assists without firing her jets. The resulting Needle Weave carries her to the blossom. |
| 01:09 | The camera visits three more gardens. A separate real-time Chromium campaign covers 216 deliveries across 30 courses. Only successful active flight earns time. |
| 01:19 | How could the game reach 20 million distinct players in a year? The breakout scenario yields 20.8 million. Reducing exposure by one fifth lowers that to 16.64 million. No measured placement or acquisition data supports either number for this game. |
| 01:26 | Hyperplane shows the actual host check. The game is playable. Release is held. A real audience test is the next experiment. |

## How it was recorded

The Board interaction is a live screen recording of the first ticket acceptance, edited for time. Zooms, crops and stills show the real concept, task, playtest and release screens. The demonstration build uses a local presentation stylesheet. Local workspace paths were masked for capture. No ticket, finding or decision was changed for the film.

The title and first launch are from a real-time browser take. [Its input log](first-flight.json) records the opening click, two Space presses and the resulting bloom. Actual [AI playtest images](../evidence/v3/frames/) illustrate the reviewers’ findings. Title cards and an animated chart explain what happened between captures. See the [reach study](../docs/REACH.md) for the calculation and source limits.

Smooth gameplay shots use the same unmodified v3 game in Chromium with CPU-rendered WebGL2. Playwright advances the **film capture clock** by one frame at a time for a 30 fps master. The shot list records the [controls and events](takes.json). This method can take longer than real time to render. It contributes **zero** seconds to the release gate. The [measured campaign](../evidence/v3/duration.json) came from an independent browser running at normal speed with an untouched clock.

The [capture script](capture.mjs) can record a new gameplay take from the bundled game after `./lab setup`. Run `node film/capture.mjs 7 425` from the lab directory for Cherry Sisters. It creates JPEGs and a take log in a new private folder under `.lab/film`. The optional second argument limits the number of frames. The original film source footage and temporary browser profiles are omitted to keep the bundle small.

[The score](score.py) synthesizes all instruments and effects. To regenerate the stereo WAV, use Python 3.12 with NumPy 2.5.5 and SciPy 1.18.1 and run `python3 film/score.py .lab/score.wav` after setup. These packages are unnecessary for playback. The final master is H.264 video at 1920 × 1080 and 30 fps with 48 kHz stereo AAC.
