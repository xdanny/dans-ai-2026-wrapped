import { drawTrajectory } from './flight.mjs'
import { project, GOAL, sensitivities } from './reach.mjs'
const $ = (id) => document.getElementById(id)
const integer = (n) => n.toLocaleString('en-US')
const percent = (n) => Math.round(n * 1000) / 10 + '%'
const names = {
  exposure: 'Saw the listing',
  click: 'Opened it',
  launch: 'Made a launch',
  newShare: 'New in later months'
}
const metrics = Object.keys(names)
export function wireChart(reach) {
  const show = () => {
    const s = reach.scenarios[Number($('scenario').value)]
    const { unique } = project(reach.monthlyPlatformPlayers, s)
    $('projection').textContent = integer(unique)
    $('bar').style.width = Math.min(100, (unique / GOAL) * 80) + '%'
    $('assumption').textContent =
      unique === 0
        ? 'Without a listing, this channel contributes no players.'
        : `${percent(s.exposure)} see it. ${percent(s.click)} open it. ${percent(s.launch)} launch. In later months, ${percent(s.newShare)} are new. All four rates are assumptions.`
  }
  $('scenario').onchange = show
  show()
}
export function showStudy({ reach, open, link, selected }) {
  const s = { ...reach.scenarios[selected] }
  open(
    'How many people would launch?',
    `<div class="sliders">${metrics.map((k) => `<label>${names[k]}<output id="${k}Value"></output><input id="${k}" type="range" min="0" max="100" step="0.1" value="${s[k] * 100}"></label>`).join('')}</div>
    <div id="estimate" aria-live="polite"></div><p>Hypothetical distinct players in the first year.</p><p id="threshold"></p>
    <details><summary>Test a 20% drop in each rate</summary><p id="sensitivity"></p></details>
    <h3>Why the check stays closed</h3>
    <p>These sliders change a scenario. They cannot establish a listing, a click rate or an audience. The release check requires independent evidence for this exact game.</p>
    <details><summary>Method and sources</summary>
    <p>Each month starts with a reported platform audience of 100 million. Multiply by the first three rates to estimate monthly pilots. All first-month pilots count as new. Each of the next 11 months adds only the share playing for the first time.</p>
    <p>The estimate assumes stable promotion. It has no probability attached. Long-term traffic might decline. Platform-wide gameplay totals cannot establish how many distinct people play one game.</p>
    ${reach.sources.map((src) => `<p>${link(src.url, src.label)} · ${src.fact} ${src.limit}</p>`).join('')}
    <div class="refs">${link('../docs/REACH.md', 'Full study')}${link('../workflow/reach.json', 'All inputs')}</div></details>`
  )
  function calculate() {
    for (const k of metrics) {
      s[k] = Number($(k).value) / 100
      $(k + 'Value').value = percent(s[k])
    }
    const { unique, requiredExposure } = project(reach.monthlyPlatformPlayers, s)
    $('estimate').textContent = integer(unique)
    $('threshold').textContent =
      requiredExposure === null || requiredExposure > 1
        ? 'At these rates even full platform exposure would fall short.'
        : `To reach 20 million, at least ${(Math.ceil(requiredExposure * 10000) / 100).toFixed(2)}% of the platform would need to see the listing every month.`
    $('sensitivity').replaceChildren()
    for (const item of sensitivities(reach.monthlyPlatformPlayers, s)) {
      const line = document.createElement('span')
      line.textContent = names[item.name] + ' → ' + integer(item.unique)
      $('sensitivity').append(line, document.createElement('br'))
    }
  }
  for (const k of metrics) $(k).oninput = calculate
  calculate()
}

