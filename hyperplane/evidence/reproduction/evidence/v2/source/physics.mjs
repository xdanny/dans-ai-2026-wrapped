export const STEP = 1 / 120
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const rad = Math.PI / 180

export function moonAt(m, t) {
  const {cx, cy, orbit, phase, omega, collapse = 0} = m
  const a = phase + omega * t
  const c = Math.cos(a), s = Math.sin(a)
  const r = orbit - collapse * t
  return {x: cx + r*c, y: cy + r*s,
    vx: -omega*r*s - collapse*c, vy: omega*r*c - collapse*s}
}

export function launch(leg, angle, power) {
  const speed = 12 * clamp(power, 0, 1)
  return {
    x: 0, y: 0, vx: speed*Math.cos(angle*rad), vy: speed*Math.sin(angle*rad),
    t: 0, ticks: 0, remainder: 0, fuel: 1, status: 'flying', events: [],
    peakSpeed: speed, clearance: Infinity, collected: 0, assists: 0, brakes: 0,
    needle: false, lastAssist: -1,
    encounters: leg.moons.map(() => ({inside: false, air: false, work: 0}))
  }
}

function emit(s, type, data = {}) {
  s.events.push({type, t: s.t, ...data})
}

function encounter(s, e, i, near) {
  if (near && !e.inside) e.work = 0
  if (!near && e.inside && Math.abs(e.work) >= 6) {
    const gain = e.work > 0
    emit(s, gain ? 'assist' : 'brake', {moon: i, work: e.work})
    if (gain) s.assists++
    else s.brakes++
    if (gain && s.fuel === 1 && s.lastAssist >= 0 && s.lastAssist !== i && !s.needle) {
      s.needle = true
      emit(s, 'needle', {moons: [s.lastAssist, i]})
    }
    s.lastAssist = gain ? i : -1
  }
  e.inside = near
}

function miss(s, reason, moon) {
  s.status = 'miss'
  emit(s, 'miss', {reason, moon})
}

function tick(leg, s, steer) {
  const h = STEP
  const burn = Math.min(s.fuel, Math.abs(steer)*h/1.5)
  if (burn) {
    if (s.fuel === 1) emit(s, 'jet')
    s.fuel -= burn
    const a = Math.atan2(s.vy, s.vx)
    const kick = Math.sign(steer)*burn*9
    s.vx += kick*Math.sin(a)
    s.vy -= kick*Math.cos(a)
  }
  let ax = 0, ay = -0.32
  for (const [i, m] of leg.moons.entries()) {
    const p = moonAt(m, s.t)
    const dx = s.x-p.x, dy = s.y-p.y
    const d = Math.hypot(dx, dy)
    const e = s.encounters[i]
    s.clearance = Math.min(s.clearance, d-m.r)
    encounter(s, e, i, d < 26)
    const force = -m.mu / (d*d + (0.45*m.r)**2)**1.5
    ax += force*dx
    ay += force*dy
    if (e.inside) e.work += force*(dx*p.vx + dy*p.vy)*h

    const air = d < m.air
    if (air && !e.air) emit(s, 'drag', {moon: i})
    e.air = air
    if (air) {
      const drag = 0.48*(m.air-d)/(m.air-m.r)
      ax -= drag*(s.vx-p.vx)
      ay -= drag*(s.vy-p.vy)
    }
    if (d <= m.r) {
      const u = s.vx-p.vx, v = s.vy-p.vy
      const normal = (u*dx+v*dy)/d
      if (!d || normal < -0.62*Math.hypot(u,v)) return miss(s, 'crash', i)
      if (normal < 0) {
        s.vx -= 1.8*normal*dx/d
        s.vy -= 1.8*normal*dy/d
        s.lastAssist = -1
        emit(s, 'rebound', {moon: i})
      }
      s.x = p.x + dx*(m.r+0.001)/d
      s.y = p.y + dy*(m.r+0.001)/d
    }
  }
  s.vx += h*ax
  s.vy += h*ay
  s.x += h*s.vx
  s.y += h*s.vy
  s.t = ++s.ticks / 120
  const speed = Math.hypot(s.vx,s.vy)
  s.peakSpeed = Math.max(s.peakSpeed, speed)
  const touches = obj => Math.hypot(s.x-obj.x, s.y-obj.y) <= obj.r
  for (const [i, cloud] of leg.pollen.entries()) {
    if (!(s.collected & (1 << i)) && touches(cloud)) {
      s.collected |= 1 << i
      emit(s, 'pollen', {index: i})
    }
  }
  if (leg.goal && touches(leg.goal)) {
    if (speed > leg.goal.maxSpeed) return miss(s, 'fast')
    s.status = 'bloom'
    emit(s, 'bloom')
  } else if (s.t >= 12) miss(s, 'timeout')
}

export function advance(leg, state, steer, dt) {
  if (state.status !== 'flying') return state
  state.remainder += dt
  const count = Math.floor((state.remainder + 1e-10)/STEP)
  state.remainder -= count*STEP
  for (let i=0; i<count && state.status === 'flying'; i++)
    tick(leg, state, clamp(steer,-1,1))
  return state
}

export function predict(leg, angle, power) {
  const s = launch(leg, angle, power)
  const points = []
  do {
    points.push({x:s.x, y:s.y, t:s.t})
    advance(leg,s,0,1/30)
  } while (s.status === 'flying')
  points.push({x:s.x, y:s.y, t:s.t, status:s.status})
  return points
}
