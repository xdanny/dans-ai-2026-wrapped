import {launch, advance, moonAt} from './physics.mjs'

const gardens = ['Seedbeds','Twinfruit','Nectar Seas','Split Blooms','Starfall']
const titles = [
  'Passing Plum','Apricot Dawn','Lemon Lean','Mulberry Bend','Peach Backwash','Quince Switch',
  'Cherry Sisters','Pear Gate','Mirrored Limes','Tangerine Tango','Damson Scissors','Twin Eclipse',
  'Honey Mist','Syrup Shoals','Mango Tide','Amber Undertow','Guava Foam','Molasses Strait',
  'Forked Stem','Two Horizons','Citrus Compass','Fig Estuary','Divided Crown','Double Harvest',
  'Falling Apples','Spiral Peel','Blood Orange','Crushed Velvet','Last Light','Orchard Heart'
]

function fly(leg,angle,time) {
  return advance(leg,launch(leg,angle,1),0,time)
}

// Place an orbit relative to a tangent on a preliminary free flight.
// The orbit center is fixed once designed. Neither moon tracks the pilot.
function fruit(point,side,sign,g,random) {
  const heading = Math.atan2(point.vy,point.vx)
  const r = 3.8+random()*2.8
  const offset = side*(r+3.4+random()*4)
  const omega = (random()<.5 ? -1 : 1)*(.065+.12*random())
  const shrink = g===4 ? .065+.055*random() : 0
  const phase = heading + (side*sign*Math.sign(omega)<0 ? Math.PI : 0)
    + (random()-.5)*1.6 - omega*point.t
  const orbit = (1.7+random()*2.7)*Math.exp(shrink*point.t)/Math.hypot(omega,shrink)
  const m = {x:0,y:0,r,mu:150+random()*235,orbit,omega,phase,shrink,
    air:g===2 || g===4 ? r*.75 : 0}
  const b = moonAt(m,point.t)
  m.x = point.x-offset*Math.sin(heading)-b.x
  m.y = point.y+offset*Math.cos(heading)-b.y
  return m
}

function design(id,trial) {
  const course = Math.floor(id/6), hop = id%6, g = Math.floor(course/6)
  let seed = (id+1)*7919 + trial*104729
  function random() {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0
    return seed/4294967296
  }
  const angle = id===0 ? 0 : [16,-9,25,8,-21,34][hop]+(course*7+hop*3)%11-5
  const leg = {course,hop,garden:gardens[g],title:titles[course],moons:[],
    startAngle:0,idealAngle:angle}
  const side = random()<.5 ? -1 : 1
  const first = fly(leg,angle,(g ? 2.15 : 3.3)+random()*1.6)
  leg.moons.push(fruit(first,side,hop===4 || (!g && hop===2) ? -1 : 1,g,random))
  if (g) {
    const second = fly(leg,angle,5.2+random()*1.85)
    leg.moons.push(fruit(second,hop===3 ? side : -side,hop===5 ? -1 : 1,g,random))
  }
  return leg
}

function timeFor(id) { return 9.05 + (id*71%164)/100 }

// Selected orbit seeds, grouped by garden. Rotate the encounter order per course.
const layouts = [
  [0, 2, 0, 0, 0, 1, 0, 18, 0, 0, 0, 0, 0, 4, 0, 0, 1, 14, 0, 4, 0, 0, 1, 9, 1, 13, 0, 0, 0, 24, 1, 6, 0, 0, 0, 17],
  [6, 97, 1, 0, 0, 6, 3, 100, 3, 0, 0, 19, 17, 36, 0, 0, 0, 0, 7, 29, 1, 0, 1, 11, 0, 22, 3, 0, 0, 4, 5, 82, 5, 0, 0, 0],
  [1, 62, 4, 1, 3, 2, 9, 32, 10, 0, 0, 49, 2, 22, 0, 2, 0, 20, 4, 18, 11, 1, 0, 14, 6, 88, 1, 1, 0, 5, 3, 100, 1, 0, 0, 15],
  [9, 55, 3, 0, 2, 6, 23, 6, 12, 0, 4, 5, 3, 60, 0, 0, 1, 23, 11, 46, 4, 0, 1, 1, 11, 1, 7, 0, 2, 6, 18, 32, 7, 0, 1, 47],
  [11, 35, 5, 2, 1, 27, 7, 130, 1, 2, 1, 19, 7, 69, 2, 2, 1, 7, 9, 48, 0, 0, 1, 19, 8, 7, 3, 2, 2, 5, 0, 28, 10, 1, 2, 3],
]
const forkAngles = [36, 8, -12, -8, -52, 18, -8, -24, 47, 27, -44, 54, 39, -34, -9, -11, -49, 50, 29, 7, 44, 19, 11, 23, -9, 9, 12, -8, -45, 47, 32, -18, 42, 22, -44, 15]

function cloud(leg,route) {
  // Prefer a tighter, still successful full-charge line for the collectible.
  let best = route, angle = leg.idealAngle
  const clearance = s => Math.min(...s.passes.map(p=>p.min))
  for (const delta of [-2,2,-1,1,-.5,.5]) {
    const candidate = fly(leg,leg.idealAngle+delta,13)
    if (candidate.status==='bloom' && clearance(candidate)>.1 &&
        clearance(candidate)<clearance(best)) {
      best = candidate
      angle = leg.idealAngle+delta
    }
  }
  const i = best.passes.findIndex(p=>p.min===clearance(best))
  const time = best.passes[i].at ?? 4
  const {x,y} = fly(leg,angle,time)
  return {x,y,r:.42}
}

export function makeLeg(course,hop,branch=0) {
  const g = Math.floor(course/6)
  if (!Number.isInteger(course) || course<0 || course>=30 ||
      !Number.isInteger(hop) || hop<0 || hop>=6 ||
      !(branch===0 || (branch===1 && g===3))) throw new RangeError('Unknown flight')
  const id = course*6+(hop+course)%6
  const leg = design(id,layouts[g][id%36])
  leg.hop = hop
  leg.branch = branch
  if (branch) leg.idealAngle = forkAngles[id%36]
  const route = fly(leg,leg.idealAngle,timeFor(id))
  leg.goal = {x:route.x,y:route.y,r:id===0 ? 6 : g ? 3.6 : 4.5}
  // Delicate blossoms require a slow entry. Leave margin for aim corrections.
  if (route.events.some(e => e.type === 'brake')) {
    const entry = fly(leg,leg.idealAngle,13)
    if (Math.hypot(entry.vx,entry.vy) < 9.4) leg.goal.maxSpeed = 10
  }
  leg.pollen = cloud(leg,route)
  return leg
}
