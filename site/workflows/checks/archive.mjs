// Optional parity check in the source checkout. The browser has no dependency
// on these original scripts or on the private Board's storage or service.
// Run python3 -B site/workflows/checks/extract.py first to verify the projection.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { supervise } from "../workflow.mjs";
import { digest, packetAt } from "../../../hyperplane/scripts/packet.mjs";
import { evaluate } from "../../../hyperplane/scripts/gate.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const json = (...path) => JSON.parse(readFileSync(join(...path)));
const {runs} = JSON.parse(readFileSync(new URL("../data.js", import.meta.url), "utf8")
  .split("export default ")[1].trim().slice(0, -1));
const source = ["hyperplane/evidence","hyperplane/evidence/reproduction/evidence","hyperplane-proof/evidence"];
const plan = json(root, "hyperplane/workflow/board.json");
let boards = 0, builds = 0;
for (const [i,folder] of source.entries()) {
  const directory = join(root,folder);
  const replay = supervise(runs[i]);
  assert.deepEqual(replay.tickets.slice(0,plan.length).map(({key,title}) => ({key,title})),plan);
  const catalog = json(directory,"catalog.json").board;
  assert.deepEqual(replay.tickets.map(t => t.id), catalog.tickets.map(t => t.id));
  for (const ticket of replay.tickets) {
    for (const [index,stamp] of ["working","review","accepted"].entries()) {
      // The first operator clicked Done in Board. The following worker's
      // snapshot contains the first preserved receipt of that action.
      const file = i===0 && ticket.key==="motion" && stamp==="accepted"
        ? "pilot-working.json" : ticket.key + "-" + stamp + ".json";
      const board = json(directory,"board",file);
      const statuses = new Map(board.tickets.map(t => [t.id,t.status]));
      assert.equal(board.lane,catalog.id);
      assert.deepEqual(ticket.views[index], replay.tickets.filter(t => statuses.has(t.id)).map(t => statuses.get(t.id)));
      boards++;
    }
  }
  for (const b of replay.builds) {
    const packet = packetAt(directory,b.name);
    const saved = json(directory,b.name,"release.json");
    const result = evaluate(packet);
    assert.equal(digest(packet), saved.packetSha256);
    assert.deepEqual(result, saved.result);
    assert.equal(b.sha, packet.build.sha256.slice(0,12));
    assert.deepEqual(b.decision.approved, result.checks.reviews.approved);
    assert.deepEqual(b.decision.blocked, result.blocked);
    assert.equal(b.decision.timing?.activeMs ?? 0, result.checks.duration.activeMs);
    assert.equal(b.decision.timing?.flights ?? 0, result.checks.duration.flights);
    assert.equal(b.decision.action === "release", result.passed);
    if (b.decision.action === "revise") {
      const job = json(directory, "changes", b.decision.request.key + ".json");
      assert.equal(job.basedOn, packet.build.sha256);
      assert.deepEqual(job.reviewIds,packet.reviews.map(r => r.conversation));
    } else assert.equal(b.decision.action,"hold");
    builds++;
  }
}
console.log("Browser and source agree on",boards,"Board states and",builds,"complete release packets.");
