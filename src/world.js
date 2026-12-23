// Skodje-verdenen: terreng, sjø, hus, trær, småveier, kjente steder og målportal.
// Data kommer fra kartfila til banen, f.eks. data/skodje-map.json (laget av tools/build_map.py fra OpenStreetMap
// og Kartverket), og fra stedene og ruta til banen (content/baner.json sier hvilke filer; løypa i editor.html).
import * as THREE from 'three';
import { Track } from './track.js';
import { buildSky } from './sky.js';
import { HeightField } from './heightfield.js';
import { planPlaces } from './places.js';

const toon = (color) => new THREE.MeshToonMaterial({ color });
let seed = 12345;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** bane: en oppføring fra content/baner.json ({ kart, steder, rute }). */
export async function loadWorld(scene, bane = { kart: 'data/skodje-map.json', steder: 'content/landmarks.json', rute: 'content/rute.json' }) {
  const [map, landmarks, rute] = await Promise.all([
    fetch(bane.kart, { cache: 'no-store' }).then((r) => r.json()),
    fetch(bane.steder, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ steder: [] })),
    fetch(bane.rute, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
  ]);

  const track = new Track(map.track, { width: 14, barrier: 12 });
  track.setAir(bane.luft);
  const P = map.projection;
  const fromLatLon = (lat, lon) => ({ x: (lon - P.lonc) * P.lon_m * P.scale, z: (P.latc - lat) * P.lat_m * P.scale });
  // stedene (fase 6) bestemmer hvor det må være plass, f.eks. snarveien gjennom bedehuset
  const plan = planPlaces(track, fromLatLon, landmarks.steder || [], rute.snarveier || landmarks.snarveier || []);
  const hf = new HeightField(map.terrain, track, { extra: plan.flatPoints });
  track.heightFn = (x, z) => hf.at(x, z);

  buildTerrain(scene, hf, plan);
  // ingen brøytestikker i snarveien gjennom bedehuset eller under teltet i mål
  track.poleSkip = (x, z) => plan.zones.some((zn) => zn.r >= 8 && plan.near(x, z, zn) < 6) || !!plan.poleFree?.(x, z);
  track.build(scene);
  buildSky(scene, track);
  buildSmallRoads(scene, map.roads, hf, track, plan);
  const buildings = map.buildings.map((b) => ({ ...b, color: houseColor(b) }));
  const placedLandmarks = applyLandmarks(scene, landmarks.steder || [], buildings, fromLatLon, hf, track, plan);
  const kept = buildings.filter((b) => !plan.blocks(b));
  const collider = buildBuildings(scene, kept, hf);
  buildTrees(scene, hf, track, collider, plan);
  buildBackdrop(scene, hf);

  return { track, hf, collider, map, landmarks: placedLandmarks, fromLatLon, plan, bane };
}

// ---------------- terreng ----------------

const TYPE_COLORS = {
  0: [0.48, 0.74, 0.33], 1: [0.27, 0.52, 0.25], 2: [0.82, 0.76, 0.55], 3: [0.62, 0.80, 0.36],
  4: [0.50, 0.72, 0.38], 5: [0.55, 0.58, 0.36], 6: [0.52, 0.76, 0.36],
};

function buildTerrain(scene, hf, plan) {
  const step = 2; // hver 2. celle = 4 meter
  const nx = Math.floor((hf.nx - 1) / step) + 1, nz = Math.floor((hf.nz - 1) / step) + 1;
  const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = hf.x0 + i * step * hf.cell, z = hf.z0 + j * step * hf.cell;
    const y = hf.h[(j * step) * hf.nx + i * step];
    pos.set([x, y, z], k * 3);
    let c = TYPE_COLORS[hf.type(x, z)] || TYPE_COLORS[0];
    const d = hf.roadDist[(j * step) * hf.nx + i * step];
    if (y < 1.2) c = [0.86, 0.80, 0.60];                 // strand
    else if (d < 10.5) c = [0.66, 0.60, 0.48];           // grusskulder langs veien
    const own = plan?.groundColor?.(x, z);                 // egne steder (f.eks. gressbakken ved Berg vest)
    if (own) c = own;
    const v = 0.93 + rnd() * 0.12;
    col.set([c[0] * v, c[1] * v, c[2] * v], k * 3);
  }
  const idx = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));

  // sjøen (Skodjevika / fjorden)
  const w = hf.nx * hf.cell, d = hf.nz * hf.cell;
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(w + 4000, d + 4000),
    new THREE.MeshLambertMaterial({ color: 0x3b82c4 }));
  sea.rotation.x = -Math.PI / 2; sea.position.set(hf.x0 + w / 2, 0.3, hf.z0 + d / 2);
  scene.add(sea);
}

// ---------------- småveier (bare pynt) ----------------

