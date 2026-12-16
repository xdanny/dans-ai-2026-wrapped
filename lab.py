#!/usr/bin/env python3
"""Run the team's offline lab on loopback. Live model calls require --qwen."""

import argparse
import json
import mimetypes
import re
import sys
import threading
import webbrowser
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from pages.inventory import check_name, files, regular

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "distill"))
from taxilab.cases import cases
from taxilab.evaluate import CONDITIONS, STUDY, material, request
from taxilab.grader import grade
from taxilab.local import MODEL, load
from taxilab.report import answer

CASE_MAP = {c.id: c for c in cases()}
MIME = {
    ".mjs": "text/javascript",
    ".js": "text/javascript",
    ".wasm": "application/wasm",
    ".vtt": "text/vtt",
    ".md": "text/plain",
    ".jsonl": "text/plain",
    ".sql": "text/plain",
    ".yml": "text/plain",
    ".yaml": "text/plain",
}
MIME[".py"] = "text/plain"


@lru_cache(maxsize=1)
def routes():
    return frozenset(files())


def web_path(target):
    url = urlsplit(target)
    if url.scheme or url.netloc:
        return None
    route = unquote(url.path).removeprefix("/")
    if not route or route.endswith("/"):
        route += "index.html"
    try:
        check_name(route)
        if route not in routes():
            route += "/index.html"
        if route not in routes():
            return None
        return regular(ROOT, route)
    except (ValueError, OSError):
        return None


def byte_range(header, length):
    if header is None:
        return 0, length
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
    if not match or not any(match.groups()):
        raise ValueError
    start, end = match.groups()
    if not start:
        first, last = max(0, length - int(end)), length
    else:
        first, last = int(start), min(length, int(end) + 1) if end else length
    if first >= last:
        raise ValueError
    return first, last


class Handler(BaseHTTPRequestHandler):
    server_version = "TeamLab/1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def valid_host(self):
        return self.headers.get("Host") in {
            f"{host}:{self.server.server_port}" for host in ("127.0.0.1", "localhost")
        }

    def send_data(self, data, status=200, head=False):
        body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def serve_asset(self, head=False):
        if not self.valid_host():
            self.send_error(403)
            return
        if self.path == "/api/mode":
            self.send_data(
                {"qwen": self.server.qwen, "model": self.server.model}, head=head
            )
            return
        try:
            file = web_path(self.path)
        except (ValueError, OSError):
            file = None
        if file is None:
            self.send_error(404)
            return
        target = urlsplit(self.path).path
        if file.name == "index.html" and not target.endswith(("/", "index.html")):
            self.send_response(301)
            self.send_header(
                "Location", "/" + file.parent.relative_to(ROOT).as_posix() + "/"
            )
            self.end_headers()
            return
        total = file.stat().st_size
        partial = self.headers.get("Range")
        try:
            start, end = byte_range(partial, total)
        except ValueError:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{total}")
            self.end_headers()
            return
        typ = (
            MIME.get(file.suffix)
            or mimetypes.guess_type(str(file))[0]
            or "application/octet-stream"
        )
        self.send_response(206 if partial else 200)
        self.send_header(
            "Content-Type", typ + ("; charset=utf-8" if typ.startswith("text/") else "")
        )
        self.send_header("Content-Length", str(end - start))
        self.send_header("Accept-Ranges", "bytes")
        if file == ROOT / "distill/study/plan.json":
            self.send_header("X-Taxi-Lab", "live" if self.server.qwen else "offline")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end - 1}/{total}")
        self.end_headers()
        if head:
            return
        with file.open("rb") as source:
            source.seek(start)
            remaining = end - start
            while remaining > 0:
                chunk = source.read(min(128 * 1024, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def do_GET(self):
        try:
            self.serve_asset()
        except (ConnectionResetError, BrokenPipeError):
            return

    def do_HEAD(self):
        self.serve_asset(head=True)

    def do_POST(self):
        if (
            not self.valid_host()
            or self.headers.get("Origin") != "http://" + self.headers["Host"]
        ):
            self.send_data({"error": "Use the local lab page."}, 403)
            return
        if self.path not in ("/api/replay", "/api/generate"):
            self.send_error(404)
            return
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if (
                not 0 < n <= 512
                or self.headers.get_content_type() != "application/json"
            ):
                raise ValueError
            body = json.loads(self.rfile.read(n))
            if (
                set(body) != {"task", "condition"}
                or body["condition"] not in CONDITIONS
            ):
                raise ValueError
            task, condition = CASE_MAP[body["task"]], body["condition"]
        except (KeyError, ValueError, TypeError):
            self.send_data({"error": "Choose a listed task and condition."}, 400)
            return
        if self.path == "/api/replay":
            row = next(
                (
                    r
                    for r in self.server.records
                    if r["task"] == task.id and r["condition"] == condition
                ),
                None,
            )
            if row is None:
                self.send_data({"error": "Recording missing."}, 404)
                return
            self.send_data(
                dict(
                    grade(task, answer(row)),
                    sql=answer(row),
                    mode="replay",
                    model=row["model"],
                )
            )
            return
        if not self.server.qwen:
            self.send_data(
                {
                    "error": "Live inference is off. Use the native Splash launcher with --qwen."
                },
                403,
            )
            return
        if not self.server.busy.acquire(blocking=False):
            self.send_data({"error": "A local generation is already running."}, 409)
            return
        try:
            run = request(task, condition, material(), self.server.model)
            self.send_data(dict(run, sql=answer(run), mode="live"))
        except (RuntimeError, ValueError, KeyError, OSError):
            self.send_data(
                {
                    "error": "Local inference failed. Check the model ID, API key and port. The saved run is unchanged."
                },
                502,
            )
        finally:
            self.server.busy.release()


def make_server(port=8714, qwen=False, model=MODEL):
    data = load(STUDY / "runs.json")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.records = data["runs"]
    server.busy = threading.Lock()
    server.qwen = qwen
    server.model = model
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=8714, type=int)
    parser.add_argument(
        "--open", action="store_true", help="Open a browser after starting the lab"
    )
    parser.add_argument(
        "--qwen",
        action="store_true",
        help="Allow one fixed local Qwen question per click",
    )
    parser.add_argument(
        "--model",
        default=MODEL,
        help="Exact model identifier for the optional local API",
    )
    args = parser.parse_args()
    if args.qwen:
        import os

        if (
            os.getenv("WRAPPED_SPLASH") != "1"
            or not os.getenv("TAXI_API_KEY")
            or os.getenv("TAXI_PORT") != "8317"
        ):
            parser.error("Use python3 native/runtime.py agent python3 lab.py --qwen")
    with make_server(args.port, args.qwen, args.model) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(
            f"Dan’s AI 2026 wrapped • {url} • live inference {'enabled' if args.qwen else 'off'}",
            flush=True,
        )
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
