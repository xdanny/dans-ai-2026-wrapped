const THREE = await import('three').catch(()=>null)
const createPilot = THREE && (await import('./pilot.mjs')).createPilot
import { moonAt } from './physics.mjs'

const { PI, sin, cos, hypot, min, max } = Math
const tau = PI * 2
const clamp=(x,a,b)=>max(a,min(x,b)), lerp=(a,b,k)=>a+(b-a)*k
const mint = '#79ffdd', peach = '#ff9878', ivory = '#fff8d5', honey = '#ffcd53'
const palettes = [
  // dusk, cloud, aurora, rind shadow, flesh, sunlight, blossom
  ['#090d2c','#503274','#118a91','#073658','#13c695','#edff83','#ff647e'],
  ['#150d33','#74285e','#5356c6','#430e55','#ed225c','#ffbe75','#64eadc'],
  ['#071833','#134579','#008979','#902357','#ff8329','#ffef73','#ff72bf'],
  ['#150f38','#553899','#c05180','#38217d','#b958fa','#ffbfcd','#57edcf'],
  ['#070b26','#28368a','#813666','#14215f','#437bf6','#8cfff3','#ff9063']
]
function randomSource(seed) {
  return () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
}

function surface(size) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  return c.getContext('2d')
}
function gradient(g,...colors) {
  colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c))
  return g
}
function oval(c,x,y,w,h,color,a=0) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x,y,w,h,a,0,tau)
  c.fill()
}
function halo(c,x,y,r,color,alpha=1) {
  c.save()
  c.globalAlpha *= alpha
  const g = c.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,color)
  g.addColorStop(.33,color+'69')
  g.addColorStop(1,color+'00')
  c.fillStyle = g
  c.fillRect(x-r,y-r,2*r,2*r)
  c.restore()
}
function stroke(c,d,color,width) {
  c.strokeStyle = color
  c.lineWidth = width
  c.lineCap = 'round'
  c.stroke(new Path2D(d))
}

// Painted on a unit grid, with a folded midrib and a translucent scalloped edge.
function petal(c,x,y,a,w,h,base,tip) {
  c.save()
  c.translate(x,y)
  c.rotate(a)
  c.scale(w,h)
  const shape = new Path2D('M0 0 C-1 -.35 -1.5 -.94 -.13 -1 Q.1 -.94 .3 -.99 C1.6 -.82 .78 -.29 0 0')
  c.fillStyle = gradient(c.createLinearGradient(0,0,.2,-1),base,tip+'ba',ivory+'de')
  c.fill(shape)
  c.fillStyle = '#ffffff30'
  c.fill(new Path2D('M0 0 Q-.6 -.54 -.13 -1 Q.22 -.6 0 0'))
  for (let i=-2;i<=2;i++) stroke(c,`M0 -.08 Q${i*.39} -.61 ${i*.24} -.88`,ivory+'65',.013)
  c.restore()
}

function sky(c,p,g) {
  const rand = randomSource(326+g)
  c.fillStyle = p[0]
  c.fillRect(0,0,1024,1024)
  c.globalCompositeOperation = 'lighter'
  for (let i=0;i<430;i++) {
    const x = rand()*1024
    const y = 520+125*sin(.008*x+g)+(rand()+rand()-1)*263
    halo(c,x,y,10+rand()**3*210,y>520?p[1]:p[2],.022+rand()*.088)
  }
  for(let i=0;i<8000;i++) {
    const x = rand()*1024
    const y = i%2 ? rand()*1024 : 510+120*sin(.008*x+g)+(rand()+rand()-1)*104
    oval(c,x,y,.25+rand()*.6,.5,'#eddfff'+(i%5?'45':'aa'))
  }
  // Filaments of distant roots sweeping across the stellar nursery.
  for(let i=0;i<36;i++) {
    const y = 525+sin(i*49)*175
    stroke(c,`M0 ${y} C320 ${y-335+i*8} 610 ${y+450-i*9} 1024 ${y-180}`,p[2]+'1c',.4+i%4*.32)
  }
  for(let i=0;i<96;i++) {
    const x=rand()*1024, y=rand()*1024, r=2+rand()**4*11
    halo(c,x,y,2*r,i%2?mint:peach,.48)
    oval(c,x,y,.6,r,ivory+'b0')
    oval(c,x,y,r*.61,.6,ivory+'b0')
  }
  // Remote planetary arcs, paired in the cherry garden and broken
  // into a descending shower of light in Starfall.
  for(let i=0;i<(g===4?42:g===1?2:1);i++) {
    const x=260+g*97+i*164, y=350+i*49
    if(g===4) {
      const u=rand()*1024, v=rand()*1024
      stroke(c,`M${u} ${v}l38 -94`,gradient(c.createLinearGradient(u,v,u+38,v-94),peach+'68',peach+'00'),1.3)
      halo(c,u,v,8,peach,.5)
    } else {
      halo(c,x,y,195,p[2],.47)
      for(let j=0;j<4;j++) circle(c,{x,y},92+i*12+j*j*2,peach+'36',j?.7:2)
    }
  }
  c.globalCompositeOperation = 'source-over'
  for(let i=0;i<9;i++) {
    c.save()
    c.translate(i*122,i%2?1040:-16)
    if(i%2) c.scale(1,-1)
    c.rotate((rand()-.5)*.8)
    const length = 215+rand()*173
    for(let j=0;j<7;j++) {
      const x = j*16-55, y = length-j*9
      stroke(c,`M0 0 C-173 130 153 190 ${x} ${y} q-53 45 -68 6 t30 -8`,p[0]+'aa',1+j*.82)
      petal(c,x,y,2.4,8,39,p[0],p[2])
      halo(c,x-60,y+6,21,p[2],.6)
      oval(c,x-60,y+6,2,2,mint)
    }
    c.restore()
  }
}

