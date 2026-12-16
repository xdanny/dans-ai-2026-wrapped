import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import {
  api,
  gameHash,
  pick,
  read,
  receipt,
  root,
  state,
  target,
  waitRun,
  write
} from './common.mjs'

export async function step(script, ...args) {
  const child = spawn(process.execPath, [join(root, 'scripts', script + '.mjs'), ...args], {
    cwd: root,
    stdio: 'inherit'
  })
  const [code, signal] = await once(child, 'close')
  if (code !== 0) throw Error([script, ...args].join(' ') + ' stopped (' + (signal || code) + ')')
}
export const boardFile = join(state, 'board.json')
const ticketView = (t) => pick(t, 'id laneId title status deps sdkRunId createdAt updatedAt')
export async function enqueue(key, title, detail, extra = {}) {
  const plan = read(boardFile)
  if (plan.tickets.some((t) => t.key === key)) return
  const body = {
    laneId: plan.id,
    title,
    detail,
    priority: 3,
    deps: plan.tickets.slice(-1).map((t) => t.id)
  }
  if (Buffer.byteLength(title + '\n\n' + detail) > 15800)
    throw Error('Board change request is too long')
  const t = await api('tickets', body)
  plan.tickets.push({ id: t.id, key, title, ...extra })
  write(boardFile, plan)
  write(join(state, 'sessions/changes', key + '.json'), { id: t.id, key, title, detail, ...extra })
  console.log('Board queued', title)
}
export async function drain() {
  for (;;) {
    const plan = read(boardFile)
    const tickets = await api('lanes/' + plan.id + '/tickets')
    if (
      plan.tickets.length !== tickets.length ||
      !plan.tickets.every((t) => tickets.find((x) => x.id === t.id))
    )
      throw Error('Unexpected change to the lane')
    const entry = plan.tickets.find((t) => tickets.find((x) => x.id === t.id).status !== 'done')
    if (!entry) break
    const t = tickets.find((x) => x.id === entry.id)
    if (t.status === 'todo') {
      await step('board', 'work')
      continue
    }
    if (t.status === 'in_progress') {
      await waitRun(t.sdkRunId)
      continue
    }
    if (t.status !== 'review')
      throw Error('Supervision needed. Inspect ' + entry.title + ' (' + t.status + ').')
    const saved = join(state, 'sessions/runs', t.sdkRunId + '.json')
    if (!existsSync(saved)) {
      const { run } = await api('runs/' + t.sdkRunId)
      if (run.state !== 'passed' || run.options.ticketId !== entry.id)
        throw Error('Unexpected project task')
      write(saved, {
        ...receipt(run),
        key: entry.key,
        ticket: ticketView(t),
        workspaceSha256: gameHash(target)
      })
    }
    if (read(saved).workspaceSha256 !== gameHash(target)) throw Error('The review is stale')
    // A structural handoff between subtasks is distinct from approval of a build.
    // The host runs fixed checks. Agents cannot mark their own ticket complete.
    const section = ['motion', 'pilot', 'scene'].includes(entry.key) ? entry.key : 'game'
    await step('inspect', section)
    const result = read(
      join(state, 'inspections', section + '-' + gameHash(target).slice(0, 8) + '.json')
    )
    write(join(state, 'sessions/checks', entry.key + '.json'), {
      ...result,
      runId: t.sdkRunId,
      decision: 'advance',
      actor: 'lab supervisor · deterministic checks'
    })
    await step('board', 'accept', entry.key)
  }
}
if (process.argv[1]?.endsWith('/dispatch.mjs')) await drain()
