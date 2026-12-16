import * as THREE from 'three'
import {aimFrame,encounters as approaches} from './canvas.mjs'
import { moonAt } from './physics.mjs'
import { makeLeg } from './courses.mjs'
import { createPilot } from './pilot.mjs'

const { sin, cos, PI, hypot, exp, min, max } = Math
const tau = PI * 2
const mint = 0x65ffde, peach = 0xffab82, coral = 0xff5469, ivory = 0xfff6d8
// Dusk, nebula, aurora, fruit flesh, companion fruit, petal tips
const gardens = [
  [0x100e32,0x652575,0x14798c,0xa848ee,0xff7846,0xff668d],
  [0x1d0c30,0x932755,0x623cb0,0xff3965,0xff933d,0xffaf54],
  [0x031a30,0x006969,0x2659a5,0xff9033,0x36d5ae,0xff9467],
  [0x130e38,0x4535a3,0xa2377f,0x627cff,0xe64eb0,0xb790ff],
  [0x190b26,0x922641,0x45367e,0xff573d,0xb73685,0xffcb70]
]
function randomSource(seed) {
  return () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
}

function release(root) {
  const resources = new Set()
  root.traverse(o => {
    if (o.isInstancedMesh) resources.add(o)
    if (o.geometry) resources.add(o.geometry)
    if (o.material) {
      resources.add(o.material)
      if (o.material.map) resources.add(o.material.map)
    }
  })
  for (const resource of resources) resource.dispose()
  root.removeFromParent()
}

function mesh(parent, geometry, material, z=0) {
  const obj = new THREE.Mesh(geometry,material)
  obj.position.z = z
  parent.add(obj)
  return obj
}
function group(parent,x=0,y=0,z=0) {
  const obj = new THREE.Group()
  obj.position.set(x,y,z)
  parent.add(obj)
  return obj
}
function ring(parent,r,width,color,alpha,z) {
  return mesh(parent,new THREE.RingGeometry(r-width/2,r+width/2,128),
    new THREE.MeshBasicMaterial({color,transparent:true,opacity:alpha,depthWrite:false}),z)
}
function shader(uniforms,fragmentShader) {
  return new THREE.ShaderMaterial({
    uniforms, transparent:true, depthWrite:false,
    vertexShader:`
      varying vec2 p;
      void main(){
        p = uv*2.-1.;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 p;
      ${fragmentShader}
      #include <colorspace_fragment>
      }`
  })
}
function halo(parent,size,color,alpha,z) {
  const mat = shader({tint:{value:new THREE.Color(color)}, strength:{value:alpha}},`
    uniform vec3 tint;
    uniform float strength;
    void main(){
      float d = max(0.,1.-length(p));
      gl_FragColor = vec4(tint,strength*d*d*d);`)
  mat.blending = THREE.AdditiveBlending
  return mesh(parent,new THREE.PlaneGeometry(size,size),mat,z)
}

function instances(parent,geometry,capacity,options={}) {
  const batch = new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial(options),capacity)
  batch.frustumCulled = false
  batch.count = 0
  parent.add(batch)
  const stamp = new THREE.Object3D(), tint = new THREE.Color()
  function put(x,y,z,w,h,angle,color,d=w) {
    if (batch.count >= capacity) return
    stamp.position.set(x,y,z)
    stamp.rotation.z = angle
    stamp.scale.set(w,h,d)
    stamp.updateMatrix()
    batch.setMatrixAt(batch.count,stamp.matrix)
    batch.setColorAt(batch.count++,tint.set(color))
  }
  function finish() {
    batch.instanceMatrix.needsUpdate = true
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true
  }
  return {batch,put,finish}
}

