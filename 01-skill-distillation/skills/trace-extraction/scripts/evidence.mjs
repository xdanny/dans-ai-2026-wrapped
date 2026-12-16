#!/usr/bin/env node
// Review data only. This file never evaluates a command or makes a network request.
import {createHash} from "node:crypto";
import {existsSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const sha = value => createHash("sha256").update(value).digest("hex");
const requireThat = (ok,message) => {if(!ok) throw Error(message)};
const text = s => typeof s === "string" && s.trim().length>0;
const key = (run,line) => run+"@"+line;
const safeID = s => text(s) && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(s);
const words = s => s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];

// These conservative filters reduce the text a human has to inspect. They cannot
// certify that an event is safe to share or that an idea is novel.
function* phrases(s) {
  const tokens=words(s);
  for(let i=0;i+8<=tokens.length;i++)yield tokens.slice(i,i+8).join(" ");
}

const invisible=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]|\r(?!\n)/u;
const sensitive=[
  /authorization|passwd|api[_-]?key|(?:access|refresh|id)[_-]?token|password|credential|secret|private key|bearer\s+|\b(?:set-)?cookie\s*:/i,
  /\b(?:sk-[a-z\d_-]{16}|[sr]k_(?:live|test)_|gh[pousr]_|github_pat_|(?:AKIA|ASIA)[A-Z\d]{16}|xox[baprs]-|AIza[a-z\d_-]{20}|glpat-|npm_[a-z\d]{16})/i,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  /\b[a-z][a-z\d+.-]*:\/\/[^\s/]+@/i
];

function exclusion(s,base) {
  if(/\bSKILL\.md\b|\bskills[/\\]/i.test(s))return "skill read";
  if(/\b(?:AGENTS|CLAUDE|GEMINI)\.md\b/i.test(s))return "supplied instructions";
  if(/\/(?:Users|home|private|var\/folders)\/|[a-z]:\\Users\\|~[/\\]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(s))return "address";
  if(sensitive.some(re=>re.test(s))||/[a-z\d+_-][a-z\d+=_-]{89}/i.test(s.replace(/[-=_]{20,}/g," ")))return "sensitive";
  if(invisible.test(s))return "control character";
  for(const phrase of phrases(s))if(base.has(phrase))return "base overlap";
}

function normalize(raw) {
  let obj;
  try {obj=JSON.parse(raw.replace(/^\ufeff/,""))}
  catch {
    // A Codex JSONL trace is a single run. Number physical lines before filtering.
    const events=[];
    let sessions=0;
    for(const [i,s] of raw.split("\n").entries()){
      if(!s.trim())continue;
      let event;
      try{event=JSON.parse(s.replace(/^\ufeff/,""))}catch{throw Error("Invalid JSONL at line "+(i+1))}
      if(event?.type==="thread.started")requireThat(++sessions===1&&events.length===0,"Separate Codex sessions before preparing a packet");
      const item=event?.item;
      if(event?.type==="item.completed"&&item?.type==="command_execution"){
        events.push({line:i+1,command:item.command,output:item.aggregated_output,exit:item.exit_code});
      }
    }
    return [{run:"run-1",events}];
  }
  if(obj?.type==="item.completed"&&obj.item?.type==="command_execution"){
    const {command,aggregated_output:output,exit_code:exit}=obj.item;
    return [{run:"run-1",events:[{line:raw.slice(0,raw.indexOf("{")).split("\n").length,command,output,exit}]}];
  }
  return Array.isArray(obj)?obj:obj?.runs;
}

export function prepare(raw,bases=[],omit=[]) {
  requireThat(Array.isArray(omit),"Expected an array of exclusions");
  const masks=new Map();
  for(const entry of omit){
    const {run,line,reason}=entry??{};
    requireThat(safeID(run)&&Number.isSafeInteger(line)&&line>0&&
      ["supplied instructions","tool source","reference answer","private","other"].includes(reason)&&
      !masks.has(key(run,line)),"Invalid or duplicate exclusion");
    masks.set(key(run,line),reason);
  }
  const base=new Set(bases.flatMap(s=>[...phrases(s)]));
  const runs=normalize(raw);
  requireThat(Array.isArray(runs)&&runs.length,"Expected at least one run");
  const seen=new Set(), excluded=[], events=[];
  for(const [i,r] of runs.entries()){
    const run=r?.run??r?.id;
    requireThat(safeID(run)&&!exclusion(run,base)&&!seen.has(run),"Unsafe or duplicate run ID at position "+(i+1));
    seen.add(run);
    requireThat(Array.isArray(r.events)&&r.events.length,"No completed events in run "+(i+1));
    const lines=new Set();
    for(const e of r.events){
      const line=e?.line,action=e?.action??e?.command,output=e?.output??"";
      requireThat(Number.isSafeInteger(line)&&line>0&&!lines.has(line),"Missing or duplicate line in run "+(i+1));
      lines.add(line);
      requireThat(text(action)&&typeof output==="string","Expected a text action and output");
      requireThat(e.excerpt===undefined||typeof e.excerpt==="boolean","Invalid excerpt flag");
      const exit=e.exit??null;
      requireThat(exit===null||Number.isSafeInteger(exit),"Invalid exit");
      const inferred=exit===null?"unknown":exit===0?"success":"failure";
      const outcome=e.outcome??inferred;
      requireThat(["success","failure","unknown"].includes(outcome),"Invalid event outcome");
      const id=key(run,line);
      const reason=masks.get(id)??exclusion(action+"\n"+output,base);
      masks.delete(id);
      if(reason)excluded.push({run,line,reason});
      else events.push({run,line,action,output,outcome,exit,excerpt:!!e.excerpt});
    }
  }
  requireThat(!masks.size,"Unmatched exclusion");
  const packet={version:1,source:sha(raw),bases:bases.map(sha),excluded,events};
  return {...packet,digest:sha(JSON.stringify(packet))};
}

