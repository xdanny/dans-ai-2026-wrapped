import {launch,advance,moonAt,STEP} from './physics.mjs'

const gardens = ['Seedbeds','Twinfruit','Nectar Seas','Split Blooms','Starfall']
const titles = [
  'First Light','Pear Parade','Honey Hook','Cider Bend','Green Lantern','Last Bud',
  'Cherry Bells','Double Dutch','Ribbon Knot','Sour Sisters','Mirror Lake','Treble Clef',
  'Amber Tide','Sugar Shoal','Crosscurrent','Honeycomb Bay','Syrup Strait','Undertow',
  'Wishbone','Petal Paths','Forked Lightning','Orchid Arch','Twin Crowns','The Reunion',
  'Windfalls','Meteor Melon','Plum Rain','Comet Tail','Midnight Harvest','Orchard of Stars'
]
const rad = Math.PI/180
const cache = new Map()

// Specify the fruit by its position and velocity at the intended encounter.
// Solve backwards for the drifting centre of its circular orbit.
function fruit(rand,g,t,x,y,a,side,brake,large) {
  const r = (large ? 7 : 5) + rand()*1.8
  const orbit = 2+rand()*5
  const omega = (rand()<0.5 ? -1 : 1)*(0.22+rand()*0.32)
  const phase = rand()*2*Math.PI
  const dx = orbit*Math.cos(phase), dy = orbit*Math.sin(phase)
  const normal = side*(brake ? -1 : 1)*(1.6+rand()*2)
  const along = rand()*4-2
  const vx = along*Math.cos(a)-normal*Math.sin(a)+omega*dy
  const vy = (g===4 ? -4-rand()*3 : along*Math.sin(a)+normal*Math.cos(a))-t*0.22-omega*dx
  return {r,mu:r*(36+rand()*22),orbit,omega,phase:phase-omega*t,
    vx,vy,x:x-vx*t-dx,y:y-vy*t-dy}
}

function fly(leg,ticks,collect=false,angle=leg.idealAngle,power=1) {
  const s = launch(leg,angle,power)
  const seams = []
  while (s.ticks<ticks && s.status==='flying') {
    const {x,y} = s
    advance(leg,s,0,STEP)
    if (collect) s.passes.forEach((p,i)=>{
      if (!seams[i] || p.clearance<seams[i].gap) seams[i]={x,y,gap:p.clearance}
    })
  }
  return {s,seams}
}

// Offer a seam on a tighter, still deliverable approach when one exists.
function placePollen(leg,end,seams) {
  let best = Math.min(...seams.map(p=>p.gap))
  for (const [offset,power] of [[-1,1],[1,1],[-2,0.96],[2,0.96],[0,0.95]]) {
    const route = fly(leg,end+120,true,leg.idealAngle+offset,power)
    const gap = Math.min(...route.seams.map(p=>p.gap))
    if (route.s.status==='bloom' && gap>0.1 && gap<best) {
      best = gap
      seams = route.seams
    }
  }
  for (const [moon,p] of seams.entries()) {
    if (p.gap===best || p.gap<2.6) leg.pollen.push({x:p.x,y:p.y,r:0.46,moon})
  }
}

function separated([a,b]) {
  if (!b) return true
  for (let tick=0; tick<=14*120; tick+=6) {
    const p = moonAt(a,tick*STEP), q = moonAt(b,tick*STEP)
    if (Math.hypot(p.x-q.x,p.y-q.y)<a.r+b.r+1) return false
  }
  return true
}

function replay(leg,angle=leg.idealAngle) {
  return advance(leg,launch(leg,angle,1),0,14)
}

