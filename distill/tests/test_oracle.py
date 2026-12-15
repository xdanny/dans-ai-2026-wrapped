"""Cross-check the Python grader using SQLite and small, hand-scored edge cases.

Only the case contract and raw rows are inputs to the reference SQL. No model
answers, saved scores, or Python-derived intermediate tables are used.
"""

from collections import Counter
import unittest

from taxilab.cases import Case, cases, expected
from taxilab.evaluate import CONDITIONS, order
from taxilab.grader import execute, grade
from taxilab.stress import successor_fixture


def reference_sql(case):
    """Build a relational answer using interval joins and per-key windows."""
    axis = case.axis
    if axis not in ("driver", "rider", "zone"):
        raise ValueError(axis)
    measure = ("net", "net - quote", "quote", "abs(net - quote)")[case.variant]
    match = ("net < quote", "net >= quote", "net > 0", "net <> quote")[case.variant]
    common = f"""
    WITH RECURSIVE days(day, opening) AS (
        SELECT {case.low}, {case.low} * 1440 + {case.start}
        UNION ALL
        SELECT day + 1, opening + 1440 FROM days WHERE day < {case.high}
    ), revisions AS (
        SELECT *, row_number() OVER (
            PARTITION BY ride ORDER BY revision DESC, stamp DESC
        ) AS position FROM dispatch
    ), entries AS (
        SELECT *, row_number() OVER (
            PARTITION BY entry ORDER BY revision DESC, stamp DESC
        ) AS position FROM ledger
    ), totals AS (
        SELECT ride, sum(CASE kind WHEN 'refund' THEN -cents WHEN 'paid' THEN cents ELSE 0 END) AS net
        FROM entries WHERE position = 1 GROUP BY ride
    ), eligible AS (
        SELECT r.*, coalesce(t.net, 0) AS net
        FROM revisions r LEFT JOIN totals t USING (ride)
        WHERE r.position = 1 AND r.state = 'done'
    ), anchors AS (
        SELECT e.*, day, ({measure}) AS amount, ({match}) AS qualifies
        FROM eligible e JOIN days ON minute >= opening AND minute < opening + 1440
    )
    """
    if case.family == "settlement":
        return common + f"""
        SELECT {axis}, count(*), sum(qualifies), sum(amount) FROM anchors GROUP BY {axis}
        """
    if case.family == "ranking":
        return common + f""", competition AS (
            SELECT day, {axis}, sum(amount) AS score,
                   rank() OVER (PARTITION BY day ORDER BY sum(amount) DESC) AS place
            FROM anchors GROUP BY day, {axis}
        )
        SELECT * FROM competition WHERE place <= {case.k}
        """
    if case.family == "comeback":
        # A successor inside the time limit exists iff the first one is inside it.
        zone = "AND next.zone = a.zone" if case.variant in (1, 3) else ""
        return common + f""", matches AS (
            SELECT a.*, EXISTS (
                SELECT 1 FROM eligible next
                WHERE next.{axis} = a.{axis} {zone}
                  AND (next.minute, next.ride) > (a.minute, a.ride)
                  AND next.minute <= a.minute + {case.gap}
            ) AS matched
            FROM anchors a
        )
        SELECT {axis}, count(*), sum(matched), sum(matched * amount) FROM matches GROUP BY {axis}
        """
    if case.family == "shifts":
        return common + f""", gaps AS (
            SELECT *, minute - lag(minute) OVER (PARTITION BY {axis} ORDER BY minute, ride) AS gap
            FROM anchors
        ), numbered AS (
            SELECT *, sum(gap IS NULL OR gap > {case.gap}) OVER (
                PARTITION BY {axis} ORDER BY minute, ride ROWS UNBOUNDED PRECEDING
            ) AS session FROM gaps
        ), sessions AS (
            SELECT {axis}, count(*) AS size, sum(amount) AS value
            FROM numbered GROUP BY {axis}, session
        )
        SELECT {axis}, count(*), max(size), max(value) FROM sessions GROUP BY {axis}
        """
    if case.family == "coverage":
        return common + f"""
        SELECT d.day, z.zone, count(DISTINCT a.{axis}), coalesce(sum(a.amount), 0)
        FROM days d CROSS JOIN zones z
        LEFT JOIN anchors a ON a.zone = z.zone AND a.day = d.day AND a.qualifies
        GROUP BY d.day, z.zone
        """
    raise ValueError(case.family)


def question(family, *, variant=0, high=1):
    return Case("audit", family, 0, 60, 1, high, "driver", 10, 2, variant)


def ride(number, minute, *, driver="D", zone="A", state="done", revision=1, stamp=None):
    return (number, revision, number if stamp is None else stamp, minute, zone, driver, "R", state, 100)


def payment(number, amount):
    return (number, 1, number, number, "paid", amount)


