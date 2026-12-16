import { join, relative, sep } from 'node:path'
import { existsSync, readdirSync, statSync, realpathSync } from 'node:fs'
import { state, read, text, sha } from './common.mjs'

// A read-only view over public receipts. Never inspect a model session, the
// application log, database rows, or the builder's unfinished source.
const get = (p) => (existsSync(p) ? read(p) : null)
const latest = (p, pattern) =>
  existsSync(p)
    ? readdirSync(p)
        .filter((n) => pattern.test(n))
        .map((n) => join(p, n))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    : null
const ongoing = (path) => {
  try {
    const id = Number(text(path))
    if (!Number.isSafeInteger(id) || id < 2) return false
    process.kill(id, 0)
    return true
  } catch {
    return false
  }
}
const activity = {
  motion: [
    'Gravity in motion.',
    'Codex is mapping thirty courses. The host tests the physics before handing off the next ticket.'
  ],
  pilot: [
    'Meet Pippa.',
    'The character ticket turns the portrait into a Three.js pilot with sapphire quills and a working jetpack.'
  ],
  scene: [
    'A garden in orbit.',
    'The stage ticket adds moving fruit, a prediction arc and a camera that follows Pippa.'
  ],
  game: [
    'Connect the controls.',
    'The host will launch Pippa in Chromium and check that she can reach the first blossom.'
  ]
}

