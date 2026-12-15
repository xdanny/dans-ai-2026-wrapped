"""Local-only HTTP client. A failed request never falls back to a recorded answer."""

from __future__ import annotations

import ast
import http.client
import json
import math
import operator
import re
import time
from dataclasses import dataclass

from . import read
from .sql import extract, grade, original_database

SQL_MODELS = {
    "base": "unsloth/Qwen3.5-9B",
    "direct": "direct_sql_full_non_oracle_lora",
    "brief": "structured_brief_sql_full_20260602",
    "proxy": "Qwen/Qwen3.5-9B",
}
CODE_MODEL = "qwen4-loop-pi"
MAX_BODY = 2_000_000


@dataclass
class LocalModel:
    port: int
    model: str
    timeout: float = 180.0

    def __post_init__(self):
        if not (1 <= self.port <= 65535 and 0 < self.timeout <= 3600):
            raise ValueError("Check the loopback port and timeout.")
        if not re.fullmatch(r"[a-zA-Z0-9._:/-]{1,200}", self.model):
            raise ValueError("Invalid local model name.")

    def _request(self, path, body=None):
        # Direct loopback connection with no proxy, redirects, API keys or retry.
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=self.timeout)
        try:
            connection.request(
                "GET" if body is None else "POST",
                "/v1/" + path,
                None if body is None else json.dumps(body).encode("utf-8"),
                {"Content-Type": "application/json", "Accept": "application/json"},
            )
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError(f"Local server returned HTTP {response.status} for {path}.")
            data = response.read(MAX_BODY + 1)
            if len(data) > MAX_BODY:
                raise ValueError("The server response exceeded the size limit.")
            result = json.loads(data)
            if not isinstance(result, dict):
                raise ValueError("The server did not return a JSON object.")
            return result
        except (OSError, http.client.HTTPException) as exc:
            raise ConnectionError(
                f"Local inference failed on port {self.port}. Check the server and model. {exc}"
            ) from exc
        finally:
            connection.close()

    def check(self):
        listed = self._request("models").get("data")
        if not isinstance(listed, list) or not any(
            isinstance(item, dict) and item.get("id") == self.model for item in listed
        ):
            raise ValueError(f"The local server did not advertise {self.model}.")

    def complete(self, messages, *, code=False, proxy=False):
        body = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "temperature": 0.0,
            "max_tokens": 128 if code else (160 if proxy else 512),
        }
        if code:
            body.update(reasoning_effort="off", presence_penalty=0.0)
        else:
            body["chat_template_kwargs"] = {"enable_thinking": False}
            if proxy:
                body["seed"] = 730
        start = time.monotonic()
        result = self._request("chat/completions", body)
        elapsed = round((time.monotonic() - start) * 1000)
        if result.get("model") != self.model:
            raise ValueError("The response model differs from the requested model.")
        try:
            (choice,) = result["choices"]
            text = choice["message"]["content"]
            finish = choice["finish_reason"]
            tokens = (result.get("usage") or {}).get("completion_tokens")
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise ValueError("Expected one chat completion with visible text.") from exc
        if finish != "stop" or not isinstance(text, str) or not text.strip():
            raise ValueError("No complete visible answer. Check output cap and thinking settings.")
        if len(text) > 24_000 or (tokens is not None and (type(tokens) is not int or tokens < 0)):
            raise ValueError("Invalid completion length or usage.")
        return {"text": text.strip(), "ms": elapsed, "completion_tokens": tokens}


def initial_prompt(case, arm, prompt, *, full_context=False):
    """Allow only public question/schema fields or a fixed, failed diagnostic prefix."""
    prompts = read("prompts")
    if arm not in SQL_MODELS:
        raise ValueError("Unknown SQL arm.")
    if case["database"] == "revenue":
        if arm in {"brief", "proxy"}:
            raise ValueError("Use base or direct for the seeded repair prompt.")
        variant = next((v for v in case["variants"] if v["key"] == prompt), None)
        if variant is None:
            raise ValueError("Unknown repair prompt.")
        messages = case["prompts"][variant["prompt"]]
        if [m["role"] for m in messages] != ["system", "user", "assistant", "user"]:
            raise ValueError("Unexpected diagnostic prompt.")
        if messages[2]["content"] != case["seed"]:
            raise ValueError("Expected only the failed query in history.")
        return [dict(m) for m in messages[:-1]], [messages[-1]["content"]]
    if prompt is not None:
        raise ValueError("Repair prompts apply only to the repair case.")
    if arm == "proxy" and case["database"] != "pets":
        raise ValueError("Use the proxy arm only on the pets dialogue.")
    system = prompts["brief" if arm == "brief" else "proxy" if arm == "proxy" else "direct"]
    context = f"Database: {case['database']}\n\nSchema/context:\n{case['schema']}"
    if arm == "proxy" or full_context:
        context = case["context"]
    questions = ["Question:\n" + t["question"] for t in case["turns"]]
    questions[0] = context + "\n\n" + questions[0]
    return [{"role": "system", "content": system}], questions


