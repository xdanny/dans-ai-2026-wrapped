import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { root } from '../scripts/common.mjs'
import { archiveFile } from '../scripts/archive-file.mjs'
import * as playtest from '../scripts/playtest.mjs'
import * as versions from '../scripts/versions.mjs'

test('screen both current and older game files before preparing a private archive', (t) => {
  const dir = mkdtempSync(join(root, '.test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const image = join(dir, 'source.svg')
  for (const name of ['game/pippa.svg', 'evidence/v1/source/pippa.svg']) {
    writeFileSync(image, '<svg><!-- /' + 'Users/' + 'fixture/private --></svg>')
    assert.throws(() => archiveFile(dir, name, image), /private data/)
    writeFileSync(image, '<svg/>')
    archiveFile(dir, name, image)
    assert.equal(readFileSync(join(dir, name), 'utf8'), '<svg/>')
  }
  for (const name of ['../private', '/absolute', 'foo/../x', 'foo//x'])
    assert.throws(() => archiveFile(dir, name, image), /Invalid archive name/)
})

test('pollen controls distinguish an absent mechanic, a closed window and a visible cue', () => {
  assert.equal(playtest.harvestCue({}), undefined)
  assert.equal(playtest.harvestCue({ harvest: false }), false)
  assert.equal(playtest.harvestCue({ harvest: true }), true)
  assert.equal(playtest.harvestCue({ harvestWindow: null }), false)
  assert.equal(playtest.harvestCue({ harvestWindow: { moon: 0, lead: 0 } }), true)
  assert.equal(playtest.harvestCue({ ringOpen: false }), false)
  assert.equal(playtest.harvestCue({ ringOpen: true }), true)
})

test('the frozen game includes its local portrait fallback and excludes unrelated files', (t) => {
  const dir = mkdtempSync(join(root, '.test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dest = join(dir, 'frozen')
  mkdirSync(dest)
  for (const f of ['index.html', 'game.mjs', 'style.css', 'pippa.svg', 'draft.svg', 'game.test.mjs', 'brief.md'])
    writeFileSync(join(dir, f), f)
  versions.copyGameFiles(dir, dest)
  assert.deepEqual(readdirSync(dest).sort(), ['game.mjs', 'index.html', 'pippa.svg', 'style.css'])
  assert.equal(readFileSync(join(dest, 'pippa.svg'), 'utf8'), 'pippa.svg')
})

test('a miss keeps its final frame and adds the retry view to both review and archive', async () => {
  const { read } = await import('../scripts/common.mjs')
  const { validateTrial, reviewFrames } = await import('../scripts/inputs.mjs')
  const review = read(join(root, 'evidence/v3/gamer.json'))
  const miss = review.trials.find((t) => t.outcome === 'miss')
  assert.ok(miss)
  const trial = { ...miss, recovery: { ...miss.frames[0], path: 'frames/gamer-1-recovery.jpg' } }
  assert.equal(validateTrial(trial), trial.inputs.length)
  assert.deepEqual(playtest.verdictFrames(trial).slice(-2), [miss.frames.at(-1), trial.recovery])
  assert.deepEqual(reviewFrames({ ...review, trials: [trial] }), [review.title, ...miss.frames, trial.recovery])
  assert.equal(playtest.verdictFrames(miss).length, 3)
  for (const change of [{ phase: 'miss' }, { hop: 9 }, { course: 99 }, { path: 'unrelated.jpg' }])
    assert.throws(() => validateTrial({ ...trial, recovery: { ...trial.recovery, ...change } }))
  const success = review.trials.find((t) => t.outcome === 'bloom')
  assert.throws(() => validateTrial({ ...success, recovery: trial.recovery }))
})

test('the timed pilot requires a stable full-power launch across the Space release', async () => {
  const { timedLaunch } = await import('../scripts/timing.mjs')
  const held = { phase: 'aim', angle: -21, charge: 1 }
  const launched = { ...held, phase: 'flying' }
  assert.deepEqual(timedLaunch(held, launched), { angle: -21, power: 1 })
  // A real keyup recomputed the power after this last pre-release reading.
  const almost = { ...held, charge: 0.9998214287417275 }
  assert.throws(() => timedLaunch(almost, launched), /launch/)
  assert.throws(() => timedLaunch(almost, { ...launched, charge: almost.charge }), /launch/)
  for (const change of [{ phase: 'aim' }, { angle: -22 }, { charge: 0.95 }, { charge: undefined }])
    assert.throws(() => timedLaunch(held, { ...launched, ...change }), /launch/)
})
