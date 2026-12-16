import { conceptApproved, model, sha } from './common.mjs'
import { GOAL, MONTHS, project, rate } from '../studio/reach.mjs'

const validHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const finite = (n) => typeof n === 'number' && Number.isFinite(n)
const detail = (s) => typeof s === 'string' && s.trim().length >= 12
const stamp = (t) => typeof t === 'string' && Number.isFinite(Date.parse(t))
const roles = ['designer', 'gamer']
export const gardens = ['Seedbeds', 'Twinfruit', 'Nectar Seas', 'Split Blooms', 'Starfall']
export const campaignOrder = Array.from({ length: 180 }, (_, i) => {
  const course = Math.floor(i / 6),
    hop = i % 6
  return (course >= 18 && course < 24 ? [0, 1] : [0]).map((branch) => ({ course, hop, branch }))
}).flat()
export const minimumMs = 1_200_000

// Only a complete, correctly timed campaign can justify a duration revision.
// Incomplete evidence must stop the supervisor before it spends another ticket.
export function needsMoreFlight(duration) {
  if (
    duration?.flights !== campaignOrder.length ||
    !Number.isSafeInteger(duration.activeMs) ||
    duration.activeMs <= 0 ||
    duration.passed !== (duration.activeMs >= minimumMs)
  )
    throw Error('Cannot route an invalid campaign. ' + (duration?.reason || 'Check the timing receipt.'))
  return duration.activeMs < minimumMs
}

export function hostOutput(name, hash, result) {
  const lines = [(result.passed ? 'RELEASE' : 'HOLD') + ' · ' + name + ' · evidence ' + hash]
  for (const [key, c] of Object.entries(result.checks))
    lines.push((c.passed ? 'PASS' : 'BLOCK') + ' · ' + key + ' · ' + c.reason)
  return lines.join('\n') + '\n'
}

// A release cannot certify its own distribution evidence. Audit the underlying
// documents and conservative rates before changing this application-owned list.
const auditedTitleStudies = new Set()

