"""Use tiny synthetic files only. No model, network or native runtime required."""

import contextlib
import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

if __package__:
    from . import prepare
else:
    import prepare


def pin(data):
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


class PrepareTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.source, self.model, self.draft = root / "source", root / "model", root / "draft"
        self.first = self.source / "UD-Q6_K_XL" / prepare.FIRST
        self.second = self.source / prepare.ENGRAM
        self.first.parent.mkdir(parents=True)
        self.second.parent.mkdir()
        self.draft.mkdir()
        self.first.write_bytes(b"synthetic body")
        self.original = prepare.RAW + bytes(range(128))
        self.second.write_bytes(self.original)
        # Independent reconstruction of the two little-endian uint16 edits.
        self.expected = bytearray(self.original)
        self.expected[44:46] = b"\x01\x00"
        self.expected[69:71] = b"\x02\x00"
        self.pins = {
            "target/" + prepare.FIRST: pin(self.first.read_bytes()),
            "target/" + prepare.SECOND: pin(self.expected),
        }
        for name in ("config.json", "model.safetensors"):
            (self.draft / name).write_bytes(name.encode())
            self.pins["draft/" + name] = pin(name.encode())
        mocked = patch.multiple(
            prepare, FILES=self.pins, RAW_SHA256=pin(self.original)["sha256"], CHUNK=7
        )
        mocked.start()
        self.addCleanup(mocked.stop)

    def cli(self, action):
        args = [action]
        if action == "assemble":
            args.append(str(self.source))
        args.extend([str(self.model), "--draft", str(self.draft)])
        self.errors = io.StringIO()
        with contextlib.redirect_stderr(self.errors), contextlib.redirect_stdout(io.StringIO()):
            prepare.main(args)

    def reject(self, action, reason):
        with self.assertRaises(SystemExit) as result:
            self.cli(action)
        self.assertEqual(result.exception.code, 1)
        self.assertIn(reason, self.errors.getvalue())

    def test_round_trip_changes_only_two_bytes(self):
        self.cli("assemble")
        self.assertEqual((self.model / prepare.FIRST).read_bytes(), self.first.read_bytes())
        self.assertEqual((self.model / prepare.SECOND).read_bytes(), self.expected)
        self.assertEqual(self.second.read_bytes(), self.original)
        self.assertEqual(len(prepare.RAW), 71)
        changed = [i for i, pair in enumerate(zip(self.original, self.expected)) if pair[0] != pair[1]]
        self.assertEqual(changed, [44, 69])
        self.cli("verify")
        self.reject("assemble", "already exists")
        self.assertEqual((self.model / prepare.SECOND).read_bytes(), self.expected)

    def test_rejects_bad_source_without_publishing(self):
        for data, reason in [
            (self.original[:-1], "bytes"),
            (self.expected, "GGUF header"),
            (b"BAD!" + self.original[4:], "GGUF header"),
            (self.original[:-1] + b"\x00", "upstream BF16 SHA-256"),
        ]:
            with self.subTest(reason=reason):
                self.second.write_bytes(data)
                self.reject("assemble", reason)
                self.assertFalse(self.model.exists())
                self.assertFalse(list(self.model.parent.glob(".qwen4-*")))

    def test_checks_destination_hash_and_draft(self):
        self.pins["target/" + prepare.SECOND]["sha256"] = "0" * 64
        self.reject("assemble", "does not reproduce")
        self.assertFalse(self.model.exists())
        (self.draft / "config.json").write_bytes(b"Xonfig.json")
        self.reject("assemble", "draft/config.json")

    def test_verify_rejects_replaced_shards(self):
        self.cli("assemble")
        (self.model / prepare.SECOND).write_bytes(self.original)
        self.reject("verify", "GGUF header")
        (self.model / prepare.FIRST).write_bytes(b"Synthetic body")
        self.reject("verify", "does not reproduce")


if __name__ == "__main__":
    unittest.main()
