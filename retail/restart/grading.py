"""Use the original scoring code with the four fresh December samples."""

import shutil
import tempfile
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from retail import grade
from retail import probe as portability
from retail.incremental import grader
from retail.restart import inputs


def _incremental_grader():
    # The original grader captures its input provider and caches two answer keys.
    # A private instance keeps both isolated from the earlier study in this process.
    spec = spec_from_file_location("_december_grader", grader.__file__)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    module.inputs = inputs
    return module


_incremental = _incremental_grader()


def _is_incremental(panel):
    if panel in inputs.INCREMENTAL:
        return True
    if panel in inputs.SINGLE:
        return False
    raise ValueError(f"Unknown December sample {panel!r}")


def expected(panel):
    """Return the four reference states for one incremental sample."""
    if not _is_incremental(panel):
        raise ValueError("Expected an incremental sample")
    return _incremental.expected(panel)


def install_input(panel, stage, folder):
    """Stage only this delivery. Return input filenames and their digests."""
    incremental = _is_incremental(panel)
    if type(stage) is not int or stage not in range(4 if incremental else 1):
        raise ValueError("Invalid delivery for this task")
    dest = folder / "input"
    dest.mkdir(parents=True, exist_ok=False)
    if incremental:
        return _incremental.install_input(panel, stage, folder)
    receipt = {}
    for name in ("period.csv", "lines.parquet"):
        shutil.copyfile(inputs.SOURCE / panel / name, dest / name)
        receipt[name] = grade.digest(dest / name)
    return receipt


def assess(project, panel, receipt, logs, probe=None):
    """Apply the original verdict. Portability remains a separate diagnostic."""
    if _is_incremental(panel):
        return _incremental.assess(project, panel, receipt, logs)
    source = inputs.SOURCE / panel
    if probe is not None:
        return grade.grade(project, source, receipt, logs, probe)
    with tempfile.TemporaryDirectory() as tmp:
        challenge = Path(tmp) / "probe"
        portability.make(challenge)
        return grade.grade(project, source, receipt, logs, challenge)