export function showFlights({ campaign, open, latest, duration, engine }) {
  const { flights } = campaign
  const names = engine ? ['Low', 'High'] : ['Rose', 'Iris']
  const base = engine ? '../evidence/reproduction/evidence' : '../evidence'
  const credited = flights.reduce((n, f) => n + Math.min(f.flightMs, f.finishMs - f.releaseMs), 0)
  const wall = Date.parse(campaign.endedAt) - Date.parse(campaign.startedAt)
  const format = (f) =>
    'Course ' +
    (f.course + 1) +
    ' · ' +
    f.title +
    ' · Hop ' +
    (f.hop + 1) +
    (f.garden === 'Split Blooms' ? ' · ' + names[f.branch] : '')
  open(
    engine ? 'Clean installation · Replay a flight' : 'Replay a flight',
    `<p class="clockline"><strong>${duration(credited)} in flight</strong> over ${duration(wall)} of browser time.</p>
    <div class="filters"><label for="flight">216 deliveries</label><select id="flight">${flights.map((f, i) => `<option value="${i}">${format(f)}</option>`).join('')}</select></div>
    <canvas id="garden" width="1450" height="560" aria-label="Physics replay of the selected flight with measured positions marked as dots."></canvas>
    <div class="flight-actions">
      <button id="runTrace" type="button">Play</button>
      <input type="range" id="sample" min="0" value="0" aria-label="Flight time">
      <output id="instant" for="sample"></output>
    </div>
    <p class="note">Dots mark observed positions. The game’s physics engine fills in the flight between them.</p>
    <details><summary>Flight events</summary><p id="events"></p></details>
    <details><summary>How the pilot flew</summary><p>Playwright selected the next hop, tapped the arrows in the direction shown by the aim hint, held Space until full power and released. It used the real browser clock and the game’s controls. It did not steer after launch. A human player can take longer or choose a different line.</p>
    <p>Each delivery earns the smaller of the host’s elapsed time and active simulation time. The 20-minute check counts no menus, charging, pauses or retries. The ground track uses the same scale on both axes. Grid lines are 10 km apart.</p>
    <p>The trace starts at the measured launch angle and power. The viewer checks the recorded samples and landing before drawing the route at 120 physics steps per second. It adds no time to the campaign.</p>
      <div class="refs"><a href="${base}/${latest}/duration.json" target="_blank" rel="noopener">Full flight data</a><a href="${base}/${latest}/controls.json.gz" download>Input log (.gz)</a><a href="../docs/PHYSICS.md" target="_blank" rel="noopener">Physics notes</a></div>
    </details>`
  )
  const select = $('flight'),
    scrub = $('sample'),
    toggle = $('runTrace'),
    canvas = $('garden'),
    instant = $('instant')
  const dialog = canvas.closest('dialog')
  let trace, animation, preview
  const stop = () => {
    cancelAnimationFrame(animation)
    animation = undefined
    toggle.textContent = +scrub.value === trace?.last ? 'Replay' : 'Play'
  }
  const paint = () => {
    const p = trace.draw(+scrub.value)
    const time = p.t.toFixed(2) + ' s'
    instant.value = time
    scrub.setAttribute(
      'aria-valuetext',
      `${time}, ${p.v.toFixed(2)} km/s. Position ${p.x.toFixed(1)}, ${p.y.toFixed(1)} km.`
    )
  }
  select.onchange = () => {
    stop()
    const f = flights[+select.value]
    trace = drawTrajectory(canvas, f, engine)
    scrub.max = trace.last
    scrub.value = Math.floor(trace.last * 0.42)
    preview = true
    $('events').textContent =
      'Launch angle ' +
      f.angle +
      '°. ' +
      f.events
        .filter((e) => !e[0].startsWith('harvest'))
        .map(([name, t]) => name + ' ' + (t / 1000).toFixed(2) + ' s')
        .join(' · ')
    toggle.textContent = 'Play'
    paint()
  }
  toggle.onclick = () => {
    if (animation !== undefined) return stop()
    if (preview || +scrub.value === trace.last) scrub.value = 0
    preview = false
    const base = performance.now() - (Number(scrub.value) * 1000) / 120
    toggle.textContent = 'Pause'
    function tick(now) {
      if (!canvas.isConnected || !dialog.open) return stop()
      scrub.value = Math.min(trace.last, Math.round(((now - base) * 120) / 1000))
      paint()
      if (+scrub.value === trace.last) return stop()
      animation = requestAnimationFrame(tick)
    }
    animation = requestAnimationFrame(tick)
  }
  scrub.oninput = () => {
    preview = false
    stop()
    paint()
  }
  dialog.addEventListener('close', stop, { once: true })
  select.onchange()
}
