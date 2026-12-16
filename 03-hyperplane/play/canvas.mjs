import {moonAt} from './physics.mjs'
import {makeLeg} from './courses.mjs'

const {PI,cos,sin,hypot,min,max}=Math
const tau=2*PI, mint='#71ffdf', red='#ff536e', gold='#ffcf45', cream='#fff8da'
function surface(canvas){
  const c=canvas.getContext('2d')
  const ratio=min(devicePixelRatio,1.5,max(1,Math.sqrt(950000/(innerWidth*innerHeight))))
  const w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio)
  if(canvas.width!==w || canvas.height!==h){
    canvas.width=w
    canvas.height=h
  }
  c.setTransform(ratio,0,0,ratio,0,0)
  c.lineCap='round'
  return c
}
function disk(c,x,y,r,color){
  c.beginPath()
  c.arc(x,y,r,0,tau)
  c.fillStyle=color
  c.fill()
}
function arc(c,x,y,r,color,width,a=0,b=tau){
  c.beginPath()
  c.arc(x,y,r,a,b)
  c.strokeStyle=color
  c.lineWidth=width
  c.stroke()
}
function stroke(c,color,width){
  c.strokeStyle=color
  c.lineWidth=width
  c.stroke()
}
const cache=new WeakMap()
export function encounters(leg,path){
  if(!cache.has(path)) cache.set(path,leg.moons.map(m=>{
    let best={gap:Infinity}
    for(const point of path){
      const b=moonAt(m,point.t)
      const gap=hypot(point.x-b.x,point.y-b.y)-m.r
      if(gap<best.gap) best={b,point,gap}
    }
    return {...best,m}
  }))
  return cache.get(path)
}
// Frame the first encounter above the controls, keeping the pod in view.
export function aimFrame(leg,path,aspect,angle){
  const first=encounters(leg,path)[0]
  if(first.gap>4*first.m.r) return {span:max(56,26*aspect),y:sin(angle)*min(12,6/aspect)}
  const {m,b,point}=first
  const start=moonAt(m,0)
  const low=min(0,b.y-m.r,point.y,start.y-m.r)
  const high=max(0,b.y+m.r,point.y,start.y+m.r)
  const span=max(56,(b.x+m.r+1)/.835,(high-low+5)*aspect/.67)
  return {span,y:(low+high)/2-.025*span/aspect}
}
function forecast(c,project,leg,path,k){
  for(const {m,b,point,gap} of encounters(leg,path)){
    if(gap>4*m.r) continue
    const {x,y}=project(b.x,b.y), r=m.r*k
    const p=project(point.x,point.y)
    const danger=gap<.085, color=danger?red:mint
    c.beginPath()
    for(let i=0;i<=32;i++){
      const v=moonAt(m,point.t*i/32), q=project(v.x,v.y)
      c.lineTo(q.x,q.y)
    }
    c.setLineDash([2,6])
    stroke(c,color+'aa',2)
    c.setLineDash([])
    disk(c,x,y,r,color+'23')
    arc(c,x,y,r,color+'ca',1.8)
    const a=Math.atan2(p.y-y,p.x-x)
    arc(c,x,y,r,color,3,a-.43,a+.43)
    if(danger) continue
    // Mark the measured gap and put the check on the path side.
    c.beginPath()
    c.moveTo(x+r*cos(a),y+r*sin(a))
    c.lineTo(p.x,p.y)
    stroke(c,color,2)
    const u=p.x+cos(a)*13,v=p.y+sin(a)*13
    c.beginPath()
    c.moveTo(u-7,v)
    c.lineTo(u-2,v+5)
    c.lineTo(u+8,v-6)
    stroke(c,'#190e38',7)
    stroke(c,mint,3.5)
  }
  const last=path.at(-1)
  if(last.status==='miss'){
    const {x,y}=project(last.x,last.y)
    c.beginPath()
    for(const i of [-1,1]){
      c.moveTo(x-8,y-i*8)
      c.lineTo(x+8,y+i*8)
    }
    stroke(c,'#210e38',7)
    stroke(c,red,4)
  }
}
export function drawCues(stage,leg,s,path,flash,near,reduced){
  const c=surface(document.getElementById('cues'))
  const {project}=stage,{x,y}=project(s.x,s.y),k=project(s.x+1,s.y).x-x
  c.clearRect(0,0,innerWidth,innerHeight)
  if(path) return forecast(c,project,leg,path,k)
  if(s.status!=='flying') return
  const r=max(32,min(3.35*k,max(45,min(innerWidth,innerHeight)*.079))*1.28)
  const event=s.events.findLast(e=>['assist','brake','harvest'].includes(e.type))
  const age=event?s.t-event.t:1
  const boost=event?.type==='assist'?max(0,1-age/.65):0
  if(!reduced && near+boost>.05){
    const force=min(1,near+boost),w=innerWidth,h=innerHeight
    const wrap=v=>v-Math.floor(v)
    c.beginPath()
    for(let i=0;i<48;i++){
      const depth=1.2+i%4*.44
      const u=w*wrap(i*.618-s.x*depth/65),v=h*wrap(i*.387+s.y*depth/65)
      if(hypot(u-x,v-y)<r*1.6) continue
      c.moveTo(u,v)
      c.lineTo(u-s.vx*force*depth,v+s.vy*force*depth)
    }
    c.globalAlpha=force*.48
    stroke(c,boost?mint:cream,1.45)
    c.globalAlpha=1
  }
  if(age<.6){
    const color=event.type==='brake'?'#dca2ff':event.type==='assist'?mint:gold
    c.globalAlpha=1-age/.6
    const size=r*(reduced?1:event.type==='brake'?1.65-age:1+age*1.6)
    for(let i=0;i<8;i++) arc(c,x,y,size,color,4,i*PI/4,i*PI/4+.48)
    c.globalAlpha=1
  }
  if(flash){
    const u=s.t-flash.start,a=-PI/2
    const ink='#170e35'
    arc(c,x,y,r,ink,13)
    arc(c,x,y,r,gold,3)
    arc(c,x,y,r,mint,8,a+.4*tau,a+.7*tau)
    if(reduced){
      if(u>=.4 && u<=.7) arc(c,x,y,r,cream,6)
    }else{
      disk(c,x+r*cos(a+u*tau),y+r*sin(a+u*tau),10,ink)
      disk(c,x+r*cos(a+u*tau),y+r*sin(a+u*tau),7,gold)
      disk(c,x+r*cos(a+u*tau),y+r*sin(a+u*tau),4,cream)
    }
  }
}

