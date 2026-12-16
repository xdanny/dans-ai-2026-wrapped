// Standalone. Run with node --test site/workflows/checks/workflow.test.mjs.
// Mutations below are disposable test inputs. They never change the archive.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { limits, measure, supervise, votePasses } from "../workflow.mjs";

const {runs} = JSON.parse(readFileSync(new URL("../data.js", import.meta.url), "utf8")
  .split("export default ")[1].trim().slice(0, -1));
function changed(mutate) {
  const copy = structuredClone(runs[0]);
  mutate(copy);
  return copy;
}

test("all three recordings reopen two tickets, pass timing and stop at reach", () => {
  const results = runs.map(record => supervise(record));
  assert.deepEqual(results.map(r => r.decision.timing.activeMs), [2089912,2051864,2033311]);
  for (const r of results) {
    assert.deepEqual(r.stages.map(s => s.id),
      ["pitch","review","board","v1","ticket-5","v2","ticket-6","v3","decision"]);
    assert.deepEqual(r.stages.map(s => s.count), [0,0,4,4,5,5,6,6,6]);
    assert.deepEqual(r.builds.map(b => b.decision.action), ["revise","revise","hold"]);
    assert.deepEqual(r.builds.slice(0,2).map(b => b.decision.timing), [null,null]);
    assert.deepEqual(r.decision.blocked, ["reach"]);
    assert.equal(r.decision.timing.flights, 216);
  }
  const builds = results.flatMap(r => r.builds);
  assert.deepEqual(["both","designer","gamer"].map(rule => builds.filter(b => votePasses(b,rule)).length),[3,6,5]);
  assert.equal(builds.filter(b => b.decision.action === "hold").length,3);
  assert.deepEqual(supervise(runs[0]), results[0]);
});

test("even two approvals on the prototype require a new Board ticket and retest", () => {
  const r = supervise(changed(c => Object.assign(c.builds[0].designer, {verdict:"approve",changes:[]})));
  const first = r.builds[0];
  assert(votePasses(first,"both"));
  assert.equal(first.decision.reason,"prototype");
  assert.equal(first.decision.timing,null);
  assert.deepEqual(first.decision.request.reviewIds, [first.designer.conversation,first.gamer.conversation]);
  assert.equal(first.decision.request.basedOn, first.sha);
  assert.equal(r.tickets[4].key,first.decision.request.key);
});

test("a complete short campaign goes back for work, while a missing campaign stops", () => {
  const r = changed(c => {
    const second = c.builds[1];
    Object.assign(second.designer, {verdict:"approve",changes:[]});
    second.campaign = structuredClone(c.builds[2].campaign);
    second.campaign.sha = second.sha;
    for (const row of second.campaign.flights) row[5] = 5000;
  });
  const result = supervise(r).builds[1].decision;
  assert.equal(result.reason,"duration");
  assert.equal(result.timing.activeMs,1080000);
  assert.equal(result.request.basedOn,r.builds[1].sha);
  delete r.builds[1].campaign;
  assert.throws(() => supervise(r),/complete real-time/);
});

test("credit the lesser clock and enforce the exact 20 minute threshold", () => {
  const build = structuredClone(runs[0].builds[2]);
  const all = build.campaign.flights;
  const n = Math.floor(limits.minMs / all.length);
  all.forEach((row,i) => { row[5] = n + Number(i < limits.minMs % all.length); });
  assert.equal(measure(build).activeMs,limits.minMs);
  assert(measure(build).passed);
  all[0][4] = all[0][3] + all[0][5] - 1;
  assert.equal(measure(build).activeMs,limits.minMs - 1);
  assert(!measure(build).passed);
});

test("a supplied projection cannot certify itself", () => {
  const r = supervise(changed(c => {
    c.reach.titleEvidence = {audited:true,lowerBound:50000000,sha:c.builds[2].sha};
  }));
  assert.equal(r.decision.action,"hold");
  assert.deepEqual(r.decision.blocked,["reach"]);
});

test("the supervisor enforces its upstream iteration budget", () => {
  assert.throws(() => supervise(runs[0],2),/budget exhausted/);
  for (const invalid of [0,1,2.2,13]) assert.throws(() => supervise(runs[0],invalid),/budget/);
});

const invalid = [
  ["a negative concept finding", c => c.pitch.nodes[1].findings.push("FAIL"), /blocked the concept/],
  ["a shared concept thread", c => c.pitch.nodes[1].conversation=c.pitch.nodes[2].conversation, /independent/],
  ["a different model", c => c.pitch.model="unapproved", /Concept review/],
  ["an unmet dependency", c => c.tickets[1].deps=[], /dependency/],
  ["a skipped review", c => c.tickets[2].moves.splice(1,1), /transition/],
  ["a failed worker", c => c.tickets[2].state="failed", /finish/],
  ["a stale inspection", c => c.tickets[2].inspection.workspace="stale", /handoff/],
  ["a failed host check", c => c.tickets[3].inspection.decision="reject", /handoff/],
  ["a revision lacking both reviews", c => c.tickets[4].reviewIds.pop(), /Revision must link/],
  ["a revision for a different build", c => c.tickets[4].basedOn=c.builds[2].sha, /Revision must link/],
  ["a missing build ticket", c => c.builds[1].workers.pop(), /Board build/],
  ["no changes to the game", c => c.builds[1].sha=c.builds[0].sha, /Board build/],
  ["a stale vote", c => c.builds[1].designer.sha=c.builds[0].sha, /test this build/],
  ["a missing role", c => delete c.builds[1].designer, /test this build/],
  ["a shared browser", c => c.builds[1].designer.session=c.builds[1].gamer.session, /independent/],
  ["a reused steering thread", c => c.builds[1].designer.flights[0].decisions[1]=c.builds[0].gamer.conversation, /independent/],
  ["an incomplete playtest", c => c.builds[2].gamer.flights.pop(), /four flights/],
  ["an untrusted launch", c => c.builds[2].gamer.flights[0].trustedLaunch=false, /Incomplete playtest/],
  ["no observed motion", c => c.builds[2].designer.flights[1].observedSpeed=0, /Incomplete playtest/],
  ["zero landings", c => c.builds[2].gamer.flights.forEach(f => f.outcome="miss"), /landing/],
  ["an approval with required changes", c => c.builds[2].gamer.changes.push("Unresolved"), /unresolved/],
  ["one unresolved approval while the other reviewer requests a revision", c => c.builds[0].gamer.changes.push("Unresolved"), /unresolved/],
  ["a request to revise with no required changes", c => c.builds[0].designer.changes=[], /unresolved/],
  ["a speedup", c => c.builds[2].campaign.speed=2, /real-time/],
  ["missing launch evidence", c => c.builds[2].campaign.allTrusted=false, /real-time/],
  ["an incomplete campaign", c => c.builds[2].campaign.flights.pop(), /delivery/],
  ["a repeated branch", c => c.builds[2].campaign.flights[109][2]=0, /delivery/],
  ["an overlong flight", c => c.builds[2].campaign.flights[0][5]=13011, /flight clock/],
  ["unexpected post-decision work", c => c.tickets.push(c.tickets[5]), /after the decision/],
];
for (const [label, mutate, reason] of invalid) {
  test("stop on " + label, () => assert.throws(() => supervise(changed(mutate)),reason));
}
