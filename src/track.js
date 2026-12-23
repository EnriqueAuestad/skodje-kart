// Løypa: en lukket vei laget fra en liste med punkter [x, z, høyde, dekke] (dekke: 0 asfalt, 1 grus, 2 vann/kajakk).
import * as THREE from 'three';

/** Skybanen (bane 2): hvor langt utenfor skyveien bilene kan komme, i meter. Skyballene på kanten står like utenfor. */
export const SKY_EDGE = 1.5;

export class Track {
  /**
   * @param {number[][]} points  [x, z, høyde?, dekke?] kontrollpunkter i meter, i kjørerekkefølge
   */
  constructor(points, { width = 14, barrier = 12 } = {}) {
    this.width = width;
    this.halfWidth = width / 2;
    this.barrier = barrier;
    this.heightFn = (x, z) => 0; // byttes ut av høydekartet

    const curve = new THREE.CatmullRomCurve3(
      points.map(([x, z, h = 0]) => new THREE.Vector3(x, h, z)), true, 'centripetal');
    this.length = curve.getLength();
    const n = Math.ceil(this.length); // ett punkt per meter
    this.samples = curve.getSpacedPoints(n).slice(0, n);
    this.tangents = this.samples.map((p, i) => {
      const next = this.samples[(i + 1) % n];
      return new THREE.Vector3().subVectors(next, p).setY(0).normalize();
    });
    this.count = n;

    // grus eller asfalt for hvert punkt (fra nærmeste kontrollpunkt). Vann (2): kajakk-etappen.
    this.gravel = new Uint8Array(n);
    this.water = new Uint8Array(n);   // 1 = vannetappe (bilen blir kajakk der det er dypt nok)
    this.hasWater = false;
    if (points[0].length > 3) {
      for (let i = 0; i < n; i++) {
        const p = this.samples[i]; let best = 0, bd = Infinity;
        points.forEach((c, j) => { const d = (c[0] - p.x) ** 2 + (c[1] - p.z) ** 2; if (d < bd) { bd = d; best = j; } });
        const v = points[best][3] || 0;
        this.gravel[i] = v === 1 ? 1 : 0;
        if (v === 2) { this.water[i] = 1; this.hasWater = true; }
      }
    }
  }

  /** Havflaten. Er bakken under dette i vannetappen, padler man. */
  static SEA = 0.3;
  /** Ligger punkt i på vannetappen og under havflaten (der det ikke tegnes vei)? */
  isWet(i) { return this.water[i] === 1 && this.samples[i].y < Track.SEA - 0.05; }

  heightAt(x, z) { return this.heightFn(x, z); }

  /**
   * Luftetappe (bane 2): oppvind og hopp opp til skyene, en skybane, og paraglider ned igjen.
   * cfg = { opp, sky, glid, land, hoyde }: indekser langs løypa. air[i]: 1 = på vei opp, 2 = skybane, 3 = paraglider.
   */
  setAir(cfg) {
    if (!cfg) return;
    const n = this.count, S = this.samples;
    this.air = new Uint8Array(n); this.airY = new Float32Array(n);
    const skyY = S[cfg.opp % n].y + cfg.hoyde, gEnd = S[cfg.land % n].y;
    this.airCfg = { ...cfg, skyY };
    const RAMP = 10, RH = 1.8;   // hopprampen rett før oppvinden
    this.airCfg.ramp = RAMP; this.airCfg.rampH = RH;
    for (let i = cfg.opp - RAMP; i < cfg.land; i++) {
      const j = i % n; let m, y;
      if (i < cfg.opp) { m = 1; y = S[j].y + RH * (i - cfg.opp + RAMP) / RAMP; }
      else if (i < cfg.sky) { const u = (i - cfg.opp) / (cfg.sky - cfg.opp), y0 = S[j].y + RH; m = 1; y = y0 + (skyY - y0) * Math.sin(u * Math.PI / 2); }
      else if (i < cfg.glid) { m = 2; y = skyY; }
      else { const u = (i - cfg.glid) / (cfg.land - cfg.glid); m = 3; y = skyY + (gEnd - skyY) * u; }
      this.air[j] = m; this.airY[j] = y;
    }
  }

