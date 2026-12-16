import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { performance } from 'node:perf_hooks'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { loadVersion } from './versions.mjs'
import { checkDuration, campaignOrder } from './gate.mjs'
import { play } from './controller.mjs'
import { dialLock } from './dial.mjs'
import { captureRoute } from './routes.mjs'
import { sha, state, write } from './common.mjs'

const rounded = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d
const now = () => new Date().toISOString()

// A game may recompute power on keyup. Never store an almost-full reading
// as the initial condition for a different launch, or round it up for replay.
export function timedLaunch(held, released) {
  if (
    held.phase !== 'aim' ||
    released.phase !== 'flying' ||
    held.charge !== 1 ||
    released.charge !== held.charge ||
    !Number.isFinite(held.angle) ||
    released.angle !== held.angle
  )
    throw Error('Timed launch changed across release or did not reach full power')
  return { angle: released.angle, power: released.charge }
}

export async function timeCampaign(name, limit = campaignOrder.length) {
  const { ev, dir, build } = loadVersion(name)
  const demo = limit !== campaignOrder.length
  const destination = join(ev, 'duration.json')
  if (!demo && (existsSync(destination) || existsSync(join(ev, 'release.json'))))
    throw Error('This candidate is already measured or sealed')
  const scratch = join(state, 'timing-' + name + (demo ? '-smoke' : ''))
  mkdirSync(scratch, { recursive: true })
  const c = await play(dir, { viewport: { width: 960, height: 540 } })
  const beginning = performance.now()
  const clock = () => Math.round(performance.now() - beginning)
  const record = {
    method: 'playwright-real-time',
    speed: 1,
    sha256: build.sha256,
    ...c.info,
    startedAt: now(),
    flights: [],
    photos: [],
    browserErrors: c.errors
  }
  try {
    await c.enter()
    for (let i = 0; i < limit; i++) {
      const { course, hop, branch } = campaignOrder[i]
      const t = await dialLock(c)
      if (t.course !== course || t.hop !== hop || (t.branch ?? 0) !== branch)
        throw Error('Unexpected game progression · ' + JSON.stringify([t.course, t.hop]))
      const charged = await c.hold()
      const releaseMs = clock()
      await c.release()
      const samples = []
      let s = await c.telemetry(),
        captured = false
      const launch = timedLaunch(charged, s)
      while (s.phase === 'flying') {
        if (s.t > 0 && (!samples.length || s.t * 1000 >= samples.at(-1)[0] + 400)) {
          samples.push([
            Math.round(s.t * 1000),
            rounded(s.position.x),
            rounded(s.position.y),
            rounded(s.speed)
          ])
        }
        if (course % 6 === 0 && hop === 0 && !branch && !captured && s.t >= 3.8) {
          captured = true
          const bytes = await c.page.screenshot({ type: 'jpeg', quality: 81 })
          const path = 'timed-' + String(course + 1).padStart(2, '0') + '.jpg'
          writeFileSync(join(scratch, path), bytes)
          record.photos.push({ course, hop, path, sha256: sha(bytes) })
        }
        if (clock() - releaseMs > 45000) throw Error('Flight stalled')
        await c.page.waitForTimeout(140)
        s = await c.telemetry()
      }
      const finishMs = clock()
      if (s.phase !== 'bloom')
        throw Error(
          'Flight did not reach a blossom · ' +
            JSON.stringify({ course, hop, phase: s.phase, angle: charged.angle, events: s.events })
        )
      const controls = await c.inputs()
      const key = controls.at(-1)
      const flight = {
        course,
        hop,
        garden: t.garden,
        title: t.title,
        branch: t.branch ?? 0,
        ...captureRoute(t, charged, s),
        ...launch,
        releaseMs,
        finishMs,
        flightMs: Math.round(s.t * 1000),
        outcome: s.phase,
        trustedLaunch: key?.type === 'keyup' && key.key === 'Space' && key.trusted === true,
        pauses: controls.filter((e) => e.key === 'KeyP' && e.type === 'keydown').length,
        peak: Math.max(...samples.map((row) => row[3])),
        events: s.events.map((e) => [e.type, Math.round(e.t * 1000)]),
        samples
      }
      // Check the completed flight before advancing to another delivery.
      if (flight.flightMs > 13_010)
        throw Error('Timed flight ' + (i + 1) + ' exceeds 13010 ms: ' + flight.flightMs)
      record.flights.push(flight)
      if (!flight.trustedLaunch || flight.pauses || c.errors.length)
        throw Error('Untrusted launch, pause, or browser error')
      if (i % 6 === 5 || demo || i === 0)
        console.log(
          now(),
          i + 1,
          'flights ·',
          t.title,
          Math.round(record.flights.reduce((sum, f) => sum + f.flightMs, 0) / 1000),
          'active seconds'
        )
      if (i % 6 === 5) write(join(scratch, 'progress.json'), record)
      if (i < limit - 1) await c.enter()
    }
    record.endedAt = now()
    const inputs = await c.inputs()
    record.controls = {
      events: inputs.length,
      allTrusted: inputs.every((e) => e.trusted === true),
      launches: inputs.filter((e) => e.type === 'keyup' && e.key === 'Space').length,
      digest: sha(JSON.stringify(inputs))
    }
    write(join(scratch, 'measured.json'), record)
    if (demo) return record
    const checked = checkDuration(record, build)
    // Archive a valid but short playthrough, so a failed duration gate can
    // open a revision ticket. An invalid recording needs operator attention.
    if (!checked.passed && checked.flights !== campaignOrder.length) throw Error(checked.reason)
    if (!record.controls.allTrusted || record.controls.launches !== campaignOrder.length)
      throw Error('Incomplete browser input evidence')
    if (loadVersion(name).build.sha256 !== record.sha256) throw Error('Changed build')
    for (const f of record.photos) renameSync(join(scratch, f.path), join(ev, f.path))
    writeFileSync(join(ev, 'controls.json.gz'), gzipSync(JSON.stringify(inputs), { level: 9 }))
    write(destination, record)
    console.log(checked)
    return record
  } finally {
    await c.close()
  }
}
if (process.argv[1]?.endsWith('/timing.mjs'))
  await timeCampaign(process.argv[2], Number(process.argv[3] || campaignOrder.length))