export function progress(base = state) {
  const session = join(base, 'sessions')
  const board = get(join(base, 'board.json'))
  const port = Number(get(join(base, 'port')) ?? 46251)
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw Error('Invalid board port')
  const running = ongoing(join(base, 'supervisor.pid'))
  const runtime = ongoing(join(base, 'running'))
  const current = { url: 'http://127.0.0.1:' + port, online: runtime, running }
  let photo
  const story = (label, title, body, more = {}) => {
    if (photo) {
      const real = realpathSync(photo)
      if (!real.startsWith(realpathSync(base) + sep) || !real.endsWith('.jpg'))
        throw Error('Unexpected image')
      current.frame = sha(relative(base, photo)).slice(0, 16)
    }
    return { public: { ...current, label, title, body, ...more }, photo }
  }
  if (!board)
    return running
      ? story(
          'Concept review',
          'Two votes to build.',
          'The Board opens only after independent assessments from a game designer and a gamer.'
        )
      : story(
          'Live workspace',
          'Ready for a pitch.',
          'Start the supervised workflow in this checkout with ./lab auto.'
        )
  const menu = join(session, 'board')
  const snapshots = latest(menu, /^[a-z0-9-]+\.json$/)
  const tickets = get(snapshots || join(menu, 'plan.json'))?.tickets || []
  const task = board.tickets.find((t) => !tickets.some((q) => q.id === t.id && q.status === 'done'))
  const inspections = join(base, 'inspections')
  photo = latest(inspections, /^(game|pilot|scene)-[a-f0-9]{8}\.jpg$/)
  if (task) {
    const t = tickets.find((q) => q.id === task.id)
    if (t?.sdkRunId) current.run = t.sdkRunId
    const n = board.tickets.indexOf(task) + 1
    const note =
      t?.status === 'review'
        ? 'Checking the work'
        : t?.status === 'blocked'
          ? 'Needs attention'
          : running
            ? 'Building'
            : 'Waiting'
    const [title, description] = activity[task.key] || [
      'Back to the Board.',
      task.title + '. Another build will need fresh votes from both AI playtesters.'
    ]
    if (!running)
      return story(
        'Ticket ' + n + ' · Waiting',
        title,
        'The supervisor has stopped. Inspect the current ticket on the Board before resuming with ./lab auto.'
      )
    if (task.key.startsWith('revision-v')) {
      const v = task.key.slice(9)
      const rows = ['designer', 'gamer']
        .map((r) => get(join(session, v, r + '.json')))
        .filter(Boolean)
      const change = rows.find((r) => r.changes.length)
      if (change)
        return story('Ticket ' + n + ' · ' + note, title, change.changes[0], {
          source: 'Requested by the AI ' + change.role + ' on ' + v
        })
    }
    return story('Ticket ' + n + ' · ' + note, title, description)
  }
  const name = readdirSync(session)
    .filter((s) => /^v[1-9]\d*$/.test(s))
    .sort((a, b) => b.slice(1) - a.slice(1))[0]
  if (!name)
    return story(
      'Build inspection',
      'First launch.',
      'The host is checking the game before the independent playtests.'
    )
  const dir = join(session, name)
  if (!existsSync(join(dir, 'build.json')))
    return story(
      'Build inspection',
      'Checking files.',
      'Freezing the same playable game for both reviewers.'
    )
  const rows = ['designer', 'gamer'].map((r) => get(join(dir, r + '.json'))).filter(Boolean)
  const release = get(join(dir, 'release.json'))
  const scratch = join(base, 'timing-' + name)
  photo =
    latest(join(dir, 'frames'), /^(designer|gamer)-\d+-(pass|flight|aim|result|ring)\.jpg$/) ||
    photo
  const campaign = get(join(dir, 'duration.json')) || get(join(scratch, 'progress.json'))
  if (campaign)
    photo = latest(dir, /^timed-\d\d\.jpg$/) || latest(scratch, /^timed-\d\d\.jpg$/) || photo
  const playable = '/candidate/' + name + '/'
  const stage = name + ' · '
  if (release) {
    const { result } = release
    // At the release decision keep a completed landing in view. A timed
    // pass may have skipped the optional bonus while reaching the blossom.
    const landed = rows
      .flatMap((r) => r.trials ?? [])
      .find((t) => t.outcome === 'bloom')
      ?.frames.at(-1)
    if (
      landed?.phase === 'bloom' &&
      /^frames\/(designer|gamer)-\d+-result\.jpg$/.test(landed.path)
    ) {
      const file = join(dir, landed.path)
      if (existsSync(file)) photo = file
    }
    const message = result.blocked.map((k) => result.checks[k].reason).join(' ')
    const settings = { run: release.run.runId, playable, checked: true }
    if (result.passed)
      return story(
        stage + 'Release check',
        'All checks passed.',
        'No automatic publication takes place.',
        settings
      )
    if (result.blocked.includes('reviews'))
      return story(stage + 'Playtest decision', 'Changes requested.', message, settings)
    if (result.blocked.includes('duration'))
      return story(stage + 'Release check', 'More evidence needed.', message, settings)
    return story(stage + 'Release check', 'Playable. Release held.', message, settings)
  }
  if (campaign) {
    const count = campaign.flights.length
    const elapsed = campaign.flights.reduce(
      (sum, f) => sum + Math.min(f.flightMs, f.finishMs - f.releaseMs),
      0
    )
    const span =
      Math.floor(elapsed / 60000) + ':' + String(Math.floor(elapsed / 1000) % 60).padStart(2, '0')
    return story(
      stage + (count === 216 ? 'Release review' : 'Timed campaign'),
      span + ' in flight.',
      'Both AI testers approved. The browser pilot has completed ' +
        count +
        ' of 216 deliveries. Only active flight counts.',
      { source: campaign.flights.at(-1)?.garden + ' · updates after each set of six', playable }
    )
  }
  const count = existsSync(join(dir, 'frames'))
    ? readdirSync(join(dir, 'frames')).filter((n) => n.endsWith('-result.jpg')).length
    : 0
  if (rows.length === 2) {
    const ok = rows.every((r) => r.verdict === 'approve')
    return story(
      stage + 'Playtests',
      ok ? 'Both said yes.' : 'Reading the verdicts.',
      ok
        ? 'The two AI reviewers approved this build. Duration and audience checks remain.'
        : 'Hyperplane is checking both playtests before deciding what goes back to the Board.',
      { playable }
    )
  }
  return story(
    stage + 'Independent playtests',
    'Two fresh browsers.',
    count +
      ' of 8 attempts recorded. Each AI reviewer chooses an angle, charge and steering action, then inspects the result.',
    { playable }
  )
}