// A low resolution painted sky. Domain-warped noise gives the dust lanes
// scalloped edges without evaluating a noise shader at display resolution.
function mural(index) {
  const canvas = document.createElement('canvas')
  const w = canvas.width = 768, h = canvas.height = 512
  const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(w,h)
  const rand = randomSource(175+index)
  const grid = Float32Array.from({length:65536},rand)
  function noise(x,y) {
    const i = Math.floor(x), j = Math.floor(y), k = i+256*j
    let a=x-i,b=y-j
    a*=a*(3-2*a)
    b*=b*(3-2*b)
    return (grid[k&65535]*(1-a)+grid[(k+1)&65535]*a)*(1-b)
      +(grid[(k+256)&65535]*(1-a)+grid[(k+257)&65535]*a)*b
  }
  const colors = gardens[index].slice(0,3).map(c=>[c>>16,(c>>8)&255,c&255])
  for(let y=0,k=0;y<h;y++) for(let x=0;x<w;x++){
    const u=x/w,v=y/h
    let a=u*6,b=v*5, f=0
    for(let i=0;i<6;i++) {
      f+=(noise(a,b)-.5)*(.61**i)
      a=a*2.08+3
      b=b*2.08+f
    }
    const lane=v+.16*sin(6*u+index)+.16*f
    const violet=exp(-38*(lane-.36)**2)*(.72+.7*f)
    const blue=exp(-65*(lane-.69)**2)*(.53-.55*f)
    const veil=.16*exp(-1900*(lane-.59)**2)
    for(let c=0;c<3;c++) pixels.data[k++]=colors[0][c]*(1+.25*f)
      +colors[1][c]*violet+colors[2][c]*(blue+veil)+rand()*3
    pixels.data[k++]=255
  }
  ctx.putImageData(pixels,0,0)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}

function heavens(parent,index) {
  const sky = mesh(parent,new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map:mural(index)}),-90)
  const sun = group(parent,0,0,-75)
  halo(sun,36,peach,.6,-1)
  halo(sun,12,0xffce81,.9,-.5)
  mesh(sun,new THREE.CircleGeometry(1.55,72),new THREE.MeshBasicMaterial({color:0xffe6bd}))
  for(let i=0;i<4;i++) ring(sun,1.7+i*i*.28,.035,peach,.48-i*.1,.1)
  const belt = ring(sun,5,.075,ivory,.52,.2)
  belt.scale.y=.12
  belt.rotation.z=.27+index*.38
  const rand=randomSource(810+index)
  const layers = [0,1,2].map(i=>{
    const layer=group(parent,0,0,-65+i*20)
    const dots=instances(layer,new THREE.CircleGeometry(1,6),[1900,660,150][i],
      {transparent:true,depthWrite:false,blending:THREE.AdditiveBlending})
    const rays=instances(layer,new THREE.PlaneGeometry(),96,{transparent:true,opacity:.46,depthWrite:false})
    for(let n=0;n<dots.batch.instanceMatrix.count;n++){
      const x=rand()-.5,y=rand()-.5,r=(.00028+.0008*rand()**5)*(1+i*.55)
      const color=[ivory,0x8befff,0xffb98e,0xc0adff][n%4]
      dots.put(x,y,0,r,r,0,color)
      if(n%51===0) {
        rays.put(x,y,0,r*.47,r*9,.18,color)
        rays.put(x,y,0,r*6,r*.47,.18,color)
      }
    }
    dots.finish()
    rays.finish()
    return {layer,dots,rays}
  })
  return (x,y,w,h,t,motion)=>{
    const span=max(w,h)
    sky.scale.set(span*1.65,span*1.25,1)
    sky.position.set(x*.97,y*.97,-90)
    sun.position.set(x*.94+w*.28,y*.94+h*.29,-75)
    layers.forEach(({layer,dots,rays},i)=>{
      const factor=[.06,.22,.52][i]*motion
      const size=span*1.32
      layer.scale.setScalar(size)
      layer.position.set(x,y,-65+i*20)
      // Wrap each star independently, outside the visible rectangle.
      const dx=(x-t*.23)*factor/size,dy=(y-t*.12)*factor/size
      for(const {batch} of [dots,rays]){
        const m=batch.instanceMatrix
        if(!batch.userData.base) batch.userData.base=m.array.slice()
        const base=batch.userData.base
        for(let j=12;j<16*batch.count;j+=16){
          const u=base[j]-dx,v=base[j+1]-dy
          m.array[j]=u-Math.round(u)
          m.array[j+1]=v-Math.round(v)
        }
        m.needsUpdate=true
      }
      dots.batch.material.opacity=.44+.13*i+.11*sin(t*1.6+i)
    })
  }
}

