import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  checkDuration,
  needsMoreFlight,
  checkReach,
  checkReviews,
  evaluate,
  gardens,
  campaignOrder
} from '../scripts/gate.mjs'
import { conceptApproved, model, root, sha, read } from '../scripts/common.mjs'
import { project, sensitivities, GOAL } from '../studio/reach.mjs'

// Synthetic boundary data only. No fixtures from this file enter the recorded runs.
const date = (ms) => new Date(Date.UTC(2026, 1, 1) + ms).toISOString()
const hash = sha('test build')
const build = {
  name: 'v2',
  sha256: hash,
  capturedAt: date(0),
  ticketRunIds: [0, 1, 2, 3].map((i) => 'fixture-ticket-' + i)
}
const concept = () => ({
  model,
  runtime: 'codex-sdk',
  workflow: 'node-workflow',
  state: 'passed',
  phase: 'passed',
  passed: true,
  endedAt: date(-120000),
  nodes: ['pitch', 'designer', 'gamer'].map((id) => ({
    id,
    phase: 'passed',
    document: { path: id + '.md', sha256: sha(id) },
    conversation: sha(id),
    findings: ['CONFIRMED — fixture']
  }))
})
const reviews = () =>
  ['designer', 'gamer'].map((role) => ({
    role,
    model,
    session: sha(role + 'browser'),
    sha256: hash,
    version: 'v2',
    startedAt: date(0),
    endedAt: date(300000),
    conversation: sha(role + 'verdict'),
    verdict: 'approve',
    summary: 'Long enough summary.',
    limits: 'Synthetic test only.',
    visualEvidence: 'Visual sample.',
    telemetryEvidence: 'Numeric sample.',
    changes: [],
    trials: [1, 2, 3, 4].map((n) => ({
      observation: 'Sample observation.',
      intent: 'Sample intention.',
      outcome: 'bloom',
      inputs: ['keydown', 'keyup'].map((type) => ({ type, key: 'Space', trusted: true })),
      conversation: sha(role + n),
      steerConversation: sha('steer' + role + n),
      inFlight: 'Test observations.',
      frames: ['aim', 'flying', 'bloom'].map((phase, k) => ({
        path: 'test.jpg',
        sha256: sha(role + n + 'frame' + k),
        phase,
        speed: 3,
        t: 1 + k
      }))
    }))
  }))
function flight(i) {
  const flightMs = i % 9 < 5 ? 5556 : 5555
  return {
    ...campaignOrder[i],
    garden: gardens[Math.floor(campaignOrder[i].course / 6)],
    releaseMs: 8000 * i,
    finishMs: 8000 * i + 7000,
    flightMs,
    angle: 3,
    power: 1,
    pauses: 0,
    trustedLaunch: true,
    outcome: 'bloom',
    samples: Array.from({ length: 6 }, (_, j) => [(j + 1) * 900, i + j + 2, j, 8])
  }
}
const campaign = () => ({
  sha256: hash,
  method: 'playwright-real-time',
  browser: 'Chromium test',
  speed: 1,
  startedAt: date(0),
  endedAt: date(1800000),
  controls: { allTrusted: true, launches: 216, digest: sha('fixture inputs') },
  browserErrors: [],
  flights: Array.from({ length: 216 }, (_, i) => flight(i))
})
const reach = () => read(join(root, 'workflow/reach.json'))
const packet = () => ({
  schema: 1,
  build,
  concept: concept(),
  reviews: reviews(),
  campaign: campaign(),
  reach: reach()
})

