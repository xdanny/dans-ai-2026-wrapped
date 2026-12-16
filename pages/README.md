# Review and package the static notebook

The browser reads the same relative URLs on localhost and under a GitHub Pages project path. Static readers can execute the three original DuckDB queries, replay student exports, annotate traces, run the embedded training examples and play the game. Creating new agent runs and calling a local model use the source checkout. The optional SQLite appendix’s Python checker also needs the local lab.

## Make a portable copy

Use the repository root with Python 3.9 or newer. No model, server, submodule, build tool or network connection is needed to package an already reviewed checkout.

~~~sh
python3 -B report/compose.py --check
python3 -B pages/build.py --check
python3 -B pages/build.py --zip
~~~

The last command verifies the reviewed input hashes, writes `_site/` and checks every member of `output/site/dans-ai-2026-wrapped.zip`. It leaves the working tree, private files and Git history out of the archive. Extract the ZIP, open `wrapped/START-HERE.txt` and run the command there. Keep `site/` together. If using the repository directly, `python3 -B lab.py --open` serves the recorded lab instead.

The build refuses to replace an older `_site/` whose contents have changed since that copy was made. Save those changes somewhere else before attempting a fresh build.

## Review a change

1. Edit the source. Regenerate the [training pages](../training/README.md) from their templates if needed. For a new validated Taxi edition, `python3 -B report/compose.py` recomputes the tables and the two result slides. Review the interpretation and notes separately. After editing the study Markdown, use `pipeline/.venv/bin/python -B pipeline/reading.py` to refresh its three HTML pages. The [Taxi environment](../pipeline/README.md) includes the Markdown renderer. Add `--check` to verify those pages without writing them.
2. Run the study and file checks from the [main README](../README.md). Review every change in `pages/assets.txt`. It lists files individually. The teacher and student manifests add only validated trace files and identified data exports. The build rejects missing pages, broken local links, absolute site paths, incomplete cohorts, symlinks, duplicate names and extra output files.
3. Rebuild the [presentation](../quality/powerpoint/README.md) and PDF after changing the slides. Check both rendered files. The PowerPoint contains source notes.
4. Scan the Git history, exact staged changes, pinned submodule and the actual static output. Inspect flagged values privately. Check binary documents, video frames and subtitles, training extracts, database contents, trace text and source links separately. Keep scanner reports local. A clean match list cannot guarantee that no private data exists.
5. After reviewing the inputs, `python3 -B pages/build.py --freeze` writes `pages/release.sha256`. Review the diff, run `--check` and `--zip`, then test the built edition. The release manifest is the list of bytes that the build accepts. It is not a digital signature.
6. Send the source, static manifest and presentation changes together for review on a feature branch. Retain the GitHub project’s private visibility until the owner decides to release it.

## Test the site without contacting an external host

Use Node 22 or newer and Chrome or Playwright Chromium. Install the two test dependencies once. If you have Chrome, set `BROWSER_CHANNEL=chrome` in place of downloading Chromium.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund --prefix quality
quality/node_modules/.bin/playwright install chromium
node quality/deck.mjs
node quality/site.mjs
~~~

The site test answers browser requests from the built files under a simulated HTTPS project prefix. It flags unexpected requests and checks the interactive examples, layouts and accessibility rules. It does not publish or start a web server. The `--development` option tests available source pages while editing. Only the default mode checks the complete packaged copy.

Regenerate both team PDFs with the following commands. Use an isolated Python environment with `quality/requirements-print.txt`. Review the rendered pages as well.

~~~sh
node quality/deck.mjs --print
python3 -B quality/check_pdf.py
node quality/handout.mjs
python3 -B quality/check_handout.py
~~~

The handout rearranges the existing article for paper. It exposes both interactive states and gives each chapter a local evidence path. Both print pipelines place drafts under `.local/tmp/pdfs/`. Add `--draft` to each command for a private layout rehearsal.

## GitHub Pages is a separate release decision

[The workflow](../.github/workflows/pages.yml) has only a manual trigger. Its build job requires a public repository, the default branch and a checked publish input. It uses pinned actions, verifies the complete reviewed release, and stages only `_site/`. The deployment job uses GitHub’s `github-pages` environment. A push, a pull request or a local build does not publish anything.

When the owner has approved public release, enable GitHub Actions as the Pages source, review the target commit on the default branch, then run **Publish the reviewed site** with the publish option checked. Check the URL returned by the deployment from a signed-out browser, including the SQL worker and game. [GitHub’s instructions for custom Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) describe the repository settings.
