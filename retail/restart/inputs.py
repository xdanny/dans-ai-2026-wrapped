"""Reproduce the previously unused 1–9 December 2011 invoice samples offline."""

import argparse
import csv
import hashlib
import importlib.util
import json
import tempfile
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import duckdb

from retail import inputs as original
from retail import oracle
from retail.incremental import inputs as simulation

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "data"
DATA = HERE / "updates"
SINGLE = ("2011-12-a", "2011-12-b")
INCREMENTAL = ("2011-12-c", "2011-12-d")
PANELS = SINGLE + INCREMENTAL
FILES = simulation.FILES
STEPS = simulation.STEPS
FIRST, LAST = date(2011, 12, 1), date(2011, 12, 9)
SALT = "taxi-transfer-v2/"
PERIOD = f"first_day,last_day\n{FIRST},{LAST}\n"


def _simulator(root):
    """Reuse the pinned delivery generator and attestation in their own namespace.

    Only the data roots differ. No assignment changes a live module's globals.
    """
    spec = importlib.util.spec_from_file_location("_deliveries", simulation.__file__)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.plan = SimpleNamespace(HERE=root)
    module.DATA = root / "updates"
    module.PANELS = INCREMENTAL
    return module


_engine = _simulator(HERE)
read = _engine.read
attest = _engine.attest
deliveries = _engine.deliveries


def sample(invoice):
    """Hash the original invoice string intact before replacing it with its alias."""
    digest = hashlib.sha256((SALT + invoice).encode("utf-8")).digest()
    return PANELS[int.from_bytes(digest, "big") % len(PANELS)]


