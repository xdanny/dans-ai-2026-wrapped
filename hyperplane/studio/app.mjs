import { showStudy, wireChart, showFlights } from './explore.mjs'
import { independentEngine } from './flight.mjs'
const $ = (id) => document.getElementById(id)
const get = async (path) => {
  const r = await fetch(path)
  if (!r.ok) throw Error('Missing evidence ' + path)
  return r.json()
}
const record = (path) => get('../evidence/' + path + '.json')
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const link = (path, label) =>
  `<a href="${esc(path)}" target="_blank" rel="noopener">${esc(label)}</a>`
const ref = (p, t) => link('../evidence/' + p, t)
const arrow =
  '<svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M1 10h21M14 2l8 8-8 8"/></svg>'
const icon =
  '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M4 3q0-2 2-1l12 7q2 1 0 2L6 18q-2 1-2-1Z"/></svg>'
const reviewLabel = { designer: 'Game designer', gamer: 'Arcade gamer' }
const detail = $('detail')
const routes = [
  'home',
  'brief',
  'board',
  'preview',
  'controls',
  'retest',
  'duration',
  'reach',
  'decision'
]
let index, release, reach, latest, builds, rows
const caption = (input, css = '') => `<figcaption class="${css}">${input}</figcaption>`
const more = (action, label) =>
  `<button class="textlink" data-action="${action}">${label} <span>↗</span></button>`
const photo = (path, label) =>
  `<figure><button class="zoom" data-image="${path}" aria-label="Enlarge capture"><img src="../evidence/${path}" alt="${esc(label)}"></button>${caption(label)}</figure>`
const compare = (
  before,
  after,
  left,
  right,
  start = 50
) => `<figure><div class="changer" style="--x:${start}%">
  <img src="../evidence/${after}" alt="${esc(right)}">
  <img class="before" src="../evidence/${before}" alt="${esc(left)}">
  <input type="range" min="0" max="100" step="1" value="${start}" aria-label="Compare versions. Drag to the right for the earlier build.">
  </div>${caption(`<span>${left}</span><span>${right}</span>`, 'split-caption')}</figure>`

function orbit() {
  let seed = 12345678
  const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  const stars = Array.from({ length: 92 }, (_, i) => {
    const x = rand() * 850 - 10,
      y = rand() * 570 + 10,
      r = rand() ** 3 * 1.7 + 0.3
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${i % 4 ? '#e1ddff' : '#ffc476'}" opacity="${rand() * 0.65 + 0.16}"/>`
  }).join('')
  return `<div class="hero" aria-hidden="true"><svg viewBox="0 0 840 600">
    <defs><linearGradient id="tail"><stop stop-color="#ffb452" stop-opacity="0"/><stop offset="60%" stop-color="#ffb452"/><stop offset="100%" stop-color="#ffeac5" stop-opacity=".05"/></linearGradient><path id="spark" d="M0 -12Q1 -1 10 0Q1 1 0 12Q-1 1 -10 0Q-1 -1 0 -12Z"/></defs>
    ${stars}<g transform="rotate(-27 420 300)" fill="none">
      <ellipse cx="420" cy="300" rx="415" ry="153" stroke="#90eedc" opacity=".27"/>
      <ellipse cx="420" cy="300" rx="359" ry="124" stroke="#9e8edd" opacity=".24"/>
      <circle cx="420" cy="300" r="290" stroke="#9277ef" opacity=".2" stroke-dasharray="3 7"/>
      <circle cx="107" cy="199" r="7" fill="#99ffe3"/>
      <circle cx="761" cy="387" r="5" fill="#ffb756"/>
      <path d="M-65 347 Q157 420 327 307" stroke="url(#tail)" stroke-width="3"/>
      <path d="M-26 342 Q150 399 367 310" stroke="url(#tail)" opacity=".55"/>
    </g><g fill="#ffbd6b"><use href="#spark" transform="translate(178 128) scale(1.4)"/><use href="#spark" transform="translate(202 111) scale(.5)"/><use href="#spark" transform="translate(602 505) scale(.8)"/></g>
    <use fill="#9dfde9" href="#spark" transform="translate(710 244) scale(1.5)"/>
    </svg><img src="../game/assets/pilot.png" alt=""></div>`
}
const duration = (ms) =>
  Math.floor(ms / 60000) + ' min ' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + ' sec'
