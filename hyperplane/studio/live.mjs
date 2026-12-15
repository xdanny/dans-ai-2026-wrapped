const $ = (id) => document.getElementById(id)
let current,
  stopped = false
function anchor(id, href, label) {
  const element = $(id)
  element.hidden = !href
  if (href) element.href = href
  if (label) element.textContent = label
}
async function refresh() {
  try {
    const reply = await fetch('/watch', { cache: 'no-store' })
    if (!reply.ok) throw Error('Status unavailable')
    const p = await reply.json()
    if (JSON.stringify(p) === current) return
    current = JSON.stringify(p)
    $('step').textContent = p.label
    $('title').textContent = p.title
    $('description').textContent = p.body
    $('state').textContent = !p.online
      ? 'Server stopped'
      : p.running
        ? 'Live · The Gravity Orchard'
        : p.checked
          ? 'Review complete · The Gravity Orchard'
          : 'Local workspace · Supervisor stopped'
    $('state').classList.toggle('on', p.online && p.running)
    $('caption').textContent = p.source || ''
    const run = p.run && p.online ? p.url + '/runs/' + p.run : null
    anchor('board', p.online ? p.url + '/board' : null)
    anchor('primary', p.playable || run, p.playable ? 'Play this build ↗' : 'Inspect the run ↗')
    anchor('secondary', p.playable && run)
    const photo = $('photo')
    if (p.frame && photo.dataset.frame !== p.frame) {
      photo.src = '/latest.jpg?frame=' + p.frame
      photo.dataset.frame = p.frame
      photo.classList.remove('portrait')
      photo.alt = 'Latest captured browser frame'
    } else if (!p.frame && photo.dataset.frame) {
      photo.src = '/game/assets/pilot.png'
      delete photo.dataset.frame
      photo.classList.add('portrait')
      photo.alt = 'Pippa Thrum'
    }
  } catch {
    current = null
    $('state').textContent = 'Waiting for the local server'
    $('state').classList.remove('on')
  } finally {
    if (!stopped) setTimeout(refresh, 2000)
  }
}
addEventListener('pagehide', () => {
  stopped = true
})
addEventListener('pageshow', () => {
  if (stopped) {
    stopped = false
    refresh()
  }
})
refresh()
