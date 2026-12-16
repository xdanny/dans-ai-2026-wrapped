import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { browser, renderer } from './browser.mjs'
import { serveGame } from './serve.mjs'
import { gameHash, root, sha, write } from './common.mjs'

// Supplemental regression for the shipped build, not a physical-device claim.
const game = join(root, 'game')
const to = join(root, '.lab/touch')
mkdirSync(to, { recursive: true })
const service = await serveGame(game)
const b = await browser()
try {
  const viewport = { width: 390, height: 844 },
    page = await b.newPage({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  const client = await page.context().newCDPSession(page)
  const info = {
    sha256: gameHash(game),
    mode: 'Chromium emulated touch',
    browser: b.version(),
    viewport,
    frames: [],
    checks: [],
    errors: [],
    startedAt: new Date().toISOString()
  }
  page.on('console', (m) => {
    if (m.type() === 'error') info.errors.push(m.text())
  })
  page.on('pageerror', (e) => info.errors.push(e.message))
  await page.addInitScript(() => {
    const actions = []
    for (const type of ['pointerdown', 'pointerup'])
      addEventListener(
        type,
        (e) =>
          actions.push({
            type,
            ms: Math.round(performance.now()),
            input: e.pointerType,
            trusted: e.isTrusted
          }),
        true
      )
    Object.defineProperty(window, '__labTouchLog', { value: () => actions.slice() })
  })
  await page.goto(service.url)
  await page.waitForFunction(() => typeof flightTelemetry === 'function')
  await page.evaluate(() => document.fonts.ready)
  info.renderer = await renderer(page)
  const t = () => page.evaluate(() => flightTelemetry())
  const tap = (selector) => page.locator(selector).tap({ timeout: 4000 })
  const phase = (p) =>
    page.waitForFunction((k) => flightTelemetry().phase === k, p, { timeout: 16000 })
  const capture = async (tag) => {
    await page.waitForTimeout(280)
    const bytes = await page.screenshot({ type: 'jpeg', quality: 90 })
    const path = tag + '.jpg'
    info.frames.push({ path, sha256: sha(bytes) })
    writeFileSync(join(to, path), bytes)
  }
  await capture('home')
  await tap('#begin')
  await phase('aim')
  await tap('#left')
  assert.equal((await t()).angle, 1)
  await tap('#right')
  assert.equal((await t()).angle, 0)
  assert.ok((await t()).lock)
  info.checks.push('Touch arrows adjusted and restored the launch angle')
  await capture('aim')
  const box = await page.locator('#charge').boundingBox()
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
  })
  await page.waitForFunction(() => flightTelemetry().charge === 1)
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await phase('flying')
  info.checks.push('Holding the charge button and releasing launched Pippa')
  await page.waitForFunction(() => flightTelemetry().t >= 1.8)
  await capture('pass')
  await page.waitForFunction(() => !!flightTelemetry().harvest, null, { timeout: 7000 })
  await page.touchscreen.tap(188, 418)
  await phase('bloom')
  const result = await t()
  assert.ok(result.bonus > 0)
  info.checks.push(
    'A sky tap earned ' + result.bonus + ' bonus points and the flight reached a blossom'
  )
  await capture('bloom')
  await tap('#next')
  await phase('aim')
  assert.equal((await t()).hop, 1)
  await page.reload()
  await page.waitForFunction(() => typeof flightTelemetry === 'function')
  await tap('#begin')
  await phase('aim')
  assert.equal((await t()).hop, 1)
  info.checks.push('The next hop persisted across reload')
  await tap('#menu')
  await phase('paused')
  await tap('#audio')
  await tap('#motion')
  await tap('#resume')
  await phase('aim')
  assert.ok(await page.locator('body.reduced').count())
  await tap('#courses')
  await page.getByRole('button', { name: 'Practice course 25', exact: true }).tap()
  await phase('aim')
  assert.equal((await t()).course, 24)
  info.checks.push('Pause, reduced motion and practice picker responded to touch')
  await capture('practice')
  await page.setViewportSize({ width: 844, height: 390 })
  await capture('landscape')
  const actions = await page.evaluate(() => window.__labTouchLog())
  assert.ok(actions.length > 8 && actions.every((e) => e.input === 'touch' && e.trusted))
  info.eventsAfterReload = actions
  info.endedAt = new Date().toISOString()
  assert.deepEqual(info.errors, [])
  assert.equal(gameHash(game), info.sha256)
  write(join(to, 'touch.json'), info)
  console.log(info.checks)
} finally {
  await b.close()
  service.stop()
}