def live_sql(client, case_id, arm, *, prompt=None, archive=None):
    """Send only the prefix through this user turn. Score after generation."""
    case = read("cases")[case_id]
    if case_id == "repair" and prompt is None:
        prompt = "recovery"
    image = original_database(case["database"], archive)
    history, questions = initial_prompt(case, arm, prompt, full_context=image is not None)
    client.check()
    report = {
        "source": "local HTTP completion",
        "model": client.model,
        "arm": arm,
        "case": case_id,
        "tables": "original CoSQL"
        if image is not None
        else ("synthetic" if case_id == "repair" else "projected CoSQL"),
        "repair_prompt": prompt,
        "history": "fixed failed seed" if case_id == "repair" else "own prior SQL",
        "turns": [],
    }
    for i, question in enumerate(questions):
        history.append({"role": "user", "content": question})
        answer = client.complete([dict(m) for m in history], proxy=arm == "proxy")
        turn = case["turns"][i]
        try:
            sql = extract(answer["text"], brief=arm == "brief")
        except ValueError as exc:
            report["turns"].append(
                {
                    **answer,
                    "question": turn["question"],
                    "sql": None,
                    "result": {"value": False, "strict": False, "error": str(exc)},
                }
            )
            # A malformed answer has no SQL to carry forward. Do not repair with a label.
            report["stopped"] = "Could not extract SQL for the next turn."
            break
        result = grade(
            case["database"], sql, turn["reference"], ordered=turn["ordered"], image=image
        )
        report["turns"].append(
            {**answer, "question": turn["question"], "sql": sql, "result": result}
        )
        history.append({"role": "assistant", "content": sql})
    return report


# A new, deliberately small verifier. Do not execute arbitrary model-authored code.
OPERATIONS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
}
CODE_TASK = (
    "A Python function batches(n, size) currently returns n // size. It undercounts "
    "the last partial batch. Return only a single Python integer expression using "
    "n, size, parentheses, integer literals and +, -, *, // or %. No function, "
    "assignment, markdown or explanation. n is nonnegative and size is positive."
)


def _calculate(node, variables):
    if isinstance(node, ast.Name) and node.id in variables:
        return variables[node.id]
    if isinstance(node, ast.Constant) and type(node.value) is int and abs(node.value) <= 1_000_000:
        return node.value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        sign = -1 if isinstance(node.op, ast.USub) else 1
        return sign * _calculate(node.operand, variables)
    if isinstance(node, ast.BinOp) and type(node.op) in OPERATIONS:
        left, right = _calculate(node.left, variables), _calculate(node.right, variables)
        result = OPERATIONS[type(node.op)](left, right)
        if result.bit_length() <= 64:
            return result
    raise ValueError("Unsupported expression or integer size.")


def verify_expression(text):
    """A bounded AST interpreter. No eval, exec, imports, calls or filesystem access."""
    tests = [
        (n, size)
        for size in (1, 2, 3, 7, 16, 101)
        for n in (0, 1, 2, 6, 8, 15, 16, 20, 99, 101, 202, 10_003)
    ]
    passed = 0
    try:
        if len(text) > 200 or not re.fullmatch(r"[nsize0-9/ *%()+\-]+", text):
            raise ValueError("Only a short arithmetic expression is accepted.")
        tree = ast.parse(text.strip(), mode="eval")
        if len(list(ast.walk(tree))) > 60:
            raise ValueError("Expression is too complex.")
        for n, size in tests:
            value = _calculate(tree.body, {"n": n, "size": size})
            passed += value == math.ceil(n / size)
    except (ValueError, SyntaxError, ZeroDivisionError, RecursionError) as exc:
        return {"reward": 0, "passed": passed, "tests": len(tests), "error": str(exc)}
    return {"reward": int(passed == len(tests)), "passed": passed, "tests": len(tests)}


def live_code(client):
    client.check()
    answer = client.complete([{"role": "user", "content": CODE_TASK}], code=True)
    return {
        "source": "local HTTP completion",
        "model": client.model,
        "task": "New arithmetic smoke test, outside all historical panels",
        **answer,
        "verifier": verify_expression(answer["text"]),
    }