// Curved, two-sided petals tumble between the distant lights and the orbit plane.
function driftLayer(scene) {
  const geo = new THREE.PlaneGeometry(1,1,6,9)
  const pos = geo.attributes.position
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i), y=pos.getY(i)
    pos.setXYZ(i,x*.66*Math.sqrt(max(0,1-4*y*y))*(1+.75*y),y,.37*x*x+.6*y*y)
  }
  geo.computeVertexNormals()
  const mat = new THREE.MeshLambertMaterial({
    side:THREE.DoubleSide,transparent:true,opacity:.46,depthWrite:false
  })
  mat.forceSinglePass=true
  const count=62
  const petals=new THREE.InstancedMesh(geo,mat,count)
  petals.frustumCulled=false
  petals.renderOrder=-34
  scene.add(petals)
  const obj=new THREE.Object3D()
  const rand=randomSource(824)
  const poses=Array.from({length:count},(_,i)=>{
    petals.setColorAt(i,new THREE.Color(i%3?peach:mint))
    return {x:rand(),y:rand(),depth:.28+.46*rand()}
  })
  const wrap=v=>v-Math.floor(v)-.5
  return (center,w,h,t)=>{
    poses.forEach(({x,y,depth},i)=>{
      const a=i+depth*t
      obj.position.set(center.x+w*wrap(x+(.65*sin(a)-depth*(center.x+t))/w),
        center.y+h*wrap(y+(.8*cos(a)-depth*(center.y+t*.52))/h),-38+depth*18)
      obj.rotation.set(a,.64*a,i+.43*t)
      obj.scale.setScalar(depth*depth*min(w,h)*.093)
      obj.updateMatrix()
      petals.setMatrixAt(i,obj.matrix)
    })
    petals.instanceMatrix.needsUpdate=true
  }
}

function crown(c,p,pear) {
  stroke(c,'M0 -.7 C-.23 -1.45 .64 -1.34 .41 -1.73','#53294c',.097)
  stroke(c,'M.03 -.7 C-.2 -1.45 .67 -1.34 .44 -1.73',peach,.022)
  petal(c,.18,-1.34,-1.23,.19,.72,'#045967','#62ec95')
  petal(c,.25,-1.42,1.31,.13,.54,'#057267',mint)
  if(pear) {
    c.fillStyle = gradient(c.createLinearGradient(-.62,0,.52,0),p[3],p[4],p[5])
    c.fill(new Path2D('M-.85 -.5 C-.47 -.98 -.48 -1.3 0 -1.29 C.44 -1.29 .49 -.89 .85 -.5Z'))
  }
}

function blossom(c,p,front) {
  if(!front) {
    halo(c,0,0,2.5,p[6],.83)
    for(let i=0;i<7;i++) {
      c.rotate(tau/7)
      stroke(c,'M0 0 Q-.5 -1 .08 -1.57 C.63 -2.13 1 -1.44 .64 -1.5 Q.51 -1.53 .59 -1.65',mint,.032)
      petal(c,0,-.45,.14,.22,1.28,'#006854','#35cead')
    }
  }
  const n = front?9:13
  for(let i=0;i<n;i++) {
    c.rotate(tau/n)
    petal(c,0,-.21,.19,front?.36:.34,front?1.06:1.48,p[6],front?peach:p[6])
  }
  if(!front) return
  oval(c,0,0,1,1,gradient(c.createRadialGradient(0,0,0,0,0,1),'#421848ed',p[6]+'dd','#ffb34cb8'))
  for(let i=0;i<32;i++) {
    c.rotate(tau/32)
    const r = .55+.17*sin(i*7)
    stroke(c,`M0 -.24 Q-.14 -.4 0 -${r}`,honey,.015)
    oval(c,0,-r,.034,.064,ivory,.43)
  }
  halo(c,0,0,.86,honey)
  oval(c,0,0,.22,.22,ivory)
}

