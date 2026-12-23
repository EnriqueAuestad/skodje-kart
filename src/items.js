// Gjenstander (fase 5): mysteriebokser på banen, rulett, og alt gjenstandene gjør.
// Hvert tall som styrer hvor ofte en gjenstand kommer står i VEKT nederst i ITEMS.
import * as THREE from 'three';
import { sfx } from './audio.js';

/**
 * vekt(f): hvor ofte gjenstanden kommer. f = 0 for den som leder, 1 for den som er sist.
 * De bakerste får altså litt sterkere ting (fart og sjeldne gjenstander).
 */
export const ITEMS = {
  juice:     { navn: 'Appelsinjuice ×3',     ikon: '🍊', uses: 3, vekt: (f) => 14 - 4 * f },
  gevaer:    { navn: 'Gevær med leirdue',    ikon: '🎯', uses: 1, vekt: (f) => 10 + 2 * f },
  bagel:     { navn: 'Bagel-krydder',        ikon: '🥯', uses: 1, vekt: (f) => 12 - 6 * f },
  underlag:  { navn: 'Tovet sitteunderlag',  ikon: '🧶', uses: 1, vekt: (f) => 14 - 10 * f },
  flatwhite: { navn: 'Flat white ×3',        ikon: '☕', uses: 3, vekt: (f) => 6 + 10 * f },
  storm:     { navn: 'Stormkjøkken',         ikon: '🔥', uses: 5, vekt: (f) => 3 + 12 * f },
  kjetting:  { navn: 'Spray-on-kjetting',    ikon: '⛓️', uses: 1, vekt: (f) => 8 - 4 * f },
  espresso:  { navn: 'Espressomaskin',       ikon: '☕', uses: 1, vekt: (f) => 1 + 5 * f, sjelden: true },
  metning:   { navn: 'Metningsglidebryter',  ikon: '🎚️', uses: 1, vekt: (f) => 0.5 + 5 * f, sjelden: true },
};
export const NATTVERD = { navn: 'Nattverd', ikon: '🍷' };

const BOX_ROWS = [0.12, 0.37, 0.62, 0.86];   // hvor på runden boksene står (andel av runden)
const BOX_RESPAWN = 3;                        // sekunder før en boks kommer tilbake
const ROLL_TIME = 1.3;                        // ruletten
const GLOW_TIME = 6.5;                        // nattverd-glød

const rand = (a, b) => a + Math.random() * (b - a);
const PUDDLE_GEO = new THREE.CircleGeometry(1, 24);
const toon = (c) => new THREE.MeshToonMaterial({ color: c });

