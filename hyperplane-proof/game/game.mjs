import {makeLeg} from './courses.mjs'
import {launch,advance,predict,tapAim,STEP,moonAt} from './physics.mjs'
import {createStage} from './stage.mjs'
import {wake,play} from './sound.mjs'

const $ = id => document.getElementById(id)
for(const img of document.images){
  const fallback=()=>{img.onerror=null;img.src='./pippa.svg'}
  img.onerror=fallback
  if(img.complete && !img.naturalWidth) fallback()
}
const label = (id,value) => { if ($(id).textContent!==value) $(id).textContent=value }
const saveKey='gravity-orchard-v1'
const initial=()=>({course:0,hop:0,branch:0,second:false})
const book={cursor:initial(),best:{},sound:true,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches}
try { Object.assign(book,JSON.parse(localStorage.getItem(saveKey))) } catch {}
function save(){
  try {localStorage.setItem(saveKey,JSON.stringify(book))} catch {}
}
const chime=name=>{if(book.sound) play(name)}
const now=()=>performance.now()
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
let bonus=0, ring=null, harvests=[], correction=null, pulse=null, learnedRing=false
let phase='title', prior, practice=false, stage, leg, state, angle, preview, lock, hint, center
let second=false, shortcut=false, power=0, charging=null, source, steer=0, repeat, drag
let last=now(), time=0, noticeUntil=0, resetAt=0, inputs=[], pending=[], nextDelivery
const idOf=({course,hop,branch})=>[course,hop,branch].join('/')
const medal=score=>score>=250?'Gold':score>=125?'Silver':'Bronze'
const distance=()=>Math.hypot(leg.goal.x-state.x,leg.goal.y-state.y)
const speed=()=>Math.hypot(state.vx,state.vy)
const split=()=>!!leg.shortcut

function setPhase(value){
  phase=value
  document.body.dataset.phase=value
  last=now()
}
function follows({course,hop,branch}){
  if(split()&&!second) return {course,hop,branch:1-branch,second:true}
  if(hop===5) return {...initial(),course:(course+1)%30}
  return {course,hop:hop+1,branch:0,second:false}
}
function record(){
  const key=idOf(leg)
  const best=book.best[key]
  if(!best || state.score>best.score || (state.score===best.score && state.t<best.t)){
    book.best[key]={score:state.score,t:state.t,angle,power,shortcut,inputs,harvests}
  }
  nextDelivery=follows(leg)
  if(!practice) book.cursor=nextDelivery
  save()
  const finish=leg.hop===5 && (!split()||second)
  const complete=finish && leg.course===29 && !practice
  label('bloom',complete?'Orchard in bloom!':state.weave?'Needle Weave!':finish?'Course in bloom!':'Bloom!')
  label('reward',medal(state.score)+' · +'+state.score+' points · Best '+book.best[key].score)
  label('next',complete?'Fly again →':nextDelivery.second?'Other flower →':finish?'Next course →':'Next hop →')
}

