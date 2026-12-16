import {makeLeg} from './courses.mjs'
import {launch,advance,predict} from './physics.mjs'
import {forecast,correction} from './flight-guide.mjs'
import {createStage} from './stage.mjs'
import {enable,play,rush} from './sound.mjs'

const $ = id=>document.getElementById(id)
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b))
const storageKey='gravity-orchard-v1'
let data={records:{},campaign:[0,0,0],sound:true,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches}
try { Object.assign(data,JSON.parse(localStorage.getItem(storageKey))) } catch {}
function save(){
  try { localStorage.setItem(storageKey,JSON.stringify(data)) } catch {}
}
function stars(){
  const canvas=$('sky'), c=canvas.getContext('2d')
  canvas.width=innerWidth
  canvas.height=innerHeight
  let seed=674
  const rand=()=> (seed=seed*16807%2147483647)/2147483647
  for(let i=0;i<innerWidth*innerHeight/1650;i++){
    const x=rand()*innerWidth,y=rand()*innerHeight,r=.35+rand()**6*1.6
    c.fillStyle=['#fff5dc','#a6fdea','#ffb96a','#c9bcff'][i%4]
    c.globalAlpha=.25+.7*rand()
    c.beginPath()
    c.arc(x,y,r,0,Math.PI*2)
    c.fill()
    if(r>1.82){
      c.fillRect(x-5,y-.5,10,1)
      c.fillRect(x-.5,y-5,1,10)
    }
  }
}
stars()
addEventListener('resize',stars)
for(const img of document.images){
  img.onerror=()=>{
    img.onerror=null
    img.src='./assets/pippa.svg'
  }
  if(img.complete&&!img.naturalWidth)img.onerror()
}

let phase='title', stage, legs, leg, state, angle, preview, lock, launchHint
let practice=false, delivered=0, charge=0, charging=null, steer=0, drag=null
let clock=0,last=performance.now(), resetAt=0, fadeAt=0, pausedFrom
let medals=[],score=0,best=0, nextDelivery
const touch=matchMedia('(pointer:coarse)').matches
let pass=null,bonus=0,attempt='',cue='',cueUntil=0,nextCheck=0,dirty=false
const ringOpen=()=>state.status==='flying'&&!!pass&&!attempt&&Math.abs(state.t-pass.t)<=.65
const directions=new Map()
const panel=$('panel')
const speed=()=>Math.hypot(state.vx,state.vy)
const distance=()=>Math.hypot(leg.goal.x-state.x,leg.goal.y-state.y)
const recordKey=()=>[leg.course,leg.hop,leg.branch].join('/')
const powerAt=now=>charging ? clamp((now-charging.start)/560,0,1) : charge
function snapshot(){
  const {course,hop,garden,title,branch}=leg
  const {x,y,t,fuel,events,assists,needle,peakSpeed,collected}=state
  return JSON.parse(JSON.stringify({phase,course,hop,garden,title,branch,angle,
    charge:powerAt(performance.now()),steer,launchHint,lock,position:{x,y},speed:speed(),
    fuel,t,events,bonus,attempt,ringOpen:ringOpen(),assists,medals,score,best,needle,peakSpeed,collected,practice,
    delivered,distance:distance(),charging:!!charging,sound:data.sound,reduced:data.reduced}))
}
Object.defineProperty(window,'flightTelemetry',{value:snapshot})