// A folded, tapering blade with a pale midrib. Roll the tip back in depth
// and bend the centre line sideways for the calyx and seedpod.
function blade(parent,length,width,curl,base,tip,opacity=.84) {
  const pos=[],rgb=[],idx=[]
  const start=new THREE.Color(base), end=new THREE.Color(tip)
  for(let i=0;i<=24;i++) for(let j=0;j<=10;j++){
    const u=i/24,v=j/5-1,k=i*11+j
    const lobe=sin(PI*u)**.66*(.54+.7*u)
    const bend=curl*u*u
    pos.push(length*(u-.21*bend*bend),
      width*lobe*v+length*bend*(.5+.24*sin(u*PI)),
      length*(.16*sin(u*4)+.47*bend*u)+width*lobe*(.42*v*v+.13*exp(-30*v*v)))
    const c=start.clone().lerp(end,u**1.5).multiplyScalar(.78+.18*cos(v*16+u*3))
    if(j===5 || !j || j===10) c.lerp(new THREE.Color(ivory),.43)
    rgb.push(c.r,c.g,c.b)
    if(i && j) idx.push(k-12,k-1,k,k-12,k,k-11)
  }
  const geo=new THREE.BufferGeometry()
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const mat=new THREE.MeshPhongMaterial({vertexColors:true,side:THREE.DoubleSide,
    transparent:true,opacity,depthWrite:false,shininess:24,specular:0x624863})
  mat.forceSinglePass=true
  return mesh(parent,geo,mat)
}

