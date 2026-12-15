"""One loopback-only path for Qwen. Never follow redirects with credentials."""

from datetime import datetime, timezone
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import time

MODEL = "Qwen4-35B-A3B-UD-Q6_K_XL"


def digest(data):
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def save(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def completion(system, user, model=MODEL, limit=1800):
    port = int(os.getenv("TAXI_PORT","8317"))
    key = os.getenv("TAXI_API_KEY")
    if not key or port != 8317 or os.getenv("WRAPPED_SPLASH") != "1":
        raise RuntimeError("Start this command with python3 native/runtime.py agent.")
    headers = {"Content-Type":"application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    body = {"model":model, "messages":[{"role":"system","content":system},{"role":"user","content":user}],
            "temperature":0, "max_tokens":limit, "reasoning_effort":"none",
            "chat_template_kwargs":{"enable_thinking":False}, "stream":False}
    payload = json.dumps(body, separators=(",",":"))
    conn = HTTPConnection("127.0.0.1", port, timeout=300)
    started = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    before = time.monotonic()
    try:
        conn.request("POST","/v1/chat/completions",payload,headers)
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Local server HTTP {response.status}. Check model, port and authentication.")
        result = json.loads(response.read())
    finally:
        conn.close()
    duration = round(time.monotonic()-before,3)
    if result.get("model") != model:
        raise ValueError(f"Expected {model}, received {result.get('model')!r}")
    item = result["choices"][0]
    usage = result["usage"]
    metadata = dict(model=model, started=started, seconds=duration, requestSha256=digest(payload),
                    finish=item["finish_reason"], temperature=0, maxTokens=limit,
                    tokens={"input":usage["prompt_tokens"],"output":usage["completion_tokens"],
                            "cached":usage.get("prompt_tokens_details",{}).get("cached_tokens")})
    return item["message"].get("content") or "", metadata