// Center guidance within the continuous full-power capture window.
function findCenter(){
  const reaches=a=>advance(leg,launch(leg,a,1),0,14).status==='bloom'
  let lo=leg.idealAngle, hi=lo
  while(lo>-65 && reaches(lo-1)) lo--
  while(hi<65 && reaches(hi+1)) hi++
  return Math.round((lo+hi)/2)
}
function captures(path){
  const end=path.at(-1), g=leg.goal
  return Math.hypot(end.x-g.x,end.y-g.y)<=g.r
}
function guide(){
  preview=predict(leg,angle,1)
  lock=captures(preview)
  if(correction) showCorrection()
  hint=lock?'hold':angle<center?'left':'right'
  $('dial').classList.toggle('lock',lock)
  $('needle').style.transform='rotate('+(-angle*.72)+'deg)'
  label('degrees',angle+'°')
  label('hint',lock?'✓ Hold · Flower locked':hint==='left'?'← Aim left':'Aim right →')
  label('tip',lock?'Hold Space to charge · Release to fly':'Tap ← or → to aim · Drag to adjust')
}
function load({course,hop,branch,second:remaining=false},short=remaining,keep=false){
  correction=null
  second=remaining
  shortcut=short
  leg=makeLeg(course,hop,branch)
  if(short) leg.goal=leg.shortcut
  center=findCenter()
  if(!keep) angle=leg.startAngle
  label('garden',(practice?'Practice · ':'')+leg.garden+' · Hop '+(hop+1)+'/6')
  label('course',(course+1)+' · '+leg.title)
  $('fork').hidden=!split()
  $('branch').hidden=second
  $('route').hidden=!second
  label('branch','Flower '+(branch?'B':'A')+' ⇄ Switch')
  label('route','Flower '+(branch?'B':'A')+' · '+(short?'Shortcut':'Long route')+' ⇄')
  retry()
}
function retry(){
  clearInput()
  state=launch(leg,angle,0)
  bonus=0
  ring=null
  harvests=[]
  inputs=[]
  pending=[]
  power=0
  label('notice','')
  guide()
  showPower()
  setPhase('aim')
}
function title(){
  practice=false
  load(book.cursor)
  label('begin',idOf(book.cursor)==='0/0/0'?'Start flight':'Continue')
  setPhase('title')
  stars()
}
function proceed(){
  if(phase==='title') setPhase('aim')
  else if(phase==='bloom') load(nextDelivery)
  else return
  chime('lock')
}
function turn(direction){
  const before=angle
  angle=tapAim(angle,direction)
  if(angle===before) return
  guide()
  chime(lock?'lock':'tap')
}
function direction(d){
  endTurn()
  if(phase==='aim'){
    turn(d)
    repeat=setTimeout(()=>{repeat=setInterval(()=>turn(d),65)},390)
  }else if(phase==='flying'){
    steer=d
    pending.push(d)
  }else return
  $(d>0?'left':'right').classList.add('down')
}
function endTurn(){
  clearTimeout(repeat)
  if(steer) pending.push(0)
  steer=0
  for(const id of ['left','right']) $(id).classList.remove('down')
}
function clearInput(){
  endTurn()
  drag=null
  source=null
  charging=null
}
function showPower(){
  $('power').style.setProperty('--fill',power*100+'%')
  label('power',power===1?'Release to fly':charging===null?'Hold to charge':Math.floor(power*100)+'%')
}
function charge(){
  if(charging===null) return
  const was=power
  power=clamp((now()-charging)/560,0,1)
  if(power===1 && was!==1) chime('full')
  showPower()
}
function hold(key){
  if(phase!=='aim'||charging!==null) return
  source=key
  charging=now()
  chime('charge')
  charge()
}
function release(key){
  if(phase!=='aim'||charging===null||source!==key) return
  charge()
  clearInput()
  correction=null
  pulse=null
  noticeUntil=0
  state=launch(leg,angle,power)
  label('notice','')
  label('jets','Tap to steer · 2 jets')
  chime('launch')
  setPhase('flying')
}
function notify(text,duration=1.1){
  label('notice',text)
  $('notice').classList.toggle('gold',/pollen/i.test(text))
  noticeUntil=time+duration
}
// Project relative motion onto the approach line. Re-evaluate after turns.
function passCue(){
  ring=null
  for(const [moon,m] of leg.moons.entries()){
    if(!state.passes[moon].inside || harvests.some(h=>h.moon===moon)) continue
    const p=moonAt(m,state.t), dx=p.x-state.x, dy=p.y-state.y
    const vx=state.vx-p.vx, vy=state.vy-p.vy
    const lead=(dx*vx+dy*vy)/Math.max(1,vx*vx+vy*vy)
    if(lead<-.42 || lead>.65) continue
    if(!ring || Math.abs(lead)<Math.abs(ring.lead)) ring={moon,lead}
  }
}
function harvest(){
  if(phase!=='flying') return
  const points=ring ? Math.abs(ring.lead)<.16 ? 100 : 50 : 0
  const event={type:'harvest',t:state.t,moon:ring?.moon??null,points}
  state.events.push(event)
  if(!points){
    notify('Wait for gold',.65)
    return
  }
  learnedRing=true
  harvests.push(event)
  bonus+=points
  ring=null
  notify((points===100?'Perfect pollen':'Bonus pollen')+' +'+points)
  chime('harvest')
}
function retryAdvice(){
  const jets=state.events.filter(e=>e.type==='jet')
  // Only recommend dropping a pulse if the unsteered launch would land.
  if(jets.length && (power===1 ? lock : captures(predict(leg,angle,power)))){
    const first=jets[0]
    const skip=jets.length===2?'Skip both jets':
      'Skip the '+(first.dv>0?'left':'right')+' jet at '+first.t.toFixed(1)+'s'
    return {target:angle,action:(power===1?'Full charge':'Release on ✓')+' · '+skip}
  }
  return {target:lock?angle:center,action:'Full charge'+(jets.length?' · No jets':'')}
}