test('concept needs two distinct, clean model checks before implementation', () => {
  const c = concept()
  assert.equal(conceptApproved(c), true)
  for (const mutate of [
    (c) => c.nodes.pop(),
    (c) => (c.nodes[2].conversation = c.nodes[1].conversation),
    (c) => (c.nodes[1].phase = 'failed'),
    (c) => c.nodes[2].findings.push('FAIL — omitted'),
    (c) => (c.passed = false),
    (c) => (c.model = 'something else')
  ]) {
    const b = concept()
    mutate(b)
    assert.equal(conceptApproved(b), false)
  }
})
test('both reviewers must play, approve the same candidate and request no unresolved changes', () => {
  assert.equal(checkReviews(reviews(), build).passed, true)
  for (const mutate of [
    (r) => r.pop(),
    (r) => (r[0].verdict = 'revise'),
    (r) => r[0].changes.push('please fix'),
    (r) => (r[0].sha256 = sha('old build')),
    (r) => (r[0].version = 'v1'),
    (r) => (r[0].session = r[1].session),
    (r) => (r[0].conversation = r[1].conversation),
    (r) => (r[0].role = 'gamer'),
    (r) => (r[0].trials[0].frames = []),
    (r) => r[1].trials.pop(),
    (r) => (r[1].telemetryEvidence = ''),
    (r) => r[1].trials[1].inputs.pop(),
    (r) => (r[1].trials[1].inputs[0].trusted = false),
    (r) => (r[0].trials[0].observation = ''),
    (r) => (r[1].trials = [])
  ]) {
    const b = reviews()
    mutate(b)
    assert.equal(checkReviews(b, build).passed, false)
  }
})
test('20 minutes is inclusive and credits the lower clock per launch', () => {
  const c = campaign()
  assert.equal(checkDuration(c, build).activeMs, 1_200_000)
  assert.equal(needsMoreFlight(checkDuration(c, build)), false)
  assert.equal(checkDuration(c, build).passed, true)
  c.flights[0].finishMs = 5555
  assert.equal(checkDuration(c, build).activeMs, 1_199_999)
  assert.equal(needsMoreFlight(checkDuration(c, build)), true)
  assert.equal(checkDuration(c, build).passed, false)
})
test('no padding via skips, replay, clock changes, unsuccessful flights, pauses or missing motion', () => {
  for (const mutate of [
    (c) => (c.sha256 = sha('different')),
    (c) => (c.speed = 2),
    (c) => c.flights.pop(),
    (c) => (c.flights[3] = c.flights[2]),
    (c) => (c.flights[1].samples = c.flights[2].samples),
    (c) => (c.flights[3].outcome = 'miss'),
    (c) => (c.flights[0].pauses = 1),
    (c) => (c.flights[3].releaseMs = 10),
    (c) => (c.flights[2].trustedLaunch = false),
    (c) => (c.flights[0].flightMs = Infinity),
    (c) => (c.flights[0].samples[1][1] = NaN),
    (c) => (c.flights[4].flightMs = 9500),
    (c) => c.controls.launches--,
    (c) => (c.controls.allTrusted = false),
    (c) => (c.flights[109].branch = 0),
    (c) => (c.flights[5].samples = []),
    (c) => (c.flights[1].garden = 'Seedbed'),
    (c) => (c.endedAt = date(10)),
    (c) => (c.browserErrors = ['test'])
  ]) {
    const b = campaign()
    mutate(b)
    assert.equal(checkDuration(b, build).passed, false)
  }
})
test('invalid evidence never creates a ticket for more flight time', () => {
  for (const timing of [
    undefined, checkDuration(null, build),
    { flights: 215, activeMs: 1_000_000, passed: false },
    { flights: 216, activeMs: 1_200_000, passed: false },
    { flights: 216, activeMs: 0, passed: false },
    { flights: 216, activeMs: NaN, passed: true }
  ]) assert.throws(() => needsMoreFlight(timing), /invalid campaign/)
  const invalid = reviews()
  invalid[0].verdict = 'revise'
  invalid[0].session = invalid[1].session
  assert.equal(checkReviews(invalid, build).invalid, true)
  assert.equal(checkReviews(reviews(), build).invalid, undefined)
})
test('new players are counted once. All four breakout sensitivities miss', () => {
  const r = reach(),
    [zero, small, base, up] = r.scenarios
  assert.equal(project(1e8, zero).unique, 0)
  assert.equal(project(1e8, small).unique, 33344)
  assert.equal(project(1e8, base).unique, 1035125)
  assert.equal(project(1e8, up).unique, 20800000)
  assert.equal(project(1e8, { ...up, newShare: 0 }).unique, 3200000)
  assert.ok(sensitivities(1e8, up).every((s) => s.unique < GOAL))
  for (const click of [NaN, -0.1, 1.1, '0.5', null])
    assert.throws(() => project(1e8, { ...base, click }))
})
test('marketing scale, a large upside and self-certified numbers cannot open the gate', () => {
  const r = reach()
  assert.equal(checkReach(r, hash).passed, false)
  r.titleEvidence = { verified: true, players: 1e10 }
  assert.equal(checkReach(r, hash).passed, false)
  assert.deepEqual(evaluate(packet()).blocked, ['reach'])
})
test('synthetic audited study checks build binding, lower case and a separate trust list', () => {
  const r = reach()
  const t = (r.titleEvidence = {
    sha256: hash,
    reviewedAt: date(0),
    distinctPeopleMethod: 'Synthetic fixture method',
    reviewer: 'Synthetic test reviewer',
    documents: { distribution: sha('a'), funnel: sha('b'), deduplication: sha('c') },
    audienceFloor: 1e8,
    sample: 1000,
    lowerBounds: r.scenarios[3]
  })
  const trust = () => new Set([sha(JSON.stringify(t))])
  assert.equal(checkReach(r, hash, trust()).passed, true)
  assert.equal(checkReach(r, hash).passed, false)
  assert.equal(checkReach(r, sha('wrong'), trust()).passed, false)
  t.lowerBounds = r.scenarios[2]
  assert.equal(checkReach(r, hash, trust()).passed, false)
  t.lowerBounds = { ...r.scenarios[3], exposure: (GOAL - 0.3) / (1e8 * 0.16 * 0.8 * 6.5) }
  assert.equal(checkReach(r, hash, trust()).passed, false)
})
test('invalid packages and absent evidence always block', () => {
  for (const x of [null, undefined, {}, [], { schema: 1, build }])
    assert.equal(evaluate(x).passed, false)
  for (const key of ['build', 'concept', 'reviews', 'campaign', 'reach']) {
    const p = packet()
    delete p[key]
    assert.equal(evaluate(p).passed, false)
  }
})
