export const STEP = 1 / 120
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

export function tapAim(angle,direction) {
  return clamp(Math.round(angle)+Math.sign(direction),-65,65)
}

export function moonAt(m, t) {
  const {phase=0,omega=0,orbit=0,vx=0,vy=0} = m
  const a = phase + omega * t
  const dx = orbit * Math.cos(a), dy = orbit * Math.sin(a)
  return {x:m.x + vx*t + dx, y:m.y + vy*t + dy,
    vx:vx - omega*dy, vy:vy + omega*dx}
}

export function launch(leg, angle, power) {
  const a = clamp(angle,-65,65)*Math.PI/180
  const v = 10*clamp(power,0,1)
  return {x:0,y:0,vx:v*Math.cos(a),vy:v*Math.sin(a),t:0,ticks:0,remainder:0,
    fuel:2, held:false, status:'flying', events:[], score:0, peak:v,
    assists:0, weave:false, collected:[], passes:leg.moons.map(() =>
      ({inside:false, work:0, credited:false, contact:false, clearance:Infinity}))}
}

function event(s,type,data={}) {
  s.events.push({type,t:s.t,...data})
}

function finish(s,status,reason) {
  s.status = status
  s.remainder = 0
  if (status === 'bloom') {
    s.weave = s.fuel === 2 && s.assists >= 2
    s.score = (100 + 25*s.assists + 150*s.collected.length)*(s.weave ? 2 : 1)
    if (s.weave) event(s,'weave')
  } else s.collected.length = 0
  event(s,status,{reason,score:s.score})
}

function jet(s,steer) {
  if (steer && !s.held && s.fuel) {
    const dv = clamp(steer,-1,1)*(s.collected.length ? 0.85 : 1.6)
    const v = Math.hypot(s.vx,s.vy)
    const dx = v ? -s.vy/v : 0, dy = v ? s.vx/v : 1
    s.vx += dx*dv
    s.vy += dy*dv
    s.fuel--
    event(s,'jet',{dv})
  }
  s.held = !!steer
}

function step(leg,s,steer) {
  jet(s,steer)
  let ax = 0, ay = -0.22
  for (const f of leg.flows ?? []) {
    const u = (s.x*f.nx + s.y*f.ny - f.center)/f.width
    if (Math.abs(u)<1) {
      const a = f.strength*(1-u*u)
      ax -= f.ny*a
      ay += f.nx*a
    }
  }
  for (let i=0;i<leg.moons.length;i++) {
    const m = leg.moons[i], p = moonAt(m,s.t), pass = s.passes[i]
    const x = s.x-p.x, y = s.y-p.y, d = Math.hypot(x,y)
    pass.clearance = Math.min(pass.clearance,d-m.r)
    if (d <= m.r) {
      const vn = (x*(s.vx-p.vx)+y*(s.vy-p.vy))/(d || 1)
      if (!d || vn < -0.48*Math.hypot(s.vx-p.vx,s.vy-p.vy))
        return finish(s,'miss','crash')
      if (vn < 0) {
        s.vx -= 1.8*vn*x/d
        s.vy -= 1.8*vn*y/d
        event(s,'bounce',{moon:i})
      }
      pass.contact = true
    }
    const k = -m.mu / (d*d + (0.36*m.r)**2)**1.5
    ax += x*k
    ay += y*k
    // Explicit time derivative of the moving potential, per unit pod mass.
    if (d < 2.8*m.r) {
      if (!pass.inside) {
        pass.inside = true
        pass.work = 0
        event(s,'enter',{moon:i})
      }
      pass.work += k*(x*p.vx+y*p.vy)*STEP
    } else if (pass.inside) {
      pass.inside = false
      const gain = pass.work
      const credit = !pass.contact && !pass.credited && gain > 0.5
      if (credit) {
        pass.credited = true
        s.assists++
      }
      event(s,credit ? 'assist' : gain < -0.5 ? 'brake' : 'exit',{moon:i,gain})
    }
  }
  s.vx += ax*STEP
  s.vy += ay*STEP
  s.x += s.vx*STEP
  s.y += s.vy*STEP
  s.t = ++s.ticks*STEP
  s.peak = Math.max(s.peak,Math.hypot(s.vx,s.vy))
  for (let i=0;i<leg.pollen.length;i++) {
    const p = leg.pollen[i]
    if (!s.collected.includes(i) && Math.hypot(s.x-p.x,s.y-p.y)<=p.r) {
      s.collected.push(i)
      event(s,'pollen',{index:i})
    }
  }
  const g = leg.goal
  if (g && Math.hypot(s.x-g.x,s.y-g.y)<=g.r) finish(s,'bloom','capture')
  else if (s.t>=14 || Math.hypot(s.x,s.y)>200) finish(s,'miss','bounds')
}

export function advance(leg,s,steer,dt) {
  if (s.status !== 'flying') return s
  s.remainder += dt
  while (s.remainder >= STEP-1e-12 && s.status === 'flying') {
    s.remainder -= STEP
    step(leg,s,steer)
  }
  return s
}

export function predict(leg,angle,power) {
  const s = launch(leg,angle,power), points = []
  do {
    points.push({x:s.x,y:s.y,t:s.t})
    advance(leg,s,0,STEP)
  } while (s.status === 'flying')
  points.push({x:s.x,y:s.y,t:s.t})
  return points
}