function showCorrection(reason=''){
  const {target,action}=lock && angle!==correction.target
    ? {target:angle,action:'Full charge · No jets'} : correction
  const aim=target===angle?'':target>angle?'Aim higher to ':'Aim lower to '
  notify(reason+aim+target+'° · '+action,Infinity)
}

function fly(dt){
  const seen=state.events.length
  // Preserve even taps shorter than a frame, one change per physics tick.
  while(pending.length && dt+state.remainder>=STEP && state.status==='flying'){
    const slice=STEP-state.remainder
    const input=pending.shift()
    inputs.push([state.ticks,input])
    // Use the velocity before the impulse, even for a tap released between frames.
    const seenBefore=state.events.length
    const heading=Math.atan2(state.vy,state.vx)
    advance(leg,state,input,slice)
    const event=state.events[seenBefore]
    if(event?.type==='jet') pulse={t:event.t,angle:heading+Math.sign(event.dv)*Math.PI/2}
    dt-=slice
  }
  const current=pending.length ? (inputs.at(-1)?.[1]??0) : steer
  advance(leg,state,current,Math.max(0,dt))
  for(const e of state.events.slice(seen)){
    if(e.type==='assist') notify('Speed stolen!  +25')
    if(e.type==='pollen') notify('Pollen +150')
    if(e.type==='bounce') notify('Bounce!')
    if(e.type==='brake') notify('Braking pass')
    chime(e.type==='assist' && state.assists>1?'second':e.type)
  }
  if(state.status==='flying'){
    const previous=ring
    passCue()
    if(ring && !previous) chime('ring')
    if(previous && !ring && noticeUntil<=time+.06) notify('Pollen slipped by',.75)
  }else{
    ring=null
    clearInput()
    setPhase(state.status)
    if(phase==='bloom'){
      label('notice','')
      state.score+=bonus
      state.events.at(-1).score=state.score
      record()
    }else{
      bonus=0
      correction=retryAdvice()
      showCorrection(state.events.at(-1).reason==='crash'?'Fruit hit! · ':'Miss · ')
      resetAt=time+.65
    }
  }
}

function render(){
  stage??=createStage($('world'))
  // The dial always guides full charge. The arc tracks an early release too.
  const partial=charging!==null && power<1
  const path=partial?predict(leg,angle,power):preview
  if(partial && captures(path)) label('power','✓ Release now')
  stage.render({leg,state,time,angle,phase,charge:power,preview:path,ring,steer,pulse,reduced:book.reduced})
  label('speed',speed().toFixed(1))
  document.querySelectorAll('#gauge i').forEach((el,i)=>el.classList.toggle('spent',state.fuel<=i))
  if(phase==='flying'){
    const fuel=state.fuel
    label('jets',fuel?'Tap to steer · '+fuel+(fuel===1?' jet':' jets'):'Jets spent')
    if(ring && !learnedRing && noticeUntil<=time+.06) notify(matchMedia('(pointer:coarse)').matches?'Tap sky for pollen':'Space for pollen',.05)
  }
  const target=$('target')
  target.hidden=phase==='bloom'||distance()<leg.goal.r+2
  if(target.hidden) return
  const p=stage.project(leg.goal.x,leg.goal.y)
  label('range',Math.round(distance())+' km')
  const edge=$('gauge').getBoundingClientRect()
  const margin=edge.left+target.offsetWidth/2
  const x=clamp(p.x,margin,innerWidth-margin)
  const bottom=$('controls').getBoundingClientRect().top || innerHeight
  const y=clamp(p.y-56,edge.bottom+24,Math.max(edge.bottom+24,bottom-24))
  target.style.left=x+'px'
  target.style.top=y+'px'
  target.querySelector('em').style.transform='rotate('+Math.atan2(p.y-y,p.x-x)+'rad)'
}
function frame(){
  requestAnimationFrame(frame)
  if(document.hidden||phase==='title'||phase==='paused') return
  const stamp=now(), dt=(stamp-last)/1000
  last=stamp
  time+=dt
  if(phase==='aim' && charging!==null && power<1) charge()
  if(phase==='flying') fly(dt)
  if(phase==='miss' && time>=resetAt) retry()
  if(time>noticeUntil) label('notice','')
  render()
}

