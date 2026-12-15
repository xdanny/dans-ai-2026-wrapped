// Film acquisition only. Frame pacing here is unrelated to the campaign runner.
// Chromium drives the unmodified game's HTML, shaders and motion. The camera
// records every rendered frame, at the authored 30 fps target, on a CPU.
import { join } from 'node:path'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { browser } from '../scripts/browser.mjs'
import { root, write, read, gameHash } from '../scripts/common.mjs'
import { serveGame } from '../scripts/serve.mjs'
const version = { build: read(join(root, 'evidence/v3/build.json')), dir: join(root, 'game') }
if (gameHash(version.dir) !== version.build.sha256)
  throw Error('Use the original reviewed v3 for the film')
const index = Number(process.argv[2] || 7)
const count = Number(process.argv[3] || 425)
if (
  !Number.isInteger(index) ||
  index < 1 ||
  index > 30 ||
  !Number.isInteger(count) ||
  count < 1 ||
  count > 480
)
  throw Error('Use course 1–30 and frame count 1–480')
const name = 'take-' + index
mkdirSync(join(root, '.lab/film'), { recursive: true })
const out = mkdtempSync(join(root, '.lab/film', name + '-'))
console.log('Frames and the capture log go to .lab/film/' + out.split('/').at(-1))
const server = await serveGame(version.dir)
const b = await browser()
try {
  const width = 1600
  const page = await b.newPage({ viewport: { width, height: (width * 9) / 16 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const now = Date.now()
  await page.clock.install({ time: new Date(now) })
  await page.clock.pauseAt(new Date(now + 250))
  await page.goto(server.url)
  await page.evaluate(() => document.fonts.ready)
  const advance = (ms) => page.clock.fastForward(ms)
  await advance(100)
  const facts = () => page.evaluate(() => flightTelemetry())
  const key = (k) => page.keyboard.press(k)
  const log = [],
    actions = []
  const start = Date.now()
  const mark = (frame, key) => actions.push({ frame, key })
  if (index === 1) await key('Enter')
  else {
    await page.getByRole('button', { name: 'Courses', exact: true }).click({ force: true })
    await advance(50)
    await page
      .getByRole('button', { name: 'Practice course ' + index, exact: true })
      .click({ force: true })
  }
  await advance(40)
  const aim = await facts()
  if (aim.phase !== 'aim' || aim.course !== index - 1) throw Error('Missing course')
  let lit = -1,
    charged = false,
    launched = false,
    bloom = -1
  let last = 0
  for (let i = 0; i < count; i++) {
    const stamp = Math.round((i * 1000) / 30)
    if (stamp > last) await advance(stamp - last)
    last = stamp
    const s = await facts()
    if (s.phase === 'aim' && i >= 10 && !launched) {
      if (!s.lock && !charged) {
        const dir = s.launchHint === 'left' ? 'ArrowLeft' : 'ArrowRight'
        await key(dir)
        mark(i, dir)
      } else if (!charged) {
        await page.keyboard.down('Space')
        mark(i, 'hold')
        charged = true
      } else if (s.charge === 1 && i > 35) {
        await page.keyboard.up('Space')
        mark(i, 'release')
        launched = true
      }
    }
    if (
      s.phase === 'flying' &&
      s.harvest &&
      s.t - s.harvest.start >= 0.52 &&
      lit !== s.harvest.moon
    ) {
      await key('Space')
      mark(i, 'harvest')
      lit = s.harvest.moon
    }
    const frame = String(i).padStart(4, '0') + '.jpg'
    await page.screenshot({ path: join(out, frame), type: 'jpeg', quality: 96, timeout: 14000 })
    log.push({
      i,
      t: s.t,
      a: s.angle,
      phase: s.phase,
      s: s.speed,
      x: s.position.x,
      y: s.position.y,
      n: s.events.length
    })
    if (i % 30 === 0)
      console.log(
        name,
        i,
        s.phase,
        s.t,
        s.speed.toFixed(2),
        Math.round((Date.now() - start) / 100) / 10 + ' s'
      )
    if (s.phase === 'bloom' && bloom < 0) bloom = i
    if (errors.length || s.phase === 'miss') throw Error('Flight issue ' + JSON.stringify(errors))
    if (bloom >= 0 && i - bloom > 55) break
  }
  const end = await facts()
  write(join(out, 'take.json'), {
    mode: 'frame-stepped WebGL recording for film only',
    sha256: version.build.sha256,
    course: index,
    title: aim.title,
    garden: aim.garden,
    actions,
    frames: log,
    events: end.events,
    phase: end.phase
  })
  console.log(
    name,
    end.phase,
    end.t,
    end.events.map((e) => e.type),
    errors
  )
  await page.close()
} finally {
  await b.close()
  server.stop()
}
