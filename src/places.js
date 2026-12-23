// Stedene langs løypa (fase 6): bedehuset med snarvei, skolen med musikktime, mjølbakken,
// bondens marked og Gode bønner-teltet i mål. Tekster og utseende står i content/places.json.
import * as THREE from 'three';
import { makeDriver } from './driver.js';
import { sfx, setEcho, ambient, AMBIENT_FALLBACK } from './audio.js';
import { bakeStatic } from './bake.js';

const toon = (c) => new THREE.MeshToonMaterial({ color: c });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let seed = 777;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Avstand fra punkt til linjestykke, og hvor langt langs det (0..len). */
function segInfo(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const along = clamp((x - ax) * ux + (z - az) * uz, 0, len);
  return { d: Math.hypot(x - (ax + ux * along), z - (az + uz * along)), along, len };
}

/** Snarvei som en linje med knekkpunkter: lengde, nærmeste punkt og punkt ved avstand s. */
export function polyline(pts) {
  const segs = []; let len = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1], l = Math.hypot(b.x - a.x, b.z - a.z) || 1e-6;
    segs.push({ a, b, s0: len, len: l, ux: (b.x - a.x) / l, uz: (b.z - a.z) / l }); len += l;
  }
  return {
    pts, segs, len,
    project(x, z) {
      let best = { d: 1e9, s: 0 };
      for (const g of segs) { const i = segInfo(x, z, g.a.x, g.a.z, g.b.x, g.b.z); if (i.d < best.d) best = { d: i.d, s: g.s0 + i.along }; }
      return best;
    },
    at(s) {
      let g = segs[segs.length - 1];
      for (const q of segs) if (s <= q.s0 + q.len) { g = q; break; }
      if (s < 0) g = segs[0];
      const t = s - g.s0, f = clamp(t / g.len, 0, 1);
      return { x: g.a.x + g.ux * t, z: g.a.z + g.uz * t, y: (g.a.y ?? 0) + ((g.b.y ?? 0) - (g.a.y ?? 0)) * f, ux: g.ux, uz: g.uz };
    },
  };
}

// =====================================================================
// PLAN: regnes ut før huset og terrenget bygges, så det blir plass.
// =====================================================================
const W_BED = 18.6, L_BED = 26; // bedehuset med sidefløyer (bredde på tvers, lengde)
export function planPlaces(track, fromLatLon, steder, snarveier = []) {
  const n = track.count, S = track.samples, T = track.tangents;
  const mod = (i) => ((i % n) + n) % n;
  const pt = (i, lat) => { const p = S[mod(i)], t = T[mod(i)]; return { x: p.x - t.z * lat, z: p.z + t.x * lat, y: p.y }; };
  const nearestIdx = (x, z) => track.nearest(x, z).index;
  const flatPoints = [], zones = []; // zones: { ax, az, bx, bz, r }
  const zoneCircle = (x, z, r) => zones.push({ ax: x, az: z, bx: x, bz: z, r });
  const plan = { flatPoints, zones, pt, mod, shortcuts: [] };

  // ---------- bedehuset: et kjørefelt som tar av fra veien, går rett gjennom huset og kommer tilbake ----------
  const bs = steder.find((s) => /bedehus/i.test(s.navn));
  if (bs) {
    const P = fromLatLon(bs.lat, bs.lon);
    const nr = track.nearest(P.x, P.z), side = nr.lateral < 0 ? -1 : 1; // samme side som det ekte huset
    const ib = Math.max(70, nr.index), OFF = 22, HALF = 24, RAMP = 38;
    const pts = [pt(ib - HALF - RAMP, side * 3), pt(ib - HALF, side * OFF), pt(ib + HALF, side * OFF), pt(ib + HALF + RAMP, side * 3)];
    const poly = polyline(pts), cl = poly.len, m = poly.segs[1];
    const s0 = m.s0 + m.len / 2, c = poly.at(s0);
    const best = { i: mod(ib - HALF - RAMP), L: 2 * (HALF + RAMP), a: pts[0], b: pts[3], cl, ux: m.ux, uz: m.uz, s0, cx: c.x, cz: c.z, poly };
    {
      const { a, b, ux, uz } = best;
      for (let s = 0; s <= cl; s += 1.5) { const q = poly.at(s); flatPoints.push({ x: q.x, z: q.z, y: q.y }); }
      for (const g of poly.segs) zones.push({ ax: g.a.x, az: g.a.z, bx: g.b.x, bz: g.b.z, r: 8 });
      const y = c.y;
      // hvilken side av veien står huset? dir = 1: til høyre, -1: til venstre (som i virkeligheten).
      // Huset bygges i et lokalt system der +x alltid peker mot veien; ligger huset til venstre,
      // snus systemet 180 grader (z peker da mot kjøreretningen).
      const dir = side, fux = ux * dir, fuz = uz * dir;
      const local = (lx, lz) => ({ x: best.cx + fuz * lx + fux * lz, z: best.cz - fux * lx + fuz * lz }); // samme som #frame
      // nattverd: i bedehuset, litt til siden for midten
      plan.bedehus = { ...best, y, local, dir, fux, fuz, nattverd: local(1.0, 1.5), name: bs.navn };
      // naboene etter bedehuset: et blått hus og treningssenteret, på samme side av hovedveien,
      // rett etter hverandre med forsiden mot veien. w = dybde (fra veien), d = bredde langs veien.
      const toLocal = (x, z) => { const dx = x - best.cx, dz = z - best.cz; return { lx: dx * fuz - dz * fux, lz: dx * fux + dz * fuz }; };
      const yawB = Math.atan2(fux, fuz);
      const clear = (x, z, m) => {
        const q = toLocal(x, z);
        if (Math.abs(q.lx) < W_BED / 2 + m && Math.abs(q.lz) < L_BED / 2 + m) return false;           // bedehuset
        if (poly.project(x, z).d < 5.5 + m) return false;                                           // kjørefeltet
        if (Math.abs(track.nearest(x, z).lateral) < track.halfWidth + 2.5) return false;               // hovedveien
        return true;
      };
      const houses = [];
      let j = ib;
      for (const h of [{ kind: 'blatt', w: 8, d: 11 }, { kind: 'sporty', w: 13, d: 26 }]) {
        let placed = null;
        for (let k = 0; k < 160 && !placed; k++, j++) {
          const p = S[mod(j)], t = T[mod(j)], rx = -t.z, rz = t.x;            // rx,rz = høyre
          const lat = dir * (track.halfWidth + 4 + h.w / 2);
          const cx = p.x + rx * lat, cz = p.z + rz * lat;
          let ok = true;
          for (const ea of [-0.5, 0, 0.5]) for (const eb of [-0.5, 0, 0.5]) {
            const x = cx + t.x * ea * h.d + rx * eb * h.w * dir, z = cz + t.z * ea * h.d + rz * eb * h.w * dir;
            if (!clear(x, z, 1.5)) ok = false;
          }
          if (!ok) continue;
          const vx = -dir * rx, vz = -dir * rz;                                  // mot veien
          const rot = Math.atan2(vx, vz) - yawB - Math.PI / 2;
          placed = { ...h, ...toLocal(cx, cz), rot, y: p.y, wx: cx, wz: cz, tx: t.x, tz: t.z, rx: rx * dir, rz: rz * dir };
          j += Math.ceil(h.d / 2 + 5);                                             // litt mellomrom til neste hus
        }
        if (!placed) break;
        houses.push(placed);
        j += Math.ceil(h.d / 2);
      }
      plan.bedehus.neighbors = houses;
      // ingen andre hus mellom bedehuset, det blå huset og Sporty
      for (let k = 0; k < houses.length; k++) {
        const A = k ? houses[k - 1] : { wx: best.cx, wz: best.cz }, H = houses[k];
        zones.push({ ax: A.wx, az: A.wz, bx: H.wx, bz: H.wz, r: 11 });
      }
      for (const h of houses) {
        for (let ea = -h.d / 2 - 3; ea <= h.d / 2 + 3; ea += 3) for (let eb = -h.w / 2 - 3; eb <= h.w / 2 + 3; eb += 3) {
          flatPoints.push({ x: h.wx + h.tx * ea + h.rx * eb, z: h.wz + h.tz * ea + h.rz * eb, y: h.y });
        }
        zones.push({ ax: h.wx, az: h.wz, bx: h.wx, bz: h.wz, r: Math.max(h.w, h.d) / 2 + 2 });
      }
      plan.shortcuts.push({ kind: 'bedehus', i: best.i, L: best.L, a, b, cl, ux: poly.segs[0].ux, uz: poly.segs[0].uz, pts, poly, ai: true });
    }
  }

  // ---------- grusveier på tvers av svingene (content/rute.json: snarveier, flyttes i editor.html) ----------
  const toIdx = (v) => (typeof v === 'number' ? v : (() => { const q = fromLatLon(v.lat, v.lon); return track.nearest(q.x, q.z).index; })());
  for (const sv of snarveier || []) {
    let fra = toIdx(sv.fra), til = toIdx(sv.til);
    if (mod(til - fra) > n / 2) [fra, til] = [til, fra]; // rekkefølgen på endene spiller ingen rolle
    const i = mod(fra), L = mod(til - fra);
    if (L < 30 || L > 400) continue;
    const a = S[i], b = S[mod(i + L)];
    const cl = Math.hypot(b.x - a.x, b.z - a.z), ux = (b.x - a.x) / cl, uz = (b.z - a.z) / cl;
    if (L - cl < 8) continue; // sparer ikke noe
    for (let s = 0; s <= cl; s += 1.5) flatPoints.push({ x: a.x + ux * s, z: a.z + uz * s, y: a.y + (b.y - a.y) * (s / cl) });
    zones.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 8 });
    plan.shortcuts.push({ kind: 'sti', name: sv.navn || 'Snarvei', i, L, a, b, cl, ux, uz, pts: [a, b], poly: polyline([a, b]), ai: sv.datastyrte !== false });
  }

  // ---------- butikken: hvitt trehus på hjørnet, på høyre side av veien ----------
  const bu = steder.find((s) => /^butikken$/i.test(s.navn.trim()));
  if (bu) {
    const P = fromLatLon(bu.lat, bu.lon), idx = nearestIdx(P.x, P.z);
    const w = 14, d = 10; // w = bredde langs veien, d = dybde fra veien
    const ok = (x, z) => {
      const nr = track.nearest(x, z);
      if (Math.abs(nr.lateral) < track.halfWidth + 3) return false;
      return !plan.shortcuts.some((sc) => sc.poly.project(x, z).d < 7);
    };
    let found = null;
    for (let k = 0; k <= 60 && !found; k++) for (const j of [idx - k, idx + k]) {
      const p = S[mod(j)], t = T[mod(j)], rx = -t.z, rz = t.x, lat = track.halfWidth + 5 + d / 2;
      const cx = p.x + rx * lat, cz = p.z + rz * lat;
      let good = true;
      for (const ea of [-0.5, 0, 0.5]) for (const eb of [-0.5, 0, 0.5]) if (!ok(cx + t.x * ea * w + rx * eb * d, cz + t.z * ea * w + rz * eb * d)) good = false;
      if (good) { found = { idx: mod(j), x: cx, z: cz, y: p.y, yaw: Math.atan2(t.z, -t.x), w, d, name: bu.navn }; break; }
    }
    if (found) {
      plan.shop = found;
      const ca = Math.cos(found.yaw), sa = Math.sin(found.yaw);
      for (let a = -w / 2 - 6; a <= w / 2 + 6; a += 3) for (let b = -d / 2 - 4; b <= d / 2 + 4; b += 3)
        flatPoints.push({ x: found.x + a * ca + b * sa, z: found.z - a * sa + b * ca, y: found.y });
      zoneCircle(found.x, found.z, Math.hypot(w, d) / 2 + 4);
      // selve butikken: lavt grått bygg med parkeringsplass, ved siden av det hvite huset (videre langs veien)
      {
        const ca = Math.cos(found.yaw), sa = Math.sin(found.yaw), wp = (x, z) => ({ x: found.x + x * ca + z * sa, z: found.z - x * sa + z * ca });
        // bygget står bak det hvite huset; parkeringen ligger ved siden av huset, foran butikkinngangen
        const SX = -12, SZ = -d / 2 - 10, SW = 24, SD = 10;
        const LX0 = -24, LX1 = -w / 2 - 1.5, LZ0 = SZ + SD / 2, LZ1 = -3;
        let good = true;
        for (let a = -SW / 2; a <= SW / 2; a += 4) for (const b of [SZ - SD / 2, SZ, SZ + SD / 2]) { const q = wp(SX + a, b); if (!ok(q.x, q.z)) good = false; }
        for (let a = LX0; a <= LX1; a += 4) for (const b of [LZ0, LZ1]) { const q = wp(a, b); if (!ok(q.x, q.z)) good = false; }
        if (good) {
          found.store = { x: SX, z: SZ, w: SW, d: SD, lx0: LX0, lx1: LX1, lz0: LZ0, lz1: LZ1 };
          for (let a = -SW / 2 - 3; a <= SW / 2 + 3; a += 3) for (let b = SZ - SD / 2 - 3; b <= LZ1 + 1; b += 3) { const q = wp(SX + a, b); flatPoints.push({ x: q.x, z: q.z, y: found.y }); }
          const c = wp(SX, (SZ - SD / 2 + LZ1) / 2); zoneCircle(c.x, c.z, Math.hypot(SW, LZ1 - SZ + SD / 2) / 2 + 3);
        }
      }
      // det hvite sveitserhuset rett før butikken, også på høyre side (en liten sidevei imellom)
      const vw = 12, vd = 9;
      for (let j = found.idx - 14; j > found.idx - 70; j--) {
        const p = S[mod(j)], t = T[mod(j)], rx = -t.z, rz = t.x, lat = track.halfWidth + 8 + vd / 2; // plass til trappa
        const cx = p.x + rx * lat, cz = p.z + rz * lat;
        if (Math.hypot(cx - found.x, cz - found.z) < w / 2 + vw / 2 + 5) continue;
        let good = true;
        for (const ea of [-0.5, 0, 0.5]) for (const eb of [-0.5, 0, 0.5]) if (!ok(cx + t.x * ea * vw + rx * eb * vd, cz + t.z * ea * vw + rz * eb * vd)) good = false;
        if (!good) continue;
        const v = { idx: mod(j), x: cx, z: cz, y: p.y, yaw: Math.atan2(t.z, -t.x), w: vw, d: vd };
        plan.villa = v;
        const cb = Math.cos(v.yaw), sb = Math.sin(v.yaw);
        for (let a = -vw / 2 - 4; a <= vw / 2 + 4; a += 3) for (let b = -vd / 2 - 5; b <= vd / 2 + 3; b += 3)
          flatPoints.push({ x: v.x + a * cb + b * sb, z: v.z - a * sb + b * cb, y: v.y });
        zones.push({ ax: v.x, az: v.z, bx: found.x, bz: found.z, r: 9 });
        break;
      }
    }
  }

  // ---------- skolen: musikktime ved veien nærmest skolen ----------
  const sk = steder.find((s) => /skul|skol/i.test(s.navn) && !/ungdom/i.test(s.navn)) || steder.find((s) => /skul|skol/i.test(s.navn));
  if (sk) {
    const P = fromLatLon(sk.lat, sk.lon);
    const idx = nearestIdx(P.x, P.z);
    const side = Math.sign(track.nearest(P.x, P.z, idx).lateral) || 1;
    const o = pt(idx, side * 23);
    for (const dx of [-6, 0, 6]) for (const dz of [-6, 0, 6]) flatPoints.push({ x: o.x + dx, z: o.z + dz, y: S[idx].y });
    zoneCircle(o.x, o.z, 15);
    plan.school = { idx, side, x: o.x, z: o.z, y: S[idx].y };
  }

  // ---------- mjølbakken: den bratteste grusbakken ----------
  let flour = null;
  for (let i = 0; i < n; i += 5) {
    if (!track.gravel[i] || !track.gravel[mod(i + 50)]) continue;
    const drop = Math.abs(S[mod(i + 50)].y - S[i].y);
    if (!flour || drop > flour.drop) flour = { i, drop };
  }
  if (flour) {
    const side = 1, sack = pt(flour.i + 22, side * 10);
    zoneCircle(sack.x, sack.z, 6);
    plan.flour = { i0: flour.i - 5, i1: flour.i + 55, side, sack };
  }

  // ---------- bondens marked: rett strekning omtrent tre fjerdedeler ut ----------
  let mk = null;
  for (let i = Math.floor(n * 0.7); i < n * 0.84; i += 5) {
    const a = T[i], b = T[mod(i + 80)], c = T[mod(i + 40)];
    const st = a.x * b.x + a.z * b.z + a.x * c.x + a.z * c.z;
    if (track.gravel[i] || track.gravel[mod(i + 80)]) continue;
    if (!mk || st > mk.st) mk = { i, st };
  }
  if (mk) {
    plan.market = { i0: mk.i };
    for (let k = -1; k <= 1; k += 2) { const a = pt(mk.i, k * 12), b = pt(mk.i + 80, k * 12); zones.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 5 }); }
  }

  // ---------- Berg vest (bane 2): busskuret, gressbakken og det mørke huset rett etter start ----------
  // Bygget i full størrelse (resten av kartet er krympet), så det blir lett å kjenne igjen.
  const bvs = steder.find((s) => s.modell === 'bergvest');
  if (bvs) {
    const P = fromLatLon(bvs.lat, bvs.lon);
    const i0 = nearestIdx(P.x, P.z);
    const OFF = 7;                                 // litt fram fra startstreken, så teltet i mål ikke står i veien
    const L = (i, left) => pt(i0 + OFF + Math.round(i), -left);   // i meter langs veien fra start, «left» meter til venstre (nord)
    const yr = (i) => S[mod(i0 + OFF + Math.round(i))].y;
    const LIFT = 3.0;                            // tunet ligger på en gressbakke over veien
    for (let i = 1; i <= 32; i += 3) for (let l = 22; l <= 46; l += 3) { const q = L(i, l); flatPoints.push({ x: q.x, z: q.z, y: yr(i) + LIFT }); }
    for (let i = -40; i <= -4; i += 3) for (let l = 22; l <= 40; l += 3) { const q = L(i, l); flatPoints.push({ x: q.x, z: q.z, y: yr(i) + LIFT }); } // tunet til nabohusene vest for busskuret
    for (const i of [9, 11, 13, 15]) { const q = L(i, 10.2); flatPoints.push({ x: q.x, z: q.z, y: yr(i) }); } // plass til busskuret nede ved veien
    // innkjørselen: fra veien, opp bakken og bakover forbi huset (som på bildet)
    const D = [[37, 7.5, 0], [34, 10.5, 0.15], [31, 13.5, 0.5], [29, 17, 0.85], [28, 21, 1], [27, 28, 1.05], [26, 38, 1.15], [25, 48, 1.3]];
    const drive = D.map(([i, l, f]) => ({ ...L(i, l), y: yr(i) + LIFT * f }));
    for (let k = 0; k < drive.length - 1; k++) {
      const a = drive[k], b = drive[k + 1], m = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2);
      for (let q = 0; q < m; q++) { const f = q / m; flatPoints.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, y: a.y + (b.y - a.y) * f }); }
    }
    // fast ramme (retningen ved start), brukes for svingen og gården oppe i lia
    const o0 = S[mod(i0 + OFF)], t0 = T[mod(i0 + OFF)];
    const Lf = (a, l) => ({ x: o0.x + t0.x * a + t0.z * l, z: o0.z + t0.z * a - t0.x * l });
    const za = L(-42, 28), zb = Lf(60, 30);
    const zone = { ax: za.x, az: za.z, bx: zb.x, bz: zb.z, r: 22 };
    const fa = Lf(36, 64), fb = Lf(76, 88);
    const farm = { ax: fa.x, az: fa.z, bx: fb.x, bz: fb.z, r: 15 };
    const hc = Lf(96, 44);                        // huset inne i høyresvingen oppe i bakken (bilde 5)
    const corner = { ax: hc.x, az: hc.z, bx: hc.x, bz: hc.z, r: 11 };
    const ra = L(8, -17), rb = L(72, -20);       // høyre side av startområdet: rundballer, grind, gjerde, rødt uthus, hvitt hus
    const rside = { ax: ra.x, az: ra.z, bx: rb.x, bz: rb.z, r: 9 };
    zones.push(zone, farm, corner, rside);
    plan.treeFree = [zone, farm, corner, rside];
    plan.poleFree = (x, z) => segInfo(x, z, zone.ax, zone.az, zone.bx, zone.bz).d < 23;
    const left = (x, z) => -track.nearest(x, z, i0).lateral;
    plan.groundColor = (x, z) => {
      if (segInfo(x, z, zone.ax, zone.az, zone.bx, zone.bz).d > 26) return null;
      if (left(x, z) < 9.5) return null;
      return [0.40, 0.66, 0.29];                 // grønn gressbakke og plen
    };
    plan.bergvest = { i0, L, Lf, t0, yr, LIFT, drive, zone, left, name: bvs.navn };
  }

  // ---------- målet: Gode bønner-teltet ----------
  { const a = pt(0, -14), b = pt(0, 22); zones.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 9 }); }

  plan.blocks = (b) => {
    const r0 = Math.max(b.w, b.d) / 2;
    return zones.some((z) => segInfo(b.x, b.z, z.ax, z.az, z.bx, z.bz).d < z.r + r0);
  };
  plan.near = (x, z, zn) => segInfo(x, z, zn.ax, zn.az, zn.bx, zn.bz).d;
  plan.ownSign = (s) => !!(plan.bedehus && s.navn === plan.bedehus.name) || !!(plan.shop && s.navn === plan.shop.name) || s.modell === 'bergvest';
  plan.ownPlace = (s) => !!(plan.shop && s.navn === plan.shop.name) || s.modell === 'bergvest'; // bygges her, ikke som vanlig hus
  return plan;
}

