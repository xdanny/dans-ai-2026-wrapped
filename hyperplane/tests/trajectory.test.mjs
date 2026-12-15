import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read, root } from '../scripts/common.mjs'
import { trajectory, independentEngine } from '../studio/flight.mjs'
import { checkDuration } from '../scripts/gate.mjs'

const run = read(join(root, 'evidence/v3/duration.json'))
const build = read(join(root, 'evidence/v3/build.json'))
test('all 216 interactive flight traces reach their recorded observations and landings', () => {
  let total = 0
  for (const flight of run.flights) {
    const { path, observations } = trajectory(flight)
    assert.equal(Math.round(path.at(-1).t * 1000), flight.flightMs)
    assert.equal(observations.length, flight.samples.length)
    total += observations.length
  }
  assert.equal(run.flights.length, 216)
  assert.equal(total, 4321)
  assert.equal(checkDuration(run, build).activeMs, 2_089_912)
})
test('an edited sample or finish time stops the interactive trace', () => {
  const flight = structuredClone(run.flights[0])
  flight.samples[1][1] += 1
  assert.throws(() => trajectory(flight), /observation/)
  const later = structuredClone(run.flights[1])
  later.flightMs += 50
  assert.throws(() => trajectory(later), /landing/)
})

test('all 216 flights on the clean installation use its own course data and physics', async () => {
  const dir = join(root, 'evidence/reproduction/evidence/v3')
  const campaign = read(join(dir, 'duration.json'))
  const secondary = read(join(dir, 'build.json'))
  const engine = await independentEngine()
  assert.notEqual(secondary.sha256, build.sha256)
  assert.equal(checkDuration(campaign, secondary).passed, true)
  assert.equal(campaign.flights.length, 216)
  for (const f of campaign.flights) {
    const { path, observations } = trajectory(f, engine)
    assert.equal(Math.round(path.at(-1).t * 1000), f.flightMs)
    assert.equal(observations.length, f.samples.length)
  }
  assert.throws(() => trajectory(campaign.flights[0]), /Different course/)
  assert.throws(() => trajectory(run.flights[0], engine), /Different course/)
})
