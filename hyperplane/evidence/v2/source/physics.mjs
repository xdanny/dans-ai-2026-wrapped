export const STEP = 1 / 120
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
export const aim = (degrees, direction, fine=false) => clamp(Math.round(degrees*10 + Math.sign(direction)*(fine ? 1 : 5))/10, -65, 65)

export function moonAt(m, t) {
  const {orbit = 0, phase = 0, omega = 0, shrink = 0} = m
  const a = phase + omega * t
  const c = Math.cos(a), s = Math.sin(a)
  const r = orbit * Math.exp(-shrink * t)
  return {
    x: m.x + r*c, y: m.y + r*s,
    vx: -r*(omega*s + shrink*c), vy: r*(omega*c - shrink*s)
  }
}

export function launch(leg, angle, power) {
  const rad = angle * Math.PI / 180, speed = 10 * clamp(power, 0, 1)
  return {x:0, y:0, vx:speed*Math.cos(rad), vy:speed*Math.sin(rad),
    t:0, ticks:0, remainder:0, usedJets:false, fuel:.65, peak:speed, status:'flying',
    events:[], pollen:0, assists:0, weave:false, previous:null,
    passes:leg.moons.map(() => ({active:false, air:false, min:Infinity}))}
}

function emit(s, type, data = {}) {
  s.events.push({type, t:s.t, x:s.x, y:s.y, ...data})
}

function finishPass(s, p, moon) {
  p.active = false
  // Specific energy transferred by orbital motion, excluding reversible potential energy.
  const type = p.hit ? 'contact' : p.work > 3 ? 'assist' : p.work < -3 ? 'brake' : 'coast'
  emit(s, type, {moon, work:p.work, clearance:p.closest, at:p.at})
  if (type === 'assist') {
    s.assists++
    if (!s.usedJets && !s.weave && s.previous !== null && s.previous !== moon) {
      s.weave = true
      emit(s, 'weave', {moons:[s.previous, moon]})
    }
  }
  s.previous = type === 'assist' ? moon : null
}

function miss(s, reason, data) {
  s.status = 'miss'
  emit(s, 'miss', {reason, ...data})
}

function inside(s, target) {
  return target && Math.hypot(s.x-target.x, s.y-target.y) <= target.r
}

function tick(leg, s, steer) {
  let ax = 0, ay = -.32
  if (steer && s.fuel > 0) {
    const burn = Math.min(s.fuel, Math.abs(steer)*STEP)
    const thrust = Math.sign(steer)*4*burn/STEP / (Math.hypot(s.vx,s.vy) || 1)
    ax += thrust*s.vy
    ay -= thrust*s.vx
    s.fuel -= burn
    if (!s.usedJets) emit(s, 'jet')
    if (s.weave) {
      s.weave = false
      emit(s,'weaveLost')
    }
    s.usedJets = true
  }
  for (let i=0; i<leg.moons.length; i++) {
    const m = leg.moons[i], b = moonAt(m,s.t), p = s.passes[i]
    const dx = s.x-b.x, dy = s.y-b.y, d = Math.hypot(dx,dy)
    const gap = d-m.r
    p.min = Math.min(p.min,gap)
    const pull = -m.mu / (d*d + (.32*m.r)**2)**1.5
    ax += dx*pull
    ay += dy*pull
    if (d < 4*m.r) {
      if (!p.active) Object.assign(p,{active:true, closest:Infinity, work:0, hit:false})
      if (gap < p.closest) { p.closest = gap; p.at = s.t }
      // Partial time derivative of the softened moving potential.
      p.work += pull*(dx*b.vx + dy*b.vy)*STEP
    } else if (p.active) finishPass(s,p,i)

    const ux = s.vx-b.vx, uy = s.vy-b.vy
    if (gap <= 0) {
      const normal = (ux*dx+uy*dy)/(d || 1)
      if (!d || normal <= -.55*Math.hypot(ux,uy))
        return miss(s,'crash',{moon:i,normal})
      if (normal < 0) {
        s.vx -= 1.8*normal*dx/d
        s.vy -= 1.8*normal*dy/d
        p.hit = true
        emit(s,'rebound',{moon:i,normal})
      }
      s.x -= gap*dx/d
      s.y -= gap*dy/d
    }
    const depth = (m.air || 0)-gap
    if (m.air && depth > 0) {
      if (!p.air) emit(s,'drag',{moon:i})
      const drag = .22*depth/m.air
      ax -= drag*ux
      ay -= drag*uy
      p.air = true
    } else p.air = false
  }
  s.vx += ax*STEP
  s.vy += ay*STEP
  s.x += s.vx*STEP
  s.y += s.vy*STEP
  s.t = ++s.ticks / 120
  s.peak = Math.max(s.peak,Math.hypot(s.vx,s.vy))
  if (!s.pollen && inside(s,leg.pollen)) {
    s.pollen++
    emit(s,'pollen')
  }
  if (inside(s,leg.goal)) {
    if (Math.hypot(s.vx,s.vy) > (leg.goal.maxSpeed ?? Infinity))
      return miss(s,'overspeed')
    s.status = 'bloom'
    emit(s,'bloom')
  } else if (s.t >= 13 || (leg.goal && Math.hypot(s.x,s.y) > Math.hypot(leg.goal.x,leg.goal.y)+35))
    miss(s,'outside')
}

export function advance(leg,s,steer,dt) {
  if (s.status !== 'flying') return s
  s.remainder += dt*120
  const count = Math.floor(s.remainder+1e-10)
  s.remainder -= count
  for (let i=0; i<count && s.status==='flying'; i++) tick(leg,s,clamp(steer,-1,1))
  return s
}

export function predict(leg,angle,power) {
  const s = launch(leg,angle,power), points = []
  do {
    points.push({x:s.x,y:s.y,t:s.t,status:s.status})
    if (s.status !== 'flying') return points
    advance(leg,s,0,1/30)
  } while (true)
}