const included=c=>c.decision==="keep"||c.decision==="qualify";

function review(packet,decisions,skill) {
  const lines=new Set(skill?.split(/\r?\n/).map(line=>line.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+)/,"")));
  const {digest,...body}=packet;
  requireThat(body.version===1&&sha(JSON.stringify(body))===digest&&decisions.digest===digest,"Evidence digest mismatch");
  const index=new Map(body.events.map(e=>[key(e.run,e.line),e]));
  requireThat(index.size===body.events.length,"Duplicate event");
  const selected=new Set();
  requireThat(Array.isArray(decisions.changes),"Expected a list of decisions");
  let accepted=0;
  for(const c of decisions.changes){
    requireThat(safeID(c.id)&&!selected.has(c.id),"Missing or duplicate change ID");
    selected.add(c.id);
    requireThat(["keep","qualify","reject","defer"].includes(c.decision),"Invalid decision");
    const kept=included(c);
    requireThat([c.rule,c.source,c.challenge,c.transfer,c.test].every(text),"Incomplete review for "+c.id);
    requireThat(Array.isArray(c.evidence),"Missing citations");
    const seen=new Set();
    let positive=false;
    for(const ref of c.evidence){
      const id=key(ref.run,ref.line),e=index.get(id);
      const citation=JSON.stringify([id,ref.field,ref.quote]);
      requireThat(Number.isSafeInteger(ref.line)&&typeof ref.run==="string"&&e&&!seen.has(citation),"Unknown or repeated citation in "+c.id);
      seen.add(citation);
      requireThat(["action","output"].includes(ref.field)&&text(ref.quote)&&e[ref.field].includes(ref.quote),"Unmatched quote for "+c.id);
      if(e.outcome==="success")positive=true;
    }
    if(kept){
      requireThat(positive,"No successful example for "+c.id);
      requireThat(text(skill)&&skill.includes(c.rule),"Accepted wording absent for "+c.id);
      accepted++;
    }else if(skill)requireThat(!lines.has(c.rule.trim()),"Dropped wording still present for "+c.id);
  }
  return {reviewed:selected.size,accepted,skillSha256:skill?sha(skill):null};
}

// Optional, strict append-only mode. The frozen base must be an ordinary
// standalone skill. Only a reviewed single-line bullet may be added.
export function augment(packet,decisions,base) {
  requireThat(text(base)&&decisions.baseSha256===sha(base),"Baseline digest mismatch");
  requireThat(Array.isArray(packet.bases)&&packet.bases.includes(decisions.baseSha256),"Baseline missing from screening inputs");
  requireThat(Array.isArray(decisions.changes),"Expected a list of decisions");
  const rules=decisions.changes.filter(included).map(c=>c.rule);
  requireThat(new Set(rules).size===rules.length&&rules.every(rule=>
    text(rule)&&rule===rule.trim()&&!/[\r\n\t\u2028\u2029]/.test(rule)&&!invisible.test(rule)&&!base.includes(rule)
  ),"Expected distinct single-line additions");
  const gap=base.endsWith("\n\n")?"":base.endsWith("\n")?"\n":"\n\n";
  const result=rules.length?base+gap+rules.map(rule=>"- "+rule+"\n").join(""):base;
  review(packet,decisions,result.slice(base.length));
  return result;
}

export function check(packet,decisions,skill,base) {
  if(base===undefined)return review(packet,decisions,skill);
  requireThat(augment(packet,decisions,base)===skill,"Unreviewed change to candidate");
  return {reviewed:decisions.changes.length,accepted:decisions.changes.filter(included).length,skillSha256:sha(skill)};
}

function main([verb,first,second,...rest]){
  const usage="prepare TRACE.json PACKET.json [--omit FILE.json] [BASE.md …] | augment PACKET.json DECISIONS.json BASE.md NEW.md | check PACKET.json DECISIONS.json [CANDIDATE.md [BASE.md]]";
  requireThat(first&&second,usage);
  const read=f=>new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(readFileSync(f));
  const parse=file=>{try{return JSON.parse(read(file))}catch{throw Error("Unreadable JSON file")}};
  if(verb==="prepare"){
    const omit=rest[0]==="--omit"?parse(rest.splice(0,2)[1]):[];
    requireThat(!rest.some(s=>s.startsWith("--")),usage);
    const packet=prepare(read(first),rest.map(read),omit);
    writeFileSync(second,JSON.stringify(packet,null,2)+"\n",{flag:"wx",mode:0o600});
    console.log(JSON.stringify({retained:packet.events.length,excluded:packet.excluded.length,digest:packet.digest}));
  }else if(verb==="augment"&&rest.length===2){
    const candidate=augment(parse(first),parse(second),read(rest[0]));
    writeFileSync(rest[1],candidate,{flag:"wx",mode:0o600});
    console.log(JSON.stringify({skillSha256:sha(candidate)}));
  }else if(verb==="check"&&rest.length<=2){
    const packet=parse(first),decisions=parse(second),skill=rest.length?read(rest[0]):null;
    console.log(JSON.stringify(check(packet,decisions,skill,rest.length===2?read(rest[1]):undefined)));
  }else throw Error(usage);
}
const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url))){
  try{main(process.argv.slice(2))}catch(e){console.error(e.code||e.message);process.exitCode=1}
}
