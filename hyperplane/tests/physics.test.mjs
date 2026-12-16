import test from 'node:test'
import assert from 'node:assert/strict'
import {makeLeg} from '../game/courses.mjs'
import {launch, advance, predict, moonAt, aim, STEP} from '../game/physics.mjs'

const run = (leg, angle, power=1) => advance(leg,launch(leg,angle,power),0,13)
const legs = Array.from({length:180},(_,i)=>makeLeg(Math.floor(i/6),i%6))
const forks = legs.slice(108,144).map(l=>makeLeg(l.course,l.hop,1))

function replay(routes) {
  const times = [], counts = {}, peaks = []
  let close = 0, gated = 0
  for (const l of routes) {
    const label = [l.title,l.hop,l.branch].join('/')
    let a = l.startAngle
    for (let k=0;k<130 && a!==l.idealAngle;k++) a = aim(a,l.idealAngle-a)
    assert.equal(a,l.idealAngle,label)
    const s = launch(l,a,1)
    while (s.status==='flying') advance(l,s,0,1/60)
    assert.equal(s.status,'bloom',label)
    assert.ok(s.t>=8 && s.t<=11,label)
    assert.ok(s.passes.every(p=>p.min>0),label)
    if (s.passes.some(p=>p.min<1.5)) close++
    if (l.goal.maxSpeed) {
      gated++
      assert.ok(s.events.some(e=>e.type==='brake'))
    }
    if (a) assert.equal(run(l,0).status,'miss',label)
    if (!l.branch) {
      for (const delta of [-.2,.2]) assert.equal(run(l,a+delta).status,'bloom',label)
      if (l.course>=24 || (l.course>=12 && l.course<18))
        assert.ok(s.events.some(e=>e.type==='drag'))
    }
    assert.ok(s.pollen || [-2,2,-1,1,-.5,.5].some(d=>{
      const u = run(l,a+d)
      return u.pollen && u.status==='bloom'
    }),label)
    for (const e of s.events) {
      counts[e.type] = (counts[e.type] || 0)+1
      if (e.type==='assist') assert.ok(e.work>3)
      if (e.type==='brake') assert.ok(e.work< -3)
      if (e.type==='weave') {
        assert.equal(new Set(e.moons).size,2)
        assert.equal(s.assists,2)
      }
    }
    times.push(s.t)
    peaks.push(s.peak)
  }
  times.sort((a,b)=>a-b)
  const mid = times.length/2
  const total = times.reduce((a,b)=>a+b)
  console.log({routes:times.length,min:times[0],median:(times[mid-1]+times[mid])/2,
    max:times.at(-1),total,peak:Math.max(...peaks),close,gated,counts})
  return {total,counts,close,gated}
}

test('30 courses, six physically distinct launches each',()=>{
  assert.equal(new Set(legs.map(l=>l.title)).size,30)
  assert.equal(new Set(legs.map(l=>JSON.stringify(l.moons))).size,180)
  for (let i=0;i<180;i+=6) {
    const six = legs.slice(i,i+6)
    assert.equal(new Set(six.map(l=>l.idealAngle)).size,6)
    assert.equal(new Set(six.map(l=>l.garden)).size,1)
  }
  const {total,counts,close,gated} = replay(legs)
  assert.ok(total>1200 && counts.assist>200 && counts.brake>40 && counts.weave>60)
  assert.ok(close>40 && gated>5 && counts.pollen<160)
})

test('Split Blooms offers separate destinations in identical fields',()=>{
  for (const l of forks) {
    const base = legs[l.course*6+l.hop]
    assert.deepEqual(l.moons,base.moons)
    assert.ok(Math.hypot(l.goal.x-base.goal.x,l.goal.y-base.goal.y)>22)
    assert.equal(run(l,base.idealAngle).status,'miss')
  }
  replay(forks)
})

test('release, preview, free aim and deterministic substeps',()=>{
  const l = legs[0]
  assert.equal(l.idealAngle,0)
  for (const a of [-2,0,2]) assert.equal(run(l,a).status,'bloom')
  const s = launch(l,0,1)
  assert.deepEqual([s.t,s.x,s.y],[0,0,0])
  advance(l,s,0,STEP/2)
  assert.equal(s.t,0)
  advance(l,s,0,STEP/2)
  assert.equal(s.t,STEP)
  assert.equal(aim(0,-1,true),-.1)
  for (const power of [.55,1]) {
    const path = predict(l,0,power)
    const state = launch({...l,idealAngle:60},0,power)
    for (const p of path) {
      advance(l,state,0,p.t-state.t)
      assert.deepEqual(p,{x:state.x,y:state.y,t:state.t,status:state.status})
    }
  }
  assert.equal(run(l,0,.55).status,'miss')
})

test('orbit velocity includes collapse and jets spend finite fuel',()=>{
  const l = legs[150], m = l.moons[0]
  const b = moonAt(m,4), c = moonAt(m,4.000001)
  for (const k of ['x','y']) assert.ok(Math.abs((c[k]-b[k])*1e6-b['v'+k])<1e-4)
  const s = advance(l,launch(l,0,1),1,1)
  assert.equal(s.fuel,0)
  assert.ok(s.vy< -2)
  const twin = legs.find(l=>run(l,l.idealAngle).weave)
  const u = advance(twin,launch(twin,twin.idealAngle,1),.01,STEP)
  advance(twin,u,0,13)
  assert.equal(u.assists,2)
  assert.equal(u.weave,false)
})

test('direct impact, glancing rebound, speed limit and fresh retry',()=>{
  const l = {moons:[{x:3,y:0,r:1,mu:1}]}
  const s = run(l,0)
  assert.equal(s.events.at(-1).reason,'crash')
  assert.ok(s.t<.3)
  assert.equal(launch(l,0,1).status,'flying')
  l.moons[0].y = .93
  assert.ok(run(l,0).events.some(e=>e.type==='rebound'))
  assert.equal(run({moons:[],goal:{x:1,y:0,r:.2,maxSpeed:8}},0).events.at(-1).reason,'overspeed')
})

test('changing aim reverses energy exchange in the opening field',()=>{
  const l = legs[0]
  assert.ok(run(l,0).events.some(e=>e.type==='assist'))
  assert.ok(run(l,-35).events.some(e=>e.type==='brake'))
})

test('moving gaps close on weave routes and leave room between rinds',()=>{
  let closing = 0
  for (const l of legs.slice(36)) {
    const [a,b] = l.moons
    function gap(t) {
      const u = moonAt(a,t), v = moonAt(b,t)
      return Math.hypot(u.x-v.x,u.y-v.y)-a.r-b.r
    }
    for (let k=0;k<=130;k++) assert.ok(gap(k/10)>0)
    if (gap(5)<gap(3) && run(l,l.idealAngle).weave) closing++
  }
  assert.ok(closing>=72)
})
