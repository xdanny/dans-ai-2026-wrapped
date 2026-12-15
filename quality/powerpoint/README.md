# Export the team PowerPoint

Edit the slides and speaker notes in `guide/deck.html`, then regenerate the 16:9 presentation. Each slide keeps its native PowerPoint title, text, table entries, numbers, footer and speaker notes. The original illustrations, rules, bars, inline SVG diagram and highlighted code example share a 2880 × 1620 background per slide. The source images remain untouched.

Each note ends with a `[Sources]` block containing the slide anchor, the exact local demo path relative to `guide/deck.html` and the visual sources. These are plain text. Open the HTML presentation for keyboard controls and interactive demos.

## Set up

Run from the repository root with Python 3.12+, Node.js 20+ and the local artwork checked out. Install the dependencies once.

```sh
python3 -m venv .local/powerpoint/env
. .local/powerpoint/env/bin/activate
python -m pip install -r quality/powerpoint/requirements.txt
npm ci --prefix quality
quality/node_modules/.bin/playwright install chromium
```

With Google Chrome already installed, you can skip the Chromium download and set `BROWSER_CHANNEL=chrome`. The export runs offline with no server or model. The preferred fonts are Georgia, Arial and Courier New. A machine without these can use Times New Roman or the Liberation families. Font files stay on the machine. For matching line breaks and rendering, use the same fonts in Chromium and the office suite.

For `--render`, install a headless LibreOffice build and Poppler. Put `soffice` and `pdftoppm` on PATH or set `SOFFICE` and `PDFTOPPM` to the executable paths. If a portable LibreOffice substitutes fonts, set `POWERPOINT_FONT_DIR` to the directory containing the fonts. On macOS, the renderer uses the system's Supplemental font directory by default.

## Make and check a draft

```sh
python quality/powerpoint/export.py --draft --render
python quality/powerpoint/export.py --draft --verify .local/powerpoint/dans-ai-2026-wrapped.pptx --render
python quality/powerpoint/test_export.py
```

Drafts allow incomplete study data and demos still under construction. No preliminary result is inferred. The exporter retains the currently visible claims, caveats and notes. Choose a new `--output` path to keep multiple revisions, or add `--replace` to update an earlier export. Verification leaves the supplied PowerPoint untouched.

## Publish after the results and demos are ready

```sh
python quality/powerpoint/export.py --render --output output/slides/dans-ai-2026-wrapped.pptx
python quality/powerpoint/export.py --verify output/slides/dans-ai-2026-wrapped.pptx --render
```

Release mode requires a completed study index, removal of the running-study placeholder and all demo targets on disk. A source fingerprint covers the HTML, CSS, slide navigation and referenced images. Regenerate after editing any of them. The exporter keeps browser line breaks inside each editable text element. For larger revisions, edit the HTML and run the exporter again.

## What gets checked

- The package audit compares slide text, order, author, notes, artwork, source references and theme colors with the current deck. It rejects external relationships, machine paths, embedded binaries, missing titles, overlapping text shapes and text boxes outside the slide.
- `--render` runs LibreOffice in a temporary profile. It checks every line and its position, verifies all speaker notes and compares each rendered page with the browser layout. Review the unedited PNGs, `slides.pdf` and `notes.pdf` under `.local/powerpoint/render/`. Browser references are in `.local/powerpoint/snapshot/`.
- The tests build from the current source, check deterministic assembly from the same capture and introduce controlled wording, metadata, link and layout errors. Different versions of Chromium, fonts or rasterizers may change individual pixels across captures.

These checks measure export fidelity. Confirm the underlying result claims in the study, training and game evidence before sharing. For a live presentation, check the installed fonts on the presentation machine as well.
