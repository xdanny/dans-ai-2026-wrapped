"""Generate dispatch problems and independent record-level reference answers."""

from collections import Counter, defaultdict
from dataclasses import dataclass
import random
import sqlite3

SCHEMA = """
CREATE TABLE zones(zone TEXT PRIMARY KEY);
CREATE TABLE dispatch(ride INTEGER, revision INTEGER, stamp INTEGER, minute INTEGER,
 zone TEXT, driver TEXT, rider TEXT, state TEXT, quote INTEGER);
CREATE TABLE ledger(entry INTEGER, revision INTEGER, stamp INTEGER, ride INTEGER,
 kind TEXT, cents INTEGER);
""".strip()
CONTRACT = """SQLite 3. Use only these tables, integer arithmetic and built-in SQLite functions.
{schema}
Both feeds contain corrections. Each ride has one current dispatch row and each entry has one current ledger row. In either feed highest revision wins, then highest stamp within that revision. Stamps are unique within each feed. Use current rows only. A ride is eligible only in state 'done'. All amounts are nonnegative integer cents, including refunds. Net per ride is total 'paid' minus total 'refund', ignoring 'void'. A ride without money entries has net zero. quote is the quoted fare in cents. minute counts local minutes from midnight of day zero, with no DST. Service day d begins at minute 1440*d + {start} inclusive and lasts 1440 minutes. All IDs, states, amounts, times and assignments are non-null. No other tables or implicit ordering exist.""".replace("{schema}", SCHEMA)

FAMILIES = ("settlement", "ranking", "comeback", "shifts", "coverage")


@dataclass(frozen=True)
class Case:
    id: str
    family: str
    seed: int
    start: int
    low: int
    high: int
    axis: str
    gap: int
    k: int
    variant: int

    @property
    def prompt(self):
        axis, period = self.axis, f"service days {self.low} through {self.high} inclusive"
        window = f"eligible rides in {period}"
        money = ["net", "net minus quote", "quote", "absolute difference between net and quote"][self.variant]
        if self.family == "settlement":
            condition = ["net below quote", "net at least quote", "net strictly positive", "net unequal to quote"][self.variant]
            job = f"For each {axis} with {window}, give total number of those rides, number of them with {condition}, and sum of {money} across ALL those rides."
        elif self.family == "ranking":
            job = f"Using {window}, for each service day find the top {self.k} {axis} values by sum of {money}, largest first. Include all ties at the cutoff (competition ranking with gaps). Only groups with rides qualify. Return service day, {axis}, that sum, and competition rank."
        elif self.family == "comeback":
            rule = ["the very next eligible ride", "the very next eligible ride in the same zone",
                    "the very next eligible ride", "the very next eligible ride in the same zone"][self.variant]
            job = f"For each {axis}, order all of their eligible rides by minute then ride ID ascending. For each of their {window} (anchors), check if {rule} for that {axis} occurs within {self.gap} minutes inclusive, even outside the period. "
            if self.variant % 2:
                job += "Ignore intervening other zones, so look for the first subsequent eligible ride of that person in the anchor's zone. "
            job += f"Return each {axis} with anchors, their anchor count, matching anchor count, and sum of {money} for matching ANCHORS only (zero when no matches)."
        elif self.family == "shifts":
            job = f"Take all {window} for each {axis}, sorted by minute then ride ID ascending. The first starts a session. Start another only when the gap from the previous ride is strictly greater than {self.gap} minutes. Do not reset at midnight or service-day boundaries. Return each {axis} with rides, number of sessions, largest session size in rides, and greatest sum of {money} for any one of their sessions. The two maxima are independent."
        else:
            condition = ["net below quote", "net at least quote", "net strictly positive", "net unequal to quote"][self.variant]
            job = f"Show EVERY combination of service day in {self.low} through {self.high} inclusive and zone from zones, including empty cells. For eligible rides with {condition}, return service day, zone, number of distinct {axis} values, and sum of {money}. Empty cells have two zero measures."
        return CONTRACT.format(start=self.start) + "\n\n" + job + "\nReturn exactly the requested columns in order. Row order is irrelevant."

    @property
    def columns(self):
        return {
            "settlement": [self.axis, "rides", "matching", "total"],
            "ranking": ["day", self.axis, "total", "rank"],
            "comeback": [self.axis, "anchors", "matches", "total"],
            "shifts": [self.axis, "sessions", "longest", "maximum"],
            "coverage": ["day", "zone", "people", "total"],
        }[self.family]


def cases(teacher=False):
    for j in range(2 if teacher else 8):
        for i, family in enumerate(FAMILIES):
            idx = j * len(FAMILIES) + i + 1
            axis = ("driver", "rider")[int(j >= (1 if teacher else 4)) ^ (i % 2)]
            if family in ("settlement", "ranking") and j % 3 == 0:
                axis = "zone"
            yield Case(
                f"{'sol' if teacher else 'hold'}-{idx:02d}", family,
                (400 if teacher else 9200) + idx * 17,
                (240 if teacher else (180, 90, 300, 360)[(j + i) % 4]),
                1 + j % 2, 4 + (j + i) % 3, axis,
                (60 if teacher else (45, 80, 120, 180)[(j + i) % 4]),
                (2 if teacher else (1, 2, 3)[j % 3]), (0 if teacher else (j + 1) % 4),
            )