function buildSmallRoads(scene, roads, hf, track, plan) {
  const pos = [], idx = [];
  const widthOf = { primary: 9, secondary: 7, tertiary: 6, residential: 4.5, unclassified: 4.5, service: 3, track: 3 };
  for (const r of roads) {
    const w = (widthOf[r.type] || 4) / 2;
    // del opp hver vei i biter på ca 2 m
    const pts = [];
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 2));
      for (let k = 0; k < n; k++) pts.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
    }
    pts.push(r.pts[r.pts.length - 1]);
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const base = pos.length / 3;
        run.forEach(([x, z], i) => {
          const [px, pz] = run[Math.max(0, i - 1)], [nx_, nz_] = run[Math.min(run.length - 1, i + 1)];
          let dx = nx_ - px, dz = nz_ - pz; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
          for (const s of [-1, 1]) { const X = x - dz * w * s, Z = z + dx * w * s; pos.push(X, hf.at(X, Z) + 0.1, Z); }
          if (i < run.length - 1) { const a = base + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        });
      }
      run = [];
    };
    // ikke tegn veien der den ligger under løypa, eller går like ved siden av og parallelt med den
    // (da ville det se ut som en ekstra vei rett ved løypa)
    pts.forEach((p, i) => {
      const d = hf.distToRoad(p[0], p[1]);
      if (d < track.halfWidth + 1.5) return flush();
      if (plan?.treeFree?.some((zn) => plan.near(p[0], p[1], zn) < zn.r)) return flush(); // eget sted tegner sin egen vei
      if (d < track.halfWidth + 12) {
        const q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
        const dx = q[0] - o[0], dz = q[1] - o[1], L = Math.hypot(dx, dz) || 1;
        const nr = track.nearest(p[0], p[1]);
        const t = track.tangents[nr.index];
        if (Math.abs((dx * t.x + dz * t.z) / L) > 0.8) return flush();
      }
      run.push(p);
    });
    flush();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x8a919b, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
}

// ---------------- hus ----------------

const PALETTE = ['#f8fafc', '#f8fafc', '#f1f5f9', '#fde68a', '#b91c1c', '#e5e7eb', '#bfdbfe', '#fef3c7', '#d1fae5', '#ffffff'];
function houseColor(b) {
  if (b.kind === 'farm' || b.kind === 'barn' || b.kind === 'farm_auxiliary') return '#a3261f';
  if (['retail', 'commercial', 'industrial', 'warehouse'].includes(b.kind)) return ['#d6d3d1', '#cbd5e1', '#e7e5e4'][b.id % 3];
  return PALETTE[b.id % PALETTE.length];
}

function applyLandmarks(scene, steder, buildings, fromLatLon, hf, track, plan) {
  const placed = [];
  for (const s of steder) {
    if (typeof s.lat !== 'number' || typeof s.lon !== 'number') continue;
    const { x, z } = fromLatLon(s.lat, s.lon);
    if (plan.ownPlace?.(s)) { placed.push({ ...s, x, z, building: null }); continue; } // bygges i places.js
    let best = null, bd = 22;
    for (const b of buildings) { const d = Math.hypot(b.x - x, b.z - z); if (d < bd) { bd = d; best = b; } }
    if (!best && hf.distToRoad(x, z) > track.halfWidth + 9 && hf.at(x, z) > 1) {
      best = { id: -1, x, z, w: 12, d: 16, rot: 0, h: 7, flat: false, kind: 'landmark', name: s.navn };
      buildings.push(best);
    }
    if (best && s.husfarge) best.color = s.husfarge;
    if (best && best.h < 7) best.h = 7;
    const where = best || { x, z, h: 4 };
    if (s.vis_skilt !== false && !plan.ownSign(s)) {
      const sign = makeSign(s.tekst || s.navn);
      sign.position.set(where.x, hf.at(where.x, where.z) + where.h + 5, where.z);
      scene.add(sign);
    }
    placed.push({ ...s, x: where.x, z: where.z, building: best });
  }
  return placed;
}

function makeSign(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(255,255,255,.92)'; g.strokeStyle = '#1e3a8a'; g.lineWidth = 8;
  g.beginPath(); g.roundRect(6, 6, 500, 116, 28); g.fill(); g.stroke();
  g.fillStyle = '#1e3a8a'; g.font = 'bold 54px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 54; while (g.measureText(text).width > 470 && size > 20) { size -= 4; g.font = `bold ${size}px "Trebuchet MS", sans-serif`; }
  g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  s.scale.set(16, 4, 1);
  return s;
}

