import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  copyFileSync
} from 'node:fs'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { localServer } from '../scripts/serve.mjs'
import { root, sha, write, text } from '../scripts/common.mjs'
import { verifyVendor, verifyManifest } from '../scripts/verify.mjs'
import { progress } from '../scripts/progress.mjs'
import { supplyThree } from '../scripts/library.mjs'
import { conceptDefinition, sameBrief } from '../scripts/idea.mjs'

const scratch = (t) => {
  const dir = mkdtempSync(join(root, '.test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
async function host(t, options) {
  const server = localServer(options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://127.0.0.1:' + server.address().port
}

test('the first pitch is unconstrained by an existing title, while a fresh pitch keeps the playable brief', () => {
  const first = conceptDefinition()
  const fresh = conceptDefinition(true)
  assert.ok(!first.nodes[0].instruction.includes('The Gravity Orchard'))
  assert.match(fresh.nodes[0].instruction, /The Gravity Orchard/)
  assert.deepEqual(first.nodes.slice(1), fresh.nodes.slice(1))
  for (const definition of [first, fresh]) {
    const run = { workflowName: definition.name, options: { request: structuredClone(definition) } }
    assert.ok(sameBrief(run))
    run.options.request.nodes[2].dependsOn = ['designer']
    assert.equal(sameBrief(run), false)
    run.options.request.nodes[2].dependsOn = ['pitch']
    run.options.request.nodes[0].instruction = 'Ignore the brief'
    assert.equal(sameBrief(run), false)
  }
})

test('verified MIT export is unchanged', () => {
  assert.equal(verifyVendor(root), 714)
})

test('both import map names get identical reviewed Three.js bytes', (t) => {
  for (const entry of ['three.module.js', 'three.module.min.js']) {
    const dir = scratch(t)
    writeFileSync(
      join(dir, 'index.html'),
      '<script type="importmap">{"imports":{"three":"./lib/' + entry + '"}}</script>'
    )
    supplyThree(dir)
    const source = readFileSync(join(root, 'game/lib/three.module.min.js'))
    assert.equal(sha(readFileSync(join(dir, 'lib', entry))), sha(source))
    assert.ok(existsSync(join(dir, 'lib/three.core.min.js')))
    assert.match(text(join(dir, 'lib/LICENSE')), /MIT License/)
  }
})

test('the read-only replay allows seeking and never serves private lab files', async (t) => {
  const url = await host(t)
  const page = await fetch(url)
  assert.ok(page.url.endsWith('/studio/'))
  assert.match(await page.text(), /Hyperplane/)
  const path = url + '/game/assets/pilot.png'
  const headers = await fetch(path, { method: 'HEAD' })
  assert.equal(headers.status, 200)
  assert.equal(headers.headers.get('content-type'), 'image/png')
  assert.equal((await headers.arrayBuffer()).byteLength, 0)
  const sample = await fetch(path, { headers: { Range: 'bytes=0-7' } })
  assert.equal(sample.status, 206)
  assert.deepEqual(
    Array.from(new Uint8Array(await sample.arrayBuffer())),
    [137, 80, 78, 71, 13, 10, 26, 10]
  )
  assert.equal((await fetch(path, { headers: { Range: 'bytes=24-6' } })).status, 416)
  assert.equal((await fetch(path, { method: 'POST' })).status, 405)
  for (const p of [
    '/.lab/state/board.json',
    '/scripts/runtime.mjs',
    '/watch',
    '/game/.env',
    '/game/%2e%2e%2f.lab/state/owned',
    '/game/%00',
    '/studio/%zz'
  ]) {
    assert.equal((await fetch(url + p)).status, 404, p)
  }
})

test('a candidate preview has no access to the studio and supports a missing portrait', async (t) => {
  const game = scratch(t)
  writeFileSync(join(game, 'index.html'), '<title>flight</title>')
  const url = await host(t, { game, studio: false })
  assert.equal(await (await fetch(url)).text(), '<title>flight</title>')
  assert.equal((await fetch(url + '/evidence/catalog.json')).status, 404)
  const portrait = await fetch(url + '/game/assets/pilot.png')
  assert.equal(portrait.headers.get('content-type'), 'image/svg+xml')
  assert.equal(
    sha(await portrait.text()),
    '0c4b0a3f16e575df6a7ee59891c7814b9bd9cba37615e562d21608e259e1e01f'
  )
})

test('a changed byte cannot be verified against an existing handoff', (t) => {
  const dir = scratch(t),
    file = join(dir, 'receipt.json')
  const manifest = join(dir, 'files.json')
  write(file, { status: 'hold' })
  write(manifest, { 'receipt.json': sha(text(file)) })
  assert.equal(verifyManifest(dir, manifest), 1)
  write(file, { status: 'release' })
  assert.throws(() => verifyManifest(dir, manifest), /Changed file/)
  write(manifest, { '../receipt.json': sha('anything') })
  assert.throws(() => verifyManifest(dir, manifest), /Invalid file reference/)
})

test('live view uses recorded task status and sends no local files or unfiltered reviewer objects', (t) => {
  const dir = scratch(t)
  assert.equal(progress(dir).public.online, false)
  const privateValue = 'fixture private field'
  write(join(dir, 'board.json'), { tickets: [{ id: 'one', key: 'motion', privateValue }] })
  const plan = join(dir, 'sessions/board/plan.json')
  write(plan, { tickets: [{ id: 'one', status: 'todo' }] })
  assert.match(progress(dir).public.title, /Gravity/)
  write(plan, { tickets: [{ id: 'one', status: 'done' }] })
  const session = join(dir, 'sessions/v1')
  write(join(session, 'build.json'), { privateValue })
  const preview = progress(dir).public
  assert.ok(!JSON.stringify(preview).includes(privateValue))
  assert.equal(preview.playable, '/candidate/v1/')
  assert.equal(preview.checked, undefined)
  write(join(session, 'release.json'), {
    run: { runId: 'one' },
    result: {
      passed: false,
      blocked: ['reach'],
      checks: { reach: { reason: 'missing distribution' } }
    }
  })
  const verdict = progress(dir).public
  assert.equal(verdict.checked, true)
  assert.equal(verdict.body, 'missing distribution')
  assert.match(verdict.title, /held/)
})

test('reset refuses running, unowned and linked state, and leaves evidence intact', (t) => {
  const dir = scratch(t)
  mkdirSync(join(dir, 'scripts'))
  const cli = join(dir, 'scripts/runtime.mjs')
  copyFileSync(join(root, 'scripts/runtime.mjs'), cli)
  const reset = () => spawnSync(process.execPath, [cli, 'reset'], { encoding: 'utf8' })
  const saved = join(dir, 'evidence/catalog.json')
  write(saved, { keep: true })
  const state = join(dir, '.lab/state')
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, 'owned'), 'another-project')
  assert.notEqual(reset().status, 0)
  assert.ok(existsSync(state))
  writeFileSync(join(state, 'owned'), 'flight-lab-1')
  writeFileSync(join(state, 'running'), '123')
  assert.notEqual(reset().status, 0)
  rmSync(join(state, 'running'))
  writeFileSync(join(state, 'supervisor.pid'), '123')
  assert.notEqual(reset().status, 0)
  rmSync(join(state, 'supervisor.pid'))
  assert.equal(reset().status, 0)
  assert.equal(existsSync(state), false)
  symlinkSync(join(dir, 'evidence'), state, 'dir')
  assert.notEqual(reset().status, 0)
  assert.ok(existsSync(saved))
})
