import {advance,moonAt} from './physics.mjs'

// Forecast on a private copy, retaining encounter work and fractional time.
export function forecast(leg,state,turn=0,duration=.15){
  const s={...state,events:[],encounters:state.encounters.map(e=>({...e}))}
  let distance=Infinity, gap=Infinity, pass=null
  while(s.status==='flying'){
    advance(leg,s,s.t-state.t<duration-1e-8?turn:0,1/30)
    distance=Math.min(distance,Math.hypot(s.x-leg.goal.x,s.y-leg.goal.y))
    if(!turn)for(const [moon,m] of leg.moons.entries()){
      const p=moonAt(m,s.t),d=Math.hypot(p.x-s.x,p.y-s.y)
      if(d<26&&d-m.r<gap){
        gap=d-m.r
        pass={moon,t:s.t}
      }
    }
  }
  return {pass,distance:s.status==='bloom'?0:distance,reason:s.events.at(-1)?.reason}
}

export function correction(leg,state,coast){
  if(!state.fuel||!coast.distance)return ''
  // Prefer a small correction. Only recommend turns that actually bloom,
  // including the speed check on braking approaches.
  for(const duration of [2/15,1/3,2/3,1,1.5]){
    for(const turn of [-1,1]){
      if(forecast(leg,state,turn,duration).distance===0)
        return turn<0?'← Steer left':'Steer right →'
    }
    if(duration>=state.fuel*1.5)break
  }
  return ''
}