class ReferenceTests(unittest.TestCase):
    def test_all_teachers_and_holdouts_on_three_datasets(self):
        questions = [*cases(True), *cases()]
        self.assertEqual(len(questions), 50)
        self.assertEqual(len({q.prompt for q in questions}), 50)
        self.assertEqual(len({q.seed for q in questions}), 50)
        for q in questions:
            with self.subTest(question=q.id):
                result = grade(q, reference_sql(q))
                self.assertEqual([r["replicate"] for r in result["checks"]], [0, 1, 2])
                self.assertTrue(result["passed"], result)

    def test_each_condition_follows_every_other_condition_twice_per_family(self):
        schedule = order()
        self.assertCountEqual([c for c, _ in schedule], list(cases()))
        self.assertEqual(set(CONDITIONS), {"base", "skill", "control", "reviewed"})
        for family in {c.family for c, _ in schedule}:
            arrangements = [seq for c, seq in schedule if c.family == family]
            self.assertEqual(len(arrangements), 8)
            for seq in arrangements:
                self.assertCountEqual(seq, CONDITIONS)
            adjacent = Counter(pair for seq in arrangements for pair in zip(seq, seq[1:]))
            self.assertEqual(
                adjacent, Counter({(a, b): 2 for a in CONDITIONS for b in CONDITIONS if a != b})
            )

    def check_rows(self, q, rides, payments, answer):
        data = (["A", "B", "Unused"], rides, payments)
        self.assertEqual(expected(q, data), answer)
        self.assertEqual(sorted(execute(data, reference_sql(q))), answer)

    def test_corrections_precede_filters_and_only_current_money_counts(self):
        rides = [
            ride(1, 1500), ride(1, 1500, state="cancel", revision=2, stamp=0),
            ride(2, 1499), ride(2, 1500, stamp=10), ride(3, 2939), ride(4, 2940),
        ]
        payments = [
            payment(1, 800), payment(2, 150), (2, 1, 7, 2, "paid", 120),
            (3, 1, 3, 2, "refund", 170), (4, 1, 4, 2, "void", 210),
            (2, 0, 12, 2, "paid", 500),
        ]
        self.check_rows(question("settlement"), rides, payments, [["D", 2, 2, -50]])

    def test_ledger_correction_can_move_to_another_ride_or_void_the_payment(self):
        rides = [ride(1, 1500), ride(2, 1501, driver="E")]
        payments = [
            payment(1, 115), (1, 2, 7, 2, "paid", 150),
            payment(2, 600), (2, 2, 8, 2, "void", 600),
        ]
        self.check_rows(question("settlement"), rides, payments,
                        [["D", 1, 1, 0], ["E", 1, 0, 150]])

    def test_an_entirely_empty_ledger_still_has_rides_with_zero_net(self):
        self.check_rows(question("settlement"), [ride(1, 1500)], [], [["D", 1, 1, 0]])

    def test_rank_gaps_and_ties_at_cutoff(self):
        rides = [ride(i, 1500, driver=name) for i, name in enumerate("ABCD", 1)]
        payments = [payment(i, value) for i, value in enumerate([8, 8, 6, 5], 1)]
        self.check_rows(question("ranking"), rides, payments, [[1, "A", 8, 1], [1, "B", 8, 1]])
        payments[0] = payment(1, 9)
        payments[2] = payment(3, 8)
        self.check_rows(question("ranking"), rides, payments,
                        [[1, "A", 9, 1], [1, "B", 8, 2], [1, "C", 8, 2]])

    def test_lookahead_beyond_period_ignores_intervening_zones_and_cancelled_rides(self):
        rides = [
            ride(2, 2939), ride(1, 2939), ride(3, 2940, zone="B"),
            ride(4, 2941, state="cancel"), ride(5, 2949),
            ride(6, 1500, driver="E"), ride(7, 1511, driver="E"),
        ]
        payments = [payment(1, 10), payment(2, 130), payment(5, 1000)]
        self.check_rows(question("comeback", variant=1), rides, payments,
                        [["D", 2, 2, -60], ["E", 2, 0, 0]])
        rides[4] = ride(5, 2950)
        self.check_rows(question("comeback", variant=1), rides, payments,
                        [["D", 2, 1, -90], ["E", 2, 0, 0]])

    def test_intervening_zones_and_equal_timestamps_change_which_rides_match(self):
        # D visits A, B and A. E visits A twice in the same minute.
        by_measure = (
            [["D", 3, 2, 70], ["E", 2, 1, 40]],
            [["D", 3, 1, -80], ["E", 2, 1, -60]],
            [["D", 3, 2, 200], ["E", 2, 1, 100]],
            [["D", 3, 1, 80], ["E", 2, 1, 60]],
        )
        for q in [*cases(True), *cases()]:
            if q.family == "comeback":
                with self.subTest(question=q.id):
                    data = successor_fixture(q)
                    self.assertEqual(expected(q, data), by_measure[q.variant])
                    self.assertEqual(sorted(execute(data, reference_sql(q))), by_measure[q.variant])

    def test_session_equal_gap_crosses_days_and_maxima_come_from_different_sessions(self):
        rides = [ride(1, 2930), ride(2, 2940), ride(3, 2951)]
        payments = [payment(1, 10), payment(2, 20), payment(3, 300)]
        self.check_rows(question("shifts", high=2), rides, payments, [["D", 2, 2, 300]])

    def test_empty_day_and_zone_survive_and_each_person_counts_once(self):
        rides = [ride(1, 1500), ride(2, 1510), ride(3, 1520, zone="B")]
        payments = [payment(1, 10), payment(2, 20), payment(3, 125)]
        self.check_rows(question("coverage", high=2), rides, payments,
                        [[1, "A", 1, 30], [1, "B", 0, 0], [1, "Unused", 0, 0],
                         [2, "A", 0, 0], [2, "B", 0, 0], [2, "Unused", 0, 0]])

    def test_no_eligible_rides_only_produces_the_grid(self):
        rides = [ride(1, 1500, state="cancel")]
        for family in ("settlement", "ranking", "comeback", "shifts"):
            self.check_rows(question(family), rides, [payment(1, 10)], [])
        self.check_rows(question("coverage"), rides, [payment(1, 10)],
                        [[1, "A", 0, 0], [1, "B", 0, 0], [1, "Unused", 0, 0]])