function settings(){
  document.body.classList.toggle('reduced',book.reduced)
  label('motion','Reduced motion · '+(book.reduced?'On':'Off'))
  label('audio','Sound · '+(book.sound?'On':'Off'))
}
function courses(){
  const list=$('list')
  list.replaceChildren()
  const scores=Object.values(book.best)
  label('records','Practice any course · '+scores.length+' / 216 blooms · '+scores.reduce((sum,b)=>sum+b.score,0)+' best points')
  for(let i=0;i<30;i++){
    const info=makeLeg(i,0)
    if(i%6===0){
      const h=document.createElement('h3')
      h.textContent=info.garden
      list.append(h)
    }
    const button=document.createElement('button')
    button.setAttribute('aria-label','Practice course '+(i+1))
    const records=Object.entries(book.best).filter(([id])=>id.startsWith(i+'/')).map(([,v])=>v.score)
    const total=info.shortcut?12:6
    const summary=document.createElement('small')
    summary.textContent=records.length===total?medal(Math.min(...records))+' · '+records.reduce((a,b)=>a+b):records.length+' / '+total
    button.textContent=(i+1)+' · '+info.title
    button.append(summary)
    button.onclick=()=>{
      closeMenu()
      practice=true
      load({...initial(),course:i})
    }
    list.append(button)
  }
}
function openMenu(picker=false){
  if(!$('sheet').open){
    prior=phase
    clearInput()
    if(phase==='aim'){ power=0; showPower() }
    if(phase!=='title') setPhase('paused')
    $('sheet').showModal()
  }
  $('picker').hidden=!picker
  $('options').hidden=picker
  $('resume').hidden=$('home').hidden=prior==='title'
  $('retry').hidden=prior==='title'
  label('heading',prior==='title'?'Menu':'Paused')
  if(picker) courses()
  $('sheet').scrollTop=0
  $('close').focus()
}
function closeMenu(){
  $('sheet').close()
  setPhase(prior)
  document.activeElement?.blur()
}
function pause(){
  if($('sheet').open) closeMenu()
  else if(phase!=='title') openMenu()
}
$('start').onclick=$('next').onclick=proceed
$('courses').onclick=$('browse').onclick=()=>openMenu(true)
$('menu').onclick=()=>openMenu()
$('pause').onclick=pause
$('close').onclick=$('resume').onclick=closeMenu
$('sheet').oncancel=e=>{e.preventDefault();closeMenu()}
$('home').onclick=()=>{closeMenu();title()}
$('retry').onclick=()=>{closeMenu();retry()}
$('motion').onclick=()=>{book.reduced=!book.reduced;settings();save()}
$('audio').onclick=()=>{book.sound=!book.sound;settings();save();chime('lock')}
$('branch').onclick=()=>load({...leg,branch:1-leg.branch})
$('route').onclick=()=>load({...leg,second},!shortcut,true)