export function checkReach(reach, buildHash, allowlist = auditedTitleStudies) {
  const no = (reason) => ({ passed: false, reason })
  try {
    if (
      !validHash(buildHash) ||
      reach.goal !== GOAL ||
      reach.horizonMonths !== MONTHS ||
      !Array.isArray(reach.sources) ||
      reach.sources.length < 2 ||
      reach.sources.some((s) => !/^https:\/\//.test(s.url) || !detail(s.fact) || !detail(s.limit))
    )
      return no('A sourced 12-month projection is missing.')
    if (!Array.isArray(reach.scenarios) || reach.scenarios.length < 3)
      return no('Test a downside and an upside.')
    for (const s of reach.scenarios) project(reach.monthlyPlatformPlayers, s)
    const t = reach.titleEvidence
    if (!t)
      return no(
        'No placement or title-specific acquisition study supports 20 million distinct players.'
      )
    if (!allowlist.has(sha(JSON.stringify(t))))
      return no('The title study has no independent audit on file.')
    if (
      t.sha256 !== buildHash ||
      !stamp(t.reviewedAt) ||
      !detail(t.distinctPeopleMethod) ||
      !detail(t.reviewer) ||
      !['distribution', 'funnel', 'deduplication'].every((key) => validHash(t.documents?.[key])) ||
      !Number.isSafeInteger(t.audienceFloor) ||
      t.audienceFloor > reach.monthlyPlatformPlayers ||
      !Number.isSafeInteger(t.sample) ||
      t.sample <= 0
    )
      return no('The audited evidence is incomplete or belongs to a different build.')
    const { unique } = project(t.audienceFloor, t.lowerBounds)
    const { exposure, click, launch, newShare } = t.lowerBounds
    // Compare the unrounded estimate. 19,999,999.7 must stay below the bar.
    const floor = t.audienceFloor * exposure * click * launch * (1 + (MONTHS - 1) * newShare)
    if (floor < GOAL) return no('The conservative supported projection is below 20 million.')
    return { passed: true, reason: 'Audited lower case clears the target.', unique }
  } catch {
    return no('The reach evidence is malformed.')
  }
}

export function checkDuration(campaign, build) {
  const no = (reason) => ({ passed: false, reason, activeMs: 0, flights: 0 })
  try {
    if (!campaign) return no('No complete timed browser campaign for this build.')
    if (
      !validHash(build.sha256) ||
      campaign.sha256 !== build.sha256 ||
      campaign.method !== 'playwright-real-time' ||
      !stamp(campaign.startedAt) ||
      !stamp(campaign.endedAt) ||
      Date.parse(campaign.startedAt) < Date.parse(build.capturedAt) ||
      campaign.speed !== 1 ||
      !Array.isArray(campaign.flights) ||
      campaign.flights.length !== campaignOrder.length ||
      campaign.browserErrors?.length !== 0 ||
      !campaign.browser?.startsWith('Chromium ')
    )
      return no('A clean, complete real-time campaign must match this build.')
    const elapsed = Date.parse(campaign.endedAt) - Date.parse(campaign.startedAt)
    if (
      !campaign.controls?.allTrusted ||
      campaign.controls.launches !== campaignOrder.length ||
      !validHash(campaign.controls.digest)
    )
      return no('A complete trusted input record is required.')
    let activeMs = 0,
      last = 0
    const distinct = new Set()
    const counts = new Map()
    for (const [i, f] of campaign.flights.entries()) {
      const { course, hop, branch } = campaignOrder[i]
      if (
        f.branch !== branch ||
        f.course !== course ||
        f.hop !== hop ||
        f.garden !== gardens[Math.floor(course / 6)] ||
        f.outcome !== 'bloom' ||
        ![f.releaseMs, f.finishMs, f.flightMs, f.angle, f.power].every(finite) ||
        f.releaseMs < last ||
        f.finishMs <= f.releaseMs ||
        f.finishMs > elapsed + 100 ||
        f.flightMs <= 0 ||
        f.flightMs > 13_010 ||
        f.flightMs > f.finishMs - f.releaseMs + 125 ||
        !rate(f.power) ||
        f.power === 0 ||
        Math.abs(f.angle) > 65 ||
        f.trustedLaunch !== true ||
        f.pauses !== 0 ||
        !Array.isArray(f.samples) ||
        f.samples.length < 6
      )
        return no('Invalid, repeated, incomplete or accelerated flight ' + (i + 1) + '.')
      let prior = 0
      for (const row of f.samples) {
        if (
          !Array.isArray(row) ||
          row.length !== 4 ||
          !row.every(finite) ||
          row[0] <= prior ||
          row[0] - prior > 1_650 ||
          row[0] > f.flightMs + 1 ||
          row[3] < 0
        )
          return no('Missing or inconsistent position samples in flight ' + (i + 1) + '.')
        prior = row[0]
      }
      if (f.flightMs - prior > 1650 || !f.samples.some((row) => Math.hypot(row[1], row[2]) > 5))
        return no('No continuous motion through flight ' + (i + 1) + '.')
      distinct.add(sha(JSON.stringify(f.samples)))
      counts.set(f.garden, (counts.get(f.garden) || 0) + 1)
      last = f.finishMs
      // Credit only the smaller of monotonic host time and active simulation time.
      activeMs += Math.floor(Math.min(f.flightMs, f.finishMs - f.releaseMs))
    }
    if (
      distinct.size !== campaignOrder.length ||
      counts.size !== 5 ||
      [...counts].some(([name, n]) => n !== (name === 'Split Blooms' ? 72 : 36)) ||
      activeMs > elapsed + 100
    )
      return no('Campaign content or clock coverage is incomplete.')
    const passed = activeMs >= minimumMs
    return {
      passed,
      reason: passed
        ? 'Thirty courses cleared through browser controls.'
        : 'Under 20 minutes of successful flight.',
      activeMs,
      flights: distinct.size
    }
  } catch {
    return no('The duration evidence is malformed.')
  }
}

export function checkReviews(reviews, build) {
  const no = (reason) => ({ passed: false, reason, approved: [], invalid: true })
  try {
    if (!validHash(build.sha256) || !Array.isArray(reviews) || reviews.length !== 2)
      return no('Both independent playtests are required.')
    const approved = [],
      conversations = new Set(),
      sessions = new Set()
    for (const role of roles) {
      const r = reviews.find((row) => row.role === role)
      if (
        !r ||
        r.model !== model ||
        r.sha256 !== build.sha256 ||
        r.version !== build.name ||
        !validHash(r.session) ||
        !stamp(r.startedAt) ||
        !stamp(r.endedAt) ||
        Date.parse(r.startedAt) < Date.parse(build.capturedAt) ||
        Date.parse(r.endedAt) <= Date.parse(r.startedAt) ||
        !Array.isArray(r.trials) ||
        r.trials.length < 4 ||
        !detail(r.summary) ||
        !detail(r.limits) ||
        !detail(r.visualEvidence) ||
        !detail(r.telemetryEvidence) ||
        !Array.isArray(r.changes) ||
        !['approve', 'revise'].includes(r.verdict)
      )
        return no('Each role must play and review this exact build.')
      sessions.add(r.session)
      for (const id of [
        r.conversation,
        ...r.trials.flatMap((t) => [t.conversation, t.steerConversation])
      ]) {
        if (!validHash(id) || conversations.has(id))
          return no('Independent conversations are required.')
        conversations.add(id)
      }
      for (const t of r.trials) {
        if (
          !detail(t.observation) ||
          !detail(t.intent) ||
          !detail(t.inFlight) ||
          !Array.isArray(t.inputs) ||
          !t.inputs.length ||
          !t.inputs.every((e) => e.trusted === true) ||
          !['keydown', 'keyup'].every((type) =>
            t.inputs.some((e) => e.type === type && e.key === 'Space')
          ) ||
          !Array.isArray(t.frames) ||
          t.frames.length < 3 ||
          t.frames[0].phase !== 'aim' ||
          !['bloom', 'miss'].includes(t.outcome) ||
          (t.outcome === 'bloom' && t.frames.at(-1).phase !== 'bloom') ||
          !t.frames.every((f) => validHash(f.sha256) && typeof f.path === 'string') ||
          !t.frames.some(
            (f) => f.phase === 'flying' && finite(f.speed) && f.speed > 0 && finite(f.t) && f.t > 0
          )
        )
          return no('A review lacks a browser action, visual observation or measured motion.')
      }
      if (!r.trials.some((t) => t.outcome === 'bloom'))
        return no('Each reviewer must reach a blossom.')
      if (r.verdict === 'approve' && r.changes.length === 0) approved.push(role)
    }
    if (sessions.size !== 2) return no('The reviewers shared a session.')
    return {
      passed: approved.length === 2,
      approved,
      reason:
        approved.length === 2
          ? 'Both playtesters approved this build.'
          : 'Changes requested by ' + roles.filter((r) => !approved.includes(r)).join(' and ') + '.'
    }
  } catch {
    return no('The reviewer evidence is malformed.')
  }
}

export function evaluate(packet) {
  try {
    const { build, concept, reviews, campaign, reach } = packet
    const candidate =
      packet.schema === 1 &&
      /^v[1-9]\d*$/.test(build.name) &&
      validHash(build.sha256) &&
      stamp(build.capturedAt) &&
      Array.isArray(build.ticketRunIds) &&
      build.ticketRunIds.length >= 4 &&
      build.ticketRunIds.every((id) => typeof id === 'string' && id.includes('-ticket-')) &&
      new Set(build.ticketRunIds).size === build.ticketRunIds.length
    const idea =
      candidate &&
      conceptApproved(concept) &&
      stamp(concept.endedAt) &&
      Date.parse(concept.endedAt) <= Date.parse(build.capturedAt)
    const checks = {
      concept: {
        passed: !!idea,
        reason: idea
          ? 'Designer and gamer independently endorsed the concept.'
          : 'A valid Board build and both concept approvals are required.'
      },
      reviews: checkReviews(reviews, build),
      duration: checkDuration(campaign, build),
      reach: checkReach(reach, build.sha256)
    }
    const blocked = Object.keys(checks).filter((k) => checks[k].passed !== true)
    return { passed: blocked.length === 0, blocked, checks }
  } catch {
    return { passed: false, blocked: ['invalid packet'], checks: {} }
  }
}
