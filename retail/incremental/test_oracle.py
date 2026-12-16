"""Small hand-calculated examples independent of the dbt project and experiment data."""

import unittest
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from .oracle import QUERIES, TABLES, TYPES, Event, answers, expected, load

D1, D2, D3 = (date(2011, 6, i) for i in range(1, 4))
SALE = Event(100, 1, "sale", 100, D2, "UK", 4, 125, False)


def refund(key, day=D2, units=1, ref=100):
    return Event(key, 1, "refund", ref, day, "-", units, 0, False)


class AccountingTests(unittest.TestCase):
    def test_refund_priority_and_ties(self):
        rows = [
            refund(1, D3),
            refund(6, D2, 1),
            refund(4, D2, 3),
            refund(2, D2, 2),
            refund(8, D1, 90),
            refund(9, D1, 90, 999),
            refund(3, units=87)._replace(voided=True),
            SALE,
        ]
        result = expected([rows], D1, D3)
        self.assertEqual(
            result["ledger"],
            [
                (2, 100, D2, "UK", "refund", 2, -250),
                (100, 100, D2, "UK", "sale", 4, 500),
            ],
        )
        self.assertEqual(
            result["exceptions"],
            [
                (1, "over_limit"),
                (4, "over_limit"),
                (6, "over_limit"),
                (8, "before_sale"),
                (9, "missing_sale"),
            ],
        )
        self.assertEqual(
            answers(result)[1],
            [("before_sale", 1, 8), ("missing_sale", 1, 9), ("over_limit", 3, 1)],
        )

    def test_late_sale_redelivery_and_correction(self):
        initial = [refund(1, D2, 2), refund(2, D3, 2)]
        later = [SALE, SALE, initial[0]]
        self.assertEqual(
            expected([initial], D1, D3)["exceptions"],
            [(1, "missing_sale"), (2, "missing_sale")],
        )
        once = expected([initial, later], D1, D3)
        self.assertEqual(once, expected([initial, later, later], D1, D3))
        self.assertEqual(once["exceptions"], [])
        self.assertEqual(answers(once)[0], [("Overseas", 0, 0, 0), ("UK", 500, 500, 0)])

        revised = SALE._replace(
            version_no=3, booked_on=D3, market="Overseas", units=3, unit_pence=175
        )
        correction = [revised, SALE._replace(version_no=2, voided=True), SALE]
        final = expected([initial, later, later, correction], D1, D3)
        self.assertEqual(final, expected([correction, later, initial], D1, D3))
        self.assertEqual(final["events"], initial + [revised])
        self.assertEqual(final["exceptions"], [(1, "before_sale")])
        self.assertEqual(
            final["ledger"],
            [
                (2, 100, D3, "Overseas", "refund", 2, -350),
                (100, 100, D3, "Overseas", "sale", 3, 525),
            ],
        )
        self.assertEqual(
            final["cashbook"][-2:],
            [(D3, "Overseas", 525, 350, 175, 175), (D3, "UK", 0, 0, 0, 0)],
        )

    def test_void_and_stale_then_restore(self):
        initial = [SALE, refund(1, units=4), refund(2, D3, 2)]
        void = [e._replace(version_no=2, voided=True) for e in initial[:2]]
        result = expected([initial, void, initial], D1, D3)
        self.assertEqual(result["ledger"], [])
        self.assertEqual(result["exceptions"], [(2, "missing_sale")])
        self.assertEqual(result["events"], [void[1], initial[2], void[0]])
        new = SALE._replace(version_no=3)
        restored = expected([initial, void, [new]], D1, D3)
        self.assertEqual(restored["exceptions"], [])
        self.assertEqual(restored["ledger"][0], (2, 100, D3, "UK", "refund", 2, -250))

    def test_quiet_days_and_sql_answers(self):
        overseas = Event(8, 1, "sale", 8, D1, "Overseas", 1, 99, False)
        initial = [overseas, SALE, refund(4, units=4), refund(3, ref=21)]
        tables = expected([initial], D1, D3)
        target = [
            [("Overseas", 99, 0, 99), ("UK", 500, 500, 0)],
            [("missing_sale", 1, 3)],
            [(D1, "UK", 0), (D2, "Overseas", 99), (D3, "Overseas", 99), (D3, "UK", 0)],
        ]
        self.assertEqual(answers(tables), target)
        with duckdb.connect() as conn:
            for name, fields in TABLES.items():
                schema = ", ".join(f"{key} {TYPES[key]}" for key in fields)
                conn.execute(f"CREATE TABLE {name} ({schema})")
                placeholders = ", ".join("?" for _ in fields)
                conn.executemany(
                    f"INSERT INTO {name} VALUES ({placeholders})", tables[name]
                )
            sql = conn.extract_statements(QUERIES)
            self.assertEqual([conn.execute(q.query).fetchall() for q in sql], target)

    def test_invalid_fixtures(self):
        for row in [
            SALE[:-1],
            SALE._replace(voided=0),
            SALE._replace(units=True),
            SALE._replace(version_no=0),
            SALE._replace(market="-"),
            SALE._replace(units=-2),
            SALE._replace(unit_pence=0),
            SALE._replace(sale_id=77),
            SALE._replace(kind="credit"),
            SALE._replace(booked_on=datetime(2011, 6, 2, tzinfo=UTC)),
            SALE._replace(event_id=None),
            refund(1)._replace(unit_pence=100),
            refund(3)._replace(market="UK"),
        ]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                expected([[row]], D1, D3)
        with self.assertRaises(ValueError):
            expected([[SALE]], D3, D3)
        with self.assertRaises(ValueError):
            expected([], D3, D1)
        for changes in [
            [SALE._replace(version_no=2), SALE, SALE._replace(units=9)],
            [refund(1), refund(1, ref=77)._replace(version_no=2)],
            [refund(1), refund(3, ref=1)],
            [SALE, refund(100, ref=3)._replace(version_no=2)],
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                expected([[e] for e in changes], D1, D3)

    def test_delivery_column_order_and_types(self):
        with TemporaryDirectory() as tmp, duckdb.connect() as conn:
            path = Path(tmp) / "rows.parquet"
            conn.execute("""
                CREATE TABLE fixture AS SELECT false AS voided, 125 AS unit_pence, 4 AS units,
                'UK' AS market, DATE '2011-06-02' AS booked_on, 100 AS sale_id,
                'sale' AS kind, 1 AS version_no, 100 AS event_id
            """)
            conn.table("fixture").write_parquet(str(path))
            self.assertEqual(load(path), [SALE])
            path.unlink()
            conn.execute("ALTER TABLE fixture ALTER booked_on TYPE TIMESTAMP")
            conn.table("fixture").write_parquet(str(path))
            with self.assertRaises(ValueError):
                load(path)
