import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileList, root, sha, text, read, model, conceptApproved } from './common.mjs'
import { packetAt, digest } from './packet.mjs'
import { evaluate } from './gate.mjs'
import { moduleName } from './library.mjs'
import { replayPhysics } from './replay.mjs'
import { checkRecordedRelease } from './release.mjs'
import { conflictingCues } from './cues.mjs'

const fileHash = (file) => sha(readFileSync(file))
export function verifyVendor(base) {
  const dir = join(base, 'vendor/hyperplane')
  const files = fileList(dir).sort()
  const digest = sha(files.map((name) => name + '\0' + fileHash(join(dir, name)) + '\n').join(''))
  assert.equal(
    digest,
    '54c08797144f72e08038c424cbf49ede727f75fae5439b77119ce9f860bc5125',
    'Different Hyperplane export'
  )
  return files.length
}
export function versionHash(base, name, latest) {
  const source = join(base, 'game')
  const folder = name === latest ? source : join(base, 'evidence', name, 'source')
  const code = fileList(folder).filter((n) => !n.includes('/'))
  const from = moduleName(text(join(source, 'index.html'))),
    to = moduleName(text(join(folder, 'index.html')))
  const all = [...new Set([...code, ...fileList(source).filter((n) => n.includes('/'))])]
  const files = all.map((f) => [
    f === 'lib/' + from ? 'lib/' + to : f,
    join(f.includes('/') ? source : folder, f)
  ])
  files.sort((a, b) => a[0].localeCompare(b[0], 'en'))
  return sha(files.map(([f, file]) => f + '\0' + fileHash(file) + '\n').join(''))
}

export function verifyManifest(base, file) {
  const manifest = read(file)
  for (const [key, digest] of Object.entries(manifest)) {
    if (
      key.includes('..') ||
      key.startsWith('/') ||
      !resolve(base, key).startsWith(resolve(base) + sep)
    )
      throw Error('Invalid file reference')
    assert.equal(fileHash(join(base, key)), digest, 'Changed file ' + key)
  }
  return Object.keys(manifest).length
}

export function verifySupplemental(base) {
  const evidence = join(base, 'evidence')
  const v3 = read(join(evidence, 'v3/build.json'))
  const tested = read(join(evidence, 'touch/touch.json'))
  assert.equal(tested.sha256, v3.sha256)
  assert.deepEqual(tested.errors, [])
  assert.ok(tested.checks.length >= 5 && tested.eventsAfterReload.length > 0)
  assert.ok(tested.eventsAfterReload.every((e) => e.trusted === true && e.input === 'touch'))
  for (const frame of tested.frames) {
    assert.match(frame.path, /^[a-z]+\.jpg$/)
    assert.equal(fileHash(join(evidence, 'touch', frame.path)), frame.sha256)
  }
  const cues = []
  for (const name of ['v2', 'v3']) {
    const report = read(join(evidence, 'original/cue-' + name + '.json'))
    assert.equal(report.sha256, read(join(evidence, name, 'build.json')).sha256)
    assert.deepEqual(report.errors, [])
    assert.deepEqual(conflictingCues(report.samples), report.mismatches)
    assert.ok(report.samples.some((s) => s.course === 25 && s.angle === 0 && s.hint === 'left'))
    cues.push(report.mismatches.length)
  }
  assert.deepEqual(cues, [5, 0])
  const pitch = join(evidence, 'fresh-pitch')
  const rec = read(join(pitch, 'concept/run.json'))
  assert.ok(conceptApproved(rec))
  for (const n of rec.nodes)
    assert.equal(fileHash(join(pitch, 'concept', n.document.path)), n.document.sha256)
  const plan = read(join(pitch, 'board/plan.json'))
  assert.ok(
    plan.tickets.length === 4 &&
      plan.tickets.every(
        (t) => t.status === 'todo' && Date.parse(t.createdAt) >= Date.parse(rec.endedAt)
      )
  )
  assert.equal(
    fileHash(join(evidence, 'original/physics.tap.txt')),
    read(join(evidence, 'checks/motion.json')).tapSha256
  )
  return { cues, touch: tested.checks.length, additionalPitch: rec.runId }
}

