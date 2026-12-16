"""Loopback-only Responses API configuration for an isolated local Codex client."""

from __future__ import annotations

import hashlib
import os
import subprocess
from pathlib import Path

MODEL = "Qwen4-35B-A3B-UD-Q6_K_XL"


def client_settings() -> list[str]:
    port = int(os.environ.get("TAXI_PORT", "8317"))
    if port != 8317:
        raise ValueError("Study expects port 8317")
    entries = [
        'model_provider="taxi_local"',
        (
            'model_providers.taxi_local={name="Splash",'
            f'base_url="http://127.0.0.1:{port}/v1",'
            'env_key="TAXI_API_KEY",wire_api="responses",'
            "request_max_retries=1,stream_max_retries=1,stream_idle_timeout_ms=180000}"
        ),
        'shell_environment_policy.exclude=["*API_KEY*", "*AUTH*", "*TOKEN*", '
        '"*SECRET*", "*PASSWORD*", "CODEX_HOME"]',
        'model_reasoning_effort="none"',
        "model_context_window=65536",
        "model_auto_compact_token_limit=56000",
        'web_search="disabled"',
        "features.multi_agent=false",
    ]
    return [flag for entry in entries for flag in ("-c", entry)]


def tools_home() -> Path:
    lock = Path(__file__).resolve().parents[2] / "uv.lock"
    key = hashlib.sha256(lock.read_bytes()).hexdigest()[:16]
    return Path.home() / ".cache" / "wrapped-student" / key


def local_environment(environment: dict[str, str], home: Path) -> dict[str, str]:
    tools = tools_home() / "bin"
    python = tools / "python"
    dbt = tools / "dbt"
    if not python.is_file() or not dbt.is_file() or (tools / "taxi-demo").exists():
        raise RuntimeError("Run native/setup.sh to provision a dependency-only environment.")
    subprocess.run(
        [
            str(python),
            "-I",
            "-c",
            "from importlib.util import find_spec; "
            "assert find_spec('codex_taxi_distillation_demo') is None",
        ],
        cwd=home,
        check=True,
    )
    token = environment.get("TAXI_API_KEY")
    if not token or environment.get("WRAPPED_SPLASH") != "1":
        raise RuntimeError("Launch via native/runtime.py agent to use the pinned local model.")
    path = environment["PATH"].split(os.pathsep)[0]
    if not path.endswith("/.tools/bin"):
        raise ValueError("Expected the staged agent toolchain.")
    return {
        "PATH": os.pathsep.join(
            (
                path,
                str(tools),
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
            )
        ),
        "LANG": "en_US.UTF-8",
        "HOME": str(home),
        "TMPDIR": str(home),
        "SHELL": "/bin/zsh",
        "TAXI_DEMO_PYTHON": str(python),
        "TAXI_DEMO_DBT": str(dbt),
        "TAXI_API_KEY": token,
        "PIP_NO_INDEX": "1",
        "UV_OFFLINE": "1",
        "CODEX_HOME": str(home),
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
    }
