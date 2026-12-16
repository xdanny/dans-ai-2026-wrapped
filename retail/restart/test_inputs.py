"""Offline checks for the December holdout and its whole-invoice allocation."""

import hashlib
import shutil
import tempfile
import unittest
from pathlib import Path

import duckdb

from retail.incremental import inputs as previous
from retail.restart import inputs


class DecemberInputs(unittest.TestCase):
    def test_hash_entire_invoice(self):
        for raw in ("S-example", "C-example", "123", "00123", "A-example"):
            digest = hashlib.sha256(("taxi-transfer-v2/" + raw).encode()).hexdigest()
            self.assertEqual(inputs.sample(raw), inputs.PANELS[int(digest, 16) % 4])

    def test_all_source_rows_and_disjoint_invoices(self):
        doc = inputs.check()
        self.assertEqual((doc["rows"], doc["invoices"]), (25525, 1015))
        self.assertEqual(
            doc["separation"],
            {
                "priorPanels": 24,
                "priorLines": 516384,
                "priorLineOverlap": 0,
                "priorInvoiceOverlap": 0,
                "splitInvoices": 0,
            },
        )
        self.assertEqual(
            [doc["panels"][p]["rows"] for p in inputs.PANELS],
            [5626, 6601, 7342, 5956],
        )

    def test_no_hidden_columns(self):
        with duckdb.connect() as db:
            for panel in inputs.PANELS:
                file = inputs.SOURCE / panel / "lines.parquet"
                cursor = db.execute(
                    "SELECT * FROM read_parquet(?) LIMIT 0", [str(file)]
                )
                self.assertEqual(
                    [col[0] for col in cursor.description], inputs.original.COLUMNS
                )

    def test_old_simulator_untouched(self):
        self.assertEqual(previous.PANELS, ("2011-06-b", "2011-07-b"))
        self.assertEqual(previous.DATA, previous.HERE / "data")
        self.assertEqual(previous.plan.HERE, inputs.original.HERE)
        for panel in inputs.INCREMENTAL:
            batches, first, last = inputs.read(panel)
            self.assertEqual((first, last), (inputs.FIRST, inputs.LAST))
            self.assertEqual(batches[1], batches[2])
            self.assertNotEqual(batches[1], batches[3])

    def test_invoice_leak_fails_even_with_disjoint_lines(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            shutil.copytree(inputs.SOURCE, root / "data")
            first, second = (root / "data" / p / "lines.parquet" for p in inputs.SINGLE)
            with duckdb.connect(config={"threads": 1}) as db:
                db.execute(
                    "CREATE TABLE edits AS SELECT * FROM read_parquet(?)", [str(first)]
                )
                db.execute(
                    """UPDATE edits SET invoice=(SELECT invoice FROM read_parquet(?) LIMIT 1)
                       WHERE line_id=(SELECT min(line_id) FROM edits)""",
                    [str(second)],
                )
                db.execute("COPY edits TO ? (FORMAT PARQUET)", [str(first)])
            with self.assertRaisesRegex(ValueError, "overlap"):
                inputs.manifest(root)

    def test_archive_digest_checked_before_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "changed.zip"
            archive.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "archive digest"):
                inputs.generate(archive, Path(tmp) / "new")
            self.assertFalse((Path(tmp) / "new").exists())