function buildBuildings(scene, buildings, hf) {
  const n = buildings.length;
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  // saltak: trekantet prisme langs husets lengste side (lokal x)
  const roofShape = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 0.5)]);
  const roof = new THREE.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false });
  roof.translate(0, 0, -0.5); roof.rotateY(Math.PI / 2);
  const walls = new THREE.InstancedMesh(box, new THREE.MeshToonMaterial({ color: 0xffffff }), n);
  const roofs = new THREE.InstancedMesh(roof, new THREE.MeshToonMaterial({ color: 0xffffff }), n);
  const flats = new THREE.InstancedMesh(box, new THREE.MeshToonMaterial({ color: 0xffffff }), n);
  const doors = new THREE.InstancedMesh(box, toon(0x5b3a24), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const roofColors = [0x374151, 0x4b5563, 0x7f1d1d, 0x1f2937];
  let rw = 0, rf = 0;
  const grid = new Map(), CELL = 32;
  buildings.forEach((b, i) => {
    // grunnmur: laveste punkt under huset, så det ikke svever
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    let base = Infinity;
    for (const [u, v] of [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5], [0, 0]]) {
      const x = b.x + u * b.w * c + v * b.d * s, z = b.z - u * b.w * s + v * b.d * c;
      base = Math.min(base, hf.at(x, z));
    }
    b.y = base - 0.5;
    q.setFromAxisAngle(up, b.rot);
    m.compose(new THREE.Vector3(b.x, b.y, b.z), q, new THREE.Vector3(b.w, b.h + 0.5, b.d));
    walls.setMatrixAt(i, m); walls.setColorAt(i, col.set(b.color));
    const top = b.y + b.h + 0.5;
    if (b.flat) {
      m.compose(new THREE.Vector3(b.x, top, b.z), q, new THREE.Vector3(b.w + 0.6, 0.5, b.d + 0.6));
      flats.setMatrixAt(rf, m); flats.setColorAt(rf++, col.set(0x6b7280));
    } else {
      // tak langs lengste side
      const long = b.w >= b.d;
      const q2 = new THREE.Quaternion().setFromAxisAngle(up, b.rot + (long ? 0 : Math.PI / 2));
      const L = long ? b.w : b.d, W = long ? b.d : b.w;
      m.compose(new THREE.Vector3(b.x, top, b.z), q2, new THREE.Vector3(L + 0.6, Math.min(W, 10) * 0.9, W + 1));
      roofs.setMatrixAt(rw, m); roofs.setColorAt(rw++, col.set(roofColors[Math.abs(b.id) % roofColors.length]));
    }
    // dør på langsiden
    m.compose(new THREE.Vector3(b.x + s * (b.d / 2), b.y + 0.5, b.z + c * (b.d / 2)), q, new THREE.Vector3(1.2, 2.4, 0.2));
    doors.setMatrixAt(i, m);
    // kollisjon
    const key = `${Math.floor(b.x / CELL)},${Math.floor(b.z / CELL)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(b);
  });
  roofs.count = rw; flats.count = rf;
  scene.add(walls, roofs, flats, doors);

  return {
    buildings,
    /** Skyver en bil ut av hus den kjører inn i. */
    collide(kart) {
      const cx = Math.floor(kart.pos.x / CELL), cz = Math.floor(kart.pos.z / CELL);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
        for (const b of grid.get(`${i},${j}`) || []) {
          const c = Math.cos(b.rot), s = Math.sin(b.rot);
          const dx = kart.pos.x - b.x, dz = kart.pos.z - b.z;
          const u = dx * c - dz * s, v = dx * s + dz * c; // lokale akser
          const hu = b.w / 2 + 1.1, hv = b.d / 2 + 1.1;
          if (Math.abs(u) >= hu || Math.abs(v) >= hv) continue;
          const pu = hu - Math.abs(u), pv = hv - Math.abs(v);
          let nx, nz, push;
          if (pu < pv) { nx = c * Math.sign(u); nz = -s * Math.sign(u); push = pu; }
          else { nx = s * Math.sign(v); nz = c * Math.sign(v); push = pv; }
          kart.pos.x += nx * push; kart.pos.z += nz * push;
          const into = kart.vel.x * nx + kart.vel.y * nz;
          if (into < 0) { kart.vel.x -= nx * into * 1.3; kart.vel.y -= nz * into * 1.3; kart.bump = 0.3; }
        }
      }
    },
    isInside(x, z, pad = 2) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
        for (const b of grid.get(`${i},${j}`) || []) {
          const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = x - b.x, dz = z - b.z;
          if (Math.abs(dx * c - dz * s) < b.w / 2 + pad && Math.abs(dx * s + dz * c) < b.d / 2 + pad) return true;
        }
      }
      return false;
    },
  };
}

// ---------------- trær ----------------

function buildTrees(scene, hf, track, collider, plan) {
  const spruce = [], birch = [];
  const chance = { 1: 0.8, 0: 0.06, 6: 0.1, 3: 0.01, 4: 0.06, 5: 0.12, 2: 0 };
  const minRoad = track.halfWidth + track.barrier + 1.5;
  const x1 = hf.x0 + hf.nx * hf.cell, z1 = hf.z0 + hf.nz * hf.cell;
  for (let z = hf.z0 + 150; z < z1 - 150; z += 7) for (let x = hf.x0 + 150; x < x1 - 150; x += 7) {
    const px = x + (rnd() - 0.5) * 6, pz = z + (rnd() - 0.5) * 6;
    if (rnd() > (chance[hf.type(px, pz)] ?? 0.05)) continue;
    const y = hf.at(px, pz);
    if (y < 1.5 || hf.distToRoad(px, pz) < minRoad || collider.isInside(px, pz)) continue;
    if (plan?.treeFree?.some((zn) => plan.near(px, pz, zn) < zn.r)) continue;
    (rnd() < 0.7 ? spruce : birch).push([px, y, pz, 0.7 + rnd() * 0.8]);
  }
  const m = new THREE.Matrix4();
  // Ytelse: trærne deles i ruter på TILE x TILE meter. Hver rute er én tegning, og ruter som er
  // utenfor bildet (bak kameraet eller til siden) hoppes over. Ser likt ut. (?samle=0 = alt i én, som før)
  const TILE = /[?&]samle=0/.test(location.search) ? 1e9 : 220;
  const make = (list, geo, mat, yOff) => {
    const tiles = new Map();
    for (const t of list) {
      const key = Math.floor(t[0] / TILE) + ',' + Math.floor(t[2] / TILE);
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(t);
    }
    for (const part of tiles.values()) {
      const inst = new THREE.InstancedMesh(geo, mat, part.length);
      part.forEach(([x, y, z, s], i) => { m.makeScale(s, s, s).setPosition(x, y + yOff * s, z); inst.setMatrixAt(i, m); });
      inst.computeBoundingSphere();
      scene.add(inst);
    }
  };
  const trunk = new THREE.CylinderGeometry(0.3, 0.4, 2, 5);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x7c4a26 });
  make(spruce, trunk, trunkMat, 1);
  make(spruce, new THREE.ConeGeometry(2.3, 6.5, 7), toon(0x2f6e35), 5);
  make(birch, trunk, new THREE.MeshLambertMaterial({ color: 0xe7e5e4 }), 1);
  make(birch, new THREE.IcosahedronGeometry(2.4, 0), toon(0x65a30d), 4.2);
}

// ---------------- målportal ----------------

function buildFinishArch(scene, track) {
  const p = track.samples[0], t = track.tangents[0];
  const g = new THREE.Group();
  const span = track.width + 4;
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 7, 10), toon(0xffffff));
    post.position.set(s * span / 2, 3.5, 0); g.add(post);
  }
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const x = c.getContext('2d');
  for (let i = 0; i < 64; i++) for (let j = 0; j < 8; j++) { x.fillStyle = (i + j) % 2 ? '#111' : '#fff'; x.fillRect(i * 16, j * 16, 16, 16); }
  x.fillStyle = '#f97316'; x.fillRect(300, 10, 424, 108);
  x.fillStyle = '#fff'; x.font = 'bold 78px "Trebuchet MS", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('MÅL', 512, 68);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const banner = new THREE.Mesh(new THREE.BoxGeometry(span, 1.6, 0.2),
    [toon(0x111111), toon(0x111111), toon(0x111111), toon(0x111111),
      new THREE.MeshToonMaterial({ map: tex }), new THREE.MeshToonMaterial({ map: tex })]);
  banner.position.y = 6.6; g.add(banner);
  g.position.set(p.x, p.y, p.z);
  g.rotation.y = Math.atan2(t.x, t.z);
  scene.add(g);
}

// ---------------- fjell i horisonten ----------------

function buildBackdrop(scene, hf) {
  const cx = hf.x0 + hf.nx * hf.cell / 2, cz = hf.z0 + hf.nz * hf.cell / 2;
  const rock = new THREE.MeshLambertMaterial({ color: 0x64748b, flatShading: true });
  const snow = new THREE.MeshLambertMaterial({ color: 0xf8fafc, flatShading: true });
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + rnd() * 0.2, r = 1500 + rnd() * 400;
    const hgt = 260 + rnd() * 320, rad = 220 + rnd() * 180;
    const m = new THREE.Mesh(new THREE.ConeGeometry(rad, hgt, 6 + Math.floor(rnd() * 3)), rock);
    m.position.set(cx + Math.cos(a) * r, hgt / 2 - 5, cz + Math.sin(a) * r); m.rotation.y = rnd() * 3;
    scene.add(m);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.32, hgt * 0.32, 6), snow);
    cap.position.set(m.position.x, hgt - hgt * 0.16 - 5, m.position.z); cap.rotation.y = m.rotation.y;
    scene.add(cap);
  }
}
