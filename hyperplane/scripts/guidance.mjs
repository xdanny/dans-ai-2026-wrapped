import { join } from 'node:path'
import { play } from './controller.mjs'
import { read, root, write } from './common.mjs'
import { conflictingCues } from './cues.mjs'
import { versionHash } from './verify.mjs'

const name = process.argv[2]
if (!['v2', 'v3'].includes(name)) throw Error('Use v2 or v3')
const build = read(join(root, 'evidence', name, 'build.json'))
if (versionHash(root, name, 'v3') !== build.sha256) throw Error('Different game source')
const game = join(root, 'game')
const dir = name === 'v3' ? game : join(root, 'evidence', name, 'source')
const c = await play(dir, { viewport: { width: 1152, height: 648 }, shared: game })
const samples = []
try {
  await c.enter()
  // Observe presented frames without overriding the game's inputs or clock.
  // Read only from the same UI visible to the keyboard player.
  await c.page.evaluate(() => {
    const list = []
    let last = ''
    function observe() {
      const t = window.flightTelemetry()
      if (t.phase === 'aim' && document.querySelector('#left')) {
        const label = document.querySelector('#helper').textContent
        const colors = ['left', 'right'].map((id) => {
          const style = getComputedStyle(document.getElementById(id))
          return { text: style.color, background: style.backgroundColor }
        })
        const key = JSON.stringify([t.course, t.angle, label, ...colors])
        if (key !== last) {
          list.push({
            ms: Math.round(performance.now()),
            course: t.course + 1,
            angle: t.angle,
            hint: t.launchHint,
            label,
            colors
          })
          last = key
        }
      } else last = ''
      requestAnimationFrame(observe)
    }
    Object.defineProperty(window, '__labCues', { value: () => list.slice() })
    requestAnimationFrame(observe)
  })
  for (const n of [20, 25, 20, 25, 20, 25]) {
    await c.page.getByRole('button', { name: 'Courses', exact: true }).click()
    await c.page.getByRole('button', { name: 'Practice course ' + n, exact: true }).click()
    await c.phase('aim')
    await c.page.waitForTimeout(475)
    await c.press('r')
    await c.page.waitForTimeout(220)
  }
  samples.push(...(await c.page.evaluate(() => window.__labCues())))
  const mismatches = conflictingCues(samples)
  const test = {
    sha256: build.sha256,
    sequence: 'Select practice courses 20 and 25 three times, press R after each.',
    browser: c.info,
    samples,
    mismatches,
    errors: c.errors
  }
  if (!samples.some((s) => s.course === 25 && s.angle === 0 && s.hint === 'left'))
    throw Error('Missing Falling Apples cue')
  write(join(root, '.lab', 'cue-' + build.name + '.json'), test)
  console.log(
    build.name,
    samples.length,
    'changes,',
    mismatches.length,
    'contradictory samples',
    mismatches.slice(0, 1)
  )
} finally {
  await c.close()
}
