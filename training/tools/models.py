"""Audit pinned public model metadata and small profiles. No weight downloads."""

from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lab import read  # noqa: E402


def get(path, digest=None):
    with urllib.request.urlopen("https://huggingface.co/" + path, timeout=45) as response:
        raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError("Unexpected metadata size.")
    if digest and digest != hashlib.sha256(raw).hexdigest():
        raise ValueError("Public profile digest mismatch.")
    return json.loads(raw)


def main():
    models = read("models")
    for key in ("sql", "proxy", "q4", "fp8", "mlx", "release"):
        ref = models[key]
        body = get("api/models/" + ref["repo"] + "/revision/" + ref["revision"] + "?blobs=true")
        if body["sha"] != ref["revision"]:
            raise ValueError("Model revision mismatch for " + key)
        if key in ("sql", "proxy", "release"):
            entries = {item["rfilename"]: item for item in body["siblings"]}
            files = models["sql" if key == "proxy" else key]["files"]
            for name, spec in files.items():
                entry = entries[name]
                if name.endswith(".safetensors"):
                    if spec["sha256"] != entry["lfs"]["sha256"] or spec["bytes"] != entry["size"]:
                        raise ValueError("Recorded LFS metadata changed for " + name)
        print(ref["repo"], "revision verified")
    release = models["release"]
    url = release["repo"] + "/resolve/" + release["revision"] + "/"
    manifest = get(url + "manifest.json", release["manifest_sha256"])
    if manifest["parameters"] != release["parameters"]:
        raise ValueError("Joint parameter counts differ.")
    profiles = {}
    for name, spec in release["files"].items():
        if manifest["files"][name] != spec:
            raise ValueError("Release manifest differs for " + name)
        if name.endswith(".json"):
            profiles[name] = get(url + name, spec["sha256"])
    profile = profiles["profile_t4.json"]
    mlx = profiles["mlx/default_t4/loop_adapter_mlx.json"]
    if (
        profile["base_revision"] != models["q4"]["revision"]
        or profile["quantized_checkpoint_revision"] != models["fp8"]["revision"]
        or profile["adapter_sha256"] != release["files"]["adapter.safetensors"]["sha256"]
        or any(mlx[k] != v for k, v in models["mlx_settings"].items())
    ):
        raise ValueError("Adapter profile mismatch.")
    print("Both SQL pins share all four weight-shard hashes. Configs can differ.")
    print("T4 profile and MLX config digests verified. No weights downloaded.")


if __name__ == "__main__":
    main()
