// Sjåførfigurene, bygget fra content/characters.json (farger, hårstil, briller).
import * as THREE from 'three';

const toon = (color) => new THREE.MeshToonMaterial({ color });

export function makeDriver(character) {
  const c = {
    hud: '#f6d2b8', har: '#d9481c', genser: '#2563eb', harstil: 'lang', briller: false,
    ...(character || {}),
  };
  const g = new THREE.Group();

  // kropp
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.75, 12), toon(c.genser));
  torso.position.y = 0.55; g.add(torso);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.6, 8), toon(c.genser));
    arm.position.set(s * 0.32, 0.65, 0.3); arm.rotation.x = 1.1; arm.rotation.z = -s * 0.2;
    g.add(arm);
  }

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

  // nese, smil og kinn (kinnene blåses opp av appelsinjuicen)
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), toon(0xeeb89c));
  nose.position.set(0, -0.06, 0.42); head.add(nose);
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 6, 14, Math.PI), toon(0x9f1239));
  smile.position.set(0, -0.18, 0.37); smile.rotation.z = Math.PI; head.add(smile);
  const cheeks = [-1, 1].map((s) => {
    const ch = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), toon(c.hud));
    ch.position.set(s * 0.26, -0.14, 0.24); ch.scale.setScalar(0.01); ch.visible = false; head.add(ch);
    return ch;
  });

  g.scale.setScalar(0.85);
  g.userData.head = head;
  g.userData.torso = torso; // (beveger seg for seg i svingene, slås ikke sammen med resten)
  g.userData.cheeks = cheeks; // (blåses opp av appelsinjuice)

  // lite liv: lener seg i svingene, kinn kan blåses opp
  let t = 0;
  g.userData.puff = 0; // 0..1 settes av gjenstander
  g.userData.lean = (steer) => {
    t += 0.016;
    head.rotation.z = steer * 0.25;
    head.rotation.y = -steer * 0.2;
    torso.rotation.z = steer * 0.08;
    const p = g.userData.puff;
    cheeks.forEach((ch, i) => {
      ch.visible = p > 0.01;
      const wobble = Math.sin(t * 14) * 0.25 * p;
      ch.scale.setScalar(0.01 + p * (1.1 + (i ? wobble : -wobble)));
    });
    if (p > 0.01) head.position.x = Math.sin(t * 14) * 0.08 * p;
    else head.position.x = 0;
    // spytt (appelsinjuice): nakken bakover, så hodet kraftig fremover, så tilbake
    const s = g.userData.spit || 0;
    let nod = 0;
    if (s > 0) {
      if (s < 0.5) nod = -0.75 * Math.sin((s / 0.5) * Math.PI / 2);            // bakover
      else if (s < 0.65) nod = -0.75 + 1.4 * ((s - 0.5) / 0.15);                 // smeller frem
      else nod = 0.65 * (1 - (s - 0.65) / 0.35);                                  // tilbake
    }
    head.rotation.x = nod;
    head.position.z = nod * 0.18;
    torso.rotation.x = nod * 0.35;
  };
  return g;
}