function fruit(parent,m,color) {
  const root=group(parent), r=m.r
  halo(root,4.4*r,color,.87,-3)
  if(m.air){
    ring(root,r+m.air,.047,mint,.61,-1)
    mesh(root,new THREE.RingGeometry(r,r+m.air,128),new THREE.MeshBasicMaterial({
      color:mint,transparent:true,opacity:.105,depthWrite:false}),-2)
  }
  const crown=group(root,-.29*r,.89*r,-.4)
  for(let i=0;i<5;i++){
    const leaf=blade(crown,r*(.5+.13*(i%3)),r*.15,i<2?-.83:.84,0x075065,mint)
    leaf.rotation.z=.17+i*.73
  }
  const mat=shader({flesh:{value:new THREE.Color(color)},clock:{value:0}},`
    uniform vec3 flesh;
    uniform float clock;
    float hash(vec2 v){return fract(sin(dot(v,vec2(23.37,91.21)))*16357.43);}
    void main(){
      float r=length(p);
      if(r>1.) discard;
      vec3 n=vec3(p,sqrt(max(0.,1.-r*r)));
      vec3 key=normalize(vec3(-.6,.8,.42));
      float day=.5+.5*dot(n,key);
      vec2 q=vec2(p.x+.24*n.z,p.y+.28*p.x);
      float u=q.x+clock*.045;
      float wave=sin(u*5.+sin(q.y*4.))*.12+.044*sin(13.*u)+.018*cos(38.*u);
      float height=q.y+wave;
      float folds=.5+.5*sin(height*23.+sin(7.*u+q.y*3.)*2.);
      vec3 c=mix(vec3(.018,.006,.073),flesh,day*day*.92);
      c+=flesh*(.05+.19*folds)*n.z;
      for(int i=0;i<3;i++){
        float f=float(i);
        float ridge=height+.12+f*.23+.09*cos(u*(7.+f*5.)+f*4.);
        c=mix(c,flesh*.14+vec3(.012,.009,.06),.5*(1.-smoothstep(-.02,.01,ridge)));
        c+=vec3(1.,.51,.19)*exp(-abs(ridge)*47.)*(.44-.13*f);
      }
      vec2 cells=vec2(u,q.y)*26.;
      float seed=hash(floor(cells));
      float dust=length(fract(cells)-vec2(seed,.5));
      c+=vec3(1.,.72,.26)*step(.69,seed)*(1.-smoothstep(.02,.146,dust))*n.z;
      float edge=pow(1.-n.z,2.);
      c+=mix(vec3(.12,1.,.86),vec3(1.,.43,.2),smoothstep(-.65,.6,p.x))*edge*1.6;
      c+=vec3(1.,.76,.68)*pow(max(0.,dot(n,normalize(vec3(-.46,.63,.63)))),32.)*.48;
      vec2 spot=p-vec2(-.43,.68);
      spot.y-=spot.x*.58;
      c+=vec3(1.,.95,.8)*(1.-smoothstep(.68,1.,length(spot/vec2(.17,.046))));
      gl_FragColor=vec4(c,.97);`)
  mesh(root,new THREE.PlaneGeometry(2*r,2*r),mat)
  const rim=ring(root,r,.085,peach,.82,.1)
  const seeds=instances(root,new THREE.CircleGeometry(1,7),124,{transparent:true,depthWrite:false})
  const rand=randomSource(Math.floor(r*1000))
  for(let i=0;i<124;i++){
    const a=rand()*tau,d=r*Math.sqrt(rand())*.93,s=r*(.003+.013*rand()**3)
    seeds.put(d*cos(a),d*sin(a),.18,s,s*1.55,a,i%4?ivory:mint)
  }
  seeds.finish()
  return (time,t,encounter,hurt)=>{
    const b=moonAt(m,time)
    root.position.set(b.x,b.y,0)
    mat.uniforms.clock.value=t
    seeds.batch.rotation.z=.08*t
    const warning=encounter?.hit || hurt
    rim.material.color.set(warning?coral:peach)
    rim.material.opacity=warning?1:.64

  }
}

function flower(parent,goal,tip,active=true) {
  const root=group(parent,goal.x,goal.y,-3)
  root.scale.setScalar(goal.r)
  halo(root,6,tip,active ? .85:.34,-1)
  const whorl=group(root)
  const outer=blade(whorl,1.66,.43,.42,0x992969,tip,active ? .79:.32)
  const inner=blade(whorl,1.23,.33,-.55,tip,ivory,active ? .72:.28)
  for(let i=0;i<10;i++){
    for(const template of [outer,inner]){
      const petal=i?template.clone():template
      petal.rotation.z=tau*(i+(template===inner ? .5:0))/10
      petal.position.z=template===inner ? .22:0
      if(i) whorl.add(petal)
    }
  }
  const filaments=instances(root,new THREE.SphereGeometry(1,10,7),90)
  for(let i=0;i<30;i++){
    const a=i*2.4,r=.38+.39*(i%7)/7
    filaments.put(cos(a)*r/2,sin(a)*r/2,.56,r/2,.012,a,peach)
    filaments.put(cos(a)*r,sin(a)*r,.59,.041,.067,a,ivory)
    filaments.put(cos(a)*r,sin(a)*r,.61,.032,.048,a,0xffbc28)
  }
  filaments.finish()
  halo(root,2.7,0xffbf54,active?1:.34,.64)
  mesh(root,new THREE.CircleGeometry(.21,48),new THREE.MeshBasicMaterial({color:ivory}),.68)
  ring(root,1,.022,active?mint:tip,active ? .96:.44,.72)
  return (t,bloom)=>{
    whorl.rotation.z=t*.044
    whorl.scale.setScalar(.97+.036*sin(t*2)+.32*bloom)
    filaments.batch.rotation.z=-t*.09
  }
}

