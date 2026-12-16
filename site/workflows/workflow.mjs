// Browser port of Hyperplane's concept, Board, review and release rules.
// Pure functions over the public receipts. No SDK, browser control or publishing.
// checks/extract.py projects the archive into small records. checks/archive.mjs
// checks the full hashes, raw inputs, frames and motion samples with the host.
export const roles = Object.freeze(["designer", "gamer"]);
export const limits = Object.freeze({ minMs: 1_200_000, players: 20_000_000, months: 12, maxBuilds: 6 });
const model = "gpt-6.3-astra";
const plan = ["motion", "pilot", "scene", "game"];
const moves = ["in_progress", "review", "done"];
const reference = value => typeof value === "string" && /^[a-f0-9]{12}$/.test(value);
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
function requireEvidence(ok, message) {
  if (!ok) throw new Error(message);
}

function admitPitch(pitch) {
  requireEvidence(pitch.model === model && pitch.runtime === "codex-sdk" && pitch.workflow === "node-workflow" &&
    pitch.state === "passed" && pitch.phase === "passed" && pitch.passed === true &&
    same(pitch.nodes.map(n => n.id), ["pitch", ...roles]), "Concept review incomplete");
  const sessions = new Set();
  for (const node of pitch.nodes) {
    requireEvidence(node.phase === "passed" && reference(node.conversation) && !sessions.has(node.conversation),
      "Concept sessions must be independent");
    sessions.add(node.conversation);
    if (node.id !== "pitch") requireEvidence(node.findings.includes("CONFIRMED") &&
      !node.findings.includes("FAIL"), "A reviewer blocked the concept");
  }
}

// dispatch.mjs opens the initial jobs together, then one dependent revision
// per rejected build. Replay the recorded transitions to reconstruct each view.
function dispatch(board, jobs) {
  const batch = [];
  for (const source of jobs) {
    const prior = board.at(-1);
    requireEvidence(source.id && !board.some(t => t.id === source.id || t.worker === source.worker) &&
      same(source.deps, prior ? [prior.id] : []), "Broken ticket dependency");
    const ticket = {...source, status:"todo", views:[]};
    board.push(ticket);
    batch.push(ticket);
  }
  for (const ticket of batch) {
    requireEvidence(board.find(t => t.status !== "done") === ticket &&
      same(ticket.moves.map(m => m[0]), moves), "Unexpected Board transition");
    const check = ticket.inspection;
    for (const [status] of ticket.moves) {
      if (status === "review") requireEvidence(reference(ticket.worker) && ticket.state === "passed",
        "Worker did not finish its ticket");
      if (status === "done") requireEvidence(check.worker === ticket.worker && reference(ticket.workspace) &&
        check.workspace === ticket.workspace && check.decision === "advance" && check.checks.length,
        "Missing or stale handoff check");
      ticket.status = status;
      ticket.views.push(board.map(t => t.status));
    }
  }
  // The original manual approval was first observed in the following snapshot.
  for (const ticket of batch) if (ticket.observedDuring) {
    const next = batch.find(t => t.key === ticket.observedDuring);
    requireEvidence(same(next?.deps, [ticket.id]), "Missing handoff snapshot");
    ticket.views[2] = next.views[0];
  }
}

function reviewBuild(build, used) {
  const approved = [];
  const claim = id => {
    requireEvidence(reference(id) && !used.has(id), "Each playtest needs fresh independent sessions");
    used.add(id);
  };
  for (const role of roles) {
    const vote = build[role];
    requireEvidence(vote?.role === role && vote.model === model && vote.sha === build.sha &&
      vote.version === build.name && Date.parse(vote.startedAt) >= Date.parse(build.capturedAt) &&
      Date.parse(vote.endedAt) > Date.parse(vote.startedAt), "Reviewer did not test this build");
    claim(vote.session);
    claim(vote.conversation);
    requireEvidence(vote.flights.length >= 4 && vote.flights.some(f => f.outcome === "bloom"),
      "Each reviewer needs four flights and a landing");
    for (const flight of vote.flights) {
      requireEvidence(flight.trustedLaunch === true && Number.isFinite(flight.observedSpeed) &&
        flight.observedSpeed > 0 && flight.decisions.length === 2 && ["bloom", "miss"].includes(flight.outcome) &&
        flight.intent && flight.inFlight && flight.shot, "Incomplete playtest");
      flight.decisions.forEach(claim);
    }
    requireEvidence(["revise", "approve"].includes(vote.verdict) && vote.summary &&
      Array.isArray(vote.changes), "Incomplete verdict");
    if (vote.verdict === "approve" && vote.changes.length === 0) approved.push(role);
  }
  requireEvidence(approved.length === roles.length || roles.some(r => build[r].verdict === "revise"),
    "Approval has unresolved changes");
  return approved;
}

