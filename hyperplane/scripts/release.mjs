import { join } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { root, state, read, receipt, savedWorkflow, text, write, sha, model } from './common.mjs'
import { loadVersion } from './versions.mjs'
import { digest, packetAt, synopsis } from './packet.mjs'
import { evaluate, hostOutput } from './gate.mjs'

// A local receipt is a record of what the host checked. On resume, recompute
// the decision from the evidence before reusing a result or opening a ticket.
export function checkRecordedRelease(record, packet, report) {
  const hash = digest(packet)
  const result = evaluate(packet)
  const { run, check } = record
  if (
    record.packetSha256 !== hash ||
    !isDeepStrictEqual(record.result, result) ||
    !/^\d{8}-\d{6}\.\d+-node-workflow-[a-f0-9]+$/.test(run.runId) ||
    run.model !== model ||
    run.runtime !== 'codex-sdk' ||
    run.workflow !== 'node-workflow' ||
    run.state !== (result.passed ? 'passed' : 'failed') ||
    run.passed !== result.passed ||
    run.nodes.length !== 2 ||
    run.nodes[0].id !== 'readout' ||
    run.nodes[1].id !== 'release' ||
    run.nodes[1].verification !== run.state ||
    run.nodes[0].document.sha256 !== sha(report) ||
    check.exitCode !== (result.passed ? 0 : 1) ||
    check.stdout !== hostOutput(packet.build.name, hash, result)
  )
    throw Error('Evidence or host decision changed after release review. Inspect the saved run.')
  return record
}

export async function release(name) {
  const { ev } = loadVersion(name)
  const packet = packetAt(join(state, 'sessions'), name)
  const hash = digest(packet),
    result = evaluate(packet)
  const done = join(ev, 'release.json')
  if (existsSync(done)) {
    return checkRecordedRelease(read(done), packet, text(join(ev, 'readout.md')))
  }
  const def = read(join(root, 'workflow/release.json'))
  def.nodes[1].check[1] = join(root, 'scripts/guard.mjs')
  const run = await savedWorkflow(def, { build: name, evidence: hash, results: synopsis(packet) })
  const host = run.doc.sdk.nodes.find((n) => n.id === 'release')?.verificationDetail
  const expected = result.passed ? 0 : 1
  if (
    (run.state === 'passed') !== result.passed ||
    host?.exitCode !== expected ||
    host.stdout !== hostOutput(name, hash, result) ||
    digest(packetAt(join(state, 'sessions'), name)) !== hash
  ) {
    throw Error(
      'Release check did not match the reviewed packet. Inspect ' +
        run.runId +
        ' before proceeding. ' +
        (host?.stderr || run.doc.sdk.error || '')
    )
  }
  const record = {
    packetSha256: hash,
    run: receipt(run),
    check: { exitCode: host.exitCode, durationMs: host.durationMs, stdout: host.stdout },
    result
  }
  const out = join(state, 'runs', run.runId, 'nodes/delivery/OUTPUTS')
  const report = text(join(out, 'readout.md'))
  checkRecordedRelease(record, packet, report)
  writeFileSync(join(ev, 'readout.md'), report)
  write(done, record)
  console.log(host.stdout)
  return record
}
if (process.argv[1]?.endsWith('/release.mjs')) await release(process.argv[2])
