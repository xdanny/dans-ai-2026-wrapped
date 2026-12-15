import * as THREE from 'three';

const { sin, cos, PI } = Math;
const tau = 2 * PI;
const cream = 0xffe4bc, copper = 0xd57844, brass = 0xffb46a;
const gold = 0xffaf12, navy = 0x202c50, ink = 0x101324, aqua = 0x08bfc8;

function joint(parent, name, x = 0, y = 0, z = 0) {
  const part = new THREE.Group();
  part.name = name;
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

// Bake indexed primitives in joint space, retaining smooth normals and linear colors.
function batch(parent, material) {
  const positions = [], normals = [], colors = [], indices = [];
  function add(shape, color, x, y, z, rx = 0, ry = 0, rz = 0) {
    shape.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    const base = positions.length / 3;
    const { position, normal, color: tint } = shape.attributes;
    const c = new THREE.Color(color);
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      if (tint) colors.push(tint.getX(i), tint.getY(i), tint.getZ(i));
      else colors.push(c.r, c.g, c.b);
    }
    for (const index of shape.index.array) indices.push(base + index);
    shape.dispose();
  }
  function oval(color, x, y, z, w, h, d, tilt = 0, n = 16) {
    add(new THREE.SphereGeometry(1, n, Math.ceil(n * .65)).scale(w, h, d),
      color, x, y, z, 0, 0, tilt);
  }
  function ring(color, x, y, z, radius, tube, horizontal = false) {
    add(new THREE.TorusGeometry(radius, tube, 8, radius > .3 ? 48 : 24),
      color, x, y, z, horizontal ? PI / 2 : 0);
  }
  function finish() {
    const geometry = new THREE.BufferGeometry();
    for (const [key, values] of [['position', positions], ['normal', normals], ['color', colors]]) {
      geometry.setAttribute(key, new THREE.Float32BufferAttribute(values, 3));
    }
    geometry.setIndex(indices);
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }
  return { add, oval, ring, finish };
}

function quillCoat(head, material) {
  // A rounded root and a curved, cyan-tipped point. Local +Y points out.
  const shape = new THREE.LatheGeometry([
    [0, 0], [.055, .045], [.061, .095], [.043, .162], [.018, .216], [0, .246],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 7);
  const p = shape.attributes.position;
  const colors = [];
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / .246;
    p.setX(i, p.getX(i) - .045 * t * t);
    const c = new THREE.Color(0x101b63).lerp(new THREE.Color(0x3055ed), t * t);
    c.lerp(new THREE.Color(0x52e6ff), t ** 10);
    colors.push(c.r, c.g, c.b);
  }
  shape.computeVertexNormals();
  shape.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const rows = Array.from({ length: 14 }, (_, i) => {
    const angle = .84 + i * .171;
    return { angle, count: Math.max(3, Math.round(34 * sin(angle))) };
  });
  const coat = new THREE.InstancedMesh(shape, material, rows.reduce((n, r) => n + r.count, 0));
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  let index = 0;
  rows.forEach(({ angle, count }, row) => {
    for (let j = 0; j < count; j++) {
      const a = tau * (j + .5 * (row % 2)) / count;
      // Cut the front opening lower around the chin.
      const b = angle - .24 * sin(a) * Math.max(0, 1 - row / 6);
      const x = sin(b) * cos(a), y = sin(b) * sin(a), z = cos(b);
      pose.position.set(.39 * x, .36 * y, .355 * z);
      const direction = new THREE.Vector3(x - .53, y + .17, z - .48);
      if (row < 2) direction.z -= .33;
      pose.quaternion.setFromUnitVectors(up, direction.normalize());
      pose.scale.set(1, (.88 + .07 * sin(index * 38)) * (row === 0 ? .79 : 1), .88);
      pose.updateMatrix();
      coat.setMatrixAt(index, pose.matrix);
      coat.setColorAt(index++, new THREE.Color().setScalar(.74 + .26 * cos(j * 24 + row)));
    }
  });
  coat.name = 'Sapphire mantle';
  head.add(coat);
  return coat;
}

