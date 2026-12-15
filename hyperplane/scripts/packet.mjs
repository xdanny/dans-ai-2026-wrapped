import { join, sep } from 'node:path'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { read, root, sha } from './common.mjs'
import { evaluate } from './gate.mjs'
import { readControls, validateTrial } from './inputs.mjs'
import { project } from '../studio/reach.mjs'

export function packetAt(base, name) {
  if (!/^v[1-9]\d*$/.test(name)) throw Error('Invalid release name')
  const dir = join(base, name),
    build = read(join(dir, 'build.json'))
  if (build.name !== name) throw Error('Candidate name mismatch')
  const concept = read(join(base, 'concept/run.json'))
  for (const node of concept.nodes) {
    if (node.document.path !== node.id + '.md' || !/^(pitch|designer|gamer)$/.test(node.id))
      throw Error('Unexpected concept file')
    if (sha(readFileSync(join(base, 'concept', node.document.path))) !== node.document.sha256)
      throw Error('Concept record drift')
  }
  const reviews = ['designer', 'gamer'].map((role) => read(join(dir, role + '.json')))
  for (const r of reviews) {
    for (const t of r.trials) validateTrial(t)
    for (const f of [r.title, ...r.trials.flatMap((t) => t.frames)]) {
      if (
        !/^frames\/(designer|gamer)-[a-zA-Z0-9-]+\.jpg$/.test(f.path) ||
        !f.path.startsWith('frames/' + r.role + '-')
      )
        throw Error('Unexpected frame path')
      const file = realpathSync(join(dir, f.path))
      if (!file.startsWith(realpathSync(dir) + sep) || sha(readFileSync(file)) !== f.sha256)
        throw Error('Playtest image changed')
    }
  }
  const duration = join(dir, 'duration.json')
  const campaign = existsSync(duration) ? read(duration) : null
  if (campaign) {
    readControls(dir, campaign)
    if (campaign.photos.length !== 5) throw Error('Missing garden captures')
    for (const [i, p] of campaign.photos.entries()) {
      if (
        p.course !== 6 * i ||
        p.hop !== 0 ||
        p.path !== 'timed-' + String(p.course + 1).padStart(2, '0') + '.jpg' ||
        sha(readFileSync(join(dir, p.path))) !== p.sha256
      )
        throw Error('Campaign image changed')
    }
  }
  const reach = read(join(root, 'workflow/reach.json'))
  return { schema: 1, build, concept, reviews, campaign, reach }
}
export const digest = (packet) => sha(JSON.stringify(packet))
export function synopsis(packet) {
  const r = packet.reach,
    gate = evaluate(packet)
  return JSON.stringify({
    build: packet.build.name,
    buildSha256: packet.build.sha256,
    playtests: packet.reviews.map((row) => ({
      role: row.role + ' (Codex AI)',
      buildSha256: row.sha256,
      approvedExactBuild:
        row.sha256 === packet.build.sha256 && gate.checks.reviews.approved.includes(row.role),
      verdict: row.verdict,
      summary: row.summary,
      changes: row.changes
    })),
    duration: gate.checks.duration,
    hypotheticalFirstYearPlayers: r.scenarios.map((s) => [
      s.name,
      project(r.monthlyPlatformPlayers, s).unique
    ]),
    titleEvidence: gate.checks.reach.reason
  })
}
