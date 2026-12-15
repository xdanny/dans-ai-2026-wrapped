import { supplyThree } from './library.mjs'
import { join, extname } from 'node:path'
import { copyFileSync, mkdirSync, cpSync, existsSync, readdirSync, lstatSync } from 'node:fs'
import { gameHash, root, target, state, write, read, sha, text, api } from './common.mjs'

export function version(name) {
  if (!/^v[1-9]\d*$/.test(name)) throw Error('Use v1, v2, ...')
  const dir = join(state, 'versions', name),
    ev = join(state, 'sessions', name)
  return { dir, ev, name }
}
export function loadVersion(name) {
  const v = version(name)
  const build = read(join(v.ev, 'build.json'))
  if (build.name !== name || gameHash(v.dir) !== build.sha256)
    throw Error('Build changed after capture')
  return { ...v, build }
}
export function copyGameFiles(source, dir) {
  for (const name of readdirSync(source)) {
    if (name.includes('.test.')) continue
    if (name !== 'pippa.svg' && !['.mjs', '.html', '.css'].includes(extname(name))) continue
    if (!lstatSync(join(source, name)).isFile()) throw Error('Unexpected game file')
    copyFileSync(join(source, name), join(dir, name))
  }
}

export async function freeze(name) {
  const { dir, ev } = version(name)
  if (existsSync(dir)) throw Error('This build is frozen. Use a new version.')
  const board = read(join(state, 'board.json'))
  const tickets = await api('lanes/' + board.id + '/tickets')
  if (
    tickets.some((t) => t.status !== 'done') ||
    tickets.length < 4 ||
    board.tickets.some((t) => !tickets.find((q) => q.id === t.id && q.sdkRunId))
  )
    throw Error('Every implementation ticket requires a completed SDK run and review')
  for (const name of [
    'game.mjs',
    'index.html',
    'physics.mjs',
    'courses.mjs',
    'pilot.mjs',
    'stage.mjs',
    'style.css'
  ])
    if (!existsSync(join(target, name))) throw Error('Missing ' + name)
  mkdirSync(dir, { recursive: true })
  copyGameFiles(target, dir)
  cpSync(join(root, 'game/assets'), join(dir, 'assets'), { recursive: true })
  supplyThree(dir)
  const build = {
    name,
    sha256: gameHash(dir),
    capturedAt: new Date().toISOString(),
    laneId: board.id,
    ticketRunIds: board.tickets.map((t) => tickets.find((q) => q.id === t.id).sdkRunId)
  }
  write(join(ev, 'build.json'), build)
  console.log(build)
}
if (process.argv[1]?.endsWith('/versions.mjs')) await freeze(process.argv[2])