def fixture(case, replicate=0):
    """Keep tie breaks, corrections, empty zones and cross-boundary rides visible."""
    rng = random.Random(case.seed * 101 + replicate)
    zones = ["Ash", "Bay", "Cove", "Dock", "Elm", "Hill"]
    dispatch, ledger = [], []
    period_start = case.low * 1440 + case.start
    stop = (case.high + 1) * 1440 + case.start
    boundary = [period_start - 1, period_start, period_start, period_start + case.gap,
                period_start + 2 * case.gap + 1, stop - 1, stop, stop + 1]
    entry = 0
    for ride in range(1, 155 + replicate * 9):
        fixed = ride <= len(boundary)
        minute = boundary[ride-1] if fixed else rng.randrange(0, 1440 * 8)
        zone = "Bay" if fixed else rng.choice(zones[:-1])
        driver = "D0" if fixed else "D" + str(rng.randrange(1, 8))
        rider = "R0" if fixed else "R" + str(rng.randrange(1, 10))
        state = "done" if fixed or rng.random() > .19 else rng.choice(["cancel", "open"])
        quote = rng.choice([500, 700, 800, 900, 1100, 1250])
        if ride % 2 == 0:
            dispatch.append((ride, 2, ride*5+1, minute+44, "Cove", "D6", "R9", "done", quote*2))
        dispatch.append((ride, 3, ride*5+2, minute, zone, driver, rider, state, quote))
        if ride % 3 == 0:
            dispatch.append((ride, 3, ride*5, minute+151, "Ash", "D3", "R8", "done", quote))
        if ride % 5 == 0:
            dispatch.append((ride, 1, ride*5+4, minute+800, "Elm", "D2", "R3", "done", 90))
        if ride % 7 == 0:
            continue
        moves = [("paid", quote if ride % 4 else quote - 100)]
        if ride % 3 == 0:
            moves += [("paid", 150), ("refund", rng.choice([100, 150, 200]))]
        if ride % 4 == 0:
            moves += [("void", 720)]
        if ride % 11 == 0:
            moves += [("refund", quote + 250)]
        for kind, cents in moves:
            entry += 1
            if entry % 2 == 0:
                ledger.append((entry, 2, entry*4, ride, "paid", 1900))
            ledger.append((entry, 2, entry*4+1, ride, kind, cents))
            if entry % 3 == 0:
                ledger.append((entry, 1, entry*4+3, ride, "paid", 3000))
    rng.shuffle(ledger)
    rng.shuffle(dispatch)
    return zones, dispatch, ledger


def database(data, path=":memory:"):
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    for name, rows in zip(("zones", "dispatch", "ledger"), ([(z,) for z in data[0]], *data[1:])):
        if not rows:
            continue
        marks = ",".join("?" * len(rows[0]))
        conn.executemany(f"INSERT INTO {name} VALUES ({marks})", rows)
    conn.commit()
    return conn


def current(rows):
    by_id = {}
    for row in rows:
        prior = by_id.get(row[0])
        if prior is None or row[1:3] > prior[1:3]:
            by_id[row[0]] = row
    return by_id.values()


def expected(case, data):
    zones, dispatch, ledger = data
    balance = Counter()
    for _, _, _, ride, kind, cents in current(ledger):
        balance[ride] += {"paid": 1, "refund": -1, "void": 0}[kind] * cents
    all_rides = defaultdict(list)
    groups = defaultdict(list)
    for ride, _, _, minute, zone, driver, rider, state, quote in current(dispatch):
        if state != "done":
            continue
        day = (minute - case.start) // 1440
        axis = {"zone": zone, "driver": driver, "rider": rider}[case.axis]
        net = balance[ride]
        value = (net, net-quote, quote, abs(net-quote))[case.variant]
        match = (net < quote, net >= quote, net > 0, net != quote)[case.variant]
        inside = case.low <= day <= case.high
        key = (axis, zone) if case.family == "comeback" and case.variant % 2 else (axis,)
        all_rides[key].append((minute, ride, inside, value))
        if inside:
            groups[axis].append((minute, ride, day, value, match, zone))
    answer = []
    if case.family == "settlement":
        for key, rows in groups.items():
            answer.append([key, len(rows), sum(r[4] for r in rows), sum(r[3] for r in rows)])
    elif case.family == "ranking":
        totals = defaultdict(Counter)
        for key, rows in groups.items():
            for _, _, day, value, _, _ in rows:
                totals[day][key] += value
        for day, amounts in totals.items():
            for key, total in amounts.items():
                rank = 1 + sum(n > total for n in amounts.values())
                if rank <= case.k:
                    answer.append([day, key, total, rank])
    elif case.family == "comeback":
        matches, amounts = Counter(), Counter()
        for (person, *_), rows in all_rides.items():
            ordered = sorted(rows)
            for before, after in zip(ordered, ordered[1:]):
                if before[2] and after[0] - before[0] <= case.gap:
                    matches[person] += 1
                    amounts[person] += before[3]
        for key, rows in groups.items():
            answer.append([key, len(rows), matches[key], amounts[key]])
    elif case.family == "shifts":
        for key, rows in groups.items():
            sessions = []
            for minute, _, _, value, _, _ in sorted(rows):
                if not sessions or minute - previous > case.gap:
                    sessions.append([])
                sessions[-1].append(value)
                previous = minute
            answer.append([key, len(sessions), max(map(len, sessions)), max(map(sum, sessions))])
    elif case.family == "coverage":
        for day in range(case.low, case.high+1):
            for zone in zones:
                hits = [(key, r[3]) for key, rows in groups.items() for r in rows
                        if r[4] and r[2] == day and r[5] == zone]
                answer.append([day, zone, len({k for k, _ in hits}), sum(n for _, n in hits)])
    return sorted(answer)