function pod(parent) {
  const pivot=group(parent,0,0,1)
  const leaves=[]
  for(const s of [-1,1]) for(let i=0;i<3;i++){
    const leaf=blade(pivot,2.35-i*.32,.52,-s*.85,0x074557,i===1?peach:mint)
    leaf.position.set(-1.32,s*.18,-.2*i)
    leaves.push({s,i,leaf})
  }
  const spring=instances(pivot,new THREE.TorusGeometry(.61,.072,8,36),6)
  for(let i=0;i<6;i++) spring.put(-1.4-i*.2,0,0,.39,1-i*.1,0,i%2?mint:peach)
  spring.finish()
  const glow=halo(pivot,5,mint,.8,.2)
  glow.position.x=-1
  return (angle,charge,open,scale)=>{
    pivot.rotation.z=angle
    pivot.scale.setScalar(scale)
    spring.batch.scale.x=1-charge*.36
    spring.batch.position.x=-charge*.86
    glow.material.uniforms.strength.value=.5+charge
    for(const {s,i,leaf} of leaves) leaf.rotation.z=s*(1.02+i*.64+open*.85-charge*.29)
  }
}

function trajectory(parent) {
  const dashes=instances(parent,new THREE.CircleGeometry(1,14),1200)
  let previous,spacing,cached
  return (points,leg,unit)=>{
    if(points===previous && Math.abs(unit-spacing)<.01) return cached
    previous=points
    spacing=unit
    dashes.batch.count=0
    const encounters=points.length ? approaches(leg,points).map(({gap,point})=>({
      t:point.t,gap,hit:gap<.085
    })) : []
    const last=points.at(-1), bad=last?.status==='miss'
    let next=.35*unit
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y
      const length=hypot(dx,dy)
      while(next<length){
        const x=a.x+dx*next/length,y=a.y+dy*next/length
        const angle=Math.atan2(dy,dx)
        const collision=encounters.some(e=>e.hit && Math.abs(e.t-b.t)<.79)
        const exit=encounters.some(e=>e.gap<12 && b.t>=e.t && b.t<e.t+1.6)
        const color=collision || (bad && b.t>last.t-1.6)?coral:
          exit || (last.status==='bloom' && b.t>last.t-1.5)?mint:ivory
        dashes.put(x,y,3,.43*unit,.15*unit,angle,0x211638)
        dashes.put(x,y,3.05,.37*unit,.094*unit,angle,color)
        next+=1.17*unit
      }
      next-=length
    }
    dashes.finish()
    return cached=encounters
  }
}