// =====================================================================
// små byggeklosser
// =====================================================================
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function signTex(text, sub, { bg = '#ffffff', fg = '#1e3a8a', border = '#1e3a8a', w = 512, h = 128 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.strokeStyle = border; g.lineWidth = 8;
    g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, 24); g.fill(); g.stroke();
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = sub ? 50 : 56; g.font = `bold ${size}px "Trebuchet MS", sans-serif`;
    while (g.measureText(text).width > w - 40 && size > 18) { size -= 4; g.font = `bold ${size}px "Trebuchet MS", sans-serif`; }
    g.fillText(text, w / 2, sub ? h * 0.42 : h / 2 + 3);
    if (sub) { g.font = `italic 28px "Trebuchet MS", sans-serif`; g.fillText(sub, w / 2, h * 0.78); }
  });
}
function signSprite(text, scale = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTex(text), depthWrite: false }));
  s.scale.set(12 * scale, 3 * scale, 1); return s;
}
function textPlane(tex, w, h) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
}
const roundTex = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.6, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
});

/** Butikklogoen: grønne, tykke bokstaver med et blad over siste bokstav og åpningstid ved siden av. */
function shopLogoTex(cfg = {}) {
  const name = cfg.skilt || 'KIWI', hours = cfg.apningstid || '7–23', green = cfg.logofarge || '#22a04b';
  return canvasTex(512, 96, (c, w, h) => {
    c.clearRect(0, 0, w, h); c.textBaseline = 'alphabetic';
    c.font = 'italic 900 70px "Arial Black", "Trebuchet MS", sans-serif';
    c.lineJoin = 'round'; c.strokeStyle = '#ffffff'; c.lineWidth = 6; c.strokeText(name, 12, 76);
    c.fillStyle = green; c.fillText(name, 12, 76);
    const tw = c.measureText(name).width;
    // lite blad over enden av navnet
    c.save(); c.translate(12 + tw - 8, 14); c.rotate(-0.6); c.beginPath(); c.ellipse(0, 0, 13, 6, 0, 0, Math.PI * 2); c.fill(); c.restore();
    c.font = 'bold 40px "Trebuchet MS", sans-serif'; c.fillText(hours, 12 + tw + 18, 74);
  });
}

/** Stående person: sjåførfiguren med bein, evt. kjole, perlekjede og forkle. */
export function makePerson(ch, { scale = 1 } = {}) {
  const g = new THREE.Group();
  const legMat = toon(ch.bukse || '#1f2937');
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.8, 8), legMat);
    leg.position.set(s * 0.15, 0.4, 0); g.add(leg);
  }
  const d = makeDriver(ch); d.position.y = 0.62; g.add(d);
  if (ch.kjole) {
    const dress = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.62, 1.05, 14), toon(ch.kjole));
    dress.position.y = 0.72; g.add(dress);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.37, 0.66, 12), toon(ch.kjole));
    top.position.y = 0.62 + 0.55 * 0.85; g.add(top);
  }
  if (ch.perlekjede) {
    const pearl = toon('#ffffff');
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), pearl);
      p.position.set(Math.cos(a) * 0.25, 0.62 + 0.93 * 0.85 - (Math.sin(a) > 0 ? 0.06 * Math.sin(a) : 0), Math.sin(a) * 0.25);
      g.add(p);
    }
  }
  if (ch.forkle) {
    const ap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.8, 0.05), toon(ch.forkle));
    ap.position.set(0, 0.85, 0.36); g.add(ap);
  }
  g.scale.setScalar(scale);
  g.userData.driver = d;
  return g;
}

function table(w, d, cloth = '#ffffff') {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), toon(cloth)); top.position.y = 0.8; g.add(top);
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, 0.4, d + 0.05), toon(cloth)); skirt.position.y = 0.6; g.add(skirt);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), toon('#78350f'));
    leg.position.set(x * (w / 2 - 0.1), 0.4, z * (d / 2 - 0.1)); g.add(leg);
  }
  return g;
}
function chair(color = '#92400e') {
  const g = new THREE.Group(), m = toon(color);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), m); seat.position.y = 0.45; g.add(seat);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.55, 0.06), m); back.position.set(0, 0.75, -0.24); g.add(back);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.05), m); leg.position.set(x * 0.21, 0.22, z * 0.21); g.add(leg);
  }
  return g;
}
function coffeePot(color = '#e5e7eb') {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.36, 12), toon(color)); body.position.y = 0.18; g.add(body);
  const lid = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), toon('#111827')); lid.position.y = 0.36; g.add(lid);
  const spout = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.22, 8), toon(color)); spout.position.set(0.18, 0.25, 0); spout.rotation.z = -1; g.add(spout);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.02, 6, 10, Math.PI), toon('#111827')); handle.position.set(-0.17, 0.2, 0); handle.rotation.z = Math.PI / 2; g.add(handle);
  return g;
}
function espressoMachine() {
  const g = new THREE.Group(), steel = toon('#d1d5db'), black = toon('#111827');
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.55, 0.5), steel); b.position.y = 0.28; g.add(b);
  const t = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.52), black); t.position.y = 0.58; g.add(t);
  const gh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 10), steel); gh.position.set(0, 0.3, 0.3); g.add(gh);
  const h = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.3), black); h.position.set(0, 0.27, 0.48); g.add(h);
  return g;
}
/** La Marzocco-espressomaskin (to bryggegrupper, blankt stål, rød front med logo). Fronten peker mot +z. */
function laMarzocco() {
  const g = new THREE.Group(), steel = toon('#e5e7eb'), dark = toon('#1f2937'), chrome = toon('#cbd5e1');
  // Fronten tegnet som på en klassisk La Marzocco fra 70/80-tallet: blank krom, to svarte
  // betjeningspaneler med rød skrift og «FIRENZE · ITALIA», trykkmåler i midten og et kromskilt
  // med brede, røde store bokstaver. Vår egen tegning, inspirert av de gamle maskinene.
  const W = 1.2, D = 0.6, FH = 0.42;
  const logo = canvasTex(1024, 358, (c, w, h) => {
    // børstet krom
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#f8fafc'); gr.addColorStop(0.45, '#cbd5e1'); gr.addColorStop(0.55, '#e2e8f0'); gr.addColorStop(1, '#94a3b8');
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.globalAlpha = 0.12; c.fillStyle = '#ffffff';
    for (let x = 0; x < w; x += 6) c.fillRect(x, 0, 2, h);
    c.globalAlpha = 1;
    // to svarte paneler oppe
    const panel = (x0, x1) => {
      c.fillStyle = '#111827'; c.beginPath(); c.roundRect(x0, 8, x1 - x0, 84, 10); c.fill();
      c.strokeStyle = '#64748b'; c.lineWidth = 3; c.stroke();
      const cx = (x0 + x1) / 2;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#dc2626'; c.font = 'italic bold 40px Georgia, "Times New Roman", serif';
      c.fillText('La Marzocco', cx, 40, x1 - x0 - 30);
      c.fillStyle = '#e5e7eb'; c.font = 'bold 15px Arial, sans-serif';
      if ('letterSpacing' in c) c.letterSpacing = '4px';
      c.fillText('FIRENZE · ITALIA', cx, 74);
      if ('letterSpacing' in c) c.letterSpacing = '0px';
    };
    panel(14, 440); panel(w - 440, w - 14);
    // trykkmåler i midten
    const gx = w / 2, gy = 58, r = 44;
    c.fillStyle = '#fefce8'; c.beginPath(); c.arc(gx, gy, r, 0, 7); c.fill();
    c.strokeStyle = '#111827'; c.lineWidth = 2;
    for (let k = 0; k <= 10; k++) {
      const a = Math.PI * 0.75 + k * Math.PI * 0.15;
      c.beginPath(); c.moveTo(gx + Math.cos(a) * r * 0.72, gy + Math.sin(a) * r * 0.72); c.lineTo(gx + Math.cos(a) * r * 0.9, gy + Math.sin(a) * r * 0.9); c.stroke();
    }
    c.fillStyle = '#16a34a'; c.beginPath(); c.arc(gx, gy, r * 0.9, Math.PI * 1.75, Math.PI * 2.05); c.arc(gx, gy, r * 0.78, Math.PI * 2.05, Math.PI * 1.75, true); c.fill();
    c.strokeStyle = '#dc2626'; c.lineWidth = 3; c.beginPath(); c.moveTo(gx, gy); c.lineTo(gx + Math.cos(-0.6) * r * 0.8, gy + Math.sin(-0.6) * r * 0.8); c.stroke();
    c.fillStyle = '#111827'; c.beginPath(); c.arc(gx, gy, 4, 0, 7); c.fill();
    // kromskilt i midten med brede røde bokstaver og ruter mellom ordene
    const bx = 318, bw = w - 2 * bx, by = 118, bh = 62;
    const pg = c.createLinearGradient(0, by, 0, by + bh);
    pg.addColorStop(0, '#ffffff'); pg.addColorStop(0.5, '#d1d5db'); pg.addColorStop(1, '#f1f5f9');
    c.fillStyle = pg; c.beginPath(); c.roundRect(bx, by, bw, bh, 8); c.fill();
    c.strokeStyle = '#475569'; c.lineWidth = 3; c.stroke();
    c.save(); c.translate(w / 2, by + bh / 2 + 3); c.scale(1.35, 1);
    c.font = '900 40px "Arial Black", Impact, Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    if ('letterSpacing' in c) c.letterSpacing = '2px';
    c.lineJoin = 'round'; c.lineWidth = 5; c.strokeStyle = '#7f1d1d';
    const txt = 'LA ◆ MARZOCCO', maxW = (bw - 30) / 1.35;
    c.strokeText(txt, 0, 0, maxW); c.fillStyle = '#dc2626'; c.fillText(txt, 0, 0, maxW);
    c.lineWidth = 1.5; c.strokeStyle = '#fecaca'; c.strokeText(txt, 0, -1, maxW); // blank kant på bokstavene
    c.restore();
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, FH, D), steel); body.position.y = 0.36; g.add(body);
  const front = new THREE.Mesh(new THREE.PlaneGeometry(W, FH), new THREE.MeshBasicMaterial({ map: logo })); front.position.set(0, 0.36, D / 2 + 0.003); g.add(front);
  // kromring rundt trykkmåleren
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.008, 6, 20), chrome); bezel.position.set(0, 0.57 - (58 / 358) * FH, D / 2 + 0.006); g.add(bezel);
  // kopprist på toppen med kopper
  const top = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, 0.04, D + 0.02), chrome); top.position.y = 0.59; g.add(top);
  for (let i = 0; i < 6; i++) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.08, 10), toon('#ffffff')); cup.position.set(-0.45 + i * 0.18, 0.65, (i % 2 ? 0.12 : -0.1)); g.add(cup); }
  // føtter
  for (const x of [-1, 1]) for (const z of [-1, 1]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.15, 8), chrome); f.position.set(x * (W / 2 - 0.08), 0.075, z * (D / 2 - 0.08)); g.add(f); }
  // dryppbrett
  const tray = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.05, 0.25), dark); tray.position.set(0, 0.18, D / 2 + 0.1); g.add(tray);
  // to bryggegrupper med portafilter og svarte håndtak, og to kopper under
  for (const x of [-0.27, 0.27]) {
    const gh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.1, 14), chrome); gh.position.set(x, 0.33, D / 2 + 0.07); g.add(gh);
    const pf = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.06, 14), chrome); pf.position.set(x, 0.26, D / 2 + 0.07); g.add(pf);
    const hd = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.26, 8), dark); hd.rotation.x = Math.PI / 2; hd.position.set(x, 0.26, D / 2 + 0.25); g.add(hd);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 0.06, 10), toon('#ffffff')); cup.position.set(x, 0.235, D / 2 + 0.07); g.add(cup);
  }
  // dampstaver på sidene
  for (const x of [-1, 1]) {
    const wand = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6), chrome); wand.position.set(x * (W / 2 - 0.06), 0.22, D / 2 + 0.06); wand.rotation.x = 0.25; g.add(wand);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), dark); knob.position.set(x * (W / 2 - 0.06), 0.2, D / 2 + 0.01); g.add(knob);
  }
  return g;
}
function grinder() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.35, 0.3), toon('#1f2937')); base.position.y = 0.18; g.add(base);
  const hop = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.06, 0.3, 12), new THREE.MeshToonMaterial({ color: '#a16207', transparent: true, opacity: 0.8 }));
  hop.position.y = 0.5; g.add(hop);
  return g;
}

/** Fartsfelt: oransje piler på gulvet som lyser. */
function boostPad() {
  const tex = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = 'rgba(249,115,22,0.35)'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fde047'; g.strokeStyle = '#ea580c'; g.lineWidth = 6;
    for (const y0 of [20, 100, 180]) { g.beginPath(); g.moveTo(20, y0 + 60); g.lineTo(64, y0); g.lineTo(108, y0 + 60); g.lineTo(84, y0 + 60); g.lineTo(64, y0 + 32); g.lineTo(44, y0 + 60); g.closePath(); g.fill(); g.stroke(); }
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(3, 4.2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI; // pilene peker i kjøreretningen (lokal +z)
  return m;
}

// =====================================================================
// partikler: røyk/mjøl (myke kuler som vokser og blekner) og kokosflak
// =====================================================================
class Puffs {
  constructor(parent, max = 180) {
    this.list = [];
    for (let i = 0; i < max; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: roundTex, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false; parent.add(s); this.list.push({ s, life: 0 });
    }
    this.next = 0;
  }
  spawn(x, y, z, { vx = 0, vy = 0.6, vz = 0, life = 2, size = 1, grow = 1.5, color = 0xffffff, opacity = 0.5 } = {}) {
    const p = this.list[this.next]; this.next = (this.next + 1) % this.list.length;
    Object.assign(p, { x, y, z, vx, vy, vz, life, max: life, size, grow, opacity });
    p.s.material.color.setHex(color); p.s.visible = true;
  }
  update(dt) {
    for (const p of this.list) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.s.visible = false; continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= 0.98; p.vz *= 0.98;
      const k = 1 - p.life / p.max;
      p.s.position.set(p.x, p.y, p.z);
      p.s.scale.setScalar(p.size * (1 + k * p.grow));
      p.s.material.opacity = p.opacity * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
    }
  }
}

