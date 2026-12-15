import * as THREE from 'three'
import { moonAt } from './physics.mjs'
import { makeLeg } from './courses.mjs'
import { createPilot } from './pilot.mjs'

const {sin, cos, PI, hypot} = Math
const tau = PI*2
const clamp = (x, a=0, b=1) => Math.min(b, Math.max(a,x))
const mint = 0x65ffdc, peach = 0xffaa83, coral = 0xff5264, ivory = 0xfff6d4
// Twilight, nebula, aurora, rind, flesh, corolla
const gardens = [
  [0x100d2e,0x793f99,0x15939d,0x5523af,0xff679d,0xff795a],
  [0x180d30,0xaf366d,0x5367ce,0x98164f,0xff9749,0x6cebd6],
  [0x04172b,0x135a89,0x16b69a,0x035677,0x91f680,0xff9881],
  [0x1e0e32,0x993c99,0xed7556,0x63308b,0xff916d,0xff87d3],
  [0x0b0b27,0x4432aa,0xe34967,0x272085,0x49cfff,0xffb54b]
]
function random(seed) {
  return () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
}
function add(parent,obj,x=0,y=0,z=0) {
  parent.add(obj)
  obj.position.set(x,y,z)
  return obj
}
function group(parent,...xyz) {
  return add(parent,new THREE.Group(),...xyz)
}
function mesh(parent,geo,mat,...xyz) {
  return add(parent,new THREE.Mesh(geo,mat),...xyz)
}
function ink(color,opacity=1) {
  return new THREE.MeshBasicMaterial({color,transparent:true,opacity,depthWrite:false,side:THREE.DoubleSide})
}
function ring(parent,r,w,color,opacity=1,z=0) {
  return mesh(parent,new THREE.RingGeometry(r-w,r,100),ink(color,opacity),0,0,z)
}
function texture(size,paint) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  paint(canvas.getContext('2d'),size)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}
function softLight(parent,map,color,size,opacity,z=0) {
  const s = add(parent,new THREE.Sprite(new THREE.SpriteMaterial({
    map,color,opacity,blending:THREE.AdditiveBlending,depthWrite:false
  })),0,0,z)
  s.scale.setScalar(size)
  return s
}

// Paint a turbulent stellar nursery once per garden. Layered noise bends the
// filaments around a dark dust lane, leaving open space along the flight plane.
function sky(map,palette,index) {
  const c = map.image.getContext('2d'), n = map.image.width
  const rand = random(731+index)
  const lattice = Float32Array.from({length:65536},rand)
  const value = (x,y) => lattice[(x&255)+256*(y&255)]
  function noise(x,y) {
    const i=Math.floor(x), j=Math.floor(y)
    let u=x-i,v=y-j
    u*=u*(3-2*u)
    v*=v*(3-2*v)
    return (1-v)*((1-u)*value(i,j)+u*value(i+1,j))+
      v*((1-u)*value(i,j+1)+u*value(i+1,j+1))
  }
  const pixels=c.createImageData(n,n)
  const [base,a,b]=palette.map(h=>[h>>16,h>>8&255,h&255])
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const u=x/n,v=y/n
    let f=0
    for(let k=1;k<=64;k*=2) f+=(noise(5*k*u,9*k*v)-.5)/k**.75
    const d=v-.53+.21*sin(u*5+index*2)+.18*f
    const veil=Math.exp(-10*Math.abs(d))*(.55+.45*f)
    const ribbon=Math.exp(-22*Math.abs(d-.115))*(.56-.55*f)
    const dust=rand()*4
    for(let i=0;i<3;i++) pixels.data[4*(y*n+x)+i]=base[i]+a[i]*veil+b[i]*ribbon+dust
    pixels.data[4*(y*n+x)+3]=255
  }
  c.putImageData(pixels,0,0)
  c.scale(n,n)
  // Remote eclipsed satellite, fine inclined dust rings and a thin sunrise.
  c.save()
  c.translate(index%2?.33:.69,.302)
  c.rotate(-.27)
  const halo=c.createRadialGradient(.042,-.052,0,.042,-.052,.17)
  halo.addColorStop(0,'#ffd9a8')
  halo.addColorStop(.14,'#ff977577')
  halo.addColorStop(1,'#ff767000')
  c.fillStyle=halo
  c.fillRect(-.2,-.25,.45,.45)
  function belt(from,to) {
    for(let i=0;i<25;i++){
      c.beginPath()
      c.ellipse(0,0,.094+i*.002,.014+i*.0003,0,from,to)
      c.lineWidth=.0007
      c.strokeStyle='rgba(255,201,175,'+rand()*.32+')'
      c.stroke()
    }
  }
  belt(PI,tau)
  const shade=c.createRadialGradient(-.018,.027,.02,-.008,.01,.081)
  shade.addColorStop(0,'#100e2d')
  shade.addColorStop(.76,'#32204c')
  shade.addColorStop(.94,'#945477')
  shade.addColorStop(1,'#ffcc9a')
  c.fillStyle=shade
  c.beginPath()
  c.arc(0,0,.067,0,tau)
  c.fill()
  belt(0,PI)
  c.restore()
  c.resetTransform()
  map.needsUpdate=true
}

