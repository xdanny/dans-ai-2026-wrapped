"""Check local adapter files by digest. No torch import or tensor deserialization."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from . import read

PROFILES = ("brief", "direct", "sql-base", "mlx-t4", "unified-t4")
MODULES = {"q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"}


def file_sha256(path):
    if not path.is_file():
        raise ValueError(f"Missing {path.name}.")
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def inspect_config(conf):
    if not isinstance(conf, dict) or conf.get("peft_type") != "LORA":
        raise ValueError("Expected a PEFT LoRA config.")
    base = conf.get("base_model_name_or_path")
    if not isinstance(base, str) or base.casefold() not in {
        "unsloth/qwen3.5-9b",
        "qwen/qwen3.5-9b",
    }:
        raise ValueError("Unexpected base name. Inspect the original config before serving.")
    targets = conf.get("target_modules")
    if not (
        conf.get("r") == 32
        and conf.get("lora_alpha") == 64
        and isinstance(targets, list)
        and all(isinstance(t, str) for t in targets)
        and MODULES <= set(targets)
    ):
        raise ValueError("Unexpected rank, alpha or target modules. Check the original config.")


def verify_weights(profile, folder: Path):
    if profile not in PROFILES:
        raise ValueError("Unknown checkpoint type.")
    pinned = {}
    if profile in ("direct", "brief"):
        recorded = read("sft")["weights"][profile]
        pinned["adapter_model.safetensors"] = (
            recorded["adapter_model_sha256"]
            if profile == "brief"
            else recorded["final_adapter_sha256"]
        )
        pinned["adapter_config.json"] = recorded.get("final_adapter_config_sha256")
    elif profile == "sql-base":
        pinned = {k: v["sha256"] for k, v in read("models")["sql"]["files"].items()}
    else:
        entries = read("models")["release"]["files"]
        sidecar = profile == "mlx-t4"
        for path, spec in entries.items():
            if path.startswith("mlx/") == sidecar:
                pinned[Path(path).name] = spec["sha256"]
    result = {"profile": profile, "files": {}}
    for name, digest in pinned.items():
        check = file_sha256(folder / name)
        if digest is not None and check != digest:
            raise ValueError(f"SHA-256 mismatch for {name}. Do not label it as the original.")
        result["files"][name] = {"sha256": check, "published_match": digest is not None}
    if profile in ("direct", "brief"):
        cfg = folder / "adapter_config.json"
        if cfg.stat().st_size > 1_000_000:
            raise ValueError("Unexpected adapter config size.")
        inspect_config(json.loads(cfg.read_text(encoding="utf-8")))
        if profile == "brief":
            result["note"] = (
                "The brief config has no published digest. Only its structure was checked."
            )
    return result


def verify_brief_manifests(folder: Path):
    """Check the two June input manifests without emitting their local path fields."""
    from . import ROOT

    rebuilt = json.loads((ROOT / "reproduction/inputs.json").read_text(encoding="utf-8"))
    pins = read("sft")["brief_inputs"]
    rows = {}
    for key, split in [
        ("train_manifest", "cosql_train_v1"),
        ("eval_prepared_manifest", "cosql_dev_clean_holdout_v1"),
    ]:
        name = split + ".structured_brief.manifest.json"
        path = folder / name
        if file_sha256(path) != pins[key]:
            raise ValueError(f"{name} differs from the original run card.")
        card = json.loads(path.read_text(encoding="utf-8"))
        rows[key] = {
            "original_manifest_match": True,
            "reconstructed_input_match": card.get("input_sha256") == rebuilt["fixed"][split],
            "reconstructed_output_match": card.get("output_sha256") == rebuilt["brief"][split],
            "reconstructed_preflight_match": (
                card.get("output_sha256") == rebuilt["preflight"][split]
                if split in rebuilt["preflight"]
                else None
            ),
        }
    return rows
