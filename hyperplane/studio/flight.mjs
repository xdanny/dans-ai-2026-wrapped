// An offline visualization only. The game and the host timing run never call
// this module. The recorded browser pilot used full charge and no steering.
import { makeLeg } from '../game/courses.mjs'
import * as physics from '../game/physics.mjs'
const original = { makeLeg, ...physics }

export async function independentEngine() {
  const [courses, motion] = await Promise.all([
    import('../evidence/reproduction/game/courses.mjs'),
    import('../evidence/reproduction/game/physics.mjs')
  ])
  return { makeLeg: courses.makeLeg, ...motion }
}

export function trajectory(f, engine = original) {
  const { makeLeg, launch, advance, STEP } = engine
  const leg = makeLeg(f.course, f.hop, f.branch)
  if (leg.title !== f.title || leg.garden !== f.garden)
    throw Error('Different course in this build.')
  const state = launch(leg, f.angle, f.power)
  const path = []
  for (;;) {
    path.push({ x: state.x, y: state.y, t: state.t, v: Math.hypot(state.vx, state.vy) })
    if (state.status !== 'flying' || state.t >= 13.01) break
    advance(leg, state, 0, STEP)
  }
  if (state.status !== 'bloom' || Math.round(state.t * 1000) !== f.flightMs)
    throw Error('This route differs from the recorded landing.')
  const observations = f.samples.map(([ms, x, y, v]) => {
    const i = Math.round(ms / 1000 / STEP),
      p = path[i]
    if (!p || Math.max(Math.abs(p.x - x), Math.abs(p.y - y), Math.abs(p.v - v)) > 0.00051)
      throw Error('An observation differs from the replay.')
    return i
  })
  return { leg, path, observations }
}

const edge = (body, r) => [
  { x: body.x - r, y: body.y - r },
  { x: body.x + r, y: body.y + r }
]
export function drawTrajectory(canvas, f, engine = original) {
  const { moonAt } = engine
  const { leg, path, observations } = trajectory(f, engine)
  const ctx = canvas.getContext('2d')
  const trails = leg.moons.map((m) => path.filter((_, i) => i % 8 === 0).map((p) => moonAt(m, p.t)))
  const all = [
    ...path,
    ...edge(leg.goal, leg.goal.r),
    ...trails.flatMap((trail, i) => trail.flatMap((p) => edge(p, leg.moons[i].r)))
  ]
  const X = all.map((p) => p.x),
    Y = all.map((p) => p.y)
  const left = Math.min(...X),
    right = Math.max(...X),
    bottom = Math.min(...Y),
    top = Math.max(...Y)
  const scale = Math.min(1250 / (right - left), 365 / (top - bottom))
  const at = (p) => [
    725 + (p.x - (left + right) / 2) * scale,
    310 - (p.y - (bottom + top) / 2) * scale
  ]
  const circle = (p, r, fill, stroke, width = 2) => {
    ctx.beginPath()
    ctx.arc(...at(p), r, 0, Math.PI * 2)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (stroke) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
  }
  const line = (points, last, width, color) => {
    ctx.beginPath()
    ctx.moveTo(...at(points[0]))
    for (let i = 1; i <= last; i++) ctx.lineTo(...at(points[i]))
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.stroke()
  }
  // The field and future path do not change as the reader moves the scrubber.
  ctx.fillStyle = '#0c1022'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.strokeStyle = '#202743'
  ctx.lineWidth = 1.5
  const [x0, y0] = at({ x: 0, y: 0 })
  ctx.beginPath()
  for (let x = x0 % (10 * scale); x < 1450; x += 10 * scale) {
    ctx.moveTo(x, 100)
    ctx.lineTo(x, 530)
  }
  for (let y = y0 % (10 * scale); y < 550; y += 10 * scale)
    if (y > 100) {
      ctx.moveTo(20, y)
      ctx.lineTo(1430, y)
    }
  ctx.stroke()
  ctx.setLineDash([6, 11])
  for (const trail of trails) line(trail, trail.length - 1, 2.5, '#b592ee7a')
  ctx.setLineDash([])
  circle(leg.goal, leg.goal.r * scale, '#57d6a71c', '#75f9bd9a', 3)
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3
    circle(
      { x: leg.goal.x + (Math.cos(a) * 12) / scale, y: leg.goal.y + (Math.sin(a) * 12) / scale },
      8,
      '#ffb998'
    )
  }
  circle(leg.goal, 8, '#fff6b8')
  line(path, path.length - 1, 5, '#515989')
  for (const n of observations) circle(path[n], 6, '#979cca')
  circle(path[0], 13, '#0c1022', '#82ffe1', 4)
  const field = document.createElement('canvas')
  field.width = canvas.width
  field.height = canvas.height
  field.getContext('2d').drawImage(canvas, 0, 0)
  const narrow = canvas.getBoundingClientRect().width < 520
  return {
    last: path.length - 1,
    draw(i) {
      ctx.drawImage(field, 0, 0)
      const current = path[i]
      for (const [which, m] of leg.moons.entries()) {
        const p = moonAt(m, current.t),
          radius = m.r * scale
        const [x, y] = at(p)
        const g = ctx.createRadialGradient(x - 0.32 * radius, y - 0.47 * radius, 0, x, y, radius)
        g.addColorStop(0, which ? '#ffbf9b' : '#d4afff')
        g.addColorStop(0.63, which ? '#db5979' : '#6747b6')
        g.addColorStop(1, which ? '#762b60' : '#373276')
        circle(p, radius, g, which ? '#ffbaa0' : '#bfa3ff', 2.2)
      }
      line(path, i, 6, '#76edcf')
      for (const n of observations) if (n <= i) circle(path[n], 6, '#afffed')
      circle(current, 38, '#ffb25435')
      circle(current, 17, '#ffb254')
      circle(current, 7, '#fff8e9')
      ctx.font = '600 ' + (narrow ? 49 : 34) + 'px Space'
      ctx.textAlign = 'left'
      ctx.fillStyle = '#bdc6e7'
      ctx.fillText(f.garden, 55, 66)
      ctx.textAlign = 'right'
      ctx.fillStyle = '#fff9e8'
      ctx.fillText(current.v.toFixed(2) + ' km/s', 1395, 66)
      return current
    }
  }
}
