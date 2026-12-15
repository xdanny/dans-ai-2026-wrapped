import { fileURLToPath } from 'node:url'
import { join, dirname, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const state = join(root, '.lab/state'),
  target = join(state, 'target')
export const model = 'gpt-6.3-astra',
  origin =
    'http://127.0.0.1:' +
    Number(
      process.env.LAB_PORT ||
        process.env.HYPERPLANE_ADDR?.match(/^127[.]0[.]0[.]1:(\d+)$/)?.[1] ||
        46251
    )
export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
export const write = (file, object) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(object, null, 2) + '\n')
}
export const text = (file) => readFileSync(file, 'utf8')
export const pick = (object, keys) =>
  Object.fromEntries(
    keys
      .split(' ')
      .filter((k) => object[k] !== undefined)
      .map((k) => [k, object[k]])
  )
export function fileList(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .flatMap((f) => {
      if (f.isSymbolicLink()) throw Error('Unexpected symlink ' + f.name)
      const path = join(prefix, f.name)
      return f.isDirectory() ? fileList(dir, path) : [path]
    })
}
export function gameHash(dir) {
  return sha(
    fileList(dir)
      .map((name) => name + '\0' + sha(readFileSync(join(dir, name))) + '\n')
      .join('')
  )
}
export async function api(route, body, method = body ? 'POST' : 'GET') {
  const r = await fetch(origin + '/api/' + route, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  })
  if (!r.ok)
    throw Error(method + ' ' + route + ' (' + r.status + '): ' + (await r.text()).slice(0, 600))
  return r.json()
}
export async function waitRun(id) {
  const expires = Date.now() + 45 * 60 * 1000
  let last
  while (Date.now() < expires) {
    const { run } = await api('runs/' + id)
    const status =
      run.doc.sdk.nodes?.map((n) => n.id + ' ' + n.phase).join(' · ') || run.doc.sdk.phase
    if (status !== last) console.log(id, status)
    last = status
    if (run.state !== 'running') return run
    await delay(1500)
  }
  throw Error('Timed out waiting for ' + id + '. Inspect the Board before continuing.')
}
export function receipt(run) {
  const { sdk } = run.doc,
    req = run.options.request
  if (run.options.runtime !== 'codex-sdk' || req.model !== model)
    throw Error('Unrecognised SDK runtime')
  return {
    ...pick(run, 'runId state startedAt endedAt durationMs workflowName runNumber'),
    ...pick(run.options, 'runtime ticketId laneId'),
    ...pick(req, 'workflow model runtimeFingerprint'),
    ...pick(sdk, 'phase passed attempts definitionFingerprint verification'),
    ...(sdk.nodes
      ? {
          nodes: sdk.nodes.map((n) => ({
            ...pick(n, 'id title phase document verification attempts findings'),
            conversation: n.threadId ? sha(n.threadId) : null
          }))
        }
      : {}),
    ...(sdk.threadId ? { conversation: sha(sdk.threadId) } : {})
  }
}
export function conceptApproved(c) {
  if (
    c?.model !== model ||
    c.runtime !== 'codex-sdk' ||
    c.state !== 'passed' ||
    c.phase !== 'passed' ||
    c.passed !== true ||
    c.workflow !== 'node-workflow' ||
    c.nodes?.length !== 3
  )
    return false
  const ids = ['pitch', 'designer', 'gamer']
  return (
    ids.every((id, i) => {
      const node = c.nodes[i]
      return (
        node?.id === id &&
        node.phase === 'passed' &&
        /^[a-f0-9]{64}$/.test(node.conversation) &&
        node.document?.path === id + '.md' &&
        /^[0-9a-f]{64}$/.test(node.document.sha256) &&
        (!i ||
          (node.findings?.length > 0 &&
            node.findings.some((f) => f.startsWith('CONFIRMED — ')) &&
            !node.findings.some((f) => f.startsWith('FAIL — '))))
      )
    }) && new Set(c.nodes.map((n) => n.conversation)).size === 3
  )
}
export function checkConcept(run) {
  const rec = receipt(run)
  if (!conceptApproved(rec)) throw Error('Concept gate closed. Both independent checks must pass.')
  const dir = join(state, 'runs', run.runId, 'nodes/delivery/OUTPUTS')
  const files = rec.nodes.map((n) => text(join(dir, n.document.path)))
  if (files.some((f, i) => sha(f) !== rec.nodes[i].document.sha256))
    throw Error('A concept document changed after its check')
  return { rec, files }
}
export async function savedWorkflow(definition, slots = {}) {
  const stored = (await api('workflows')).find((w) => w.name === definition.name)
  const w = stored || (await api('workflows', definition))
  if (stored) {
    const norm = (object) =>
      JSON.parse(
        JSON.stringify(object, (k, v) =>
          v && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(Object.entries(v).sort())
            : v
        )
      )
    const { isDeepStrictEqual } = await import('node:util')
    for (const k of Object.keys(definition))
      if (!isDeepStrictEqual(norm(w[k]), norm(definition[k])))
        throw Error('Saved ' + w.name + ' differs in ' + k + '. Review the live definition.')
  }
  const { runId } = await api('run', { sourceWorkflowId: w.id, revision: w.revision, slots })
  return waitRun(runId)
}