function makeFace(head, satin, gloss, light) {
  const fur = batch(head, satin);
  fur.oval(0x172b87, 0, 0, 0, .46, .42, .434, 0, 32);
  const mask = new THREE.SphereGeometry(1, 48, 32);
  const p = mask.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const dip = .105 * Math.exp(-22 * x * x) * Math.max(y, 0) ** 3;
    p.setXYZ(i, .396 * x, .321 * y - dip, .225 * p.getZ(i));
  }
  mask.computeVertexNormals();
  fur.add(mask, cream, 0, -.083, .327);
  const eyes = joint(head, 'Blink', 0, -.045, .522);
  const pupils = batch(eyes, gloss), glints = batch(eyes, light);
  const cheeks = joint(head, 'Cheeks', 0, -.134, .493);
  const blush = batch(cheeks, satin);
  for (const s of [-1, 1]) {
    const x = s * .36;
    fur.oval(copper, x, .142, .268, .112, .117, .068);
    fur.ring(0xef9054, x, .142, .307, .081, .027);
    fur.oval(0x983f2c, x, .142, .315, .064, .068, .013);
    pupils.oval(0x140f19, s * .18, 0, 0, .044, .054, .034, s * .1, 24);
    glints.oval(0xffffff, s * .18 - .01, .019, .031, .012, .012, .006);
    glints.oval(0x8dbbfa, s * .18 + .012, -.021, .03, .005, .005, .003);
    blush.oval(0xffc19b, s * .227, 0, 0, .065, .032, .027, s * .18);
  }
  pupils.finish();
  glints.finish();
  blush.finish();
  fur.oval(0xffedcd, 0, -.076, .538, .11, .061, .058);
  fur.finish();
  const nose = batch(head, gloss);
  nose.oval(0x321920, 0, -.056, .592, .048, .035, .031);
  nose.oval(0xffd5bd, -.012, -.042, .62, .012, .005, .003, .26);
  nose.finish();

  const mouth = joint(head, 'Squeak', 0, -.132, .553);
  const smile = batch(mouth, satin);
  const cavity = new THREE.SphereGeometry(1, 28, 16);
  const v = cavity.attributes.position;
  for (let i = 0; i < v.count; i++) {
    const x = v.getX(i), y = v.getY(i);
    v.setXYZ(i, .093 * x * (1 + .26 * y), .073 * y + .045 * x * x, .015 * v.getZ(i));
  }
  cavity.computeVertexNormals();
  smile.add(cavity, 0x531320, 0, -.055, 0);
  smile.oval(0xff6b78, 0, -.092, .012, .054, .03, .009, -.12);
  smile.finish();
  return { eyes, cheeks, mouth };
}

