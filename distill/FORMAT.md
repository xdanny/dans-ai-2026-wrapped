# Trace dataset v1

The static viewer at `distill/viewer/index.html` reads `../study/runs.json` over local HTTP. The report follows the traces.
```json
{
  "version":1,"title":"Can Qwen4 reuse a procedure?", "model":"Qwen4-35B-A3B-UD-Q6_K_XL",
  "skill":"# Instructions\n…", "context":"Analyst questions on synthetic taxi dispatch records.",
  "runs":[
    {"id":"hold-01-base","task":"hold-01","family":"dispatch","condition":"base","model":"Qwen4-35B-A3B-UD-Q6_K_XL",
     "prompt":"Which ...?","passed":false,"seconds":5.3,"tokens":{"input":710,"output":132},"tag":"duplicate events",
     "events":[{"kind":"task","text":"..."},{"kind":"command","text":"..."},{"kind":"result","text":"..."},{"kind":"answer","text":"SELECT ..."},{"kind":"check","text":"..."}],
     "expected":[["X",8]],"actual":[["X",9]],"columns":["zone","requests"],"error":"","analysis":"Reviewer comment"}
  ]
}
```
Conditions are `teacher` (Sol), `base`, `skill`, `control` (generic SQL advice) and `reviewed` (edited Taxi advice) on the same Qwen4 model. All fields shown except title, version, model, runs and run id, task, condition, model, family, prompt, passed and events may be absent. tag and analysis come from blind Quail annotations. Counts and comparisons must use task-matched conditions, exclude teachers, and show denominators. Events are ordered, zero-based. The first top-level task prompt is self-contained with the input schema, distinct from any additional skill. No hidden reasoning or raw credentials. Treat all text as untrusted. Viewer annotations are separate, locally persisted and exportable.