window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey) return
  const key=e.code
  if(!e.repeat) wake()
  if(key==='KeyP'&&!e.repeat){pause();return}
  if($('sheet').open) return
  if(!['Enter','Space','ArrowLeft','ArrowRight','KeyR','Escape'].includes(key)) return
  if(e.target.matches('button:focus-visible') && key==='Enter' && phase!=='bloom') return
  e.preventDefault()
  if(e.repeat) return
  if(key==='Enter') proceed()
  if(key==='Escape') openMenu()
  if(key==='KeyR'&&phase!=='title') retry()
  if(key==='Space') phase==='flying'?harvest():hold(key)
  if(key.startsWith('Arrow')) direction(key==='ArrowLeft'?1:-1)
})
window.addEventListener('keyup',e=>{
  if(e.code==='Space') release(e.code)
  if(e.code==='ArrowLeft'||e.code==='ArrowRight') endTurn()
})
window.addEventListener('pointerdown',wake,true)
for(const id of ['left','right','power']){
  const el=$(id)
  el.onpointerdown=e=>{
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    if(id==='power') hold(e.pointerId)
    else direction(id==='left'?1:-1)
  }
  el.onpointerup=e=>id==='power'?release(e.pointerId):endTurn()
  el.onpointercancel=()=>{
    clearInput()
    if(phase==='aim'){power=0;showPower()}
  }
}
$('world').onpointerdown=e=>{
  if(phase!=='aim' && phase!=='flying') return
  $('world').setPointerCapture(e.pointerId)
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,angle}
}
$('world').onpointermove=e=>{
  if(drag?.id!==e.pointerId) return
  if(phase==='flying') return
  const value=clamp(drag.angle+Math.round((drag.y-e.clientY+drag.x-e.clientX)/5),-65,65)
  if(value!==angle){angle=value;guide();if(lock)chime('lock')}
}
$('world').onpointerup=e=>{
  if(phase!=='flying'||drag?.id!==e.pointerId) return
  const dx=e.clientX-drag.x, dy=e.clientY-drag.y
  if(Math.hypot(dx,dy)<16) harvest()
  else {
    direction(Math.abs(dx)>Math.abs(dy)?-dx:-dy)
    endTurn()
  }
}
$('world').onlostpointercapture=()=>drag=null
function suspend(){
  if(phase==='flying'||phase==='aim'||phase==='miss') openMenu()
}
window.addEventListener('blur',suspend)
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend();last=now()})

function stars(){
  if(phase!=='title') return
  const canvas=$('stars'), c=canvas.getContext('2d')
  const ratio=Math.min(devicePixelRatio,2)
  canvas.width=innerWidth*ratio
  canvas.height=innerHeight*ratio
  c.scale(ratio,ratio)
  let seed=549
  const rand=()=>((seed=Math.imul(seed,16807)>>>0)/4294967296)
  for(let i=0;i<innerWidth*innerHeight/2500;i++){
    const x=rand()*innerWidth,y=rand()*innerHeight,r=.3+rand()**5*1.6
    c.fillStyle=['#a8b8ff','#fff3bd','#79ffef'][i%3]
    c.globalAlpha=.25+rand()*.65
    c.beginPath()
    c.arc(x,y,r,0,7)
    c.fill()
  }
  for(const [x,y,size,color] of [[.06,.24,10,'#81ffea'],[.46,.17,14,'#ffd16a'],[.11,.8,8,'#ffc177'],[.5,.75,12,'#8effef'],[.9,.18,10,'#fffaae'],[.95,.68,15,'#ffb84e'],[.37,.91,6,'#b3c5ff']]){
    c.save()
    c.translate(x*innerWidth,y*innerHeight)
    c.fillStyle=c.shadowColor=color
    c.globalAlpha=1
    c.shadowBlur=15
    c.scale(size*.74,size)
    c.fill(new Path2D('M0 -1Q.1 -.1 1 0Q.1 .1 0 1Q-.1 .1 -1 0Q-.1 -.1 0 -1'))
    c.restore()
  }
}
window.addEventListener('resize',stars)
settings()
title()
Object.defineProperty(window,'flightTelemetry',{value:()=>{
  const {course,hop,branch,garden,title}=leg
  return structuredClone({phase,course,hop,branch,garden,title,angle,charge:power,steer,launchHint:hint,lock,
    position:{x:state.x,y:state.y},speed:speed(),fuel:state.fuel,t:state.t,events:state.events,
    assists:state.assists,medals:Object.keys(book.best).length,score:state.score,bonus,harvestWindow:ring,weave:state.weave,
    pollen:state.collected.length,distance:distance(),practice,shortcut,second,
    best:book.best[idOf(leg)]?.score??0,medal:state.score?medal(state.score):null})
}})
frame()