function makeSuit(body, satin, metal, light) {
  const suit = batch(body, satin);
  const fittings = batch(body, metal);
  const lamps = batch(body, light);
  const quilt = new THREE.SphereGeometry(1, 96, 56);
  const p = quilt.attributes.position;
  const stitching = [];
  const thread = new THREE.Color(0xd47709), fabric = new THREE.Color(gold);
  for (let i = 0; i < p.count; i++) {
    const u = i % 97 / 96, v = Math.floor(i / 97) / 56;
    const loft = Math.abs(sin(PI * (12 * u + 7 * v)) * sin(PI * (12 * u - 7 * v)));
    const shade = thread.clone().lerp(fabric, .25 + .75 * Math.min(1, loft * 5));
    stitching.push(shade.r, shade.g, shade.b);
    const r = 1 + .057 * Math.sqrt(loft) * sin(PI * v);
    p.setXYZ(i, .43 * r * p.getX(i), .39 * r * p.getY(i), .36 * r * p.getZ(i));
  }
  quilt.setAttribute('color', new THREE.Float32BufferAttribute(stitching, 3));
  quilt.computeVertexNormals();
  suit.add(quilt, gold, 0, -.386, 0);
  suit.add(new THREE.CylinderGeometry(.456, .452, .074, 48).scale(1, 1, .855),
    navy, 0, -.433, 0);
  for (const s of [-1, 1]) {
    suit.oval(navy, s * .245, -.369, .287, .045, .258, .047, -s * .28);
    fittings.add(new THREE.BoxGeometry(.111, .078, .041), copper,
      s * .261, -.32, .331, 0, 0, -s * .28);
    suit.add(new THREE.BoxGeometry(.077, .042, .043), navy,
      s * .261, -.32, .338, 0, 0, -s * .28);
  }
  suit.add(new THREE.TorusGeometry(.374, .019, 8, 36).scale(1, 1.075, 1),
    navy, 0, -.386, 0, 0, PI / 2);
  fittings.add(new THREE.CylinderGeometry(.123, .123, .055, 8), copper,
    0, -.423, .395, PI / 2);
  fittings.ring(brass, 0, -.423, .425, .076, .012);
  suit.oval(0x075065, 0, -.423, .424, .073, .073, .019);
  lamps.oval(0x15ecf4, 0, -.423, .439, .056, .056, .021);
  lamps.oval(0xdaffff, -.012, -.411, .459, .019, .019, .005);

  // Offset the turbine so its luminous intake reads past the left shoulder.
  const pack = joint(body, 'Turbine', -.445, -.36, -.206);
  pack.rotation.y = -.72;
  const housing = batch(pack, metal), core = batch(pack, light);
  housing.oval(aqua, 0, 0, 0, .282, .292, .17, 0, 28);
  housing.ring(0x006173, 0, 0, .128, .169, .035);
  housing.ring(0x50faff, 0, 0, .153, .15, .012);
  core.oval(0x00d7ea, 0, 0, .156, .144, .144, .033);
  core.oval(0x94ffff, 0, 0, .18, .102, .102, .023);
  core.oval(0xffffff, 0, 0, .2, .057, .057, .011);
  for (let i = 0; i < 10; i++) {
    const a = i * tau / 10;
    housing.oval(i % 2 ? copper : navy, .226 * cos(a), .226 * sin(a), .103,
      .018, i % 2 ? .018 : .043, .014, a);
  }
  housing.finish();
  core.finish();
  suit.ring(navy, 0, -.135, 0, .445, .052, true);
  fittings.add(new THREE.CylinderGeometry(.482, .471, .066, 64), copper, 0, -.091, 0);
  fittings.ring(brass, 0, -.06, 0, .479, .009, true);
  for (let i = -3; i <= 3; i++) {
    fittings.oval(brass, .48 * sin(i * .397), -.092, .48 * cos(i * .397), .015, .015, .015);
  }
  fittings.add(new THREE.BoxGeometry(.13, .066, .035), brass, 0, -.099, .484);
  fittings.add(new THREE.BoxGeometry(.072, .039, .026), copper, 0, -.099, .508);
  suit.finish();
  fittings.finish();
  lamps.finish();
}

function limb(body, side, arm, satin) {
  const pivot = arm ? joint(body, 'Shoulder', side * .342, -.29, .145)
    : joint(body, 'Hip', side * .162, -.631, 0);
  const b = batch(pivot, satin);
  const length = arm ? .32 : .205;
  b.oval(gold, 0, -length * .45, 0, .121, length * .82, .122);
  for (let i = 0; i < 3; i++) {
    b.ring(i === 2 ? 0xe58912 : 0xffc034, 0, -length * (.39 + .21 * i), 0,
      .1 - i * .005, .026, true);
  }
  b.ring(navy, 0, -length, 0, .091, .027, true);
  b.oval(arm ? navy : ink, 0, -length - .084, .023, .11, .129, arm ? .108 : .143);
  if (arm) {
    b.oval(0x344268, side * .055, -length - .087, .083, .063, .078, .056);
    b.ring(0x455679, 0, -length - .035, 0, .097, .012, true);
  } else {
    b.oval(copper, 0, -length - .111, .129, .086, .071, .044);
    b.oval(0x090d19, 0, -length - .185, .031, .103, .038, .141);
    b.ring(copper, 0, -length - .02, 0, .093, .011, true);
  }
  b.finish();
  return pivot;
}

