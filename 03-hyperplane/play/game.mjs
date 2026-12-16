import {makeLeg} from './courses.mjs'
import {launch,advance,predict,moonAt} from './physics.mjs'
import {createCanvasStage,drawCues} from './canvas.mjs'
import {createStage} from './stage.mjs'
import {enable,play} from './sound.mjs'

const $ = id => document.getElementById(id)
const clamp = (x,a,b) => Math.max(a,Math.min(x,b))
const progressSlot = 'gravity-orchard-v1'
const data = {course:0,hop:0,done:[],records:{},sound:true,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches}
try { Object.assign(data,JSON.parse(localStorage.getItem(progressSlot))) } catch {}
function save(){
  try { localStorage.setItem(progressSlot,JSON.stringify(data)) } catch {}
}
for(let i=0;i<220;i++){
  const star=document.createElement('i')
  const size=i<14 ? 10+Math.random()*21 : 1+Math.random()*2
  if(i<14) star.className='spark'
  Object.assign(star.style,{left:Math.random()*100+'%',top:Math.random()*100+'%',
    width:size+'px',height:size+'px',color:['#ffca88','#a3fff1','#fff7db','#ae99ff'][i%4],
    animationDelay:-Math.random()*4+'s'})
  $('stars').append(star)
}

let stage,leg,state,angle,preview,lock,launchHint,medals,score
let phase='title', prior, practice=false, done=[], routes=[]
let charge=0, steer=0, time=0, last=performance.now(), terminal=0, toastUntil=0
let charging=null, direction=null, drag=null, repeatAt=0, lastMiss=null
const id = l => [l.course,l.hop,l.branch].join('/')
const speed = () => Math.hypot(state.vx,state.vy)
const distance = () => Math.hypot(leg.goal.x-state.x,leg.goal.y-state.y)
const split = course => course>=18 && course<24
const record = () => data.records[id(leg)]
const remaining = () => routes.find(l=>!done.includes(l.branch))
const name = branch => branch ? 'Iris' : 'Rose'

