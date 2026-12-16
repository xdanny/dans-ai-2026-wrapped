from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from report import compose


class PairedReport(unittest.TestCase):
    def setUp(self):
        def match(gains, losses):
            return {
                "first": {
                    "gains": gains,
                    "losses": losses,
                    "ties": 48 - gains - losses,
                    "deltaPp": (gains - losses) * 100 / 48,
                    "uncertainty": {"ci95Pp": [-6.25, 12.5], "signFlipP": 0.875},
                }
            }

        self.summary = {
            "comparisons": {
                "trace-standard": match(1, 2),
                "trace-general": match(4, 4),
            },
            "conditions": {
                arm: {
                    "first": {
                        "accepted": 24 + int(arm == "standard"),
                        "n": 48,
                        "normalAccepted": 23,
                        "independent": 17,
                        "timeouts": 4,
                        "timeoutAccepted": 1 + int(arm == "standard"),
                        "pct": (24 + int(arm == "standard")) * 100 / 48,
                    },
                    "final": {"accepted": 40, "n": 48},
                }
                for arm in compose.CONDITIONS
            },
            "coverage": {"completed": 144, "attempts": 215},
        }
        self.markers = {
            arm: {"n": 48, "parse": [0], "ids": [], "receipt": [0, 1]}
            for arm in compose.CONDITIONS
        }

    def test_report_does_not_turn_loss_into_win_or_hide_timeouts(self):
        report = compose.report(self.summary)
        self.assertIn("1 fewer pass", report)
        self.assertIn("1 gain, 2 losses and 45 ties", report)
        self.assertIn("−2.1 percentage points", report)
        self.assertIn("sign-flip p = 0.875", report)
        self.assertIn("4 gains, 4 losses and 40 ties", report)
        self.assertIn("12 first attempts that hit the limit, 4 left", report)
        self.assertIn("71 repair attempts", report)
        self.assertEqual(report.count("17/48"), 3)
        slide = compose.slide_results(self.summary)
        self.assertIn("1 fewer pass", slide)
        self.assertIn("4 gains, 4 losses, 40 ties", slide)
        self.assertIn("25 / 48", slide)
        self.assertEqual(compose.slide_markers(self.markers).count("0 / 48"), 3)

    def test_ties_and_reversals(self):
        self.assertEqual(
            "The guide and standard skills tied.",
            compose.net_title({"gains": 7, "losses": 7}),
        )
        self.assertIn("3 more passes", compose.net_title({"gains": 8, "losses": 5}))
        self.assertEqual(compose.sign(0), "0.0")

    def test_no_incomplete_report_or_ambiguous_replacement(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "pipeline/study/results/index.json"
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps({"complete": False}))
            with self.assertRaisesRegex(ValueError, "Missing completed"):
                compose.evidence(Path(name))
        for text in (
            "",
            "<!--test-end--><!--test-start-->",
            "<!--test-start--><!--test-start--><!--test-end-->",
        ):
            with self.assertRaisesRegex(ValueError, "Ambiguous"):
                compose.replace_region(text, "test", "example")

    def test_edit_preserves_other_sections_and_check_never_writes(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            deck, article = root / "guide/deck.html", root / "report/index.html"
            for page, regions in (
                (deck, ["outcome", "uptake"]),
                (article, ["results"]),
            ):
                page.parent.mkdir()
                page.write_text(
                    "KEEP\n"
                    + "".join(
                        f"<!--{key}-start-->placeholder<!--{key}-end-->"
                        for key in regions
                    )
                    + "\nKEEP"
                )
            original = deck.read_bytes()
            with patch.object(
                compose, "evidence", return_value=(self.summary, self.markers)
            ):
                with self.assertRaisesRegex(ValueError, "Stale"):
                    compose.compose(True, root)
                self.assertEqual(original, deck.read_bytes())
                compose.compose(False, root)
                compose.compose(True, root)
            for path in (deck, article):
                text = path.read_text()
                self.assertNotIn("placeholder", text)
                self.assertEqual(text.count("KEEP"), 2)