function effects(parent) {
  const sparks=instances(parent,new THREE.CircleGeometry(1,8),700,
    {transparent:true,depthWrite:false,blending:THREE.AdditiveBlending})
  const jet=halo(parent,6,mint,1,5)
  const trail=[]
  const colors={harvest:0xffd24b,brake:0xca8fff,pollen:0xffcb38,assist:mint,weave:0xd9a2ff,bloom:peach,rebound:coral,miss:coral}
  return (s,t,dt,scale,burn,aim,reduced,near)=>{
    sparks.batch.count=0
    if(aim || s.t<trail.at(-1)?.t) trail.length=0
    if(!aim && s.t!==trail.at(-1)?.t) trail.push({x:s.x,y:s.y,t:s.t})
    while(trail.length>80 || trail[0]?.t<s.t-.94) trail.shift()
    jet.visible=!aim && dt<.7
    jet.position.set(s.x-.46*scale,s.y-.27*scale,5)
    jet.scale.setScalar(scale*(burn?1.5:.85))
    const transfer=s.events.find(e=>s.t-e.t<.65 && (e.type==='assist'||e.type==='brake'))
    const surge=reduced?0:near+(transfer?.type==='assist'?1:0)
    const color=transfer?(transfer.type==='assist'?0x49edff:0xcf94ff):s.weave?0xc180ff:s.pollen?0xffbe38:mint
    jet.material.uniforms.tint.value.set(burn?peach:color)
    for(let i=1;i<trail.length && dt<.7;i++){
      const a=trail[i-1],b=trail[i],u=(1-(s.t-a.t)/.96)*(1-dt/.7)
      const dx=b.x-a.x,dy=b.y-a.y,angle=Math.atan2(dy,dx)
      const x=(a.x+b.x)/2-.42*scale*u,y=(a.y+b.y)/2-.27*scale*u
      const w=u*scale*(burn ? .28:.17)*(1+surge*.65)*(reduced?1:1+.12*sin(24*(a.t-t)))
      const len=hypot(dx,dy)*.7+w
      sparks.put(x,y,4,len,w,angle,color)
      sparks.put(x,y,4,len,w*.34,angle,ivory)
      if(surge>.1){
        const flare=w*(1.9+.3*sin(16*b.t))
        for(const side of [-1,1]){
          sparks.put(x-side*flare*sin(angle),y+side*flare*cos(angle),4,len,w*.18*surge,angle,color)
        }
      }
      if(!reduced) sparks.put(x+sin(i*72+t)*.55,y+cos(i*48+t)*.71,4,.13*u,.055*u,angle,color)
    }
    let hurt=0
    for(const e of s.events){
      const age=s.t-e.t+dt
      if(e.type==='rebound' || e.type==='miss') hurt=max(hurt,1-age*3)
      if(age>1 || !colors[e.type]) continue
      for(let j=0;j<(reduced?9:64);j++){
        const a=j*2.4,r=(1+age*(reduced?1:6))*(.5+.5*sin(j*77)**2)
        sparks.put(e.x+cos(a)*r,e.y+sin(a)*r,5,(1-age)*.29,(1-age)*.073,a,
          j%3?colors[e.type]:ivory)
      }
    }
    sparks.finish()
    return hurt
  }
}

function orchard(scene,leg) {
  const root=group(scene), index=Math.floor(leg.course/6), palette=gardens[index]
  const fruits=leg.moons.map((m,i)=>fruit(root,m,palette[3+i]))
  const blossom=flower(root,leg.goal,palette[5])
  const other=index===3?flower(root,makeLeg(leg.course,leg.hop,1-leg.branch).goal,palette[5],false):null
  const cloud=group(root,leg.pollen.x,leg.pollen.y,2)
  halo(cloud,6,0xffad29,1,0)
  ring(cloud,leg.pollen.r,.075,ivory,1,.1)
  const pollen=instances(cloud,new THREE.OctahedronGeometry(),70)
  for(let i=0;i<70;i++){
    const a=2.4*i,r=1.48*(i/70)**2,w=.045+.084*cos(i)**4
    pollen.put(r*cos(a),r*sin(a),.2,w,w*1.63,a,i%4?0xffc632:ivory)
  }
  pollen.finish()
  return {root,fruits,blossom,other,cloud}
}

