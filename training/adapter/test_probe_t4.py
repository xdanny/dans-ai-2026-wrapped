"""Run without a model. Set T4_DIR to check the release as well."""

from __future__ import annotations

import json
import math
import os
import re
import tempfile
import unittest
from pathlib import Path

import numpy as np

from probe_t4 import TENSOR_SHA, bridge, open_release, pattern, probe, projection

HERE = Path(__file__).parent


class ProbeChecks(unittest.TestCase):
    def test_recorded_page_matches_the_receipt(self):
        html = (HERE / "index.html").read_text()
        match = re.search(r'<script type="application/json" id="record">(.+?)</script>', html)
        self.assertIsNotNone(match)
        receipt = json.loads((HERE / "probe.json").read_text())
        self.assertEqual(receipt["sha256"], TENSOR_SHA)
        self.assertEqual(json.loads(match.group(1)), {k: receipt[k] for k in ("bridge", "pi")})
        self.assertEqual(len(receipt["pi"]), 20)
        self.assertEqual({s["visit"] for s in receipt["pi"]}, {63, 67, 71, 75, 79})
        self.assertEqual({s["pass"] for s in receipt["bridge"]}, {2, 3, 4})
        self.assertEqual(len(receipt["bridge"]), 15)

    def test_zero_gates_preserve_the_anchor(self):
        x = np.arange(1, 9).reshape(2, 4).astype(float)
        weights = {"entry.norm_a": 0, "entry.norm_s": 0,
                   "entry.A": np.ones((3, 16)), "entry.B": np.ones((8, 3)),
                   "pass.2.entry.g_mix": 0, "pass.2.entry.g_state": 0}
        np.testing.assert_array_equal(bridge(weights, "entry", 2, x, -x), x)
        weights["pass.2.entry.g_state"] = 1
        np.testing.assert_allclose(bridge(weights, "entry", 2, x, -x), -x, rtol=2e-6)

    def test_exported_factors_use_no_second_alpha_scale(self):
        w = {"key.A": np.array([[2, 0, 3], [0, -1, 2]]),
             "key.B": np.array([[-1, 3], [1, 1]])}
        np.testing.assert_array_equal(projection(w, "key", np.array([4, 2, 1])), [-11, 11])

    def test_wrong_manifest_rejected_before_weights(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / "loop_adapter_mlx.json").write_text('{"T":3}')
            with self.assertRaisesRegex(ValueError, "default_t4"):
                open_release(path)

    @unittest.skipUnless(os.getenv("T4_DIR"), "set T4_DIR for the released tensor check")
    def test_released_adapter_against_independent_scalar_calculation(self):
        root = Path(os.environ["T4_DIR"])
        data = probe(root)
        stored = json.loads((HERE / "probe.json").read_text())
        self.assertEqual(data, stored)
        _, weights = open_release(root)
        prefix = "visits.63.self_attn.k_proj"
        a, b = weights[prefix + ".A"], weights[prefix + ".B"]
        x = pattern(a.shape[1], 29)
        low = [math.fsum(float(v) * float(t) for v, t in zip(row, x)) for row in a]
        y = [math.fsum(float(v) * t for v, t in zip(row, low)) for row in b]
        np.testing.assert_allclose(y, projection(weights, prefix, x), rtol=1e-8, atol=1e-12)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            source = root / "loop_adapter_mlx.json"
            (path / source.name).write_bytes(source.read_bytes())
            source = root / "loop_adapter_mlx.safetensors"
            (path / source.name).touch()
            with (path / source.name).open("wb") as file:
                file.truncate(source.stat().st_size)
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                open_release(path)


if __name__ == "__main__":
    unittest.main()