// gate.mjs credits the smaller of simulation and browser time. Each of the six
// Split Blooms courses needs two deliveries per hop. No time from retries.
export function measure(build) {
  const c = build.campaign;
  const elapsed = Date.parse(c?.endedAt) - Date.parse(c?.startedAt);
  requireEvidence(c && c.sha === build.sha && c.speed === 1 && c.method === "playwright-real-time" &&
    c.errors === 0 && c.allTrusted === true && Date.parse(c.startedAt) >= Date.parse(build.capturedAt),
    "A complete real-time campaign must match the approved build");
  const courses = 30;
  let activeMs = 0, flights = 0, last = 0;
  for (let course = 0; course < courses; course++) {
    const branches = course >= 18 && course < 24 ? 2 : 1;
    for (let hop = 0; hop < 6; hop++) for (let branch = 0; branch < branches; branch++) {
      const row = c.flights[flights++];
      requireEvidence(same(row?.slice(0, 3), [course, hop, branch]), "Incomplete or repeated delivery");
      const [, , , start, end, ms] = row;
      requireEvidence([start, end, ms].every(Number.isFinite) && start >= last && end > start &&
        end <= elapsed + 100 && ms > 0 && ms <= 13010 && ms <= end - start + 125, "Invalid flight clock");
      last = end;
      activeMs += Math.floor(Math.min(ms, end - start));
    }
  }
  requireEvidence(c.flights.length === flights && c.launches === flights && activeMs <= elapsed + 100,
    "Incomplete timing evidence");
  return {courses, flights, activeMs, passed:activeMs >= limits.minMs};
}

// Like the host's empty allowlist, only an independent title study could
// supply a lower bound. No scenario or value in a game packet can certify one.
const auditedStudies = new Map();
function supportsReach(reach, sha) {
  const study = auditedStudies.get(sha);
  return reach?.goal === limits.players && reach.horizonMonths === limits.months &&
    !!study && study.id === reach.titleEvidence && study.lowerBound >= limits.players;
}

// This is the supervisor's actual policy. The voting exercise below never
// feeds into routing. Invalid evidence stops the run instead of spending a job.
function route(build, number, used, reach, maxBuilds) {
  const approved = reviewBuild(build, used);
  const both = approved.length === roles.length;
  const timing = both && number > 1 ? measure(build) : null;
  const blocked = [];
  if (!both) blocked.push("reviews");
  if (!timing?.passed) blocked.push("duration");
  if (!supportsReach(reach, build.sha)) blocked.push("reach");
  const result = {approved, timing, blocked};
  if (!blocked.length) return {...result, action:"release"};
  if (same(blocked, ["reach"])) return {...result, action:"hold"};
  requireEvidence(number < maxBuilds, "Build budget exhausted. Release stays blocked");
  return {...result, action:"revise", reason:!both ? "reviews" : number === 1 ? "prototype" : "duration",
    request:{key:"revision-" + build.name, basedOn:build.sha, reviewIds:roles.map(r => build[r].conversation)}};
}

export function supervise(run, maxBuilds = limits.maxBuilds) {
  requireEvidence(Number.isInteger(maxBuilds) && maxBuilds >= 2 && maxBuilds <= 12, "Invalid build budget");
  const tickets = [], builds = [], stages = [], used = new Set();
  function record(kind, id = kind) {
    stages.push({kind, id, count:tickets.length, build:builds.at(-1)});
  }
  record("pitch");
  admitPitch(run.pitch);
  record("review");
  const initial = run.tickets.slice(0, plan.length);
  requireEvidence(same(initial.map(t => t.key), plan), "Missing initial Board work");
  dispatch(tickets, initial);
  record("board");
  for (const build of run.builds) {
    const number = builds.length + 1;
    requireEvidence(build.name === "v" + number && reference(build.sha) && builds.at(-1)?.sha !== build.sha &&
      Date.parse(build.capturedAt) >= Date.parse(run.pitch.endedAt) &&
      same(build.workers, tickets.map(t => t.worker)), "Stale or incomplete Board build");
    const decision = route(build, number, used, run.reach, maxBuilds);
    builds.push({...build, number, decision});
    record("test", build.name);
    if (decision.action !== "revise") {
      requireEvidence(tickets.length === run.tickets.length && builds.length === run.builds.length,
        "Unexpected work after the decision");
      record("decision");
      return {...run, tickets, builds, stages, decision};
    }
    const job = run.tickets[tickets.length];
    const request = decision.request;
    requireEvidence(job?.key === request.key && job.basedOn === request.basedOn &&
      same(job.reviewIds, request.reviewIds), "Revision must link this build and both reviews");
    dispatch(tickets, [job]);
    record("ticket", "ticket-" + tickets.length);
  }
  throw new Error("Missing fresh playtests after a revision");
}

export function votePasses(build, rule) {
  const votes = build.decision.approved;
  return rule === "both" ? roles.every(r => votes.includes(r)) : votes.includes(rule);
}
