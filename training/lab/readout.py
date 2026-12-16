"""Write a script-free presentation of a completed loopback call, separate from the archive."""

from __future__ import annotations

from datetime import UTC, datetime
from html import escape
from pathlib import Path

from . import ROOT, read
from .live import CODE_TASK


def new_path(destination: Path):
    if destination.suffix.lower() != ".html" or not destination.parent.is_dir():
        raise ValueError("Choose a new .html file in an existing folder.")
    if destination.exists() or destination.is_symlink():
        raise ValueError("That file already exists. Choose a new name to preserve prior results.")


def detail(title, text):
    return f"<details><summary>{escape(title)}</summary><pre>{escape(text)}</pre></details>"


def timing(turn):
    tokens = turn["completion_tokens"]
    count = "" if tokens is None else f" · {tokens:,} output tokens"
    return f'<p class="meta">{turn["ms"]:,} ms round trip{count}</p>'


def outcome(result):
    if "error" in result:
        return '<p class="error">' + escape(result["error"]) + "</p>"
    rows = result["rows"]
    if not rows:
        return "<strong>0 rows</strong>"
    if len(rows) == 1 and len(rows[0]) == 1:
        cell = rows[0][0]
        return "<strong>" + escape("NULL" if cell is None else str(cell)) + "</strong>"

    def cell_html(value):
        text = "NULL" if value is None else str(value)
        return escape(text[:240] + ("…" if len(text) > 240 else ""))

    columns = "".join("<th scope='col'>" + cell_html(c) + "</th>" for c in result["columns"])
    body = "".join(
        "<tr>" + "".join(f"<td>{cell_html(v)}</td>" for v in row) + "</tr>" for row in rows
    )
    return (
        '<div class="scroll" tabindex="0" role="region" aria-label="SQLite rows">'
        f"<table><caption>{len(rows)} rows</caption><thead><tr>{columns}</tr></thead>"
        f"<tbody>{body}</tbody></table></div>"
    )


def sql_sections(response):
    """Use only the score key and database seed as context. Never substitute a saved prediction."""
    case = read("cases")[response["case"]]
    history = [case["seed"]] if response["case"] == "repair" else []
    count = len(response["turns"])
    label = {
        "swimming": "Swimmers · training questions",
        "pets": "Pets · seen development questions",
        "repair": "Revenue · seeded repair",
    }[response["case"]]
    for i, turn in enumerate(response["turns"], start=1):
        key = case["turns"][i - 1]
        result = turn["result"]
        if "error" in result:
            status = "SQL failed" if turn["sql"] else "No usable SQL"
        elif not result["value"]:
            status = "Results differ"
        else:
            status = (
                "Values and labels match" if result["strict"] else "Values match. Labels differ."
            )
        kind = "ok" if result["value"] else "warn"
        previous = detail("SQL carried into this question", "\n\n".join(history)) if history else ""
        answer = detail("Full response", turn["text"]) if turn["sql"] != turn["text"] else ""
        next_link = ""
        if i < count:
            next_link = f'<a class="next" href="#turn-{i + 1}">Next question →</a>'
        elif count > 1:
            next_link = '<a class="next" href="#turn-1">First question ↺</a>'
        back = f'<a href="#turn-{i - 1}">← Previous</a>' if i > 1 else "<span></span>"
        nav = f"<nav>{back}{next_link}</nav>" if count > 1 else ""
        prompt = (
            " · " + escape(response["repair_prompt"]) + " prompt"
            if response["repair_prompt"]
            else ""
        )
        stopped = ""
        if i == count and "stopped" in response:
            stopped = '<p class="warn">' + escape(response["stopped"]) + "</p>"
        yield f"""<section id="turn-{i}" tabindex="-1">
          <p class="kicker">{label} · Turn {i} of {len(case["turns"])}</p>
          <h1>{escape(turn["question"])}</h1>
          <p class="meta">{escape(response["arm"])} · {escape(response["tables"])} · {escape(response["history"])}{prompt}</p>
          <div class="compare">
            <div class="{kind}"><h2>Returned SQL result</h2>{outcome(result)}</div>
            <div><h2>Answer key</h2>{outcome(key["expected"])}</div>
          </div>
          <div class="turn-belt"><p class="verdict {kind}">{status}</p>{nav}</div>
          {stopped}
          <h2>Model SQL</h2><pre>{escape(turn["sql"] or "No query extracted")}</pre>
          {timing(turn)}
          {answer}{previous}{detail("Reference SQL", key["reference"])}
        </section>"""
        if turn["sql"]:
            history.append(turn["sql"])


def code_section(response):
    verdict = response["verifier"]
    state = "ok" if verdict["reward"] else "warn"
    failure = detail("Verifier error", verdict["error"]) if "error" in verdict else ""
    return f"""<section id="turn-1">
      <p class="kicker">New arithmetic check · Outside the historical benchmarks</p>
      <h1>How many batches do we need?</h1>
      <p>Count the last batch even if it is only partly full.</p>
      <div class="compare">
        <div class="{state}"><h2>Cases passed</h2><strong>{verdict["passed"]} / {verdict["tests"]}</strong></div>
        <div><h2>Binary reward</h2><strong>{verdict["reward"]}</strong></div>
      </div>
      <h2>Model response</h2><pre>{escape(response["text"])}</pre>
      {timing(response)}
      {failure}{detail("Original question", CODE_TASK)}
      <p class="meta">A bounded arithmetic interpreter checked the expression. No repository tests or training updates ran.</p>
    </section>"""


def render(response):
    if response.get("source") != "local HTTP completion":
        raise ValueError("Only completed local HTTP runs can create a run readout.")
    sections = "".join(sql_sections(response)) if "turns" in response else code_section(response)
    when = datetime.now(UTC).strftime("%Y-%m-%d · %H:%M UTC")
    style = (ROOT / "web/readout.css").read_text(encoding="utf-8")
    credits = ""
    if response.get("case") in ("swimming", "pets"):
        credits = (
            'Questions and references adapted from <a href="https://yale-lily.github.io/cosql">'
            "CoSQL</a>, Yu et al., 2019, under "
            '<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. '
            "The demonstration uses selected questions and checks results in SQLite."
        )
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>Local response · Dan’s AI 2026 wrapped</title>
  <style>{style}</style>
</head>
<body>
  <header><b>Dan’s AI 2026 wrapped</b><span>Saved local response · {when}</span></header>
  <main>
    <p class="model">Server model　<b>{escape(response["model"])}</b></p>
    {sections}
  </main>
  <footer>Generated from a loopback HTTP response. The server supplied the model name.
  Verify checkpoint hashes separately. {credits}</footer>
</body></html>
"""


def write_readout(response, destination):
    new_path(destination)
    document = render(response)
    with destination.open("x", encoding="utf-8") as writer:
        writer.write(document)