function starLayer(parent,map,count,depth,size,seed) {
  const rand=random(seed), g=new THREE.BufferGeometry(), p=[], colors=[]
  for(let i=0;i<count;i++){
    p.push(rand()-.5,rand()-.5,rand()*.01)
    const tint=new THREE.Color([ivory,mint,peach,0xaabaff][i%4])
    colors.push(...tint.multiplyScalar(.23+rand()*.76).toArray())
  }
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3))
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  return add(parent,new THREE.Points(g,new THREE.PointsMaterial({
    vertexColors:true,map,size,sizeAttenuation:false,transparent:true,
    depthWrite:false,blending:THREE.AdditiveBlending
  })),0,0,depth)
}

// Batch sculpted, folded petals in radial whorls. The raised veins and
// curled tips share one indexed surface per whorl.
function petals(parent,count,length,width,curl,base,tip,z,arc=tau) {
  const p=[],colors=[],indices=[]
  for(let k=0;k<count;k++){
    const angle=(k-(count-1)/2)*arc/count
    const len=length*(1+.07*cos(k*17))
    const offset=p.length/3
    for(let j=0;j<=16;j++) for(let i=0;i<=10;i++){
      const t=j/16,u=i/5-1
      const x=len*(t-.21*t**5*Math.abs(curl)),y=width*u*sin(PI*t)**.68+.12*t*t
      p.push(x*cos(angle)-y*sin(angle),x*sin(angle)+y*cos(angle),
        curl*(.65*sin(t*PI)-.45*t**4)+.18*u*u+.035*cos(u*PI*3)+.025*k)
      const tint=new THREE.Color(base).lerp(new THREE.Color(tip),t**1.6)
      if(i===5||i===0||i===10) tint.lerp(new THREE.Color(ivory),.27)
      colors.push(...tint.toArray())
      const a=offset+j*11+i
      if(i<10&&j<16) indices.push(a,a+11,a+1,a+1,a+11,a+12)
    }
  }
  const geo=new THREE.BufferGeometry()
  geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3))
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mat=new THREE.MeshPhongMaterial({vertexColors:true,transparent:true,
    opacity:.81,depthWrite:false,side:THREE.DoubleSide,shininess:27,specular:0x423444})
  mat.forceSinglePass=true
  return mesh(parent,geo,mat,0,0,z)
}
function vine(parent,points,r,color) {
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)))
  return mesh(parent,new THREE.TubeGeometry(curve,32,r,6,false),ink(color))
}
function beads(parent,count,place) {
  const obj=add(parent,new THREE.InstancedMesh(new THREE.SphereGeometry(1,8,6),ink(0xffffff),count))
  const temp=new THREE.Object3D()
  for(let i=0;i<count;i++){
    const [x,y,z,r,color]=place(i)
    temp.position.set(x,y,z)
    temp.scale.setScalar(r)
    temp.updateMatrix()
    obj.setMatrixAt(i,temp.matrix)
    obj.setColorAt(i,new THREE.Color(color))
  }
  return obj
}