// Place the disc only after the free flight. Replay with the disc present
// because capture on its near edge may precede the last encounter exit.
function placeGoal(leg,end,split) {
  const opening = leg.course===0 && leg.hop===0
  const {s,seams} = fly(leg,end,true)
  const badPass = p => p.clearance<0.35 || p.clearance>(split ? 9 : 7) || p.inside
  if (s.status==='miss' || s.x<42 || s.passes.some(badPass)) return false
  if (leg.garden==='Twinfruit' && s.assists<2) return false

  const r = opening ? 7 : 3.5+(leg.course*6+leg.hop)%4*0.45
  leg.goal = {x:s.x,y:s.y,r}
  const result = replay(leg)
  if (result.status!=='bloom' || result.t<8 || result.assists!==s.assists) return false
  if (!opening && replay(leg,leg.startAngle).status==='bloom') return false
  if (split) {
    const early = fly(leg,end-55).s
    leg.shortcut = {x:early.x,y:early.y,r}
    if (replay({...leg,goal:leg.shortcut}).t<8) return false
  }
  placePollen(leg,end,seams)
  return true
}

function build(course,hop) {
  const id = course*6+hop, g = Math.floor(course/6)
  let seed = (id+1)*7919
  const rand = () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  const split = g===3
  const axis = id===0 ? 0 : (id*37%61)-30
  const spread = 16+id%6
  const angles = split ? [axis-spread,axis+spread] : [axis]
  const startAngle = !id || split ? axis : axis+(id%2 ? 1 : -1)*(9+id%17)
  const end = (split ? 1120 : 1050)+Math.floor(rand()*(split ? 180 : 250))
  const a = axis*rad, nx = Math.cos(a), ny = Math.sin(a)
  const flows = g===2 ? [{nx,ny,center:42+rand()*18,width:10+rand()*9,
    strength:(id%2 ? -1 : 1)*(1.5+rand()*2)}] : []
  for (let attempt=0;attempt<1000;attempt++) {
    const side = g===4 ? -1 : rand()<0.5 ? 1 : -1
    const t = split ? 3.5+rand()*0.6 : 2.5+rand()*1.5
    const offset = split ? 0 : side*(10+rand()*5)
    const first = fruit(rand,g,t,10*t*nx-offset*ny,10*t*ny+offset*nx-0.11*t*t,
      a,side,g===0 && id%4===3,id%3!==1)
    const moons = [first]
    const legs = angles.map((idealAngle,branch)=>({course,hop,branch,title:titles[course],
      garden:gardens[g],startAngle,idealAngle,moons,flows,pollen:[]}))
    if (g!==0 && !split) {
      // Offset the second fruit from the tangent after the first bend.
      const time = 5.6+rand()*1.45
      const {s} = fly(legs[0],Math.round(time*120))
      if (s.status==='miss' || s.passes[0].clearance<0.35) continue
      const b = Math.atan2(s.vy,s.vx)
      const flank = g===4 ? (id%3 ? 1 : -1) : id%3 ? -side : side
      const gap = flank*(9+rand()*5)
      moons.push(fruit(rand,g,time,s.x-gap*Math.sin(b),s.y+gap*Math.cos(b),
        b,flank,g===2 && id%3===0,id%3===1))
    }
    if (moons.some(m=>{
      const p = moonAt(m,0)
      return Math.hypot(p.x,p.y)<2.8*m.r
    })) continue
    if (!separated(moons)) continue
    if (!legs.every(leg => placeGoal(leg,end,split))) continue
    if (split) {
      const [u,v] = legs.map(l => l.goal)
      if (Math.hypot(u.x-v.x,u.y-v.y)<20) continue
      if (legs.some((l,i) => replay(l,angles[1-i]).status==='bloom')) continue
    }
    return legs
  }
  throw Error('No layout for '+id)
}

export function makeLeg(courseIndex,hopIndex,branch=0) {
  if (![courseIndex,hopIndex,branch].every(Number.isInteger) ||
      courseIndex<0 || courseIndex>=30 || hopIndex<0 || hopIndex>=6 ||
      (branch!==0 && !(branch===1 && courseIndex>=18 && courseIndex<24)))
    throw new RangeError('Invalid delivery')
  const id = courseIndex*6+hopIndex
  if (!cache.has(id)) cache.set(id,build(courseIndex,hopIndex))
  return structuredClone(cache.get(id)[branch])
}