let bonus, attempted, flash, near, lastBurn, harvestTip
const coarse=matchMedia('(pointer:coarse)')
function passEvent(type,moon,points=0){
  state.events.push({type,moon,points,t:state.t,x:state.x,y:state.y})
}
function checkPass(){
  near=0
  if(flash && state.t>flash.end){
    passEvent('harvestMiss',flash.moon)
    toast('Ring missed')
    play('faded')
    flash=null
  }
  leg.moons.forEach((m,i)=>{
    const b=moonAt(m,state.t), dx=state.x-b.x,dy=state.y-b.y
    const radii=Math.hypot(dx,dy)/m.r
    near=Math.max(near,clamp((4-radii)/2.6,0,1))
    // Open on the outbound turn, including wide Split Blooms routes.
    const outward=dx*(state.vx-b.vx)+dy*(state.vy-b.vy)
    if(radii>5 || attempted.has(i) || outward<0 || flash) return
    attempted.add(i)
    flash={moon:i,start:state.t,end:state.t+1}
    passEvent('harvestOpen',i)
    play('rush')
  })
}
function harvest(){
  if(!flash || phase!=='flying') return
  const perfect=Math.abs(state.t-flash.start-.55)<=.15
  const points=perfect?75:40
  bonus+=points
  score=bonus
  passEvent('harvest',flash.moon,points)
  flash=null
  play('harvest')
  toast((perfect?'Perfect pollen':'Bonus pollen')+' +'+points)
  const maneuver=lastBurn
    ? 'Last jet '+(lastBurn.sign<0?'← left':'right →')+' '+Math.round(lastBurn.seconds*1000)+' ms'
    : 'Coasting'
  harvestTip={until:time+1.6,text:maneuver+' · '+(perfect?'40 + 35 timing':'Bright arc for +35')}
  data.harvested=true
}
function hint(){
  preview=predict(leg,angle,1)
  lock=preview.at(-1).status==='bloom'
  launchHint=lock ? 'hold' : angle<leg.idealAngle ? 'left' : 'right'
  $('hud').classList.toggle('locked',lock)
  $('degrees').textContent=angle+'°'
  $('scale').firstElementChild.style.transform='rotate('+(-angle)+'deg)'
}
function adjust(value){
  const next=clamp(Math.round(value*10)/10,-65,65)
  if(angle===next) return
  const was=lock
  angle=next
  hint()
  play(lock&&!was?'lock':'tick')
}
function clearInputs(){
  charging=direction=drag=null
  steer=charge=0
  for(const key of ['left','right','charge']) $(key).classList.remove('active')
}
function reset(route=leg,keep=true){
  clearInputs()
  leg=route
  if(!keep) angle=leg.startAngle
  state=launch(leg,angle,0)
  lastBurn=harvestTip=null
  score=bonus=near=0
  flash=null
  attempted=new Set()
  medals=[]
  phase='aim'
  toastUntil=0
  hint()
  $('garden').textContent=leg.garden+' · Hop '+(leg.hop+1)+'/6'
  $('course').textContent=(practice?'◇ ':'')+(leg.course+1)+'. '+leg.title
  $('branches').replaceChildren()
  if(routes.length>1) for(const option of routes){
    const button=document.createElement('button')
    button.textContent=name(option.branch)+(done.includes(option.branch)?' ✓':'')
    button.disabled=done.includes(option.branch) && option!==leg
    button.setAttribute('aria-pressed',option===leg)
    button.onclick=()=>{button.blur();if(phase==='aim' && option!==leg) reset(option,false)}
    $('branches').append(button)
  }
  last=performance.now()
}
function select(course,hop,delivered=[]){
  done=[...delivered]
  routes=[makeLeg(course,hop)]
  if(split(course)) routes.push(makeLeg(course,hop,1))
  lastMiss=null
  reset(remaining()||routes[0],false)
}
function home(){
  practice=false
  select(data.course,data.hop,data.done)
  phase='title'
  $('home').hidden=false
  $('hud').hidden=$('space').hidden=true
  $('menu').textContent='☰'
  $('menu').setAttribute('aria-label','Menu')
  $('courses').hidden=false
  $('begin').textContent=data.course||data.hop||data.done.length?'Continue':'Start flight'
}
function start(course,hop=0){
  practice=course!==undefined
  if(practice) select(course,hop)
  else select(data.course,data.hop,data.done)
  $('home').hidden=true
  $('hud').hidden=$('space').hidden=false
  $('menu').textContent='Ⅱ'
  $('menu').setAttribute('aria-label','Pause')
  if(!stage){
    const canvas=$('space')
    stage=canvas.getContext('webgl2',{antialias:true})?createStage(canvas):createCanvasStage(canvas)
  }
  play('start')
}
function bloom(){
  medals=['Bloom']
  if(!state.usedJets) medals.push('Fuel-free')
  if(state.pollen) medals.push('Rare pollen')
  if(state.weave) medals.push('Needle Weave')
  score=bonus+100+25*state.assists+50*(medals.length-1)
  const best=record()
  data.records[id(leg)]={time:Math.min(best?.time??Infinity,state.t),
    score:Math.max(best?.score??0,score),medals:[...new Set([...(best?.medals||[]),...medals])]}
  if(!done.includes(leg.branch)) done.push(leg.branch)
  const finished=!remaining() && leg.hop===5
  if(!practice){
    data.course=(leg.course+Number(finished))%30
    data.hop=remaining()?leg.hop:(leg.hop+1)%6
    data.done=remaining()?[...done]:[]
  }
  save()
  $('result').querySelector('h2').textContent=finished ?
    (!practice && leg.course===29?'Orchard restored!':'Course complete!'):'In bloom!'
  $('result').querySelector('p').textContent=medals.slice(1).join(' · ')+(medals.length>1?' · ':'')+
    score+' pts'+(bonus?' (+'+bonus+' pollen)':'')+' · Best '+record().score+' pts · '+state.t.toFixed(2)+'s · Best '+record().time.toFixed(2)+'s'
  $('next').textContent=remaining()?'Fly to '+name(remaining().branch):finished?
    (practice||leg.course===29?'Title screen':'Next course'):'Next hop'
}
function next(){
  if(phase!=='bloom') return
  if(remaining()) reset(remaining(),false)
  else if(leg.hop<5) select(leg.course,leg.hop+1)
  else if(practice||leg.course===29) home()
  else select(leg.course+1,0)
  play('start')
}
function toast(message){
  $('toast').textContent=message
  toastUntil=time+1.35
}
const messages={assist:'Gravity assist!',brake:'Gravity brake',rebound:'Rebound!',
  pollen:'Rare pollen!',weave:'Needle Weave!',weaveLost:'Weave lost',drag:'Nectar drag'}