function blossom(parent,glow,goal,pal,active) {
  const root=group(parent,goal.x,goal.y,-5)
  root.scale.setScalar(goal.r)
  const tone=active?pal[5]:0x785b98
  softLight(root,glow,tone,8,active?.88:.2,-1)
  const leaves=petals(root,8,2.52,.39,1.3,0x073f50,mint,-.84)
  leaves.rotation.z=.36
  const outer=petals(root,12,2.26,.45,-.79,tone,0xffdec0,-.48)
  const inner=petals(root,9,1.55,.37,.7,0xffb328,tone,-.1)
  const throat=mesh(root,new THREE.CircleGeometry(1,80),ink(active?0x83234e:0x312848,.89),0,0,.61)
  ring(root,1,.047,goal.maxSpeed===Infinity?mint:peach,1,.64)
  softLight(root,glow,0xffaf39,3,1,.7)
  const filaments=group(root,0,0,.8)
  const ends=[]
  for(let i=0;i<12;i++){
    const a=i*tau/12,r=.66+.13*sin(i*7)
    const pt=(d,b,z)=>[d*cos(b),d*sin(b),z]
    const end=pt(r,a+.3,.23)
    vine(filaments,[pt(.21,a,0),pt(.48,a+.09,.12),end],.012,0xffca65)
    ends.push([...end,.071,ivory])
  }
  beads(filaments,ends.length,i=>ends[i])
  softLight(root,glow,ivory,1.32,1,1.2)
  if(!active) root.traverse(o=>{if(o.material)o.material.opacity*=.32})
  return (time,open)=>{
    outer.rotation.z=.2+.08*sin(time*.45)
    inner.rotation.z=-.11*time
    filaments.rotation.z=.15*time
    outer.scale.setScalar(1+open*.34)
    inner.scale.setScalar(1+open*.52)
    throat.material.opacity=(active?.89:.28)*(1-open)
  }
}

