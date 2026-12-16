"""Record only matched skill digests on Codex's first local inference request.

The loopback relay is for a fresh local Splash process only. It never proxies
a hosted request, stores a request body or forwards a client credential.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import secrets
import signal
import subprocess
import threading
import time
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from native import runtime
from retail import experiment
from retail.plan import QWEN, SOL, sha

CONTEXT = 500_000
COMPACT = 425_000
EFFORT = "xhigh"
SOL_EFFORT = "high"


def effort_for(model):
    return {QWEN: EFFORT, SOL: SOL_EFFORT}[model]


@contextlib.contextmanager
def engine():
    # Keep the original weight, draft, memory, sandbox and single-model checks.
    old = runtime.LOCK["serving"]
    flags = old.copy()
    flags[flags.index("--max-context") + 1] = str(CONTEXT)
    flags[flags.index("--reasoning-effort") + 1] = EFFORT
    runtime.LOCK["serving"] = flags
    try:
        with runtime.serve() as local:
            yield local
    finally:
        runtime.LOCK["serving"] = old


def check_local_request(raw):
    packet = json.loads(raw)
    if not isinstance(packet, dict) or packet.get("model") != QWEN:
        raise ValueError("Unexpected local model")
    reasoning = packet.get("reasoning")
    if not isinstance(reasoning, dict) or reasoning.get("effort") != EFFORT:
        raise ValueError("Qwen4 requires xhigh reasoning on every request")
    return packet


def inspect_request(raw, root, prompt, skills):
    packet = check_local_request(raw)
    inputs = [
        part["text"]
        for item in packet["input"]
        if item.get("role") == "user"
        for part in item.get("content", [])
        if part.get("type") == "input_text"
    ]
    if not any(t.strip() == prompt.strip() for t in inputs):
        raise ValueError("Task text missing from client request")
    found = {}
    for text in inputs:
        if not text.startswith("<skill>"):
            continue
        match = re.fullmatch(
            r"<skill>\n<name>([^<]+)</name>\n<path>([^\n]+)</path>\n(.*)\n</skill>",
            text,
            re.DOTALL,
        )
        if not match:
            raise ValueError("Unrecognized runtime skill envelope")
        name, path, body = match.groups()
        if name in found or name not in skills:
            raise ValueError("Unexpected skill in request")
        expected = (root / skills[name]).resolve()
        if (
            Path(path).resolve() != expected
            or not expected.is_relative_to(root.resolve())
            or body.encode() != expected.read_bytes()
            or "$" + name not in prompt
        ):
            raise ValueError("Loaded skill differs from staged SKILL.md")
        found[name] = sha(body.encode())
    if found.keys() != skills.keys():
        raise ValueError("Runtime did not deliver the requested skills")
    return {
        "promptSha256": sha(prompt.encode()),
        "skills": found,
        "model": packet["model"],
        "reasoning": packet.get("reasoning", {}).get("effort"),
    }


@contextlib.contextmanager
def observe(local, root, prompt, skills):
    guard = secrets.token_urlsafe(32)
    result = {}
    mutex = threading.Lock()

    class Relay(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            if self.path != "/v1/responses" or not secrets.compare_digest(
                self.headers.get("Authorization", ""), "Bearer " + guard
            ):
                self.send_error(403)
                return
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 32 * 1024 * 1024 or self.headers.get("Content-Encoding"):
                self.send_error(400)
                return
            payload = self.rfile.read(size)
            with mutex:
                first = not result
                try:
                    if first:
                        result.update(inspect_request(payload, root, prompt, skills))
                    else:
                        check_local_request(payload)
                except (KeyError, TypeError, ValueError, OSError) as exc:
                    result["error"] = (
                        str(exc)
                        if isinstance(exc, ValueError)
                        else "Cannot verify request"
                    )
                if "error" in result:
                    self.send_error(400, "Could not verify local skill delivery")
                    return
            # The destination and authorization never come from the client.
            conn = HTTPConnection("127.0.0.1", runtime.PORT, timeout=180)
            try:
                conn.request(
                    "POST",
                    "/v1/responses",
                    payload,
                    {
                        "Authorization": "Bearer " + local["TAXI_API_KEY"],
                        "Content-Type": "application/json",
                        "Accept": "text/event-stream",
                    },
                )
                answer = conn.getresponse()
                if first:
                    result["httpStatus"] = answer.status
                self.send_response(answer.status)
                self.send_header(
                    "Content-Type",
                    answer.getheader("Content-Type", "text/event-stream"),
                )
                self.send_header("Connection", "close")
                self.end_headers()
                while block := answer.read1(65536):
                    self.wfile.write(block)
            except (BrokenPipeError, ConnectionResetError):
                pass  # The timed client may have closed a stream.
            finally:
                conn.close()

    with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
        worker = threading.Thread(
            target=relay.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )
        worker.start()
        try:
            yield relay.server_port, guard, result
        finally:
            relay.shutdown()
            worker.join()


def command(work, folder, model, port):
    local = model == QWEN
    cmd = experiment.cli.command_for(
        model=model,
        provider="splash" if local else "openai",
        workspace=work,
        output=folder / "last.txt",
    )
    settings = {
        "model_context_window": str(CONTEXT),
        "model_auto_compact_token_limit": str(COMPACT),
        "model_reasoning_effort": json.dumps(effort_for(model)),
        "web_search": '"disabled"',
        "features.multi_agent": "false",
        "shell_environment_policy.exclude": '["*API_KEY*", "*AUTH*", "*TOKEN*", "*SECRET*", "*PASSWORD*", "CODEX_HOME"]',
    }
    prefix = cmd[:-1]
    for key, value in settings.items():
        matches = [i for i, arg in enumerate(prefix) if arg.startswith(key + "=")]
        if matches:
            if len(matches) != 1:
                raise ValueError("Duplicate client option")
            prefix[matches[0]] = f"{key}={value}"
        else:
            prefix.extend(["-c", f"{key}={value}"])
    if local:
        prefix = [
            part.replace("127.0.0.1:8317/", f"127.0.0.1:{port}/") for part in prefix
        ]
        if not any(f"127.0.0.1:{port}/" in item for item in prefix):
            raise ValueError("Expected the local skill observer")
    return [*prefix, "-"]


def invoke(folder, work, client, model, prompt, skills, seconds, local, env_add=None):
    if model not in (QWEN, SOL) or (model == SOL and skills):
        raise ValueError("Unrecognized model or skill condition")
    is_local = model == QWEN
    context = (
        observe(local, work, prompt, skills)
        if is_local
        else contextlib.nullcontext((None, None, None))
    )
    with context as (port, guard, observed):
        args = command(work, folder, model, port)
        # Start with the shared tool sandbox. Local request credentials only
        # authorize this one ephemeral observer, never the underlying server.
        env = experiment.environment(work, client, False)
        if is_local:
            env["CODEX_HOME"] = str(client)
            env["TAXI_API_KEY"] = guard
        if env_add:
            env.update(env_add)
        request = {
            "promptSha256": sha(prompt.encode()),
            "command": args,
            "client": str(client),
            "directory": str(work),
            "start": experiment.timestamp(),
        }
        experiment.write(folder / "request.json", request)
        with (
            (folder / "events.jsonl").open("wb") as stream,
            (folder / "stderr.log").open("wb") as err,
        ):
            start = time.monotonic()
            process = subprocess.Popen(
                args,
                env=env,
                cwd=work,
                stdin=subprocess.PIPE,
                stdout=stream,
                stderr=err,
                start_new_session=True,
            )
            try:
                process.communicate(prompt.encode(), timeout=seconds)
                code = process.returncode
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                code = 124
            except BaseException:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                raise
            elapsed = time.monotonic() - start
        finish = experiment.timestamp()
    experiment.write(folder / "activation.json", observed)
    if is_local and (
        "error" in observed
        or observed.get("httpStatus") != 200
        or observed.get("reasoning") != EFFORT
    ):
        raise RuntimeError("Inspect local activation receipt. No automatic retry.")
    events = (folder / "events.jsonl").read_bytes()
    commands, tokens, outputs = 0, [], 0
    for line in events.split(b"\n"):
        if not line:
            continue
        try:
            event = json.loads(line)
        except ValueError:
            if code == 124:
                continue
            raise
        if event.get("type") == "turn.completed" and event.get("usage"):
            tokens.append(event["usage"])
        if event.get("type") == "item.completed":
            item = event.get("item", {}).get("type")
            commands += item == "command_execution"
            outputs += item in (
                "command_execution",
                "agent_message",
                "file_change",
                "todo_list",
            )
    if not outputs and not tokens and code != 124:
        raise RuntimeError("No model output or usage. Preserve the interrupted launch.")
    return {
        "start": request["start"],
        "finish": finish,
        "elapsed": round(elapsed, 4),
        "exit": code,
        "promptSha256": request["promptSha256"],
        "eventsSha256": sha(events),
        "commands": commands,
        "activationSha256": sha((folder / "activation.json").read_bytes()),
        "inputTokens": sum(x.get("input_tokens", 0) for x in tokens)
        if tokens
        else None,
        "outputTokens": sum(x.get("output_tokens", 0) for x in tokens)
        if tokens
        else None,
    }