function aim(value,silent=false){
  value=clamp(Math.round(value),-65,65)
  if(angle===value&&!silent)return
  angle=value
  preview=predict(leg,angle,1)
  lock=preview.at(-1).status==='bloom'
  launchHint=lock?'hold':angle<leg.idealAngle?'left':'right'
  $('angle').textContent=(angle>0?'+':'')+angle+'°'
  $('hint').classList.toggle('adjust',!lock)
  $('hint').textContent=lock?'✓ Hold · Flower in reach':launchHint==='left'?'← Aim left':'Aim right →'
  // Keep the initial correction linear. Compress only the outer extremes.
  const range=Math.max(15,Math.abs(leg.startAngle-leg.idealAngle))
  const offset=(leg.idealAngle-angle)/range
  const travel=Math.abs(offset)<=1?40*offset:Math.sign(offset)*(48-8/Math.abs(offset))
  const dial=$('dial'),chevron=$('chevron')
  dial.classList.toggle('first',!silent&&!dial.classList.contains('moving'))
  dial.classList.toggle('moving',!silent)
  $('pointer').style.left=(50+travel)+'%'
  chevron.hidden=lock||Math.abs(travel)<11
  chevron.style.left=(50+travel/2)+'%'
  chevron.style.setProperty('--turn',travel<0?'45deg':'225deg')
  if(!silent)play(lock?'lock':'aim')
}
function clearInput(){
  directions.clear()
  drag=charging=null
  steer=0
  $('left').classList.remove('active')
  $('right').classList.remove('active')
}
function showPhase(){
  const title=phase==='title', aiming=phase==='aim', won=phase==='bloom'
  $('title').hidden=$('sky').hidden=!title
  $('hud').hidden=$('world').hidden=title
  $('courses').hidden=!title&&!aiming
  $('menu').ariaLabel=title?'Menu':'Pause'
  $('icon').setAttribute('d',title?'M4 8h16M4 16h16':'M9 5v14M15 5v14')
  $('result').hidden=!won
  $('marker').hidden=won
  $('controls').hidden=!aiming&&phase!=='flying'
  $('aim').hidden=$('power').hidden=!aiming
  $('coast').hidden=aiming
  $('switch').hidden=!aiming||legs.length===1||!!delivered
  $('guide').textContent=aiming?
    (touch?'Hold & drag to aim · Release to fly':'Hold Space to charge · Release to fly'):
    touch?'Swipe to steer':'Hold ← or → to steer'
  $('startText').textContent=data.campaign.some(Boolean)?'Continue':'Play'
}
function select(course,hop,mask=0){
  delivered=mask
  legs=[makeLeg(course,hop)]
  if(course>=18&&course<24)legs.push(makeLeg(course,hop,1))
  prepare(legs[mask===1?1:0])
}
function prepare(target,value=target.startAngle){
  clearInput()
  leg=target
  charge=score=bonus=0
  pass=null
  attempt=cue=''
  dirty=false
  cueUntil=nextCheck=0
  medals=[]
  best=data.records[recordKey()]?.score||0
  state=launch(leg,value,0)
  phase='aim'
  aim(value,true)
  $('progress').textContent=(practice?'Practice · ':'')+leg.garden+' · Hop '+(leg.hop+1)+'/6'
  $('courseName').textContent=leg.title+(legs.length>1?(leg.branch?' · High':' · Low'):'')
  $('switch').textContent=leg.branch?'Switch to low · Brake':'Switch to high · Assist'
  $('feedback').textContent=''
  showPhase()
  updatePower()
  last=performance.now()
}
function begin(){
  if(panel.open)return
  enable(data.sound)
  play('start')
  if(phase==='title'){
    practice=false
    select(...data.campaign)
  }else if(phase==='bloom')select(...nextDelivery)
}
function bloom(){
  const {branch,course,hop}=leg
  if(state.fuel===1)medals.push('Jet-free')
  if(state.collected)medals.push(leg.pollen[0].rare?'Rare pollen':'Pollen')
  if(state.needle)medals.push('Needle Weave')
  score=100+25*state.assists+50*medals.length+bonus
  const key=recordKey(),old=data.records[key]
  best=Math.max(score,best)
  data.records[key]={score:best,time:Math.min(old?.time??Infinity,state.t),
    medals:[...new Set([...(old?.medals||[]),...medals])]}
  delivered|=1<<branch
  const remaining=legs.length===2&&delivered!==3
  const complete=!remaining&&hop===5
  nextDelivery=remaining?[course,hop,delivered]:complete?[(course+1)%30,0,0]:[course,hop+1,0]
  if(!practice)data.campaign=nextDelivery
  save()
  $('blossom').textContent=complete?(course===29&&!practice?'Orchard in bloom!':'Course complete!'):'In bloom!'
  $('rewards').textContent=[...medals,...(bonus?['Pollen +'+bonus]:[]),score+' pts','Best '+best].join(' · ')
  $('next').textContent=(remaining?'Other flower':complete?'Next course':'Next hop')+' →'
}
function updatePower(){
  const button=$('power')
  button.style.setProperty('--fill',charge*100+'%')
  button.classList.toggle('full',charge===1)
  button.textContent=charge===1?'Release · 100%':charging?'Charging '+Math.floor(charge*100)+'%':'Hold to launch'
}
function startCharge(id){
  if(phase!=='aim'||charging)return
  enable(data.sound)
  charging={id,start:performance.now()}
  play('charge')
  updatePower()
}
function release(id,cancel=false){
  if(charging?.id!==id)return
  last=performance.now()
  charge=cancel?0:powerAt(last)
  charging=null
  if(cancel)return updatePower()
  state=launch(leg,angle,charge)
  phase='flying'
  checkLine()
  updateSteer()
  showPhase()
  play('launch')
}
const messages={assist:'Gravity assist!',needle:'Needle Weave!',drag:'In the mist',brake:'Gravity brake',
  pollen:'Pollen collected!',rebound:'Rebound!',fast:'Too fast',crash:'Rind impact',timeout:'Out of reach'}