function fruit(parent,glow,m,pal,index) {
  const root=group(parent,0,0,-12)
  root.scale.setScalar(m.r)
  const skin=new THREE.ShaderMaterial({
    uniforms:{
      plum:{value:new THREE.Color(index?pal[1]:pal[3])},
      pulp:{value:new THREE.Color(index?pal[2]:pal[4])},
      clock:{value:0}
    },
    vertexShader:`
      varying vec3 v;
      void main(){
        v=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 v;
      uniform vec3 plum,pulp;
      uniform float clock;
      void main(){
        vec3 n=normalize(v);
        float a=atan(n.x,n.z)+clock*.08;
        float y=n.y+.09*sin(5.*a+4.*n.y)+.04*sin(11.*a-n.y*7.);
        float folds=.5+.5*cos(9.*a+2.*y);
        float veins=sin(31.*y+3.*sin(a*9.))*.5+.5;
        float light=dot(n,normalize(vec3(-.6,.8,.42)));
        vec3 c=mix(plum*.23,plum,.46+.43*light+.11*folds);
        c=mix(c,pulp,clamp(.19+.34*light+.16*folds+.12*veins+.13*sin(y*9.),0.,1.));
        c+=pulp*.55*pow(veins,8.)*(.5+.5*sin(a*12.+y));
        vec2 cell=vec2(34.*a,47.*n.y);
        float seed=fract(sin(dot(floor(cell),vec2(43.2,17.6)))*4573.13);
        c+=vec3(1.,.72,.24)*smoothstep(.77,1.,seed)*(1.-smoothstep(.02,.23,length(fract(cell)-.5)));
        float rim=pow(1.-max(0.,n.z),2.);
        c+=mix(vec3(.12,1.,.87),vec3(1.,.43,.25),.5+.5*n.x)*rim*1.65;
        c+=vec3(1.,.82,.64)*pow(max(0.,dot(n,normalize(vec3(-.48,.57,.74)))),68.)*.84;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  })
  mesh(root,new THREE.SphereGeometry(1,64,40),skin)
  softLight(root,glow,pal[4],4.7,.85,-.2)
  const edge=ring(root,1.015,.035,coral,.97,1.02)
  const crown=group(root,-.18,.92,.44)
  crown.rotation.z=1.84
  vine(crown,[[0,0,0],[.26,0,.03],[.46,-.18,.04],[.52,-.1,.04]],.036,0xe89c5d)
  petals(crown,5,.65,.14,.56,0x066059,mint,.05,3.8)
  const rand=random(72+index)
  const dust=beads(root,80,()=>{
    const a=rand()*tau,d=.88*rand()**.5
    return [d*cos(a),d*sin(a),1.04,.004+rand()**4*.019,rand()<.5?ivory:peach]
  })
  if(m.air){
    const r=m.air/m.r
    mesh(root,new THREE.CircleGeometry(r,80),ink(mint,.105),0,0,-.8)
    ring(root,r,.018,mint,.68,-.6)
    for(let i=1;i<=5;i++) ring(root,r-i*.048,.033,mint,.14/i,-.6)
  }
  const ghost=group(parent,0,0,-2)
  const future=ring(ghost,m.r,.22,mint,.88)
  const track=beads(ghost,12,()=>[0,0,0,.15,mint])
  track.frustumCulled=false
  const dot=new THREE.Object3D()
  let previousNear
  return (s,time,near)=>{
    const pos=moonAt(m,s.t)
    root.position.set(pos.x,pos.y,-12)
    skin.uniforms.clock.value=time
    dust.rotation.z=time*.044
    ghost.visible=!!near && hypot(pos.x-near.x,pos.y-near.y)>.4
    if(near&&previousNear!==near){
      previousNear=near
      for(let i=0;i<12;i++){
        const point=moonAt(m,near.t*(i+1)/13)
        dot.position.set(point.x-near.x,point.y-near.y,0)
        dot.scale.setScalar(.08+.015*i)
        dot.updateMatrix()
        track.setMatrixAt(i,dot.matrix)
      }
      track.instanceMatrix.needsUpdate=true
      ghost.position.set(near.x,near.y,-2)
      future.material.color.set(near.gap<.15?coral:mint)
    }
    const gap=hypot(pos.x-s.x,pos.y-s.y)-m.r
    edge.material.opacity=gap<2?1:.8
    return clamp(1-gap/8)
  }
}

function cradle(parent,glow) {
  const pod=group(parent,0,0,-4)
  const spring=group(pod)
  const turns=[]
  for(let i=0;i<80;i++) turns.push([-3+i*.024,.35*sin(i*.36),.35*cos(i*.36)])
  vine(spring,turns,.07,0xffc257)
  vine(pod,[[-5,-1,0],[-4,-1.2,0],[-3,0,0],[-2.65,.17,0]],.13,0x259c88)
  const shell=group(pod,-1.45)
  petals(shell,5,2.4,.51,1.12,0x046264,mint,0,3.74)
  petals(shell,4,1.96,.4,.75,0xb85237,peach,.32,3.4)
  const fire=softLight(pod,glow,peach,6,.45,1)
  return (scale,angle,charge,t)=>{
    pod.scale.setScalar(scale)
    pod.rotation.z=angle*PI/180
    shell.scale.set(1+.22*charge,1-.34*charge+.32*clamp(t*5),1)
    spring.scale.x=1-.2*charge
    spring.position.x=-.6*charge
    fire.material.opacity=.43+.53*charge
  }
}

// The preview follows arc length, including sharp turns at glancing impacts.
function guide(parent) {
  const path=add(parent,new THREE.InstancedMesh(new THREE.PlaneGeometry(),
    ink(ivory),800),0,0,2)
  path.material.color.set(0xffffff)
  path.frustumCulled=false
  const mark=ring(parent,1,.25,coral,1,2.1)
  const temp=new THREE.Object3D(), color=new THREE.Color()
  let cached,spacing,positions
  return (points,leg,px)=>{
    if(points===cached&&Math.abs(px-spacing)<spacing*.025)return positions
    cached=points
    spacing=px
    const nearest=!points.length?[]:leg.moons.map(m=>{
      let best={gap:Infinity}
      for(const q of points){
        const p=moonAt(m,q.t)
        const gap=hypot(p.x-q.x,p.y-q.y)-m.r
        if(gap<best.gap) best={...p,gap,t:q.t}
      }
      return best
    })
    const last=points.at(-1),bad=last?.status==='miss'
    const exit=Math.min(last?.t*.67,...nearest.map(p=>p.t+.2))
    const step=clamp(17*px,1.1,2.3)
    let count=0,travel=0
    for(let i=1;i<points.length;i++){
      const p=points[i-1],q=points[i],dx=q.x-p.x,dy=q.y-p.y,d=hypot(dx,dy)
      if(!d) continue
      let next=0
      while(next<d && count<path.instanceMatrix.count){
        const offset=(travel+1e-8)%step
        const lit=offset<step*.61
        const len=Math.min(Math.max(.00001,(lit?step*.61:step)-offset),d-next)
        travel+=len
        if(!lit){next+=len; continue}
        const f=(next+len*.5)/d
        temp.position.set(p.x+dx*f,p.y+dy*f,0)
        temp.rotation.z=Math.atan2(dy,dx)
        temp.scale.set(len+.012,Math.max(.16,px*3.1),1)
        temp.updateMatrix()
        const danger=nearest.some(n=>n.gap<.15 && Math.abs(n.t-q.t)<.4)
        const warning=bad && q.t>Math.min(2.2,last.t*.57)
        const tint=danger||warning ? coral : q.t>exit&&!bad ? mint : ivory
        path.setMatrixAt(count,temp.matrix)
        path.setColorAt(count++,color.set(tint))
        next+=len
      }
    }
    path.count=count
    path.instanceMatrix.needsUpdate=true
    if(path.instanceColor) path.instanceColor.needsUpdate=true
    mark.visible=!!last
    if(last){
      mark.position.set(last.x,last.y,2.1)
      mark.scale.setScalar(Math.max(px*7,.48))
      mark.material.color.set(bad?coral:mint)
    }
    positions=nearest
    return nearest
  }
}

function comet(parent,glow) {
  const history=[],gold=new THREE.Color(0xffcd46)
  const layers=[2.5,1,.36].map((width,i)=>{
    const g=new THREE.BufferGeometry(),indices=[]
    g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(128*6),3))
    for(let j=0;j<254;j+=2) indices.push(j,j+1,j+2,j+2,j+1,j+3)
    g.setIndex(indices)
    const obj=mesh(parent,g,ink([mint,mint,ivory][i],[.17,.82,1][i]),0,0,3+i*.1)
    obj.frustumCulled=false
    return {g,width,material:obj.material}
  })
  const sparks=beads(parent,48,i=>[0,0,0,1,i%3?mint:ivory])
  sparks.frustumCulled=false
  const transform=new THREE.Object3D()
  const head=softLight(parent,glow,mint,5,.9,4)
  return (s,scale,burn,reset,rush,surge)=>{
    for(const [i,layer] of layers.entries()){
      layer.material.color.set(i===2?ivory:mint).lerp(gold,surge)
    }
    if(reset) history.length=0
    if(!history.length||history[0].t<s.t) history.unshift({x:s.x,y:s.y,t:s.t})
    while(history.length>128||history.at(-1).t<s.t-1.23) history.pop()
    sparks.count=Math.min(48,history.length-1)
    for(let i=0;i<sparks.count;i++){
      const p=history[Math.floor((i+1)*(history.length-1)/sparks.count)]
      const age=(s.t-p.t)/1.23
      const phase=Math.floor(p.t*47)*2.4
      const spread=scale*(.18+age*(.72+rush))
      transform.position.set(p.x+spread*cos(phase),p.y+spread*sin(phase),3.7)
      transform.scale.setScalar((1-age)*scale*(.026+.014*cos(phase)))
      transform.updateMatrix()
      sparks.setMatrixAt(i,transform.matrix)
    }
    sparks.instanceMatrix.needsUpdate=true
    head.visible=s.t>0
    head.position.set(s.x,s.y,4)
    head.scale.setScalar(scale*(burn?5:3))
    for(const {g,width} of layers){
      const attr=g.attributes.position
      for(let j=0;j<history.length;j++){
        const p=history[j],q=history[j+1]||history[j-1]||p
        const a=j===history.length-1?Math.atan2(q.y-p.y,q.x-p.x):Math.atan2(p.y-q.y,p.x-q.x)
        const r=width*scale*((burn?.36:.23)+.17*rush+.24*surge)*(1-(s.t-p.t)/1.23)**2
        for(let i=0;i<2;i++){
          const w=(2*i-1)*r
          attr.setXYZ(2*j+i,p.x-w*sin(a),p.y+w*cos(a),0)
        }
      }
      attr.needsUpdate=true
      g.setDrawRange(0,(history.length-1)*6)
    }
  }
}

function release(root,keep) {
  const materials=new Set(),geometries=new Set()
  root.traverse(o=>{
    if(o.isInstancedMesh)o.dispose()
    if(o.geometry)geometries.add(o.geometry)
    if(o.material)materials.add(o.material)
  })
  for(const mat of materials){
    if(mat.map && mat.map!==keep)mat.map.dispose()
    mat.dispose()
  }
  for(const geo of geometries)geo.dispose()
  root.removeFromParent()
}

export function createStage(canvas) {
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false})
  const scene=new THREE.Scene()
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,300)
  const glow=texture(128,(c,n)=>{
    const grad=c.createRadialGradient(64,64,0,64,64,64)
    for(const [d,a] of [[0,1],[.14,.79],[.34,.4],[.64,.09],[1,0]])
      grad.addColorStop(d,'rgba(255,255,255,'+a+')')
    c.fillStyle=grad
    c.fillRect(0,0,n,n)
  })
  const star=texture(64,c=>{
    c.drawImage(glow.image,0,0,64,64)
    c.fillStyle='white'
    c.beginPath()
    for(let i=0;i<8;i++){
      const r=i%2?5:32
      c.lineTo(32+r*cos(i*PI/4),32+r*sin(i*PI/4))
    }
    c.fill()
  })
  const atlas=texture(768,()=>{})
  const backdrop=mesh(scene,new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map:atlas}),0,0,-140)
  const stars=[starLayer(scene,star,4500,-112,4,36),starLayer(scene,star,850,-84,9,92),
    starLayer(scene,star,175,-45,19,714)]
  add(scene,new THREE.HemisphereLight(0xfff4ef,0x927ac3,1.52))
  const key=add(scene,new THREE.DirectionalLight(0xffe1c4,2.1),-5,8,7)
  add(scene,new THREE.DirectionalLight(mint,2.35),5,1,-3)
  const pilot=createPilot()
  scene.add(pilot.group)
  const updatePod=cradle(scene,glow),drawPath=guide(scene),trail=comet(scene,glow)
  const burst=beads(scene,62,i=>{
    const a=2.4*i,r=.45+(i%11)*.057
    return [r*cos(a),r*sin(a),0,.009+.019*(i%4)/3,i%2?ivory:peach]
  })
  let world,fruits,flowers,clouds,delivery,garden
  let width=1,height=1,span=1,cx=0,cy=0,previous,simTime=0,eventCount=0
  const halo=ring(scene,1,.075,0xffd24b,1,24)
  const empty=[]
  let surgeAt=-100,flash=-100,hurt=-100,win=-100
  function load(leg) {
    if(world) release(world,glow)
    world=group(scene)
    delivery=leg
    const index=Math.floor(leg.course/6),pal=gardens[index]
    if(garden!==index) sky(atlas,pal,index)
    garden=index
    fruits=leg.moons.map((m,i)=>fruit(world,glow,m,pal,i))
    flowers=[blossom(world,glow,leg.goal,pal,true)]
    if(index===3)flowers.push(blossom(world,glow,makeLeg(leg.course,leg.hop,1-leg.branch).goal,pal,false))
    clouds=leg.pollen.map((p,i)=>{
      const cloud=group(world,p.x,p.y,1)
      const rand=random(i+53)
      cloud.scale.setScalar(p.r)
      softLight(cloud,glow,0xffac20,4,1)
      beads(cloud,48,j=>{
        const a=j*2.4,d=rand()**.6
        return [d*cos(a),d*sin(a),.2,rand()*.064+.025,j%3?0xffcc37:ivory]
      })
      if(p.rare)ring(cloud,1,.033,ivory,.82)
      return cloud
    })
  }
  function project(x,y){
    return {x:width*.5+(x-cx)*width/span,y:height*.5-(y-cy)*width/span}
  }
  function render({open,pass,leg,state:s,time,charge=0,steer=0,angle=0,preview=[],phase,reduced=false}) {
    const changed=delivery!==leg
    if(changed)load(leg)
    const reset=changed||simTime>s.t||s.events.length<eventCount
    if(reset){
      eventCount=0
      surgeAt=flash=hurt=win=-100
    }
    simTime=s.t
    const aiming=phase==='aim'||phase==='title',won=phase==='bloom'
    const dt=previous===undefined?0:clamp(time-previous,0,.1)
    const first=previous===undefined
    previous=time
    width=canvas.clientWidth||width
    height=canvas.clientHeight||height
    const ratio=Math.min(1.4,window.devicePixelRatio||1,Math.sqrt(960000/(width*height)),2048/Math.max(width,height))
    const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio))
    if(canvas.width!==w||canvas.height!==h)renderer.setSize(w,h,false)
    const aspect=width/height,speed=aiming?0:hypot(s.vx,s.vy)
    const zoom=reduced?1:clamp(speed/20)
    const target=Math.max(51,Math.min(76,aspect*48),aspect*32)*(1+.29*zoom)*(won?.78:1)
    const smooth=1-Math.exp(-dt*5)
    span+=(target-span)*(first?1:1-Math.exp(-dt*2.7))
    const look=aiming?clamp(span*.285,11,23):won?0:1.04
    const dx=aiming?look*cos(angle*PI/180):clamp(s.vx*look,-span*.25,span*.25)
    const dy=aiming?look*sin(angle*PI/180)*.68:clamp(s.vy*look,-span/aspect*.23,span/aspect*.23)
    cx+=(s.x+dx-cx)*(first?1:smooth)
    cy+=(s.y+dy-cy)*(first?1:smooth)
    const vertical=span/aspect,px=span/width
    camera.position.set(cx,cy,100)
    Object.assign(camera,{left:-span/2,right:span/2,bottom:-vertical/2,top:vertical/2})
    camera.updateProjectionMatrix()
    const clock=reduced?0:time
    const size=Math.max(span,vertical)*1.32
    backdrop.scale.setScalar(size)
    const eclipseOffset=(garden%2 ? -.17 : .19)*size
    const framing=clamp(1-aspect/.95)
    backdrop.position.set(cx-.046*cx-eclipseOffset*framing,cy-.046*cy,-140)
    stars.forEach((layer,i)=>{
      const parallax=reduced?0:[.04,.18,.58][i]
      layer.scale.setScalar(size*[1.35,1.52,1.95][i])
      const limit=size*[.28,.37,.56][i]
      layer.position.x=cx-clamp(cx*parallax,-limit,limit)
      layer.position.y=cy-clamp(cy*parallax,-limit,limit)+sin(clock*.18+i)*.55
      layer.material.size=[4,9,19][i]*ratio
      layer.material.opacity=.82+.17*sin(clock*1.4+i*2)
    })
    const nearest=drawPath(aiming?preview:empty,leg,px)
    let shade=0
    fruits.forEach((move,i)=>{shade=Math.max(shade,move(s,clock,nearest[i]))})
    key.intensity=2.1-1.13*shade
    clouds.forEach((cloud,i)=>{
      cloud.visible=!(s.collected&(1<<i))
      cloud.rotation.z=clock*.53
    })
    for(;eventCount<s.events.length;eventCount++){
      const e=s.events[eventCount]
      if(e.type==='harvest'&&!e.bonus)continue
      if(e.type==='assist'||e.bonus)surgeAt=time
      if(e.type==='bloom')win=time
      if(e.type==='rebound'||e.type==='miss')hurt=time
      flash=time
      burst.position.set(s.x,s.y,5)
      burst.material.color.set(hurt===time?coral:e.bonus?0xffc42a:e.type==='assist'||e.type==='needle'?mint:ivory)
    }
    const age=clamp((time-flash)/(won?1.38:.79))
    burst.visible=age<1
    burst.scale.setScalar((reduced?3:2+age*(won?13:7)))
    burst.material.opacity=1-age
    flowers.forEach((move,i)=>move(clock,!i&&won?clamp((time-win)*1.6):0))
    const scale=clamp(Math.max(47*px,Math.min(span,vertical)*.059),1.85,4.6)*(aiming?1.15:1)
    updatePod(scale,angle,aiming?charge:0,s.t)
    const surge=clamp(1-(time-surgeAt)/.68)
    halo.visible=open||surge>0
    halo.position.set(s.x,s.y,24)
    halo.material.color.set(open&&Math.abs(s.t-pass.t)<=.18?ivory:open||s.events.some(e=>e.bonus&&s.t-e.t<.7)?0xffcf36:mint)
    halo.material.opacity=open?1:surge
    const radius=reduced?1.19:open?1.09+.78*Math.abs(s.t-pass.t):1.1+1.6*(1-surge)
    halo.scale.setScalar(scale*radius)
    trail(s,scale,steer&&s.fuel,reset||aiming,reduced?0:clamp((speed-11)/8)+shade,surge)
    pilot.group.position.set(s.x,s.y,15)
    pilot.group.scale.setScalar(scale)
    pilot.animate(clock,{speed:clamp(speed/19),charge:aiming?charge:0,steer,
      celebrate:won?1:0,hurt:phase==='miss'?1:clamp(1-(time-hurt)*2.8)})
    renderer.render(scene,camera)
  }
  function dispose(){
    release(scene)
    renderer.dispose()
  }
  return {render,dispose,project}
}