  /** Høyden der ting ligger: bakken, eller skybanen når punktet er oppe i lufta. */
  surfaceY(x, z) {
    const h = this.heightFn(x, z);
    if (!this.air) return h;
    const nr = this.nearest(x, z);
    if (nr.dist > this.halfWidth + this.barrier + 4) return h;
    const m = this.air[nr.index];
    return m === 1 || m === 2 ? Math.max(h, this.airY[nr.index]) : h;
  }

  /** Finn nærmeste punkt på midtlinja. hint = forrige indeks (raskere søk). */
  nearest(x, z, hint = -1) {
    const n = this.count;
    let best = 0, bestD = Infinity;
    const scan = (from, to, step = 1) => {
      for (let j = from; j <= to; j += step) {
        const i = ((j % n) + n) % n, p = this.samples[i];
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    };
    if (hint < 0) { scan(0, n - 1, 4); const b = best; bestD = Infinity; scan(b - 4, b + 4); }
    else scan(hint - 40, hint + 40);
    const p = this.samples[best], t = this.tangents[best];
    // fortegn: positiv = til høyre for kjøreretningen
    const lateral = (x - p.x) * -t.z + (z - p.z) * t.x;
    return { index: best, point: p, tangent: t, lateral, dist: Math.sqrt(bestD) };
  }

  build(scene) {
    const g = new THREE.Group();
    const asphalt = roadTexture(false), gravel = roadTexture(true);
    // del opp i strekk med samme dekke
    const n = this.count;
    let start = 0;
    while (start < n && this.gravel[start] === this.gravel[(start - 1 + n) % n] && start < n) start++;
    if (start >= n) start = 0;
    let i = 0;
    while (i < n) {
      const from = (start + i) % n, type = this.gravel[from];
      let len = 0;
      while (i + len < n && this.gravel[(start + i + len) % n] === type) len++;
      // ingen vei der løypa går under vann (kajakk), og grus (strand) der vannetappen er på land
      // tilstand: 0 = vanlig vei, 1 = strand, 2 = under vann
      const state = (j) => (this.isWet(j) ? 2 : this.water[j] ? 1 : 0);
      let k = 0;
      while (k < len) {
        const st = state((from + k) % n);
        let m = 0; while (k + m < len && state((from + k + m) % n) === st) m++;
        if (st !== 2) g.add(this.#ribbon((from + k) % n, m, -this.halfWidth, this.halfWidth, type || st === 1 ? gravel : asphalt, 10, 0.12));
        k += m;
      }
      i += len;
    }
    g.add(this.#startLine());
    g.add(this.#snowPoles());
    if (this.hasWater) g.add(this.#buoys());
    scene.add(g);
    this.group = g;
    return g;
  }

  /** Lager en stripe langs banen (fra punkt «from», «len» meter) mellom to sideavstander. */
  #ribbon(from, len, off0, off1, texture, repeatMeters, lift) {
    const n = this.count, pos = [], uv = [], idx = [];
    for (let k = 0; k <= len; k++) {
      const i = (from + k) % n, p = this.samples[i], t = this.tangents[i];
      const rx = -t.z, rz = t.x; // vektor mot høyre for kjøreretningen
      for (const off of [off0, off1]) pos.push(p.x + rx * off, p.y + lift, p.z + rz * off);
      uv.push(0, (from + k) / repeatMeters, 1, (from + k) / repeatMeters);
      if (k < len) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ map: texture, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    return new THREE.Mesh(geo, mat);
  }

  #startLine() {
    const c = document.createElement('canvas'); c.width = 256; c.height = 32;
    const x = c.getContext('2d');
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
      x.fillStyle = (i + j) % 2 ? '#111' : '#fff'; x.fillRect(i * 16, j * 16, 16, 16);
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(this.width, 2),
      new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    const p = this.samples[0], t = this.tangents[0];
    m.rotation.order = 'YXZ';
    m.rotation.y = Math.atan2(t.x, t.z); m.rotation.x = -Math.PI / 2;
    m.position.set(p.x, p.y + 0.16, p.z);
    return m;
  }

  /** Brøytestikker langs veikanten (oransje pinner, typisk norsk vei). */
  #snowPoles() {
    const n = this.count, step = 14, d = this.halfWidth + 1.8;
    const geo = new THREE.CylinderGeometry(0.07, 0.07, 2.2, 5); geo.translate(0, 1.1, 0);
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xff7a1a }), Math.ceil(n / step) * 2);
    const m = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < n; i += step) {
      const p = this.samples[i], t = this.tangents[i];
      for (const side of [-1, 1]) {
        const x = p.x + -t.z * d * side, z = p.z + t.x * d * side;
        if (this.nearest(x, z, i).dist < d - 0.5) continue;
        if (this.poleSkip?.(x, z)) continue; // f.eks. snarveien gjennom bedehuset
        if (this.water[i]) continue;          // ikke brøytestikker i vannet
        m.makeRotationZ((side * 0.06)).setPosition(x, this.heightFn(x, z), z);
        inst.setMatrixAt(k++, m);
      }
    }
    inst.count = k;
    return inst;
  }

  /** Bøyer langs padlerennen: røde og hvite flytebøyer på begge sider, og et bøyetau. */
  #buoys() {
    const n = this.count, step = 7, d = this.halfWidth + 3;
    const g = new THREE.Group();
    const list = [];
    for (let i = 0; i < n; i += step) {
      if (!this.isWet(i)) continue;
      const p = this.samples[i], t = this.tangents[i];
      for (const side of [-1, 1]) {
        const x = p.x + -t.z * d * side, z = p.z + t.x * d * side;
        if (this.nearest(x, z, i).dist < d - 0.5) continue;
        list.push([x, z, (i / step + (side > 0 ? 1 : 0)) % 2]);
      }
    }
    const geo = new THREE.SphereGeometry(0.55, 10, 8);
    for (const [col, odd] of [[0xef4444, 0], [0xffffff, 1]]) {
      const items = list.filter((b) => b[2] === odd);
      const inst = new THREE.InstancedMesh(geo, new THREE.MeshToonMaterial({ color: col }), items.length);
      const m = new THREE.Matrix4();
      items.forEach(([x, z], k) => { m.makeScale(1, 0.8, 1).setPosition(x, Track.SEA + 0.15, z); inst.setMatrixAt(k, m); });
      g.add(inst);
    }
    this.buoyList = list;
    return g;
  }
}

function roadTexture(gravel) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = gravel ? '#b49a72' : '#5b6470'; x.fillRect(0, 0, 128, 256);
  for (let i = 0; i < (gravel ? 2500 : 900); i++) { // korn
    x.fillStyle = gravel ? ['#9c845f', '#c9b28a', '#8a7556', '#d8c7a5'][i % 4]
      : (Math.random() < .5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.07)');
    const s = gravel ? 1 + Math.random() * 3 : 2;
    x.fillRect(Math.random() * 128, Math.random() * 256, s, s);
  }
  if (gravel) { // hjulspor og gress i midten
    x.fillStyle = 'rgba(90,70,45,.25)'; x.fillRect(30, 0, 14, 256); x.fillRect(84, 0, 14, 256);
    x.fillStyle = 'rgba(80,140,60,.35)'; x.fillRect(58, 0, 12, 256);
  } else {
    x.fillStyle = '#f1f5f9'; x.fillRect(4, 0, 4, 256); x.fillRect(120, 0, 4, 256);
    x.fillStyle = '#facc15'; x.fillRect(62, 0, 4, 140);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
