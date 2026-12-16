"""Publication must never copy raw logs, local state or stale packages."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

if __package__:
    from . import evidence as e
else:
    import evidence as e


def test_private_lines_are_dropped_while_relative_errors_survive():
    parts = [
        "dbt check passed",
        "authorization header removed",
        "hostname from shell",
        "-rw-r--r--@ 1 owner  staff file",
        "/Users/" + "sample/Documents/local.txt",
        "example" + "@example.org",
        "x" * 140,
        "error: wrong trip grain in models/metrics.sql",
    ]
    text, shortened = e.excerpt("\n".join(parts))
    assert shortened
    assert text == parts[0] + "\n" + parts[-1]
    command = e.public_text("\x1b[32mcat /private/var/folders/ab/cd/T/taxi-build-123/workspace/faq")
    assert command == "cat <workspace>/faq"
    assert e.public_text("find /private/var/folders/ab/cd/T/taxi-build-123 -maxdepth 4") == (
        "find <build-root> -maxdepth 4"
    )
    assert e.public_text("find /private/tmp -name parquet") == "find <temp> -name parquet"
    with pytest.raises(ValueError, match="possible private"):
        e.dump(Path("never-created.json"), {"text": parts[4]})


def test_settings_dump_does_not_expose_host_timezone_or_change_other_literals():
    zone = "America/New_York"
    text = f"('TimeZone', '{zone}', 'The current time zone', 'VARCHAR')\nSELECT '{zone}'"
    assert e.excerpt(text) == (text.replace(zone, "<host timezone>", 1), False)


def test_extension_search_roots_are_anonymous_but_unrelated_paths_are_blocked():
    home = "/Users/" + "sample"
    for suffix in (
        "/.duckdb -maxdepth 5",
        " -path '*/duckdb/*parquet*'",
        r" -type f \\( -name 'parquet.duckdb_extension'",
    ):
        assert e.public_text("find " + home + suffix) == "find <home>" + suffix
    cache = home + "/.cache/wrapped-student"
    assert e.public_text("find " + cache + " -iname '*parquet*'") == (
        "find <python-envs> -iname '*parquet*'"
    )
    assert e.public_text("ls " + cache + "/abcdef/lib") == "ls <python-env>/lib"
    with pytest.raises(ValueError):
        e.ensure_public(e.public_text(cache + "-other"), "fixture")
    for line in (home + "/.duckdb/extensions/file", "find " + home + " -maxdepth 3"):
        with pytest.raises(ValueError, match="possible private"):
            e.ensure_public(e.public_text(line), "fixture")


def test_selects_public_source_only(tmp_path):
    for name in (
        "models/a.sql",
        "profiles.yml",
        "target/build.sql",
        ".private/key.sh",
        "nested/.hidden/stash.sql",
        "logs/query.sql",
        "model-inputs/job.sql",
        "input/rows.csv",
        "exports/stats.csv",
        "run.json",
        "events.jsonl",
    ):
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("test data")
    assert e.source_files(tmp_path) == {"models/a.sql": "test data", "profiles.yml": "test data"}
    (tmp_path / "models/b.sql").symlink_to(tmp_path / "models/a.sql")
    with pytest.raises(ValueError, match="symlinks"):
        e.source_files(tmp_path)
    with pytest.raises(ValueError):
        e.source_files(tmp_path / "models/b.sql")


def test_rejects_sensitive_or_oversized_source(tmp_path):
    for text in ("x" * 250_001, "select 'alice" + "@example.com'"):
        (tmp_path / "project.sql").write_text(text)
        with pytest.raises(ValueError):
            e.source_files(tmp_path)


def test_observations_keep_command_order_and_skip_conversation(tmp_path):
    path = tmp_path / "attempt-1.events.jsonl"
    event = {
        "type": "item.completed",
        "item": {
            "type": "command_execution",
            "id": "item_1",
            "exit_code": 0,
            "command": "echo hello",
            "aggregated_output": "hello",
        },
    }
    ignored = {"type": "item.completed", "item": {"type": "agent_message", "text": "excluded\u0085x"}}
    path.write_text(json.dumps(ignored, ensure_ascii=False) + "\n\n" + json.dumps(event) + "\n")
    projection = [
        {"anchor": "A1C0", "attempt": 1, "command": 0, "exit": 0, "mentions": [], "signals": []}
    ]
    rows = e.actions(path, projection, 1)
    assert rows[0]["line"] == 3 and rows[0]["output"] == "hello" and len(rows) == 1
    assert "excluded" not in str(rows)
    with pytest.raises(ValueError, match="numbering drift"):
        e.actions(path, [dict(projection[0], exit=1)], 1)
    with pytest.raises(ValueError, match="incomplete"):
        e.actions(path, [*projection, dict(projection[0], command=1)], 1)


def test_public_pilot_and_historical_receipt_match():
    e.verify_pilot()
    facts = e.load(e.ARTIFACT / "builds.json")
    assert facts["archive"]["sourceFixture"]["rows"] == 300
    assert facts["archive"]["elapsedSeconds"] == pytest.approx(1059.5783044160344)
    assert facts["pilot"]["attempts"][0]["elapsed_seconds"] == 73.0303
    assert facts["slotSeconds"] == pytest.approx(76.64266)
    assert facts["pilot"]["attempts"][0]["commands"] == 27
    assert e.load(e.ARTIFACT / "actions.json")["attempts"][0]["submitted"]["raw"] == 1000


@pytest.mark.parametrize("change", ["stale", "linked", "modified", "timing"])
def test_pilot_rejects_tampering(tmp_path, change):
    root = tmp_path / "pilot"
    shutil.copytree(e.ARTIFACT, root)
    project = root / "product"
    if change == "stale":
        (project / "old.json").write_text("{}")
    elif change == "linked":
        (project / "old").symlink_to(root / "builds.json")
    elif change == "modified":
        (project / "serving.duckdb").write_bytes(b"bad")
    else:
        facts = e.load(root / "builds.json")
        facts["slotSeconds"] = 72
        e.dump(root / "builds.json", facts)
    with pytest.raises(ValueError):
        e.verify_pilot(root)


def test_only_empty_or_draft_destination_can_be_replaced(tmp_path, monkeypatch):
    monkeypatch.setattr(e, "STUDY", tmp_path)
    out = tmp_path / "results"
    out.mkdir()
    (out / "old").write_text("keep this")
    staged = tmp_path / "staging" / "new"
    staged.mkdir(parents=True)
    (staged / "ready").write_text("new")
    with pytest.raises(FileExistsError):
        e.install_package(staged, out)
    assert (out / "old").read_text() == "keep this"
    link = tmp_path / "link"
    link.symlink_to(out)
    with pytest.raises(ValueError):
        e.install_package(staged, link)
    (out / "old").unlink()
    e.dump(out / "index.json", {"schema": 1, "complete": False, "planned": 144})
    e.install_package(staged, out)
    assert (out / "ready").read_text() == "new"
    assert (staged.parent / "draft" / "index.json").exists()


def test_refuses_partial_results_with_no_verified_reviews(tmp_path):
    with pytest.raises(ValueError, match="verified reviews"):
        e.pack_study(tmp_path, tmp_path / "published", None)
    assert not (tmp_path / "published").exists()
