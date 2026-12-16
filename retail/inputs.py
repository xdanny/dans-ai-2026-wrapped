"""Reproduce the 24 panels from Chen's Online Retail workbook, without customer IDs."""

from __future__ import annotations

import argparse
import calendar
import csv
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import duckdb

HERE = Path(__file__).resolve().parent
SOURCE = "https://archive.ics.uci.edu/static/public/352/online+retail.zip"
ZIP_SHA = "f5385cbb54bbebf7196389109c6b0621faab0c304e3702548165e71c84aede8b"
XLSX_SHA = "43465a06f2ccf7c8b5bd2892bc7defb52f97487934fe93b16ae4c3936424676d"
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
COLUMNS = ["line_id", "invoice", "sku", "sold_on", "market", "quantity", "unit_pence"]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def panels():
    for index in range(12):
        year, month = (2010, 12) if index == 0 else (2011, index)
        for part, first, last in [
            ("a", 1, 15),
            ("b", 16, calendar.monthrange(year, month)[-1]),
        ]:
            yield (
                f"{year}-{month:02}-{part}",
                date(year, month, first),
                date(year, month, last),
            )


def clean(workbook, out):
    with (
        ZipFile(BytesIO(workbook)) as xls,
        xls.open("xl/worksheets/sheet1.xml") as sheet,
        out.open("w", encoding="utf-8", newline="") as stream,
    ):
        strings = [
            "".join(el.itertext())
            for el in ET.fromstring(xls.read("xl/sharedStrings.xml"))
        ]
        if strings[:8] != [
            "InvoiceNo",
            "StockCode",
            "Description",
            "Quantity",
            "InvoiceDate",
            "UnitPrice",
            "CustomerID",
            "Country",
        ]:
            raise ValueError("Unexpected columns")
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(COLUMNS)
        products, invoices = {}, {}
        count = rounded = 0
        for _, tag in ET.iterparse(sheet):
            if tag.tag != NS + "row":
                continue
            row = int(tag.attrib["r"])
            if row == 1:
                continue
            cells = {}
            for c in tag:
                k = c.get("r")[0]
                if k not in "ABDEFH":
                    continue
                v = c.findtext(NS + "v")
                cells[k] = strings[int(v)] if c.get("t") == "s" else v
            tag.clear()
            sold = date(1899, 12, 30) + timedelta(days=int(Decimal(cells["E"])))
            if sold > date(2011, 11, 30):
                continue
            raw = cells["A"]
            kind = raw[0].upper() if raw[0].isalpha() else "S"
            if kind not in {"S", "A", "C"}:
                raise ValueError("Unexpected invoice type")
            number = invoices.setdefault(raw, len(invoices) + 1)
            product = products.setdefault(cells["B"], len(products) + 1)
            amount = Decimal(cells["F"]) * 100
            pence = int(amount.quantize(Decimal(1), rounding=ROUND_HALF_UP))
            rounded += int(abs(amount - pence) > Decimal("0.0000001"))
            writer.writerow(
                [
                    row - 1,
                    f"{kind}{number:05}",
                    f"P{product:04}",
                    sold,
                    "UK" if cells["H"] == "United Kingdom" else "Overseas",
                    int(cells["D"]),
                    pence,
                ]
            )
            count += 1
    return {
        "rows": count,
        "invoices": len(invoices),
        "products": len(products),
        "roundedUnitPrices": rounded,
    }


def generate(archive, dst):
    if sha(archive) != ZIP_SHA:
        raise ValueError("Not the frozen UCI archive")
    with ZipFile(archive) as source:
        workbook = source.read("Online Retail.xlsx")
    if hashlib.sha256(workbook).hexdigest() != XLSX_SHA:
        raise ValueError("Wrong original workbook")
    dst.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as temp, duckdb.connect() as db:
        data = Path(temp) / "rows.csv"
        facts = clean(workbook, data)
        db.execute("SET threads=1")
        db.execute(
            """CREATE TABLE src AS SELECT line_id::BIGINT AS line_id, invoice::VARCHAR AS invoice,
                        sku::VARCHAR AS sku,sold_on::DATE AS sold_on,market::VARCHAR AS market,
                        quantity::INTEGER AS quantity,unit_pence::BIGINT AS unit_pence
                      FROM read_csv(?, header=true,all_varchar=true)""",
            [str(data)],
        )
        runs = {}
        for panel, start, end in panels():
            folder = dst / panel
            folder.mkdir()
            (folder / "period.csv").write_text(f"first_day,last_day\n{start},{end}\n")
            file = folder / "lines.parquet"
            db.execute(
                f"COPY (SELECT * FROM src WHERE sold_on BETWEEN DATE '{start}' AND DATE '{end}' ORDER BY line_id) TO ? (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)",
                [str(file)],
            )
            n, ids = db.execute(
                "select count(*), count(distinct line_id) from read_parquet(?)",
                [str(file)],
            ).fetchone()
            if n != ids or not n:
                raise ValueError(f"{panel} has duplicate or missing lines")
            runs[panel] = {
                "start": str(start),
                "end": str(end),
                "rows": n,
                "files": {p.name: sha(p) for p in sorted(folder.iterdir())},
            }
        if sum(p["rows"] for p in runs.values()) != facts["rows"]:
            raise ValueError("Input partitions lost rows")
    doc = {
        "source": "Daqing Chen, Online Retail (2015). UCI Machine Learning Repository",
        "doi": "https://doi.org/10.24432/C5BW33",
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "archiveUrl": SOURCE,
        "archiveSha256": ZIP_SHA,
        "workbookSha256": XLSX_SHA,
        "transform": "Keep first 12 complete months. Map invoices and stock codes to stable surrogates by first appearance. Retain invoice prefix type. Remove description, customer ID and clock time. Collapse countries to UK and Overseas. Round sterling unit prices to whole pence, half up. Line IDs are one-based source data row numbers.",
        "duckdb": duckdb.__version__,
        **facts,
        "panels": runs,
    }
    (dst / "manifest.json").write_text(json.dumps(doc, indent=2) + "\n")
    print(facts)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    cli.add_argument("--out", type=Path, required=True)
    arg = cli.parse_args()
    generate(arg.archive, arg.out)
