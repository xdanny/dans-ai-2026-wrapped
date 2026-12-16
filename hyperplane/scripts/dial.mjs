// Timed pilot only. A green angle can be a separate, glancing approach.
// Seek a band with arrows pointing in from both sides, then use its midpoint.
// Only read the dial. No course data, flight times or practice launches.
export async function dialLock({ telemetry, press }) {
  const cue = async () => {
    const t = await telemetry()
    if (
      t.phase !== 'aim' ||
      !Number.isInteger(t.angle) ||
      Math.abs(t.angle) > 65 ||
      typeof t.lock !== 'boolean' ||
      (t.lock ? t.launchHint !== 'hold' : !['left', 'right'].includes(t.launchHint))
    )
      throw Error('Invalid timed aim cue')
    return t
  }
  let t = await cue()
  if (t.lock) return t
  const forward = t.launchHint
  const back = forward === 'left' ? 'right' : 'left'
  const tap = async (direction) => {
    const before = t.angle
    await press(direction === 'left' ? 'ArrowLeft' : 'ArrowRight')
    t = await cue()
    if (Math.abs(t.angle - before) !== 1) throw Error('Aim tap did not move one degree')
  }
  const seen = new Set([t.angle])
  let first, last
  while (true) {
    await tap(forward)
    if (seen.has(t.angle)) throw Error('Aim cue repeated a position')
    seen.add(t.angle)
    if (t.lock) {
      first ??= t.angle
      last = t.angle
      if (Math.abs(t.angle) === 65) break
    } else if (t.launchHint === forward) {
      first = last = undefined
    } else {
      if (first === undefined) throw Error('Aim arrows disagree without a capture')
      break
    }
  }
  const target = Math.round((first + last) / 2)
  while (t.angle !== target) {
    const distance = Math.abs(t.angle - target)
    await tap(back)
    if (!t.lock || Math.abs(t.angle - target) >= distance)
      throw Error('Aim lock changed while centering the dial')
  }
  return t
}
