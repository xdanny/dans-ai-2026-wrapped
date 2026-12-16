import assert from 'node:assert/strict'
import test from 'node:test'
import { dialLock } from '../scripts/dial.mjs'

// A test dial has only the same angle, arrows and green light that a player sees.
function dial(start, ranges, center, left = 1) {
  let angle = start
  const keys = []
  return {
    keys,
    async telemetry() {
      const lock = ranges.some(([low, high]) => angle >= low && angle <= high)
      const direction = (center - angle) * left > 0 ? 'left' : 'right'
      return { phase: 'aim', angle, lock, launchHint: lock ? 'hold' : direction }
    },
    async press(key) {
      assert.ok(['ArrowLeft', 'ArrowRight'].includes(key))
      keys.push(key)
      angle = Math.max(-65, Math.min(65, angle + (key === 'ArrowLeft' ? left : -left)))
    }
  }
}

test('the timed dial leaves a ready opening alone and uses only one-degree arrow taps', async () => {
  const opening = dial(0, [[-2, 2]], 0)
  assert.equal((await dialLock(opening)).angle, 0)
  assert.deepEqual(opening.keys, [])
  const inverse = dial(-7, [[-4, -2]], -3, -1)
  assert.equal((await dialLock(inverse)).angle, -3)
  assert.deepEqual(inverse.keys, [...Array(6).fill('ArrowRight'), 'ArrowLeft', 'ArrowLeft'])
  assert.equal((await dialLock(dial(60, [[63, 65]], 64))).angle, 64)
})

test('the timed dial skips a peripheral green band when both adjacent arrows point onward', async () => {
  const a = dial(14, [[1, 3], [8, 10]], 2)
  assert.equal((await dialLock(a)).angle, 2)
  assert.equal(a.keys.length, 16)
  const b = dial(-14, [[-10, -8], [-3, -1]], -2)
  assert.equal((await dialLock(b)).angle, -2)
  assert.equal(b.keys.length, 16)
})

test('missing, contradictory or stuck aim cues cannot start a timed flight', async () => {
  await assert.rejects(dialLock(dial(0, [], 3)), /aim/i)
  const stuck = dial(1, [[3, 5]], 4)
  stuck.press = async () => {}
  await assert.rejects(dialLock(stuck), /aim/i)
  await assert.rejects(
    dialLock({ telemetry: async () => ({ phase: 'aim', angle: 5, lock: false, launchHint: 'hold' }) }),
    /aim/i
  )
})
