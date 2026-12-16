import test from 'node:test'
import assert from 'node:assert/strict'
import { captureRoute, replayRoute } from '../scripts/routes.mjs'

const first = { course: 18, hop: 0, branch: 0 }
const second = { ...first, branch: 1, shortcut: true }
const leg = { goal: { x: 90, y: 1, r: 4 }, shortcut: { x: 85, y: 2, r: 4 } }

test('a timed Split Blooms delivery records and replays its selected goal', () => {
  const logged = captureRoute(second, { ...second }, { ...second })
  assert.deepEqual(logged, { shortcut: true })
  const chosen = replayRoute(leg, { ...second, ...logged }, first)
  assert.deepEqual(chosen.goal, leg.shortcut)
  assert.equal(leg.goal.x, 90)
  const long = { ...second, shortcut: false }
  assert.deepEqual(captureRoute(long, long, long), { shortcut: false })
  assert.equal(replayRoute(leg, long, first), leg)
  assert.deepEqual(captureRoute(first, first, first), {})
  assert.equal(replayRoute(leg, first), leg)
})

test('inconsistent or unavailable routes stop recording or replay', () => {
  assert.throws(() => captureRoute(second, second, { ...second, shortcut: false }))
  assert.throws(() => captureRoute(second, first, second))
  const illegal = { ...first, shortcut: true }
  assert.throws(() => captureRoute(illegal, illegal, illegal))
  assert.throws(() => captureRoute(...Array(3).fill({ shortcut: 'true' })))
  assert.throws(() => replayRoute(leg, { ...second, shortcut: 1 }, first))
  assert.throws(() => replayRoute(leg, second))
  assert.throws(() => replayRoute(leg, second, { ...first, hop: 2 }))
  assert.throws(() => replayRoute(leg, { ...first, shortcut: true }, first))
  assert.throws(() => replayRoute({ goal: leg.goal }, second, first))
  assert.throws(() => replayRoute(leg, { ...second, course: 17 }, { ...first, course: 17 }))
})