function checkLine(){
  const coast=forecast(leg,state)
  if(!attempt&&(!pass||state.t<pass.t-.65))pass=coast.pass
  const hint=correction(leg,state,coast)
  if(hint!==cue)cueUntil=hint?state.t+1.6:0
  cue=hint
  // A later burn can work even when neither direction works at release.
  nextCheck=state.t+.32
  dirty=coast.distance>0&&state.fuel>0
}
function harvest(){
  simulate(performance.now())
  if(phase!=='flying'||attempt)return
  const delta=pass?state.t-pass.t:null
  bonus=ringOpen()?(Math.abs(delta)<=.18?100:50):0
  attempt=bonus===100?'Perfect':bonus?'Caught':!pass?'Out of range':delta<0?'Too early':'Too late'
  score=bonus
  state.events.push({type:'harvest',t:state.t,moon:pass?.moon,delta,bonus,result:attempt})
  play(bonus?'harvest':'fizzle')
  if(bonus)data.harvested=true
}
function simulate(now){
  const dt=Math.max(0,now-last)/1000
  last=now
  if(panel.open||document.hidden||phase==='title')return
  clock+=dt
  if(phase==='aim'){
    const held=[...directions.values()].at(-1)
    if(held&&now>=held.repeat){
      const count=1+Math.floor((now-held.repeat)/72)
      held.repeat+=count*72
      aim(angle-held.dir*count)
    }
    if(charging&&charge<1){
      charge=powerAt(now)
      if(charge===1)play('full')
      updatePower()
    }
  }
  if(phase==='miss'&&clock>=resetAt)prepare(leg,angle)
  if(clock>=fadeAt&&$('feedback').textContent)$('feedback').textContent=''
  if(phase!=='flying')return
  const count=state.events.length
  advance(leg,state,steer,dt)
  if(steer)dirty=true
  if(pass&&!pass.heard&&state.t>=pass.t-.52){rush();pass.heard=true}
  if(state.status==='flying'&&dirty&&state.t>=nextCheck)checkLine()
  for(const event of state.events.slice(count)){
    play(event.type)
    const message=messages[event.reason||event.type]
    if(message){
      $('feedback').textContent=message
      fadeAt=clock+1.25
    }
  }
  if(state.status!=='flying'){
    clearInput()
    phase=state.status
    data.launched=true
    if(phase==='bloom'){
      $('feedback').textContent=''
      bloom()
    }else resetAt=clock+.65
    showPhase()
  }
}
function draw(){
  stage??=createStage($('world'))
  const open=ringOpen(),flight=phase==='flying'
  const result=state.events.find(e=>e.type==='harvest')
  const recent=result&&state.t-result.t<1.4
  const prompt=pass&&!attempt&&state.t>=pass.t-1.25&&state.t<=pass.t+.65
  $('guide').hidden=flight?(data.steered||state.t>1.8||prompt||!!recent||state.t<cueUntil):!!data.launched||!!charging
  stage.render({open,pass,leg,state,time:clock,angle,preview,charge,phase,steer,reduced:data.reduced})
  $('speed').textContent=speed().toFixed(1)
  $('fuel').style.width=state.fuel*100+'%'
  $('percent').textContent=Math.round(state.fuel*100)+'% fuel'
  const correct=flight&&!steer&&state.fuel>0&&state.t<cueUntil
  $('coast').classList.toggle('correct',correct)
  $('coast').classList.toggle('gold',!correct&&(open||!!(recent&&bonus)))
  $('coast').textContent=correct?cue:recent?attempt+(bonus?' +'+bonus:''):
    open?(state.collected?'Bonus ring':data.harvested?'Pollen!':touch?'Tap for pollen':'Space for pollen'):
    prompt&&!data.harvested?'Watch for gold':
    !state.fuel?'Tank empty':steer<0?'← Thrust':steer>0?'Thrust →':bonus?'+'+bonus+' pollen':pass&&!attempt&&state.t>pass.t+.65&&state.t<pass.t+1.5?'Ring missed':'Coasting'
  const marker=$('marker'),p=stage.project(leg.goal.x,leg.goal.y)
  const x=clamp(p.x,66,innerWidth-66)
  const y=clamp(p.y-74,innerHeight<520?85:150,innerHeight-(innerHeight<520?98:164))
  marker.style.left=x+'px'
  marker.style.top=y+'px'
  marker.firstElementChild.style.transform='rotate('+Math.atan2(p.y-y,p.x-x)+'rad)'
  marker.lastElementChild.textContent=Math.ceil(distance())+' km'+(Number.isFinite(leg.goal.maxSpeed)?' · ≤11.8':'')
}
function frame(){
  simulate(performance.now())
  if(!panel.open&&!document.hidden&&phase!=='title')draw()
  requestAnimationFrame(frame)
}