// For this ordered reproduction the first pitch is deliberately shared. All
// implementation runs, release checks, builds and playtest sessions are fresh.
export function verifyIndependent(a, b) {
  const index = (base) => {
    const record = (name) => read(join(base, 'evidence', name + '.json'))
    const { board, versions } = record('catalog')
    const values = [board.id, ...board.tickets.map((t) => t.id)]
    for (const version of versions) {
      const build = record(version + '/build')
      values.push(build.sha256, ...build.ticketRunIds, record(version + '/release').run.runId)
      for (const role of ['designer', 'gamer']) {
        const r = record(version + '/' + role)
        values.push(
          r.session,
          r.conversation,
          ...r.trials.flatMap((t) => [t.conversation, t.steerConversation])
        )
      }
    }
    return new Set(values)
  }
  assert.equal(
    fileHash(join(a, 'evidence/concept/run.json')),
    fileHash(join(b, 'evidence/concept/run.json'))
  )
  const first = index(a),
    second = index(b)
  for (const id of second)
    assert.ok(!first.has(id), 'Run, session or build reused between installations')
  assert.notEqual(fileHash(join(a, 'game/physics.mjs')), fileHash(join(b, 'game/physics.mjs')))
}

export async function verify(base, { simulate = false } = {}) {
  const evidence = join(base, 'evidence')
  const bytes = verifyManifest(base, join(evidence, 'receipts.json'))
  const { schema, versions, latest, board } = read(join(evidence, 'catalog.json'))
  assert.equal(schema, 1)
  assert.ok(versions.length > 0 && latest === versions.at(-1))
  assert.deepEqual(
    versions,
    versions.map((_, i) => 'v' + (i + 1))
  )
  const log = (...words) => console.log(...words)
  const ids = new Set()
  let previous,
    elapsed = 0
  for (const [i, name] of versions.entries()) {
    const packet = packetAt(evidence, name)
    const { build, campaign, reviews, concept } = packet
    const saved = read(join(evidence, name, 'release.json'))
    checkRecordedRelease(saved, packet, text(join(evidence, name, 'readout.md')))
    const gate = evaluate(packet)
    assert.equal(digest(packet), saved.packetSha256, 'Different evidence for ' + name)
    assert.deepEqual(gate, saved.result, 'Host decision differs for ' + name)
    assert.ok(gate.checks.concept.passed)
    assert.equal(saved.run.model, model)
    assert.equal(saved.run.runtime, 'codex-sdk')
    assert.equal(saved.run.workflow, 'node-workflow')
    assert.equal(saved.run.state, gate.passed ? 'passed' : 'failed')
    assert.equal(saved.check.exitCode, gate.passed ? 0 : 1)
    assert.ok(saved.check.stdout.includes(saved.packetSha256))
    for (const check of Object.values(gate.checks))
      assert.ok(saved.check.stdout.includes(check.reason))
    assert.ok(!ids.has(saved.run.runId))
    ids.add(saved.run.runId)
    assert.equal(fileHash(join(evidence, name, 'readout.md')), saved.run.nodes[0].document.sha256)
    assert.equal(build.sha256, versionHash(base, name, latest), 'Changed game for ' + name)
    assert.equal(build.laneId, board.id)
    assert.equal(build.ticketRunIds.length, 4 + i)
    assert.ok(!ids.has(build.sha256))
    ids.add(build.sha256)
    const plan = read(join(evidence, 'board/plan.json'))
    assert.equal(plan.lane, board.id)
    assert.ok(Date.parse(plan.at) > Date.parse(concept.endedAt))
    assert.ok(plan.tickets.every((t) => t.status === 'todo'))
    if (i) {
      assert.deepEqual(build.ticketRunIds.slice(0, -1), previous.build.ticketRunIds)
      const ticket = board.tickets[3 + i]
      const change = read(join(evidence, 'changes/revision-' + versions[i - 1] + '.json'))
      assert.equal(change.id, ticket.id)
      assert.equal(change.basedOn, previous.build.sha256)
      assert.deepEqual(
        change.reviewIds,
        previous.reviews.map((r) => r.conversation)
      )
      for (const r of previous.reviews)
        for (const line of r.changes)
          assert.ok(change.detail.includes(line), 'Missing requested fix')
    }
    const accepted = read(join(evidence, 'board/' + board.tickets[3 + i].key + '-accepted.json'))
    assert.ok(accepted.tickets.every((t) => t.status === 'done'))
    for (const [j, id] of build.ticketRunIds.entries()) {
      assert.match(id, /^\d{8}-\d{6}\.\d+-ticket-[a-f0-9]+$/)
      const t = board.tickets[j]
      const actual = accepted.tickets.find((x) => x.id === t.id)
      const run = read(join(evidence, 'runs', id + '.json'))
      const check = read(join(evidence, 'checks', t.key + '.json'))
      assert.equal(run.state, 'passed')
      assert.equal(run.runtime, 'codex-sdk')
      assert.equal(run.model, model)
      assert.equal(run.ticket.status, 'review')
      assert.equal(run.ticketId, t.id)
      assert.equal(run.laneId, board.id)
      assert.equal(actual.sdkRunId, id)
      assert.equal(run.runId, id)
      assert.equal(check.runId, id)
      assert.equal(check.workspaceSha256, run.workspaceSha256)
      assert.equal(check.decision, 'advance')
      assert.deepEqual(run.ticket.deps, j ? [board.tickets[j - 1].id] : [])
      assert.ok(Date.parse(run.startedAt) > Date.parse(concept.endedAt))
      assert.ok(Date.parse(run.endedAt) <= Date.parse(build.capturedAt))
      if (j >= 4) {
        const prior = read(join(evidence, 'v' + (j - 3), 'release.json'))
        assert.ok(Date.parse(run.startedAt) >= Date.parse(prior.run.endedAt))
      }
    }
    for (const review of reviews) {
      assert.ok(Date.parse(review.endedAt) <= Date.parse(saved.run.startedAt))
      for (const id of [
        review.session,
        review.conversation,
        ...review.trials.flatMap((t) => [t.conversation, t.steerConversation])
      ]) {
        assert.ok(!ids.has(id), 'Repeated reviewer or conversation')
        ids.add(id)
      }
    }
    if (campaign) {
      assert.ok(Date.parse(campaign.endedAt) <= Date.parse(saved.run.startedAt))
      if (simulate && name === latest) {
        const readings = await replayPhysics(join(base, 'game'), campaign.flights)
        log(readings, 'position and speed samples match the 120 Hz physics replay.')
      }
      elapsed = gate.checks.duration.activeMs
    }
    log(
      name,
      reviews.map((r) => r.role + ' ' + r.verdict).join(' · '),
      gate.passed ? 'RELEASE' : 'HOLD (' + gate.blocked.join(', ') + ')'
    )
    previous = packet
  }
  assert.equal(previous.build.ticketRunIds.length, board.tickets.length)
  log(
    bytes,
    'archived files verified ·',
    board.tickets.length,
    'tickets ·',
    Math.floor(elapsed / 1000),
    'active seconds'
  )
  return { latest, elapsed, versions, decision: evaluate(previous) }
}