class Flakes {
  constructor(parent, max = 700) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.03, 0.12), new THREE.MeshBasicMaterial({ color: 0xfffdf5 }), max);
    this.mesh.frustumCulled = false; parent.add(this.mesh);
    this.list = Array.from({ length: max }, () => ({ life: 0 }));
    this.next = 0; this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, this.zero);
  }
  burst(x, y, z, count = 120, spread = 4) {
    for (let k = 0; k < count; k++) {
      const p = this.list[this.next]; this.next = (this.next + 1) % this.list.length;
      Object.assign(p, {
        x: x + (Math.random() - 0.5) * spread, y: y + Math.random() * 2.5, z: z + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 3, vz: (Math.random() - 0.5) * 3,
        life: 3 + Math.random() * 1.5, rx: Math.random() * 6, ry: Math.random() * 6, spin: 4 + Math.random() * 8, ph: Math.random() * 6,
      });
    }
  }
  update(dt) {
    const pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    this.list.forEach((p, i) => {
      if (p.life <= 0) return;
      p.life -= dt;
      if (p.life <= 0) { this.mesh.setMatrixAt(i, this.zero); return; }
      p.vy = Math.max(-1.6, p.vy - 4 * dt);
      p.x += (p.vx + Math.sin(p.life * 3 + p.ph) * 0.8) * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= 0.97; p.vz *= 0.97;
      p.rx += p.spin * dt; p.ry += p.spin * 0.7 * dt;
      this.q.setFromEuler(this.e.set(p.rx, p.ry, 0));
      this.mesh.setMatrixAt(i, this.m.compose(pos.set(p.x, p.y, p.z), this.q, one));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// =====================================================================
// STEDENE
// =====================================================================
export class Places {
  constructor(scene, world, cfg, chars) {
    this.world = world; this.track = world.track; this.hf = world.hf; this.plan = world.plan;
    this.cfg = cfg || {}; this.chars = chars || [];
    this.root = new THREE.Group(); scene.add(this.root);
    this.circles = []; this.walls = []; this.animated = [];
    this.puffs = new Puffs(this.root, 260); this.flakes = new Flakes(this.root);
    this.time = 0; this.emitT = 0;
    const tr = this.track;
    tr.slippery = new Uint8Array(tr.count);
    tr.obstacles = [];
    this.pads = [];
    this.#bedehus(); this.#shop(); this.#villa(); this.#paths(); this.#school(); this.#flour(); this.#market(); this.#jaku(); this.#bergvest();
    // alle snarveier: regnes som vei (1 = fast gulv, 2 = grus), og de datastyrte kan bruke dem
    const scs = (this.plan.shortcuts || []).map((sc) => ({ ...sc, ax: sc.a.x, az: sc.a.z, bx: sc.b.x, bz: sc.b.z }));
    tr.shortcuts = scs;
    tr.extraRoad = (x, z) => {
      for (const sc of scs) if (sc.poly.project(x, z).d < (sc.kind === 'bedehus' ? 4.8 : 4.6)) return sc.kind === 'bedehus' ? 1 : 2;
      return 0;
    };
    // obstacles på/nær veien, så de datastyrte kan kjøre rundt
    for (const c of this.circles) {
      if (!c.avoid) continue;
      const near = tr.nearest(c.x, c.z);
      if (Math.abs(near.lateral) < tr.halfWidth + 1.5) tr.obstacles.push({ idx: near.index, lat: near.lateral, r: c.r });
    }
    this.guitar = ambient('gitar', { fallbackTick: AMBIENT_FALLBACK.gitar, interval: 0.75 });
    this.cafe = ambient('kaffebar', { fallbackTick: AMBIENT_FALLBACK.kaffebar, interval: 0.9 });
    this.inside = false;
    // ytelse: slå sammen alle faste biter (hus, bord, stoler, skilt ...) til få store, så det hakker mindre.
    // Figurer som beveger seg, fartsfeltene som blinker og partiklene står urørt.
    // (?samle=0 i adressen skrur det av, for å sammenligne)
    if (!/[?&]samle=0/.test(location.search)) this.baked = bakeStatic(this.root,
      [...this.pads.map((p) => p.mesh), this.flakes.mesh],
      // figurene beveger seg som en helhet; elevenes hode og gitar beveger seg i tillegg for seg
      this.animated.map((a) => ({ obj: a.obj, keep: [a.head, a.guitar] })));
  }

  /** Lokalt -> verden for et sted med origo o og retning (ux, uz) = lokal z-akse. */
  #frame(ox, oz, ux, uz) {
    // lokal x = venstre når man ser langs z (three.js: rotation.y = atan2(ux, uz))
    return (lx, lz) => ({ x: ox + uz * lx + ux * lz, z: oz - ux * lx + uz * lz });
  }
  #y(x, z) { return this.track.heightAt(x, z); }
  /** Står punktet i en vegg eller ting her (brukes av de skjulte funnene)? */
  blocked(x, z, r = 2) {
    if (this.walls.some((w) => segInfo(x, z, w.ax, w.az, w.bx, w.bz).d < r)) return true;
    if (this.circles.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + r)) return true;
    const BV = this.plan.bergvest; // tunet, huset og bilene ved Berg vest (ingen gjerder der)
    if (BV && segInfo(x, z, BV.zone.ax, BV.zone.az, BV.zone.bx, BV.zone.bz).d < BV.zone.r && BV.left(x, z) > 6) return true;
    const B = this.plan.bedehus; // inne i bedehuset (mellom veggene)
    if (B) {
      const dx = x - B.cx, dz = z - B.cz, lx = dx * B.fuz - dz * B.fux, lz = dx * B.fux + dz * B.fuz;
      if (Math.abs(lx) < 10 && Math.abs(lz) < 14) return true;
      for (const h of B.neighbors || []) if (Math.hypot(x - h.wx, z - h.wz) < Math.max(h.w, h.d) / 2 + r) return true;
    }
    return false;
  }
  #addCircle(x, z, r, extra = {}) { this.circles.push({ x, z, r, ...extra }); }
  #addWall(a, b) { this.walls.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z }); }

  // ---------------- bedehuset ----------------
  #bedehus() {
    const B = this.plan.bedehus; if (!B) return;
    const tr = this.track, { a, b, ux, uz, cx, cz, cl } = B;
    const L = 26, W = 10;
    const F = this.#frame(cx, cz, B.fux, B.fuz); // +x mot veien uansett hvilken side huset står
    const y0 = this.#y(cx, cz);
    const g = new THREE.Group(); g.position.set(cx, y0, cz); g.rotation.y = Math.atan2(B.fux, B.fuz);
    this.root.add(g);
    // Utseende som det ekte Skodje bedehus: flatt tak, hvite stående paneler, høyt midtparti med
    // fem store vinduer over glassdørene, lavere sidefløyer og et kors på den ene fløyen.
    const H = 6.6, WING = 4, WH = 4.6;
    const panel = (rx, ry, color = '#f1efe8') => {
      const t = canvasTex(128, 128, (c, w, h) => {
        c.fillStyle = color; c.fillRect(0, 0, w, h);
        c.fillStyle = 'rgba(0,0,0,0.09)'; for (let x = 0; x < w; x += 16) c.fillRect(x, 0, 2, h);
        c.fillStyle = 'rgba(255,255,255,0.5)'; for (let x = 3; x < w; x += 16) c.fillRect(x, 0, 1, h);
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
      return new THREE.MeshToonMaterial({ map: t });
    };
    const white = panel(4, 1), beige = toon('#e9dfc6'), wood = toon('#c8a27a'), trim = toon('#9ca3af');
    const glass = new THREE.MeshToonMaterial({ color: '#5b6b7d' }), glassLight = new THREE.MeshToonMaterial({ color: '#9fb4c8' });
    const flat = toon('#d6d3cb');
    const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m; };
    box(W, 0.1, L, wood, 0, 0.16, 0); // gulv
    // hovedsalen: langvegger, flatt tak og høye vinduer øverst
    for (const s of [-1, 1]) {
      box(0.3, H, L, panel(10, 1.5), s * (W / 2 + 0.15), H / 2, 0);
      for (const z of [-9, -3, 3, 9]) box(0.08, 1.0, 2.2, glass, s * (W / 2 + 0.32), WH + 0.9, z);
      this.#addWall(F(s * (W / 2 + 0.15), -L / 2), F(s * (W / 2 + 0.15), L / 2));
    }
    box(W + 0.6, 0.3, L + 0.4, flat, 0, H + 0.15, 0);
    // takoppbygg på midten
    box(7, 1.6, L - 6, panel(5, 1), 0, H + 1.1, 0); box(7.3, 0.18, L - 5.7, flat, 0, H + 1.95, 0);
    // sidefløyer: lavere, beige nederst med vindusbånd, hvite paneler over
    for (const s of [-1, 1]) {
      const xc = s * (W / 2 + 0.3 + WING / 2), len = L - 2;
      box(WING, 2.2, len, beige, xc, 1.1, 0);
      box(WING, WH - 2.2, len, panel(3, 1), xc, 2.2 + (WH - 2.2) / 2, 0);
      box(WING + 0.3, 0.25, len + 0.3, flat, xc, WH + 0.12, 0);
      box(0.06, 0.7, len - 2, glassLight, s * (W / 2 + 0.3 + WING) + s * 0.03, 1.3, 0); // vindusbånd langs siden
      for (const e of [-1, 1]) {
        box(WING - 0.8, 0.7, 0.06, glassLight, xc, 1.3, e * (len / 2 + 0.03));       // vindusbånd foran
        box(WING - 0.6, 0.1, 0.12, trim, xc, 0.92, e * (len / 2 + 0.05));
      }
      // kan ikke kjøre inn i fløyene utenfra
      this.#addWall(F(s * (W / 2 + 0.3 + WING), -len / 2), F(s * (W / 2 + 0.3 + WING), len / 2));
      for (const e of [-1, 1]) this.#addWall(F(s * (W / 2 + 0.2), e * len / 2), F(s * (W / 2 + 0.3 + WING), e * len / 2));
    }
    // fasadene i begge ender (der man kjører inn og ut)
    for (const e of [-1, 1]) {
      const zf = e * (L / 2);
      for (const s of [-1, 1]) {
        box(1.2, 2.9, 0.3, beige, s * 4.6, 1.45, zf);                       // beige nederst ved døra
        box(1.2, H - 2.9, 0.3, panel(1, 1), s * 4.6, 2.9 + (H - 2.9) / 2, zf);
        box(0.25, 2.9, 0.4, trim, s * 4.0, 1.45, zf);                        // dørkarm
        this.#addWall(F(s * 4.05, zf), F(s * (W / 2 + 0.2), zf));
      }
      box(8.0, H - 2.9, 0.3, panel(3, 1), 0, 2.9 + (H - 2.9) / 2, zf);        // over døra
      box(8.3, 0.25, 0.42, trim, 0, 2.95, zf);
      // fem høye vinduer
      for (let w = 0; w < 5; w++) {
        box(1.0, 2.5, 0.08, w % 2 ? glassLight : glass, -2.4 + w * 1.2, 4.45, zf + e * 0.17);
        box(0.12, 2.6, 0.12, toon('#ffffff'), -2.95 + w * 1.2, 4.45, zf + e * 0.19);
      }
      box(0.12, 2.6, 0.12, toon('#ffffff'), 3.05, 4.45, zf + e * 0.19);
      box(6.2, 0.12, 0.14, toon('#ffffff'), 0, 3.15, zf + e * 0.19);
      box(6.2, 0.12, 0.14, toon('#ffffff'), 0, 5.75, zf + e * 0.19);
      // åpne glassdører, slått inn mot veggene
      for (const s of [-1, 1]) {
        const door = box(1.4, 2.5, 0.08, glassLight, s * 3.84, 1.35, zf - e * 0.75);
        door.rotation.y = s * e * 1.35;
      }
      // kors på fløyen til høyre når man ser på fasaden
      const xc = e * (W / 2 + 0.3 + WING / 2), zc = e * ((L - 2) / 2 + 0.08); // seeren sin høyre = +e·x
      box(0.18, 1.5, 0.08, toon('#ffffff'), xc, 3.45, zc);
      box(0.9, 0.18, 0.08, toon('#ffffff'), xc, 3.75, zc);
      // navnet på takoppbygget
      const sg = textPlane(signTex(this.cfg.bedehus?.skilt || 'Bedehuset'), 5, 1.25);
      sg.position.set(0, H + 1.1, e * ((L - 6) / 2 + 0.03)); sg.rotation.y = e > 0 ? 0 : Math.PI; g.add(sg);
      // blomsterkasse ved inngangen
      const pot = box(1.0, 0.5, 0.6, toon('#f5f5f4'), -e * 6.2, 0.25, zf + e * 1.0);
      const plant = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 0), toon('#4d7c0f')); plant.position.set(0, 0.55, 0); pot.add(plant);
      this.#addCircle(F(-e * 6.2, zf + e * 1.0).x, F(-e * 6.2, zf + e * 1.0).z, 0.6);
    }

    // innredning (lokal x på tvers, z på langs). Snarveien snor seg mellom tingene.
    const put = (obj, lx, lz, rot = 0) => { obj.position.set(lx, 0.2, lz); obj.rotation.y = rot; g.add(obj); return F(lx, lz); };
    // kaffebord med kanner
    const kt = table(2.2, 1.2); for (const [x, c] of [[-0.6, '#e5e7eb'], [0, '#b91c1c'], [0.6, '#e5e7eb']]) { const p = coffeePot(c); p.position.set(x, 0.84, 0); kt.add(p); }
    for (let i = 0; i < 6; i++) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.09, 8), toon('#ffffff')); cup.position.set(-0.9 + i * 0.36, 0.88, 0.4); kt.add(cup); }
    // alt står langs veggene, så det er en rett og bred kjørebane midt gjennom huset
    let w = put(kt, 4.0, -7, Math.PI / 2);
    for (const dz of [-0.6, 0.6]) { const q = F(4.0, -7 + dz); this.#addCircle(q.x, q.z, 0.75); }
    for (const x of [-4.2, -3.4]) { w = put(chair(), x, -3, Math.PI / 2); this.#addCircle(w.x, w.z, 0.45); }
    for (const x of [3.4, 4.2]) { w = put(chair(), x, 9, -Math.PI / 2); this.#addCircle(w.x, w.z, 0.45); }
    // nattverdbordet: hvit duk og lys
    const alt = table(1.2, 2.2); const c1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.35, 8), toon('#fffbeb'));
    c1.position.set(0, 1.0, -0.8); alt.add(c1); const c2 = c1.clone(); c2.position.z = 0.8; alt.add(c2);
    for (const z of [-0.8, 0.8]) { const fl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd166 })); fl.position.set(0, 1.22, z); alt.add(fl); }
    w = put(alt, 4.0, 1.5); this.#addCircle(w.x, w.z, 1.0);
    // vaffeljern og vafler
    const vt = table(2.0, 1.2);
    const iron = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.5), toon('#111827')); iron.position.set(-0.4, 0.9, 0); vt.add(iron);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), toon('#111827')); lid.position.set(-0.4, 1.12, -0.22); lid.rotation.x = -1.1; vt.add(lid);
    for (let i = 0; i < 5; i++) { const wf = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 5), toon('#f59e0b')); wf.position.set(0.45, 0.86 + i * 0.035, 0); wf.rotation.y = i; vt.add(wf); }
    w = put(vt, -4.0, 6, Math.PI / 2);
    for (const dz of [-0.55, 0.55]) { const q = F(-4.0, 6 + dz); this.#addCircle(q.x, q.z, 0.7); }
    // La Marzocco-espressomaskin på en disk langs veggen, med en kvern ved siden av
    const lm = table(2.6, 1.2, '#78350f');
    const mz = laMarzocco(); mz.scale.setScalar(1.4); mz.position.set(-0.25, 0.84, -0.05); lm.add(mz);
    const gr = grinder(); gr.scale.setScalar(1.3); gr.position.set(1.0, 0.84, -0.1); lm.add(gr);
    w = put(lm, -4.0, -8.5, Math.PI / 2);
    for (const dz of [-0.8, 0, 0.8]) { const q = F(-4.0, -8.5 + dz); this.#addCircle(q.x, q.z, 0.7); }
    this.bedehusGroup = g;
    for (const h of B.neighbors || []) this.#neighbor(g, F, h, y0);

    // stier fra veien og inn til dørene
    const path = new THREE.MeshToonMaterial({ color: '#d6c29a' });
    const ribbon = (s0, s1) => {
      const pos = [], idx = [];
      const steps = Math.max(2, Math.ceil((s1 - s0) / 1.5));
      for (let k = 0; k <= steps; k++) {
        const s = s0 + (s1 - s0) * k / steps, q = B.poly.at(s), x = q.x, z = q.z;
        for (const o of [-4, 4]) { const px = x - q.uz * o, pz = z + q.ux * o; pos.push(px, this.#y(px, pz) + 0.1, pz); }
        if (k < steps) { const q = k * 2; idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
      }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, path); m.material.side = THREE.DoubleSide; this.root.add(m);
    };
    ribbon(4, B.s0 - L / 2); ribbon(B.s0 + L / 2, cl - 4);
    // skilt ved avkjørselen
    this.#forkSign(B.i, a, B.poly.segs[0].ux, B.poly.segs[0].uz, this.cfg.bedehus?.snarvei_skilt || 'Snarvei gjennom bedehuset');

    // snarveien regnes som vei, og vi vet når noen er inne i huset
    this.short = { poly: B.poly, s0: B.s0, L };
    // fartsfelt (glødende piler) innenfor begge dørene: kjører du gjennom huset, får du turbo
    for (const lz of [-L / 2 + 2.2, L / 2 - 2.2]) {
      const pad = boostPad(); pad.position.set(0, 0.23, lz); g.add(pad);
      const w = F(0, lz); this.pads.push({ x: w.x, z: w.z, r: 2.4, mesh: pad });
    }
  }

  /** Det blå huset og treningssenteret etter bedehuset (fra bilder av stedet). */
  #neighbor(parent, F, h, y0) {
    const th = Math.PI / 2 + (h.rot || 0), cs = Math.cos(th), sn = Math.sin(th);
    const g = new THREE.Group(); g.position.set(h.lx, h.y - y0, h.lz); g.rotation.y = th; // forsiden (+z) mot veien
    parent.add(g);
    // i g: x = langs veien (bredde h.d), z = mot veien (dybde h.w)
    const Wd = h.d, Dp = h.w;
    const box = (w, ht, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, ht, d), mat); m.position.set(x, y, z); g.add(m); return m; };
    const clad = (color, rx, line = 'rgba(0,0,0,0.18)') => {
      const t = canvasTex(64, 64, (c, w, hh) => { c.fillStyle = color; c.fillRect(0, 0, w, hh); c.fillStyle = line; for (let x = 0; x < w; x += 8) c.fillRect(x, 0, 1.5, hh); });
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, 1); return new THREE.MeshToonMaterial({ map: t });
    };
    const white = toon('#ffffff'), glass = toon('#4b5f73');
    const fz = Dp / 2 + 0.03; // forsiden
    if (h.kind === 'blatt') {
      const blue = clad('#2f5487', 10), grey = toon('#cfd5de');
      box(Wd, 2.6, Dp, grey, 0, 1.3, 0);                 // underetasje
      box(Wd, 3.2, Dp, blue, 0, 4.2, 0);                 // blå etasje
      // saltak langs huset og et ark med balkong mot veien
      const roofMat = toon('#1f2937');
      for (const s of [-1, 1]) { const r = box(Wd + 0.8, 0.2, Dp / 2 + 1.3, roofMat, 0, 6.95, s * Dp / 4); r.rotation.x = s * 0.52; }
      const tri = new THREE.Shape([new THREE.Vector2(-Dp / 2, 0), new THREE.Vector2(Dp / 2, 0), new THREE.Vector2(0, 2.3)]);
      for (const e of [-1, 1]) { const m = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 0.2, bevelEnabled: false }), blue); m.rotation.y = Math.PI / 2; m.position.set(e * Wd / 2 - (e > 0 ? 0.2 : 0), 5.8, 0); g.add(m); }
      const arkX = -Wd / 2 + 2.6;
      box(4.2, 3.2, 1.6, blue, arkX, 5.6, Dp / 2 + 0.6);
      const arkTri = new THREE.Shape([new THREE.Vector2(-2.6, 0), new THREE.Vector2(2.6, 0), new THREE.Vector2(0, 1.7)]);
      const ark = new THREE.Mesh(new THREE.ExtrudeGeometry(arkTri, { depth: 3.2, bevelEnabled: false }), roofMat);
      ark.position.set(arkX, 7.2, Dp / 2 - 1.6); g.add(ark);
      const arkFace = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-2.1, 0), new THREE.Vector2(2.1, 0), new THREE.Vector2(0, 1.35)])), white);
      arkFace.position.set(arkX, 7.22, Dp / 2 + 1.62); g.add(arkFace);
      box(4.4, 1.0, 0.12, blue, arkX, 4.55, Dp / 2 + 1.45);                  // balkongrekkverk
      for (let i = 0; i < 6; i++) { const f = box(0.45, 0.3, 0.3, toon(i % 2 ? '#dc2626' : '#f43f5e'), arkX - 1.6 + i * 0.64, 5.2, Dp / 2 + 1.5); f.scale.y = 1; }
      box(Wd, 0.9, 0.12, blue, 1.5, 3.4, fz + 0.9);                          // langbalkong i første etasje
      // vinduer med hvite karmer
      for (const [x, y, w, ht] of [[1.2, 4.6, 2.6, 1.4], [3.6, 4.6, 1.2, 1.0], [-1.6, 4.6, 1.2, 1.0], [-2.6, 1.5, 1.1, 1.0], [0.2, 1.5, 1.1, 1.0], [arkX, 6.3, 2.4, 0.8]]) {
        box(w + 0.25, ht + 0.25, 0.06, white, x, y, fz + (y > 6 ? 1.4 : 0));
        box(w, ht, 0.08, glass, x, y, fz + 0.02 + (y > 6 ? 1.4 : 0));
      }
      box(1.1, 2.1, 0.1, white, 2.4, 1.05, fz);                             // hvit dør
      box(0.25, 0.25, 1.2, toon('#4b5563'), 3.6, 7.2, -1.5);                 // pipe
      // hvitt stakittgjerde og hekk mot veien
      for (let x = -Wd / 2; x <= Wd / 2 - 3; x += 0.35) box(0.12, 1.0, 0.05, white, x, 0.5, Dp / 2 + 3.2);
      box(Wd - 3, 0.1, 0.06, white, -1.5, 0.75, Dp / 2 + 3.2);
      box(2.2, 1.1, 1.0, toon('#2f6e35'), Wd / 2 - 1, 0.55, Dp / 2 + 3.2);
    } else {
      const brown = clad('#5b4433', 16, 'rgba(0,0,0,0.25)'), dark = clad('#47362a', 16, 'rgba(0,0,0,0.25)'), beige = toon('#d8ccb2');
      box(Wd, 0.9, Dp, beige, 0, 0.45, 0);
      box(Wd, 2.6, Dp, brown, 0, 2.2, 0);
      box(Wd + 0.3, 3.4, Dp + 0.3, dark, 0, 5.2, 0);
      // vindusbånd rundt huset (begge etasjer), noen med persienner
      for (const [y, ht] of [[2.2, 1.4], [5.3, 1.7]]) {
        const n = Math.floor(Wd / 2.2);
        for (let i = 0; i < n; i++) {
          const x = -Wd / 2 + 1.1 + i * 2.2, blind = (i * 7 + y) % 5 < 1.2;
          box(2.0, ht, 0.06, blind ? toon('#d6c7a1') : glass, x, y, fz + (y > 4 ? 0.15 : 0));
        }
        box(Wd, 0.1, 0.1, toon('#2b2118'), 0, y + ht / 2 + 0.05, fz + (y > 4 ? 0.17 : 0.02));
        for (const s of [-1, 1]) box(0.06, ht, Dp - 2, glass, s * (Wd / 2 + (y > 4 ? 0.18 : 0.03)), y, 0);
      }
      // lavt valmtak
      const rg = new THREE.CylinderGeometry(0.42, 0.7071, 1, 4, 1); rg.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(rg, toon('#2b2f36')); roof.scale.set(Wd + 1.6, 1.8, Dp + 1.6); roof.position.y = 7.8; g.add(roof);
      // inngang med trapp og rekkverk
      const ex = Wd / 2 - 7;
      box(3.2, 2.6, 0.08, toon('#1f2937'), ex, 2.3, fz + 0.01);
      for (let i = 0; i < 4; i++) box(4.5, 0.22, 0.5, toon('#9ca3af'), ex, 0.11 + i * 0.22, fz + 2.0 - i * 0.45);
      for (const s of [-1, 1]) box(0.08, 0.9, 2.0, toon('#4b5563'), ex + s * 2.2, 1.4, fz + 1.2);
      // skilt på hjørnet (tekst fra content/places.json)
      const st = this.cfg.sporty || {};
      const sign = textPlane(signTex(st.skilt || 'Sporty', st.undertekst || 'treningssenter', { bg: '#ffffff', fg: '#b91c1c', border: '#b91c1c' }), 4.4, 1.1);
      sign.position.set(Wd / 2 - 3, 5.3, fz + 0.25); g.add(sign);
    }
    // kollisjon: fire vegger rundt huset
    const c = (x, z) => F(h.lx + x * cs + z * sn, h.lz - x * sn + z * cs); // g-koordinater -> bedehus-lokal -> verden
    const pts = [c(-Wd / 2, -Dp / 2), c(Wd / 2, -Dp / 2), c(Wd / 2, Dp / 2), c(-Wd / 2, Dp / 2)];
    for (let i = 0; i < 4; i++) this.#addWall(pts[i], pts[(i + 1) % 4]);
  }

  // ---------------- butikken (fra bilde: hvitt trehus med valmtak, ark og kvister) ----------------
  #shop() {
    const P = this.plan.shop; if (!P) return;
    const cfg = this.cfg.butikk || {};
    const g = new THREE.Group(); g.position.set(P.x, P.y, P.z); g.rotation.y = P.yaw; this.root.add(g);
    // i g: x = langs veien, +z = forsiden mot veien
    const W = P.w, D = P.d, H1 = 3.2, H2 = 3.0, top = H1 + H2;
    const clad = (rx, ry) => {
      const t = canvasTex(64, 64, (c, w, h) => { c.fillStyle = '#f7f7f4'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.12)'; for (let y = 0; y < h; y += 8) c.fillRect(0, y, w, 1.5); });
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return new THREE.MeshToonMaterial({ map: t });
    };
    const white = clad(4, 6), trim = toon('#ffffff'), glass = toon('#3b4654'), roofMat = toon('#6b6e72'), stone = toon('#9ca3af');
    const box = (w, h, d, mat, x, y, z, par = g) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); par.add(m); return m; };
    box(W + 0.4, 0.5, D + 0.4, stone, 0, 0.25, 0);          // grunnmur
    box(W, top, D, white, 0, 0.5 + top / 2, 0);              // to etasjer med hvit kledning
    const fz = D / 2;
    // vinduer med hvite karmer, 2. etasje
    const win = (x, y, w = 1.1, h = 1.5) => { box(w + 0.3, h + 0.3, 0.08, trim, x, y, fz + 0.04); box(w, h, 0.1, glass, x, y, fz + 0.08); box(0.08, h, 0.12, trim, x, y, fz + 0.1); };
    for (const x of [-5.2, -3.2, 1.2, 2.8, 5.2]) win(x, 0.5 + H1 + 1.5);
    // butikkvinduer med grønn stripe nederst og varer bak glasset
    for (const x of [-4.6, 1.6, 4.6]) {
      box(2.4, 2.0, 0.1, glass, x, 1.9, fz + 0.06); box(2.7, 2.3, 0.06, trim, x, 1.9, fz + 0.02);
      box(2.4, 0.3, 0.12, toon('#16a34a'), x, 1.05, fz + 0.08);
      for (let i = 0; i < 3; i++) box(0.4, 0.6, 0.1, toon(['#f97316', '#dc2626', '#facc15'][i]), x - 0.6 + i * 0.6, 1.6, fz + 0.02);
    }
    // inngangsdør med buet tak over
    box(1.3, 2.3, 0.12, toon('#d6c29a'), -1.6, 1.65, fz + 0.06); box(1.3, 0.25, 0.14, toon('#16a34a'), -1.6, 1.0, fz + 0.08);
    const arch = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.9, 16, 1, false, -Math.PI / 2, Math.PI), toon('#e5e7eb'));
    arch.rotation.z = Math.PI / 2; arch.rotation.y = Math.PI / 2; arch.position.set(-1.6, 3.0, fz + 0.45); g.add(arch);
    box(1.8, 0.5, 1.2, stone, -1.6, 0.25, fz + 0.7);         // trappetrinn
    // skilt på veggen: grønn tekst
    const sign = shopLogoTex(cfg);
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.2), new THREE.MeshBasicMaterial({ map: sign, transparent: true }));
    sp.position.set(2.4, 3.35, fz + 0.12); g.add(sp);
    // valmtak, med et ark (gavl) mot veien til venstre og en kvist til høyre
    const rg = new THREE.CylinderGeometry(0.3, 0.7071, 1, 4, 1); rg.rotateY(Math.PI / 4);
    const roof = new THREE.Mesh(rg, roofMat); roof.scale.set(W + 1.2, 3.2, D + 1.2); roof.position.y = 0.5 + top + 1.6; g.add(roof);
    const ax = -4.2, gw = 5.2;
    box(gw, 2.2, 1.2, white, ax, 0.5 + top + 1.1, fz - 0.4);
    const tri = new THREE.Shape([new THREE.Vector2(-gw / 2 - 0.4, 0), new THREE.Vector2(gw / 2 + 0.4, 0), new THREE.Vector2(0, 2.6)]);
    const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 4.2, bevelEnabled: false }), roofMat);
    gable.position.set(ax, 0.5 + top + 2.1, fz - 3.6); g.add(gable);
    const face = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-gw / 2, 0), new THREE.Vector2(gw / 2, 0), new THREE.Vector2(0, 2.1)])), white);
    face.position.set(ax, 0.5 + top + 2.2, fz + 0.62); g.add(face);
    for (const x of [ax - 0.8, ax + 0.8]) { box(0.8, 1.2, 0.08, trim, x, 0.5 + top + 1.2, fz + 0.24); box(0.6, 1.0, 0.1, glass, x, 0.5 + top + 1.2, fz + 0.28); }
    box(2.4, 1.3, 1.6, white, 2.6, 0.5 + top + 1.1, fz - 1.1);   // kvist
    box(2.8, 0.15, 2.0, roofMat, 2.6, 0.5 + top + 1.85, fz - 1.1);
    box(1.6, 0.8, 0.1, glass, 2.6, 0.5 + top + 1.1, fz - 0.28);
    for (const [x, z] of [[-1.5, -1.5], [1.0, -2.2]]) box(0.7, 2.2, 0.7, toon('#44403c'), x, 0.5 + top + 3.0, z); // piper
    // kollisjon rundt det hvite huset
    const ca = Math.cos(P.yaw), sa = Math.sin(P.yaw), wp = (x, z) => ({ x: P.x + x * ca + z * sa, z: P.z - x * sa + z * ca });
    const wall = (pts) => { for (let i = 0; i < pts.length; i++) this.#addWall(pts[i], pts[(i + 1) % pts.length]); };
    wall([wp(-W / 2 - 0.2, -D / 2 - 0.2), wp(W / 2 + 0.2, -D / 2 - 0.2), wp(W / 2 + 0.2, D / 2 + 0.2), wp(-W / 2 - 0.2, D / 2 + 0.2)]);
    // selve butikken (fra bilde): lavt, grått bygg med flatt tak, glassdører, grønne vinduer og parkeringsplass
    const B = P.store; if (!B) return;
    const sg = new THREE.Group(); sg.position.set(B.x, 0, B.z); g.add(sg);
    const sbox = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); sg.add(m); return m; };
    const grey = toon('#b8bcc0'), dark = toon('#8b9096'), green = toon('#16a34a'), sf = B.d / 2;
    const E = (B.lx0 + B.lx1) / 2 - B.x; // inngangen midt foran parkeringen
    sbox(B.w, 3.6, B.d, grey, 0, 1.8, 0);
    sbox(B.w + 0.6, 0.5, B.d + 0.6, dark, 0, 3.85, 0);                                // takkant
    sbox(B.w * 0.45, 1.0, 0.4, grey, E, 4.4, sf - 0.3);                       // høyere front over inngangen
    sbox(2.6, 2.5, 0.1, glass, E, 1.25, sf + 0.06); sbox(2.8, 0.15, 0.14, green, E, 2.55, sf + 0.07); // glassdører
    for (const x of [E - 2.6, E + 2.6]) { sbox(1.8, 2.4, 0.1, glass, x, 1.4, sf + 0.06); sbox(1.8, 0.2, 0.12, green, x, 0.2, sf + 0.07); sbox(1.8, 0.2, 0.12, green, x, 2.6, sf + 0.07); }
    for (const x of [B.w * 0.1, B.w * 0.25]) sbox(1.4, 1.2, 0.1, glass, x, 1.9, sf + 0.06);
    sbox(3.2, 2.8, 0.1, toon('#d1d5db'), B.w / 2 - 2.5, 1.4, sf + 0.06);                  // varelevering (port)
    sbox(2.2, 1.6, 0.8, toon('#9ca3af'), E + 4.6, 0.8, sf + 0.6);                          // pantestasjon
    const st = shopLogoTex(cfg);
    const stp = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.05), new THREE.MeshBasicMaterial({ map: st, transparent: true })); stp.position.set(E, 4.4, sf - 0.08); sg.add(stp);
    // parkeringsplass med hvite striper og et par biler
    const lw = B.lx1 - B.lx0, ld = B.lz1 - B.lz0, lcx = (B.lx0 + B.lx1) / 2, lcz = (B.lz0 + B.lz1) / 2;
    const lot = new THREE.Mesh(new THREE.PlaneGeometry(lw + 2, ld + 1), toon('#6b7280'));
    lot.rotation.x = -Math.PI / 2; lot.position.set(lcx, 0.12, lcz); g.add(lot);
    for (let x = B.lx0 + 1; x <= B.lx1; x += 3) { const ln = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 4.2), toon('#f8fafc')); ln.rotation.x = -Math.PI / 2; ln.position.set(x, 0.14, B.lz0 + 2.3); g.add(ln); }
    for (const [x, col] of [[B.lx0 + 2.5, '#b91c1c'], [B.lx0 + 8.5, '#e5e7eb'], [B.lx1 - 0.5, '#1d4ed8']]) {
      const car = new THREE.Group(); car.position.set(x, 0.12, B.lz0 + 2.3); g.add(car);
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 4.0), toon(col)); body.position.y = 0.7; car.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 2.0), glass); cab.position.set(0, 1.4, -0.2); car.add(cab);
      for (const [wx, wz] of [[-0.9, 1.3], [0.9, 1.3], [-0.9, -1.3], [0.9, -1.3]]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 10), toon('#111827')); wh.rotation.z = Math.PI / 2; wh.position.set(wx, 0.35, wz); car.add(wh); }
      const q = wp(x, B.lz0 + 2.3); this.#addCircle(q.x, q.z, 1.6);
    }
    wall([wp(B.x - B.w / 2, B.z - B.d / 2), wp(B.x + B.w / 2, B.z - B.d / 2), wp(B.x + B.w / 2, B.z + B.d / 2), wp(B.x - B.w / 2, B.z + B.d / 2)]);
  }

  // ---------------- sveitserhuset før butikken (fra bilde) ----------------
  #villa() {
    const P = this.plan.villa; if (!P) return;
    const g = new THREE.Group(); g.position.set(P.x, P.y, P.z); g.rotation.y = P.yaw; this.root.add(g);
    // i g: x = langs veien, +z = forsiden mot veien
    const W = P.w, D = P.d, base = 1.4, H = 5.4, fz = D / 2;
    const tex = canvasTex(64, 64, (c, w, h) => { c.fillStyle = '#f7f7f4'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.12)'; for (let y = 0; y < h; y += 8) c.fillRect(0, y, w, 1.5); });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(4, 5);
    const white = new THREE.MeshToonMaterial({ map: tex }), trim = toon('#ffffff'), glass = toon('#3b4654');
    const stone = toon('#6b7280'), roofMat = toon('#7a7d80');
    const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m; };
    box(W, base, D, stone, 0, base / 2, 0);                         // grunnmur i stein
    box(W, H, D, white, 0, base + H / 2, 0);                        // to etasjer hvit kledning
    const win = (x, y, w = 1.1, h = 1.4, z = fz) => { box(w + 0.3, h + 0.3, 0.08, trim, x, y, z + 0.04); box(w, h, 0.1, glass, x, y, z + 0.08); box(w, 0.07, 0.12, trim, x, y + 0.2, z + 0.1); };
    for (const x of [-4.6, -3.0, 3.0, 4.6]) { win(x, base + 1.4); win(x, base + 4.0); }
    for (const x of [-2.6, -1.4]) win(x, base / 2 + 0.1, 0.9, 0.7);  // kjellervinduer
    // valmtak med et bratt ark midt på mot veien
    const rg = new THREE.CylinderGeometry(0.35, 0.7071, 1, 4, 1); rg.rotateY(Math.PI / 4);
    const roof = new THREE.Mesh(rg, roofMat); roof.scale.set(W + 1.2, 2.6, D + 1.2); roof.position.y = base + H + 1.3; g.add(roof);
    // veranda i to etasjer midt på, med trapp opp
    const vx = 0, vw = 4.2, vdep = 2.0, vz = fz + vdep / 2;
    box(vw, base, vdep, stone, vx, base / 2, vz);                    // steinsokkel under verandaen
    box(vw + 0.2, 0.15, vdep + 0.2, trim, vx, base + 0.05, vz);       // golv nede
    box(vw + 0.2, 0.15, vdep + 0.2, trim, vx, base + 2.85, vz);       // golv oppe (balkong)
    for (const x of [-vw / 2, -vw / 6, vw / 6, vw / 2]) for (const y0 of [base, base + 2.9]) box(0.14, 2.7, 0.14, trim, vx + x, y0 + 1.35, vz + vdep / 2 - 0.1);
    for (const x of [-vw / 2, vw / 2]) for (const y0 of [base, base + 2.9]) box(0.14, 2.7, 0.14, trim, vx + x, y0 + 1.35, fz + 0.1);
    // rekkverk og utskårne buer
    for (const y0 of [base + 0.1, base + 2.95]) {
      for (const side of [-1, 1]) box(vw / 2 - 0.9, 0.9, 0.08, trim, vx + side * (vw / 4 + 0.45), y0 + 0.45, vz + vdep / 2 - 0.05);
      for (const x of [-vw / 3, 0, vw / 3]) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.06, 6, 14, Math.PI), trim);
        arc.rotation.z = Math.PI; arc.position.set(vx + x, y0 + 2.55, vz + vdep / 2 - 0.05); g.add(arc);
      }
    }
    for (const x of [-vw / 3, vw / 3]) {                              // lilla blomster i kasser
      box(1.1, 0.3, 0.3, toon('#7c2d12'), vx + x, base + 0.75, vz + vdep / 2 + 0.05);
      const fl = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4, 0), toon('#7e22ce')); fl.scale.set(1.3, 0.7, 0.8); fl.position.set(vx + x, base + 1.05, vz + vdep / 2 + 0.05); g.add(fl);
    }
    box(1.0, 2.1, 0.1, trim, vx, base + 1.05, fz + 0.06);              // hvit dør
    win(vx, base + 4.0, 1.4, 1.3);
    for (let i = 0; i < 5; i++) box(1.8, 0.28, 0.45, stone, vx, 0.14 + i * 0.28, vz + vdep / 2 + 2.0 - i * 0.42); // trapp
    // bratt gavl over verandaen med hvit pyntelist
    const gw = vw + 1.2, gh = 2.6, gy = base + H + 0.05;
    const tri = new THREE.Shape([new THREE.Vector2(-gw / 2, 0), new THREE.Vector2(gw / 2, 0), new THREE.Vector2(0, gh)]);
    const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: vdep + D / 2, bevelEnabled: false }), roofMat);
    gable.position.set(vx, gy, 0); g.add(gable);
    const face = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-gw / 2 + 0.4, 0), new THREE.Vector2(gw / 2 - 0.4, 0), new THREE.Vector2(0, gh - 0.3)])), white);
    face.position.set(vx, gy + 0.05, vz + vdep / 2 + 0.02); g.add(face);
    const orn = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.07, 6, 18, Math.PI), trim); orn.position.set(vx, gy + 0.2, vz + vdep / 2 + 0.05); g.add(orn);
    win(vx, gy + 0.9, 0.6, 0.8, vz + vdep / 2 - 0.02);
    // kollisjon
    const ca = Math.cos(P.yaw), sa = Math.sin(P.yaw), wp = (x, z) => ({ x: P.x + x * ca + z * sa, z: P.z - x * sa + z * ca });
    const pts = [wp(-W / 2, -D / 2), wp(W / 2, -D / 2), wp(W / 2, fz), wp(vw / 2 + 1, fz), wp(vw / 2 + 1, vz + vdep / 2 + 2.3), wp(-vw / 2 - 1, vz + vdep / 2 + 2.3), wp(-vw / 2 - 1, fz), wp(-W / 2, fz)];
    for (let i = 0; i < pts.length; i++) this.#addWall(pts[i], pts[(i + 1) % pts.length]);
  }

  // ---------------- Berg vest: busskur, gressbakke, mørkt hus, innkjørsel, postkassestativ ----------------
  // Laget etter et bilde fra Skodjevegen. Lokale grupper: +z = kjøreretningen, +x = bort fra veien (venstre).
  #bergvest() {
    const B = this.plan.bergvest; if (!B) return;
    const tr = this.track, hf = this.hf, n = tr.count;
    const root = new THREE.Group(); this.root.add(root);
    const tang = (i) => tr.tangents[((B.i0 + 7 + Math.round(i)) % n + n) % n];
    /** Gruppe ved (i, left) i høyde y, vendt langs veien. */
    const at = (i, left, y) => {
      const p = B.L(i, left), t = tang(i), g = new THREE.Group();
      g.position.set(p.x, y ?? hf.meshAt(p.x, p.z), p.z); g.rotation.y = Math.atan2(t.x, t.z); root.add(g);
      g.F = this.#frame(p.x, p.z, t.x, t.z); // lokal -> verden (for kollisjon)
      return g;
    };
    const atF = (a, left, y) => {
      const p = B.Lf(a, left), t = B.t0, g = new THREE.Group();
      g.position.set(p.x, y ?? hf.meshAt(p.x, p.z), p.z); g.rotation.y = Math.atan2(t.x, t.z); root.add(g);
      g.F = this.#frame(p.x, p.z, t.x, t.z);
      return g;
    };
    const box = (g, w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m; };
    const yard = (i) => B.yr(i) + B.LIFT;

    // ---- innkjørselen (grus) ----
    {
      const pts = [];
      for (let k = 0; k < B.drive.length - 1; k++) {
        const a = B.drive[k], b = B.drive[k + 1], m = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z));
        for (let q = 0; q < m; q++) pts.push({ x: a.x + (b.x - a.x) * q / m, z: a.z + (b.z - a.z) * q / m });
      }
      pts.push(B.drive[B.drive.length - 1]);
      const pos = [], idx = [];
      pts.forEach((p, k) => {
        const o = pts[Math.max(0, k - 1)], q = pts[Math.min(pts.length - 1, k + 1)];
        let dx = q.x - o.x, dz = q.z - o.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const w = k < 4 ? 3.4 - k * 0.3 : 1.9;                       // vid munning mot veien
        for (const s of [-1, 1]) { const X = p.x - dz * w * s, Z = p.z + dx * w * s; pos.push(X, hf.meshAt(X, Z) + 0.12, Z); }
        if (k < pts.length - 1) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
      root.add(new THREE.Mesh(geo, new THREE.MeshToonMaterial({ color: '#9d978c', side: THREE.DoubleSide })));
    }

    // ---- busskuret: glass i mørk ramme, benk, frostet tak, skilt ----
    {
      const g = at(12, 9.4, B.yr(12));
      const frame = toon('#2b2f33');
      const glass = new THREE.MeshLambertMaterial({ color: '#cfe3ea', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
      const DX = 0.8, DZ = 1.9, H = 2.3;
      box(g, 2.4, 0.16, 4.6, toon('#b9b9b1'), 0.1, 0.08, 0);                         // betongplate
      for (const x of [-DX, DX]) for (const z of [-DZ, -0.63, 0.63, DZ]) box(g, 0.09, H, 0.09, frame, x, 0.16 + H / 2, z);
      for (const y of [0.4, 0.16 + H]) {                                             // rammer oppe og nede
        box(g, 0.07, 0.07, DZ * 2, frame, DX, y, 0);
        for (const z of [-DZ, DZ]) box(g, DX * 2, 0.07, 0.07, frame, 0, y, z);
      }
      box(g, 0.07, 0.07, DZ * 2, frame, -DX, 0.16 + H, 0);
      const pane = (w, h, x, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glass); m.position.set(x, 0.3 + h / 2, z); m.rotation.y = ry; g.add(m); };
      pane(DZ * 2, H - 0.2, DX, 0, Math.PI / 2);                                     // bakvegg
      for (const z of [-DZ, DZ]) pane(DX * 2, H - 0.2, 0, z, 0);                     // sidevegger
      const roof = box(g, DX * 2 + 0.5, 0.08, DZ * 2 + 0.4, new THREE.MeshLambertMaterial({ color: '#d8dcd0', transparent: true, opacity: 0.85 }), 0, 0.16 + H + 0.12, 0);
      roof.rotation.z = -0.06;
      box(g, 0.1, 0.16, DZ * 2 + 0.45, frame, -DX - 0.25, 0.16 + H + 0.14, 0);       // takkant mot veien
      box(g, 0.42, 0.06, 1.5, toon('#8b6b4a'), DX - 0.3, 0.62, 0.45);                // benken
      for (const z of [-0.2, 1.1]) box(g, 0.05, 0.45, 0.05, frame, DX - 0.3, 0.38, z);
      const sign = textPlane(signTex(B.name || 'Berg vest', null, { bg: '#f8fafc', fg: '#111827', border: '#1f2937' }), 1.9, 0.48);
      sign.position.set(-DX - 0.32, 0.16 + H + 0.45, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
      const back = sign.clone(); back.rotation.y = Math.PI / 2; back.position.x += 0.02; g.add(back);
      for (const z of [-1, 1]) { const w = g.F(0, z); this.#addCircle(w.x, w.z, 1.15); }
    }

    // ---- hus: mørk kledning, hvite vinduer og hjørnekasser, grått saltak ----
    const house = (g, { W, D, wallH, roofH, wall, trim, roof, found = '#e5e7eb', foundH = 0.9 }) => {
      const tex = canvasTex(64, 64, (c, w, h) => { c.fillStyle = wall; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.22)'; for (let x = 0; x < w; x += 8) c.fillRect(x, 0, 1.5, h); });
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 2);
      const wm = new THREE.MeshToonMaterial({ map: tex }), tm = toon(trim), rm = toon(roof);
      box(g, D, foundH + 2, W, toon(found), 0, foundH / 2 - 1, 0);                      // grunnmur (går litt ned i bakken)
      box(g, D, wallH, W, wm, 0, foundH + wallH / 2, 0);
      for (const x of [-D / 2, D / 2]) for (const z of [-W / 2, W / 2]) box(g, 0.2, wallH, 0.2, tm, x, foundH + wallH / 2, z);
      const top = foundH + wallH;
      const tri = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, roofH)]);
      const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: W, bevelEnabled: false }), wm);
      gable.position.set(0, top, -W / 2); g.add(gable);
      const a = Math.atan2(roofH, D / 2), len = Math.hypot(D / 2, roofH) + 0.75;
      for (const s of [-1, 1]) {
        const r = box(g, len, 0.18, W + 0.9, rm, s * (D / 4 + 0.12), top + roofH / 2 + 0.02, 0);
        r.rotation.z = s < 0 ? a : -a;
      }
      for (const z of [-W / 2 - 0.42, W / 2 + 0.42]) for (const s of [-1, 1]) {      // hvite vindskier
        const b = box(g, len, 0.22, 0.08, tm, s * (D / 4 + 0.12), top + roofH / 2 - 0.08, z); b.rotation.z = s < 0 ? a : -a;
      }
      return { top, wm, tm };
    };
    // vindu på langsiden mot veien (x = -D/2) eller på gavlen (z = ±W/2)
    const glassM = toon('#7f939f');
    const winX = (g, D, z, y, w, h, panes = 1, sx = -1) => {
      const x = sx * D / 2;
      box(g, 0.08, h + 0.26, w + 0.26, toon('#ffffff'), x + sx * 0.04, y, z);
      box(g, 0.1, h, w, glassM, x + sx * 0.07, y, z);
      for (let k = 1; k < panes; k++) box(g, 0.12, h, 0.07, toon('#ffffff'), x + sx * 0.09, y, z - w / 2 + (w * k) / panes);
      box(g, 0.12, 0.07, w, toon('#ffffff'), x + sx * 0.09, y + h * 0.18, z);
    };
    const winZ = (g, W, x, y, w, h, sz) => {
      const z = sz * W / 2;
      box(g, w + 0.26, h + 0.26, 0.08, toon('#ffffff'), x, y, z + sz * 0.04);
      box(g, w, h, 0.1, glassM, x, y, z + sz * 0.07);
      box(g, 0.07, h, 0.12, toon('#ffffff'), x, y, z + sz * 0.09);
    };
    {
      const W = 11.5, D = 8, wallH = 3.1, roofH = 2.5;
      const g = at(17, 27, yard(17));
      const { top } = house(g, { W, D, wallH, roofH, wall: '#353b40', trim: '#ffffff', roof: '#6c7074' });
      const y = 0.9 + 1.55;
      winX(g, D, -4.4, y, 1.0, 1.25, 2); winX(g, D, -3.0, y, 1.0, 1.25, 2);
      winX(g, D, -0.5, y, 3.4, 1.55, 4);                                            // det store vinduet midt på
      box(g, 0.9, 0.12, 4.0, toon('#d6d3d1'), -D / 2 - 0.45, y + 1.05, -0.5);       // lite tak over vinduet
      box(g, 0.08, 0.2, 4.0, toon('#ffffff'), -D / 2 - 0.88, y + 0.98, -0.5);
      winX(g, D, 2.3, y, 1.0, 1.25, 2); winX(g, D, 3.7, y, 1.0, 1.25, 2);
      winX(g, D, -3.6, 0.45, 0.8, 0.45, 1); winX(g, D, 2.9, 0.45, 0.8, 0.45, 1);   // kjellervinduer
      for (const sz of [-1, 1]) { winZ(g, W, -1.6, y, 1.0, 1.25, sz); winZ(g, W, 1.6, y, 1.0, 1.25, sz); winZ(g, W, 0, top + 0.9, 0.7, 0.8, sz); }
      box(g, 1.0, 2.05, 0.1, toon('#f8fafc'), 1.8, 0.9 + 1.02, W / 2 + 0.06);        // dør mot innkjørselen
      box(g, 0.6, 1.4, 0.6, toon('#4b5054'), 1.2, top + roofH - 0.1, 2.2);           // pipe
    }
    // hvitt hus lenger bak, mellom de to
    {
      const p = B.L(30, 52), g = at(30, 52, hf.meshAt(p.x, p.z));
      house(g, { W: 9, D: 7, wallH: 2.8, roofH: 2.2, wall: '#e9edf0', trim: '#ffffff', roof: '#55595d', foundH: 0.6 });
      winX(g, 7, -2, 2.0, 1.0, 1.1, 2); winX(g, 7, 2, 2.0, 1.0, 1.1, 2);
    }

    // ---- bilene på tunet: hvit varebil og to sølvgrå biler ----
    const car = (i, left, { len, wid, h, color, van = false }) => {
      const g = at(i, left);                    // står på bakken slik den er tegnet
      const body = toon(color), dark = toon('#1f2937'), glass = toon('#4b5866');
      if (van) {
        box(g, wid, h - 0.35, len - 0.9, body, 0, 0.35 + (h - 0.35) / 2, -0.45);
        box(g, wid, 0.75, 0.9, body, 0, 0.35 + 0.37, len / 2 - 0.45);                // panser
        const ws = box(g, wid - 0.1, 0.8, 0.08, glass, 0, 1.45, len / 2 - 0.92); ws.rotation.x = -0.35;
        for (const sx of [-1, 1]) box(g, 0.06, 0.5, 0.9, glass, sx * (wid / 2 + 0.01), 1.45, len / 2 - 1.4);
        box(g, 0.06, 0.32, len - 1.6, toon('#dc2626'), wid / 2 + 0.01, 1.2, -0.7);    // rød stripe på siden (mot veien)
        box(g, 0.06, 0.12, len - 1.6, toon('#f59e0b'), wid / 2 + 0.01, 0.98, -0.7);
      } else {
        box(g, wid, 0.6, len, body, 0, 0.6, 0);
        const cab = box(g, wid - 0.15, 0.5, len * 0.5, body, 0, 1.15, -len * 0.06);
        for (const sx of [-1, 1]) box(g, 0.06, 0.34, len * 0.42, glass, sx * (wid / 2 - 0.06), 1.15, -len * 0.06);
        box(g, wid - 0.25, 0.36, 0.06, glass, 0, 1.15, len * 0.19 + 0.02);
        cab.scale.y = 1;
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12), dark);
        w.rotation.z = Math.PI / 2; w.position.set(sx * (wid / 2 - 0.05), 0.34, sz * (len / 2 - 0.75)); g.add(w);
      }
      // de er parkert med fronten mot vest (mot venstre på bildet)
      g.rotation.y += Math.PI;
      for (const z of [-len / 4, len / 4]) { const w = g.F(0, z); this.#addCircle(w.x, w.z, wid / 2 + 0.35); }
    };
    car(6, 17, { len: 5.3, wid: 2.0, h: 2.3, color: '#ffffff', van: true });
    car(11.5, 17.2, { len: 4.1, wid: 1.75, h: 1.4, color: '#c5cbd1' });
    car(16.5, 17.4, { len: 4.7, wid: 1.85, h: 1.35, color: '#d7dbdf' });

    // ---- busker, hekk og det røde lønnetreet ----
    const leaf = (g, r, color, x, y, z, sx = 1, sy = 0.8) => { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), toon(color)); m.position.set(x, y, z); m.scale.set(sx, sy, sx); g.add(m); return m; };
    {
      const g = at(25.5, 21);
      box(g, 0.35, 2.2, 0.35, toon('#5b3a26'), 0, 1.1, 0);
      for (const [x, y, z, r] of [[0, 3.4, 0, 2.0], [0.9, 2.9, 0.8, 1.4], [-0.9, 3.0, -0.7, 1.5], [0.2, 4.3, -0.3, 1.4], [-0.6, 2.6, 1.0, 1.2]])
        leaf(g, r, x > 0 ? '#8e1f2f' : '#a3283a', x, y, z, 1, 0.85);
    }
    for (const [i, l, r, c] of [[1, 14, 1.6, '#3f7d3a'], [-1, 17.5, 2.0, '#4a8a3f'], [2.5, 21, 1.5, '#3f7d3a'], [21.5, 14.5, 1.1, '#4f8f45'], [31, 24, 1.3, '#3d7a37']]) {
      const g = at(i, l);
      leaf(g, r, c, 0, r * 0.6, 0, 1.2, 0.75);
    }
    for (const [i, l] of [[10, 33], [20, 33.5], [35, 27]]) { const g = at(i, l); leaf(g, 2.2, '#2f6e35', 0, 3.0, 0, 1, 1.4); } // trær bak huset

    // =========== nabohusene vest for busskuret (bilde 2), bak startstreken; før svingen er det bare jorde: oransje hus med stor balkong, grått hus, hekk, stolpe ===========
    // tett, høy hekk på toppen av gressbakken, med en åpning ved strømstolpen
    {
      const hedge = toon('#2c5a2a'), hedge2 = toon('#336633');
      for (let i = -38; i <= -4; i += 1.5) {
        if (i > -26 && i < -23) continue;
        const g = at(i, 17.5);
        const h = 2.3 + Math.sin(i * 1.7) * 0.12;
        box(g, 1.4, h, 1.62, (i * 2) % 3 < 1.5 ? hedge : hedge2, 0, h / 2, 0);
        box(g, 1.2, 0.3, 1.55, hedge2, 0, h + 0.05, 0);
        const w = g.F(0, 0); this.#addCircle(w.x, w.z, 0.85);
      }
    }
    // strømstolpe med barduner (gul og svart beskyttelse nederst på wiren)
    {
      const g = at(-24.5, 16.5);
      box(g, 0.28, 10, 0.28, toon('#8a8278'), 0, 5, 0);
      box(g, 0.16, 0.16, 2.4, toon('#6b6259'), 0, 9.2, 0);
      for (const z of [-1.1, 0, 1.1]) box(g, 0.1, 0.25, 0.1, toon('#e5e7eb'), 0, 9.42, z);
      const wire = (x1, y1, z1, x2, y2, z2, mat, r = 0.03) => {
        const a = new THREE.Vector3(x1, y1, z1), b = new THREE.Vector3(x2, y2, z2), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 5), mat);
        m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(m);
      };
      wire(0, 8.6, 0, -4.2, -0.6, 3.2, toon('#4b5563'));                                  // bardun ned mot veien
      for (let k = 0; k < 4; k++) { const f0 = 0.78 + k * 0.055, f1 = f0 + 0.05;           // gul/svart hylse
        wire(-4.2 * f0, 8.6 - 9.2 * f0, 3.2 * f0, -4.2 * f1, 8.6 - 9.2 * f1, 3.2 * f1, toon(k % 2 ? '#111827' : '#facc15'), 0.07); }
      for (const z of [-1.1, 0, 1.1]) { wire(0, 9.45, z, 3, 9.6, -22, toon('#374151'), 0.02); wire(0, 9.45, z, 2, 9.6, 26, toon('#374151'), 0.02); } // ledninger
      const w = g.F(0, 0); this.#addCircle(w.x, w.z, 0.5);
    }

    // ---- det oransje huset: grå underetasje, oransje overetasje, lang balkong, arker med gavl mot veien ----
    {
      const W = 15, D = 9, h1 = 2.6, h2 = 2.8, RH = 2.6;
      const orange = new THREE.MeshToonMaterial({ map: (() => { const t = canvasTex(64, 64, (c, w, h) => { c.fillStyle = '#d6832f'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(90,40,0,0.25)'; for (let x = 0; x < w; x += 8) c.fillRect(x, 0, 1.5, h); }); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 2); return t; })() });
      const grey = toon('#cdd0cc'), white = toon('#ffffff'), roofM = toon('#2d3034'), dark = toon('#5b6670');
      const g = at(-16, 31, B.yr(-16) + B.LIFT);
      box(g, D, h1 + 1, W, grey, 0, (h1 - 1) / 2, 0);                                        // underetasje i mur
      box(g, D, h2, W, orange, 0, h1 + h2 / 2, 0);
      for (const x of [-D / 2, D / 2]) for (const z of [-W / 2, W / 2]) box(g, 0.2, h2, 0.2, white, x, h1 + h2 / 2, z);
      const top = h1 + h2;
      // hovedtak (møne langs veien)
      const tri = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, RH)]);
      const gab = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: W, bevelEnabled: false }), orange); gab.position.set(0, top, -W / 2); g.add(gab);
      const a = Math.atan2(RH, D / 2), len = Math.hypot(D / 2, RH) + 0.8;
      for (const sx of [-1, 1]) { const r = box(g, len, 0.18, W + 0.9, roofM, sx * (D / 4 + 0.12), top + RH / 2 + 0.02, 0); r.rotation.z = sx < 0 ? a : -a; }
      // arken: gavl mot veien på høyre del (øst)
      const AW = 5.2, AZ = 4.4, AD = 1.2, ARH = 2.2;
      box(g, AD + 0.1, h2, AW, orange, -D / 2 - AD / 2, h1 + h2 / 2, AZ);
      const at3 = new THREE.Shape([new THREE.Vector2(-AW / 2, 0), new THREE.Vector2(AW / 2, 0), new THREE.Vector2(0, ARH)]);
      const ag = new THREE.ExtrudeGeometry(at3, { depth: D / 2 + AD, bevelEnabled: false }); ag.rotateY(Math.PI / 2);
      const am = new THREE.Mesh(ag, orange); am.position.set(-D / 2 - AD, top, AZ); g.add(am);
      const aa = Math.atan2(ARH, AW / 2), alen = Math.hypot(AW / 2, ARH) + 0.6;
      for (const sz of [-1, 1]) {
        const r = box(g, D / 2 + AD + 0.5, 0.16, alen, roofM, -D / 4 - AD / 2 - 0.2, top + ARH / 2 + 0.05, AZ + sz * (AW / 4 + 0.1)); r.rotation.x = sz < 0 ? -aa : aa;
        const b = box(g, 0.08, 0.22, alen, white, -D / 2 - AD - 0.3, top + ARH / 2 - 0.05, AZ + sz * (AW / 4 + 0.1)); b.rotation.x = sz < 0 ? -aa : aa; // hvite vindskier
      }
      const xf = -D / 2 - AD;                                                                  // fasaden på arken
      for (const z of [AZ - 1.2, AZ + 1.2]) { box(g, 0.08, 1.75, 1.45, white, xf - 0.04, h1 + 1.35, z); box(g, 0.1, 1.5, 1.2, dark, xf - 0.07, h1 + 1.35, z); box(g, 0.12, 1.5, 0.07, white, xf - 0.09, h1 + 1.35, z); }
      box(g, 0.08, 0.7, 0.9, white, xf - 0.04, top + 0.8, AZ); box(g, 0.1, 0.5, 0.7, dark, xf - 0.07, top + 0.8, AZ);
      // store vinduer bak balkongen
      const fx = -D / 2;
      box(g, 0.08, 1.75, 4.6, white, fx - 0.04, h1 + 1.4, -2.6); box(g, 0.1, 1.5, 4.4, dark, fx - 0.07, h1 + 1.4, -2.6);
      for (let k = 1; k < 4; k++) box(g, 0.12, 1.5, 0.08, white, fx - 0.09, h1 + 1.4, -4.8 + k * 1.1);
      box(g, 0.08, 1.75, 1.3, white, fx - 0.04, h1 + 1.4, 0.8); box(g, 0.1, 1.5, 1.05, dark, fx - 0.07, h1 + 1.4, 0.8);
      box(g, 0.08, 1.4, 1.1, white, fx - 0.04, h1 + 1.5, -6.4); box(g, 0.1, 1.2, 0.9, dark, fx - 0.07, h1 + 1.5, -6.4);
      // underetasjen: mørke vinduer og en dør
      for (const z of [-5.5, -2.5, 0.5, 3.6]) { box(g, 0.08, 1.0, 1.1, toon('#e5e7eb'), fx - 0.04, 1.3, z); box(g, 0.1, 0.85, 0.95, toon('#3f4a52'), fx - 0.07, 1.3, z); }
      box(g, 0.1, 2.0, 0.95, toon('#6b7280'), fx - 0.06, 1.0, -4.0);
      // balkongen: dekke på stolper, oransje spilerekkverk
      const BZ0 = -W / 2 - 0.2, BZ1 = AZ - AW / 2 - 0.1, BD = 2.0, by = h1 + 0.05;
      const bl = BZ1 - BZ0, bz = (BZ0 + BZ1) / 2;
      box(g, BD, 0.2, bl, toon('#b8662a'), fx - BD / 2, by, bz);
      for (let z = BZ0 + 0.2; z <= BZ1; z += 3.1) box(g, 0.16, by, 0.16, toon('#e5e7eb'), fx - BD + 0.15, by / 2, z);
      const slats = canvasTex(128, 32, (c, w, h) => { c.fillStyle = '#c86f25'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(60,25,0,0.55)'; for (let x = 4; x < w; x += 8) c.fillRect(x, 3, 3, h - 6); });
      slats.wrapS = THREE.RepeatWrapping; slats.repeat.set(bl / 2.5, 1);
      const rail = new THREE.MeshToonMaterial({ map: slats });
      box(g, 0.08, 1.0, bl, rail, fx - BD, by + 0.6, bz);
      for (const z of [BZ0, BZ1]) box(g, BD, 1.0, 0.08, rail, fx - BD / 2, by + 0.6, z);
      box(g, 0.14, 0.1, bl + 0.1, toon('#b8662a'), fx - BD, by + 1.13, bz);
      box(g, 0.5, 1.3, 0.5, roofM, 0.8, top + RH - 0.2, -3);                                    // pipe
      // kollisjon (står innenfor der bilene kan kjøre i svingen)
      const ca = [g.F(-D / 2 - BD, -W / 2), g.F(-D / 2 - BD, W / 2), g.F(D / 2, W / 2), g.F(D / 2, -W / 2)];
      for (let k = 0; k < 4; k++) this.#addWall(ca[k], ca[(k + 1) % 4]);
    }
    // lite oransje uthus med hvite hjørner til høyre for huset
    {
      const g = at(-6, 25, B.yr(-6) + B.LIFT);
      house(g, { W: 3.6, D: 3.2, wallH: 2.1, roofH: 1.2, wall: '#d6832f', trim: '#ffffff', roof: '#2d3034', foundH: 0.2 });
      box(g, 0.08, 1.7, 1.0, toon('#f8fafc'), -1.62, 1.05, 0);
    }
    // blodbøk (mørk lilla) og frukttrær
    {
      const g = at(-9, 44);
      box(g, 0.4, 2.6, 0.4, toon('#4a3426'), 0, 1.3, 0);
      for (const [x, y, z, r] of [[0, 4.2, 0, 2.4], [0.8, 3.4, 1.4, 1.6], [-1, 3.6, -1.2, 1.7], [0, 5.6, 0.4, 1.5]]) leaf(g, r, '#4b2635', x, y, z, 1, 0.9);
    }
    for (const [i, l, r] of [[-7, 21.5, 1.9], [-28, 22, 1.6]]) { const g = at(i, l); box(g, 0.3, 1.6, 0.3, toon('#5b3a26'), 0, 0.8, 0); leaf(g, r, '#4f8a3c', 0, 2.3, 0, 1.1, 0.9); }
    // ---- det grå huset: to etasjer, hvite lister, ark mot veien, pipe ----
    {
      const W = 9.5, D = 8, g = at(-33, 31, B.yr(-33) + B.LIFT);
      const { top } = house(g, { W, D, wallH: 5.0, roofH: 3.0, wall: '#9fa6ab', trim: '#ffffff', roof: '#4b5055', foundH: 0.7 });
      for (const y of [2.0, 4.5]) for (const z of [-3.2, -1.1, 1.3, 3.3]) winX(g, D, z, y, 0.9, 1.25, 2);
      for (const sz of [-1, 1]) { winZ(g, W, -1.6, 2.0, 0.9, 1.25, sz); winZ(g, W, 1.6, 2.0, 0.9, 1.25, sz); winZ(g, W, -1.6, 4.5, 0.9, 1.25, sz); winZ(g, W, 1.6, 4.5, 0.9, 1.25, sz); winZ(g, W, 0, top + 1.1, 0.8, 0.9, sz); }
      // arken på taket mot veien
      const dw = 3.2, dh = 1.9, dx = -D / 2 + 1.6;
      box(g, 2.2, 1.6, dw, toon('#9fa6ab'), dx, top + 0.8, 0.5);
      const t3 = new THREE.Shape([new THREE.Vector2(-dw / 2 - 0.3, 0), new THREE.Vector2(dw / 2 + 0.3, 0), new THREE.Vector2(0, dh * 0.7)]);
      const dg = new THREE.ExtrudeGeometry(t3, { depth: 2.6, bevelEnabled: false }); dg.rotateY(Math.PI / 2);
      const dm = new THREE.Mesh(dg, toon('#4b5055')); dm.position.set(dx - 1.3, top + 1.6, 0.5); g.add(dm);
      box(g, 0.08, 1.1, 1.6, toon('#ffffff'), dx - 1.12, top + 0.85, 0.5); box(g, 0.1, 0.9, 1.4, glassM, dx - 1.15, top + 0.85, 0.5);
      box(g, 0.6, 1.4, 0.6, toon('#2f3337'), 1.2, top + 2.5, -1.5);                            // pipe
      const ca = [g.F(-D / 2, -W / 2), g.F(-D / 2, W / 2), g.F(D / 2, W / 2), g.F(D / 2, -W / 2)];
      for (let k = 0; k < 4; k++) this.#addWall(ca[k], ca[(k + 1) % 4]);
    }
    // lite rødt uthus bak, mellom husene
    // ---- svingen opp til venstre (bilde 3): mørkt, gammelt uthus i hjørnet, steingarder, rød løe, kraftmast ----
    {
      const g = atF(61, 22);                                    // gavlen mot hovedveien
      const plank = canvasTex(64, 64, (c, w, h) => { c.fillStyle = '#3e322b'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.35)'; for (let x = 0; x < w; x += 7) c.fillRect(x, 0, 1.5, h); });
      plank.wrapS = plank.wrapT = THREE.RepeatWrapping; plank.repeat.set(3, 2);
      box(g, 4.2, 0.6, 3.6, toon('#8d8f8a'), 0, 0.1, 0);                               // steinfot
      const body = box(g, 3.6, 3.0, 3.0, new THREE.MeshToonMaterial({ map: plank }), 0, 1.9, 0);
      const tri = new THREE.Shape([new THREE.Vector2(-1.5, 0), new THREE.Vector2(1.5, 0), new THREE.Vector2(0, 2.0)]);
      const gg = new THREE.ExtrudeGeometry(tri, { depth: 3.6, bevelEnabled: false }); gg.rotateY(Math.PI / 2);
      const gm = new THREE.Mesh(gg, body.material); gm.position.set(-1.8, 3.4, 0); g.add(gm);
      const a = Math.atan2(2.0, 1.5), len = Math.hypot(1.5, 2.0) + 0.45;
      for (const sz of [-1, 1]) { const r = box(g, 4.1, 0.14, len, toon('#2a2522'), 0, 4.45, sz * 0.82); r.rotation.x = sz < 0 ? -a : a; }
      for (const sx of [-1, 1]) { box(g, 0.08, 0.75, 0.9, toon('#ffffff'), sx * 1.82, 2.8, 0); box(g, 0.1, 0.6, 0.75, toon('#5b6670'), sx * 1.84, 2.8, 0); }
      for (const [x, y, z, r] of [[-1.6, 1.2, -1.2, 0.8], [-1.7, 2.2, -0.4, 0.7], [-1.5, 0.7, 0.6, 0.7], [-1.0, 3.2, -1.3, 0.55]]) leaf(g, r, '#6d5a3a', x, y, z, 0.6, 1.2); // vissen klatreplante
      const w = g.F(0, 0); this.#addCircle(w.x, w.z, 2.6);
    }
    // tørrmurte steingarder (grå) mellom uthuset og løa
    {
      const stone = [toon('#8f918c'), toon('#7d807b'), toon('#a2a49f')];
      for (const [a0, a1, l] of [[40, 58.5, 24], [36, 47, 41]]) for (let a = a0; a <= a1; a += 0.9) {
        const g = atF(a, l + Math.sin(a) * 0.2); box(g, 0.95, 0.9 + Math.sin(a * 2.3) * 0.15, 1.1, stone[Math.floor(a * 1.3) % 3], 0, 0.4, 0);
      }
    }
    // rød løe med grått tak bak steingarden
    { const g = atF(44, 48); house(g, { W: 9, D: 5.5, wallH: 2.8, roofH: 1.7, wall: '#a3302a', trim: '#a3302a', roof: '#4b5055', found: '#9ca3af', foundH: 0.3 });
      box(g, 0.08, 0.6, 0.8, toon('#ffffff'), -2.79, 2.3, 0); box(g, 0.08, 1.6, 0.9, toon('#4b2a22'), -2.79, 1.1, -2.6); }
    // kraftmast i stål til høyre for veien opp
    {
      const g = atF(97, 26), H = 22, steel = toon('#8a8f94');
      const beam = (x1, y1, z1, x2, y2, z2, r = 0.09) => {
        const a = new THREE.Vector3(x1, y1, z1), b = new THREE.Vector3(x2, y2, z2), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 4), steel);
        m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(m);
      };
      const w = (y) => 2.2 * (1 - y / H) + 0.4;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) beam(sx * w(0), 0, sz * w(0), sx * w(H), H, sz * w(H), 0.13);
      for (let y = 2; y < H; y += 3) for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) {
        beam(a[0] * w(y), y, a[1] * w(y), b[0] * w(y + 3), y + 3, b[1] * w(y + 3)); }
      for (const y of [H - 5, H - 1]) beam(0, y, -5, 0, y, 5, 0.12);
      for (const z of [-5, 0, 5]) for (const y of [H - 5, H - 1]) { beam(0, y, z, 0, y - 1.2, z, 0.05); beam(0, y - 1.2, z, -60, y + 2, z, 0.025); beam(0, y - 1.2, z, 60, y - 4, z, 0.025); }
    }

    // ---- huset inne i høyresvingen (bilde 5): lyst hus, mørkt tak, liten ark, overbygd terrasse, bobil, store busker ----
    {
      const W = 11, D = 8, g = atF(96, 44);
      const { top } = house(g, { W, D, wallH: 3.0, roofH: 2.7, wall: '#ebe7da', trim: '#ffffff', roof: '#4c535a', found: '#c9ccc7', foundH: 0.8 });
      const y = 0.8 + 1.4;
      winX(g, D, -3.6, y, 1.8, 1.4, 3); winX(g, D, -0.6, y, 1.6, 1.4, 2); winX(g, D, 1.6, y, 1.0, 1.3, 1); winX(g, D, 3.8, y, 1.4, 1.3, 2);
      for (const sz of [-1, 1]) { winZ(g, W, -1.5, y, 1.0, 1.2, sz); winZ(g, W, 1.5, y, 1.0, 1.2, sz); winZ(g, W, 0, top + 1.0, 0.7, 0.8, sz); }
      // liten ark midt på taket mot veien
      const ark = new THREE.Shape([new THREE.Vector2(-1.5, 0), new THREE.Vector2(1.5, 0), new THREE.Vector2(0, 1.5)]);
      box(g, 1.8, 1.3, 2.8, toon('#ebe7da'), -D / 2 + 1.5, top + 0.55, 0.3);
      const ag = new THREE.ExtrudeGeometry(ark, { depth: 2.2, bevelEnabled: false }); ag.rotateY(Math.PI / 2);
      const am = new THREE.Mesh(ag, toon('#4c535a')); am.position.set(-D / 2 + 0.5, top + 1.15, 0.3); g.add(am);
      box(g, 0.08, 0.8, 0.8, toon('#ffffff'), -D / 2 + 0.58, top + 0.6, 0.3); box(g, 0.1, 0.62, 0.62, glassM, -D / 2 + 0.55, top + 0.6, 0.3);
      box(g, 0.6, 1.5, 0.6, toon('#3b3f44'), -1.0, top + 1.9, -3.2);                        // pipe
      // overbygd terrasse på venstre side (vest)
      box(g, 3.6, 0.15, 3.4, toon('#cbd5e1'), -D / 2 - 0.4, 3.75, -W / 2 - 1.5);
      for (const [x, z] of [[-D / 2 - 2, -W / 2 - 3], [-D / 2 - 2, -W / 2 - 0.2], [-D / 2 + 1.2, -W / 2 - 3]]) box(g, 0.14, 3.0, 0.14, toon('#ffffff'), x, 2.25, z);
      box(g, 3.6, 0.2, 3.4, toon('#8b6b4a'), -D / 2 - 0.4, 0.9, -W / 2 - 1.5);
      box(g, 0.06, 0.8, 3.4, toon('#4b5563'), -D / 2 - 2.1, 1.35, -W / 2 - 1.5);
      // hvit bobil foran huset
      box(g, 2.2, 2.4, 6.0, toon('#f8fafc'), -D / 2 - 2.8, 1.45, 0.3);
      box(g, 2.0, 0.9, 1.2, toon('#f8fafc'), -D / 2 - 2.8, 1.0, 3.9);
      box(g, 0.06, 0.5, 4.0, toon('#64748b'), -D / 2 - 3.92, 1.9, -0.2);
      for (const z of [-1.8, 3.3]) for (const x of [-D / 2 - 3.9, -D / 2 - 1.7]) { const wl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.25, 12), toon('#1f2937')); wl.rotation.z = Math.PI / 2; wl.position.set(x, 0.42, z); g.add(wl); }
      // store runde busker og hekk foran
      for (const [x, z, r, h] of [[-D / 2 - 3, 6.8, 2.2, 1.5], [-D / 2 - 6, 4.0, 1.6, 0.9], [-D / 2 - 6.5, -2.5, 1.8, 0.9], [-D / 2 - 5, -6.5, 2.0, 1.0], [-D / 2 - 7.5, -8.0, 1.8, 0.9]]) leaf(g, r, '#3f6f36', x, r * 0.7, z, 1, h);
      for (let z = -W / 2 - 4; z <= W / 2; z += 1.5) box(g, 1.2, 2.2, 1.6, toon('#2c5a2a'), -D / 2 - 9, 1.1, z);
      // to trestolper (strøm) til høyre
      for (const z of [W / 2 + 4.5, W / 2 + 6.5]) box(g, 0.28, 9.5, 0.28, toon('#9a9188'), -D / 2 - 4, 4.75, z);
      box(g, 0.2, 0.2, 2.6, toon('#7a7168'), -D / 2 - 4, 8.8, W / 2 + 5.5);
      const ca = [g.F(-D / 2 - 4, -W / 2 - 3.2), g.F(-D / 2 - 4, W / 2 + 4), g.F(D / 2, W / 2 + 4), g.F(D / 2, -W / 2 - 3.2)];
      for (let k = 0; k < 4; k++) this.#addWall(ca[k], ca[(k + 1) % 4]);
    }

    // ---- gården oppe i lia (bilde 4): høy rød løe, langt fjøs med grønt tak, mørkt uthus, stort hvitt hus, flaggstang ----
    {
      const g = atF(42, 66);
      const red = toon('#a52a23');
      house(g, { W: 8, D: 9, wallH: 7.5, roofH: 3.2, wall: '#a52a23', trim: '#a52a23', roof: '#4a4f54', found: '#d1d5db', foundH: 1.0 });
      box(g, 0.08, 0.5, 1.2, toon('#ffffff'), -4.55, 9.6, 0);
      // det lange fjøset: hvit underetasje med vindusrekke, rødt over, grønt tak
      const f = atF(55, 64);
      const FW = 13, FD = 8;
      box(f, FD, 2.4 + 2, FW, toon('#f1f5f9'), 0, 0.2, 0);
      box(f, FD, 2.2, FW, red, 0, 2.4 + 1.1, 0);
      for (let k = 0; k < 7; k++) { box(f, 0.08, 0.55, 0.9, toon('#111827'), -FD / 2 - 0.04, 1.6, -FW / 2 + 1.0 + k * 1.45); box(f, 0.09, 0.62, 0.98, toon('#e5e7eb'), -FD / 2 - 0.02, 1.6, -FW / 2 + 1.0 + k * 1.45); }
      box(f, 0.08, 0.9, 1.6, toon('#ffffff'), -FD / 2 - 0.04, 1.9, FW / 2 - 1.4);
      const tri = new THREE.Shape([new THREE.Vector2(-FD / 2, 0), new THREE.Vector2(FD / 2, 0), new THREE.Vector2(0, 2.6)]);
      const gm = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: FW, bevelEnabled: false }), red); gm.position.set(0, 4.6, -FW / 2); f.add(gm);
      const a = Math.atan2(2.6, FD / 2), len = Math.hypot(FD / 2, 2.6) + 0.7;
      for (const sx of [-1, 1]) { const r = box(f, len, 0.18, FW + 0.6, toon('#5f8a5a'), sx * (FD / 4 + 0.1), 4.6 + 1.32, 0); r.rotation.z = sx < 0 ? a : -a; }
      for (const [x, z, r] of [[-5, -4, 1.3], [-5.2, -1.5, 1.1], [-5, 1.5, 1.2]]) leaf(f, r, '#3f7a39', x, r * 0.6, z, 1.1, 0.9);
      // mørkt uthus bak
      const d = atF(57, 79);
      house(d, { W: 6, D: 5, wallH: 3.0, roofH: 1.6, wall: '#2f3532', trim: '#2f3532', roof: '#9ca3a8', found: '#6b7280', foundH: 0.8 });
      // stort hvitt hus med ark og pyntegavl, veranda og flaggstang
      const h = atF(71, 86);
      const HW = 11, HD = 8.5;
      const { top } = house(h, { W: HW, D: HD, wallH: 5.4, roofH: 3.3, wall: '#f4f5f2', trim: '#ffffff', roof: '#8e979c', found: '#d1d5db', foundH: 0.8 });
      for (const y of [2.1, 4.8]) for (const z of [-4, -2.6, 2.6, 4]) winX(h, HD, z, y, 0.85, 1.2, 2);
      winX(h, HD, 0, 2.1, 2.2, 1.3, 3); winX(h, HD, 0, 4.8, 1.0, 1.2, 2);
      const ark = new THREE.Shape([new THREE.Vector2(-2.2, 0), new THREE.Vector2(2.2, 0), new THREE.Vector2(0, 2.6)]);
      const ag = new THREE.ExtrudeGeometry(ark, { depth: HD / 2 + 0.5, bevelEnabled: false }); ag.rotateY(Math.PI / 2);
      const am = new THREE.Mesh(ag, toon('#f4f5f2')); am.position.set(-HD / 2 - 0.5, top - 0.3, 0); h.add(am);
      const aa = Math.atan2(2.6, 2.2), alen = Math.hypot(2.2, 2.6) + 0.5;
      for (const sz of [-1, 1]) { const r = box(h, HD / 2 + 1, 0.16, alen, toon('#8e979c'), -HD / 4 - 0.2, top + 1.0, sz * 1.15); r.rotation.x = sz < 0 ? -aa : aa; }
      box(h, 0.08, 0.9, 0.7, toon('#ffffff'), -HD / 2 - 0.54, top + 0.6, 0); box(h, 0.1, 0.7, 0.55, glassM, -HD / 2 - 0.57, top + 0.6, 0);
      box(h, 2.2, 0.15, 3.6, toon('#f4f5f2'), -HD / 2 + 0.5, 3.6, HW / 2 + 1.7);          // veranda i andre etasje
      box(h, 2.2, 0.8, 0.08, toon('#ffffff'), -HD / 2 + 0.5, 4.05, HW / 2 + 3.5);
      for (const z of [HW / 2 + 0.2, HW / 2 + 3.4]) box(h, 0.15, 3.6, 0.15, toon('#ffffff'), -HD / 2 - 0.5, 1.8, z);
      box(h, 0.5, 1.2, 0.5, toon('#6b7280'), 0.5, top + 3.0, -2.5);                       // pipe
      const fp = atF(64, 81);
      box(fp, 0.12, 10, 0.12, toon('#f8fafc'), 0, 5, 0);
      const vimpel = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 4), new THREE.MeshBasicMaterial({ map: canvasTex(8, 64, (c, w, hh) => { c.fillStyle = '#ba0c2f'; c.fillRect(0, 0, w, hh); c.fillStyle = '#ffffff'; c.fillRect(2, 0, 4, hh); c.fillStyle = '#00205b'; c.fillRect(3, 0, 2, hh); }), side: THREE.DoubleSide }));
      vimpel.position.set(0, 7.9, 0.22); fp.add(vimpel);
      for (const [a2, l2, r2] of [[62, 70, 1.8], [66, 74, 1.5], [78, 80, 1.6], [61, 88, 1.4]]) { const t2 = atF(a2, l2); box(t2, 0.3, 1.8, 0.3, toon('#5b3a26'), 0, 0.9, 0); leaf(t2, r2, '#4f8a3c', 0, 2.6, 0, 1.2, 0.9); }
    }

    // =========== høyre side av startområdet (bilde 6 og 7) ===========
    // blått holdeplasskilt for bussen den andre veien
    {
      const g = at(12, -9.4, B.yr(12));
      box(g, 0.08, 2.7, 0.08, toon('#9ca3af'), 0, 1.35, 0);
      const tex = canvasTex(64, 64, (c, w, h) => {
        c.fillStyle = '#1d4ed8'; c.fillRect(0, 0, w, h); c.strokeStyle = '#ffffff'; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6);
        c.fillStyle = '#ffffff'; c.beginPath(); c.roundRect(14, 14, 36, 30, 5); c.fill();
        c.fillStyle = '#1d4ed8'; c.fillRect(18, 18, 28, 10); c.fillStyle = '#ffffff'; c.fillRect(18, 46, 8, 6); c.fillRect(38, 46, 8, 6);
      });
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      plate.position.set(0, 2.55, 0); plate.rotation.y = Math.PI / 2; g.add(plate);
      const w = g.F(0, 0); this.#addCircle(w.x, w.z, 0.3);
    }
    // stabel med rundballer i hvit plast langs veien
    {
      const geo = new THREE.CylinderGeometry(0.78, 0.78, 1.25, 18); geo.rotateZ(Math.PI / 2);
      const mats = [toon('#f3f5f4'), toon('#e8edeb'), toon('#f7f7f5')];
      const mark = toon('#f0b49a');
      let k = 0;
      for (let i = 14; i <= 36.5; i += 1.6) {
        for (const [r, y, off] of [[11.7, 0.78, 0], [13.0, 0.78, 0.8], [12.35, 2.15, 0.4]]) {
          if (y > 1 && (i < 15 || i > 35)) continue;
          const g = at(i + off, -r, B.yr(i) - 0.05);
          const m = new THREE.Mesh(geo, mats[k++ % 3]); m.position.y = y; m.rotation.x = (k % 5) * 0.4; g.add(m);
          if (k % 4 === 0) { const sp = new THREE.Mesh(new THREE.CircleGeometry(0.22, 10), mark); sp.position.set(-0.63, y + 0.1, 0); sp.rotation.y = -Math.PI / 2; g.add(sp); }
        }
        const c = B.L(i + 0.4, -12.3); this.#addCircle(c.x, c.z, 1.35);
      }
      // store, mørke løvtrær bak ballene
      for (const [i, r, s2] of [[18, 20, 2.8], [25, 22, 3.2], [32, 21, 2.9], [40, 24, 3.0]]) { const g = at(i, -r); box(g, 0.45, 3, 0.45, toon('#4a3426'), 0, 1.5, 0); leaf(g, s2, '#2f5a2c', 0, 4.4, 0, 1, 1.25); leaf(g, s2 * 0.7, '#3a6b33', 0.8, 6.4, 0.5, 1, 1); }
    }
    // hvit grind, så et grått bordgjerde langs veien
    {
      const g = at(38.6, -11, B.yr(38.6));
      const wht = toon('#f8fafc');
      for (const z of [-1.35, 1.35]) box(g, 0.14, 1.5, 0.14, wht, 0, 0.75, z);
      for (let z = -1.15; z <= 1.16; z += 0.23) box(g, 0.05, 1.15, 0.09, wht, 0, 0.62, z);
      for (const y of [0.35, 1.0]) box(g, 0.06, 0.1, 2.6, wht, 0.04, y, 0);
      const fence = canvasTex(64, 32, (c, w, h) => { c.fillStyle = '#6f736f'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.3)'; for (let y = 0; y < h; y += 5) c.fillRect(0, y, w, 1.2); });
      fence.wrapS = fence.wrapT = THREE.RepeatWrapping; fence.repeat.set(1.5, 1.6);
      const fm = new THREE.MeshToonMaterial({ map: fence });
      for (let i = 40.6; i <= 78; i += 2.4) {
        const f = at(i, -10.8, B.yr(i));
        box(f, 0.08, 1.45, 2.42, fm, 0, 0.75, 0);
        box(f, 0.16, 1.6, 0.16, toon('#5d615d'), 0.05, 0.8, 1.2);
        const w = f.F(0, 0); this.#addCircle(w.x, w.z, 1.25);
      }
    }
    // smalt, høyt rødt uthus med gavlen mot veien
    {
      const g = at(47, -15); g.rotation.y += Math.PI / 2;
      house(g, { W: 3.2, D: 3.0, wallH: 3.7, roofH: 1.6, wall: '#a52a23', trim: '#ffffff', roof: '#4b5055', foundH: 0.2 });
      box(g, 1.1, 2.0, 0.08, toon('#8f241e'), 0, 1.2, 1.64);                             // dør
      box(g, 0.8, 1.1, 0.08, toon('#7f1d1d'), 0, 3.1, 1.64);                             // luke over
      box(g, 1.3, 0.08, 0.1, toon('#ffffff'), 0, 2.25, 1.66);
    }
    // hvitt hus med mørkt tak, to piper og et lite inngangsparti med rød dør
    {
      const W = 10, D = 7, g = at(57, -21);
      const { top } = house(g, { W, D, wallH: 3.4, roofH: 2.6, wall: '#f4f4f1', trim: '#ffffff', roof: '#262a2f', foundH: 0.6 });
      const y = 0.6 + 1.6;
      for (const z of [-3.6, -1.6, 2.6]) winX(g, D, z, y, 0.9, 1.25, 2, 1);
      for (const sz of [-1, 1]) { winZ(g, W, -1.3, y, 0.9, 1.2, sz); winZ(g, W, 1.3, y, 0.9, 1.2, sz); winZ(g, W, 0, top + 1.0, 0.6, 0.9, sz); }
      for (const z of [-2.2, 2.2]) box(g, 0.6, 1.4, 0.6, toon('#1f2327'), 0.4, top + 2.0, z);  // to piper
      // inngangsparti
      box(g, 1.6, 2.6, 2.0, toon('#f4f4f1'), D / 2 + 0.8, 0.6 + 1.3, 0.6);
      box(g, 0.08, 1.9, 0.9, toon('#b91c1c'), D / 2 + 1.62, 0.6 + 0.95, 0.6);
      const t3 = new THREE.Shape([new THREE.Vector2(-1.25, 0), new THREE.Vector2(1.25, 0), new THREE.Vector2(0, 1.0)]);
      const pg = new THREE.ExtrudeGeometry(t3, { depth: 2.0, bevelEnabled: false }); pg.rotateY(Math.PI / 2);
      const pm = new THREE.Mesh(pg, toon('#5b3a2e')); pm.position.set(D / 2 - 0.2, 3.2, 0.6); g.add(pm);
      const fp = at(64, -19); box(fp, 0.1, 9, 0.1, toon('#f8fafc'), 0, 4.5, 0);            // flaggstang
      // det store, runde løvtreet bak gjerdet (bilde 8)
      const bt = at(69, -25);
      box(bt, 1.0, 5, 1.0, toon('#4a3a2c'), 0, 2.5, 0);
      for (const [x, y, z, r] of [[0, 7.5, 0, 4.6], [1.8, 6.2, 1.5, 3.0], [-2, 6.4, -1, 3.2], [0.5, 10, -0.5, 3.0], [-1, 5.2, 2.2, 2.6]]) leaf(bt, r, x > 0 ? '#2d5a2a' : '#356634', x, y, z, 1, 0.95);
      // trestolpe for strømmen der gjerdet slutter
      const sp = at(79.5, -11.5); box(sp, 0.26, 9, 0.26, toon('#9a9188'), 0, 4.5, 0); box(sp, 0.16, 0.16, 1.8, toon('#7a7168'), 0, 8.6, 0);
    }

    // ---- postkassestativet (mørkt treskap med tak) på betongblokker, og en søppeldunk ----
    {
      const g = at(39.5, 9.8, B.yr(39.5));
      const wood = toon('#2e2925');
      box(g, 1.1, 0.55, 1.7, toon('#a8a8a0'), 0, 0.27, 0);
      box(g, 0.8, 0.35, 1.3, toon('#bdbdb5'), 0.1, 0.72, 0);
      box(g, 0.7, 1.6, 1.15, wood, 0, 0.9 + 0.8, 0);
      for (let k = 0; k < 3; k++) box(g, 0.05, 0.25, 0.9, toon('#1c1917'), -0.36, 1.2 + k * 0.45, 0);  // postkasseluker
      for (const s of [-1, 1]) { const r = box(g, 0.62, 0.07, 1.5, toon('#3f3f46'), s * 0.26, 2.85, 0); r.rotation.z = s * -0.55; }
      for (const z of [-0.5, 0.5]) box(g, 0.12, 1.0, 0.12, wood, 0.25, 0.45, z);
      const w = g.F(0, 0); this.#addCircle(w.x, w.z, 1.0);
    }
    {
      const g = at(42.5, 9.2, B.yr(42.5));
      box(g, 0.62, 0.95, 0.62, toon('#2b302b'), 0, 0.5, 0);
      box(g, 0.7, 0.08, 0.7, toon('#16a34a'), 0, 1.0, 0);
      for (const z of [-0.2, 0.2]) { const wl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 10), toon('#111827')); wl.rotation.z = Math.PI / 2; wl.position.set(0.34, 0.1, z); g.add(wl); }
      const w = g.F(0, 0); this.#addCircle(w.x, w.z, 0.5);
    }
  }

  // ---------------- grusveiene (snarveier på tvers av svinger) ----------------
  #paths() {
    const dirt = new THREE.MeshToonMaterial({ color: '#a47148', side: THREE.DoubleSide });
    const edge = new THREE.MeshToonMaterial({ color: '#6b8e23', side: THREE.DoubleSide });
    for (const sc of this.plan.shortcuts || []) {
      if (sc.kind !== 'sti') continue;
      const { a, ux, uz, cl } = sc;
      // selve grusveien, med gresskant og hjulspor
      for (const [w, mat, lift] of [[5.4, edge, 0.08], [4.4, dirt, 0.11]]) {
        const pos = [], idx = [];
        const steps = Math.ceil(cl / 1.5);
        for (let k = 0; k <= steps; k++) {
          const s = cl * k / steps, x = a.x + ux * s, z = a.z + uz * s;
          for (const o of [-w, w]) { const px = x - uz * o, pz = z + ux * o; pos.push(px, this.#y(px, pz) + lift, pz); }
          if (k < steps) { const q = k * 2; idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
        }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
        this.root.add(new THREE.Mesh(geo, mat));
      }
      // høyballer og gjerdestolper langs kanten (ikke i veien)
      const bale = toon('#e9d18a'), post = toon('#78350f');
      for (let s = 12; s < cl - 12; s += 9) {
        for (const o of [-1, 1]) {
          const off = o * 6.6, x = a.x + ux * s - uz * off, z = a.z + uz * s + ux * off;
          if (Math.abs(this.track.nearest(x, z).lateral) < this.track.halfWidth + 3) continue; // står på hovedveien
          if (Math.round(s / 9) % 3 === 0) {
            const m = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 1.2, 12), bale);
            m.rotation.z = Math.PI / 2; m.rotation.y = Math.atan2(ux, uz); m.position.set(x, this.#y(x, z) + 0.8, z); this.root.add(m);
            this.#addCircle(x, z, 0.9);
          } else {
            const m = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.1, 0.18), post); m.position.set(x, this.#y(x, z) + 0.55, z); this.root.add(m);
          }
        }
      }
      // navneskilt midt på
      const mid = { x: a.x + ux * cl / 2 - uz * 7.5, z: a.z + uz * cl / 2 + ux * 7.5 };
      const ns = signSprite(sc.name, 0.45); ns.position.set(mid.x, this.#y(mid.x, mid.z) + 2.6, mid.z); this.root.add(ns);
      this.#forkSign(sc.i, a, ux, uz, sc.name);
    }
  }

  /** Stort skilt med pil ved avkjørselen til en snarvei, så man ser den i tide. */
  #forkSign(i, a, ux, uz, text) {
    const tr = this.track, n = tr.count;
    const j = (i - 28 + n) % n, p = tr.samples[j], t = tr.tangents[j];
    // hvilken side av veien går snarveien ut til?
    const side = Math.sign((ux * -t.z + uz * t.x)) || 1; // + = høyre
    const arrow = side > 0 ? '➜' : '⬅';
    const lat = side * (tr.halfWidth + 2.2);
    const x = p.x - t.z * lat, z = p.z + t.x * lat;
    const tex = signTex(side > 0 ? `${text} ${arrow}` : `${arrow} ${text}`, 'Snarvei', { bg: '#facc15', fg: '#111827', border: '#111827' });
    const g = new THREE.Group();
    const board = textPlane(tex, 6.4, 1.6); board.position.y = 3.1;
    const back = board.clone(); back.rotation.y = Math.PI;
    for (const s of [-1, 1]) { const pole = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3, 0.16), toon('#4b5563')); pole.position.set(s * 2.6, 1.5, -0.05); g.add(pole); }
    g.add(board, back);
    g.position.set(x, this.#y(x, z), z); g.rotation.y = Math.atan2(-t.x, -t.z); // vender mot bilene som kommer
    this.root.add(g);
  }

  #insideBedehus(k) {
    const s = this.short; if (!s) return false;
    const i = s.poly.project(k.pos.x, k.pos.z);
    return i.d < 5 && Math.abs(i.s - s.s0) < s.L / 2;
  }

  // ---------------- skolen ----------------
  #school() {
    const P = this.plan.school; if (!P) return;
    const tr = this.track, rp = tr.samples[P.idx];
    // lokal z peker mot veien, lokal x langs veien
    let dx = rp.x - P.x, dz = rp.z - P.z; const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
    const g = new THREE.Group(); g.position.set(P.x, this.hf.at(P.x, P.z), P.z); g.rotation.y = Math.atan2(dx, dz);
    this.root.add(g);
    const yard = new THREE.Mesh(new THREE.BoxGeometry(18, 0.12, 11), toon('#9ca3af')); yard.position.y = 0.0; g.add(yard);
    // tavle
    const lines = this.cfg.skule?.tavle || ['G  C  D'];
    const btex = canvasTex(512, 280, (c, w, h) => {
      c.fillStyle = '#14532d'; c.fillRect(0, 0, w, h); c.strokeStyle = '#a16207'; c.lineWidth = 16; c.strokeRect(0, 0, w, h);
      c.fillStyle = '#f8fafc'; c.font = 'bold 64px "Comic Sans MS", "Trebuchet MS", sans-serif'; c.textAlign = 'center';
      lines.forEach((l, i) => c.fillText(l, w / 2, 100 + i * 90));
    });
    const board = new THREE.Group();
    const bm = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.0, 0.12), [toon('#a16207'), toon('#a16207'), toon('#a16207'), toon('#a16207'), new THREE.MeshBasicMaterial({ map: btex }), new THREE.MeshBasicMaterial({ map: btex })]);
    bm.position.y = 2.0; board.add(bm);
    for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), toon('#78350f')); leg.position.set(s * 1.6, 1.1, 0); board.add(leg); }
    board.position.set(-7, 0, 0); board.rotation.y = Math.PI / 2; g.add(board);
    // lærerinne i rød kjole med perlekjede
    const tc = { genser: '#dc2626', bukse: '#f6d2b8', ...(this.cfg.skule?.laererinne || { kjole: '#dc2626', perlekjede: true }) };
    tc.genser = tc.kjole || tc.genser;
    const teacher = makePerson(tc); teacher.position.set(-5.3, 0.06, 1.4); teacher.rotation.y = Math.PI / 2 + 0.3; g.add(teacher);
    this.animated.push({ obj: teacher, kind: 'teacher', base: teacher.rotation.y });
    // 10 elever med gitar, to rader
    const hairs = ['#3f2a1d', '#f5d76e', '#111827', '#7c2d12', '#d9481c', '#6b7280', '#fef3c7'];
    const styles = ['kort', 'hestehale', 'krøller', 'lang', 'lue', 'kort'];
    const shirts = ['#2563eb', '#16a34a', '#f59e0b', '#db2777', '#7c3aed', '#0891b2'];
    let k = 0;
    for (const row of [-2.6, 0.2]) for (const z of [-3.2, -1.6, 0, 1.6, 3.2]) {
      const ch = { har: hairs[k % hairs.length], hud: ['#f6d2b8', '#f1c6a5', '#c68863', '#8d5524'][k % 4], genser: shirts[k % shirts.length], harstil: styles[k % styles.length], luefarge: shirts[(k + 2) % 6], briller: k % 4 === 3 };
      const p = new THREE.Group();
      const c = chair('#475569'); p.add(c);
      const d = makeDriver(ch); d.position.set(0, 0.32, -0.05); d.scale.setScalar(0.72); p.add(d);
      // gitar
      const gt = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), toon('#b45309')); body.scale.set(1, 1.25, 0.35); gt.add(body);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.07, 12), toon('#1c1917')); hole.position.z = 0.08; gt.add(hole);
      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.04), toon('#78350f')); neck.position.y = 0.5; gt.add(neck);
      gt.position.set(0.05, 0.85, 0.32); gt.rotation.z = 1.1; p.add(gt);
      p.position.set(row, 0.06, z); p.rotation.y = -Math.PI / 2; g.add(p);
      this.animated.push({ obj: p, kind: 'pupil', guitar: gt, head: d.userData.head, ph: k * 0.7 });
      k++;
    }
    const sg = signSprite(this.cfg.skule?.skilt || 'Skulen', 0.7); sg.position.set(0, 5, 3); g.add(sg);
    this.schoolPos = { x: P.x, z: P.z };
  }

  // ---------------- mjølbakken ----------------
  #flour() {
    const P = this.plan.flour; if (!P) return;
    const tr = this.track, pt = this.plan.pt;
    for (let i = P.i0; i <= P.i1; i++) tr.slippery[this.plan.mod(i)] = 1;
    // stor AXA-melpakke (lyseblå med rød oval logo) som har revnet på toppen, med mjølhaug foran
    const s = P.sack, g = new THREE.Group(); g.position.set(s.x, this.#y(s.x, s.z), s.z);
    { // fronten peker mot veien og litt mot bilene som kommer
      const t = tr.tangents[this.plan.mod(P.i0 + 27)];
      const dx = t.z * P.side - t.x * 0.6, dz = -t.x * P.side - t.z * 0.6;
      g.rotation.y = Math.atan2(dx, dz);
    }
    const mj = this.cfg.mjol || {};
    const ptex = canvasTex(256, 384, (c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#e0f2fe'); gr.addColorStop(1, '#7dd3fc');
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
      // AXA-logo: rød oval, hvit tykk skrift og en gyllen kornbue under
      c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(w / 2, 70, 96, 50, 0, 0, 7); c.fill();
      c.fillStyle = '#dc2626'; c.beginPath(); c.ellipse(w / 2, 70, 88, 43, 0, 0, 7); c.fill();
      c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '900 60px "Arial Black", Impact, Arial, sans-serif'; c.fillText(mj.merke || 'AXA', w / 2, 72, 160);
      c.strokeStyle = '#ca8a04'; c.lineWidth = 5; c.beginPath(); c.arc(w / 2, 30, 100, 0.25 * Math.PI, 0.75 * Math.PI); c.stroke();
      // blått felt med varenavn
      c.fillStyle = '#1d4ed8'; c.beginPath(); c.roundRect(18, 140, w - 36, 64, 10); c.fill();
      c.fillStyle = '#ffffff'; c.font = 'bold 40px "Trebuchet MS", Arial, sans-serif'; c.fillText(mj.sekk || 'HVETEMEL', w / 2, 174, w - 60);
      // kornaks
      c.strokeStyle = '#ca8a04'; c.fillStyle = '#eab308'; c.lineWidth = 3;
      for (const [x0, a] of [[70, -0.25], [128, 0], [186, 0.25]]) {
        c.save(); c.translate(x0, 300); c.rotate(a);
        c.beginPath(); c.moveTo(0, 60); c.lineTo(0, -10); c.stroke();
        for (let k = 0; k < 5; k++) for (const sd of [-1, 1]) { c.beginPath(); c.ellipse(sd * 7, -k * 11, 5, 9, sd * 0.4, 0, 7); c.fill(); }
        c.restore();
      }
      c.fillStyle = '#b91c1c'; c.font = '900 52px "Arial Black", Impact, Arial, sans-serif';
      c.fillText(mj.mengde || '100 KG MEL', w / 2, 252, w - 30);
    });
    const blue = toon('#93c5fd'), front = new THREE.MeshToonMaterial({ map: ptex });
    const PW = 1.8, PH = 2.7, PD = 1.1;
    const pack = new THREE.Mesh(new THREE.BoxGeometry(PW, PH, PD), [blue, blue, toon('#f8fafc'), blue, front, front]);
    pack.position.y = PH / 2; pack.rotation.z = 0.06; g.add(pack);
    // revet topp med mjøl som har veltet ut
    const rip = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8), toon('#ffffff')); rip.scale.set(1.1, 0.4, 0.75); rip.position.set(0.05, PH + 0.05, 0); g.add(rip);
    for (const [x, y, z, r] of [[0.9, 1.8, 0.4, 0.3], [0.95, 1.1, 0.5, 0.25]]) { const d = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), toon('#ffffff')); d.scale.set(0.5, 1.4, 0.6); d.position.set(x, y, z); g.add(d); }
    const heap = new THREE.Mesh(new THREE.SphereGeometry(1.4, 14, 10), toon('#ffffff')); heap.scale.set(1.4, 0.32, 1); heap.position.set(0.6, 0.05, 1.3); g.add(heap);
    g.scale.setScalar(1.7); this.root.add(g);
    this.#addCircle(s.x, s.z, 2.3);
    const sg = signSprite(this.cfg.mjol?.skilt || 'Mjøl', 0.6); const so = pt(P.i0 + 50, P.side * 13);
    sg.position.set(so.x, this.#y(so.x, so.z) + 4, so.z); this.root.add(sg);
    // mjølflekker på veien
    const patchMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: roundTex, transparent: true, opacity: 0.95, depthWrite: false });
    for (let i = P.i0; i <= P.i1; i += 3) {
      const p = pt(i, (rnd() - 0.5) * 11);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), patchMat); m.rotation.x = -Math.PI / 2; m.rotation.z = rnd() * 3;
      const sz = 2 + rnd() * 3.5; m.scale.set(sz, sz * (0.5 + rnd() * 0.5), 1);
      m.position.set(p.x, this.#y(p.x, p.z) + 0.16, p.z); this.root.add(m);
    }
    this.flourZone = P;
  }

  // ---------------- bondens marked ----------------
  #market() {
    const P = this.plan.market; if (!P) return;
    const pt = this.plan.pt, tr = this.track;
    const canopy = (c1, c2) => canvasTex(128, 64, (c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? c1 : c2; c.fillRect(i * 16, 0, 16, h); } });
    const colors = [['#dc2626', '#ffffff'], ['#16a34a', '#ffffff'], ['#2563eb', '#fef3c7'], ['#f59e0b', '#ffffff']];
    const produce = ['#dc2626', '#f97316', '#16a34a', '#facc15', '#7c3aed', '#a16207'];
    for (let k = 0; k < 4; k++) {
      const side = k % 2 ? 1 : -1, i = P.i0 + 10 + k * 18;
      const o = pt(i, side * 11.5), t = tr.tangents[this.plan.mod(i)];
      const g = new THREE.Group(); g.position.set(o.x, this.#y(o.x, o.z), o.z);
      g.rotation.y = Math.atan2(t.x, t.z) + (side > 0 ? -Math.PI / 2 : Math.PI / 2); // front mot veien
      for (const [x, z] of [[-1.6, -1], [1.6, -1], [-1.6, 1], [1.6, 1]]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 6), toon('#e5e7eb')); post.position.set(x, 1.3, z); g.add(post); }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 2.6), new THREE.MeshToonMaterial({ map: canopy(...colors[k]) })); roof.position.y = 2.65; roof.rotation.x = 0.12; g.add(roof);
      const tb = table(3, 1.1, '#fef3c7'); tb.position.z = 0.3; g.add(tb);
      for (let j = 0; j < 14; j++) {
        const col = produce[(j + k * 2) % produce.length];
        const m = new THREE.Mesh(j % 3 ? new THREE.SphereGeometry(0.12, 8, 6) : new THREE.ConeGeometry(0.07, 0.35, 6), toon(col));
        m.position.set(-1.3 + (j % 7) * 0.42, 0.95, 0.05 + Math.floor(j / 7) * 0.45); if (!(j % 3)) m.rotation.z = Math.PI / 2; tb.add(m);
      }
      this.root.add(g);
      this.#addCircle(o.x, o.z, 2.1);
      // kasser/høyballer litt ut i veien
      const ci = P.i0 + 19 + k * 18, cp = pt(ci, -side * 4.3);
      const crate = new THREE.Group(); crate.position.set(cp.x, this.#y(cp.x, cp.z) + 0.12, cp.z); crate.rotation.y = rnd() * 3;
      if (k % 2) {
        const hay = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.3, 14), toon('#eab308')); hay.rotation.z = Math.PI / 2; hay.position.y = 0.9; crate.add(hay);
      } else {
        for (const [x, y] of [[-0.55, 0.5], [0.55, 0.5], [0, 1.4]]) {
          const c = new THREE.Mesh(new THREE.BoxGeometry(1, 0.9, 0.9), toon('#b45309')); c.position.set(x, y, 0); crate.add(c);
          for (let a = 0; a < 5; a++) { const ap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), toon(a % 2 ? '#dc2626' : '#16a34a')); ap.position.set(x - 0.3 + a * 0.15, y + 0.5, (a % 2) * 0.2 - 0.1); crate.add(ap); }
        }
      }
      this.root.add(crate);
      this.#addCircle(cp.x, cp.z, 1.1, { avoid: true });
    }
    // banner over veien
    const bp = pt(P.i0, 0), t = tr.tangents[this.plan.mod(P.i0)];
    const g = new THREE.Group(); g.position.set(bp.x, bp.y, bp.z); g.rotation.y = Math.atan2(t.x, t.z);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 6, 8), toon('#78350f')); post.position.set(s * 9.5, 3, 0); g.add(post);
      const w = pt(P.i0, -s * 9.5); this.#addCircle(w.x, w.z, 0.4);
    }
    const btex = signTex(this.cfg.marked?.skilt || 'Bondens marked', null, { bg: '#fef3c7', fg: '#166534', border: '#166534' });
    for (const r of [0, Math.PI]) { const banner = textPlane(btex, 12, 3); banner.position.y = 5.2; banner.rotation.y = r; g.add(banner); }
    this.root.add(g);
  }

  // ---------------- Gode bønner: partytelt over mål ----------------
  #jaku() {
    const tr = this.track, p = tr.samples[0], t = tr.tangents[0];
    const g = new THREE.Group(); g.position.set(p.x, p.y, p.z); g.rotation.y = Math.atan2(t.x, t.z);
    this.root.add(g);
    // lokal z = kjøreretning, lokal x = venstre (sett i kjøreretningen er +x til venstre)
    const F = this.#frame(p.x, p.z, t.x, t.z);
    const white = toon('#ffffff');
    const HW = 11, D = 4.3, EAVE = 4.2, RIDGE = 6.2;
    for (const x of [-HW, HW]) for (const z of [-D, D]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, EAVE, 8), toon('#e5e7eb')); post.position.set(x, EAVE / 2, z); g.add(post);
      const w = F(x, z); this.#addCircle(w.x, w.z, 0.4);
    }
    const slope = Math.atan2(RIDGE - EAVE, D);
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(HW * 2 + 0.6, 0.1, Math.hypot(D, RIDGE - EAVE) + 0.3), white);
      r.position.set(0, (EAVE + RIDGE) / 2, s * D / 2); r.rotation.x = s * slope; g.add(r);
      // bølgekant
      for (let i = 0; i < 22; i++) {
        const sc = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), white);
        sc.scale.set(1, 0.6, 0.2); sc.position.set(-HW + 0.5 + i * (HW * 2 - 1) / 21, EAVE, s * (D + 0.05)); g.add(sc);
      }
    }
    const gable = new THREE.Shape([new THREE.Vector2(-D, 0), new THREE.Vector2(D, 0), new THREE.Vector2(0, RIDGE - EAVE)]);
    for (const x of [-HW, HW]) { const m = new THREE.Mesh(new THREE.ShapeGeometry(gable), new THREE.MeshToonMaterial({ color: '#ffffff', side: THREE.DoubleSide })); m.position.set(x, EAVE, 0); m.rotation.y = Math.PI / 2; g.add(m); }
    // banner: JAKU + MÅL
    const name = this.cfg.jaku?.navn || 'Gode bønner', sub = this.cfg.jaku?.undertekst || '';
    const btex = canvasTex(1024, 256, (c, w, h) => {
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 64; i++) for (let j = 0; j < 3; j++) { c.fillStyle = (i + j) % 2 ? '#111' : '#fff'; c.fillRect(i * 16, h - 48 + j * 16, 16, 16); }
      c.fillStyle = '#3f2a1d'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 120px Georgia, serif'; c.fillText(name, w / 2 - 120, 96);
      c.font = 'italic 44px Georgia, serif'; c.fillText(sub, w / 2 - 120, 172);
      c.fillStyle = '#f97316'; c.beginPath(); c.roundRect(w - 330, 36, 290, 140, 24); c.fill();
      c.fillStyle = '#fff'; c.font = 'bold 96px "Trebuchet MS", sans-serif'; c.fillText('MÅL', w - 185, 110);
    });
    for (const s of [-1, 1]) for (const back of [0, 1]) {
      const b = textPlane(btex, 10, 2.5); b.position.set(0, EAVE + 1.0, s * (D + 0.4) - s * back * 0.02);
      b.rotation.y = (s < 0 ? Math.PI : 0) + back * Math.PI; g.add(b);
    }

    // kaffebaren: lite telt ved siden av (lokal +x), disk med boller, espressomaskin og kvern
    const bar = new THREE.Group(); bar.position.set(16, 0, 0); g.add(bar);
    const groundY = (lx, lz) => { const w = F(16 + lx, lz); return this.#y(w.x, w.z) - p.y; };
    bar.position.y = groundY(0, 0);
    for (const [x, z] of [[-4, -3.5], [4, -3.5], [-4, 3.5], [4, 3.5]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3.4, 8), toon('#e5e7eb')); post.position.set(x, 1.7, z); bar.add(post);
      const w = F(16 + x, z); this.#addCircle(w.x, w.z, 0.35);
    }
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.08, 8), white); r.position.set(s * 2, 3.9, 0); r.rotation.z = -s * 0.25; bar.add(r);
    }
    const counter = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.1, 6.4), toon('#92400e')); counter.position.set(-2.4, 0.55, 0); bar.add(counter);
    const ctop = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 6.6), toon('#fafaf9')); ctop.position.set(-2.4, 1.14, 0); bar.add(ctop);
    for (const z of [-2.6, -0.9, 0.9, 2.6]) { const w = F(16 - 2.4, z); this.#addCircle(w.x, w.z, 0.9); }
    // boller
    for (let i = 0; i < 26; i++) {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), toon(i % 5 ? '#d97706' : '#b45309')); bun.scale.y = 0.65;
      bun.position.set(-2.4 + (i % 2 ? 0.2 : -0.2), 1.24, 0.2 + (i / 26) * 2.8); bar.add(bun);
    }
    const mach = espressoMachine(); mach.position.set(-2.4, 1.18, -2.3); mach.rotation.y = -Math.PI / 2; bar.add(mach);
    const grd = grinder(); grd.position.set(-2.4, 1.18, -1.3); bar.add(grd);
    this.steamAt = [F(16 - 2.4, -2.3), F(16 - 2.4, -1.3)].map((w) => ({ x: w.x, z: w.z, y: p.y + bar.position.y + 1.9 }));
    // de ansatte
    const staffCfg = this.cfg.jaku?.ansatte || [];
    staffCfg.slice(0, 6).forEach((s, i) => {
      let ch = s;
      if (s.bruk_karakter) ch = { ...(this.chars.find((c) => c.id === s.bruk_karakter) || {}), forkle: s.forkle };
      const person = makePerson({ genser: '#ffffff', ...ch });
      person.position.set(-1.1, 0, -2.75 + i * 1.1); person.rotation.y = -Math.PI / 2; bar.add(person);
      this.animated.push({ obj: person, kind: 'staff', ph: i, baseY: 0 });
    });
    const bs = signSprite(`☕ ${name}`, 0.5); bs.position.set(0, 5.4, 0); bar.add(bs);
    this.finishPos = { x: p.x, y: p.y, z: p.z };
  }

  // =====================================================================
  start(karts) {
    this.karts = karts;
    for (const k of karts) { k._lapSeen = 1; k._finSeen = false; }
  }

  /** Skyv biler ut av vegger og hindringer. */
  collide(k) {
    const R = 1.0;
    for (const c of this.circles) {
      const dx = k.pos.x - c.x, dz = k.pos.z - c.z;
      const min = c.r + R; if (Math.abs(dx) > min || Math.abs(dz) > min) continue;
      const d = Math.hypot(dx, dz); if (d >= min || d < 1e-4) continue;
      const nx = dx / d, nz = dz / d, push = min - d;
      k.pos.x += nx * push; k.pos.z += nz * push;
      const into = k.vel.x * nx + k.vel.y * nz;
      if (into < 0) { k.vel.x -= nx * into * 1.5; k.vel.y -= nz * into * 1.5; }
      if (-into > 4) k.vel.multiplyScalar(0.8);
    }
    for (const w of this.walls) {
      const i = segInfo(k.pos.x, k.pos.z, w.ax, w.az, w.bx, w.bz);
      const min = R + 0.25; if (i.d >= min) continue;
      const len = i.len, ux = (w.bx - w.ax) / len, uz = (w.bz - w.az) / len;
      const px = w.ax + ux * i.along, pz = w.az + uz * i.along;
      let nx = k.pos.x - px, nz = k.pos.z - pz; const d = Math.hypot(nx, nz) || 1; nx /= d; nz /= d;
      k.pos.x += nx * (min - i.d); k.pos.z += nz * (min - i.d);
      const into = k.vel.x * nx + k.vel.y * nz;
      if (into < 0) { k.vel.x -= nx * into * 1.3; k.vel.y -= nz * into * 1.3; k.vel.multiplyScalar(0.96); }
    }
  }

  /** Hver fysikk-steg. */
  step(dt, karts) {
    this.time += dt;
    for (const k of karts) {
      this.collide(k);
      if (k._padCd > 0) { k._padCd -= dt; continue; }
      for (const p of this.pads) {
        if (Math.hypot(k.pos.x - p.x, k.pos.z - p.z) < p.r) { k.boost(1.1, 9); k._padCd = 0.8; if (k.isHuman) sfx('boost', 0.6); break; }
      }
    }
  }

  /** Hvert bilde: animasjon, partikler, lyd og konfetti. */
  update(dt, karts, race, active) {
    const t = (this.animT = (this.animT || 0) + dt);
    // figurer
    let cheer = this.cheer = Math.max(0, (this.cheer || 0) - dt);
    for (const a of this.animated) {
      if (a.kind === 'pupil') {
        a.guitar.rotation.z = 1.1 + Math.sin(t * 9 + a.ph) * 0.06;
        a.head.rotation.x = Math.sin(t * 4.5 + a.ph) * 0.12;
      } else if (a.kind === 'teacher') {
        a.obj.rotation.y = a.base + Math.sin(t * 1.3) * 0.35;
        a.obj.position.y = 0.06 + Math.abs(Math.sin(t * 4.5)) * 0.05;
      } else if (a.kind === 'staff') {
        a.obj.position.y = cheer > 0 ? Math.abs(Math.sin(t * 9 + a.ph)) * 0.45 : Math.abs(Math.sin(t * 2 + a.ph)) * 0.04;
      }
    }
    for (const p of this.pads) p.mesh.material.opacity = 0.6 + Math.sin(t * 8) * 0.3;
    // damp fra espressomaskinen og røyk fra kverna
    this.emitT -= dt;
    if (this.emitT <= 0) {
      this.emitT = 0.12;
      for (const [i, s] of (this.steamAt || []).entries()) {
        if (Math.random() < (i ? 0.45 : 0.8)) this.puffs.spawn(s.x + (Math.random() - 0.5) * 0.2, s.y, s.z, { vy: 0.9, vx: (Math.random() - 0.5) * 0.3, life: 2.2, size: 0.5, grow: 2.5, color: i ? 0xd6d3d1 : 0xffffff, opacity: 0.55 });
      }
      // mjølsky over bakken
      const F = this.flourZone;
      if (F) for (let m = 0; m < 3; m++) {
        const p = this.plan.pt(F.i0 + Math.floor(Math.random() * (F.i1 - F.i0)), (Math.random() - 0.5) * 20);
        this.puffs.spawn(p.x, this.#y(p.x, p.z) + 0.6 + Math.random() * 2, p.z, { vy: 0.2, vx: (Math.random() - 0.5) * 0.8, vz: (Math.random() - 0.5) * 0.8, life: 4, size: 3, grow: 1.3, color: 0xffffff, opacity: 0.6 });
      }
    }
    if (karts && this.track.slippery) for (const k of karts) {
      if (this.track.slippery[k.trackIndex] && Math.abs(k.speed) > 6 && Math.random() < dt * 10) {
        const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
        this.puffs.spawn(k.pos.x - fx * 1.6, k.pos.y + 0.4, k.pos.z - fz * 1.6, { vy: 0.8, vx: -fx * 2, vz: -fz * 2, life: 1.6, size: 1.1, grow: 2.2, opacity: 0.6 });
      }
    }
    // kokoskonfetti over bilene som kommer i mål (og et dryss hver runde for spillerne)
    if (race && karts) for (const k of karts) {
      const r = race.info.get(k); if (!r) continue;
      if (r.finished && !k._finSeen) { k._finSeen = true; this.flakes.burst(k.pos.x, k.pos.y + 4, k.pos.z, k.isHuman ? 220 : 90, 5); this.cheer = 2.5; }
      else if (r.lap > (k._lapSeen || 1)) { k._lapSeen = r.lap; if (k.isHuman) { this.flakes.burst(k.pos.x, k.pos.y + 4, k.pos.z, 70, 4); this.cheer = 1.2; } }
    }
    this.puffs.update(dt); this.flakes.update(dt);

    // lyd: gitar ved skolen, ekko i bedehuset
    const humans = active && karts ? karts.filter((k) => k.isHuman) : [];
    let gv = 0;
    if (this.schoolPos) for (const k of humans) gv = Math.max(gv, 1 - Math.hypot(k.pos.x - this.schoolPos.x, k.pos.z - this.schoolPos.z) / 75);
    this.guitar.setVolume(gv * 0.9);
    let cv = 0;
    if (this.finishPos) for (const k of humans) cv = Math.max(cv, 1 - Math.hypot(k.pos.x - this.finishPos.x, k.pos.z - this.finishPos.z) / 60);
    this.cafe.setVolume(Math.max(cv, this.cafeBoost || 0) * 0.8);
    const inside = humans.some((k) => this.#insideBedehus(k));
    if (inside && !this.inside) sfx('ekko', 0.6);
    this.inside = inside; setEcho(inside);
  }
}