// Local renderer for clients without the Three.js bundle or WebGL.
export function createCanvasStage(canvas){
  let x=0,y=0,k=1,previous,other,trail=[],landed,lastTime
  const project=(u,v)=>({x:innerWidth/2+(u-x)*k,y:innerHeight/2-(v-y)*k})
  function render({leg,state:s,phase,time,angle,preview,near,reduced,charge,steer}){
    const c=surface(canvas),w=innerWidth,h=innerHeight
    const aim=phase==='aim',bloom=phase==='bloom',t=reduced?0:time
    const speed=hypot(s.vx,s.vy),a=angle*PI/180
    if(leg!==previous){
      previous=leg
      other=leg.course>=18&&leg.course<24?makeLeg(leg.course,leg.hop,1-leg.branch).goal:null
    }
    if(!bloom || landed===undefined) landed=time
    const burst=bloom?(reduced?1:min(1,(time-landed)*1.5)):0
    const frame=aim?aimFrame(leg,preview,w/h,a):null
    const span=frame?.span??max(26*w/h,(36+min(18,speed*1.2))*min(1,.68+.2*w/h))
    const ease=aim||reduced||lastTime===undefined?1:1-Math.exp(-7*(time-lastTime))
    lastTime=time
    k+=(w/span-k)*ease
    x+=(s.x+w/k*(aim ? .335 : .2*s.vx/max(7,speed)*(1-burst))-x)*ease
    y+=((frame?.y??(s.y+h/k*.2*s.vy/max(7,speed)*(1-burst)))-y)*ease
    const sky=c.createRadialGradient(.75*w,.32*h,0,.65*w,.48*h,max(w,h)*.82)
    sky.addColorStop(0,['#543472','#772347','#126175','#533686','#8a3641'][Math.floor(leg.course/6)])
    sky.addColorStop(.52,'#211943')
    sky.addColorStop(1,'#080c24')
    c.fillStyle=sky
    c.fillRect(0,0,w,h)
    for(let i=1;i<=360;i++){
      const d=(i%7+1)*.083*(reduced?0:1)
      const u=(i*173.37-x*k*d)%w,v=(i*i*59.13+y*k*d)%h
      c.fillStyle=i%6?'#fff5dc88':'#90fff6'
      c.fillRect((u+w)%w,(v+h)%h,1+d*2,1+d*2)
    }
    function flower(g,active){
      const {x,y}=project(g.x,g.y),r=g.r*k
      c.save()
      c.translate(x,y)
      c.rotate(t*.08)
      c.globalAlpha=active?.85:.35
      for(let i=0;i<20;i++){
        c.rotate(PI/10)
        c.fillStyle=i%2?'#ff739d':'#ffb375'
        c.beginPath()
        c.ellipse(r*.78,0,r*(.66+burst*.42),r*.24,.34,0,tau)
        c.fill()
      }
      arc(c,0,0,r,mint,2)
      disk(c,0,0,r*.44,gold)
      disk(c,0,0,r*.27,cream)
      c.restore()
    }
    if(other) flower(other,false)
    flower(leg.goal,true)
    leg.moons.forEach((m,i)=>{
      const b=moonAt(m,s.t),{x,y}=project(b.x,b.y),r=m.r*k
      if(m.air){
        disk(c,x,y,r+m.air*k,'#59ffdc22')
        arc(c,x,y,r+m.air*k,mint,1)
      }
      const g=c.createRadialGradient(x-.4*r,y-.5*r,0,x,y,r)
      g.addColorStop(0,'#ffdea8')
      g.addColorStop(.29,i?'#ffb12b':'#ee79fc')
      g.addColorStop(.85,i?'#c32958':'#6127b2')
      g.addColorStop(1,'#2c1547')
      c.fillStyle='#56e9af'
      c.beginPath()
      c.ellipse(x-.29*r,y-r,.41*r,.13*r,.59,0,tau)
      c.fill()
      disk(c,x,y,r,g)
      arc(c,x,y,r,'#ffb695',2)
      for(let j=0;j<90;j++){
        const a=j*2.4+t*.075,d=r*.95*Math.sqrt(j/90)
        disk(c,x+d*cos(a),y+d*sin(a),.6+j%3*.55,'#fff2adab')
      }
    })
    if(!s.pollen){
      const p=project(leg.pollen.x,leg.pollen.y)
      arc(c,p.x,p.y,k*leg.pollen.r,cream,2)
      for(let i=0;i<37;i++){
        const a=i*2.4+t,r=k*1.55*(i/37)**2
        disk(c,p.x+r*cos(a),p.y+r*sin(a),2,gold)
      }
    }
    if(aim){
      trail=[]
      const passes=encounters(leg,preview)
      let last
      for(const point of preview){
        const p=project(point.x,point.y)
        if(last && hypot(last.x-p.x,last.y-p.y)<10) continue
        last=p
        const bad=preview.at(-1).status==='miss' && preview.at(-1).t-point.t<1.6
        const safe=passes.some(e=>e.gap>.085 && point.t>=e.point.t && point.t<e.point.t+1.6)
        disk(c,p.x,p.y,3.3,'#201135')
        disk(c,p.x,p.y,2.4,bad?red:safe?mint:cream)
      }
    }
    const p=project(s.x,s.y),size=max(39,min(6.7*k,min(w,h)*.16))
    if(aim){
      c.save()
      c.translate(p.x,p.y)
      c.rotate(-a)
      for(const sign of [-1,1]){
        c.fillStyle=sign>0?'#29bca9':'#ffb659'
        c.beginPath()
        c.ellipse(-size*.47,sign*size*.29,size*.5,size*.135,sign*.55,0,tau)
        c.fill()
      }
      c.restore()
    }
    if(!aim && !bloom){
      if(trail.at(-1)?.t>s.t) trail=[]
      trail.push({x:s.x,y:s.y,t:s.t})
      while(trail.length>90 || trail[0].t<s.t-.94) trail.shift()
      const transfer=s.events.findLast(e=>s.t-e.t<.7 && ['brake','assist'].includes(e.type))
      const color=transfer?.type==='brake'?'#dd91ff':steer&&s.fuel?'#ff9752':mint
      for(let i=1;i<trail.length;i++){
        const a=trail[i-1],b=trail[i],u=1-(s.t-a.t)
        const v=project(a.x,a.y),q=project(b.x,b.y)
        c.beginPath()
        c.moveTo(v.x,v.y)
        c.lineTo(q.x,q.y)
        const width=size*.14*u*(1+near+(transfer?1:0))
        stroke(c,color,width)
        stroke(c,cream,width*.4)
      }
    }
    if(bloom || phase==='miss'){
      for(let j=0;j<110;j++){
        const d=(.3+burst)*min(w,h)*.38*(.35+.65*sin(j*77)**2)
        disk(c,p.x+d*cos(j*2.4),p.y+d*sin(j*2.4),2+j%4,bloom?(j%2?mint:gold):red)
      }
    }
    c.save()
    c.translate(p.x,p.y)
    c.rotate(aim?-a*.25:-Math.atan2(s.vy,s.vx)*.6)
    c.scale(1,aim?1-.12*charge:1)
    const hero=document.getElementById('hero')
    if(hero.complete && hero.naturalWidth) c.drawImage(hero,-size/2,-size/2,size,size)
    else disk(c,0,0,size*.38,gold)
    c.restore()
  }
  return {render,project}
}