export function verifyOptions(args) {
  const trusted = args[0] === '--trust-game-code'
  const paths = trusted ? args.slice(1) : args
  if (paths.length > 1 || paths[0]?.startsWith('-') || (trusted && paths.length !== 1))
    throw Error('Usage: ./lab verify [--trust-game-code] [archive-directory]')
  return { base: paths.length ? resolve(paths[0]) : root, simulate: !paths.length || trusted }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { base, simulate } = verifyOptions(process.argv.slice(2))
  if (!simulate) console.log('Data-only archive check. Physics code will not be executed.')
  const signedFiles = join(base, 'integrity.json')
  if (existsSync(signedFiles))
    console.log(verifyManifest(base, signedFiles), 'distribution files match the handoff manifest.')
  if (existsSync(join(base, 'vendor/hyperplane')))
    console.log(verifyVendor(base), 'Hyperplane source files match the original export.')
  await verify(base, { simulate })
  const second = join(base, 'evidence/reproduction')
  if (existsSync(join(second, 'evidence/catalog.json'))) {
    console.log('Independent installation')
    await verify(second, { simulate })
    verifyIndependent(base, second)
    const supplemental = verifySupplemental(base)
    console.log(
      'Cue mismatches',
      supplemental.cues.join(' → '),
      '·',
      supplemental.touch,
      'touch checks · additional pitch approved before its tickets.'
    )
  }
}
