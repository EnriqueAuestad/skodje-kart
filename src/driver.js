// Sjåførfigurene, bygget fra content/characters.json (farger, hårstil, briller).
import * as THREE from 'three';

const toon = (color) => new THREE.MeshToonMaterial({ color });

/** Ujevn, gråbrun leirklump (i hånden og når den kastes). */
const CLAY_GEO = new THREE.IcosahedronGeometry(1, 2);
{
  const p = CLAY_GEO.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const s = 1 + 0.13 * Math.sin(x * 4 + y * 3) + 0.1 * Math.sin(z * 5 - y * 4);
    p.setXYZ(i, x * s, y * s * 0.88, z * s);
  }
  CLAY_GEO.computeVertexNormals();
}
export function makeClay(size) {
  const m = new THREE.Mesh(CLAY_GEO, toon(0x85766a));
  m.scale.setScalar(size);
  return m;
}

export function makeDriver(character) {
  const c = {
    hud: '#f6d2b8', har: '#d9481c', genser: '#2563eb', harstil: 'lang', briller: false,
    ...(character || {}),
  };
  const g = new THREE.Group();

  // kropp
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.75, 12), toon(c.genser));
  torso.position.y = 0.55; g.add(torso);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.6, 8), toon(c.genser));
  arm.position.set(0.32, 0.65, 0.3); arm.rotation.x = 1.1; arm.rotation.z = -0.2; g.add(arm);
  g.userData.arm = arm; // (skjules i kanoen, der armene følger åra)
  // kastearmen dreier om skulderen, så den kan løftes og kaste leire
  const throwArm = new THREE.Group(); throwArm.position.set(-0.26, 0.52, 0.04); throwArm.rotation.set(1.1, 0, 0.2); g.add(throwArm);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.6, 8), toon(c.genser)); sleeve.position.y = 0.3; throwArm.add(sleeve);
  const clay = new THREE.Group(); clay.position.y = 0.72; clay.visible = false; throwArm.add(clay);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), toon(c.hud)); hand.position.y = -0.1;
  const lump = makeClay(0.32); lump.position.y = 0.18; clay.add(hand, lump);

  // hode (stort, tegneserie)
  const head = new THREE.Group(); head.position.y = 1.25; g.add(head);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 16), toon(c.hud));
  face.scale.set(1, 1.05, 0.95); head.add(face);

  // hår
  const hairMat = toon(c.har);
  const cap = () => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
    m.position.set(0, 0.04, -0.04); m.rotation.x = -0.25; head.add(m);
  };
  switch (c.harstil) {
    case 'lang': {
      cap();
      const back = new THREE.Mesh(new THREE.SphereGeometry(0.44, 16, 12), hairMat);
      back.scale.set(1.05, 1.15, 0.7); back.position.set(0, -0.1, -0.2); head.add(back);
      for (const s of [-1, 1]) {
        const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), hairMat);
        tuft.scale.set(0.8, 1.5, 0.8); tuft.position.set(s * 0.42, -0.25, -0.05); head.add(tuft);
      }
      break;
    }
    case 'kort': cap(); break;
    case 'hestehale': {
      cap();
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), hairMat);
      tail.scale.set(0.8, 1.8, 0.8); tail.position.set(0, -0.05, -0.55); tail.rotation.x = 0.5; head.add(tail);
      break;
    }
    case 'krøller': case 'kroller': {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2, r = 0.36;
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), hairMat);
        b.position.set(Math.cos(a) * r, 0.2 + Math.sin(i * 1.7) * 0.08, Math.sin(a) * r - 0.06);
        if (b.position.z > 0.25) b.position.y += 0.12; // ikke over øynene
        head.add(b);
      }
      const top = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), hairMat);
      top.position.set(0, 0.3, -0.05); head.add(top);
      break;
    }
    case 'lue': {
      const hat = new THREE.Mesh(new THREE.SphereGeometry(0.47, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), toon(c.luefarge || '#dc2626'));
      hat.position.y = 0.06; hat.rotation.x = -0.15; head.add(hat);
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), toon('#ffffff'));
      pom.position.set(0, 0.55, -0.05); head.add(pom);
      const brim = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.06, 6, 20), toon('#ffffff'));
      brim.rotation.x = Math.PI / 2 - 0.15; brim.position.y = 0.08; head.add(brim);
      break;
    }
    default: break; // skallet
  }

  // øyne
  const white = toon(0xffffff), pupil = toon(0x1e293b);
  const eye = (x) => {
    const e = new THREE.Group(); e.position.set(x, 0.06, 0.36); head.add(e);
    e.add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), white));
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), pupil); p.position.z = 0.07; e.add(p);
    return e;
  };
  eye(-0.15);
  eye(0.16);
  if (c.briller) {
    const frame = toon(0x111827);
    for (const x of [-0.15, 0.16]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 6, 16), frame);
      ring.position.set(x, 0.06, 0.43); head.add(ring);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.02), frame);
    bridge.position.set(0, 0.08, 0.44); head.add(bridge);
  }

  // nese og smil
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), toon(0xeeb89c));
  nose.position.set(0, -0.06, 0.42); head.add(nose);
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 6, 14, Math.PI), toon(0x9f1239));
  smile.position.set(0, -0.18, 0.37); smile.rotation.z = Math.PI; head.add(smile);

  g.scale.setScalar(0.85);
  g.userData.head = head;
  g.userData.torso = torso; // (beveger seg for seg i svingene, slås ikke sammen med resten)
  g.userData.throwArm = throwArm; g.userData.clay = clay; // (kaster leire)

  // lite liv: lener seg i svingene og kaster leire
  g.userData.holdClay = false; g.userData.kast = 0; // settes av gjenstander (kast går fra 0 til 1)
  g.userData.lean = (steer) => {
    head.rotation.z = steer * 0.25;
    head.rotation.y = -steer * 0.2;
    torso.rotation.z = steer * 0.08;
    // leire: armen løftes bakover, så kastes klumpen fremover
    const s = g.userData.kast, hold = g.userData.holdClay;
    let ax = hold ? 0.35 : 1.1, az = hold || s > 0 ? 0.8 : 0.2, nod = 0;
    if (s > 0) {
      if (s < 0.45) { const f = Math.sin((s / 0.45) * Math.PI / 2); ax = 0.35 - 1.15 * f; nod = -0.25 * f; }  // bakover
      else if (s < 0.65) { const f = (s - 0.45) / 0.2; ax = -0.8 + 2.4 * f; nod = -0.25 + 0.6 * f; }            // kaster
      else { const f = (s - 0.65) / 0.35; ax = 1.6 + ((hold ? 0.35 : 1.1) - 1.6) * f; nod = 0.35 * (1 - f); }     // tilbake
    }
    throwArm.rotation.set(ax, 0, az);
    throwArm.scale.y = hold || s > 0 ? 1.15 : 1;
    clay.visible = hold || s > 0;
    lump.visible = s > 0 ? s < 0.6 : hold;
    head.rotation.x = nod * 0.5;
    torso.rotation.x = nod * 0.5;
  };
  return g;
}