function layout(label, title, body, read, visual, mode = '') {
  return `<section class="slide ${mode}"><div class="copy">
    <span class="label">${label}</span><h1>${title}</h1><p>${body}</p>${read}
    </div><div class="visual">${visual}</div></section>`
}
function page(key) {
  const checks = release.result.checks,
    clock = checks.duration
  switch (key) {
    case 'home':
      return layout(
        'The Gravity Orchard',
        'Can AI ship <br>a <em>game?</em>',
        'Hyperplane builds a space slingshot game. Two AI playtesters can send it back.',
        `<div class="actions"><button class="primary" data-action="watch">${icon} Watch the build</button>
       <a class="textlink" href="#brief">Explore the evidence <span>→</span></a></div>`,
        orbit(),
        'home'
      )
    case 'brief':
      return layout(
        'The pitch',
        'A garden in <em>free fall.</em>',
        'Astra named the pilot Pippa Thrum and gave her a way to steal speed from moving moons. Both AI reviewers had to back the idea before Hyperplane could create tickets.',
        more('concept', 'Read both concept reviews'),
        photo(
          'photos/concept-map.jpg',
          'The actual Hyperplane workflow. Each reviewer saw the pitch independently.'
        )
      )
    case 'board':
      return layout(
        'Implementation',
        'One ticket <em>at a time.</em>',
        'Hyperplane gave Codex four jobs. Build the physics, model Pippa, light the orchard, then wire up the controls. Each job waited for the previous one to clear review.',
        more('tickets', 'Inspect the tickets'),
        photo('photos/board2.jpg', 'Live Board capture during the first build.')
      )
    case 'preview':
      return layout(
        'First playtest',
        'Will that moon <em>move?</em>',
        'The gamer approved. The designer saw a safe route crossing a moon. Hyperplane opened a revision ticket to show where the fruit would be at the closest pass.',
        more('v1', 'Read the first playtests'),
        compare(
          'v1/frames/designer-1-aim.jpg',
          'v2/frames/designer-1-aim.jpg',
          'v1 · Original path',
          'v2 · Predicted position',
          52
        )
      )
    case 'controls':
      return layout(
        'Second playtest',
        'Left or <em>right?</em>',
        'The preview worked. On course 25 the designer caught a new problem. The hint said left while the right arrow still glowed. Another ticket went back to the Board.',
        more('v2', 'Read the second playtests'),
        `<figure><button id="switchCue" aria-label="Toggle between recorded cues"><img id="cueImage" src="../evidence/v2/frames/designer-4-aim.jpg" alt="The left prompt and right highlight disagree"></button>
      <figcaption class="split-caption"><span id="cueLabel">v2 · Conflicting cues</span><button id="switchLabel">Show the fix →</button></figcaption></figure>`
      )
    case 'retest': {
      const good = checks.reviews.passed
      const frame =
        rows[1].trials.flatMap((t) => t.frames).find((f) => f.path.endsWith('ring.jpg')) ||
        rows[0].trials[0].frames[1]
      return layout(
        'Independent reviews',
        good ? 'Both said <em>yes.</em>' : 'One more <em>flight.</em>',
        good
          ? `Both AI testers played ${latest} in separate browsers. Each completed ${rows[0].trials.length} trials. They tried steering, collected pollen and watched how the game handled mistakes.`
          : esc(checks.reviews.reason),
        more(latest, 'See the controls and verdicts'),
        photo(
          latest + '/' + frame.path,
          'An actual playtest frame. The glowing ring rewards a well-timed tap.'
        )
      )
    }
    case 'duration':
      return layout(
        'The campaign',
        clock.passed
          ? duration(clock.activeMs).replace(' min ', ':').replace(' sec', '') +
              '<br><em>in flight.</em>'
          : 'The clock <em>is running.</em>',
        clock.passed
          ? 'A browser pilot made 216 deliveries across 30 courses. Only successful flight counts. Menus, pauses, charging and retries earn zero seconds.'
          : esc(clock.reason),
        clock.passed ? more('time', 'Replay the flight data') : '',
        clock.passed
          ? photo(
              latest + '/timed-13.jpg',
              'Nectar Seas · Course 13, recorded during the timed run.'
            )
          : photo(latest + '/frames/designer-1-pass.jpg', 'The Gravity Orchard')
      )
    case 'reach':
      return layout(
        'Distribution',
        'Can it reach <em>20&nbsp;million?</em>',
        'Poki reports 100 million monthly players. Our game has no listing or measured conversion. Try a scenario.',
        more('study', 'Test the assumptions'),
        `<div class="chart"><div class="control"><span class="soft">Year one · distinct players</span><select id="scenario" aria-label="Hypothetical scenario">${reach.scenarios.map((s, i) => `<option value="${i}" ${i === 2 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
        <div class="large" id="projection"></div><div class="track"><div class="bar" id="bar"></div></div><div class="tracklabel">20M target</div><p id="assumption"></p></div>`
      )
    case 'decision': {
      const items = [
        ['concept', 'Original concept', 'Approved'],
        ['reviews', 'Both playtesters', 'Approved'],
        ['duration', 'Active flight', duration(clock.activeMs)],
        ['reach', '20M distinct players', 'Supported']
      ]
      return layout(
        'Release decision',
        release.result.passed ? 'Checks <em>passed.</em>' : 'Playable.<br>Release <em>held.</em>',
        release.result.passed
          ? 'This check does not publish the game.'
          : 'The game is ready to try. A distribution agreement and a measured audience test are still missing. Hyperplane kept the release closed.',
        more('release', 'Inspect the release check'),
        `<div class="verdict">${items.map(([id, label, yes]) => `<div>${label}<b class="${checks[id].passed ? '' : 'hold'}">${checks[id].passed ? yes : 'Unproven'}</b></div>`).join('')}</div>`
      )
    }
  }
}
function resetPage() {
  const key = 'gravity-orchard-v1'
  let saved = null
  const screen = (title, body, button, action) => {
    document.body.dataset.mode = 'home'
    $('nav').replaceChildren()
    $('stage').innerHTML = layout(
      'This browser only',
      title,
      body,
      `<div class="actions"><a href="../game/" class="primary">Play the game ${arrow}</a>${button ? `<button class="textlink" id="resetSave">${button}</button>` : ''}</div>`,
      orbit(),
      'home'
    )
    if (button) $('resetSave').onclick = action
    $('stage').focus({ preventScroll: true })
  }
  const unavailable = () =>
    screen(
      'Save <em>unavailable.</em>',
      'This browser blocks local saves. Open the game in a fresh browser profile to start at Passing Plum.'
    )
  const ready = () => {
    try {
      saved = localStorage.getItem(key)
      if (saved === null)
        return screen(
          'Ready for <em>takeoff.</em>',
          'There is no saved flight here. Pippa will start at Passing Plum.'
        )
      screen(
        'A fresh <em>flight?</em>',
        'Close any open game tabs first. Clearing this save removes progress, best scores and game settings on this browser and port. The recorded evidence stays intact.',
        'Clear this save',
        () => {
          try {
            if (localStorage.getItem(key) !== saved) return ready()
            localStorage.removeItem(key)
            screen(
              'Ready for <em>takeoff.</em>',
              'Pippa will start at Passing Plum. You can restore the old save until you leave this page or start a new game.',
              'Restore the save',
              () => {
                try {
                  if (localStorage.getItem(key) === null) localStorage.setItem(key, saved)
                  ready()
                } catch {
                  unavailable()
                }
              }
            )
          } catch {
            unavailable()
          }
        }
      )
    } catch {
      unavailable()
    }
  }
  ready()
}
function render() {
  if (location.hash === '#reset') {
    index = 0
    if (detail.open) detail.close()
    return resetPage()
  }
  const key = routes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home'
  index = routes.indexOf(key)
  if (detail.open) detail.close()
  document.body.dataset.mode = key
  $('stage').innerHTML = page(key)
  const prev = routes[index - 1],
    next = routes[index + 1],
    n = routes.length - 1
  $('nav').innerHTML = index
    ? `<a class="nav-prev" href="#${prev}">${arrow} Back</a>
    <div class="meter" aria-label="Step ${index} of ${n}"><span>${index} / ${n}</span><div class="line"><span style="width:${(index / n) * 100}%"></span></div></div>
    <a class="nav-next" href="#${next || 'home'}">${next ? 'Continue' : 'Start over'} ${arrow}</a>`
    : ''
  for (const input of document.querySelectorAll('.changer input'))
    input.oninput = () => input.parentElement.style.setProperty('--x', input.value + '%')
  if (key === 'controls') {
    let fixed = false
    $('switchLabel').onclick = $('switchCue').onclick = () => {
      fixed = !fixed
      $('cueImage').src = '../evidence/' + (fixed ? 'v3' : 'v2') + '/frames/designer-4-aim.jpg'
      $('cueImage').alt = fixed
        ? 'The prompt and orange key both point left'
        : 'The left prompt and right highlight disagree'
      $('cueLabel').textContent = fixed ? 'v3 · Matching cues' : 'v2 · Conflicting cues'
      $('switchLabel').textContent = fixed ? '← Original' : 'Show the fix →'
    }
  }
  if (key === 'reach') wireChart(reach)
  $('stage').focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

function open(title, html, wide = false) {
  $('modalHeading').textContent = title
  $('body').innerHTML = html
  detail.classList.toggle('wide', wide)
  if (!detail.open) detail.showModal()
  else $('close').focus()
  detail.scrollTop = 0
}
async function inspect(action) {
  if (action === 'watch') {
    open(
      'Hyperplane · The Gravity Orchard',
      `<video controls autoplay playsinline poster="../film/poster.png" preload="metadata" src="../film/hyperplane.mp4" aria-label="Recorded Hyperplane walkthrough"><track kind="captions" label="English" srclang="en" src="../film/hyperplane.vtt"></video>`,
      true
    )
    return
  }
  if (action === 'concept') {
    const c = await record('concept/run')
    open(
      'Two independent concept checks',
      `<p>Headless gpt-6.3-astra wrote the first pitch with low reasoning effort. Two separate high-effort sessions reviewed it. Each reviewer raised a risk.</p>
    <div class="refs">${ref('concept/pitch.md', 'Original pitch')}${link('../workflow/concept.json', 'Workflow')}${ref('concept/run.json', 'Run receipt')}</div>` +
        c.nodes
          .slice(1)
          .map(
            (n) =>
              `<article><h3>${reviewLabel[n.id]}</h3><p>${esc(n.findings.find((f) => f.startsWith('CAVEAT')).replace(/^CAVEAT — /, ''))}</p>${ref('concept/' + n.id + '.md', 'Read the full review')}</article>`
          )
          .join('')
    )
  } else if (action === 'tickets') {
    const b = builds.board
    const receipt = await record(latest + '/build')
    open(
      'The Gravity Orchard · Build Board',
      `<p>These are the Board tasks used by the final build. Open a row for the SDK run and the checks that advanced it.</p>` +
        b.tickets
          .map(
            (t, i) => `<details><summary>${i + 1}. ${esc(t.title)}</summary>
      <p>${esc(receipt.ticketRunIds[i])}</p><div class="refs">${ref('runs/' + receipt.ticketRunIds[i] + '.json', 'SDK run')}${ref('checks/' + t.key + '.json', 'Host checks')}
      ${t.key.startsWith('revision') ? ref('changes/' + t.key + '.json', 'Revision request') : t.key === 'motion' ? ref('original/motion.md', 'Ticket brief') : link('../workflow/' + t.key + '.md', 'Ticket brief')}</div></details>`
          )
          .join('') +
        `<p>${ref('board/plan.json', 'Original Board')} · ${ref('interruptions.json', 'Interrupted attempts')}</p>`
    )
  } else if (action === 'time') {
    const campaign = await record(latest + '/duration')
    showFlights({ campaign, open, latest, duration })
  } else if (action === 'time-second') {
    const [engine, campaign] = await Promise.all([
      independentEngine(),
      record('reproduction/evidence/v3/duration')
    ])
    showFlights({ campaign, open, latest: 'v3', duration, engine })
  } else if (action === 'study')
    showStudy({ reach, open, link, selected: Number($('scenario').value) })
  else if (action === 'release') {
    const second = await record('reproduction/evidence/v3/release')
    open(
      'What blocked release?',
      `<h3>${esc(release.result.checks.reach.reason)}</h3>
      <p>${release.result.passed ? 'The host accepted' : 'Hyperplane ran a separate host check against'} the exact game, review records, measured time and audience assumptions. The host exited with code ${release.check.exitCode}.</p>
      <div class="refs">${ref(latest + '/release.json', 'Gate result')}${ref(latest + '/readout.md', 'AI summary')}${ref(latest + '/decision.md', 'Decision memo')}${ref('photos/v3-findings.jpg', 'Hyperplane capture')}${link('../workflow/release.json', 'Workflow')}</div>
      <p>${esc(release.run.runId)}</p><details><summary>All release checks</summary>${builds.versions.map((v) => `<p>${ref(v + '/release.json', v + ' · host decision')}</p>`).join('')}</details>
      <details><summary>What happened on a clean installation?</summary>
      <p>Hyperplane rebuilt the game from the same approved pitch and portrait in an empty code folder. This time the gamer sent the first two builds back for clearer aiming controls. Both AI playtesters approved the third. The second campaign logged ${duration(second.result.checks.duration.activeMs)} of flight. Reach was still unproven.</p>
      ${more('time-second', 'Replay the second campaign')}
      <p>Run <code>./lab replay second</code> to play its final build with a separate browser save.</p>
      <div class="refs">${ref('photos/second-final.jpg', 'Board capture')}${ref('photos/second-findings.jpg', 'Host check')}${ref('reproduction/evidence/catalog.json', 'Second Board')}${ref('reproduction/evidence/v3/release.json', 'Second decision')}${link('../docs/EVIDENCE.md', 'How we checked both runs')}</div></details>`
    )
  } else if (builds.versions.includes(action)) {
    const reviews = await Promise.all(
      ['designer', 'gamer'].map((role) => record(action + '/' + role))
    )
    open(
      'Playtest · ' + action,
      `<p>Each AI persona chose real browser controls. The game paused while the reviewer inspected the first flight frames and chose a steering action. The timed campaign ran separately.</p>` +
        (action === 'v2'
          ? `<details><summary>Did the steering fix work?</summary><p>We switched between courses 20 and 25 six times and retried each one. The prompt and highlighted button disagreed in five sampled states on v2 and none on v3.</p><div class="refs">${ref('original/cue-v2.json', 'Before')}${ref('original/cue-v3.json', 'After')}</div></details>`
          : '') +
        reviews
          .map(
            (
              r
            ) => `<article><h3>${reviewLabel[r.role]} · ${r.verdict === 'approve' ? 'Approved' : 'Changes requested'}</h3>
      <blockquote>“${esc(r.summary)}”</blockquote><p>${esc(r.visualEvidence)}</p><p>${esc(r.telemetryEvidence)}</p>
      ${r.changes.map((c) => `<p><strong>Requested change</strong> — ${esc(c)}</p>`).join('')}
      <p class="note">${esc(r.limits)}</p>
      ${r.suggestions.length ? `<details><summary>Optional improvements</summary>${r.suggestions.map((s) => `<p>${esc(s)}</p>`).join('')}</details>` : ''}
      <details><summary>See all ${r.trials.length} attempts</summary>${r.trials
        .map(
          (t) => `<h3>${esc(t.frames[0].title)} · ${t.outcome}</h3>
      <p>${esc(t.intent)} ${esc(t.observation)}</p>
      <p>${t.controls.angle}° · ${Math.round(100 * t.controls.charge)}% charge · ${esc(t.controls.steer)} ${t.controls.ms ? t.controls.ms + ' ms' : ''} · ${t.peak} km/s sampled peak</p>
      <div class="refs">${t.frames.map((f) => ref(action + '/' + f.path, f.path.split('-').at(-1).split('.')[0])).join('')}</div>`
        )
        .join('')}</details>
      <div class="refs">${ref(action + '/' + r.role + '.json', 'Full review and controls')}</div></article>`
          )
          .join('') +
        `<p>${ref(action + '/release.json', 'Host decision')} · ${ref(action + '/readout.md', 'Run summary')}</p>`
    )
  }
}
function error(e) {
  $('stage').innerHTML = `<p>Unable to load the archived run. ${esc(e.message)}</p>`
}
async function init() {
  ;[builds, reach] = await Promise.all([record('catalog'), get('../workflow/reach.json')])
  latest = builds.latest
  ;[release, ...rows] = await Promise.all(
    ['release', 'designer', 'gamer'].map((n) => record(latest + '/' + n))
  )
  render()
  addEventListener('hashchange', render)
  $('close').onclick = () => detail.close()
  detail.onclose = () => {
    $('body').replaceChildren()
  }
  detail.addEventListener('click', (e) => {
    if (e.target !== detail) return
    const box = detail.getBoundingClientRect()
    if (
      e.clientY < box.top ||
      e.clientY > box.bottom ||
      e.clientX < box.left ||
      e.clientX > box.right
    )
      detail.close()
  })
  addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (button?.dataset.action) inspect(button.dataset.action).catch(error)
    if (button?.dataset.image)
      open(
        'Recorded evidence',
        `<img src="../evidence/${button.dataset.image}" alt="Enlarged capture">`,
        true
      )
  })
  addEventListener('keydown', (e) => {
    if (detail.open || e.altKey || e.metaKey || e.ctrlKey || e.target.matches('input,select,video'))
      return
    const next = index + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)
    if (next !== index && routes[next]) location.hash = routes[next]
  })
}
init().catch(error)
