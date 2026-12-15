// Optional post-setup check of the shipped replay. No Codex or database.
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { root, read } from './common.mjs'
import { localServer } from './serve.mjs'
import { browser } from './browser.mjs'

const errors = []
const links = new Set()
if (!existsSync(join(root, 'node_modules/playwright/package.json')))
  throw Error('Run ./lab setup first')
const b = await browser(process.env.BROWSER_CHANNEL)
function collect(page, href) {
  const url = new URL(href, page.url())
  if (url.origin === new URL(page.url()).origin) links.add(url.pathname)
}
async function site(options, run) {
  const server = localServer(options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  try {
    await run(url)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
async function tab(width, height, host) {
  const p = await b.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url().slice(host.length))
  })
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(host + '/')
      ? r.continue()
      : r.abort()
  )
  return p
}
async function testMovie(p) {
  await p.locator('[data-action=watch]').click()
  await p.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  const info = await p.locator('video').evaluate((v) => {
    v.textTracks[0].mode = 'hidden'
    return [v.videoWidth, v.videoHeight, v.duration]
  })
  assert.deepEqual(info, [1920, 1080, 96])
  await p.waitForFunction(
    () =>
      document.querySelector('video').currentTime > 0.25 &&
      document.querySelector('video').textTracks[0].cues?.length > 10
  )
  await p.locator('video').evaluate((v) => {
    v.pause()
    v.currentTime = 89
  })
  await p.waitForFunction(() => {
    const v = document.querySelector('video')
    return !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - 89) < 0.1
  })
  await p.keyboard.press('Escape')
  await p.locator('video').waitFor({ state: 'detached' })
  console.log('The recording plays, seeks to the host check and loads captions.')
}
async function testDetail(p, key) {
  const trigger = p.locator('button.textlink')
  await trigger.click()
  await p.locator('dialog[open]').waitFor()
  if (key === 'reach') {
    await p.locator('#exposure').fill('20')
    assert.equal(await p.locator('#estimate').innerText(), '16,640,000')
  }
  if (key === 'duration') {
    const select = p.locator('#flight')
    assert.equal(await select.locator('option').count(), 216)
    await p.getByRole('button', { name: 'Play', exact: true }).click()
    await p.waitForFunction(
      () =>
        +document.getElementById('sample').value > 30 &&
        +document.getElementById('sample').value < 300
    )
    await p.getByRole('button', { name: 'Pause', exact: true }).click()
    assert.equal(await p.locator('#runTrace').innerText(), 'Play')
    for (const i of [1, 110, 215]) {
      await select.selectOption(String(i))
      await p.locator('#sample').focus()
      await p.keyboard.press('End')
      assert.ok(await p.locator('#sample').evaluate((el) => +el.value > 0 && el.value === el.max))
    }
  }
  for (const path of await p
    .locator('dialog a')
    .evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href')))) {
    collect(p, path)
  }
  if (key === 'decision') {
    await p.getByText('What happened on a clean installation?', { exact: true }).click()
    await p.locator('[data-action=time-second]').click()
    const select = p.locator('#flight')
    await select.waitFor()
    assert.equal(await select.locator('option').count(), 216)
    await select.selectOption('109')
    assert.match(await select.locator('option:checked').innerText(), /High/)
    await select.selectOption('215')
    assert.match(await select.locator('option:checked').innerText(), /Last Light/)
    await p.locator('#sample').focus()
    await p.keyboard.press('End')
    assert.match(await p.locator('#instant').innerText(), /^\d+\.\d+ s$/)
    for (const path of await p
      .locator('dialog a')
      .evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href'))))
      collect(p, path)
  }
  await p.keyboard.press('Escape')
  await p.locator('dialog[open]').waitFor({ state: 'detached' })
}
async function walk(host, width, height) {
  const p = await tab(width, height, host)
  try {
    await p.goto(host)
    await p.locator('h1').waitFor()
    await p.evaluate(() => document.fonts.ready)
    const full = width === 1440
    if (full) await testMovie(p)
    for (const key of [
      'home',
      'brief',
      'board',
      'preview',
      'controls',
      'retest',
      'duration',
      'reach',
      'decision'
    ]) {
      if (key !== 'home')
        await p.locator('.nav-next:visible,.actions a[href="#brief"]:visible').first().click()
      await p.waitForFunction((k) => document.body.dataset.mode === k, key)
      const dims = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight
      ])
      assert.ok(dims[0] <= width + 2, 'Horizontal overflow ' + key + ' at ' + width)
      if (height >= 720 && width >= 1024)
        assert.ok(dims[1] <= height + 2, 'Vertical overflow ' + key + ' at ' + height)
      if (key === 'preview') {
        await p.locator('.changer input').fill('20')
        assert.equal(
          await p.locator('.changer').evaluate((el) => el.style.getPropertyValue('--x')),
          '20%'
        )
      }
      if (key === 'controls') {
        await p.locator('#switchLabel').click()
        assert.match(await p.locator('#cueImage').getAttribute('src'), /\/v3\//)
      }
      if (key === 'reach') {
        await p.locator('#scenario').selectOption('3')
        assert.equal(await p.locator('#projection').innerText(), '20,800,000')
      }
      await p.evaluate(() =>
        Promise.all(Array.from(document.querySelectorAll('main img'), (i) => i.decode()))
      )
      if (full && key !== 'home') await testDetail(p, key)
    }
    assert.match(await p.locator('h1').innerText(), /held/)
    console.log('Nine chapters at ' + width + ' × ' + height)
  } finally {
    await p.close()
  }
}
async function playVersion(base, version) {
  const { latest } = read(join(base, 'evidence/catalog.json'))
  const current = join(base, 'game')
  const before = latest !== version
  const game = before ? join(base, 'evidence', version, 'source') : current
  const reset = base === root && !before
  await site({ studio: reset, game, shared: before ? current : undefined }, async (url) => {
    const p = await tab(960, 540, url)
    try {
      await p.goto(url + '/game/')
      await p.waitForFunction(() => typeof window.flightTelemetry === 'function')
      await p.keyboard.press('Enter')
      await p.waitForFunction(() => flightTelemetry().phase === 'aim')
      await p.keyboard.down('Space')
      await p.waitForFunction(() => flightTelemetry().charge >= 0.999)
      await p.keyboard.up('Space')
      await p.waitForFunction(
        () => flightTelemetry().phase === 'flying' && flightTelemetry().speed > 0
      )
      await p.waitForFunction(() => flightTelemetry().phase === 'bloom', null, { timeout: 45000 })
      console.log(
        base === root ? 'Original' : 'Clean installation',
        version,
        'captured the first blossom.'
      )
      if (reset) {
        const save = () => p.evaluate(() => localStorage.getItem('gravity-orchard-v1'))
        const beforeReset = await save()
        assert.ok(beforeReset)
        await p.goto(url + '/studio/#reset')
        await p.getByRole('button', { name: 'Clear this save' }).click()
        assert.equal(await save(), null)
        await p.getByRole('button', { name: 'Restore the save' }).click()
        assert.equal(await save(), beforeReset)
        console.log('The browser save was cleared and restored on the same origin.')
      }
    } finally {
      await p.close()
    }
  })
}
try {
  await site({}, async (host) => {
    for (const [w, h] of [
      [1440, 810],
      [1280, 720],
      [1024, 768],
      [390, 844],
      [844, 390]
    ])
      await walk(host, w, h)
    for (const path of links)
      assert.equal((await fetch(host + path, { method: 'HEAD' })).status, 200, path)
    console.log(links.size, 'local evidence links resolved.')
  })
  for (const version of read(join(root, 'evidence/catalog.json')).versions)
    await playVersion(root, version)
  const other = join(root, 'evidence/reproduction')
  for (const version of read(join(other, 'evidence/catalog.json')).versions)
    await playVersion(other, version)
  assert.deepEqual(errors, [])
} finally {
  await b.close()
}
