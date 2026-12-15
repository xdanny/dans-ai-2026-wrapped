import { browser, renderer } from './browser.mjs'
import { serveGame } from './serve.mjs'

// The only browser writes below are Playwright keyboard / pointer inputs.
// The observer records trusted events and snapshots. No game state, storage,
// time source, random seed or requestAnimationFrame is overridden.
export async function play(
  dir,
  { viewport = { width: 1152, height: 648 }, recordVideo, shared, channel } = {}
) {
  const server = await serveGame(dir, shared)
  const b = await browser(channel).catch((error) => {
    server.stop()
    throw error
  })
  const page = await b.newPage({ viewport, recordVideo })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', (route) =>
    route.request().url().startsWith(server.url) ? route.continue() : route.abort()
  )
  await page.addInitScript(() => {
    const events = []
    const start = performance.now()
    for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup']) {
      addEventListener(
        type,
        (e) => {
          if (e.repeat) return
          events.push({
            type,
            ms: Math.round(performance.now() - start),
            trusted: e.isTrusted,
            ...(e.code ? { key: e.code } : { x: Math.round(e.clientX), y: Math.round(e.clientY) })
          })
        },
        { capture: true, passive: true }
      )
    }
    Object.defineProperty(window, '__labInputs', { value: () => events.slice() })
  })
  const info = { browser: 'Chromium ' + b.version(), viewport }
  const telemetry = () => page.evaluate(() => window.flightTelemetry())
  const inputs = () => page.evaluate(() => window.__labInputs())
  const close = async () => {
    await page.close()
    await b.close()
    server.stop()
  }
  try {
    await page.goto(server.url)
    await page.waitForFunction(() => typeof window.flightTelemetry === 'function', null, {
      timeout: 15000
    })
    info.renderer = await renderer(page)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
  } catch (e) {
    await close()
    throw Error([e.message, ...errors.slice(0, 3)].join('\n'))
  }
  const press = (key) => page.keyboard.press(key)
  const phase = async (name, timeout = 10000) =>
    page.waitForFunction((p) => flightTelemetry().phase === p, name, { timeout })
  async function enter() {
    const t = await telemetry()
    if (t.phase !== 'aim') await press('Enter')
    await phase('aim')
  }
  async function lock() {
    let t = await telemetry()
    if (t.phase !== 'aim') throw Error('The seedpod is not ready')
    const seen = new Set()
    while (!t.lock) {
      if (seen.has(t.angle) || seen.size > 130)
        throw Error(
          'Aim hint does not lead to a visible capture at ' +
            [t.course, t.hop, t.angle, t.launchHint].join('/')
        )
      seen.add(t.angle)
      const direction = String(t.launchHint).toLowerCase()
      if (!['left', 'right'].includes(direction)) throw Error('No aim direction · ' + direction)
      await press(direction === 'left' ? 'ArrowLeft' : 'ArrowRight')
      t = await telemetry()
    }
    return t
  }
  async function hold(power = 'full') {
    await page.keyboard.down('Space')
    if (power === 'full')
      await page.waitForFunction(() => flightTelemetry().charge === 1, null, { timeout: 5000 })
    else await page.waitForTimeout(Number(power))
    return telemetry()
  }
  async function release() {
    await page.keyboard.up('Space')
    await phase('flying', 5000)
  }
  async function waitFlight(t) {
    await page.waitForFunction(
      (at) => {
        const s = flightTelemetry()
        return s.phase !== 'flying' || s.t >= at
      },
      t,
      { timeout: 45000 }
    )
    return telemetry()
  }
  return {
    page,
    b,
    info,
    errors,
    telemetry,
    inputs,
    enter,
    lock,
    hold,
    release,
    waitFlight,
    press,
    phase,
    close
  }
}
