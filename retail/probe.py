"""A small, fixed second period for a separate portability check."""

from datetime import date
from pathlib import Path
import duckdb

CASES = [
    ("S001", "P01", 2, "UK", 3, 350),
    ("C002", "P01", 3, "UK", -1, 350),
    ("C003", "P02", 2, "Overseas", -3, 200),
    ("S004", "P03", 6, "UK", 2, 350),
    ("S005", "P04", 3, "UK", 1, 150),
    ("S006", "P05", 3, "UK", 1, 149),
    ("C007", "P06", 2, "UK", -1, 150),
    ("C008", "P06", 2, "UK", 1, 150),
    ("S009", "P06", 2, "UK", -1, 150),
    ("A010", "P06", 2, "UK", 1, 0),
    ("A011", "P06", 2, "UK", 4, 600),
    ("S012", "P06", 2, "UK", -1, 0),
    ("S013", "P06", 2, "UK", 0, 200),
    ("C014", "P06", 2, "UK", 0, 0),
    ("S015", "P08", 6, "Overseas", 1, 2_000_000_000),
    ("S015", "P08", 6, "Overseas", 2, 2_000_000_000),
    ("S016", "P07", 2, "UK", 1, 480),
    ("C017", "P07", 6, "UK", -1, 480),
]


def make(dst: Path):
    dst.mkdir(parents=True, exist_ok=False)
    (dst / "period.csv").write_text("first_day,last_day\n2012-01-01,2012-01-08\n")
    with duckdb.connect() as con:
        con.execute("""CREATE TABLE sample(line_id BIGINT, invoice VARCHAR, sku VARCHAR, sold_on DATE,
                        market VARCHAR, quantity INTEGER, unit_pence BIGINT)""")
        con.executemany(
            "INSERT INTO sample VALUES (?,?,?,?,?,?,?)",
            [
                (n, i, p, date(2012, 1, d), m, q, c)
                for n, (i, p, d, m, q, c) in enumerate(CASES, 1)
            ],
        )
        con.execute(
            "COPY sample TO ? (FORMAT PARQUET, COMPRESSION ZSTD)",
            [str(dst / "lines.parquet")],
        )
