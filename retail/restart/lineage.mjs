// Verify the teacher projection and reproduce every byte of the augmented file.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { prepare, augment, check } from "./trace-extraction/scripts/evidence.mjs";

const raw = f => readFileSync(new URL(f, import.meta.url), "utf8");
const json = f => JSON.parse(raw(f));
const teachers = json("../runtime/teachers.json");
assert.equal(teachers.model, "gpt-6.2-sol");
assert.equal(teachers.effort, "high");
assert.equal(teachers.runs.length, 10);
assert.ok(teachers.runs.every(t => t.passed));
const commands = JSON.stringify(teachers.runs.map(({run,events}) => ({run,events})));
const originals = ["dbt-data-product", "duckdb-analysis"].map(name =>
  raw("../../pipeline/.codex/skills/"+name+"/SKILL.md"));
const base = raw("base/dbt-duckdb/SKILL.md");
const candidate = raw("augmented/dbt-duckdb/SKILL.md");
const decisions = json("decisions.json");
const packet = prepare(commands, [...originals,base], json("omit.json"));
assert.equal(packet.events.length, 101);
assert.equal(packet.excluded.length, 45);
assert.equal(decisions.changes.flatMap(c=>c.evidence).length, 28);
assert.equal(decisions.changes.filter(c=>c.decision==="defer").length, 3);
assert.equal(augment(packet,decisions,base),candidate);
const verified = check(packet,decisions,candidate,base);
assert.equal(verified.reviewed,9);
assert.equal(verified.accepted,6);
assert.equal(decisions.baseSha256,"ce4e9617da7ffd8982a27aa99754d53c93c5aaad65908b9bcf4235e2a72d3a22");
assert.equal(verified.skillSha256,"f07087c819dd6e2058800259a3d96174efd50d62c19d6094e2c55173c2808729");
console.log(JSON.stringify({teacherRuns:teachers.runs.length,teacherEffort:teachers.effort,
  packetSha256:packet.digest,reviewed:verified.reviewed,added:verified.accepted,
  skillSha256:{base:decisions.baseSha256,augmented:verified.skillSha256}}));