function update(){
  const now=performance.now(), dt=(now-last)/1000
  last=now
  if(phase==='paused'||phase==='title'||document.hidden) return
  time+=dt
  if(phase==='aim'){
    if(direction && time>=repeatAt){
      adjust(angle-direction.sign*direction.step)
      repeatAt=time+.07
    }
    if(charging && charge<1){
      charge=Math.min(1,(time-charging.start+1e-10)/.6)
      if(charge===1) play('full')
    }
  }else if(phase==='flying'){
    const count=state.events.length
    const fuel=state.fuel, tick=state.ticks
    advance(leg,state,steer,dt)
    if(state.fuel<fuel){
      const sign=Math.sign(steer)
      if(lastBurn?.end!==tick || lastBurn.sign!==sign) lastBurn={sign,seconds:0}
      lastBurn.seconds+=(fuel-state.fuel)/Math.abs(steer)
      lastBurn.end=state.ticks
    }
    for(const event of state.events.slice(count)){
      play(event.type)
      if(messages[event.type]) toast(messages[event.type])
    }
    if(state.status==='flying') checkPass()
    else flash=null
    if(state.status!=='flying'){
      phase=state.status
      terminal=time
      clearInputs()
      toastUntil=0
      if(phase==='bloom') bloom()
      else lastMiss=state.events.at(-1)
    }
  }else if(phase==='miss' && time-terminal>.42){
    reset()
    toast({crash:'Rind impact',overspeed:'Too fast',outside:'Off course'}[lastMiss.reason])
  }
}

function beginCharge(source){
  if(phase!=='aim'||charging) return
  charge=0
  charging={source,start:time}
  $('charge').classList.add('active')
  play('charge')
}
function release(source,cancel=false){
  update()
  if(drag?.source===source){
    if(!cancel && !drag.moved && time-drag.start<.35 && drag.flash===flash) harvest()
    drag=null
    steer=direction?.sign||0
  }
  if(direction?.source===source){
    direction=null
    steer=0
    $('left').classList.remove('active')
    $('right').classList.remove('active')
  }
  if(charging?.source!==source) return
  charging=null
  $('charge').classList.remove('active')
  if(cancel){charge=0;return}
  state=launch(leg,angle,charge)
  phase='flying'
  $('hud').classList.remove('locked')
  steer=direction?.sign||0
  play('launch')
}
function turn(source,sign,fine=false){
  if(!['aim','flying'].includes(phase)) return
  direction={source,sign,step:fine ? .1 : 1}
  repeatAt=time+.46
  if(phase==='aim') adjust(angle-sign*direction.step)
  else steer=sign
  $('left').classList.toggle('active',sign<0)
  $('right').classList.toggle('active',sign>0)
}
document.addEventListener('pointerdown',e=>{
  enable(data.sound)
  if(e.button!==0) return
  update()
  const target=e.target.closest('button')||e.target
  if(!['space','left','right','charge'].includes(target.id)||!['aim','flying'].includes(phase)) return
  e.preventDefault()
  target.setPointerCapture(e.pointerId)
  if(target.id==='left'||target.id==='right') turn(e.pointerId,target.id==='left'?-1:1)
  else if(!drag){
    drag={source:e.pointerId,x:e.clientX,y:e.clientY,angle,start:time,flash}
    beginCharge(e.pointerId)
  }
})
document.addEventListener('pointermove',e=>{
  if(drag?.source!==e.pointerId) return
  update()
  if(!drag) return
  const dx=e.clientX-drag.x
  if(phase==='aim' && (drag.moved||Math.abs(dx)>8)){
    drag.moved=true
    adjust(drag.angle-Math.round(dx/6))
  }
  if(phase==='flying'){
    if(Math.abs(dx)>=6 || Math.abs(e.clientY-drag.y)>10) drag.moved=true
    steer=Math.abs(dx)<6?(direction?.sign||0):clamp(dx/45,-1,1)
  }
})
for(const type of ['pointerup','pointercancel','lostpointercapture']){
  document.addEventListener(type,e=>release(e.pointerId,type!=='pointerup'))
}