function radialTexture(inner, outer) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function questionTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 128, 128);
  gr.addColorStop(0, '#facc15'); gr.addColorStop(0.5, '#f97316'); gr.addColorStop(1, '#ec4899');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.strokeRect(5, 5, 118, 118);
  g.fillStyle = '#fff'; g.font = 'bold 92px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('?', 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class ItemSystem {
  constructor(scene, track, world) {
    this.scene = scene; this.track = track; this.world = world;
    this.root = new THREE.Group(); scene.add(this.root);
    this.time = 0;
    this.projectiles = [];
    this.hazards = [];
    this.#buildBoxes();
    this.#buildNattverd();
    this.onHit = () => {};      // (kart, kilde) – main spiller lyd
  }

  // ---------------- oppsett ----------------
  #buildBoxes() {
    const tr = this.track, n = tr.count;
    const mat = new THREE.MeshToonMaterial({ map: questionTexture(), transparent: true, opacity: 0.95 });
    const geo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
    this.boxes = [];
    for (const f of BOX_ROWS) {
      let i = Math.floor(f * n);
      // ikke bokser i vannet (kajakk): flytt raden til etter vannet
      if (tr.water?.[i]) { while (tr.water[i % n]) i++; i = (i + 25) % n; }
      if (tr.air?.[i]) { while (tr.air[i % n]) i++; i = (i + 25) % n; }   // ikke under paraglideren
      const p = tr.samples[i], t = tr.tangents[i];
      for (const lat of [-5.4, -1.8, 1.8, 5.4]) {
        const x = p.x + -t.z * lat, z = p.z + t.x * lat;
        const m = new THREE.Mesh(geo, mat);
        const y0 = tr.surfaceY(x, z);
        m.position.set(x, y0 + 1.1, z);
        this.root.add(m);
        this.boxes.push({ x, z, y0, mesh: m, off: 0, phase: Math.random() * 6 });
      }
    }
  }

  #buildNattverd() {
    // ved bedehuset: et lite bord med hvit duk ved veien, og et svevende beger med oblat over veien
    const lm = this.world.landmarks.find((l) => /bedehus/i.test(l.navn));
    const tr = this.track;
    let idx = 0, bd = Infinity;
    if (lm) tr.samples.forEach((p, i) => { const d = Math.hypot(p.x - lm.x, p.z - lm.z); if (d < bd) { bd = d; idx = i; } });
    else idx = Math.floor(tr.count * 0.5);
    while (tr.water?.[idx]) idx = (idx + 1) % tr.count; // ikke i vannet
    const p = tr.samples[idx], t = tr.tangents[idx];
    // på den siden av veien som vender mot bedehuset
    const side = lm ? Math.sign((lm.x - p.x) * -t.z + (lm.z - p.z) * t.x) || 1 : 1;
    const lat = side * 3.2;
    // står inne i bedehuset hvis snarveien finnes (fase 6), ellers ved veien
    const inside = this.world.plan?.bedehus?.nattverd;
    const x = inside ? inside.x : p.x + -t.z * lat, z = inside ? inside.z : p.z + t.x * lat;
    const g = new THREE.Group();
    const cup = new THREE.Group();
    const gold = new THREE.MeshToonMaterial({ color: 0xfacc15, emissive: 0x7a5a00 });
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.25, 0.55, 16), gold); bowl.position.y = 0.55;
    const wine = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.05, 16), toon(0x7f1d1d)); wine.position.y = 0.8;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 8), gold); stem.position.y = 0.05;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 16), gold); foot.position.y = -0.2;
    cup.add(bowl, wine, stem, foot);
    const wafer = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 20), toon(0xfffbeb));
    wafer.position.set(0.75, 0.6, 0); wafer.rotation.z = 0.4;
    cup.add(wafer);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,236,150,.85)', 'rgba(255,236,150,0)'), depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.set(4.5, 4.5, 1); halo.position.y = 0.4;
    g.add(halo, cup);
    g.position.set(x, tr.heightAt(x, z) + (inside ? 1.6 : 1.4), z);
    this.root.add(g);
    this.nattverd = { x, z, mesh: g, cup, off: 0, index: idx };
    if (inside) return; // bedehuset har sitt eget nattverdbord
    // bordet ved veikanten
    const tx = p.x + -t.z * side * (tr.halfWidth + 2.5), tz = p.z + t.x * side * (tr.halfWidth + 2.5);
    const table = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 1.2), toon(0xffffff)); top.position.y = 0.95;
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.7, 1.3), toon(0xf8fafc)); cloth.position.y = 0.6;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.3, 1.0), toon(0x92400e)); legs.position.y = 0.15;
    const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.4, 8), toon(0xfffbeb)); candle.position.set(-0.7, 1.2, 0);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd166 })); fl.position.set(-0.7, 1.45, 0);
    table.add(top, cloth, legs, candle, fl);
    table.position.set(tx, tr.heightAt(tx, tz), tz); table.rotation.y = Math.atan2(t.x, t.z);
    this.root.add(table);
    this.nattverd = { x, z, mesh: g, cup, off: 0, index: idx };
  }

  /** Nytt løp: nullstill alt. */
  start(karts, race) {
    this.karts = karts; this.race = race; this.time = 0;
    for (const pr of this.projectiles) this.root.remove(pr.mesh);
    for (const h of this.hazards) this.root.remove(h.mesh);
    this.projectiles = []; this.hazards = [];
    for (const b of this.boxes) { b.off = 0; b.mesh.visible = true; }
    this.nattverd.off = 0; this.nattverd.mesh.visible = true;
    for (const k of karts) {
      k.item = null; k.roll = 0; k.itemPrev = false; k.cooldown = 0; k.nattverdLap = 0;
      k.eat = 0; k.spit = 0; k.spitFired = true; k.gunShow = 0; k.aiWait = 0;
      k.pour = 0; k.pourDist = 0; k.flare = 0; k.chains = false;
    }
  }

  // ---------------- valg av gjenstand ----------------
  #pick(kart) {
    const n = this.karts.length;
    const place = this.race.info.get(kart)?.place || 1;
    const f = n > 1 ? (place - 1) / (n - 1) : 0.5;
    const ids = Object.keys(ITEMS);
    const w = ids.map((id) => Math.max(0.1, ITEMS[id].vekt(f)));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < ids.length; i++) { r -= w[i]; if (r <= 0) return ids[i]; }
    return ids[0];
  }

  #give(kart) {
    kart.roll = ROLL_TIME;
    kart.rollResult = this.#pick(kart);
    kart.aiWait = rand(1.2, 5) * (kart.aiLevel?.itemDelay ?? 1);
    if (kart.isHuman) sfx('pling', 0.5);
  }

  // ---------------- bruk ----------------
  /** Spiller trykker på gjenstandsknappen. */
  press(kart) {
    if (!kart.item || kart.roll > 0 || kart.cooldown > 0 || kart.fx.spin > 0) return;
    if (kart.inWater) return; // begge hendene på åra i kajakken
    const id = kart.item.id, it = ITEMS[id];
    const fx = Math.sin(kart.heading), fz = Math.cos(kart.heading);
    const behind = (d) => ({ x: kart.pos.x - fx * d, z: kart.pos.z - fz * d });
    const loud = this.#loud(kart);
    switch (id) {
      case 'juice':
        // nakken bøyes bakover, så hodet fremover: ett spytt per trykk (tre i alt)
        kart.spit = 0.001; kart.spitFired = false; kart.cooldown = 0.5;
        break;
      case 'gevaer':
        kart.gunShow = 0.8;
        this.#shoot(kart, 'leirdue');
        if (loud) sfx('pang', loud * 0.7);
        break;
      case 'bagel': {
        const p = behind(3.5);
        this.#hazard('bagel', p.x, p.z, kart, { r: 3.6, life: 12 });
        if (loud) sfx('klirr', loud * 0.5);
        break;
      }
      case 'underlag': {
        const p = behind(3);
        this.#hazard('underlag', p.x, p.z, kart, { r: 1.6, life: 45 });
        break;
      }
      case 'flatwhite':
        if (kart.item.uses === 1) { kart.boost(2.8, 10); kart.fx.caffeine = 3.2; } // tredje kopp: koffeinsjokk!
        else kart.boost(1.0, 5.5);
        kart.cooldown = 0.6;
        if (loud) sfx('klirr', loud * 0.6);
        break;
      case 'storm':
        kart.boost(0.6, 7.5); kart.cooldown = 1.0; kart.flare = 0.7;
        if (loud) sfx('boost', loud * 0.6);
        break;
      case 'kjetting':
        // kjettingen sitter på til den har stoppet ett angrep
        kart.chains = true;
        if (loud) sfx('klirr', loud * 0.5);
        break;
      case 'espresso':
        // maskinen står bak på bilen og heller kaffe i 5 sekunder: kaffesøl bak deg
        kart.pour = 5; kart.pourDist = 99;
        break;
      case 'metning':
        for (const k of this.karts) if (k !== kart && !this.#blocked(k)) k.fx.grey = 5.5;
        break;
    }
    kart.item.uses--;
    if (kart.item.uses <= 0) kart.item = null;
    void it;
  }

  /** Kjettingen tar imot angrepet (og ryker). Etterpå er man trygg et lite øyeblikk. */
  #blocked(k) {
    if (k.fx.immune > 0) return true;
    if (!k.chains) return false;
    k.chains = false; k.fx.immune = 1.2;
    const l = this.#loud(k); if (l) sfx('klirr', l * 0.8);
    return true;
  }

  #loud(kart) {
    // lyd bare når en spiller er i nærheten
    if (kart.isHuman) return 1;
    let best = Infinity;
    for (const k of this.karts) if (k.isHuman) best = Math.min(best, Math.hypot(k.pos.x - kart.pos.x, k.pos.z - kart.pos.z));
    return best < 45 ? 0.5 * (1 - best / 45) : 0;
  }

  #shoot(kart, kind) {
    const fx = Math.sin(kart.heading), fz = Math.cos(kart.heading);
    const spit = kind === 'spytt';
    const speed = Math.max(0, kart.speed) + (spit ? 26 : 55);
    let mesh;
    if (spit) {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), toon(0xfb923c));
    } else {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.3, 0.14, 16), toon(0xea580c)); // leirdue
    }
    const x = kart.pos.x + fx * 2, z = kart.pos.z + fz * 2;
    mesh.position.set(x, kart.pos.y + 1.2, z);
    this.root.add(mesh);
    this.projectiles.push({ kind, mesh, x, z, vx: fx * speed, vz: fz * speed, life: spit ? 0.75 : 2.4, owner: kart, r: spit ? 1.4 : 1.6 });
  }

  #hazard(kind, x, z, owner, o) {
    const tr = this.track, y = tr.surfaceY(x, z);
    const g = new THREE.Group(); g.position.set(x, y + 0.13, z); // veidekket ligger litt over bakken
    const h = { kind, x, z, owner, r: o.r, life: o.life, age: 0, mesh: g, heading: o.heading ?? owner.heading, len: 0 };
    if (kind === 'bagel') {
      // sesamfrø, valmuefrø og grove saltkorn spredt på bakken
      const geo = new THREE.SphereGeometry(0.09, 5, 4);
      const cols = [0xfef3c7, 0x1f2937, 0xffffff, 0xfde68a];
      const inst = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), 140);
      const m = new THREE.Matrix4(), c = new THREE.Color();
      for (let i = 0; i < 140; i++) {
        const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * o.r;
        m.makeScale(1, 0.5, 1.6); m.setPosition(Math.cos(a) * r, 0.08, Math.sin(a) * r);
        inst.setMatrixAt(i, m); inst.setColorAt(i, c.setHex(cols[i % 4]));
      }
      g.add(inst);
      // den lille boksen
      const tin = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.6, 12), toon(0xb45309));
      tin.position.y = 0.3; tin.rotation.z = 1.4; g.add(tin);
    } else if (kind === 'underlag') {
      // rundt, tovet ullunderlag med striper
      const mat = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.1, 20), toon(0xdc2626));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.12, 6, 20), toon(0xfef3c7));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.07;
      const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.12, 12), toon(0x16a34a)); dot.position.y = 0.02;
      mat.position.y = 0.05; g.add(mat, ring, dot);
    } else if (kind === 'kaffesol') {
      const m = new THREE.Mesh(PUDDLE_GEO, new THREE.MeshToonMaterial({ color: 0x4a2511, transparent: true, opacity: 0.92 }));
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.random() * 6; m.scale.set(o.r * rand(0.9, 1.2), o.r * rand(0.7, 1), 1); g.add(m);
      const sh = new THREE.Mesh(PUDDLE_GEO, new THREE.MeshBasicMaterial({ color: 0xc08552, transparent: true, opacity: 0.55 }));
      sh.rotation.x = -Math.PI / 2; sh.position.set(o.r * 0.25, 0.01, -o.r * 0.2); sh.scale.set(o.r * 0.3, o.r * 0.18, 1); g.add(sh);
      h.mat = m.material;
    } else if (kind === 'espresso') {
      // generisk espressomaskin som heller en blank, mørk stripe bakover
      const mach = new THREE.Group();
      const steel = toon(0xd1d5db), black = toon(0x111827);
      const bodyM = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.2, 1.0), steel); bodyM.position.y = 0.6;
      const topM = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 1.05), black); topM.position.y = 1.26;
      const group = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.25, 12), steel); group.position.set(0, 0.7, -0.6);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.6), black); handle.position.set(0, 0.62, -0.95);
      mach.add(bodyM, topM, group, handle);
      mach.rotation.y = h.heading;
      g.add(mach);
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1),
        new THREE.MeshToonMaterial({ color: 0x5b2e12, transparent: true, opacity: 0.95 }));
      stripe.rotation.x = -Math.PI / 2; stripe.position.y = 0.06;
      const sg = new THREE.Group(); sg.rotation.y = h.heading; sg.add(stripe); g.add(sg);
      // blank glans oppå
      const shine = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 1), new THREE.MeshBasicMaterial({ color: 0xd9a066, transparent: true, opacity: 0.7 }));
      shine.rotation.x = -Math.PI / 2; shine.position.set(0.5, 0.07, 0); sg.add(shine);
      h.stripe = stripe; h.shine = shine;
      h.dx = -Math.sin(h.heading); h.dz = -Math.cos(h.heading); // stripen går bakover
    }
    this.root.add(g);
    this.hazards.push(h);
  }

  // ---------------- hver fysikk-steg ----------------
  update(dt, inputs) {
    this.time += dt;
    const karts = this.karts;
    // bokser
    for (const b of this.boxes) {
      if (b.off > 0) { b.off -= dt; b.mesh.visible = b.off <= 0; continue; }
      for (const k of karts) {
        if (Math.abs(k.pos.x - b.x) < 2.1 && Math.abs(k.pos.z - b.z) < 2.1 && Math.hypot(k.pos.x - b.x, k.pos.z - b.z) < 2.1) {
          b.off = BOX_RESPAWN; b.mesh.visible = false;
          if (!k.item && k.roll <= 0) this.#give(k);
          break;
        }
      }
    }
    // nattverd ved bedehuset: én gang per runde per bil
    const nv = this.nattverd;
    if (nv.off > 0) { nv.off -= dt; nv.mesh.visible = nv.off <= 0; }
    else for (const k of karts) {
      const lap = this.race.info.get(k)?.lap || 1;
      if (k.nattverdLap === lap) continue;
      if (Math.hypot(k.pos.x - nv.x, k.pos.z - nv.z) < 2.6) {
        k.nattverdLap = lap; k.eat = 1.3; nv.off = 6; nv.mesh.visible = false;
        if (k.isHuman) sfx('klirr', 0.4);
        break;
      }
    }

    for (const k of karts) {
      // rulett
      if (k.roll > 0) { k.roll -= dt; if (k.roll <= 0) k.item = { id: k.rollResult, uses: ITEMS[k.rollResult].uses }; }
      if (k.cooldown > 0) k.cooldown -= dt;
      if (k.gunShow > 0) k.gunShow -= dt;
      // spise oblat og drikke vin, så glød
      if (k.eat > 0) { k.eat -= dt; if (k.eat <= 0) k.fx.glow = GLOW_TIME; }
      // appelsinjuice: hodet bakover (0–0,25 s), så fremover – spyttet går ut når hodet smeller frem
      if (k.spit > 0) {
        k.spit += dt;
        if (!k.spitFired && k.spit >= 0.3) {
          k.spitFired = true; this.#shoot(k, 'spytt');
          const l = this.#loud(k); if (l) sfx('spytt', l * 0.6);
        }
        if (k.spit >= 0.5) k.spit = 0;
      }
      // espressomaskinen bak på bilen heller kaffe
      if (k.pour > 0) {
        k.pour -= dt;
        const sp = Math.abs(k.speed);
        k.pourDist += sp * dt;
        if (k.pourDist > 1.7 || (sp < 1 && k.pourDist > 0.2 && Math.random() < dt * 2)) {
          k.pourDist = 0;
          const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
          this.#hazard('kaffesol', k.pos.x - fx * 2.4, k.pos.z - fz * 2.4, k, { r: rand(1.0, 1.4), life: 11 });
        }
      }
      if (k.flare > 0) k.flare -= dt;
      // spillerens knapp (trykk, ikke hold)
      const inp = inputs.get(k);
      if (inp) { if (inp.item && !k.itemPrev) this.press(k); k.itemPrev = !!inp.item; }
      else this.#aiUse(k, dt);
    }

    // prosjektiler
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.kind === 'leirdue') this.#home(pr, dt);
      pr.x += pr.vx * dt; pr.z += pr.vz * dt;
      const y = this.track.surfaceY(pr.x, pr.z) + (pr.kind === 'leirdue' ? 1.3 : 1.0);
      pr.mesh.position.set(pr.x, y, pr.z);
      if (pr.kind === 'leirdue') pr.mesh.rotation.y += dt * 20;
      let hit = null;
      for (const k of karts) {
        if (k === pr.owner) continue;
        if (Math.hypot(k.pos.x - pr.x, k.pos.z - pr.z) < pr.r) { hit = k; break; }
      }
      if (hit) {
        if (!this.#blocked(hit) && hit.spinOut(pr.kind === 'leirdue' ? 1.3 : 1.0)) this.onHit(hit, pr.kind);
      }
      if (hit || pr.life <= 0) { this.root.remove(pr.mesh); this.projectiles.splice(i, 1); }
    }

    // farer på bakken
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.age += dt; h.life -= dt;
      if (h.kind === 'espresso') {
        // heller i 4 sekunder: stripen blir lengre og lengre
        h.len = Math.min(12, (h.age / 4) * 12);
        const L = Math.max(0.01, h.len);
        h.stripe.scale.y = L; h.stripe.position.z = -(0.6 + L / 2);
        h.shine.scale.y = L * 0.8; h.shine.position.z = -(0.6 + L / 2);
        if (h.life < 1.5) h.stripe.material.opacity = 0.92 * (h.life / 1.5);
      }
      for (const k of karts) {
        if (k.protectedFromHazards || k.gliding) continue;   // paraglideren flyr over
        if (h.kind === 'espresso') {
          if (k === h.owner) continue; // eieren tåler sin egen espresso
          // avstand til stripen (et linjestykke bak maskinen)
          const ax = h.x + h.dx * 0.6, az = h.z + h.dz * 0.6;
          const px = k.pos.x - ax, pz = k.pos.z - az;
          const along = Math.max(0, Math.min(h.len, px * h.dx + pz * h.dz));
          const d = Math.hypot(px - h.dx * along, pz - h.dz * along);
          if (d < 1.6 && h.len > 0.5 && k.fx.slick <= 0 && this.#blocked(k)) continue;
          if (d < 1.6 && h.len > 0.5) { if (k.fx.slick <= 0 && k.isHuman) this.onHit(k, 'espresso'); k.fx.slick = Math.max(k.fx.slick, 1.1); }
          continue;
        }
        const d = Math.hypot(k.pos.x - h.x, k.pos.z - h.z);
        if (h.kind === 'kaffesol') {
          if (k === h.owner || d > h.r + 0.5) continue;
          if (k.fx.slick <= 0 && this.#blocked(k)) continue;
          if (k.fx.slick <= 0) this.onHit(k, 'espresso');
          k.fx.slick = Math.max(k.fx.slick, 1.1);
          continue;
        }
        if (d > h.r + 0.6) continue;
        if (h.kind === 'underlag' && k === h.owner && h.age < 1.5) continue;
        if ((h.kind !== 'bagel' || k.fx.shake <= 0) && this.#blocked(k)) { if (h.kind === 'underlag') h.life = 0; continue; }
        if (h.kind === 'bagel') {
          if (k.fx.shake <= 0) this.onHit(k, 'bagel');
          k.fx.shake = Math.max(k.fx.shake, 1.4);
        } else if (h.kind === 'underlag') {
          if (k === h.owner && h.age < 1.5) continue;
          k.vel.multiplyScalar(0.62); k.speed *= 0.62; // svak: bare litt fart
          h.life = 0;
          this.onHit(k, 'underlag');
        }
      }
      if (h.kind === 'kaffesol' && h.life < 1.5) h.mat.opacity = 0.92 * Math.max(0, h.life / 1.5);
      if (h.life <= 0) { this.root.remove(h.mesh); this.hazards.splice(i, 1); }
    }
  }

  /** Leirduen svinger litt mot nærmeste bil foran. */
  #home(pr, dt) {
    const sp = Math.hypot(pr.vx, pr.vz), dx0 = pr.vx / sp, dz0 = pr.vz / sp;
    let best = null, bd = 70;
    for (const k of this.karts) {
      if (k === pr.owner) continue;
      const dx = k.pos.x - pr.x, dz = k.pos.z - pr.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * dx0 + dz * dz0) / d > 0.8) { bd = d; best = k; }
    }
    if (!best) return;
    const want = Math.atan2(best.pos.x - pr.x, best.pos.z - pr.z), cur = Math.atan2(dx0, dz0);
    let diff = want - cur; while (diff > Math.PI) diff -= 2 * Math.PI; while (diff < -Math.PI) diff += 2 * Math.PI;
    const a = cur + Math.max(-1.8 * dt, Math.min(1.8 * dt, diff));
    pr.vx = Math.sin(a) * sp; pr.vz = Math.cos(a) * sp;
  }

  /** Datastyrte biler bruker gjenstandene sine. */
  #aiUse(k, dt) {
    if (!k.item || k.roll > 0) return;
    k.aiWait -= dt;
    if (k.aiWait > 0) return;
    const id = k.item.id;
    if (id === 'juice' || id === 'gevaer') {
      // vent på at noen er foran, men ikke for alltid
      const range = id === 'juice' ? 20 : 70;
      const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
      const target = this.karts.some((o) => {
        if (o === k) return false;
        const dx = o.pos.x - k.pos.x, dz = o.pos.z - k.pos.z, d = Math.hypot(dx, dz);
        return d < range && (dx * fx + dz * fz) / d > 0.85;
      });
      if (!target && k.aiWait > -8) return;
    }
    this.press(k);
    k.aiWait = id === 'storm' ? 1.1 : id === 'juice' ? 0.5 : id === 'flatwhite' ? 1.6 : rand(1, 3) * (k.aiLevel?.itemDelay ?? 1);
  }

  // ---------------- utseende hver bilde ----------------
  animate(dt) {
    const t = this.time;
    for (const b of this.boxes) {
      if (!b.mesh.visible) continue;
      b.mesh.rotation.set(0.4, t * 1.6 + b.phase, 0.3);
      b.mesh.position.y = (b.y0 ?? this.track.heightAt(b.x, b.z)) + 1.1 + Math.sin(t * 2.5 + b.phase) * 0.15;
    }
    this.nattverd.cup.rotation.y = t * 0.8;
    this.nattverd.cup.position.y = Math.sin(t * 2) * 0.12;
    for (const k of this.karts || []) this.#kartFx(k);
  }

  /** Synlige effekter på bilen: glød, kjetting, gevær, oblat og beger, oppblåste kinn. */
  #kartFx(k) {
    const v = k._vis ??= this.#makeKartFx(k);
    const glow = k.fx.glow;
    v.halo.visible = glow > 0 && (glow > 2 || Math.sin(this.time * 22) > 0); // blinker de siste 2 sekundene
    if (v.halo.visible) v.halo.material.opacity = 0.75 + Math.sin(this.time * 5) * 0.15;
    const chainOn = k.chains || (k.fx.immune > 0 && Math.sin(this.time * 30) > 0); // blinker når den ryker
    for (const c of v.chains) c.visible = chainOn;
    v.gun.visible = k.gunShow > 0;
    v.meal.visible = k.eat > 0;
    if (k.eat > 0) { v.meal.position.y = 1.9 + Math.sin(this.time * 9) * 0.06; }
    // appelsinjuice: kinnene er fulle så lenge man har spytt igjen, og hodet bøyes bak og frem
    const hasJuice = k.item?.id === 'juice';
    const left = hasJuice ? k.item.uses : 0;
    let puff = hasJuice ? 0.35 + 0.22 * left : 0;
    if (k.spit > 0) puff = k.spit < 0.3 ? Math.max(puff, 0.95) : puff * (1 - Math.min(1, (k.spit - 0.3) / 0.1));
    if (k.driver?.userData) { k.driver.userData.puff = puff; k.driver.userData.spit = k.spit > 0 ? k.spit / 0.5 : 0; }
    v.carton.visible = false;
    // spyttsprut foran munnen i det hodet smeller frem
    v.spray.visible = k.spit > 0.28 && k.spit < 0.42;
    if (v.spray.visible) { const f = (k.spit - 0.28) / 0.14; v.spray.scale.setScalar(0.6 + f * 1.4); v.spray.material.opacity = 0.9 * (1 - f); }

    // bakpå bilen: espressomaskin (holdes eller heller) og stormkjøkken
    const espHeld = k.item?.id === 'espresso' && k.roll <= 0;
    v.esp.visible = espHeld || k.pour > 0;
    v.stream.visible = k.pour > 0;
    if (k.pour > 0) { v.stream.scale.x = v.stream.scale.z = 0.8 + Math.sin(this.time * 30) * 0.2; v.cupHead.rotation.z = Math.sin(this.time * 12) * 0.05; }
    const stormHeld = k.item?.id === 'storm' && k.roll <= 0;
    v.storm.visible = stormHeld || k.flare > 0;
    v.rack.visible = v.esp.visible || v.storm.visible;
    if (v.storm.visible) {
      const f = k.flare > 0 ? k.flare / 0.7 : 0;
      const flick = 1 + Math.sin(this.time * 40) * 0.12;
      v.fire.scale.set((0.55 + f * 0.8) * flick, (0.35 + f * 1.6) * flick, (0.55 + f * 0.8) * flick);
      v.fireMat.opacity = 0.6 + f * 0.35;
      v.fireLight.visible = f > 0;
      v.fireLight.material.opacity = 0.7 * f;
      v.fireLight.scale.setScalar(1.5 + f * 2.5);
    }
  }

  #makeKartFx(k) {
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,240,170,.9)', 'rgba(255,220,120,0)'), depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
    halo.scale.set(6, 6, 1); halo.position.y = 1.1; halo.visible = false;
    k.mesh.add(halo);
    const chains = k.wheels.map((w) => {
      const c = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.05, 4, 12), toon(0x9ca3af));
      c.rotation.y = Math.PI / 2; c.visible = false; w.add(c); return c;
    });
    // gevær (tegneserie, ingen merker): treskjefte og løp
    const gun = new THREE.Group();
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.7), toon(0x92400e)); stock.position.z = -0.1;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.0, 8), toon(0x374151));
    barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.05, 0.7);
    gun.add(stock, barrel); gun.position.set(0.45, 1.65, 0.3); gun.visible = false;
    k.body.add(gun);
    // oblat og beger ved munnen
    const meal = new THREE.Group();
    const wafer = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 16), toon(0xfffbeb));
    wafer.rotation.x = Math.PI / 2; wafer.position.set(-0.25, 0, 0.35);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.08, 0.22, 10), new THREE.MeshToonMaterial({ color: 0xfacc15, emissive: 0x5a4000 }));
    cup.position.set(0.25, -0.05, 0.35);
    meal.add(wafer, cup); meal.position.set(0, 1.9, -0.2); meal.visible = false;
    k.body.add(meal);
    // juicekartong
    const carton = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.32, 0.14), toon(0xfb923c));
    carton.position.set(0.3, 1.85, 0.1); carton.rotation.x = -0.9; carton.visible = false;
    k.body.add(carton);
    // spyttsprut (oransje dråper foran munnen)
    const spray = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true }));
    spray.scale.set(1, 1, 1); spray.position.set(0, 1.75, 0.55); spray.visible = false; k.body.add(spray);

    // en liten hylle bak på bilen
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.7), toon(0x374151));
    rack.position.set(0, 0.55, -1.75); rack.visible = false; k.body.add(rack);

    // espressomaskin (generisk, uten merke) som heller kaffe bakover
    const esp = new THREE.Group();
    const steel = toon(0xd1d5db), black = toon(0x111827);
    const eb = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.55), steel); eb.position.y = 0.31; esp.add(eb);
    const et = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.07, 0.58), black); et.position.y = 0.66; esp.add(et);
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 12), toon(0xfef3c7)); gauge.rotation.x = Math.PI / 2; gauge.position.set(0.15, 0.45, -0.29); esp.add(gauge);
    const cupHead = new THREE.Group(); cupHead.position.set(-0.1, 0.25, -0.33); esp.add(cupHead);
    const gh = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.12, 10), steel); cupHead.add(gh);
    const hd = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.35), black); hd.position.set(0, -0.02, -0.2); cupHead.add(hd);
    const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.7, 8), new THREE.MeshBasicMaterial({ color: 0x5b2e12 }));
    stream.position.set(-0.1, -0.15, -0.35); stream.visible = false; esp.add(stream);
    esp.position.set(-0.38, 0.6, -1.78); esp.visible = false; k.body.add(esp);

    // stormkjøkken: liten rød propantank og en brenner med flammer
    const storm = new THREE.Group();
    const red = toon(0xdc2626);
    const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.2, 6, 14), red); tank.position.set(0.17, 0.32, 0); storm.add(tank);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.12, 12, 1, true), red); collar.material.side = THREE.DoubleSide; collar.position.set(0.17, 0.6, 0); storm.add(collar);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.08, 14), red); foot.position.set(0.17, 0.04, 0); storm.add(foot);
    const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8), toon(0xd4d4d8)); valve.position.set(0.17, 0.62, 0); storm.add(valve);
    const hose = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 6, 12, Math.PI), black); hose.position.set(0.02, 0.6, 0); storm.add(hose);
    const burner = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.12, 14), toon(0x6b7280)); burner.position.set(-0.17, 0.3, 0); storm.add(burner);
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.26, 8), toon(0x4b5563)); stand.position.set(-0.17, 0.13, 0); storm.add(stand);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 14), toon(0x111827)); ring.rotation.x = Math.PI / 2; ring.position.set(-0.17, 0.37, 0); storm.add(ring);
    // flammen: blå bunn, oransje ytterflamme og gul kjerne (dråpeformet)
    const fireMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.8, depthWrite: false });
    const fire = new THREE.Group(); fire.position.set(-0.17, 0.38, 0); storm.add(fire);
    const drop = (r, mat, y) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat); m.scale.y = 2.2; m.position.y = y; return m; };
    fire.add(drop(0.12, fireMat, 0.2));
    fire.add(drop(0.07, new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95, depthWrite: false }), 0.14));
    const blue = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.05, 12), new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.85 })); blue.position.y = 0.02; fire.add(blue);
    const fireLight = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,170,60,.9)', 'rgba(255,120,30,0)'), depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
    fireLight.position.set(-0.17, 0.75, 0); fireLight.visible = false; storm.add(fireLight);
    storm.position.set(0.38, 0.6, -1.78); storm.visible = false; k.body.add(storm);

    return { halo, chains, gun, meal, carton, spray, rack, esp, stream, cupHead, storm, fire, fireMat, fireBase: 0.4, fireLight };
  }

  /** Fjern alt fra banen (tilbake til lobbyen). */
  clear() {
    for (const pr of this.projectiles) this.root.remove(pr.mesh);
    for (const h of this.hazards) this.root.remove(h.mesh);
    this.projectiles = []; this.hazards = [];
  }
}
