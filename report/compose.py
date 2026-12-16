"""Reproduce the Taxi results in the report and the slides from the frozen cohort.

This never runs student code, consults a model, or reads private logs.
Only the marked HTML regions receive changes. Interpretations stay with the
editor. Run with --check before freezing the site or printing the deck.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pages.inventory import REGISTRATION, read, require, student_files
from pipeline.analyze import CONDITIONS, analyze
from pipeline.markers import calculate

NAMES = {"standard": "Standard", "general": "General", "trace": "From traces"}
TECHNIQUES = {
    "parse": "Parse the SQL file",
    "ids": "Check for missing or extra IDs",
    "receipt": "Hash the input files",
}


def evidence(root=ROOT):
    pins = student_files(root, final=True)

    def data(name):
        relative = f"pipeline/study/results/{name}.json"
        return read(root, relative, pins[relative])

    runs = data("runs")
    summary = analyze(runs)
    require(
        summary["scheduleSha256"] == REGISTRATION
        and summary["complete"] is True
        and summary["coverage"]["completeBlocks"] == 48
        and summary == data("summary"),
        "The report needs all 48 verified blocks and a current summary.",
    )
    markers = calculate(root / "pipeline/study/results", runs)
    require(markers == data("markers"), "Text matches differ from the study.")
    return summary, markers["groups"]


def sign(value):
    return f"{value:+.1f}".replace("-", "−") if value else "0.0"


def interval(comparison):
    low, high = comparison["uncertainty"]["ci95Pp"]
    return f"{sign(low)} to {sign(high)}"


def probability(comparison):
    p = comparison["uncertainty"]["signFlipP"]
    return f"{p:.3f}"


def plural(count, word):
    return (
        f"{count} {word}"
        if count == 1
        else f"{count} {word}{'es' if word == 'loss' else 's'}"
    )


def net_title(comparison):
    diff = comparison["gains"] - comparison["losses"]
    if not diff:
        return "The guide and standard skills tied."
    noun = "pass" if abs(diff) == 1 else "passes"
    return f"The guide had {abs(diff)} {'more' if diff > 0 else 'fewer'} {noun} than standard."


def slide_results(summary):
    scores = summary["conditions"]
    primary = summary["comparisons"]["trace-standard"]["first"]
    secondary = summary["comparisons"]["trace-general"]["first"]
    chart = []
    for arm in CONDITIONS:
        m = scores[arm]["first"]
        # Keep a quarter of the available width free for the fraction.
        extra = " learned" if arm == "trace" else ""
        chart.append(
            f'<div><b>{NAMES[arm]}</b><div class="meter{extra}">'
            f'<i style="width:{75 * m["accepted"] / m["n"]:.3f}%"></i>'
            f"{m['accepted']} / {m['n']}</div></div>"
        )

    def sentence(p, baseline):
        return (
            f"<p><strong>Against {baseline}</strong><br>"
            f"{plural(p['gains'], 'gain')}, {plural(p['losses'], 'loss')}, "
            f"{plural(p['ties'], 'tie')}</p>"
        )

    return "\n".join(
        [
            f"<h2>{net_title(primary)}</h2>",
            '<div class="split"><div class="bar-list">',
            *chart,
            '</div><div class="answer">',
            sentence(primary, "standard skills"),
            sentence(secondary, "the checklist"),
            "</div></div>",
            (
                '<p class="after">Guide vs. standard skills &nbsp; · &nbsp; '
                f"{sign(primary['deltaPp'])} percentage points &nbsp; · &nbsp; "
                f"95% interval &nbsp; {interval(primary)} &nbsp; · &nbsp; "
                f"Month sign-flip p = {probability(primary)}</p>"
            ),
        ]
    )


def slide_markers(groups):
    rows = []
    for key, name in TECHNIQUES.items():
        counts = "".join(
            f"<td>{len(groups[c][key])} / {groups[c]['n']}</td>" for c in CONDITIONS
        )
        rows.append(f"<tr><td>{name}</td>{counts}</tr>")
    return "\n".join(
        [
            "<h2>Did the advice reach the work?</h2>",
            '<table aria-label="First submissions matching each text search">',
            '<thead><tr><th scope="col">Technique</th>'
            + "".join(f'<th scope="col">{NAMES[c]}</th>' for c in CONDITIONS)
            + "</tr></thead><tbody>",
            *rows,
            "</tbody></table>",
            '<p class="after">Open a match. Does the command do what its name suggests?</p>',
        ]
    )


def report(summary):
    coverage = summary["coverage"]
    scores = summary["conditions"]
    primary = summary["comparisons"]["trace-standard"]["first"]
    secondary = summary["comparisons"]["trace-general"]["first"]
    bars = []
    rows = []
    for c in CONDITIONS:
        m = scores[c]["first"]
        final = scores[c]["final"]
        bars.append(
            f'<div class="score"><span>{NAMES[c]}</span>'
            f'<i aria-hidden="true" style="--width:{m["pct"]:.3f}%"></i>'
            f"<b>{m['accepted']}/{m['n']}</b></div>"
        )
        rows.append(
            f'<tr><th scope="row">{NAMES[c]}</th>'
            f"<td>{m['normalAccepted']}/{m['n']}</td>"
            f"<td>{m['independent']}/{m['n']}</td>"
            f"<td>{final['accepted']}/{final['n']}</td></tr>"
        )
    timed = sum(row["first"]["timeouts"] for row in scores.values())
    counted = sum(row["first"]["timeoutAccepted"] for row in scores.values())
    time_note = "All first attempts finished within the limit."
    if timed == 1:
        time_note = "One first attempt hit the limit and " + (
            "left a passing product." if counted else "failed the check."
        )
    elif timed:
        time_note = f"Of the {timed} first attempts that hit the limit, {counted} left a passing product."
    includes_zero = secondary["uncertainty"]["ci95Pp"][0] <= 0 <= secondary["uncertainty"]["ci95Pp"][1]
    reading = (
        "We can’t tell whether learning from the traces helped more than a general checklist."
        if includes_zero else
        "This interval covers variation across the months in one year of one task."
    )
    return "\n".join(
        [
            f"<h3>{net_title(primary)}</h3>",
            '<figure class="aside summary-card">',
            '<span class="flag">First submissions accepted &nbsp; / &nbsp; 5-minute limit</span>',
            *bars,
            f"<figcaption>Each row covers the same 24 files, twice. {time_note}</figcaption>",
            "</figure>",
            (
                "<p>Against the standard skills, "
                f"the guide recorded {plural(primary['gains'], 'gain')}, {plural(primary['losses'], 'loss')} "
                f"and {plural(primary['ties'], 'tie')}. A gain means only the build with the guide passed. "
                f"The difference was <strong>{sign(primary['deltaPp'])} percentage points</strong>. "
                f"The 95% interval ran from {interval(primary)} points "
                f"(month sign-flip p = {probability(primary)}).</p>"
            ),
            (
                f"<p>Against the general checklist, the guide recorded {plural(secondary['gains'], 'gain')}, "
                f"{plural(secondary['losses'], 'loss')} and {plural(secondary['ties'], 'tie')}. "
                f"The difference was {sign(secondary['deltaPp'])} percentage points "
                f"(95% interval from {interval(secondary)} points, p = {probability(secondary)}). "
                f"<strong>{reading}</strong></p>"
            ),
            "<details><summary>How much could the month or the grading rule matter?</summary>",
            (
                "<p>For the intervals I resampled the twelve months 20,000 times. The p-values ask how often "
                "we’d see a gap at least this large if we flipped the direction of each month’s result. "
                "The methods make different assumptions. Nearby months may be related.</p>"
            ),
            '<figure class="stages"><table><caption>Three other ways to read the outcome</caption>',
            (
                '<thead><tr><th scope="col">Skills</th><th scope="col">Clean exit</th>'
                '<th scope="col">Empty database</th><th scope="col">After repair</th></tr></thead><tbody>'
            ),
            *rows,
            "</tbody></table>",
            (
                f"<figcaption>Clean exit requires a first pass and normal termination. The next column "
                "counts first attempts that passed an independent rebuild from scratch. The last uses "
                f"the original checker after up to one 120-second repair. Across {coverage['completed']} "
                f"projects, Qwen made {coverage['attempts'] - coverage['completed']} repair attempts."
                "</figcaption></figure>"
            ),
            (
                '<p>See <a href="../pipeline/studio/#results">each paired result</a>, '
                'the <a href="../pipeline/study/protocol.html">protocol</a> and '
                '<a href="../pipeline/study/schedule.json">the order fixed before evaluation</a>.</p>'
            ),
            "</details>",
        ]
    )


def replace_region(text: str, key: str, snippet: str) -> str:
    start, end = f"<!--{key}-start-->", f"<!--{key}-end-->"
    require(
        text.count(start) == text.count(end) == 1
        and text.index(start) < text.index(end),
        f"Ambiguous {key} region",
    )
    return (
        text.split(start)[0] + start + "\n" + snippet + "\n" + end + text.split(end)[1]
    )


def compose(check, root=ROOT):
    summary, groups = evidence(root)
    snippets = {
        "report/index.html": {"results": report(summary)},
        "guide/deck.html": {
            "outcome": slide_results(summary),
            "uptake": slide_markers(groups),
        },
    }
    changed = {}
    for filename, regions in snippets.items():
        path = root / filename
        source = text = path.read_text(encoding="utf-8")
        for key, snippet in regions.items():
            text = replace_region(text, key, snippet)
        if source != text:
            changed[filename] = text
    if check and changed:
        raise ValueError(f"Stale study results in {', '.join(changed)}")
    for filename, text in changed.items():
        (root / filename).write_text(text, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Fail on stale data without writing"
    )
    try:
        compose(parser.parse_args().check)
        print(
            "Verified 144 project receipts, two paired comparisons and three text searches."
        )
    except (ValueError, KeyError, OSError) as exc:
        sys.exit(f"Report stopped. {exc}")
