import { join, dirname } from 'node:path'
import {
  mkdirSync,
  existsSync,
  cpSync,
  readdirSync,
  readFileSync,
  copyFileSync,
  mkdtempSync
} from 'node:fs'
import { root, state, read, sha, fileList, write, text } from './common.mjs'
import { loadVersion } from './versions.mjs'
import { packetAt } from './packet.mjs'
import { checkRecordedRelease } from './release.mjs'

// Export only explicitly allowed receipts. No database, run directory, SDK
// event stream, model context, workspace history or login enters the archive.
const sessions = join(state, 'sessions')
const board = read(join(state, 'board.json'))
const versions = readdirSync(sessions)
  .filter((s) => /^v[1-9]\d*$/.test(s))
  .sort((a, b) => a.slice(1) - b.slice(1))
const latest = versions.at(-1)
if (!latest || !existsSync(join(sessions, latest, 'release.json')))
  throw Error('Wait for a sealed release check')
const dir = mkdtempSync(join(state, 'archive-'))
const out = join(dir, 'evidence')
const keep = (path, from = join(sessions, path)) => {
  if (!/^[A-Za-z0-9./_-]+$/.test(path) || path.includes('..')) throw Error('Invalid archive name')
  if (
    /\.(json|md|mjs|css|html)$/.test(path) &&
    /\/(home|Users)\/|\bsk-[a-zA-Z0-9_-]{18,}|-----BEGIN [A-Z ]*PRIVATE KEY|<private_reasoning>/i.test(
      text(from)
    )
  )
    throw Error('Review ' + path + ' for private data')
  const target = join(out, path)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(from, target)
}
for (const row of ['run.json', 'pitch.md', 'designer.md', 'gamer.md']) keep('concept/' + row)
for (const group of ['board', 'changes', 'checks', 'decisions', 'runs']) {
  if (!existsSync(join(sessions, group))) continue
  for (const name of readdirSync(join(sessions, group)))
    if (/^[.\w-]+\.json$/.test(name)) keep(group + '/' + name)
}
if (existsSync(join(sessions, 'interruptions.json'))) keep('interruptions.json')
for (const name of versions) {
  const v = loadVersion(name)
  const packet = packetAt(sessions, name)
  const receipt = read(join(v.ev, 'release.json'))
  checkRecordedRelease(receipt, packet, text(join(v.ev, 'readout.md')))
  for (const file of ['build.json', 'designer.json', 'gamer.json', 'release.json', 'readout.md'])
    keep(name + '/' + file)
  for (const r of packet.reviews)
    for (const f of [r.title, ...r.trials.flatMap((t) => t.frames)]) keep(name + '/' + f.path)
  if (packet.campaign) {
    for (const f of packet.campaign.photos) keep(name + '/' + f.path)
    for (const file of ['duration.json', 'controls.json.gz']) keep(name + '/' + file)
  }
  const memo = join(state, 'runs', receipt.run.runId, 'nodes/delivery/OUTPUTS/release/decision.md')
  if (existsSync(memo)) keep(name + '/decision.md', memo)
  // Older versions use the same portrait, fonts and Three.js distribution.
  // Source snapshots include their real HTML, styles and executable modules.
  if (name === latest) cpSync(v.dir, join(dir, 'game'), { recursive: true })
  else
    for (const file of fileList(v.dir))
      if (!file.includes('/')) keep(name + '/source/' + file, join(v.dir, file))
}
write(join(out, 'catalog.json'), { schema: 1, versions, latest, board })
const manifest = Object.fromEntries(
  fileList(dir).map((name) => [name, sha(readFileSync(join(dir, name)))])
)
write(join(out, 'receipts.json'), manifest)
console.log('Local archive prepared for private review under .lab/state/' + dir.split('/').at(-1))
