// Gjerder langs kanten der bilene ikke kan kjøre lenger ut (i stedet for en usynlig vegg),
// og kuer som beiter på jordene bak gjerdet.
import * as THREE from 'three';

const toon = (c) => new THREE.MeshToonMaterial({ color: c });

/**
 * Gjerdet står akkurat der bilene stoppes (track.halfWidth + track.barrier).
 * Det står ikke der snarveiene går ut, inne i hus, eller der en annen del av løypa ligger.
 */
export function buildFences(scene, world, places) {
  const tr = world.track, n = tr.count;
  const d = tr.halfWidth + tr.barrier - 1 + 0.9; // litt utenfor der bilen stopper
  const STEP = 3;
  const posts = [], rails = [];
  for (const side of [-1, 1]) {
    let prev = null;
    for (let i = 0; i < n; i += STEP) {
      const p = tr.samples[i], t = tr.tangents[i];
      const x = p.x - t.z * d * side, z = p.z + t.x * d * side;
      let ok = true;
      if (tr.water?.[i]) ok = false;                                  // vannet har bøyer i stedet
      else if (tr.nearest(x, z, i).dist < d - 1.5) ok = false;       // en annen del av løypa er nærmere
      else if (tr.extraRoad?.(x, z)) ok = false;                     // snarvei eller bedehus-felt går ut her
      else if (tr.shortcuts?.some((sc) => sc.poly.project(x, z).d < 7)) ok = false;
      else if (world.collider.isInside(x, z, 0.6)) ok = false;       // hus står her (huset er hinderet)
      else if (places?.blocked?.(x, z, 0.6)) ok = false;
      if (!ok) { prev = null; continue; }
      const y = world.hf.at(x, z);
      posts.push([x, y, z]);
      if (prev && Math.hypot(x - prev[0], z - prev[2]) < STEP * 2.2) rails.push([prev, [x, y, z]]);
      prev = [x, y, z];
    }
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const postGeo = new THREE.BoxGeometry(0.22, 1.3, 0.22); postGeo.translate(0, 0.65, 0);
  const postMesh = new THREE.InstancedMesh(postGeo, toon('#7c4a26'), posts.length);
  posts.forEach(([x, y, z], k) => { m.makeTranslation(x, y, z); postMesh.setMatrixAt(k, m); });
  scene.add(postMesh);

  // to hvite planker mellom stolpene
  const railGeo = new THREE.BoxGeometry(1, 0.16, 0.08);
  const railMesh = new THREE.InstancedMesh(railGeo, toon('#f5f0e6'), rails.length * 2);
  let k = 0;
  for (const [a, b] of rails) {
    const dx = b[0] - a[0], dz = b[2] - a[2], dy = b[1] - a[1], L = Math.hypot(dx, dz);
    q.setFromEuler(new THREE.Euler(0, Math.atan2(-dz, dx), Math.atan2(dy, L), 'YZX'));
    for (const h of [0.55, 1.05]) {
      v.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + h, (a[2] + b[2]) / 2);
      s.set(Math.hypot(L, dy) + 0.1, 1, 1);
      m.compose(v, q, s); railMesh.setMatrixAt(k++, m);
    }
  }
  railMesh.count = k;
  scene.add(railMesh);
  return { posts: posts.length, rails: rails.length };
}

// ---------------- kuer ----------------

function cowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#1f2937';
  for (const [x, y, r] of [[30, 30, 18], [90, 50, 22], [50, 95, 16], [105, 105, 12], [10, 80, 10]]) {
    g.beginPath(); g.ellipse(x, y, r, r * 0.8, 0.6, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeCow(mats) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 2.0), mats.spots); body.position.y = 1.15; g.add(body);
  for (const [x, z] of [[-0.38, 0.7], [0.38, 0.7], [-0.38, -0.7], [0.38, -0.7]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.7, 0.22), mats.white); leg.position.set(x, 0.35, z); g.add(leg);
  }
  const head = new THREE.Group(); head.position.set(0, 1.45, 1.15); g.add(head);
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.65, 0.7), mats.white));
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.36, 0.25), mats.pink); snout.position.set(0, -0.15, 0.45); head.add(snout);
  for (const sx of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3, 5), mats.horn); horn.position.set(sx * 0.25, 0.42, -0.1); horn.rotation.z = -sx * 0.4; head.add(horn);
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.16), mats.spots); ear.position.set(sx * 0.45, 0.15, -0.1); head.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), mats.dark); eye.position.set(sx * 0.2, 0.1, 0.36); head.add(eye);
  }
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), mats.white); tail.position.set(0, 1.0, -1.02); g.add(tail);
  g.userData.head = head;
  return g;
}

/** Noen kuer på jordene like bak gjerdet. Returnerer et objekt med animate(dt). */
export function buildCows(scene, world, count = 26) {
  const tr = world.track, hf = world.hf, n = tr.count;
  const mats = { spots: toon('#ffffff'), white: toon('#f8fafc'), pink: toon('#f9a8b4'), horn: toon('#e7e5e4'), dark: toon('#111827') };
  mats.spots.map = cowTexture();
  const cows = [];
  let seed = 777; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const minD = tr.halfWidth + tr.barrier + 2.5;
  for (let tries = 0; tries < 3000 && cows.length < count; tries++) {
    const i = Math.floor(rnd() * n), side = rnd() < 0.5 ? -1 : 1, d = minD + 1 + rnd() * 16;
    const p = tr.samples[i], t = tr.tangents[i];
    const x = p.x - t.z * d * side, z = p.z + t.x * d * side;
    const type = hf.type(x, z);
    if (type !== 3 && type !== 0) continue;                          // på jorde/eng
    if (tr.nearest(x, z).dist < minD) continue;
    if (world.collider.isInside(x, z, 3)) continue;
    if (cows.some((c) => Math.hypot(c.x - x, c.z - z) < 40)) continue; // flokkene står spredt
    // en liten flokk på 2–3
    const herd = 1 + Math.floor(rnd() * 3);
    for (let h = 0; h < herd && cows.length < count; h++) {
      const cx = x + (rnd() - 0.5) * 8, cz = z + (rnd() - 0.5) * 8;
      if (tr.nearest(cx, cz).dist < minD || world.collider.isInside(cx, cz, 2)) continue;
      if (world.plan.treeFree?.some((zn) => world.plan.near(cx, cz, zn) < zn.r + 6)) continue; // ikke på tunet ved Berg vest
      const cow = makeCow(mats);
      cow.position.set(cx, hf.at(cx, cz), cz); cow.rotation.y = rnd() * Math.PI * 2; cow.scale.setScalar(1.6);
      scene.add(cow);
      cows.push({ x: cx, z: cz, herd: i, mesh: cow, ph: rnd() * 10 });
    }
  }
  let t = 0;
  return {
    count: cows.length,
    animate(dt) {
      t += dt;
      for (const c of cows) { // beiter: hodet ned og opp i ny og ne
        const a = Math.max(0, Math.sin(t * 0.5 + c.ph));
        c.mesh.userData.head.rotation.x = a * 0.7;
        c.mesh.userData.head.position.y = 1.45 - a * 0.35;
      }
    },
  };
}
