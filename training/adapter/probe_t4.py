"""Probe the released Qwen4 T=4 adapter on CPU, without a model or network."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path

import numpy as np


REVISION = "ee59ca2638fe87bc66453389f6cec050f54ccdbc"
TENSOR_SHA = "4c5461fefa801e26668e6ebd0f1542f5014ed3c765637e1543b4e471551805be"
MANIFEST_SHA = "0b85b7d8e89d335f8e48fd38d8a99bca5ca6be254b70b30513c8fb2423c393de"


def open_release(root: Path):
    """Decode only this pinned pair. No pickle, remote code or model import."""
    manifest = (root / "loop_adapter_mlx.json").read_bytes()
    if hashlib.sha256(manifest).hexdigest() != MANIFEST_SHA:
        raise ValueError("Expected the released mlx/default_t4 JSON manifest")
    meta = json.loads(manifest)
    path = root / "loop_adapter_mlx.safetensors"
    if path.stat().st_size != 31_140_344:
        raise ValueError("Unexpected tensor file size")
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != TENSOR_SHA or meta["sha256"] != TENSOR_SHA:
        raise ValueError("Released sidecar SHA-256 mismatch")
    size, = struct.unpack_from("<Q", raw)
    index = json.loads(raw[8:8 + size])
    header = index.pop("__metadata__")
    if any(meta[key] != value for key, value in json.loads(header["policy"]).items()):
        raise ValueError("Sidecar policy disagrees with JSON")
    data = memoryview(raw)[8 + size:]
    tensors = {}
    for key, item in index.items():
        start, end = item["data_offsets"]
        values = data[start:end]
        if item["dtype"] == "BF16":
            x = np.frombuffer(values, "<u2").astype(np.uint32)
            x = (x << 16).view(np.float32)
        elif item["dtype"] == "F32":
            x = np.frombuffer(values, "<f4")
        else:
            raise ValueError("Unexpected tensor dtype")
        if not np.isfinite(x).all():
            raise ValueError(f"Nonfinite coefficients in {key}")
        tensors[key] = x.reshape(item["shape"])
    if len(tensors) != meta["tensor_count"]:
        raise ValueError("Wrong number of exported tensors")
    return meta, tensors


def pattern(length, seed):
    """Reproducible, bounded synthetic activations with no dependence on user data."""
    x = (np.arange(length, dtype=np.int64) + seed) * 2654435761
    return (((x ^ (x >> 13)) % 65521) - 32760) / 32760.0


def rms(x):
    return float(np.sqrt(np.mean(np.square(x.astype(np.float64)))))


def normalize(x):
    return x / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + 1e-6)


def match(x, ref):
    return normalize(x) * np.sqrt(np.mean(ref * ref, axis=-1, keepdims=True) + 1e-6)


def projection(weights, prefix, vector):
    return weights[prefix + ".B"] @ (weights[prefix + ".A"] @ vector.reshape(-1))


def bridge(weights, name, depth, current, previous):
    """The exported Titus entry and mixer equations for one synthetic token."""
    gates = f"pass.{depth}.{name}."
    if name == "entry":
        anchor = normalize(current) * (1 + weights["entry.norm_a"])
        state = normalize(previous) * (1 + weights["entry.norm_s"])
        combined = np.concatenate((state, anchor), axis=0)
        delta = projection(weights, name, combined).reshape(current.shape)
        carry = weights[gates + "g_state"] * (match(state, current) - current)
        return current + carry + weights[gates + "g_mix"] * match(delta, current)
    state = normalize(previous) * (1 + weights[name + ".norm"])
    delta = projection(weights, name, state).reshape(current.shape)
    return current + weights[gates + "delta_kappa"] * current + weights[gates + "gamma"] * match(delta, current)


def calculate(meta, weights, dtype):
    w = {name: x.astype(dtype, copy=False) for name, x in weights.items()}
    shape = meta["hc_count"], meta["hidden_size"]
    current = pattern(math.prod(shape), 11).astype(dtype).reshape(shape)
    prior = pattern(math.prod(shape), 97).astype(dtype).reshape(shape)
    output = {}
    for depth in range(2, meta["T"] + 1):
        for name in ["entry", *(f"mixers.{n}" for n in meta["mixer_layers"])]:
            for sign in (+1, -1):
                output[(depth, name, sign)] = bridge(w, name, depth, current, sign * prior)
    for site in meta["present_sites"]:
        prefix = f"visits.{site['visit']}.{site['site']}"
        vector = pattern(w[prefix + ".A"].shape[1], 29).astype(dtype)
        output[prefix] = projection(w, prefix, vector)
    return current, output


def probe(root):
    meta, weights = open_release(root)
    current, outputs = calculate(meta, weights, np.float64)
    _, single = calculate(meta, weights, np.float32)
    for key, values in outputs.items():
        if not np.allclose(single[key], values, rtol=2e-4, atol=1e-5):
            raise ValueError(f"FP32 and FP64 disagree at {key}")
    pairs = []
    for site in meta["present_sites"]:
        visit = site["visit"]
        prefix = f"visits.{visit}.{site['site']}"
        delta = outputs[prefix]
        if not rms(delta) > 0:
            raise ValueError(f"Inactive low-rank projection at {prefix}")
        pairs.append({"visit": visit, "site": site["site"], "update_rms": round(rms(delta), 10)})
    blocks = []
    for key, value in outputs.items():
        if isinstance(key, str) or key[2] == -1:
            continue
        depth, name, _ = key
        flipped = outputs[(depth, name, -1)]
        response = rms(value - flipped) / rms(current)
        if not response > 0:
            raise ValueError(f"Previous state had no effect at {key}")
        blocks.append({
            "pass": depth, "site": name,
            "update_over_input_rms": round(rms(value - current) / rms(current), 8),
            "flip_over_input_rms": round(response, 8),
        })
    return {
        "scope": "Offline CPU probe of real adapter tensors with synthetic inputs. No base model or task scoring.",
        "repository": "xdannys9/Qwen4-35B-A3B-looped-pi-adapted",
        "revision": REVISION, "folder": "mlx/default_t4", "sha256": TENSOR_SHA,
        "max_trained_passes": meta["max_trained_passes"], "serving_passes": meta["T"],
        "tensor_count": len(weights), "logical_visits": 12 + 16 * meta["T"] + 12,
        "projection_rank": meta["pi_lora_rank"], "pi_pass_mode": meta["pi_pass_mode"],
        "fp32_within_tolerance": True, "rtol": 2e-4, "atol": 1e-5,
        "distinct_bridge_tests": len(blocks), "distinct_projection_tests": len(pairs),
        "bridge": blocks, "pi": pairs,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="directory with the two released mlx/default_t4 files")
    args = parser.parse_args()
    try:
        result = probe(args.folder)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