function picker(){
  const list=$('picker')
  list.replaceChildren()
  for(let n=0;n<30;n++){
    const item=makeLeg(n,0)
    if(n%6===0){
      const heading=document.createElement('h3')
      heading.textContent=item.garden
      list.append(heading)
    }
    const records=Object.entries(data.records).filter(([key])=>key.startsWith(n+'/')).map(([,r])=>r)
    const total=records.reduce((sum,r)=>sum+r.score,0)
    const button=document.createElement('button')
    button.setAttribute('aria-label','Practice course '+(n+1))
    button.textContent=(n+1)+'. '+item.title
    const stats=document.createElement('small')
    stats.textContent=records.length+'/'+(n>=18&&n<24?12:6)+(total?' · '+total+' pts':'')
    button.append(stats)
    button.onclick=()=>{
      panel.close()
      practice=true
      enable(data.sound)
      select(n,0)
    }
    list.append(button)
  }
}
function settings(){
  document.body.classList.toggle('reduced',data.reduced)
  $('audio').textContent='Sound · '+(data.sound?'On':'Off')
  $('motion').textContent='Reduced motion · '+(data.reduced?'On':'Off')
}
function openMenu(courses=false){
  if(panel.open)return
  simulate(performance.now())
  pausedFrom=phase
  if(phase!=='title')phase='paused'
  clearInput()
  if(pausedFrom==='aim'){charge=0;updatePower()}
  $('heading').textContent=courses?'Practice':phase==='title'?'Menu':'Paused'
  $('picker').hidden=!courses
  $('options').hidden=courses
  $('resume').hidden=$('retry').hidden=$('home').hidden=phase==='title'
  const record=data.records[recordKey()]
  $('record').hidden=phase==='title'||!record
  if(record)$('record').textContent=['Best '+record.score+' pts',record.time.toFixed(2)+' s',...record.medals].join(' · ')
  if(courses)picker()
  panel.showModal()
  panel.scrollTop=0
}
function resume(){
  panel.close()
  phase=pausedFrom
  last=performance.now()
}
function retry(){
  if(phase==='title')return
  if(panel.open)resume()
  delivered&=~(1<<leg.branch)
  prepare(leg,angle)
}
panel.oncancel=e=>{e.preventDefault();resume()}
$('start').onclick=$('next').onclick=begin
$('switch').onclick=()=>prepare(legs[1-leg.branch])
$('courses').onclick=()=>openMenu(true)
$('menu').onclick=()=>openMenu()
$('close').onclick=$('resume').onclick=resume
$('retry').onclick=retry
$('home').onclick=()=>{
  resume()
  practice=false
  select(...data.campaign)
  phase='title'
  showPhase()
}
$('audio').onclick=()=>{
  data.sound=!data.sound
  enable(data.sound)
  settings()
  save()
}
$('motion').onclick=()=>{
  data.reduced=!data.reduced
  settings()
  save()
}