def _rows(archive, output):
    if original.sha(archive) != original.ZIP_SHA:
        raise ValueError("Unexpected UCI archive digest")
    with ZipFile(archive) as source:
        workbook = source.read("Online Retail.xlsx")
    if hashlib.sha256(workbook).hexdigest() != original.XLSX_SHA:
        raise ValueError("Unexpected UCI workbook digest")

    invoices, products = {}, {}
    previous, assigned = set(), {}
    ns = original.NS
    with (
        ZipFile(BytesIO(workbook)) as xls,
        xls.open("xl/worksheets/sheet1.xml") as sheet,
        output.open("w", encoding="utf-8", newline="") as stream,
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
            raise ValueError("Unexpected column order")
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(["panel", *original.COLUMNS])
        for _, tag in ET.iterparse(sheet):
            if tag.tag != ns + "row":
                continue
            row = int(tag.attrib["r"])
            if row == 1:
                continue
            cells = {}
            for cell in tag:
                key = cell.get("r")[0]
                if key not in "ABDEFH":
                    continue
                value = cell.findtext(ns + "v")
                cells[key] = strings[int(value)] if cell.get("t") == "s" else value
            tag.clear()
            sold = date(1899, 12, 30) + timedelta(days=int(Decimal(cells["E"])))
            raw = cells["A"]
            # Keep the original first-appearance numbering across the date boundary.
            number = invoices.setdefault(raw, len(invoices) + 1)
            product = products.setdefault(cells["B"], len(products) + 1)
            if sold < FIRST:
                previous.add(raw)
                continue
            if sold > LAST:
                raise ValueError("Unexpected sale after the workbook cutoff")
            kind = raw[0].upper() if raw[0].isalpha() else "S"
            if kind not in {"S", "A", "C"}:
                raise ValueError("Unexpected invoice type")
            panel = assigned.setdefault(raw, sample(raw))
            amount = Decimal(cells["F"]) * 100
            price = int(amount.quantize(Decimal(1), rounding=ROUND_HALF_UP))
            writer.writerow(
                [
                    panel,
                    row - 1,
                    f"{kind}{number:05}",
                    f"P{product:04}",
                    sold,
                    "UK" if cells["H"] == "United Kingdom" else "Overseas",
                    int(cells["D"]),
                    price,
                ]
            )
    if previous.intersection(assigned):
        raise ValueError("An invoice crosses the December cutoff")


def _generate(archive, root):
    with (
        tempfile.TemporaryDirectory() as tmp,
        duckdb.connect(config={"threads": 1}) as db,
    ):
        source = Path(tmp) / "rows.csv"
        _rows(archive, source)
        db.execute(
            """CREATE TABLE rows AS
                SELECT panel, line_id::BIGINT AS line_id, invoice, sku, sold_on::DATE AS sold_on,
                       market, quantity::INTEGER AS quantity, unit_pence::BIGINT AS unit_pence
                FROM read_csv(?, header=true, all_varchar=true)""",
            [str(source)],
        )
        for panel in PANELS:
            folder = root / "data" / panel
            folder.mkdir(parents=True)
            (folder / "period.csv").write_text(PERIOD)
            db.execute(
                f"""COPY (SELECT * EXCLUDE (panel) FROM rows WHERE panel='{panel}' ORDER BY line_id)
                TO ? (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)""",
                [str(folder / "lines.parquet")],
            )

    generator = _simulator(root)
    for panel in INCREMENTAL:
        folder = root / "updates" / panel
        folder.mkdir(parents=True)
        (folder / "period.csv").write_text(PERIOD)
        groups, _, _, _ = generator.deliveries(panel)
        for file, group in zip(dict.fromkeys(FILES), groups, strict=True):
            generator.write_parquet(group, folder / file)


def _check_separation(root):
    """Prove disjoint samples, and check the cutoff against all 24 earlier partitions."""
    old = original.HERE / "data"
    earlier = [old / panel / "lines.parquet" for panel, _, _ in original.panels()]
    fresh = [root / "data" / panel / "lines.parquet" for panel in PANELS]
    with duckdb.connect(config={"threads": 1}) as db:
        for name, files in [("prior", earlier), ("fresh", fresh)]:
            db.execute(
                f"CREATE TABLE {name} AS SELECT * FROM read_parquet(?, filename=true)",
                [[str(p) for p in files]],
            )
        old_stats = db.execute(
            """SELECT count(*), count(DISTINCT line_id), max(line_id), max(sold_on),
                      count(DISTINCT filename) FROM prior"""
        ).fetchone()
        if old_stats != (516384, 516384, 516384, date(2011, 11, 30), 24):
            raise ValueError("Earlier source data has changed")
        stats = db.execute(
            """SELECT count(*), count(DISTINCT line_id), min(line_id), max(line_id),
                      min(sold_on), max(sold_on), count(DISTINCT filename) FROM fresh"""
        ).fetchone()
        if stats != (25525, 25525, 516385, 541909, FIRST, LAST, 4):
            raise ValueError("Expected the complete, disjoint December source range")
        checks = {
            "priorLineOverlap": "SELECT count(*) FROM fresh SEMI JOIN prior USING(line_id)",
            "priorInvoiceOverlap": "SELECT count(*) FROM fresh SEMI JOIN prior USING(invoice)",
            "splitInvoices": """SELECT count(*) FROM (
                SELECT invoice FROM fresh GROUP BY invoice HAVING count(DISTINCT filename) > 1
            )""",
        }
        overlap = {name: db.execute(sql).fetchone()[0] for name, sql in checks.items()}
        if any(overlap.values()):
            raise ValueError("Input partitions overlap")
    return {"priorPanels": len(earlier), "priorLines": old_stats[0], **overlap}


def manifest(root=HERE):
    if not __debug__:
        raise RuntimeError("Run without -O so the delivery checks execute")
    checks = _check_separation(root)
    summary = {}
    engine = _simulator(root)
    for panel in PANELS:
        src = root / "data" / panel
        updates = root / "updates" / panel
        files = [src / "period.csv", src / "lines.parquet"]
        if panel in INCREMENTAL:
            files.extend(updates / f for f in ["period.csv", *dict.fromkeys(FILES)])
        if any(f.is_symlink() or not f.is_file() for f in files):
            raise ValueError(f"{panel} has a missing or linked file")
        if any(f.read_text() != PERIOD for f in files if f.name == "period.csv"):
            raise ValueError(f"{panel} period changed")
        rows, _, _ = oracle.load(src)
        tables = oracle.expected(rows, FIRST, LAST)
        summary[panel] = {
            "project": "incremental" if panel in INCREMENTAL else "single",
            "rows": len(rows),
            "invoices": len({r[1] for r in rows}),
            "products": len({r[2] for r in rows}),
            "files": {p.relative_to(root).as_posix(): original.sha(p) for p in files},
        }
        if panel in INCREMENTAL:
            stats = engine.attest(panel)
            summary[panel]["sourceSales"] = stats["sourceSales"]
            summary[panel]["deliveryRows"] = {
                k: stats["steps"][k]["delivered"] for k in STEPS
            }
        else:
            summary[panel]["tables"] = {k: len(v) for k, v in tables.items()}
            summary[panel]["queries"] = [len(q) for q in oracle.answers(tables)]
    return {
        "source": "Daqing Chen, Online Retail (2015). UCI Machine Learning Repository",
        "doi": "https://doi.org/10.24432/C5BW33",
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "archiveUrl": original.SOURCE,
        "archiveSha256": original.ZIP_SHA,
        "workbookSha256": original.XLSX_SHA,
        "first": str(FIRST),
        "last": str(LAST),
        "transform": (
            "Keep every line from the final nine days in the workbook. Use the same "
            "first-appearance invoice and stock aliases as the preceding year. Keep "
            "invoice type and source line number. Omit customer, description and time. "
            "Group countries into UK and Overseas. Round sterling unit prices to whole "
            "pence, half up. For C and D, start from positive-quantity, positive-price "
            "sales. Simulate refund events, versions, voids, duplicates and delivery order."
        ),
        "split": (
            "Assign each whole invoice by SHA-256 of UTF-8 'taxi-transfer-v2/' followed "
            "by the original invoice string. Read the digest as a big-endian integer. "
            "Remainders 0 to 3 modulo four select samples A to D respectively."
        ),
        "duckdb": duckdb.__version__,
        "rows": sum(item["rows"] for item in summary.values()),
        "invoices": sum(item["invoices"] for item in summary.values()),
        "separation": checks,
        "panels": summary,
    }


def generate(archive, root=HERE):
    """Rebuild in isolation. Never replace a file in a registered dataset."""
    with tempfile.TemporaryDirectory() as tmp:
        staged = Path(tmp)
        _generate(archive, staged)
        doc = manifest(staged)
        (staged / "inputs.json").write_text(json.dumps(doc, indent=2) + "\n")
        copies = [
            (f, root / f.relative_to(staged)) for f in staged.rglob("*") if f.is_file()
        ]
        for source, target in copies:
            if target.is_symlink() or (
                target.exists() and original.sha(source) != original.sha(target)
            ):
                raise ValueError(f"Existing {target.name} differs from the rebuild")
        for source, target in copies:
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as out:
                    out.write(source.read_bytes())


def check(root=HERE):
    current = manifest(root)
    if current != json.loads((root / "inputs.json").read_bytes()):
        raise ValueError("Input manifest mismatch")
    return current


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--generate", type=Path, metavar="UCI_ARCHIVE")
    cli.add_argument("--out", type=Path, default=HERE)
    args = cli.parse_args()
    if args.generate:
        generate(args.generate, args.out)
    print(json.dumps(check(args.out), indent=2))
