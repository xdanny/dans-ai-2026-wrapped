import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha } from './common.mjs'

// Check the complete, separately compressed DOM event stream. No JS in the
// reviewed game is imported by the host. This certifies a supervised recording,
// not the identity of a human player or the authenticity of arbitrary uploads.
export function validateInputs(data, record) {
  const events = JSON.parse(data)
  if (
    sha(data) !== record.controls.digest ||
    !Array.isArray(events) ||
    events.length !== record.controls.events ||
    events.some((e) => e.trusted !== true || !Number.isSafeInteger(e.ms) || e.ms < 0)
  )
    throw Error('Control record changed or is incomplete')
  if (events.length % 2) throw Error('Incomplete key event')
  let flight = 0,
    last = 0,
    entered = false
  const offset = events[0]?.ms
  for (let i = 0; i < events.length; i += 2) {
    const a = events[i],
      b = events[i + 1]
    if (
      a.type !== 'keydown' ||
      b.type !== 'keyup' ||
      a.key !== b.key ||
      a.ms < last ||
      a.ms > b.ms ||
      !['Enter', 'ArrowLeft', 'ArrowRight', 'Space'].includes(a.key)
    )
      throw Error('Unexpected timed action')
    last = b.ms
    if (a.key === 'Enter') {
      if (entered) throw Error('Double advance')
      entered = true
    } else if (!entered) throw Error('Missing course advance')
    else if (a.key === 'Space') {
      const point = record.flights[flight++]
      if (!point || Math.abs(b.ms - offset - point.releaseMs) > 1650 || b.ms - a.ms < 450)
        throw Error('Browser and host launch times disagree')
      entered = false
    }
  }
  if (entered || flight !== record.controls.launches || flight !== record.flights.length)
    throw Error('Unmatched controls and flights')
  return events.length
}
export function readControls(dir, record) {
  return validateInputs(
    gunzipSync(readFileSync(join(dir, 'controls.json.gz')), { maxOutputLength: 8_000_000 }),
    record
  )
}

// Each reviewer first aims and launches, pauses once for an image-led
// decision, then resumes and may steer or tap for the bonus. The event order
// in this independent audit must agree with the reported choice.
export function validateTrial(trial) {
  const { inputs, controls, frames } = trial
  const down = new Set(),
    presses = []
  let time = 0
  for (const event of inputs) {
    const { type, key, ms, trusted } = event
    if (
      trusted !== true ||
      !Number.isSafeInteger(ms) ||
      ms < time ||
      !['ArrowLeft', 'ArrowRight', 'Space', 'KeyP'].includes(key)
    )
      throw Error('Invalid playtest input')
    time = ms
    if (type === 'keydown' && !down.has(key)) down.add(key)
    else if (type === 'keyup' && down.delete(key)) presses.push(key)
    else throw Error('Unpaired playtest input')
  }
  const launch = presses.indexOf('Space')
  const actions = ['Space', 'KeyP', 'KeyP']
  if (controls.steer !== 'coast') actions.push(controls.steer)
  if (controls.tapped) actions.push('Space')
  if (
    down.size ||
    launch < 0 ||
    presses.slice(0, launch).some((k) => !k.startsWith('Arrow')) ||
    presses.slice(launch).join(',') !== actions.join(',')
  )
    throw Error('Recorded playtest controls differ from the selected action')
  if (
    frames[0].phase !== 'aim' ||
    frames[0].course !== trial.course ||
    frames[0].hop !== trial.hop ||
    !frames.some((f) => f.phase === 'flying' && f.speed > 0) ||
    frames.at(-1).phase !== trial.outcome
  )
    throw Error('Playtest images do not describe the reported flight')
  if (Object.hasOwn(trial, 'recovery')) {
    const view = trial.recovery
    if (
      trial.outcome !== 'miss' ||
      view?.phase !== 'aim' ||
      view.course !== trial.course ||
      view.hop !== trial.hop ||
      view.branch !== frames[0].branch ||
      !/-recovery[.]jpg$/.test(view.path)
    )
      throw Error('Retry view does not match the missed flight')
  }
  return inputs.length
}

// Historical trials end at the outcome. New miss records also keep a separate,
// hash-checked view after the automatic reset, without replacing the miss.
export function reviewFrames(review) {
  return [
    review.title,
    ...review.trials.flatMap((t) => (t.recovery ? [...t.frames, t.recovery] : t.frames))
  ]
}
