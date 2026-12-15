import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { replayRoute } from './routes.mjs'

// Offline cross-check only. Run after validating the shipped source manifest.
// The acceptance program in guard.mjs never imports candidate code.
export async function replayPhysics(dir, flights) {
  const { launch, advance } = await import(pathToFileURL(join(dir, 'physics.mjs')))
  const { makeLeg } = await import(pathToFileURL(join(dir, 'courses.mjs')))
  let readings = 0
  for (const [index, f] of flights.entries()) {
    const leg = replayRoute(makeLeg(f.course, f.hop, f.branch), f, flights[index - 1])
    assert.equal(f.title, leg.title)
    assert.equal(f.garden, leg.garden)
    const s = launch(leg, f.angle, f.power)
    let steps = 0
    for (const [ms, x, y, speed] of f.samples) {
      const tick = Math.round((ms * 120) / 1000)
      advance(leg, s, 0, (tick - steps) / 120)
      steps = tick
      assert.equal(Math.round(s.t * 1000), ms)
      const error = Math.max(
        Math.abs(x - s.x),
        Math.abs(y - s.y),
        Math.abs(speed - Math.hypot(s.vx, s.vy))
      )
      assert.ok(
        error < 0.00051,
        'Flight ' + (index + 1) + ' moved off the recorded trajectory at ' + ms + ' ms'
      )
      readings++
    }
    advance(leg, s, 0, 13)
    assert.equal(s.status, 'bloom')
    assert.equal(Math.round(s.t * 1000), f.flightMs)
    // The renderer also emits frame-dependent bonus window events. Only the
    // physics engine is replayed here, with every assist, turn and collision.
    assert.deepEqual(
      s.events.map((e) => [e.type, Math.round(e.t * 1000)]),
      f.events.filter((e) => !e[0].startsWith('harvest'))
    )
  }
  return readings
}