function settings(){
  $('audio').textContent=data.sound?'Sound on':'Sound off'
  $('motion').textContent=data.reduced?'Reduced motion':'Full motion'
  document.body.classList.toggle('reduced',data.reduced)
}
function close(){
  $('panel').close()
  phase=prior
  if(phase==='aim') charge=0
  last=performance.now()
  document.activeElement?.blur()
}
function menu(picker=false){
  if(phase==='paused') return close()
  update()
  prior=phase
  phase='paused'
  const power=charge
  clearInputs()
  charge=power
  $('picker').hidden=!picker
  $('options').hidden=picker
  $('heading').textContent=prior==='title'?'How to fly':'Paused'
  $('retry').hidden=$('back').hidden=prior==='title'
  $('resume').textContent=prior==='title'?'Back':'Resume'
  $('panel').showModal()
  $('panel').scrollTop=0
  if(picker) buildList()
}
let catalog
function buildList(){
  catalog??=Array.from({length:30},(_,i)=>makeLeg(i,0))
  $('list').replaceChildren()
  catalog.forEach(({course,garden,title})=>{
    if(course%6===0){
      const label=document.createElement('small')
      label.textContent=garden
      $('list').append(label)
    }
    const button=document.createElement('button')
    button.setAttribute('aria-label','Practice course '+(course+1))
    button.textContent=(course+1)+'. '+title
    const records=Object.entries(data.records).filter(([key])=>key.startsWith(course+'/')).map(([,r])=>r)
    const total=split(course)?12:6
    const stats=document.createElement('span')
    stats.textContent=records.length===total?'✓ '+records.reduce((n,r)=>n+r.time,0).toFixed(2)+'s':records.length+'/'+total
    if(records.length){
      const earned=new Set(records.flatMap(r=>r.medals))
      const summary=document.createElement('span')
      summary.textContent=[...earned].filter(m=>m!=='Bloom').join(' · ')
      const label=document.createElement('div')
      label.textContent=button.textContent
      button.textContent=''
      label.append(summary)
      button.append(label)
    }
    button.append(stats)
    button.onclick=()=>{close();start(course)}
    $('list').append(button)
  })
}
$('menu').onclick=()=>menu()
$('courses').onclick=()=>menu(true)
$('close').onclick=$('resume').onclick=close
$('panel').oncancel=e=>{e.preventDefault();close()}
$('begin').onclick=()=>start()
$('next').onclick=next
$('retry').onclick=()=>{close();reset()}
$('back').onclick=()=>{close();home()}
$('motion').onclick=()=>{data.reduced=!data.reduced;settings();save()}
$('audio').onclick=()=>{
  data.sound=!data.sound
  enable(data.sound)
  play('lock')
  settings()
  save()
}
document.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey) return
  if(e.target.closest?.('a')) return
  const key=e.code
  if(!e.repeat) enable(data.sound)
  if(phase==='paused'){
    if(key==='KeyP'&&!e.repeat) close()
    else if(key==='KeyR'&&prior!=='title'&&!e.repeat){close();reset()}
    return
  }
  if(key==='Enter' && e.target.tagName==='BUTTON' && e.target.matches(':focus-visible') && !e.repeat) return
  if(!['ArrowLeft','ArrowRight','Space','Enter','KeyP','KeyR','Escape'].includes(key)) return
  e.preventDefault()
  if(e.repeat) return
  update()
  if(key==='KeyP'||key==='Escape') menu()
  else if(key==='Enter'){
    if(phase==='title') start()
    else next()
  }else if(key==='KeyR'&&phase!=='title') reset()
  else if(key==='Space') phase==='flying'?harvest():beginCharge(key)
  else if(key.startsWith('Arrow')) turn(key,key==='ArrowLeft'?-1:1,e.shiftKey)
})
document.addEventListener('keyup',e=>release(e.code))
function suspend(){
  if(phase==='aim'||phase==='flying'||phase==='miss') menu()
  last=performance.now()
}
document.addEventListener('visibilitychange',suspend)
window.addEventListener('blur',suspend)

