"""Run four matched coding tasks through the released T4 policy and its base."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import time

from mlx_qwen4_loop import BASES, MAC_PRESETS, sidecar_metadata
from reward import SYSTEM, TASKS

MODEL=MAC_PRESETS["unsloth-dynamic"]
POLICY="4c5461fefa801e26668e6ebd0f1542f5014ed3c765637e1543b4e471551805be"


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sidecar",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    args=parser.parse_args()
    meta=sidecar_metadata(args.sidecar)
    if meta["sha256"] != POLICY or meta["T"]!=4 or meta["max_trained_passes"]!=3:
        raise ValueError("Use the frozen, four-pass MLX release.")
    if args.out.exists():
        parser.error("Choose a fresh output file.")
    from mlx_qwen4_loop.generation import MLXGenerator
    from mlx_qwen4_loop.looped_qwen4_mlx import load_model
    from mlx_qwen4_loop.serve_mlx import NativeChat, Service

    tok=NativeChat()
    start=time.monotonic()
    policy=load_model(MODEL,args.sidecar,"mmap",fuse_projections=False,
                      tool_delimiters=(tok.call_open,tok.call_close))
    assert len(policy.order)==88 and policy.T==4 and len(policy.base.layers)==40
    record=dict(model=MODEL,revision=BASES[MODEL],policy=POLICY,system=SYSTEM,effort="off",
                timestamp=datetime.now(timezone.utc).isoformat(),temperature=0,budget=128,
                loadSeconds=round(time.monotonic()-start,3),runs=[])
    for idx,task in enumerate(TASKS):
        for passes in ((1,4) if idx%2==0 else (4,1)):
            model=policy.base if passes==1 else policy
            gen=MLXGenerator(model,tok.end,2048,128,prefix_cache=False)
            server=Service(tok,gen,"demo",2048,128)
            messages=[{"role":"system","content":SYSTEM},{"role":"user","content":task.question}]
            try:
                prepared=server.prepare({"model":"demo","messages":messages,
                                         "reasoning_effort":"off","temperature":0,"max_tokens":128})
                prompt_hash=hashlib.sha256(json.dumps(prepared[0]).encode()).hexdigest()
                content=[]
                for event,finish,usage in server.events(prepared):
                    if event.get("content"):
                        content.append(event["content"])
                text="".join(content)
                score=task.score(text)
                row=dict(name=task.name,question=task.question,passes=passes,reply=text,
                         promptTokenSha256=prompt_hash,finish=finish,usage=usage,score=score,
                         performance=gen.last_metrics)
                record["runs"].append(row)
                print(task.name, passes, text[:200], score["reward"], flush=True)
            finally:
                server.close()
    for a,b in zip(record["runs"][::2],record["runs"][1::2]):
        assert a["promptTokenSha256"]==b["promptTokenSha256"]
    args.out.write_text(json.dumps(record,indent=2)+"\n",encoding="utf-8")


if __name__=="__main__":
    main()
