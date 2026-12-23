// Luftetappen på bane 2: rampe og oppvind på toppen, en vei av skyer høyt over Skodje,
// og skyer rundt. Paraglideren og flyturen ned ligger i kart.js (og kamera.js).
import * as THREE from 'three';
import { SKY_EDGE } from './track.js';

const toon = (color, extra) => new THREE.MeshToonMaterial({ color, ...extra });

function rnd(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

/** Tekstur for skyveien: hvit med lyseblå kanter og prikkete midtlinje. */
function cloudRoadTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#f8fbff'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 300; i++) { x.fillStyle = Math.random() < 0.5 ? 'rgba(190,215,240,.35)' : 'rgba(255,255,255,.9)'; const r = 2 + Math.random() * 5; x.beginPath(); x.arc(Math.random() * 128, Math.random() * 128, r, 0, 7); x.fill(); }
  x.fillStyle = '#9ccaf0'; x.fillRect(0, 0, 8, 128); x.fillRect(120, 0, 8, 128);
  x.fillStyle = '#fbbf24'; for (let y = 0; y < 128; y += 32) x.fillRect(61, y, 6, 18);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function buildSky(scene, track) {
  const cfg = track.airCfg; if (!cfg) return null;
  const n = track.count, S = track.samples, T = track.tangents, hw = track.halfWidth;
  const root = new THREE.Group(); scene.add(root);
  const R = rnd(4242);
  const at = (i, lat) => { const j = ((Math.round(i) % n) + n) % n, p = S[j], t = T[j]; return { x: p.x - t.z * lat, z: p.z + t.x * lat, t }; };

  // ---- skyveien (fra litt før skyene starter til kanten der man tar paraglideren) ----
  {
    const from = cfg.sky - 6, to = cfg.glid, pos = [], uv = [], idx = [];
    for (let k = 0, i = from; i <= to; i++, k++) {
      const j = i % n, y = Math.max(track.airY[j], S[j].y) + 0.05;
      for (const off of [-hw - 1, hw + 1]) { const q = at(i, off); pos.push(q.x, y, q.z); }
      uv.push(0, i / 12, 1, i / 12);
      if (i < to) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    root.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: cloudRoadTexture(), side: THREE.DoubleSide, emissive: 0x334455 })));
  }

  // ---- skyputer: under veien, langs kantene (som høyballer), og spredt rundt ----
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const white = toon(0xffffff), shade = toon(0xe6eef7), blue = toon(0xd6e6f5);
  const puffs = [];
  const puff = (x, y, z, sx, sy, sz, mat = white) => puffs.push({ x, y, z, sx, sy, sz, mat });
  for (let i = cfg.sky - 4; i <= cfg.glid; i += 5) {
    const j = i % n, y = track.airY[j];
    // under veien: tykk, flat sky så veien ser ut til å ligge på den
    for (const lat of [-6, 0, 6]) { const q = at(i, lat); puff(q.x, y - 2.6, q.z, 6.5 + R() * 2, 2.6, 6.5 + R() * 2, R() < 0.5 ? shade : blue); }
    // kantene: runde skyballer der høyballene ville stått
    for (const s of [-1, 1]) {
      const q = at(i + R() * 2, s * (hw + SKY_EDGE + 3.2)); // like utenfor der bilen kan kjøre
      const r = 1.6 + R() * 1.0; puff(q.x, y + r * 0.5, q.z, r, r * 0.8, r);
      const q2 = at(i + 2.5, s * (hw + SKY_EDGE + 6 + R() * 4)); puff(q2.x, y - 0.8, q2.z, 3.5, 1.4, 3.5, shade);
    }
  }
  // løse skyer rundt skybanen (ikke oppå veien)
  for (let k = 0; k < 170; k++) {
    const i = cfg.sky - 60 + Math.floor(R() * (cfg.glid - cfg.sky + 300));
    const side = R() < 0.5 ? -1 : 1, lat = side * (hw + track.barrier + 12 + R() * 140);
    const q = at(i, lat), y = (track.airCfg.skyY) - 35 + R() * 70;
    const big = 5 + R() * 9;
    for (let c = 0; c < 4; c++) puff(q.x + (R() - 0.5) * big * 2, y + (R() - 0.3) * big * 0.5, q.z + (R() - 0.5) * big * 2, big * (0.6 + R() * 0.5), big * 0.45, big * (0.6 + R() * 0.5), R() < 0.7 ? white : shade);
  }
  // alle skyputene i tre samlede meshes (én per farge), så det går raskt å tegne
  for (const mat of [white, shade, blue]) {
    const list = puffs.filter((p) => p.mat === mat);
    const inst = new THREE.InstancedMesh(puffGeo, mat, list.length);
    const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
    list.forEach((p, k) => { inst.setMatrixAt(k, m4.compose(p3.set(p.x, p.y, p.z), q4, s3.set(p.sx, p.sy, p.sz))); });
    root.add(inst);
  }

  // ---- hopprampen på toppen, med piler (følger høyden bilene får i track.airY) ----
  {
    const arrows = document.createElement('canvas'); arrows.width = 64; arrows.height = 128;
    const x = arrows.getContext('2d'); x.fillStyle = '#38bdf8'; x.fillRect(0, 0, 64, 128); x.fillStyle = '#ffffff';
    for (const y of [10, 70]) { x.beginPath(); x.moveTo(32, y); x.lineTo(56, y + 30); x.lineTo(42, y + 30); x.lineTo(42, y + 50); x.lineTo(22, y + 50); x.lineTo(22, y + 30); x.lineTo(8, y + 30); x.fill(); }
    const tex = new THREE.CanvasTexture(arrows); tex.colorSpace = THREE.SRGBColorSpace;
    const a = cfg.opp - cfg.ramp, b = cfg.opp, pos = [], uv = [], idx = [], side = [];
    for (let k = 0, i = a; i <= b; i++, k++) {
      const j = i % n, y = track.airY[j] + 0.08;
      for (const off of [-hw + 0.5, hw - 0.5]) { const q = at(i, off); pos.push(q.x, y, q.z); }
      uv.push(0, -(i - a) / 5, 1, -(i - a) / 5);
      if (i < b) { const c = k * 2; idx.push(c, c + 1, c + 2, c + 1, c + 3, c + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    root.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide })));
    // blå sidevanger fra bakken opp til rampekanten
    for (const s of [-1, 1]) for (let i = a; i < b; i += 1) {
      const q = at(i, s * (hw - 0.3)), j = i % n, top = track.airY[j], g = S[j].y - 0.5;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, top - g + 0.3, 1.05), toon(0x0ea5e9));
      m.position.set(q.x, (top + g) / 2 + 0.15, q.z); m.rotation.y = Math.atan2(q.t.x, q.t.z); root.add(m);
    }
  }

  // ---- oppvinden: ringer og vindstriper som stiger opp fra toppen ----
  {
    const wind = new THREE.Group(); root.add(wind);
    const mid = at(Math.round((cfg.opp + cfg.sky) / 2), 0), yb = S[cfg.opp % n].y, H = cfg.skyY - yb + 10;
    wind.position.set(mid.x, yb, mid.z);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
    const rings = [];
    for (let k = 0; k < 7; k++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(14 + k * 1.5, 0.35, 6, 40), ringMat);
      r.rotation.x = Math.PI / 2; r.userData.off = k / 7; wind.add(r); rings.push(r);
    }
    const streakMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
    const streaks = [];
    for (let k = 0; k < 40; k++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.15, 5 + R() * 6, 0.15), streakMat);
      s.userData = { a: R() * Math.PI * 2, r: 4 + R() * 16, off: R(), spd: 0.6 + R() * 0.6 }; wind.add(s); streaks.push(s);
    }
    // oppdateres hver gang ringene tegnes (ingen egen løkke trengs)
    rings[0].onBeforeRender = () => {
      const t = performance.now() / 1000;
      for (const r of rings) { const u = (t * 0.18 + r.userData.off) % 1; r.position.y = u * H; r.scale.setScalar(0.7 + u * 0.6); }
      for (const s of streaks) { const d = s.userData, u = (t * 0.3 * d.spd + d.off) % 1, a = d.a + t * 0.8; s.position.set(Math.cos(a) * d.r, u * H, Math.sin(a) * d.r); }
    };
  }
  return root;
}
