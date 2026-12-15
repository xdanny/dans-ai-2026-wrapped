import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { cpSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { root, read, text, sha, write } from '../scripts/common.mjs'
import { packetAt, digest, synopsis } from '../scripts/packet.mjs'
import { checkRecordedRelease } from '../scripts/release.mjs'
import { evaluate } from '../scripts/gate.mjs'
import { verifyIndependent, verifyOptions, verifySupplemental, versionHash } from '../scripts/verify.mjs'

test('archive verification requires explicit trust to execute external simulation modules', () => {
  assert.equal(verifyOptions([]).simulate, true)
  assert.equal(verifyOptions(['.']).simulate, false)
  assert.equal(verifyOptions(['example']).simulate, false)
  assert.equal(verifyOptions(['--trust-game-code', 'example']).simulate, true)
  for (const args of [['--trust-game-code'], ['--unknown'], ['first', 'second']])
    assert.throws(() => verifyOptions(args), /Usage/)
})

const evidence = join(root, 'evidence')

test('each early review packet reproduces its exact Hyperplane hold', () => {
  for (const name of ['v1', 'v2']) {
    const packet = packetAt(evidence, name)
    const receipt = read(join(evidence, name, 'release.json'))
    assert.equal(packet.build.sha256, versionHash(root, name, 'v3'))
    assert.equal(digest(packet), receipt.packetSha256)
    assert.equal(receipt.check.exitCode, 1)
    assert.deepEqual(evaluate(packet), receipt.result)
    assert.deepEqual(receipt.result.blocked, ['reviews', 'duration', 'reach'])
    const revision = read(join(evidence, 'changes/revision-' + name + '.json'))
    assert.equal(revision.basedOn, packet.build.sha256)
    assert.deepEqual(
      revision.reviewIds,
      packet.reviews.map((r) => r.conversation)
    )
  }
})

test('an image substitution, changed pitch or stale verdict breaks the original evidence binding', (t) => {
  const dir = mkdtempSync(join(root, '.test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const copy = (name) => cpSync(join(evidence, name), join(dir, name), { recursive: true })
  copy('concept')
  copy('v1')
  const original = digest(packetAt(dir, 'v1'))
  const file = join(dir, 'v1/designer.json')
  const review = read(file)
  review.verdict = 'approve'
  review.changes = []
  write(file, review)
  assert.notEqual(digest(packetAt(dir, 'v1')), original)
  const frame = review.trials[0].frames[0]
  writeFileSync(join(dir, 'v1', frame.path), 'different image')
  assert.throws(() => packetAt(dir, 'v1'), /image changed/)
  frame.sha256 = sha('different image')
  write(file, review)
  assert.notEqual(digest(packetAt(dir, 'v1')), original)
  writeFileSync(join(dir, 'concept/pitch.md'), 'new idea')
  assert.throws(() => packetAt(dir, 'v1'), /Concept record drift/)
  assert.throws(() => packetAt(dir, '../v1'), /Invalid release name/)
})

test('independent cue, touch and pitch checks are bound to their source files', () => {
  const { cues, touch } = verifySupplemental(root)
  assert.deepEqual(cues, [5, 0])
  assert.equal(touch, 5)
})

test('a duplicate archive cannot stand in for a second installation', () => {
  assert.throws(() => verifyIndependent(root, root), /reused between installations/)
})

test('a resumed supervisor rejects an edited decision even when its packet hash is intact', () => {
  const packet = packetAt(evidence, 'v3')
  const entry = read(join(evidence, 'v3/release.json'))
  const report = text(join(evidence, 'v3/readout.md'))
  assert.deepEqual(checkRecordedRelease(entry, packet, report).result.blocked, ['reach'])
  for (const mutate of [
    (r) => (r.result.passed = true),
    (r) => r.result.blocked.pop(),
    (r) => (r.check.exitCode = 0),
    (r) => (r.check.stdout = r.packetSha256),
    (r) => (r.check.stdout = r.check.stdout.replace('BLOCK', 'PASS')),
    (r) => (r.run.runId = '../unverified'),
    (r) => (r.run.nodes[1].verification = 'passed'),
    (r) => (r.run.state = 'passed'),
    (r) => (r.run.passed = true),
    (r) => (r.run.model = 'other'),
    (r) => (r.packetSha256 = sha('other'))
  ]) {
    const changed = structuredClone(entry)
    mutate(changed)
    assert.throws(() => checkRecordedRelease(changed, packet, report), /changed/)
  }
  assert.throws(() => checkRecordedRelease(entry, packet, report + '!'), /changed/)
})

test('future AI summaries receive the build digest and two explicit approval bindings', () => {
  const packet = packetAt(evidence, 'v3')
  const summary = JSON.parse(synopsis(packet))
  assert.equal(summary.buildSha256, packet.build.sha256)
  for (const r of summary.playtests) {
    assert.equal(r.buildSha256, summary.buildSha256)
    assert.equal(r.approvedExactBuild, true)
  }
  packet.reviews[0].sha256 = sha('other')
  assert.equal(JSON.parse(synopsis(packet)).playtests[0].approvedExactBuild, false)
})
