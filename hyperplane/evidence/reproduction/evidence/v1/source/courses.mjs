import {launch, advance, moonAt} from './physics.mjs'

const gardens = ['Seedbeds','Twinfruit','Nectar Seas','Split Blooms','Starfall']
const titles = [
  'Plum Wake','Peach Swing','Mulberry Dip','Apricot Rise','Lemon Bend','Bramble Brake',
  'Cherry Twins','Pear Scissors','Fig Crossing','Lychee Lock','Quince Narrows','Tangerine Thread',
  'Honeydew Mist','Mango Surf','Guava Shoals','Citrus Undertow','Papaya Foam','Persimmon Tide',
  'Apple Divide','Pluot Pass','Melon Delta','Coconut Keys','Berry Switch','Pomegranate Crown',
  'Falling Figs','Spiral Peel','Kiwi Eclipse','Crumbling Core','Comet Grapes','Last Light'
]
const aims = [0,18,-16,27,-25,10, -31,23,-12,34,-23,14]
const radians = Math.PI/180
function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0
    return seed / 2**32
  }
}

// Specify a position and tangent at the planned encounter, then rewind the orbit.
function fruit(rand, garden, angle, along, across, t, direction, mist) {
  const a = angle*radians
  const x = along*Math.cos(a)-across*Math.sin(a)
  const y = along*Math.sin(a)+across*Math.cos(a)
  const phaseAtPass = a + (rand()-.5)*1.3
  const orbit = 22+rand()*35
  const collapse = garden===4 ? 1+rand()*1.7 : 0
  const omega = direction*(2.6+rand()*2.9)/orbit
  const r = 3.6+rand()*2.6
  return {r, mu: 310+rand()*340, orbit:orbit+collapse*t, collapse, omega,
    phase:phaseAtPass-omega*t, cx:x-orbit*Math.cos(phaseAtPass),
    cy:y-orbit*Math.sin(phaseAtPass), air:mist ? r+8 : 0}
}

function layout(g, angle, hop, rand, brake) {
  const side = rand()<.5 ? 1 : -1
  const distance = 29+rand()*14
  const split = g===3
  const first = fruit(rand,g,angle,distance,split ? rand()*5-2.5 : side*(10+rand()*10),
    distance/12, brake ? -side : side, g===2 || (g===4 && hop%2===0))
  if (!g) return [first]
  const sign = hop%3===2 && g!==1 ? side : -side
  const second = fruit(rand,g,angle,distance+23+rand()*20,sign*(4+rand()*23),
    (distance+29)/12,sign,g===4 && hop%2===1)
  return [first,second]
}

function design(leg, duration, g, brake) {
  const s = launch(leg,leg.idealAngle,1)
  let cloud, nearest = Infinity
  for (let frame=0; frame<duration; frame++) {
    advance(leg,s,0,1/30)
    if (s.clearance < .25 || s.status !== 'flying') return false
    for (const m of leg.moons) {
      const p = moonAt(m,s.t)
      const gap = Math.hypot(p.x-s.x,p.y-s.y)-m.r
      if (gap < nearest) {
        nearest = gap
        const shift = Math.min(1.7,gap*.65)/(gap+m.r)
        cloud = {x:s.x+(p.x-s.x)*shift,y:s.y+(p.y-s.y)*shift,r:1.3,rare:true}
      }
    }
  }
  if (s.x<48 || nearest>12 || (brake ? !s.brakes : !s.assists)) return false
  if (g===1 && leg.hop%2===0 && (!s.needle || nearest>6)) return false
  if (!leg.course && !leg.hop && (nearest>5 || s.peakSpeed<16)) return false
  if (g===4 && nearest>6) return false
  if (g===2 && !s.events.some(e=>e.type==='drag')) return false
  const speed = Math.hypot(s.vx,s.vy)
  if (speed<6 || (brake && speed>11)) return false
  leg.goal = {x:s.x,y:s.y,r:leg.course===0 ? 6 : 3.8, maxSpeed:brake ? 11.8 : Infinity}
  leg.pollen = [cloud]
  return true
}

// Reject intersecting fruit. On thread hops also require a closing gap.
function separated(moons, thread) {
  if (moons.length===1) return true
  let closing = false
  let previous = 0
  for (let frame=0; frame<=120; frame++) {
    const a = moonAt(moons[0],frame/10)
    const b = moonAt(moons[1],frame/10)
    const gap = Math.hypot(a.x-b.x,a.y-b.y)-moons[0].r-moons[1].r
    if (gap<1) return false
    if (frame>=25 && frame<=45 && gap<previous && gap<33) closing = true
    previous = gap
  }
  return !thread || closing
}

function tunePollen(leg) {
  const cloud = leg.pollen[0]
  for (const offset of [0,-1,1,-2,2]) {
    const angle = leg.idealAngle+offset
    if (Math.abs(angle)>65) continue
    const s = advance(leg,launch(leg,angle,1),0,12)
    if (s.status==='bloom' && s.collected && s.clearance>0) return
  }
  // Keep the cloud reachable even on a single-degree approach.
  cloud.r = 1.8
  cloud.rare = false
}

