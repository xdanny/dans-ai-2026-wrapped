import * as THREE from 'three';

const { sin, cos, PI, exp } = Math;
const tau = PI * 2;
const V = THREE.Vector3;

// View-space studio lights keep the face readable even in the eclipse.
// The fourth color channel controls the tightness and strength of the sheen.
function finish(glass = false) {
  return new THREE.ShaderMaterial({
    transparent: glass, depthWrite: !glass,
    vertexShader: `
      attribute vec4 pigment;
      varying vec4 paint;
      varying vec3 normalV, eye;
      void main(){
        vec4 p = vec4(position,1.);
        vec3 n = normal;
        paint = pigment;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          mat3 m = mat3(instanceMatrix);
          n = m * (n / vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));
        #endif
        vec4 v = modelViewMatrix*p;
        eye = isOrthographic ? vec3(0.,0.,1.) : -v.xyz;
        normalV = normalMatrix*n;
        gl_Position = projectionMatrix*v;
      }`,
    fragmentShader: `
      varying vec4 paint;
      varying vec3 normalV, eye;
      float spot(vec3 n,vec3 axis,vec2 size,float tilt){
        vec2 d = n.xy-axis.xy;
        d.y += d.x*tilt;
        return smoothstep(.0,.32,1.-length(d/size))*step(.2,n.z);
      }
      void main(){
        vec3 n = normalize(normalV), v = normalize(eye);
        float edge = 1.-clamp(dot(n,v),0.,1.);
        ${glass ? `
          float rim = pow(edge,2.4);
          float glint = spot(n,vec3(.39,.77,0.),vec2(.24,.062),.51)
                      + spot(n,vec3(.73,.52,0.),vec2(.058,.093),1.1)
                      + spot(n,vec3(-.72,.47,0.),vec2(.11,.043),-1.42);
          vec3 tint = mix(vec3(.12,.77,1.),vec3(1.,.66,.35),smoothstep(-.4,.65,n.x));
          gl_FragColor = vec4(mix(tint,vec3(1.35),glint+.35*rim),
            min(1.,.018+.95*rim+.77*glint+.10*smoothstep(.35,1.,n.y)));
        ` : `
          vec3 key = normalize(vec3(.55,.82,.68));
          float diffuse = max(0.,dot(n,key)*.68+.32);
          float gloss = paint.a;
          float spec = pow(max(0.,dot(n,normalize(key+v))),12.+95.*gloss);
          vec3 light = paint.rgb*(vec3(.38,.32,.38)+vec3(1.,.94,.83)*diffuse);
          light += vec3(1.,.91,.76)*spec*(.026+gloss*gloss);
          vec3 rim = mix(vec3(.025,.63,1.),vec3(1.,.47,.16),smoothstep(-.65,.55,n.x));
          light += rim*pow(edge,2.6)*(.25+.75*max(0.,n.y-n.x*.53));
          gl_FragColor = vec4(light,1.);
        `}
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
}

function joint(parent, name, x = 0, y = 0, z = 0) {
  const part = new THREE.Group();
  part.name = name;
  part.position.set(x,y,z);
  parent.add(part);
  return part;
}

// Merge indexed surfaces in joint space, retaining per-vertex finishes.
function batch(parent, material) {
  const positions = [], normals = [], colors = [], indices = [];
  function add(shape, color, gloss, x,y,z, rx=0,ry=0,rz=0) {
    shape.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z);
    const offset = positions.length/3;
    const {position, normal, shade} = shape.attributes;
    const base = new THREE.Color(color);
    for (let i=0; i<position.count; i++) {
      const c = shade ? shade.getX(i) : 1;
      colors.push(base.r*c, base.g*c, base.b*c, gloss);
    }
    for (const index of shape.index.array) indices.push(index+offset);
    for (const a of position.array) positions.push(a);
    for (const a of normal.array) normals.push(a);
  }
  function oval(color,x,y,z,w,h,d,gloss=.1,tilt=0,segments=20) {
    add(new THREE.SphereGeometry(1,segments,segments*.65).scale(w,h,d),
      color,gloss,x,y,z,0,0,tilt);
  }
  function hoop(color,x,y,z,r,tube,rx=0,ry=0,stretch=1) {
    add(new THREE.TorusGeometry(r,tube,9,48).scale(1,stretch,1),
      color,.58,x,y,z,rx,ry);
  }
  function build() {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(indices);
    for (const [name,data,size] of [['position',positions,3],['normal',normals,3],['pigment',colors,4]]) {
      geo.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
    }
    if (parent) parent.add(new THREE.Mesh(geo,material));
    return geo;
  }
  return {add,oval,hoop,build};
}

function sculpt(shape, transform) {
  const p = shape.attributes.position;
  const point = new V(), shades = [];
  for (let i=0; i<p.count; i++) {
    point.fromBufferAttribute(p,i);
    shades.push(transform(point) ?? 1);
    p.setXYZ(i,point.x,point.y,point.z);
  }
  shape.setAttribute('shade',new THREE.Float32BufferAttribute(shades,1));
  shape.computeVertexNormals();
  return shape;
}

function quills(head, material) {
  const crest = joint(head,'Mantle');
  const blade = sculpt(new THREE.SphereGeometry(1,8,9), p => {
    const t = (p.y+1)/2;
    const width = 1.28-.96*t;
    p.set(p.x*width,t,p.z*width+.28*t*t);
    return .28+.8*t+2.6*t**8;
  });
  const piece = batch();
  piece.add(blade,0x244bef,.32,0,0,0);
  const transforms = [];
  // Stagger rings from the widow's peak around to the nape.
  for (let row=0; row<16; row++) {
    const angle = .76+row*.153;
    const count = Math.max(4,Math.round(34*sin(angle)));
    for (let i=0; i<count; i++) {
      const a = tau*(i+.5*(row%2))/count;
      const wave = sin(27*i+row*13);
      const b = angle + .095*sin(a)**4*exp(-row) + .032*wave - (.14+.24*exp(-35*sin(a)**2))*Math.max(0,cos(a))*exp(-row*.52);
      const radial = new V(sin(a)*sin(b),cos(a)*sin(b),cos(b));
      const root = radial.clone().multiply(new V(.418,.395,.402));
      root.y += .012;
      const tangent = new V(sin(a)*cos(b),cos(a)*cos(b),-sin(b));
      const axis = radial.clone().addScaledVector(tangent,.92+.15*wave);
      axis.x -= .24;
      axis.normalize();
      const across = new V().crossVectors(axis,tangent).normalize();
      const basis = new THREE.Matrix4().makeBasis(across,axis,new V().crossVectors(across,axis));
      basis.scale(new V(.066,.189+.015*wave,.061)).setPosition(root);
      transforms.push(basis);
    }
  }
  const spikes = new THREE.InstancedMesh(piece.build(),material,transforms.length);
  transforms.forEach((m,i)=>spikes.setMatrixAt(i,m));
  crest.add(spikes);
  return crest;
}

const navy = 0x182349, copper = 0xd47b42, gold = 0xffae0b;
const ink = 0x100b1b, aqua = 0x07dce3, ivory = 0xffedce;

function portrait(head, material) {
  const face = batch(head,material);
  face.oval(0x102287,0,.012,0,.443,.411,.436,.12,0,40);
  for (const s of [-1,1]) {
    face.oval(copper,s*.343,.156,.318,.108,.107,.068,.28);
    face.oval(0x913e29,s*.343,.156,.372,.078,.073,.028);
    face.hoop(0xec914f,s*.343,.156,.382,.078,.019);
  }
  face.build();
  const cheeks = joint(head,'Cheeks',0,-.076,.277);
  const mask = batch(cheeks,material);
  mask.add(sculpt(new THREE.SphereGeometry(1,64,40),p=>{
    const notch = .086*exp(-32*p.x*p.x)*Math.max(0,p.y)**3;
    p.set(.415*p.x,.314*p.y-notch,.209*p.z);
    return .84+.16*p.y+.16*p.z;
  }),ivory,.04,0,0,0);
  for (const s of [-1,1]) {
    mask.oval(0xffaf80,s*.249,-.056,.164,.049,.022,.009,.05,s*.25);
    for (let i=0;i<3;i++) {
      mask.oval(0xc87847,s*(.213+.022*i),-.052+.009*(i%2),.176-.008*i,.006,.005,.006);
    }
  }
  mask.build();

  const eyes = joint(head,'Blink',0,-.061,.47);
  const dots = batch(eyes,material);
  for (const s of [-1,1]) {
    dots.oval(0x733923,s*.179,0,-.004,.047,.055,.024,.15);
    dots.oval(ink,s*.179,0,.003,.043,.051,.033,.85);
    dots.oval(0xffffff,s*.179-.011,.019,.034,.011,.011,.005,.8);
    dots.oval(0x718cba,s*.179+.014,-.023,.031,.005,.005,.004);
  }
  dots.build();

  const smile = joint(head,'Squeak',0,-.183,.467);
  const mouth = batch(smile,material);
  mouth.add(sculpt(new THREE.SphereGeometry(1,36,22),p=>{
    p.set(p.x*(.089+.029*p.y),p.y*.082+.012*p.x*p.x,p.z*.022+.024*p.y);
  }),0x4d101e,.03,0,0,0);
  mouth.oval(0xfa6274,0,-.038,.009,.053,.034,.012,.22);
  mouth.build();
  const muzzle = batch(head,material);
  muzzle.oval(0xffdfb2,0,-.095,.481,.12,.059,.055);
  muzzle.oval(0x2a1218,0,-.077,.534,.052,.038,.031,.8);
  muzzle.oval(0xffeee0,-.014,-.063,.562,.012,.005,.003);
  muzzle.build();
  return {eyes,smile,cheeks,crest:quills(head,material)};
}

function quilt(w,h,d,panels,rows) {
  return sculpt(new THREE.SphereGeometry(1,panels*8,rows*8),p=>{
    const u = Math.atan2(p.x,p.z)*panels/2;
    const v = Math.asin(p.y)*rows;
    const puff = Math.abs(sin(u+v)*sin(u-v))**.45;
    const r = 1+.046*puff;
    p.multiply(new V(w*r,h*r,d*r));
    return .69+.36*puff;
  });
}

function equipment(body,material) {
  const suit = batch(body,material);
  suit.add(quilt(.406,.393,.35,14,7),gold,.12,0,0,0);
  suit.hoop(navy,0,.005,0,.39,.036,PI/2,0,.88);
  for (const s of [-1,1]) {
    suit.hoop(navy,s*.212,0,0,.304,.031,0,PI/2,1.14);
    suit.oval(copper,s*.212,.115,.298,.05,.04,.021,.63);
    suit.oval(navy,s*.212,.115,.312,.034,.023,.013);
  }
  suit.hoop(navy,0,0,0,.359,.014,0,PI/2,1.1);
  suit.add(new THREE.CylinderGeometry(.118,.118,.053,8),copper,.58,0,.005,.375,PI/2);
  suit.hoop(0xffae66,0,.005,.406,.073,.012);
  suit.oval(aqua,0,.005,.407,.064,.064,.025,.66);
  suit.oval(0xc5ffff,0,.005,.428,.035,.035,.009,.5);
  suit.build();

  const pack = joint(body,'Turbine',-.388,.055,-.215);
  pack.rotation.y = -1.12;
  const jet = batch(pack,material);
  jet.oval(navy,0,0,-.061,.274,.296,.14);
  jet.oval(0x00959e,0,0,.024,.263,.27,.15,.46);
  jet.hoop(0x08c8c4,0,0,.129,.182,.039);
  jet.hoop(navy,0,0,.158,.147,.014);
  jet.hoop(aqua,0,0,.17,.116,.024);
  jet.oval(0x69ffff,0,0,.166,.101,.101,.033,.65);
  jet.oval(0xffffff,0,0,.188,.064,.064,.018);
  for (let i=0;i<8;i++) jet.oval(copper,.228*sin(i*PI/4),.228*cos(i*PI/4),.102,.017,.017,.017,.7);
  jet.build();
}

function limb(body,material,s,arm) {
  const pivot = arm ? joint(body,'Shoulder',s*.318,.104,.095)
                    : joint(body,'Hip',s*.154,-.245,0);
  const part = batch(pivot,material);
  part.add(quilt(.113,.195,.112,8,4),gold,.1,0,-.117,0);
  part.hoop(0xffca39,0,-.212,0,.095,.019,PI/2);
  part.oval(navy,0,-.259,0,.113,.065,.114);
  part.hoop(copper,0,-.277,0,.098,.009,PI/2);
  if (arm) {
    part.oval(0x202c52,0,-.341,0,.108,.116,.11,.24);
    part.oval(navy,-s*.071,-.326,.059,.053,.065,.051);
  } else {
    part.oval(0x10162c,0,-.334,.032,.105,.113,.146,.26);
    part.oval(0x090d20,0,-.41,.039,.109,.046,.147);
    part.oval(copper,0,-.355,.138,.081,.061,.048,.55);
    part.hoop(0x334369,0,-.388,.034,.094,.012,PI/2,0,1.43);
  }
  part.build();
  if (!arm) pivot.scale.y = .91;
  return pivot;
}

export function createPilot() {
  const group = new THREE.Group();
  group.name = 'Pippa Thrum';
  const material = finish();
  const rig = joint(group,'Flight');
  const body = joint(rig,'Suit',0,-.354,0);
  body.rotation.y = .32;
  equipment(body,material);
  const limbs = [-1,1].map(s=>({
    s, arm:limb(body,material,s,true), boot:limb(body,material,s,false)
  }));
  const helmet = joint(rig,'Bubble',0,.379,0);
  const head = joint(helmet,'Pippa');
  const {eyes,smile,cheeks,crest} = portrait(head,material);
  const collar = batch(helmet,material);
  collar.hoop(navy,0,-.471,0,.405,.047,PI/2);
  collar.hoop(copper,0,-.432,0,.442,.032,PI/2);
  collar.hoop(0xffba70,0,-.41,0,.456,.009,PI/2);
  for (let i=0;i<14;i++) {
    collar.oval(0x874329,.469*sin(tau*i/14),-.43,.469*cos(tau*i/14),.012,.013,.012,.66);
  }
  collar.build();
  const glass = new THREE.Mesh(new THREE.SphereGeometry(.622,64,40,0,tau,0,2.34),finish(true));
  glass.name = 'Visor';
  helmet.add(glass);

  function animate(time,{speed=0,charge=0,steer=0,celebrate=0,hurt=0}={}) {
    const bounce = sin(time*11), breath = sin(time*3);
    const rush = speed*(1-celebrate);
    const tuck = charge+.7*hurt;
    rig.rotation.z = -.13-.23*rush+.18*steer+.16*celebrate*bounce;
    rig.position.y = .022+.009*breath-.074*tuck+.103*celebrate*(1+bounce);
    body.scale.y = 1-.17*tuck;
    helmet.position.y = .379-.089*tuck+.009*breath;
    helmet.rotation.z = .22+.08*steer+.08*celebrate*bounce;
    head.rotation.set(.075*charge-.11*celebrate,.345+.115*rush+.09*steer,.045*breath);
    crest.rotation.z = .045*rush*sin(time*26)+.085*charge;
    crest.scale.set(1+.036*charge,1-.056*rush+.035*celebrate,1);
    cheeks.scale.x = 1+.036*rush*sin(time*34);
    const blink = Math.max(0,1-Math.abs((time+1)%3.73-1.865)*13);
    eyes.scale.y = Math.max(.065,(1-blink)*(1-.52*charge-.84*hurt+.14*rush+.21*celebrate));
    eyes.position.y = -.061+.012*charge;
    smile.position.z = .467+.013*Math.min(1,tuck);
    smile.scale.set(1+.12*celebrate-.42*hurt,Math.max(.35,1+.16*rush+.25*celebrate-.57*tuck),.99);
    for (const {s,arm,boot} of limbs) {
      const swing = sin(time*8+s);
      const lift = 1.32+.54*s+.08*breath+.43*rush*s-.46*charge+.23*steer;
      arm.position.z = .095+.18*celebrate;
      arm.rotation.set(-.56+.19*rush-.31*charge,0,
        s*(lift*(1-celebrate)+(2.59+.24*swing)*celebrate-.35*hurt),'ZXY');
      boot.rotation.set(-.23-.43*tuck+.14*swing*rush,.16*s,
        s*(.22+.54*celebrate+.13*celebrate*swing)-.92*rush+.09*steer,'ZXY');
    }
  }
  animate(0);
  return {group,animate};
}
