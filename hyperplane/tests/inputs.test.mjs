import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { sha, read, root } from '../scripts/common.mjs'
import { validateInputs, validateTrial } from '../scripts/inputs.mjs'

const sample = () =>
  ['Enter', 'ArrowLeft', 'Space'].flatMap((key, i) =>
    ['keydown', 'keyup'].map((type, j) => ({
      key,
      type,
      ms: i * 200 + j * (i === 2 ? 600 : 10),
      trusted: true
    }))
  )
const record = (events) => ({
  controls: { digest: sha(JSON.stringify(events)), events: events.length, launches: 1 },
  flights: [{ releaseMs: 1000 }]
})
test('browser recording must include every trusted, complete and correctly timed launch', () => {
  const events = sample()
  assert.equal(validateInputs(JSON.stringify(events), record(events)), 6)
  assert.throws(() =>
    validateInputs(JSON.stringify(events).replace('Left', 'Right'), record(events))
  )
  for (const mutate of [
    (s) => s.pop(),
    (s) => (s[1].trusted = false),
    (s) => (s[1].trusted = 'true'),
    (s) => (s[2].ms = -1),
    (s) => (s[3].ms = 1),
    (s) => (s[5].ms = 8000),
    (s) => (s[5].key = 'Enter'),
    (s) => s.splice(0, 2),
    (s) => s.splice(-2),
    (s) => (s[2].key = s[3].key = 'KeyP')
  ]) {
    const b = sample()
    mutate(b)
    assert.throws(() => validateInputs(JSON.stringify(b), record(b)))
  }
})

test('playtest report must agree with recorded keyboard actions and flight phases', () => {
  const flights = read(join(root, 'evidence/v3/gamer.json')).trials
  for (const trial of flights) assert.equal(validateTrial(trial), trial.inputs.length)
  const example = flights.find((trial) => trial.controls.tapped && trial.controls.steer !== 'coast')
  assert.ok(example)
  for (const mutate of [
    (s) => (s.controls.tapped = false),
    (s) => (s.controls.steer = 'coast'),
    (s) => s.inputs.pop(),
    (s) => (s.inputs[0].trusted = false),
    (s) => (s.inputs[1].ms = -1),
    (s) => (s.frames[0].phase = 'paused'),
    (s) => s.frames.pop(),
    (s) => (s.inputs = s.inputs.filter((e) => e.key !== 'KeyP'))
  ]) {
    const changed = structuredClone(example)
    mutate(changed)
    assert.throws(() => validateTrial(changed))
  }
})
