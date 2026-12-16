// Fixed host acceptance program. No candidate code or model-generated decision
// is loaded. Resolve the saved request by the API-owned workspace and run id.
import { join, relative } from 'node:path'
import { realpathSync } from 'node:fs'
import { state, api, model } from './common.mjs'
import { digest, packetAt } from './packet.mjs'
import { evaluate, hostOutput } from './gate.mjs'
import { loadVersion } from './versions.mjs'

try {
  const sub = relative(realpathSync(join(state, 'runs')), realpathSync(process.cwd())).split('/')
  if (
    sub.length !== 5 ||
    sub.slice(1).join('/') !== 'nodes/delivery/OUTPUTS/release' ||
    !/^[a-z0-9.-]+$/.test(sub[0])
  )
    throw Error('Unknown managed workspace')
  const { run } = await api('runs/' + sub[0])
  const request = run.options.request
  if (
    run.state !== 'running' ||
    run.options.runtime !== 'codex-sdk' ||
    request.model !== model ||
    request.workflow !== 'node-workflow' ||
    realpathSync(join(request.workspace, 'release')) !== realpathSync(process.cwd())
  )
    throw Error('Unexpected SDK launch')
  const { build, evidence } = request.slots
  const base = join(state, 'sessions')
  const packet = packetAt(base, build)
  if (digest(packet) !== evidence || loadVersion(build).build.sha256 !== packet.build.sha256)
    throw Error('The model and host reviewed different bytes')
  const result = evaluate(packet)
  process.stdout.write(hostOutput(build, evidence, result))
  process.exitCode = result.passed ? 0 : 1
} catch (e) {
  console.error('INVALID EVIDENCE · ' + e.message)
  process.exitCode = 2
}