function bubble(body) {
  const dome = joint(body, 'Bubble', 0, .36);
  const glass = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec3 N, V;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        N = normalMatrix * normal;
        V = isOrthographic ? vec3(0.,0.,1.) : -eye.xyz;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      varying vec3 N, V;
      void main() {
        vec3 n = normalize(N);
        float edge = 1. - max(0., dot(n, normalize(V)));
        float rim = pow(edge, 3.);
        vec3 tint = mix(vec3(.12,.77,1.), vec3(1.,.69,.45), smoothstep(.1,.94,n.x));
        gl_FragColor = vec4(tint, .022 + .74 * rim + .22 * exp(-900.*pow(abs(edge-.76),2.)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(.65, 64, 40, 0, tau, 0,
    Math.acos(-.44 / .65)), glass);
  shell.renderOrder = 2;
  dome.add(shell);
  const shine = batch(dome, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: .8, depthWrite: false,
  }));
  function streak(a, length, width, color) {
    const strip = new THREE.SphereGeometry(1, 24, 10);
    const p = strip.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = a + length * p.getX(i), r = .572 + width * p.getY(i);
      p.setXYZ(i, r * cos(t), r * sin(t), Math.sqrt(.652 ** 2 - r * r) + .002 * p.getZ(i));
    }
    shine.add(strip, color, 0, 0, 0);
  }
  streak(1.04, .29, .026, 0xfff7e6);
  streak(.57, .112, .012, 0xffffff);
  streak(2.58, .24, .009, 0xaafaff);
  shine.finish().renderOrder = 3;
}

// All moving joints live below the caller-owned placement transform.
export function createPilot() {
  const group = new THREE.Group();
  group.name = 'Pippa Thrum';
  const body = joint(group, 'Flight');
  const head = joint(body, 'Pippa', 0, .36);
  const surface = (roughness, metalness) => new THREE.MeshStandardMaterial({
    vertexColors: true, roughness, metalness,
  });
  const satin = surface(.59, .04), metal = surface(.3, .46), gloss = surface(.19, .08);
  const light = new THREE.MeshBasicMaterial({ vertexColors: true });
  const coat = quillCoat(head, satin);
  const { eyes, cheeks, mouth } = makeFace(head, satin, gloss, light);
  mouth.rotation.x = .33;
  makeSuit(body, satin, metal, light);
  bubble(body);
  const sides = [-1, 1].map(side => ({
    side, arm: limb(body, side, true, satin), leg: limb(body, side, false, satin),
  }));

  function animate(time, { speed = 0, charge = 0, steer = 0, celebrate = 0, hurt = 0 } = {}) {
    const cheer = celebrate * (1 - hurt);
    const rush = speed * (1 - celebrate);
    const wave = sin(12 * time), flutter = sin(34 * time);
    const breath = sin(3 * time);
    const squash = .15 * charge + .21 * hurt;
    body.scale.set(1 + .38 * squash, 1 - squash, 1 + .29 * squash);
    body.position.y = .012 * breath - squash * .7 + cheer * (.09 + .08 * wave);
    body.rotation.z = -.07 - .34 * rush - .18 * steer + .19 * cheer * wave + .12 * hurt * flutter;
    head.rotation.set(-.05 - .11 * cheer + .09 * charge, .31 + .12 * rush + .09 * steer,
      .13 + .2 * rush + .11 * cheer * cos(12 * time), 'YXZ');
    coat.rotation.z = rush * (.095 + .023 * flutter) - .07 * charge;
    coat.scale.set(1 + .035 * rush, 1 - .09 * rush + .04 * charge, 1);
    cheeks.scale.set(1 + .04 * rush * flutter, 1 + .22 * rush * wave, 1);
    const blink = Math.min(1, Math.abs(sin(time * 1.21 + 1.4)) * 10);
    eyes.scale.y = .065 + blink * (.935 - .43 * charge - .17 * rush) * (1 - hurt);
    eyes.position.y = -.045 + .012 * charge + .009 * cheer;
    mouth.scale.set(1 + .14 * cheer - .34 * hurt,
      (1 + .17 * rush + .19 * cheer + .04 * wave) * (1 - .72 * charge) * (1 - .85 * hurt), 1);

    for (const { side, arm, leg } of sides) {
      const reach = side > 0 ? 1.86 : -.82;
      const swing = reach + .08 * breath + rush * ((side > 0 ? .43 : .86) + .09 * wave) - side * .65 * charge;
      arm.rotation.set(-.45 - (side < 0 ? .89 * rush : 0) - .26 * charge, 0,
        swing * (1 - cheer) + cheer * side * (2.31 + .24 * wave) + .21 * steer, 'ZXY');
      leg.rotation.set(-.12 + side * (.18 + .12 * rush), 0,
        side * (.23 + .34 * charge + cheer * (.54 + .3 * wave))
        - rush * (.95 + side * (.13 * wave - .18)) + .13 * hurt * flutter, 'ZXY');
    }
  }
  animate(0);
  return { group, animate };
}
