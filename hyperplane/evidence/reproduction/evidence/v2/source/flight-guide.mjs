import {advance,moonAt} from './physics.mjs'

// Forecast on a private copy, retaining encounter work and fractional time.
export function forecast(leg,state,turn=0){
  const s={...state,events:[],encounters:state.encounters.map(e=>({...e}))}
  let distance=Infinity, gap=Infinity, pass=null
  while(s.status==='flying'){
    advance(leg,s,s.t-state.t<.15?turn:0,1/30)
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
  if(!state.fuel||!coast.distance||coast.reason==='fast')return ''
  const left=forecast(leg,state,-1),right=forecast(leg,state,1)
  if(Math.min(left.distance,right.distance)>=coast.distance-.2)return ''
  return left.distance<right.distance?'← Steer left':'Steer right →'
}
