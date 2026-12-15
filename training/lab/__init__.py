"""Local data and validators shared by the replay, source audit and live runner."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def read(name):
    return json.loads((DATA / (name + ".json")).read_text(encoding="utf-8"))
