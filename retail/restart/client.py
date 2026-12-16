"""Fresh Codex homes and audited Splash streams for the December comparison.

Use the frozen runtime's CLI arguments, request verification, and local engine.
Only Codex's hosted client can use the existing sign-in. No credential is copied
into a project or a run record. Never save a model request body or its headers.
"""

import contextlib
import json
import os
import re
import secrets
import signal
import subprocess
import threading
import time
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from native import runtime
from retail import experiment
from retail.plan import QWEN, SOL, sha
from retail.runtime.harness import EFFORT, check_local_request, command, inspect_request

SYSTEM_SKILLS = ("imagegen", "openai-docs", "skill-creator", "skill-installer")


def client_environment(work, client, hosted):
    # Both task homes and temp space start empty. Keep the controller's files
    # outside the working directory. Never expose CODEX_HOME to shell commands.
    home, controller = client / "home", client / "codex"
    for path in (home, controller):
        path.mkdir(mode=0o700)
    env = experiment.environment(work, home, False)
    if hosted:
        login = Path(env["CODEX_HOME"]) / "auth.json"
        if not login.is_file():
            raise FileNotFoundError("Hosted Codex sign-in required")
        (controller / "auth.json").symlink_to(login)
    env["CODEX_HOME"] = str(controller)
    expected = ["auth.json"] if hosted else []
    if [p.name for p in controller.iterdir()] != expected:
        raise ValueError("Unexpected client files")
    if any(
        (p / f).exists()
        for p in work.parents
        for f in ("AGENTS.md", "AGENTS.override.md", ".agents/skills", ".codex/skills")
    ):
        raise ValueError("Unexpected inherited project instructions")
    return env, expected


def activation(payload, root, prompt, skills):
    receipt = inspect_request(payload, root, prompt, skills)
    packet = json.loads(payload)
    sections = []
    for msg in packet["input"]:
        content = msg.get("content")
        if not isinstance(content, list):
            continue
        for part in content:
            s = part.get("text", "")
            if "<skills_instructions>" in s:
                sections.append(s)
    if len(sections) != 1:
        raise ValueError("Expected one Codex skill listing")
    actual = re.findall(
        r"^- ([^:\n]+): \(file: [^\n]+/SKILL\.md\)$", sections[0], re.MULTILINE
    )
    if sorted(actual) != sorted([*SYSTEM_SKILLS, *skills]):
        raise ValueError("Unexpected skill in discovery list")
    return {**receipt, "available": sorted(actual)}


@contextlib.contextmanager
def observe(local, root, prompt, skills, seconds):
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
                        result.update(activation(payload, root, prompt, skills))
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
                stream = {"status": None}
                result.setdefault("streams", []).append(stream)
            # The destination and authorization never come from the client.
            conn = HTTPConnection("127.0.0.1", runtime.PORT, timeout=seconds + 5)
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
                stream["status"] = answer.status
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
                stream["error"] = "disconnected"
            except (OSError, HTTPException) as exc:
                stream["error"] = type(exc).__name__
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


def invoke(folder, work, client, model, prompt, skills, seconds, local):
    if model not in (QWEN, SOL) or (model == SOL and skills):
        raise ValueError("Unrecognized model or skill condition")
    is_local = model == QWEN
    context = (
        observe(local, work, prompt, skills, seconds)
        if is_local
        else contextlib.nullcontext((None, None, None))
    )
    with context as (port, guard, observed):
        args = command(work, folder, model, port)
        # Start with the shared tool sandbox. Local request credentials only
        # authorize this one ephemeral observer, never the underlying server.
        env, files = client_environment(work, client, not is_local)
        if is_local:
            env["TAXI_API_KEY"] = guard
        request = {
            "promptSha256": sha(prompt.encode()),
            "initialFiles": files,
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
