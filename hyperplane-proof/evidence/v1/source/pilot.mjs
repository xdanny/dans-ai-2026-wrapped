import * as THREE from 'three'

const { sin, cos, PI, pow } = Math
const tau = PI * 2
const navy = 0x202442, copper = 0xd37a45, gold = 0xffae0b
const cream = 0xffdfb1, ink = 0x160f19, aqua = 0x00ecec

// Keep the warm key and blue edge light consistent across gardens.
function studio(glass = false) {
  return new THREE.ShaderMaterial({
    transparent: glass, depthWrite: !glass,
    vertexShader: `
      attribute vec3 color;
      attribute float gloss;
      varying vec3 N, V, tint;
      varying float shine, height;
      void main(){
        vec3 n = normal;
        vec4 p = vec4(position,1.);
        height = position.y;
        tint = color;
        shine = gloss;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          mat3 m = mat3(instanceMatrix);
          n = m * (n / vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));
        #endif
        vec4 eye = modelViewMatrix * p;
        V = isOrthographic ? vec3(0.,0.,1.) : -eye.xyz;
        N = normalMatrix * n;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      varying vec3 N, V, tint;
      varying float shine, height;
      void main(){
        vec3 n = normalize(N), v = normalize(V);
        float edge = 1.-clamp(dot(n,v),0.,1.);
        ${glass ? `
          if (height < -.433) discard;
          float f = pow(edge,2.1);
          vec3 rim = mix(vec3(.12,.85,1.),vec3(1.,.69,.44),smoothstep(-.4,.75,n.x));
          gl_FragColor = vec4(rim, .012 + .9*f + .07*max(n.y,0.) + .19*exp(-190.*abs(edge-.72)));
        ` : `
          vec3 l = normalize(vec3(.48,.85,.82));
          float diffuse = max(dot(n,l)*.68+.32,0.);
          float spec = pow(max(dot(n,normalize(l+v)),0.),18.+shine*68.);
          vec3 c = tint*(.41+.8*diffuse)+shine*spec*vec3(1.,.86,.68);
          c += pow(edge,2.5)*(.13+.65*max(-n.x,0.))*vec3(.11,.64,1.);
          gl_FragColor = vec4(mix(c,tint,step(1.5,shine)),1.);
        `}
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

// Bake each rigid joint into one indexed buffer, including material properties.
function batch() {
  const pos = [], normals = [], colors = [], gloss = [], indices = []
  function add(g, hex, polish = .12) {
    const start = pos.length / 3
    const c = new THREE.Color(hex)
    const { position, normal, color } = g.attributes
    for (let i = 0; i < position.count; i++) {
      pos.push(position.getX(i), position.getY(i), position.getZ(i))
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      if (color) c.fromBufferAttribute(color,i)
      colors.push(c.r,c.g,c.b)
      gloss.push(polish)
    }
    for (let i = 0; i < g.index.count; i++) indices.push(start + g.index.getX(i))
  }
  function oval(hex,x,y,z,w,h,d,polish,tilt = 0,segments = 16) {
    add(new THREE.SphereGeometry(1,segments,segments/2)
      .scale(w,h,d).rotateZ(tilt).translate(x,y,z),hex,polish)
  }
  function ring(hex,x,y,z,r,t,horizontal = false,aspect = 1) {
    add(new THREE.TorusGeometry(r,t,8,40).scale(1,aspect,1)
      .rotateX(horizontal ? PI/2 : 0).translate(x,y,z),hex,.65)
  }
  function line(hex,r,...points) {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)))
    add(new THREE.TubeGeometry(path,16,r,8),hex,.22)
  }
  function geometry() {
    const g = new THREE.BufferGeometry()
    for (const [name,data,size] of [['position',pos,3],['normal',normals,3],
      ['color',colors,3],['gloss',gloss,1]]) {
      g.setAttribute(name,new THREE.Float32BufferAttribute(data,size))
    }
    g.setIndex(indices)
    return g
  }
  return { add, oval, ring, line, geometry }
}

function quilt(w,h,d,rows,cols) {
  const g = new THREE.SphereGeometry(1,cols*6,rows*6)
  const { position:p, uv } = g.attributes
  const colors = []
  for (let i=0; i<p.count; i++) {
    const a = uv.getX(i)*cols*PI, b = uv.getY(i)*rows*PI
    const puff = pow(Math.abs(sin(a+b)*sin(a-b)),.38)*sin(uv.getY(i)*PI)
    const k = 1+.05*puff
    p.setXYZ(i,w*p.getX(i)*k,h*p.getY(i)*k,d*p.getZ(i)*k)
    const c = new THREE.Color(gold).multiplyScalar(.69+.42*puff)
    colors.push(c.r,c.g,c.b)
  }
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  g.computeVertexNormals()
  return g
}

function mantle(material) {
  // A recurved spindle with a dark root and a fine, luminous tip.
  const g = new THREE.SphereGeometry(1,7,6)
  const p = g.attributes.position, colors = []
  for (let i=0;i<p.count;i++) {
    const t = (1+p.getY(i))/2
    const taper = 1.27-1.11*t
    p.setXYZ(i,p.getX(i)*taper,t,p.getZ(i)*taper-.24*t*t)
    const c = new THREE.Color(0x080f54).lerp(new THREE.Color(0x253fee),t*t)
    c.lerp(new THREE.Color(0x45dfff),pow(t,9)*.92)
    colors.push(c.r,c.g,c.b)
  }
  g.computeVertexNormals()
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  const b = batch()
  b.add(g,0,.2)
  const poses = []
  const up = new THREE.Vector3(0,1,0)
  for (let row=0;row<17;row++) {
    const theta = .54+row*.158
    const count = Math.round(44*sin(theta))
    for (let j=0;j<count;j++) {
      const a = tau*(j+.5*(row%2))/count
      const x = cos(a)*sin(theta), y = sin(a)*sin(theta), z = cos(theta)
      // Leave a widow's peak above the two lobes of the mask.
      if (z>.2 && y < .49-.24*Math.exp(-x*x*36) && Math.abs(x)<.72) continue
      const q = new THREE.Object3D()
      q.position.set(.421*x,.39*y-.016,.394*z)
      // Comb the crown back, sweeping the temples away from the cheeks.
      const direction = new THREE.Vector3(x-.31,y+.16,z-.51).normalize()
      q.quaternion.setFromUnitVectors(up,direction)
      const length = (.164+.017*sin(j*77+row))*(z>.65 ? .82 : 1)
      q.scale.set(.061,length,.061)
      q.updateMatrix()
      poses.push(q.matrix)
    }
  }
  // Shorter guard hairs bridge the blue cap and the heart-shaped mask.
  for (let i=-7;i<=7;i++) {
    const x = .041*i
    const y = .139+.095*(1-Math.exp(-x*x*80))-.97*x*x
    const q = new THREE.Object3D()
    q.position.set(x,y,Math.sqrt(.437**2-x*x-y*y))
    q.quaternion.setFromUnitVectors(up,new THREE.Vector3(x*2-.25,1,-.28).normalize())
    q.scale.set(.043,.112+.015*cos(i*7),.048)
    q.updateMatrix()
    poses.push(q.matrix)
  }
  const mesh = new THREE.InstancedMesh(b.geometry(),material,poses.length)
  poses.forEach((m,i)=>mesh.setMatrixAt(i,m))
  return mesh
}

export function createPilot() {
  const group = new THREE.Group()
  group.name = 'Pippa'
  const material = studio()
  function joint(parent,name,x=0,y=0,z=0) {
    const node = new THREE.Group()
    node.name = name
    node.position.set(x,y,z)
    parent.add(node)
    return node
  }
  function bake(parent,b) {
    const mesh = new THREE.Mesh(b.geometry(),material)
    parent.add(mesh)
    return mesh
  }
  const rig = joint(group,'Flight')
  const body = joint(rig,'Pressure suit',0,-.344)
  body.rotation.y = .27
  const suit = batch()
  suit.add(quilt(.404,.375,.327,7,10),gold)
  suit.ring(navy,0,-.025,0,.397,.036,true,.83)
  for (const s of [-1,1]) {
    const x = s*.244
    suit.line(navy,.032,[x,.255,.164],[x,.115,.267],[x,-.025,.28],[x,-.195,.214],[x*.69,-.32,.132])
    suit.ring(copper,x,.083,.301,.041,.011,false,.86)
    suit.oval(copper,x,.083,.304,.015,.013,.01,.6)
  }
  suit.line(navy,.015,[0,.24,.265],[0,0,.344],[0,-.23,.269],[0,-.36,.117])
  suit.oval(copper,0,-.022,.35,.12,.12,.04,.65,0,10)
  suit.ring(navy,0,-.022,.386,.069,.012)
  suit.ring(copper,0,-.022,.397,.06,.008)
  suit.oval(aqua,0,-.022,.397,.054,.054,.023,.8)
  suit.oval(0xbaffff,.01,-.009,.418,.023,.023,.006,2)
  // Port turbine, turned out to keep the throat visible from the tracking camera.
  const pack = joint(body,'Turbine',-.417,.043,-.19)
  pack.rotation.y = -.86
  const jet = batch()
  jet.oval(0x009da9,0,0,0,.241,.247,.155,.55)
  jet.ring(navy,0,0,.105,.167,.022)
  jet.ring(0x13d7ce,0,0,.123,.149,.019)
  jet.oval(0x007082,0,0,.13,.14,.14,.033,.45)
  jet.ring(aqua,0,0,.163,.104,.014)
  jet.oval(0x63ffff,0,0,.166,.084,.084,.022,2)
  for(let i=0;i<8;i++) jet.oval(copper,.196*cos(i*PI/4),.196*sin(i*PI/4),.088,.015,.015,.015,.7)
  bake(pack,jet)
  bake(body,suit)

  const head = joint(rig,'Bubble',.04,.36)
  const collar = batch()
  collar.ring(navy,0,-.456,0,.433,.051,true)
  collar.ring(copper,0,-.415,0,.472,.034,true)
  for(let i=0;i<12;i++) collar.oval(0xffbf79,.505*sin(i*PI/6),-.414,.505*cos(i*PI/6),.013,.013,.013,.65)
  collar.oval(copper,0,-.429,.495,.073,.041,.026,.55)
  collar.oval(navy,0,-.429,.517,.042,.02,.008)


  const face = joint(head,'Mask')
  const fur = batch()
  fur.oval(0x111765,0,-.02,0,.466,.434,.437,.08,0,40)
  const mask = new THREE.SphereGeometry(1,56,36)
  const p = mask.attributes.position, fleece = []
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i), y=p.getY(i)
    const c = new THREE.Color(0xdc8854).lerp(new THREE.Color(cream),
      THREE.MathUtils.smoothstep(p.getZ(i),.04,.74))
    fleece.push(c.r,c.g,c.b)
    const peak = .094*Math.exp(-x*x*22)*Math.max(y,0)
    p.setXYZ(i,x*.376,y*.303-.088-peak,.28+.234*p.getZ(i))
  }
  mask.setAttribute('color',new THREE.Float32BufferAttribute(fleece,3))
  mask.computeVertexNormals()
  fur.add(mask,cream,.055)
  fur.oval(0xffdfba,0,-.094,.507,.126,.062,.075,.08)
  fur.oval(0x3e201b,0,-.074,.575,.048,.036,.034,.84)
  fur.oval(0xffdcca,.013,-.061,.606,.01,.006,.003,2)
  bake(face,fur)
  const smile = joint(face,'Smile',0,-.133,.544)
  const mouth = batch()
  const outline = new THREE.Shape()
  outline.moveTo(-.101,0)
  outline.quadraticCurveTo(0,-.026,.101,0)
  outline.bezierCurveTo(.072,-.172,-.064,-.172,-.101,0)
  const cavity = new THREE.ShapeGeometry(outline)
  const lip = cavity.attributes.position
  for(let i=0;i<lip.count;i++) lip.setZ(i,.46*lip.getY(i)-2*lip.getX(i)**2)
  cavity.computeVertexNormals()
  mouth.add(cavity,0x510f1b,.02)
  const tongue = new THREE.SphereGeometry(1,20,10).scale(.047,.029,.009)
    .rotateZ(-.12).translate(0,-.093,.003)
  tongue.applyMatrix4(new THREE.Matrix4().makeShear(0,0,0,.46,0,0))
  mouth.add(tongue,0xff747f,.13)
  bake(smile,mouth)
  const quills = mantle(material)
  face.add(quills)
  const sides = [-1,1].map(s => {
    const ear = joint(face,'Ear',s*.351,.176,.206)
    const shell = batch()
    shell.oval(0xb55231,0,0,0,.103,.101,.052,.25)
    shell.oval(0x7d3226,0,0,.043,.071,.069,.021)
    shell.ring(0xe98950,0,0,.055,.079,.023)
    bake(ear,shell)
    const eye = joint(face,'Eye',s*.178,-.042,.483)
    eye.rotation.y = s*.34
    const dot = batch()
    dot.oval(ink,0,0,0,.043,.052,.028,.56)
    dot.oval(0xffffff,.01,.019,.026,.011,.011,.004,2)
    dot.oval(0x7488bb,-.015,-.026,.022,.005,.004,.002,2)
    bake(eye,dot)
    const cheek = joint(face,'Cheek',s*.209,-.154,.395)
    const blush = batch()
    blush.oval(cream,0,0,0,.119,.09,.062,.05)
    blush.oval(0xffb785,s*.027,.006,.064,.044,.014,.005,.03,s*.19)
    bake(cheek,blush)

    const arm = joint(body,'Mitten',s*.321,.102,.069)
    arm.rotation.order = 'ZXY'
    const sleeve = batch()
    sleeve.add(quilt(.115,.186,.118,4,6).translate(0,-.116,0),gold)
    sleeve.ring(gold,0,-.213,0,.092,.02,true)
    sleeve.ring(navy,0,-.259,0,.083,.026,true)
    sleeve.oval(navy,0,-.329,.018,.099,.112,.103,.22)
    sleeve.oval(0x303054,-s*.068,-.315,.079,.048,.066,.048,.18)
    bake(arm,sleeve)
    const leg = joint(body,'Boot',s*.152,-.248,-.042)
    const boot = batch()
    boot.add(quilt(.111,.16,.11,3,6).translate(0,-.085,0),gold)
    boot.ring(gold,0,-.156,0,.091,.022,true)
    boot.ring(navy,0,-.201,0,.084,.022,true)
    boot.oval(0x101324,0,-.271,.026,.111,.107,.142,.25)
    boot.oval(0x090b19,0,-.343,.029,.11,.041,.14)
    boot.oval(copper,0,-.286,.145,.072,.054,.024,.52)
    bake(leg,boot)
    return {s,ear,eye,cheek,arm,leg}
  })

  const bubble = new THREE.Mesh(new THREE.SphereGeometry(.647,64,40),studio(true))
  bubble.scale.y = .967
  bubble.renderOrder = 1
  head.add(bubble)
  // Reflections and the neck seal move together and share a draw.
  function reflection(start,end,r,width,color) {
    const stroke = new THREE.SphereGeometry(1,24,12)
    const v = stroke.attributes.position
    for(let i=0;i<v.count;i++) {
      const a = start+(end-start)*(1+v.getX(i))/2
      const d = r+width*v.getY(i)
      v.setXYZ(i,d*cos(a),.967*d*sin(a),Math.sqrt(.649**2-d*d)+.002*v.getZ(i))
    }
    stroke.computeVertexNormals()
    collar.add(stroke,color,2)
  }
  reflection(.81,1.34,.57,.018,0xfff1dc)
  reflection(.5,.71,.582,.008,0xffffff)
  reflection(2.07,3.04,.622,.005,0xa7fbff)
  bake(head,collar)

  function animate(time,{speed=0,charge=0,steer=0,celebrate=0,hurt=0}={}) {
    speed *= 1-celebrate
    charge *= 1-celebrate
    const wave = sin(time*9), breath = sin(time*3)
    const hop = celebrate*(.5+.5*wave)
    rig.position.set(hurt*.034*sin(time*47),.013*breath-.064*charge+.166*hop,0)
    rig.rotation.z = -.32*speed+.21*steer+.16*celebrate*sin(time*8)+.22*hurt
    body.scale.y = 1-.14*charge+.058*hop
    head.position.y = .36-.045*charge+.017*hop
    head.rotation.z = .056+.125*speed+.048*breath-.13*charge
    face.rotation.set(.052*charge-.1*celebrate,.312+.09*speed+.062*steer,.035*wave)
    quills.rotation.z = .109*speed+.025*wave*(speed+charge)
    quills.scale.set(1+.033*speed,1+.054*charge-.037*speed,1)
    smile.scale.y = 1+.17*celebrate-.42*charge-.56*hurt*(1-charge)
    smile.scale.z = smile.scale.y
    const blink = Math.min(1,Math.abs((time+1.6)%3.27-1.11)*12)
    for (const {s,eye,ear,arm,leg,cheek} of sides) {
      eye.scale.y = .075+.925*blink*(1-.37*charge)*(1-.88*hurt)*(1-.19*speed+.1*celebrate)
      eye.position.x = s*.178+.009*speed
      cheek.scale.setScalar(1+.18*speed+.085*charge)
      ear.rotation.z = s*(-.27-.8*speed+.18*charge+.15*wave*celebrate)
      ear.scale.y = 1-.37*speed+.09*charge
      ear.position.y = .176-.051*speed
      const reach = s>0 ? 2.18+.37*speed : .63-.43*speed
      arm.rotation.z = s*((reach+.058*wave-.49*charge)*(1-celebrate)+celebrate*(2.34+.16*sin(time*14+s)))
      arm.rotation.x = THREE.MathUtils.lerp(-.65+s*.33-.45*charge,-.21,celebrate)
      arm.position.z = .069+.19*celebrate+.09*speed
      arm.scale.y = 1+.54*celebrate+.17*speed
      leg.rotation.z = s*(.138+.17*charge+.42*celebrate)-speed*(1.09+s*.155)+.119*wave*s*(speed+celebrate)
      leg.rotation.x = -.13+.28*s*speed-.36*charge
    }
  }
  animate(0)
  return {group,animate}
}
