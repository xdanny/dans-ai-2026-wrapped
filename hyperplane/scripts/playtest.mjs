import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { model, root, sha, read, write, pick } from './common.mjs'
import { consult, string, fields, choices, list, roles } from './reviewer.mjs'
import { loadVersion } from './versions.mjs'
import { play } from './controller.mjs'

const launch = fields({
  observation: string,
  intent: string,
  aiming: choices(['leave dial', 'follow visible hint', 'manual keys']),
  key: choices(['ArrowLeft', 'ArrowRight']),
  presses: { type: 'integer', minimum: 0, maximum: 55 },
  charge: choices(['full', '480', '320'])
})
const steer = fields({
  observation: string,
  key: choices(['coast', 'ArrowLeft', 'ArrowRight']),
  ms: choices(['60', '140', '280', '500']),
  pollen: choices(['ignore', 'tap at flash', 'tap after 400 ms']),
  focus: string
})
const verdict = fields({
  verdict: choices(['approve', 'revise']),
  summary: string,
  visualEvidence: string,
  telemetryEvidence: string,
  changes: list(string, 0, 4),
  suggestions: list(string, 0, 3),
  limits: string
})
const now = () => new Date().toISOString()
const short = (t) =>
  pick(
    t,
    'phase garden title course hop angle charge launchHint lock speed fuel t position assists score branch'
  )
const labels = (t) => JSON.stringify(short(t))
const recipe = read(join(root, 'workflow/playtest.json'))
const publicInfo = (t) => ({
  intent: t.intent,
  observed: t.observation,
  during: t.inFlight,
  outcome: t.outcome,
  peak: t.peak,
  events: t.events,
  course: t.course,
  hop: t.hop,
  controls: t.controls
})

// An absent control is different from a supported but currently closed window.
// Read only the same cue the player sees, without deriving a time from the orbit.
export function harvestCue(t) {
  if (Object.hasOwn(t, 'harvest')) return Boolean(t.harvest)
  if (Object.hasOwn(t, 'harvestWindow')) return Boolean(t.harvestWindow)
  if (Object.hasOwn(t, 'ringOpen')) return Boolean(t.ringOpen)
  return undefined
}

export function verdictFrames(trial) {
  const frames = trial.frames
  return [
    frames[0],
    frames.find((f) => f.path.endsWith('-ring.jpg')) || frames.at(-2),
    frames.at(-1),
    ...(trial.recovery ? [trial.recovery] : [])
  ]
}

