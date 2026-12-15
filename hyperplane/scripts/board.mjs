import { join } from 'node:path'
import { conceptDefinition, sameBrief } from './idea.mjs'
import { cpSync, copyFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import {
  api,
  sha,
  conceptApproved,
  checkConcept,
  gameHash,
  pick,
  read,
  receipt,
  root,
  savedWorkflow,
  state,
  target,
  text,
  waitRun,
  write
} from './common.mjs'

const command = process.argv[2]
const board = join(state, 'board.json')
const conceptPath = join(state, 'concept-id')
const project = 'Flight Lab'
const work = (name) => join(root, 'workflow', name)
const record = join(state, 'sessions')
const ticketView = (t) => pick(t, 'id laneId title status deps sdkRunId createdAt updatedAt')
async function snapshot(id, tag) {
  const tickets = await api('lanes/' + id + '/tickets')
  const view = tickets.map(ticketView)
  write(join(record, 'board', tag + '.json'), {
    at: new Date().toISOString(),
    lane: id,
    tickets: view
  })
  return tickets
}
function seed() {
  const dir = join(root, 'evidence/concept'),
    file = join(dir, 'run.json')
  if (sha(text(file)) !== '541a593a8acc071eda9b11b4784011e3332ca4bf7575d25562df9ef34f342f09')
    throw Error('Concept receipt changed')
  const rec = read(file)
  if (!conceptApproved(rec)) throw Error('Both concept reviews must pass first')
  const files = rec.nodes.map((n) => text(join(dir, n.document.path)))
  if (files.some((f, i) => sha(f) !== rec.nodes[i].document.sha256))
    throw Error('A reviewed concept document changed')
  return { rec, files }
}
async function concept() {
  if (text(conceptPath) === 'seed') return seed()
  const { run } = await api('runs/' + text(conceptPath))
  if (!sameBrief(run)) throw Error('Different concept workflow')
  return checkConcept(run)
}
if (command === 'seed') {
  if (existsSync(conceptPath)) throw Error('Concept already selected')
  const { rec } = seed()
  writeFileSync(conceptPath, 'seed')
  console.log('Reusing the original approved pitch from', rec.runId)
} else if (command === 'concept' || command === 'fresh-pitch') {
  if (existsSync(conceptPath))
    throw Error('A concept already exists here. Review it before starting a fresh lab.')
  const run = await savedWorkflow(conceptDefinition(command === 'fresh-pitch'))
  writeFileSync(conceptPath, run.runId)
  console.log(checkConcept(run).rec)
} else if (command === 'plan') {
  if (existsSync(board)) throw Error('A Board lane already exists')
  const { rec, files } = await concept()
  write(join(record, 'concept', 'run.json'), rec)
  const names = ['brief.md', 'designer.md', 'gamer.md']
  for (const [i, n] of rec.nodes.entries()) {
    writeFileSync(join(record, 'concept', n.document.path), files[i])
    writeFileSync(join(target, names[i]), files[i])
  }
  mkdirSync(join(target, 'assets'), { recursive: true })
  copyFileSync(join(root, 'game/assets/pilot.png'), join(target, 'assets/pilot.png'))
  const lane = await api('lanes', {
    name: 'The Gravity Orchard',
    description: 'Pippa Thrum · build a playable orbital garden',
    project,
    targetRoot: target
  })
  const plan = { id: lane.id, name: lane.name, tickets: [] }
  write(board, plan)
  for (const { key, title } of read(work('board.json'))) {
    const t = await api('tickets', {
      laneId: lane.id,
      title,
      detail: text(work(key + '.md')),
      priority: 2,
      deps: plan.tickets.slice(-1).map((t) => t.id)
    })
    plan.tickets.push({ id: t.id, key, title })
    write(board, plan)
  }
  await snapshot(lane.id, 'plan')
  console.log(plan)
} else if (command === 'work') {
  await concept()
  const plan = read(board)
  const tickets = await api('lanes/' + plan.id + '/tickets')
  if (tickets.some((t) => t.status === 'in_progress' || t.status === 'review'))
    throw Error('Inspect the pending change first')
  const pending = plan.tickets.find((t) => tickets.find((x) => x.id === t.id)?.status === 'todo')
  if (!pending) throw Error('No Board work is queued')
  if (pending.key === 'game' || pending.key.startsWith('revision-'))
    cpSync(join(root, 'game/assets/fonts'), join(target, 'assets/fonts'), { recursive: true })
  if (pending.key === 'game') {
    const doc = join(target, 'FLIGHT.md'),
      direction = text(work('art-direction.md'))
    if (!text(doc).includes(direction)) writeFileSync(doc, text(doc) + '\n' + direction)
  }
  const result = await api('lanes/' + plan.id + '/work', { count: 1, engine: 'codex-sdk' })
  if (result.ticketId !== pending.id) throw Error('Unexpected ticket claim')
  await snapshot(plan.id, pending.key + '-working')
  console.log(pending.title, result)
  const run = await waitRun(result.runId)
  const after = (await snapshot(plan.id, pending.key + '-review')).find((t) => t.id === pending.id)
  const entry = {
    ...receipt(run),
    key: pending.key,
    ticket: ticketView(after),
    workspaceSha256: gameHash(target)
  }
  write(join(record, 'runs', result.runId + '.json'), entry)
  if (run.state !== 'passed' || after.status !== 'review')
    throw Error(run.doc.sdk.error || 'Worker stopped')
  console.log('Ticket ready for host inspection.', pending.key)
} else if (command === 'accept') {
  const plan = read(board)
  const selected = plan.tickets.find((t) => t.key === process.argv[3])
  if (!selected) throw Error('Choose a ticket by key')
  const t = await api('tickets/' + selected.id)
  const rec = read(join(record, 'runs', t.sdkRunId + '.json'))
  if (
    rec.state !== 'passed' ||
    t.status !== 'review' ||
    rec.ticket.id !== selected.id ||
    rec.workspaceSha256 !== gameHash(target)
  )
    throw Error('Pending work has changed or is not in review')
  const done = await api(
    'tickets/' + t.id,
    { status: 'done', expectedRunId: t.sdkRunId, expectedUpdatedAt: t.updatedAt },
    'PATCH'
  )
  await snapshot(plan.id, selected.key + '-accepted')
  console.log(done.title, done.status)
} else throw Error('Use seed, concept, fresh-pitch, plan, work, or accept KEY')