export function createStage(canvas) {
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false})
  const scene=new THREE.Scene()
  scene.background=new THREE.Color(0x100e32)
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,180)
  camera.position.z=55
  const warm=new THREE.DirectionalLight(peach,2.1)
  warm.position.set(4,6,5)
  const cool=new THREE.DirectionalLight(mint,1.8)
  cool.position.set(-5,-1,3)
  scene.add(warm,cool,new THREE.HemisphereLight(0xfff5ec,0xaca4ff,1.45))
  const pilot=createPilot()
  scene.add(pilot.group)
  const empty=[]
  const cradle=pod(scene), path=trajectory(scene), particles=effects(scene)
  let background,sky,garden,world,key,lastTime,phaseStart,previousPhase
  let width=1,height=1,x=0,y=0,w=1,h=1
  function project(px,py) {
    return {x:width*(.5+(px-x)/w),y:height*(.5-(py-y)/h)}
  }
  function render({leg,state:s,time,charge=0,steer=0,angle=0,preview=[],phase,near,reduced=false}) {
    const id=[leg.course,leg.hop,leg.branch].join('/')
    const changed=id!==key
    if(garden!==leg.garden || !background){
      if(background) release(background)
      background=group(scene)
      garden=leg.garden
      sky=heavens(background,Math.floor(leg.course/6))
    }
    if(changed){
      if(world) release(world.root)
      world=orchard(scene,leg)
      key=id
    }
    width=canvas.clientWidth || canvas.width || 1
    height=canvas.clientHeight || canvas.height || 1
    const ratio=min(globalThis.devicePixelRatio || 1,2,Math.sqrt(930000/(width*height)),2048/max(width,height))
    const bw=max(1,Math.round(width*ratio)),bh=max(1,Math.round(height*ratio))
    if(canvas.width!==bw || canvas.height!==bh) renderer.setSize(bw,bh,false)
    const dt=min(.12,max(0,time-(lastTime??time)))
    lastTime=time
    if(phase!==previousPhase || changed) phaseStart=time
    previousPhase=phase
    const aim=phase==='aim'||phase==='title', bloom=phase==='bloom', terminal=bloom||phase==='miss'
    const age=terminal?max(0,time-phaseStart):0
    const t=reduced?0:time, a=angle*PI/180
    const speed=aim?0:hypot(s.vx,s.vy), rush=min(1,speed/15)
    const aspect=width/height
    const frame=aim?aimFrame(leg,preview,aspect,a):null
    const targetW=frame?.span??max(26*aspect,(34+19*rush)*min(1,.66+.21*aspect))
    const zoom=changed?1:1-exp(-dt*2.7)
    w+=(targetW*(terminal ? .83:1)-w)*zoom
    h=w/aspect
    const lead=aim ? .335:terminal?0:.215
    const tx=s.x+w*lead*(aim?1:s.vx/max(7,speed))
    const ty=s.y+(aim?frame.y:h*lead*s.vy/max(7,speed))
    // Ease back to the pod faster after a distant miss.
    const distance=hypot((tx-x)/w,(ty-y)/h)
    const follow=changed ? 1 : 1-exp(-dt*(5.2+(aim ? min(4,distance*6) : 0)))
    x+=(tx-x)*follow
    y+=(ty-y)*follow
    camera.position.set(x,y,55)
    Object.assign(camera,{left:-w/2,right:w/2,top:h/2,bottom:-h/2})
    camera.updateProjectionMatrix()
    const scale=min(3.35,max(1.7,min(w,h)*.079,w*45/width))
    sky(x,y,w,h,t,reduced?0:1)
    const encounters=path(aim?preview:empty,leg,max(.85,w*12/width))
    const hurt=particles(s,t,age,scale,steer && s.fuel>0,aim,reduced,near)
    world.fruits.forEach((update,i)=>update(s.t,t,encounters[i],hurt && s.events.at(-1)?.moon===i))
    const celebrate=bloom?(reduced?1:1-exp(-5*age)):0
    world.blossom(t,celebrate)
    world.other?.(t,0)
    world.cloud.visible=!s.pollen
    world.cloud.rotation.z=t*.47
    cradle(a,aim?charge:0,aim?0:min(1,s.t*5),scale)
    pilot.group.position.set(s.x,s.y,12)
    pilot.group.scale.setScalar(scale)
    pilot.group.rotation.z=aim?a*.22:Math.atan2(s.vy,Math.abs(s.vx)+1)*.39
    pilot.animate(t,{speed:rush,charge:aim?charge:0,steer,celebrate,hurt})
    renderer.render(scene,camera)
  }
  function dispose() {
    release(scene)
    renderer.dispose()
  }
  return {render,dispose,project}
}
