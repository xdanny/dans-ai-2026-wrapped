import { supplyThree } from './library.mjs'
import { join, dirname } from 'node:path'
import {
  mkdtempSync,
  cpSync,
  copyFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  existsSync
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { browser, renderer } from './browser.mjs'
import { root, state, target, gameHash, write } from './common.mjs'
import { serveGame } from './serve.mjs'

const section = process.argv[2] || 'game'
const inspect = join(state, 'inspections')
mkdirSync(inspect, { recursive: true })
const scratch = mkdtempSync(join(state, 'review-'))
const before = gameHash(target)
const photo = join(inspect, section + '-' + before.slice(0, 8) + '.jpg')
const details = { section, workspaceSha256: before, checks: [] }
const test = () => {
  const out = execFileSync(
    process.execPath,
    ['--permission', '--allow-fs-read=' + target, '--test-reporter=tap', 'physics.test.mjs'],
    { cwd: target, encoding: 'utf8', env: { LANG: 'C', NO_COLOR: '1' }, timeout: 90_000 }
  )
  const count = Number(out.match(/^# pass (\d+)$/m)?.[1])
  if (!(count > 0)) throw Error('Missing physics test results')
  details.checks.push('physics.test.mjs · ' + count + ' passed')
}
const errors = []
async function inspectBrowser() {
  cpSync(target, scratch, { recursive: true })
  cpSync(join(root, 'game/assets'), join(scratch, 'assets'), { recursive: true })
  supplyThree(scratch)
  if (section === 'pilot' || section === 'scene') {
    const stage = section === 'scene'
    writeFileSync(
      join(scratch, 'index.html'),
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#0a0c29;color:white}canvas{width:100vw;height:100vh;display:block}</style>
    <script type="importmap">{"imports":{"three":"./lib/three.module.js"}}</script><canvas></canvas><script type=module>
    import * as THREE from 'three'
    const canvas=document.querySelector('canvas')
    ${
      stage
        ? `
      import {createStage} from './stage.mjs'
      import {makeLeg} from './courses.mjs'
      import {launch,advance,predict} from './physics.mjs'
      const stage=createStage(canvas)
      for (let course of [0,6,12,18,24,0]){
        const leg=makeLeg(course,0), state=launch(leg,leg.idealAngle,1)
        advance(leg,state,0,3.8)
        stage.render({leg,state,time:state.t,phase:'flying',charge:0,steer:0,angle:leg.idealAngle,preview:predict(leg,leg.idealAngle,1),reduced:false})
      }
      window.ready=true
    `
        : `
      import {createPilot} from './pilot.mjs'
      const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1.75,1.75,1.2,-1.2,.1,100)
      camera.position.z=5
      const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true})
      renderer.setSize(innerWidth,innerHeight)
      scene.add(new THREE.AmbientLight(0xfffaff,1.6))
      const key=new THREE.DirectionalLight(0xffecd4,2.1);key.position.set(6,5,4);scene.add(key)
      const pilot=createPilot()
      scene.add(pilot.group)
      for (const t of [0,1.4,2.4]){
        pilot.animate(t,{speed:t*.2,charge:.1,steer:0,celebrate:0,hurt:0})
        renderer.render(scene,camera)
      }
      window.ready={calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}
    `
    }
    </script>`
    )
  }
  const server = await serveGame(scratch)
  const b = await browser()
  try {
    const page = await b.newPage({
      viewport: section === 'pilot' ? { width: 940, height: 644 } : { width: 1280, height: 720 }
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.route('**/*', (route) =>
      route.request().url().startsWith(server.url) ? route.continue() : route.abort()
    )
    await page.goto(server.url)
    details.renderer = await renderer(page)
    if (section === 'pilot' || section === 'scene') {
      await page.waitForFunction(() => window.ready, {}, { timeout: 20000 })
      details.render = await page.evaluate(() => window.ready)
      details.checks.push(section + ' WebGL2 render')
    } else {
      await page.waitForFunction(() => typeof window.flightTelemetry === 'function', null, {
        timeout: 20000
      })
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => flightTelemetry().phase === 'aim', null, { timeout: 15000 })
      await page.keyboard.down('Space')
      await page.waitForFunction(() => flightTelemetry().charge >= 0.998, null, { timeout: 5000 })
      await page.keyboard.up('Space')
      await page.waitForFunction(
        () => flightTelemetry().phase === 'flying' && flightTelemetry().t > 2,
        null,
        { timeout: 10000 }
      )
      details.checks.push('First launch with Enter and Space')
    }
    await page.screenshot({ path: photo, type: 'jpeg', quality: 94 })
    if (section !== 'pilot' && section !== 'scene') {
      await page.waitForFunction(() => flightTelemetry().phase === 'bloom', null, {
        timeout: 40000
      })
      details.checks.push('First blossom captured')
    }
    if (errors.length) throw Error('Browser errors')
  } catch (e) {
    throw Error([e.message, ...errors.slice(0, 3)].join('\n'))
  } finally {
    await b.close()
    server.stop()
  }
}
try {
  test()
  if (section !== 'motion') await inspectBrowser()
  if (before !== gameHash(target)) throw Error('Workspace changed during review')
  write(join(inspect, section + '-' + before.slice(0, 8) + '.json'), details)
  console.log(details, existsSync(photo) ? photo : '')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
