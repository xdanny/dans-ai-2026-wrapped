"""Assemble or verify the pinned Qwen4 Q6 + BF16 GGUF pair offline."""

import argparse
import hashlib
import json
import struct
import tempfile
from pathlib import Path


FILES = json.loads((Path(__file__).resolve().parents[1] / "lock.json").read_text())["files"]
FIRST = "Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf"
SECOND = "Qwen4-35B-A3B-UD-Q6_K_XL-00002-of-00002.gguf"
ENGRAM = "engram/Qwen4-35B-A3B-engram-BF16.gguf_file"
RAW_SHA256 = "a58ad32bc6398722fb79ea3a67f3cce6ac43888cec3842aefd0e10d52016a68f"
CHUNK = 8 * 1024 * 1024


def prefix(number, count):
    """Encode the first 71 bytes of this specific GGUF v3 engram."""
    return (
        struct.pack("<4sIQQ", b"GGUF", 3, 1, 3)
        + struct.pack("<Q8sIH", 8, b"split.no", 2, number)
        + struct.pack("<Q11sIH", 11, b"split.count", 2, count)
    )


RAW = prefix(0, 1)
PACKED = prefix(1, 2)


def process(path, key, output=None):
    """Read once. For the BF16 table also hash the other header in memory."""
    pin = FILES[key]
    if path.stat().st_size != pin["bytes"]:
        raise ValueError(f"{path} must contain {pin['bytes']} bytes")
    packed = hashlib.sha256()
    raw = None
    with path.open("rb") as source:
        if key == "target/" + SECOND:
            expected = RAW if output is not None else PACKED
            if source.read(len(expected)) != expected:
                raise ValueError(f"{path} has the wrong GGUF header or split numbers")
            raw = hashlib.sha256(RAW)
            packed.update(PACKED)
            if output is not None:
                output.write(PACKED)
        for block in iter(lambda: source.read(CHUNK), b""):
            packed.update(block)
            if raw is not None:
                raw.update(block)
            if output is not None:
                output.write(block)
    if raw is not None and raw.hexdigest() != RAW_SHA256:
        raise ValueError(f"{path} does not match the upstream BF16 SHA-256")
    if packed.hexdigest() != pin["sha256"]:
        raise ValueError(f"{path} does not reproduce the SHA-256 for {key}")
    if raw is not None:
        print(f"{raw.hexdigest()}  {ENGRAM} (original header)")
    print(f"{packed.hexdigest()}  {key}", flush=True)


def assemble(source, model):
    """Stage both shards beside the destination. Publish only a complete pair."""
    if model.exists() or model.is_symlink():
        raise FileExistsError(f"Choose a new model directory. {model} already exists")
    first, second = source / "UD-Q6_K_XL" / FIRST, source / ENGRAM
    if not first.is_file() or not second.is_file():
        raise FileNotFoundError(f"Download both {first} and {second} before assembling")
    model.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=model.parent, prefix=".qwen4-") as stage:
        for path, name in ((first, FIRST), (second, SECOND)):
            with (Path(stage) / name).open("xb") as output:
                process(path, "target/" + name, output)
        Path(stage).rename(model)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    build = commands.add_parser("assemble", help="Write both shards to a new directory.")
    build.add_argument("source", type=Path, help="Local Unsloth download directory")
    check = commands.add_parser("verify", help="Read and hash an existing pair without writing.")
    for command in (build, check):
        command.add_argument("model", type=Path, help="Directory for the two GGUF shards")
        command.add_argument("--draft", type=Path, help="Also verify the DFlash2 directory")
    args = parser.parse_args(argv)
    try:
        if args.draft:
            for name in ("config.json", "model.safetensors"):
                process(args.draft / name, "draft/" + name)
        if args.action == "assemble":
            assemble(args.source, args.model)
        else:
            for name in (FIRST, SECOND):
                process(args.model / name, "target/" + name)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