function plan(course,hop) {
  const g = Math.floor(course/6)
  const n = course*6+hop
  const rand = randomStream(72931+n*17171)
  let axis = aims[n%12] + (course ? Math.floor(rand()*17)-8 : 0)
  const fork = 20+Math.floor(rand()*10)
  if (g===3) axis = Math.sign(axis)*Math.min(65-fork,Math.abs(axis))
  else if (n && Math.abs(axis)<6) axis = -7
  const angles = g===3 ? [axis-fork,axis+fork] : [axis]
  const brake = (g===0 && course>0 && hop%3===2) || (g===4 && hop===5)
  const durations = angles.map(()=>264+Math.floor(rand()*61))
  const moons = layout(g,axis,hop,randomStream(orbitSeeds[course][hop]),brake)
  const legs = angles.map((idealAngle,branch)=>({
    course,hop,branch,title:titles[course],garden:gardens[g],
    startAngle:g===3 ? axis : 0,idealAngle,moons,pollen:[]
  }))
  if (!separated(moons,g===1 && hop===0) ||
      !legs.every((leg,i)=>design(leg,durations[i],g,brake || (g===3 && i===0)))) {
    throw Error('Invalid orbit seed for '+titles[course]+' hop '+hop)
  }
  legs.forEach(tunePollen)
  return legs
}

export function makeLeg(courseIndex,hopIndex,branch=0) {
  const split = courseIndex>=18 && courseIndex<24
  if (!Number.isInteger(courseIndex) || !titles[courseIndex] ||
      !Number.isInteger(hopIndex) || hopIndex<0 || hopIndex>5 ||
      !(branch===0 || (split && branch===1))) throw RangeError('Invalid delivery')
  return plan(courseIndex,hopIndex)[branch]
}


// One selected orbit seed per hop, grouped by course. These reproduce the
// chosen moon parameters without searching candidate orbits during play.
const orbitSeeds = [
  [3803609757, 3733252760, 1475610147, 3512934830, 1255292217, 3292616900],
  [141776226, 681844081, 1221911936, 1761979791, 2302047646, 2842115501],
  [3382183356, 3922251211, 167351770, 707419625, 1247487480, 664931983],
  [334682238, 2867691045, 192543956, 3947826755, 192927314, 732995169],
  [1273063024, 1813130879, 1987651574, 2893266589, 3433334444, 3973402299],
  [218502858, 758570713, 3212613512, 1838706423, 2378774278, 2918842133],
  [2600399499, 3998977843, 244078402, 784146257, 290264661, 1864281967],
  [1762448507, 2944417677, 339667261, 4024553387, 663270580, 809721801],
  [3050612015, 1889857511, 182558687, 2969993221, 1204446794, 4050128931],
  [589195721, 835297345, 3433471994, 1915433055, 641994651, 2995568765],
  [2030781076, 4075704475, 2605407789, 860872889, 2679283545, 1941008599],
  [3081477960, 3021144309, 1132359714, 4101280019, 2522174971, 886448433],
  [915562421, 1263835326, 954643531, 3046719853, 3586787708, 4126855563],
  [371956122, 2907288639, 1071886861, 1992159687, 166185129, 3552717339],
  [3612363252, 3875431689, 592507291, 1208670746, 3729385627, 227924763],
  [1267292411, 548607443, 1306373521, 3119579962, 2997618829, 3070342539],
  [1503242920, 1516750493, 2583378630, 3123446485, 3663514340, 4203582195],
  [448682754, 988750609, 1528818464, 2321536172, 2968965068, 3214000005],
  [3331101539, 1231228539, 995987935, 3429799764, 19679743, 3489229494],
  [1900988349, 4093676892, 1419884133, 1918461926, 3411535086, 4070591480],
  [1796185715, 241039498, 2284814803, 240206454, 4105540925, 1335000574],
  [1498549484, 2262877060, 66005746, 1190881680, 226559031, 1350309084],
  [2913188591, 2996099561, 3362961113, 1862283002, 2858413962, 3101024092],
  [4089951548, 3834630950, 549570354, 1542468983, 1903124644, 777013122],
  [3266134151, 200327281, 1196741080, 3175955678, 1752219283, 4185982477],
  [602136018, 1883842779, 2880256578, 3876670377, 2762407438, 3041758945],
  [3842543148, 87643707, 199845163, 1883920692, 2261632378, 3258046177],
  [1433905793, 370005824, 1117764440, 113219251, 3945147876, 1417633783],
  [1217092948, 3366511334, 2813558526, 337282279, 3893694236, 3488737231],
  [4063745243, 1218930505, 4009861841, 1835436492, 3017211576, 1781553090],
]