export async function playtest(name, role) {
  if (!Object.hasOwn(roles, role)) throw Error('Use designer or gamer')
  const { ev, dir, build } = loadVersion(name)
  const output = join(ev, role + '.json')
  if (existsSync(output)) return read(output)
  if (existsSync(join(ev, 'release.json'))) throw Error('Evidence is sealed')
  const index = Number(name.slice(1))
  const priorPath = join(ev, '..', 'v' + (index - 1), role + '.json')
  const prior = existsSync(priorPath) ? read(priorPath) : null
  const requests = prior
    ? 'Your previous review asked for ' +
      JSON.stringify({ required: prior.changes, suggestions: prior.suggestions }) +
      '. Check these fixes personally. Do not assume they worked.'
    : 'You have no earlier playtest of this title.'
  const c = await play(dir, {
    viewport: role === 'designer' ? { width: 1152, height: 648 } : { width: 1024, height: 640 }
  })
  const frames = join(ev, 'frames')
  mkdirSync(frames, { recursive: true })
  const browser = { ...c.info }
  const session = sha(randomUUID()),
    startedAt = now(),
    trials = []
  async function frame(tag) {
    const t = await c.telemetry()
    const bytes = await c.page.screenshot({ type: 'jpeg', quality: 81 })
    const path = 'frames/' + role + '-' + tag + '.jpg'
    writeFileSync(join(ev, path), bytes)
    return { path, sha256: sha(bytes), ...short(t) }
  }
  const photos = (rows) => rows.map((f) => join(ev, f.path))
  try {
    const title = await frame('title')
    await c.enter()
    for (const [i, purpose] of recipe[role].entries()) {
      if (i) await c.enter()
      // Open an ordinary practice course through the public menu. The two
      // roles cover different late-game mechanics in independent profiles.
      if (i >= 2) {
        const course = (role === 'designer' ? [7, 25] : [13, 20])[i - 2]
        const menu = c.page.getByRole('button', { name: 'Courses', exact: true })
        if (await menu.isVisible()) {
          await menu.click()
          const button = c.page.getByRole('button', {
            name: 'Practice course ' + course,
            exact: true
          })
          await button.click({ timeout: 4000 })
          await c.phase('aim')
          if ((await c.telemetry()).course !== course - 1)
            throw Error('Course picker did not navigate to the requested flight')
        }
      }
      const number = i + 1
      const startInput = (await c.inputs()).length
      const aim = await frame(number + '-aim')
      const recent = trials.slice(-2).map(publicInfo)
      const views = i === 0 ? [title, aim] : [trials.at(-1).frames.at(-1), aim]
      const plan = await consult(
        role,
        `Play ${name} of The Gravity Orchard. Trial ${number}. ${purpose}
${requests}
Attached views in order: ${i ? 'last outcome' : 'opening'}, then current launch screen. Current telemetry: ${labels(aim)}.
Your own previous trials: ${JSON.stringify(recent)}
You operate a real browser through a keyboard driver. Your choice is executed now. Give a short factual visual observation and your intended test. Choose leave dial, manual keys (ArrowLeft or ArrowRight with number of taps), or follow visible hint (the driver taps the arrows based ONLY on the on-screen launch direction until the predicted path shows a capture). Hold Space for your selected duration in milliseconds or to full charge and release it. You will get a separate chance to steer a live flight. No ideal course data or state writes are available. For a clean attempt, prefer full charge and a visible target lock. You need at least one successful arrival to judge this build. You may absolutely request changes.`,
        photos(views),
        launch,
        'low'
      )
      const a = plan.answer
      if (a.aiming === 'follow visible hint') await c.lock()
      if (a.aiming === 'manual keys') for (let k = 0; k < a.presses; k++) await c.press(a.key)
      const charged = await c.hold(a.charge)
      await c.release()
      const selected = [aim]
      let current = await c.waitFlight(i % 2 ? 1.1 : 2.1)
      if (current.phase !== 'flying')
        throw Error('Flight ended before the first visual observation')
      selected.push(await frame(number + '-flight'))
      // Pause using the player's own key to let the model inspect the frame.
      await c.press('p')
      const held = await c.telemetry()
      if (held.phase !== 'paused') throw Error('Pause did not stop the flight')
      const challenge = harvestCue(held) !== undefined
        ? 'An optional close pass can flash gold. You may send a real Space tap on the visible flash, or 400 ms later. Also test a flight without this action to compare. Try the bonus personally in at least one experiment.'
        : 'No in-flight Space action is available. Choose ignore for pollen.'
      const choice = await consult(
        role,
        `This is your flight in progress. Your current test: ${a.intent}. The frames show aim and your first seconds of motion. At launch: ${labels(charged)}. Latest flight telemetry: ${labels(selected.at(-1))}. The operator has pressed the pause key while you look at these frames. Choose your real in-flight action: coast, or hold one arrow for the selected milliseconds after unpausing. Report something specific visible on-screen in one sentence and what to look for next. Try a purposeful correction in one of your experiments, and let at least one clean line coast. ${challenge} Earlier actions: ${JSON.stringify(trials.map((t) => t.controls))}. ${purpose}`,
        photos(selected),
        steer,
        'low'
      )
      const control = choice.answer
      await c.press('p')
      await c.phase('flying')
      if (control.key !== 'coast') {
        await c.page.keyboard.down(control.key)
        await c.page.waitForTimeout(Number(control.ms))
        await c.page.keyboard.up(control.key)
      }
      current = await c.telemetry()
      let peak = Math.max(...selected.map((s) => s.speed || 0))
      let last = current,
        tapped = false,
        pass = false
      const events = new Map()
      while (current.phase === 'flying') {
        last = current
        if (!tapped && control.pollen !== 'ignore' && harvestCue(current)) {
          tapped = true
          // The same one-second flash that shows up on screen. The reviewer
          // chooses the timing policy. There is no write to the simulation.
          const visible = frame(number + '-ring')
          if (control.pollen === 'tap after 400 ms') await c.page.waitForTimeout(400)
          await c.press('Space')
          selected.push(await visible)
        }
        if (!pass && current.t >= 4.5) {
          pass = true
          selected.push(await frame(number + '-pass'))
        }
        for (const e of current.events || []) events.set(e.type + e.t, e)
        peak = Math.max(peak, current.speed)
        await c.page.waitForTimeout(80)
        current = await c.telemetry()
        if (current.t > 15) throw Error('Timed out waiting for a real flight result')
      }
      for (const e of current.events || []) events.set(e.type + e.t, e)
      selected.push(await frame(number + '-result'))
      const inputs = (await c.inputs()).slice(startInput)
      const trial = {
        conversation: plan.conversation,
        steerConversation: choice.conversation,
        observation: a.observation,
        intent: a.intent,
        inFlight: control.observation,
        focus: control.focus,
        controls: {
          aiming: a.aiming,
          angle: charged.angle,
          charge: charged.charge,
          steer: control.key,
          pollen: control.pollen,
          tapped,
          ms: control.key === 'coast' ? 0 : Number(control.ms)
        },
        inputs,
        course: aim.course,
        hop: aim.hop,
        frames: selected,
        events: [...events.values()].map((e) =>
          pick(e, 'type t reason work moon clearance points')
        ),
        outcome: current.phase === 'bloom' ? 'bloom' : 'miss',
        flightSeconds: current.t || last.t,
        peak: Math.round(peak * 100) / 100
      }
      trials.push(trial)
      console.log(name, role, 'trial', number, trial.controls, trial.outcome, trial.peak, 'km/s')
      if (current.phase === 'miss') {
        await c.phase('aim', 8000)
        // Capture every reset before the next practice selection changes the course.
        trial.recovery = await frame(number + '-recovery')
      }
      if (c.errors.length) throw Error('Browser errors: ' + c.errors[0])
    }
    const visual = trials.flatMap(verdictFrames)
    const decision = await consult(
      role,
      `Give an honest independent verdict on this exact playable build (${name}) for a supervised developer demonstration. Critique only what you personally played. No other reviewer's verdict is available. You chose each flight through real browser controls. An operator paused via keyboard while you chose steering. Attached images show the launch view, a flight frame and result of each attempt in order. Each miss is followed by its next aim screen. Compare them with your own telemetry. Distinguish your own deliberately risky failures from actual game problems. Summarize the strongest visible evidence, at least one measured event or number, the most important limitation of this sample, and concrete changes if needed.
${requests}
Your trials: ${JSON.stringify(trials.map(publicInfo))}
Are you genuinely satisfied with what you played? Use 'revise' and a non-empty list of actionable changes if a material issue remains, including visual quality, speed, controls, onboarding, recovery or readability. Use 'approve' only if genuinely satisfied and you reached at least one blossom, with no outstanding required changes. Optional refinements belong to suggestions. Recommend at least one useful refinement even if the build earns approval. Do not decide the time or audience gates. No blanket claims about the full campaign. Keep each field under 400 characters.`,
      photos(visual),
      verdict,
      'high'
    )
    const r = decision.answer
    if ((r.verdict === 'approve') !== (r.changes.length === 0))
      throw Error('Contradictory playtest result')
    if (loadVersion(name).build.sha256 !== build.sha256) throw Error('Playtest version changed')
    const result = {
      version: name,
      sha256: build.sha256,
      model,
      role,
      session,
      startedAt,
      endedAt: now(),
      browser,
      conversation: decision.conversation,
      title,
      trials,
      ...r
    }
    write(output, result)
    console.log(role, r.verdict, r.summary, r.changes)
    return result
  } finally {
    await c.close()
  }
}
if (process.argv[1]?.endsWith('/playtest.mjs')) await playtest(process.argv[2], process.argv[3])