function marker(){
  const m=$('marker'), p=stage.project(leg.goal.x,leg.goal.y)
  const x=clamp(p.x,67,innerWidth-67), y=clamp(p.y-64,Math.min(135,innerHeight*.32),innerHeight-133)
  m.classList.toggle('offscreen',p.x<0||p.x>innerWidth||p.y<0||p.y>innerHeight)
  m.style.left=x+'px'
  m.style.top=y+'px'
  m.querySelector('span').style.transform='rotate('+Math.atan2(p.y-y,p.x-x)+'rad)'
  m.querySelector('b').textContent=distance().toFixed(1)+' km'
}
function draw(){
  const aim=phase==='aim', flying=phase==='flying'
  stage.render({leg,state,time,phase,angle,charge,steer,preview,near,reduced:data.reduced})
  drawCues(stage,leg,state,aim?preview:null,flash,near,data.reduced)
  $('dial').hidden=!aim
  $('courses').hidden=$('charge').hidden=$('branches').hidden=!aim
  $('result').hidden=phase!=='bloom'
  $('toast').hidden=time>=toastUntil
  $('marker').hidden=$('controls').parentElement.hidden=!aim&&!flying
  $('speed').textContent=speed().toFixed(1)
  $('fuel').value=state.fuel
  if(!aim&&!flying) return
  marker()
  const cap=leg.goal.maxSpeed?' · Max '+leg.goal.maxSpeed+' km/s':''
  const guide=aim?launchHint:''
  $('controls').dataset.guide=guide
  const hintText=guide==='hold'?'✓ Flower in reach · Hold':'Aim '+(guide==='left'?'← left':'right →')
  const tip=flash && !data.harvested ? (coarse.matches?'Tap':'Space')+' for bonus pollen':
    time<harvestTip?.until ? harvestTip.text :
    state.t<1.6 && !state.usedJets && !data.steered ? (coarse.matches?'Swipe to steer':'← → to steer'):''
  if(state.usedJets) data.steered=true
  $('helper').textContent=aim?hintText+cap:[tip,cap.slice(3)].filter(Boolean).join(' · ')
  $('helper').classList.toggle('gold',!!flash)
  if(!aim) return
  $('charge').style.setProperty('--power',charge)
  $('charge').firstElementChild.textContent=charge===1?'Release!':charging?Math.floor(charge*100)+'%':
    matchMedia('(pointer:coarse)').matches?'Hold to charge':'Hold Space'
}
function frame(){
  update()
  if(phase!=='title'&&phase!=='paused'&&!document.hidden) draw()
  requestAnimationFrame(frame)
}
settings()
home()
// A review link enters the ordinary practice mode. Its progress is separate
// from the player's current campaign course, hop and completed deliveries.
const trial=/^([1-9]|[12][0-9]|30)-([1-6])$/.exec(new URLSearchParams(location.search).get('practice'))
if(trial){
  if(/^#run-1-v[123]$/.test(location.hash)){
    for(const a of document.querySelectorAll('.exit-flight'))a.hash=location.hash
  }
  start(Number(trial[1])-1,Number(trial[2])-1)
}
Object.defineProperty(window,'flightTelemetry',{value:()=>structuredClone({
  phase,course:leg.course,hop:leg.hop,garden:leg.garden,title:leg.title,branch:leg.branch,
  practice,delivered:done,angle,charge,steer,launchHint,lock,position:{x:state.x,y:state.y},
  speed:speed(),fuel:state.fuel,t:state.t,events:state.events,assists:state.assists,
  medals,score,bonus,harvest:flash,pollen:state.pollen,distance:distance(),goal:leg.goal,best:record()??null,lastMiss
})})
requestAnimationFrame(frame)
