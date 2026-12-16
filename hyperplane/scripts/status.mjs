import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { read, state, origin, api } from './common.mjs'
const board = join(state, 'board.json')
if (!existsSync(join(state, 'running'))) console.log('Live server stopped.')
else {
  console.log(origin + '/board')
  if (existsSync(board)) {
    const plan = read(board)
    for (const t of await api('lanes/' + plan.id + '/tickets'))
      console.log(t.status.padEnd(13), t.title)
  } else console.log('No implementation lane yet.')
}
const s = join(state, 'sessions')
if (existsSync(s))
  for (const name of readdirSync(s)
    .filter((k) => /^v[1-9]\d*$/.test(k))
    .sort((a, b) => a.slice(1) - b.slice(1))) {
    const get = (path) => (existsSync(path) ? read(path) : null)
    const doc = (file) => get(join(s, name, file + '.json'))
    const flights =
      (doc('duration') || get(join(state, 'timing-' + name, 'progress.json')))?.flights.length ?? 0
    console.log(
      name,
      ...['designer', 'gamer'].map((r) => r + ' ' + (doc(r)?.verdict ?? 'pending')),
      flights + '/216 flights'
    )
    if (doc('release')) console.log(doc('release').check.stdout.trim())
  }