function updateSteer(){
  const dir=[...directions.values()].at(-1)?.dir||0
  if(phase==='flying'&&steer&&!dir){
    // Reassess the new velocity before showing another steering cue.
    cue=''
    cueUntil=nextCheck=0
    dirty=true
  }
  steer=phase==='flying'?dir:0
  if(steer)data.steered=true
  $('left').classList.toggle('active',dir<0)
  $('right').classList.toggle('active',dir>0)
}
function direction(id,dir){
  if(phase!=='aim'&&phase!=='flying')return
  const now=performance.now()
  if(phase==='flying')simulate(now)
  if(phase!=='aim'&&phase!=='flying')return
  if(dir){
    directions.set(id,{dir,repeat:now+440})
    if(phase==='aim')aim(angle-dir)
  }else directions.delete(id)
  updateSteer()
}
const keys={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1,KeyA:-1,KeyD:1}
addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey)return
  const id=e.code
  if(panel.open){
    if(!e.repeat&&id==='KeyP')resume()
    else if(!e.repeat&&id==='KeyR')retry()
    return
  }
  if(!keys[id]&&!['Space','Enter','KeyP','KeyR','Escape'].includes(id))return
  if(id==='Enter'&&phase!=='bloom'&&e.target.matches?.('button:focus-visible'))return
  e.preventDefault()
  if(e.repeat)return
  if(keys[id])direction(id,keys[id])
  if(id==='Space')phase==='flying'?harvest():startCharge(id)
  if(id==='Enter')begin()
  if(id==='KeyR')retry()
  if(id==='Escape'||id==='KeyP')openMenu()
})
addEventListener('keyup',e=>{
  if(keys[e.code])direction(e.code,0)
  if(e.code==='Space')release(e.code)
})
function pointerDown(e){
  if(e.button!==0||panel.open||!['aim','flying'].includes(phase))return
  e.preventDefault()
  const target=e.currentTarget,id=e.pointerId
  target.setPointerCapture(id)
  if(target.id==='left'||target.id==='right')direction(id,target.id==='left'?-1:1)
  else if(!drag){
    drag={id,x:e.clientX,y:e.clientY,start:performance.now(),tap:phase==='flying'}
    startCharge(id)
  }
}
for(const id of ['left','right','world','power']){
  $(id).onpointerdown=pointerDown
  $(id).oncontextmenu=e=>e.preventDefault()
}
addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return
  const dx=e.clientX-drag.x
  if(phase==='aim'){
    const steps=Math.trunc(dx/5)
    if(steps){
      aim(angle-steps)
      drag.x+=steps*5
    }
  }
  if(phase==='flying'){
    if(Math.hypot(dx,e.clientY-drag.y)>=9)drag.tap=false
    direction(e.pointerId,Math.abs(dx)<9?0:Math.sign(dx))
  }
})
function pointerEnd(e){
  const id=e.pointerId
  if(drag?.id===id){
    const tap=drag.tap&&e.type==='pointerup'&&performance.now()-drag.start<350&&
      Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<9
    drag=null
    if(tap)harvest()
  }
  if(directions.has(id))direction(id,0)
  release(id,e.type==='pointercancel')
}
addEventListener('pointerup',pointerEnd)
addEventListener('pointercancel',pointerEnd)
function interrupt(){
  if(panel.open)return
  if(phase==='flying')openMenu()
  else if(phase==='aim'){
    clearInput()
    charge=0
    updatePower()
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)interrupt()
  last=performance.now()
})
addEventListener('blur',interrupt)
settings()
select(...data.campaign)
phase='title'
showPhase()
requestAnimationFrame(frame)