function cradle(c) {
  for(const s of [-1,1]) {
    c.save()
    c.scale(s,1)
    stroke(c,'M0 1.65 C1.4 1.83 .37 2.45 1.56 2.48',mint,.04)
    petal(c,0,1.7,s*.82,.36,1.64,'#174b67','#32e0bb')
    c.restore()
  }
  c.fillStyle = gradient(c.createLinearGradient(0,.82,0,1.68),'#ffce60','#b64b46','#362454')
  c.fill(new Path2D('M-1 .84 Q0 1.16 1 .84 Q.8 1.48 0 1.75 Q-.8 1.48 -1 .84'))
  stroke(c,'M-1 .84 Q0 1.16 1 .84',ivory,.09)
  for(let i=-3;i<=3;i++) oval(c,i*.2,1.28-i*i*.014,.047,.067,mint)
}

// Surface coordinates stay attached to the spinning sphere. Bands curl around
// the poles, with small lenticels scattered over the stripes.
function rind(p,index) {
  return new THREE.ShaderMaterial({
    uniforms: {
      dark:{value:new THREE.Color(p[3])}, flesh:{value:new THREE.Color(p[4])},
      sun:{value:new THREE.Color(p[5])}, seed:{value:index+1}
    },
    vertexShader:`
      varying vec3 local, N;
      void main(){
        local = position;
        N = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 local, N;
      uniform vec3 dark, flesh, sun;
      uniform float seed;
      float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){
        vec3 n=normalize(N), v=normalize(local);
        float a=atan(v.x,v.z), y=v.y+.065*sin(a*3.+seed+v.y*5.)+.019*sin(11.*a+v.y*18.);
        float band=.5+.5*sin(26.*y+2.*sin(7.*y+seed));
        float vein=pow(.5+.5*cos(52.*y),12.);
        float diff=dot(n,normalize(vec3(.64,.74,.36)));
        float rim=1.-max(n.z,0.);
        float t=clamp(.42+.51*diff+.12*band+.047*sin(a*17.+v.y*9.),0.,1.);
        vec3 col=mix(dark,flesh,smoothstep(.03,.81,t));
        col=mix(col,sun,.78*smoothstep(.53,1.,t)+.09*vein);
        vec2 st=vec2(a*9.,v.y*29.);
        vec2 id=floor(st);
        float f=hash(id);
        float d=length(fract(st)-.25-.5*vec2(hash(id+4.),hash(id-3.)));
        col+=sun*(1.-smoothstep(.046,.13,d))*step(.63,f)*(.33+t);
        col+=vec3(.95,.83,.5)*pow(max(0.,dot(n,normalize(vec3(.39,.54,.8)))),49.);
        col+=mix(vec3(.12,1.,.75),vec3(1.,.52,.24),.5+.5*n.x)*pow(rim,2.4);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  })
}

function stars(parent,layer) {
  const rand = randomSource(91+layer)
  const positions = [], colors = []
  for(let i=0;i<900;i++) {
    positions.push(rand(),rand(),0)
    const col = new THREE.Color([ivory,mint,peach,'#b3bbff'][i%4])
    colors.push(...col.multiplyScalar(.28+.7*rand()).toArray())
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  const mat = new THREE.ShaderMaterial({
    vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    uniforms:{offset:{value:new THREE.Vector2()},radius:{value:1}},
    vertexShader:`
      uniform vec2 offset;
      uniform float radius;
      varying vec3 tint;
      void main(){
        tint=color;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(fract(position.xy+offset)-.5,0.,1.);
        gl_PointSize=radius*(.23+.77*fract(position.x*71.));
      }`,
    fragmentShader:`
      varying vec3 tint;
      void main(){
        vec2 p=abs(gl_PointCoord-.5)*2.;
        float f=max(0.,1.-length(p));
        gl_FragColor=vec4(tint,f*f+.55*f*exp(-48.*p.x*p.y));
        #include <colorspace_fragment>
      }`
  })
  const field = new THREE.Points(geo,mat)
  field.frustumCulled = false
  parent.add(field)
  return field
}

function forecast(leg,points) {
  const last = points.at(-1), goal = leg.goal
  const success = last && hypot(last.x-goal.x,last.y-goal.y)<=goal.r
  let pass = Infinity, hit = false
  const contacts = []
  const ghosts = leg.moons.map(m=>{
    let best = Infinity, ghost, touching = false
    for(let i=0;i<points.length;i++) {
      const q = points[i], p = moonAt(m,q.t)
      const d = hypot(q.x-p.x,q.y-p.y)
      if(d<best) {
        best = d
        ghost = {...p,t:q.t,point:q}
      }
      if(d<=m.r && !touching) contacts.push(q)
      touching = d<=m.r
    }
    if(touching && !success) hit = true
    if(ghost && best<=2.8*m.r) pass = min(pass,ghost.t)
    return ghost
  })
  return {success,pass,ghosts,contacts,hit}
}

function circle(c,p,r,color,width) {
  c.beginPath()
  c.arc(p.x,p.y,r,0,tau)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function route(c,points,color,width) {
  c.beginPath()
  for(const p of points) c.lineTo(p.x,p.y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}

function guide(c,points,pred,px) {
  const end = points.at(-1)
  const exit = pred.success?mint:pred.hit?'#ff526c':peach
  const split = points.findIndex(q=>q.t>=min(pred.pass,end.t-.68))
  const dash = max(.58,px*8)
  c.setLineDash([dash,.69*dash])
  route(c,points,'#131430a8',px*5.6)
  route(c,points.slice(0,split+1),ivory,px*3)
  let length=0
  for(let i=1;i<=split;i++) length+=hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y)
  c.lineDashOffset = length
  c.globalAlpha=.83
  route(c,points.slice(split),exit,px*2.7)
  c.globalAlpha=1
  c.lineDashOffset = 0
  c.setLineDash([])
  for(const q of pred.contacts) {
    const crash = pred.hit && q.t>=end.t-.02
    const r = max(.45,px*7)
    halo(c,q.x,q.y,r*3,crash?'#ff2646':honey)
    if(crash) {
      for(const s of [-1,1]) stroke(c,`M${q.x-r} ${q.y-r*s}l${2*r} ${2*r*s}`,ivory,px*3)
    } else circle(c,q,r,honey,px*3)
  }
  if(!pred.hit) circle(c,end,px*5,exit,px*2)
}

function currents(c,leg,t,center) {
  for(const f of leg.flows) {
    c.save()
    c.translate(f.nx*f.center,f.ny*f.center)
    c.rotate(Math.atan2(f.ny,f.nx))
    c.fillStyle = gradient(c.createLinearGradient(-f.width,0,f.width,0),'#ffc26300','#ff9d4c38','#ffc26300')
    c.fillRect(-f.width,-300,2*f.width,600)
    const mid = center.y*f.nx-center.x*f.ny
    for(let i=-6;i<=6;i++) {
      const x = f.width*i/6
      const drift = t*f.strength*(1-i*i/39)*2
      const bend = y=>x+.6*sin(.25*(y-drift)+i)
      c.beginPath()
      for(let y=mid-110;y<=mid+110;y++) c.lineTo(bend(y),y)
      c.lineWidth = .08
      c.strokeStyle = '#ffc97259'
      c.stroke()
      for(let j=-10;j<=10;j++) {
        const y = 11*j+drift%11+i*3+11*Math.floor(mid/11)
        const h = Math.sign(f.strength)*.56
        stroke(c,`M${bend(y)-.34} ${y-h}l.34 ${h} .34 ${-h}`,'#ffde8aaf',.12)
      }
    }
    c.restore()
  }
}

function comet(c,trail,state,px,bloom,t,nozzle) {
  if(trail.length<2) return
  const color = state.weave?honey:mint
  route(c,trail,color+'48',max(.13,2*px))
  if(bloom) {
    route(c,trail,color,max(.18,3*px))
    let prev = trail[0], side = 1
    for(const q of trail) {
      if(hypot(q.x-prev.x,q.y-prev.y)<2) continue
      side *= -1
      petal(c,q.x,q.y,Math.atan2(q.y-prev.y,q.x-prev.x)+side*.7,.35,1.28,'#158b78',color)
      prev = q
    }
  }
  if(state.status!=='flying') return
  const jet = state.events.some(e=>e.type==='jet' && state.t-e.t<.48)
  const flash=state.events.some(e=>e.type==='assist' && state.t-e.t<.62)
  const thrust=clamp(hypot(state.vx,state.vy)/12,.45,1.6)
  const plume = jet?peach:flash?ivory:mint
  halo(c,nozzle.x,nozzle.y,px*(jet?48:30),plume)
  // Blend the smoke into the turbine without moving the recorded orbit.
  const exhaust = p=>{
    const weight = max(0,1-(state.t-p.t)/.86)**2
    return {x:p.x+(nozzle.x-state.x)*weight,y:p.y+(nozzle.y-state.y)*weight}
  }
  for(let i=trail.length-1;i>0;i--) {
    const f = 1-(state.t-trail[i].t)/(.72+.65*thrust)
    if(f<0) break
    const p=exhaust(trail[i-1]), q=exhaust(trail[i])
    const w = f*f*max(.64,px*9)*thrust*(jet?1.8:flash?2:1)
    route(c,[p,q],plume+'48',w*2.6)
    route(c,[p,q],plume,w)
    route(c,[p,q],ivory,.4*w)
    const d = (1-f)*1.5
    oval(c,q.x+d*sin(i*73),q.y+d*cos(i*43+t),f*.14,f*.14,ivory)
  }
}

function releaseTree(root) {
  const resources = new Set()
  root.traverse(o=>{
    if(o.isInstancedMesh) resources.add(o)
    if(o.geometry) resources.add(o.geometry)
    if(o.material) {
      resources.add(o.material)
      if(o.material.map) resources.add(o.material.map)
    }
  })
  resources.forEach(o=>o.dispose())
  root.clear()
}

function threeStage(canvas) {
  const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:false})
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,240)
  camera.position.z = 100
  scene.background = new THREE.Color('#090d2c')
  scene.add(new THREE.HemisphereLight(mint,'#58477c',1.45))
  const sun = new THREE.DirectionalLight(peach,2.1)
  sun.position.set(6,8,7)
  scene.add(sun)
  const pilot = createPilot()
  const turbine = pilot.group.getObjectByName('Turbine')
  const nozzle = new THREE.Vector3()
  const garden = new THREE.Group()
  scene.add(pilot.group,garden)
  const fields = [0,1,2].map(i=>stars(scene,i))
  const drift = driftLayer(scene)

  function panel(parent,c,z,order) {
    const map = new THREE.CanvasTexture(c.canvas)
    map.colorSpace = THREE.SRGBColorSpace
    const material = new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false})
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(),material)
    mesh.position.z = z
    mesh.renderOrder = order
    parent.add(mesh)
    return mesh
  }
  function paint(z,size,draw,res=512) {
    const c = surface(res)
    c.translate(res/2,res/2)
    c.scale(res/size,res/size)
    const mesh = panel(garden,c,z,z)
    mesh.scale.setScalar(size)
    draw(c)
    return mesh
  }
  const ink = surface(1)
  const effects = panel(scene,ink,13,.5)
  effects.material.map.generateMipmaps = false
  effects.material.map.minFilter = THREE.LinearFilter
  let backdrop, pod, flower, fruits, palette
  function plant(index) {
    releaseTree(garden)
    palette = palettes[index]
    const c = surface(1024)
    sky(c,palette,index)
    backdrop = panel(garden,c,-90,-90)
    fields.forEach((field,i)=>field.renderOrder=-75+i)
    pod = paint(0,5.4,c=>cradle(c))
    flower = [false,true].map((front,i)=>paint(-19+i*4,5,c=>blossom(c,palette,front),768))
    fruits = [0,1].map(i=>{
      const body = new THREE.Mesh(new THREE.SphereGeometry(1,64,40),rind(palette,index+i))
      garden.add(body)
      const stem = paint(-1,3.8,c=>crown(c,palette,index===0))
      const aura = paint(-10,4,c=>halo(c,0,0,2,palette[4],.88))
      return {body,stem,aura}
    })
  }
  return {renderer,scene,camera,fields,drift,pilot,turbine,nozzle,effects,ink,plant,
    get objects(){return {backdrop,pod,flower,fruits}}}
}

export function createStage(canvas) {
  const gpu=THREE && canvas.getContext("webgl2",{antialias:true,alpha:false}) ? threeStage(canvas) : null
  const ink=gpu?gpu.ink:canvas.getContext('2d')
  const center=gpu?gpu.camera.position:{x:0,y:0}
  const nozzle=gpu?gpu.nozzle:{x:0,y:0}
  let palette,skyMap,previousPath,prediction
  let width=1,height=1,scale=1,span=1,previousTime,courseKey,theme
  let trail=[],old=[],bursts=[],seen=0,lastTick=0,previousPhase

  function project(x,y) {
    return {x:width/2+(x-center.x)*scale,y:height/2-(y-center.y)*scale}
  }
  function render({leg,state:s,time,charge=0,steer=0,angle=0,preview=[],phase,reduced,ring,pulse}) {
    const key = [leg.course,leg.hop,leg.branch,leg.goal.x,leg.goal.y].join('/')
    const reset = key!==courseKey
    courseKey = key
    if(theme!==Math.floor(leg.course/6)) {
      theme = Math.floor(leg.course/6)
      palette=palettes[theme]
      if(gpu) gpu.plant(theme)
      else {
        skyMap=surface(1024)
        sky(skyMap,palette,theme)
      }
    }
    const dt = clamp(time-(previousTime??time),0,.1)
    previousTime = time
    const t = reduced?0:time
    const aim = phase==='aim'||phase==='title'
    const bloom = phase==='bloom', miss = phase==='miss'
    const speed = aim?0:hypot(s.vx,s.vy)
    const a = angle*PI/180
    const goal = leg.goal
    if(reset || s.ticks<lastTick || (aim && previousPhase && !['aim','title'].includes(previousPhase))) {
      if(reset) old=[]
      else if(previousPhase==='miss') old=trail
      trail=[]
      bursts=[]
      seen=0
    }
    previousPhase=phase
    lastTick=s.ticks
    if(!aim && trail.at(-1)?.t!==s.t) trail.push({x:s.x,y:s.y,t:s.t})
    if(miss) old=trail
    while(!aim && seen<s.events.length) {
      const e = s.events[seen++]
      const tint = {harvest:e.points?honey:null,assist:mint,pollen:honey,bounce:peach,weave:honey,bloom:palette[6],miss:'#ff526c'}[e.type]
      if(tint) bursts.push({x:s.x,y:s.y,start:time,tint,big:e.type==='bloom'||e.type==='weave'})
    }
    width=max(1,canvas.clientWidth)
    height=max(1,canvas.clientHeight)
    const ratio = min(window.devicePixelRatio||1,2,Math.sqrt(920000/(width*height)),2048/max(width,height))
    const w=max(1,Math.floor(width*ratio)), h=max(1,Math.floor(height*ratio))
    if(ink.canvas.width!==w || ink.canvas.height!==h) {
      gpu?.renderer.setSize(w,h,false)
      ink.canvas.width=w
      ink.canvas.height=h
      gpu?.effects.material.map.dispose()
    }

    // Frame the first encounter at rest. Follow velocity through turns with
    // separate damping for framing and dolly, including the return on retry.
    const aspect = width/height
    const near = moonAt(leg.moons[0],0)
    const resting = max(50,near.x+leg.moons[0].r+14, min(98,aspect*39))
    const moving = max(32,aspect*28)+min(18,speed)*.82
    const target = aim?resting:bloom?max(28,aspect*24):moving
    const k = reset?1:1-Math.exp(-dt*(aim?7:4.4))
    span = lerp(span,target,reset?1:1-Math.exp(-dt*2.7))
    const viewH = span/aspect
    const look = reduced ? .55 : 1
    const x = aim?min(span*.33,near.x*.64)+cos(a)*1.6:
      bloom?lerp(s.x,goal.x,.45):s.x+clamp(s.vx*1.04,-span*.22,span*.22)*look
    const y = aim?clamp(near.y*.26+sin(a)*6,-viewH*.22,viewH*.22):
      bloom?lerp(s.y,goal.y,.45):s.y+clamp(s.vy*.84,-viewH*.22,viewH*.22)*look
    center.x=lerp(center.x,x,k)
    center.y=lerp(center.y,y,k)
    scale=width/span
    const px=1/scale
    const unit = clamp(min(width,height)*.079,33,78)*px
    if(gpu){
      const {camera,fields,drift,pilot,turbine,effects}=gpu
      const {backdrop,pod,flower}=gpu.objects
      Object.assign(camera,{left:-span/2,right:span/2,top:viewH/2,bottom:-viewH/2})
      camera.updateProjectionMatrix()
      backdrop.position.set(center.x*.96-2*sin(t*.06),center.y*.96,-90)
      backdrop.scale.set(span*1.48+22,viewH*1.39+22,1)
      drift(center,span,viewH,t)
      fields.forEach((f,i)=>{
        const depth=[.09,.24,.52][i]
        f.position.set(center.x,center.y,-70+15*i)
        f.scale.set(span,viewH,1)
        f.material.uniforms.offset.value.set((-depth*center.x-t*.13*i)/span,(-depth*center.y+t*.09*i)/viewH)
        f.material.uniforms.radius.value=(2+i*i*2)*ratio
      })
  
  
      pilot.group.position.set(aim?0:s.x,aim?0:s.y,16+unit)
      pilot.group.scale.setScalar(unit)
      pilot.group.rotation.z=aim?a*.14:clamp(s.vy*.024,-.36,.36)
      pilot.animate(t,{speed:min(1,speed/15),charge:aim?charge:0,steer,
        celebrate:bloom?1:0,hurt:miss||s.events.some(e=>e.type==='bounce'&&s.t-e.t<.26)?1:0})
      turbine.localToWorld(nozzle.set(0,0,.17))
      pod.scale.setScalar(5.4*unit)
      flower.forEach((m,i)=>{
        m.position.set(goal.x,goal.y,-19+4*i)
        m.rotation.z=(i?-1:1)*(.08*t+.2)
        m.scale.setScalar(5*goal.r*(bloom?1.13:1+.018*sin(2*t)))
      })
      effects.position.set(center.x,center.y,13)
      effects.scale.set(span,viewH,1)
    }else{
      nozzle.x=s.x-unit*.78
      nozzle.y=s.y-unit*.3
    }
    const c=ink
    c.resetTransform()
    c.clearRect(0,0,w,h)
    c.translate(w/2,h/2)
    c.scale(w/span,-h/viewH)
    c.translate(-center.x,-center.y)
    c.lineCap=c.lineJoin='round'
    if(!gpu){
      c.save()
      c.translate(center.x,center.y)
      c.scale(1,-1)
      c.drawImage(skyMap.canvas,-span*.7-center.x*.025,-viewH*.7+center.y*.025,span*1.4,viewH*1.4)
      c.restore()
      c.save()
      c.translate(goal.x,goal.y)
      c.scale(goal.r,-goal.r)
      c.rotate(t*.08)
      blossom(c,palette,false)
      blossom(c,palette,true)
      c.restore()
    }
    const rush=reduced?0:clamp((speed-8)/8,0,1)
    // Near lights stretch along the velocity vector as the camera accelerates.
    if(!gpu || !reduced){
      const wrap=n=>n-Math.floor(n)-.5
      for(let i=0;i<(gpu?32:132);i++){
        const depth=i<32?1.32:.16+.12*(i%4)
        const x=center.x+span*wrap(i*.618-depth*center.x/span)
        const y=center.y+viewH*wrap(i*.414-depth*center.y/viewH)
        const length=rush*depth*.07
        route(c,[{x,y},{x:x+px+length*s.vx,y:y+length*s.vy}],i%2?'#ffcd5370':'#79ffdd80',px*(depth+1))
      }
    }
    currents(c,leg,t,center)
    circle(c,goal,goal.r,ivory,px*2)
    if(aim && preview!==previousPath){
      previousPath=preview
      prediction=forecast(leg,preview)
    }
    const pred=aim?prediction:null
    for(let i=0;i<2;i++){
      const m=leg.moons[i]
      const fruit=gpu?.objects.fruits[i]
      if(fruit) fruit.body.visible=fruit.stem.visible=fruit.aura.visible=!!m
      if(!m) continue
      const p=moonAt(m,aim?0:s.t)
      if(fruit){
        const {body,stem,aura}=fruit
        body.position.set(p.x,p.y,0)
        body.rotation.set(.14,.08*t+i,.19*sin(i+theme+.5))
        body.scale.setScalar(m.r)
        stem.position.set(p.x,p.y,-1)
        stem.rotation.z=.24*sin(i*7+theme+1)+.04*sin(t)
        stem.scale.setScalar(3.8*m.r)
        aura.position.set(p.x,p.y,-10)
        aura.scale.setScalar(4*m.r)
      }else{
        c.save()
        c.translate(p.x,p.y)
        c.scale(m.r,-m.r)
        halo(c,0,0,2,palette[4],.8)
        crown(c,palette,!theme)
        oval(c,0,0,1,1,gradient(c.createRadialGradient(-.36,-.45,.04,0,0,1),palette[5],palette[4],palette[3]))
        for(let j=0;j<68;j++){
          const a=j*2.4+t*.12, r=Math.sqrt(j/70)
          oval(c,cos(a)*r,sin(a)*r,.014,.026,ivory+'55',a)
        }
        c.restore()
      }
      circle(c,p,m.r,'#cbfff3bb',px*1.6)
      for(let j=0;j<4;j++) {
        const f=(j/4+t*m.mu/m.r*.002)%1
        c.globalAlpha=(1-f)*.39
        circle(c,p,m.r*(1.04+f*1.76),mint,px*(m.mu/m.r/34))
      }
      c.globalAlpha=1
      if(pred) {
        const ghost=pred.ghosts[i]
        const orbit=Array.from({length:25},(_,j)=>moonAt(m,ghost.t*j/24))
        route(c,orbit,'#10234499',px*5)
        route(c,orbit,mint,px*2)
        const marker=moonAt(m,ghost.t*(reduced?1:t*.42%1))
        oval(c,marker.x,marker.y,px*4,px*4,ivory)
        route(c,[ghost,ghost.point],mint+'a0',px*1.6)
        circle(c,ghost.point,px*6,mint,px*2)
        c.setLineDash([px*5,px*5])
        circle(c,pred.ghosts[i],m.r,'#b4faffb8',1.6*px)
        c.setLineDash([])
      }
    }
    if(old.length && !miss) route(c,old,'#ff917d77',px*2)
    if(pred) guide(c,preview,pred,px)
    if(!aim) comet(c,trail,s,px,bloom,t,nozzle)
    if(aim && charge>0) halo(c,nozzle.x,nozzle.y,unit*1.3,mint,charge*.78)
    leg.pollen.forEach((p,i)=>{
      if(s.collected.includes(i)) return
      const r=max(p.r,px*5)
      halo(c,p.x,p.y,4*r,'#ffaf11')
      for(let j=0;j<6;j++) {
        const b=t+j*tau/6
        oval(c,p.x+r*cos(b),p.y+r*sin(b),r*.38,r*.2,honey,b)
      }
      oval(c,p.x,p.y,r*.7,r*.7,ivory)
    })
    bursts=bursts.filter(e=>time-e.start<1.2)
    for(const e of bursts) {
      const f=clamp((time-e.start)/1.2,0,1)
      c.globalAlpha=1-f
      const radius = (e.big?12:5)*(reduced?.4:1)*Math.sqrt(f)
      circle(c,e,radius,e.tint,px*2)
      for(let i=0;i<(e.big?72:22);i++) {
        const b=i*2.4, r=radius*(.75+.25*cos(i*71))
        oval(c,e.x+r*cos(b),e.y+r*sin(b),.34,.12,i%3?e.tint:ivory,b)
      }
      c.globalAlpha=1
    }
    // Point along the actual change in velocity, independent of the pilot's pose.
    if(phase==='flying' && pulse && s.t-pulse.t<.62){
      const f=(s.t-pulse.t)/.62
      const tip=unit*(1.55+(reduced?0:.65*Math.sqrt(f)))
      c.save()
      c.translate(s.x,s.y)
      c.rotate(pulse.angle)
      c.globalAlpha=1-f*f
      const arrow=[{x:tip-unit*.35,y:unit*.29},{x:tip,y:0},{x:tip-unit*.35,y:-unit*.29}]
      const shaft=[{x:unit*.98,y:0},{x:tip,y:0}]
      c.lineJoin=c.lineCap='round'
      for(const path of [shaft,arrow]){
        route(c,path,'#081837aa',px*10)
        route(c,path,'#38f4ff',px*7)
        route(c,path,ivory,px*3)
      }
      c.restore()
    }
    if(ring){
      const r=unit*(1.46+(reduced?0:Math.abs(ring.lead)*.8))
      circle(c,s,r,'#ff912a66',px*10)
      circle(c,s,r,honey,px*(Math.abs(ring.lead)<.16?8:4))
      circle(c,s,r,ivory,px*1.4)
      for(let i=0;i<8;i++){
        const a=i*tau/8+t
        oval(c,s.x+r*cos(a),s.y+r*sin(a),px*6,px*3,ivory,a)
      }
    }
    if(gpu){
      gpu.effects.material.map.needsUpdate=true
      gpu.renderer.render(gpu.scene,gpu.camera)
    }else{
      c.save()
      c.translate(s.x,s.y)
      c.scale(unit,-unit)
      if(aim) cradle(c)
      c.rotate(aim?-a*.25:clamp(-s.vy*.035,-.52,.52))
      const portrait=document.querySelector('.system img')
      if(portrait.naturalWidth) c.drawImage(portrait,-1.23,-1.23,2.46,2.46)
      else oval(c,0,0,.8,.8,honey)
      c.restore()
    }
  }
  function dispose() {
    if(gpu) releaseTree(gpu.scene)
    gpu?.renderer.dispose()
  }
  return {render,dispose,project}
}
