"""Use the pinned Splash build for one local model job and release it on exit."""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import time
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".local"
LOCK = json.loads((ROOT / "native/lock.json").read_text())
SPLASH = CACHE / "splash-1.8.0-arm64-macos26"
QUAIL = ROOT / "vendor/quail-mlx"
PORT = 8317


def assembly():
    path = Path((CACHE / "prepared.txt").read_text().splitlines()[-1])
    record = json.loads((path / "model.json").read_text())
    for name, pin in LOCK["files"].items():
        file = path / name
        expected = record["files"][name]
        stat = file.stat()
        if (
            stat.st_size != pin["bytes"]
            or expected["digest"] != pin["sha256"]
            or stat.st_mtime_ns != expected["mtime_ns"]
        ):
            raise RuntimeError(
                f"Different or altered weights or tokenizer at {name}. Run native/setup.sh."
            )
    return path


def check():
    path = assembly()
    protocol = (SPLASH / "server/protocol.py").read_text()
    if f"PROTOCOL_VERSION = {LOCK['wire']}\n" not in protocol:
        raise ValueError("Wrong Splash protocol")
    sha = subprocess.check_output(["git", "-C", str(QUAIL), "rev-parse", "HEAD"], text=True).strip()
    if sha != LOCK["quail"]:
        raise ValueError("Run git submodule update --init vendor/quail-mlx")
    print(
        f"Verified Splash {LOCK['version']}, native protocol {LOCK['wire']}, "
        f"{LOCK['model']}, DFlash2 and Quail {sha[:12]}.",
        flush=True,
    )
    return path


def native_engines():
    rows = subprocess.check_output(["ps", "-A", "-o", "pid=,comm="], text=True)
    return {
        int(pair[0])
        for line in rows.splitlines()
        if len(pair := line.strip().split(None, 1)) == 2 and pair[1].endswith("/engine/splash")
    }


def get(path, token):
    conn = HTTPConnection("127.0.0.1", PORT, timeout=4)
    try:
        conn.request("GET", path, headers={"Authorization": "Bearer " + token})
        res = conn.getresponse()
        if res.status != 200:
            raise OSError(f"{path} returned {res.status}")
        return json.loads(res.read())
    finally:
        conn.close()


def stop(server):
    if server.poll() is None:
        os.killpg(server.pid, signal.SIGTERM)
        try:
            server.wait(timeout=45)
        except subprocess.TimeoutExpired:
            os.killpg(server.pid, signal.SIGKILL)
            server.wait()


@contextlib.contextmanager
def serve():
    path = check()
    # Quail takes the same lock while it owns a native engine. Direct inference
    # must release the process AND the lock before Quail starts.
    guard = Path.home() / ".cache/quail/locks/splash-engine.lock"
    guard.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with guard.open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if native_engines():
            raise RuntimeError("An existing Splash engine holds memory. Unload the model first.")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", PORT))
        env = {k: v for k, v in os.environ.items() if not k.startswith("SPLASH_")}
        token = secrets.token_urlsafe(32)
        env.update(
            SPLASH_DATA_DIR=str(CACHE / "native"), SPLASH_API_KEY=token, PYTHONDONTWRITEBYTECODE="1"
        )
        target = next((path / "target").glob("*.gguf")).resolve().parent
        draft = (path / "draft/model.safetensors").resolve().parent
        cmd = [
            str(SPLASH / "python/bin/python3"),
            "-s",
            "-u",
            str(SPLASH / "install/launcher.py"),
            "serve",
            "--model",
            "local/" + LOCK["model"],
            "--model-dir",
            str(target),
            "--draft-model",
            str(draft),
            *LOCK["serving"],
        ]
        server = subprocess.Popen(cmd, env=env, start_new_session=True)
        try:
            until = time.monotonic() + 240
            while time.monotonic() < until:
                if server.poll() is not None:
                    raise RuntimeError(f"Splash stopped ({server.returncode})")
                try:
                    get("/ready", token)
                    models = get("/v1/models", token)["data"]
                    if not any(item["id"] == LOCK["model"] for item in models):
                        raise RuntimeError("Unexpected local model identity.")
                    break
                except (OSError, ValueError):
                    time.sleep(1)
            else:
                raise TimeoutError("Splash did not become ready in 240 seconds")
            yield {"TAXI_PORT": str(PORT), "TAXI_API_KEY": token, "WRAPPED_SPLASH": "1"}
        finally:
            stop(server)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=["check", "agent", "review"])
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.job == "check":
        check()
        return
    if not args.command:
        parser.error("Provide the command to run.")
    if args.job == "agent":
        with serve() as extra:
            raise SystemExit(subprocess.call(args.command, env={**os.environ, **extra}))
    check()
    if native_engines():
        raise RuntimeError("Another native model is active.")
    flags = [
        "/bin/bash",
        "-c",
        'source "$1"; shift; exec "$@"',
        "review",
        str(ROOT / "native/paths.sh"),
    ]
    raise SystemExit(subprocess.call(flags + args.command))


if __name__ == "__main__":
    main()
