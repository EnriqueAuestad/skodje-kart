// Bilen: utseende (tegneserie-kart med sjåfør) og kjørefysikk.
// Alle tall som påvirker kjørefølelsen hentes fra T (content/tuning.json).
// På vannetapper (bane 2) hopper sjåføren over i en kano og padler: venstre og høyre tak annenhver gang.
// Et tak på høyre side svinger kanoen mot venstre, og omvendt.
import * as THREE from 'three';
import { makeDriver } from './driver.js';
import { SKY_EDGE } from './track.js';
import { bakeGroup } from './bake.js';

const toon = (color) => new THREE.MeshToonMaterial({ color });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const SEA = 0.3;          // havflaten (samme som Track.SEA)
const SWAP_TIME = 0.55;   // hoppet mellom bil og kano (sekunder)
const UP = new THREE.Vector3(0, 1, 0), ARM_A = new THREE.Vector3(), ARM_B = new THREE.Vector3();
// standardtall for kanoen hvis tuning.json mangler dem
const KAYAK = { toppfart: 15, tak_fart: 3.2, samme_side: 0.7, vannmotstand: 0.6, tak_sving: 0.85, svingdemping: 3.5, min_takt: 0.11 };

export class Kart {
  constructor({ color = 0xf97316, character = null } = {}) {
    // --- tilstand ---
    this.pos = new THREE.Vector3();
    this.heading = 0;                 // retning (radianer). Fremover = (sin, cos)
    this.vel = new THREE.Vector2();   // fart i verden (x, z)
    this.speed = 0;                   // fart fremover (m/s)
    this.steer = 0;                   // utjevnet ratt -1..1 (positiv = høyre)
    this.drifting = false;
    this.driftDir = 0;
    this.driftTime = 0;
    this.boostTime = 0;
    this.hop = 0;                     // lite hopp når drift starter
    this.trackIndex = -1;
    this.onRoad = true;
    this.wheelSpin = 0;
    this.speedScale = 1;              // datastyrte biler: vanskelighetsgrad
    this.boostExtra = null;           // ekstra fart under turbo (null = drift-turbo fra tuning)
    // effekter fra gjenstander (sekunder igjen)
    this.fx = { spin: 0, shake: 0, slick: 0, immune: 0, glow: 0, caffeine: 0, grey: 0 };
    this.spinAngle = 0;
    this.character = character;
    // kano
    this.inWater = false;
    this.swapT = 0;          // tid igjen av hoppet mellom bil og kano
    this.yawVel = 0;         // hvor fort kanoen snur (rad/s)
    this.lastStroke = '';    // 'L' eller 'R'
    this.strokeCd = 0;
    this.paddleAnim = 0;     // -1 venstre tak, 1 høyre tak
    this.paddleTo = 1;       // siden åra skal være på: -1 venstre, 1 høyre
    this.paddleSide = 1;     // siden den er på nå (glir over når man bytter)
    this.strokeT = 1;        // 0 = taket starter, 1 = ferdig
    this.leftovers = [];     // parkert bil / kano som blir liggende igjen en stund

    this.mesh = this.#buildMesh(color, character);
    this.glider = this.#buildGlider(color); this.mesh.add(this.glider);
    this.gliding = false;
    // ytelse: slå sammen faste biter i bil og sjåfør (ser likt ut). Hjul, åre, hode og overkropp
    // beveger seg for seg og slås bare sammen inni seg selv. Flamme og gnister (gjennomsiktige) står urørt.
    if (!/[?&]samle=0/.test(location.search)) {
      const d = this.driver.userData;
      bakeGroup(d.head);
      bakeGroup(d.throwArm, [d.clay]);
      bakeGroup(this.driver, [d.head, d.torso, d.throwArm, d.arm]);
      bakeGroup(this.car, this.wheels);
      bakeGroup(this.paddle);
      bakeGroup(this.kayak, [this.paddle]);
      bakeGroup(this.glider);
    }
  }

  placeAt(track, index = 0, sideOffset = 0, back = 0) {
    const i = ((index - Math.round(back)) % track.count + track.count) % track.count;
    const p = track.samples[i], t = track.tangents[i];
    this.pos.set(p.x + -t.z * sideOffset, 0, p.z + t.x * sideOffset);
    this.pos.y = track.heightAt(this.pos.x, this.pos.z);
    this.heading = Math.atan2(t.x, t.z);
    this.vel.set(0, 0); this.speed = 0; this.steer = 0;
    this.drifting = false; this.driftTime = 0; this.boostTime = 0;
    for (const k in this.fx) this.fx[k] = 0;
    this.trackIndex = i;
    // satt tilbake oppe i lufta (skybanen): på skyen; i paraglider-delen starter flyturen på nytt
    if (track.air?.[i]) this.pos.y = Math.max(this.pos.y, track.airY[i]);
    this.gliding = false; this.lifted = false;
    // satt tilbake i vannet (f.eks. kjørt seg fast): fortsett i kano uten hopp
    const wet = this.#wet(track, i);
    if (wet !== this.inWater) this.#setWater(wet, false);
    this.yawVel = 0;
  }

  /** Står bilen i vannetappen, der bakken er under havflaten? */
  #wet(track, i) {
    return !!track.water?.[i] && track.heightAt(this.pos.x, this.pos.z) < SEA - 0.05;
  }

  /** Bytt mellom bil og kano. jump = med hopp og «parkert» bil/kano igjen. */
  #setWater(on, jump = true) {
    this.inWater = on;
    this.drifting = false; this.driftTime = 0;
    this.car.visible = !on; this.kayak.visible = on;
    if (!on) this.#hideCanoeArms();
    this.lastStroke = ''; this.yawVel = 0;
    if (!jump) { this.swapT = 0; return; }
    this.swapT = SWAP_TIME;
    // det man forlater blir liggende igjen litt (bilen ved stranda, kanoen ved land)
    const scene = this.mesh.parent;
    if (scene) {
      const left = (on ? this.car : this.kayak).clone(true);
      left.visible = true;
      left.position.set(this.pos.x, on ? this.pos.y : SEA, this.pos.z);
      left.rotation.set(0, this.heading, 0);
      scene.add(left);
      this.leftovers.push({ obj: left, ttl: 8 });
      // plask
      const splash = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.12, 6, 20),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
      splash.rotation.x = -Math.PI / 2; splash.position.set(this.pos.x, SEA + 0.05, this.pos.z);
      scene.add(splash);
      this.leftovers.push({ obj: splash, ttl: 0.9, splash: true });
    }
    this.onWater?.(on);
  }

  #hideCanoeArms() {
    for (const a of this.canoeArms) a.m.visible = a.hand.visible = false;
    const d = this.driver.userData; if (d.arm) d.arm.visible = true; if (d.throwArm) d.throwArm.visible = true;
  }

  /** Fjern parkerte biler/kanoer (nytt løp). */
  clearLeftovers() {
    for (const l of this.leftovers) l.obj.parent?.remove(l.obj);
    this.leftovers = [];
  }

  #tickLeftovers(dt) {
    for (const l of this.leftovers) {
      l.ttl -= dt;
      if (l.splash) { const s = 1 + (0.9 - l.ttl) * 5; l.obj.scale.set(s, s, s); l.obj.material.opacity = Math.max(0, l.ttl); }
      else if (l.ttl < 1) l.obj.scale.setScalar(Math.max(0.01, l.ttl)); // krymper bort
    }
    for (const l of this.leftovers.filter((q) => q.ttl <= 0)) l.obj.parent?.remove(l.obj);
    this.leftovers = this.leftovers.filter((q) => q.ttl > 0);
  }

  /** Snurr rundt (truffet). Returnerer false hvis bilen er beskyttet. */
  spinOut(seconds = 1.1) {
    if (this.fx.glow > 0 || this.fx.spin > 0) return false;
    this.fx.spin = seconds; this.drifting = false; this.driftTime = 0; this.boostTime = 0;
    this.onHit?.();
    return true;
  }

  /** Kort fartsøkning (gjenstander). */
  boost(seconds, extra) {
    this.boostTime = Math.max(this.boostTime, seconds);
    this.boostExtra = extra ?? null;
  }

  get protectedFromHazards() { return this.fx.immune > 0 || this.fx.glow > 0; }

  /** input: { steer -1..1, throttle 0..1, brake bool, drift bool } */
  update(dt, input, track, T) {
    for (const k in this.fx) if (this.fx[k] > 0) this.fx[k] = Math.max(0, this.fx[k] - dt);
    if (this.fx.spin > 0) {
      input = { steer: 0, throttle: 0, brake: false, drift: false };
      this.spinAngle += dt * 13;
    } else this.spinAngle = 0;
    if (this.fx.shake > 0) { // bagel-krydder: rister og mister styringen
      input = { ...input, steer: clamp(input.steer + Math.sin(performance.now() / 70) * 0.9, -1, 1), drift: false };
    }
    this._T = T;
    if (this.leftovers.length) this.#tickLeftovers(dt);
    if (this.swapT > 0) this.swapT = Math.max(0, this.swapT - dt);
    if (this.frozen) { // nedtelling: står stille, men kan «turtelle»
      this.vel.set(0, 0); this.speed = 0;
      this.pos.y = track.heightAt(this.pos.x, this.pos.z);
      const fa = track.air?.[this.trackIndex]; if (fa === 1 || fa === 2) this.pos.y = Math.max(this.pos.y, track.airY[this.trackIndex]);
      this.#animate(dt, track); return;
    }
    const F = T.fart, S = T.sving, D = T.drift;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx; // høyre
    let fwd = this.vel.x * fx + this.vel.y * fz;
    let side = this.vel.x * rx + this.vel.y * rz;

    // --- hvor er vi på banen ---
    const near = track.nearest(this.pos.x, this.pos.z, this.trackIndex);
    this.trackIndex = near.index;
    this.lateral = near.lateral;
    // inn i eller ut av vannet?
    if (track.hasWater) {
      const wet = this.#wet(track, near.index);
      if (wet !== this.inWater) this.#setWater(wet);
      if (this.inWater) { this.#paddle(dt, input, track, T, fwd, side); return; }
    }
    // luftetappen (bane 2): oppvind, skybane og paraglider
    const am = track.air ? track.air[near.index] : 0;
    if (am === 3 || this.gliding) { if (this.#glide(dt, input, track, T)) return; }
    const sky = am === 1 || am === 2;
    if (am === 1 && !this.lifted) { this.lifted = true; this.boost(1.4, 6); this.hop = 1; } // oppvinden tar tak
    if (!am) this.lifted = false;
    const extra = track.extraRoad?.(this.pos.x, this.pos.z) || 0; // snarvei: 1 = gulv, 2 = grusvei
    this.extraRoad = extra > 0;
    this.onRoad = Math.abs(near.lateral) <= track.halfWidth + 0.8 || this.extraRoad;
    this.onGravel = extra === 2 || (this.onRoad && !this.extraRoad && track.gravel[near.index] === 1);

    // --- ratt ---
    this.steer = approach(this.steer, clamp(input.steer, -1, 1), S.styrerespons, dt);

    // --- drift ---
    const minDrift = D.drift_minstefart;
    if (input.drift && !this.drifting && Math.abs(input.steer) > 0.3 && fwd > minDrift) {
      this.drifting = true; this.driftDir = Math.sign(input.steer); this.driftTime = 0; this.hop = 1;
    }
    if (this.drifting && (!input.drift || fwd < minDrift * 0.6)) {
      // slipper drift: gi turbo hvis man har driftet lenge nok
      if (fwd >= minDrift * 0.6) {
        if (this.driftTime >= D.turbo_tid_2) this.boostTime = D.turbo_lengde * 2;
        else if (this.driftTime >= D.turbo_tid_1) this.boostTime = Math.max(this.boostTime, D.turbo_lengde);
      }
      this.drifting = false; this.driftTime = 0;
    }
    if (this.drifting && this.onRoad) this.driftTime += dt;

    // --- gass og brems ---
    const boosting = this.boostTime > 0;
    this.boostTime = Math.max(0, this.boostTime - dt);
    const roadFactor = this.onRoad || boosting ? 1 : F.utenfor_vei_fart;
    const glowBonus = this.fx.glow > 0 ? 1.1 : 1;
    const maxSpeed = F.toppfart * roadFactor * this.speedScale * glowBonus +
      (boosting ? (this.boostExtra ?? D.turbo_ekstrafart) : 0);
    if (!boosting) this.boostExtra = null;
    if (this.fx.spin > 0) fwd *= Math.exp(-2.2 * dt);

    if (input.brake) {
      if (fwd > 0.5) fwd -= F.bremsekraft * dt;
      else fwd = Math.max(-F.ryggefart, fwd - F.akselerasjon * 0.6 * dt);
    } else if (input.throttle > 0 || boosting) {
      const thr = boosting ? 1 : input.throttle;
      // halv gass (mobil: tommelen halvveis opp) gir også lavere toppfart
      const cap = boosting ? maxSpeed : maxSpeed * clamp(thr, 0, 1);
      if (fwd < cap) {
        const ease = 1 - 0.55 * clamp(fwd / maxSpeed, 0, 1) ** 2; // seigere mot toppen
        const acc = boosting ? F.akselerasjon * 2.5 : F.akselerasjon * ease;
        fwd = Math.min(cap, fwd + acc * Math.max(thr, 0.5) * dt);
      } else if (fwd > cap + 0.5) fwd -= (fwd - cap) * F.luftmotstand * 5 * dt; // slipper litt gass: ruller ned
    }
    if (fwd > maxSpeed) fwd = approach(fwd, maxSpeed, 2.5, dt); // f.eks. inn på gresset
    if (!(input.throttle > 0) && !boosting) fwd -= fwd * F.luftmotstand * dt; // ruller ut uten gass
    // bakker: tregere oppover, raskere nedover
    const hAhead = track.heightAt(this.pos.x + fx * 1.5, this.pos.z + fz * 1.5);
    const hBack = track.heightAt(this.pos.x - fx * 1.5, this.pos.z - fz * 1.5);
    this.slope = sky ? 0 : Math.atan2(hAhead - hBack, 3);   // oppe på skyen er det flatt
    fwd -= 9.8 * Math.sin(this.slope) * F.bakke_effekt * dt;
    if (!input.throttle && !input.brake && Math.abs(fwd) < 0.3) fwd = 0;

    // --- sving ---
    const lowSpeed = clamp(Math.abs(fwd) / 6, 0, 1);               // står man stille, svinger man ikke
    const highSpeed = 1 + (S.sving_ved_toppfart - 1) * clamp(Math.abs(fwd) / F.toppfart, 0, 1);
    let turn;
    if (this.drifting) {
      // i drift: alltid litt sving mot driftsiden; rattet strammer eller slakker
      const eff = this.driftDir * (0.55 + 0.45 * this.steer * this.driftDir);
      turn = eff * S.svingfart * D.drift_sving * highSpeed;
    } else {
      turn = this.steer * S.svingfart * lowSpeed * highSpeed * Math.sign(fwd || 1);
    }
    this.heading -= turn * dt; // positiv ratt = høyre = minkende vinkel

    // --- grep: sidelengs gli dempes ---
    let grip = (this.drifting ? D.drift_grep : S.grep) * (this.onGravel ? S.grus_grep : 1);
    if (this.fx.slick > 0) { grip *= 0.12; this.heading += Math.sin(performance.now() / 160) * 1.2 * dt; } // glatt espresso
    if (this.fx.shake > 0) grip *= 0.6;
    if (track.slippery?.[this.trackIndex] && this.onRoad) grip *= 0.72; // mjøl på grusen
    side *= Math.exp(-grip * dt);

    // ny retning -> ny fartsvektor
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = -nfz, nrz = nfx;
    this.vel.set(nfx * fwd + nrx * side, nfz * fwd + nrz * side);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;
    this.speed = fwd;

    this.#barrier(track, sky);

    // hus: kan ikke kjøre gjennom
    if (track.collider && !sky) track.collider.collide(this);

    const ground = track.heightAt(this.pos.x, this.pos.z);
    this.pos.y = sky ? Math.max(ground, track.airY[this.trackIndex]) : ground;
    this.hop = Math.max(0, this.hop - dt * 5);
    this.#animate(dt, track);
  }

  /**
   * Paraglider: flyr jevnt nedover langs løypa. Rattet flytter glideren til sidene.
   * Returnerer false når den har landet (da kjører bilen videre som vanlig).
   */
  #glide(dt, input, track, T) {
    const cfg = track.airCfg, n = track.count;
    if (!this.gliding) {
      this.gliding = true; this.glideS = this.trackIndex; this.glideLat = clamp(this.lateral, -10, 10);
      this.drifting = false; this.driftTime = 0; this.boostTime = 0;
      this.speed = Math.max(this.speed, 18);
    }
    this.steer = approach(this.steer, clamp(input.steer, -1, 1), T.sving.styrerespons, dt);
    const target = 23 * clamp(this.speedScale, 0.9, 1.1);
    this.speed = approach(this.speed, target, 1.2, dt);
    this.glideS += this.speed * dt;
    const dist = (this.glideS - cfg.glid);
    const total = cfg.land - cfg.glid;
    const i = Math.floor(this.glideS) % n, f = this.glideS - Math.floor(this.glideS);
    const p = track.samples[i], q = track.samples[(i + 1) % n], t = track.tangents[i];
    this.glideLat = clamp(this.glideLat + this.steer * 9 * dt, -10, 10);
    const cx = p.x + (q.x - p.x) * f, cz = p.z + (q.z - p.z) * f;
    this.pos.x = cx + -t.z * this.glideLat; this.pos.z = cz + t.x * this.glideLat;
    const u = clamp(dist / total, 0, 1);
    const yAir = track.airY[i] + (track.airY[(i + 1) % n] - track.airY[i]) * f;
    const land = clamp((u - 0.88) / 0.12, 0, 1);
    this.pos.y = Math.max(yAir, track.heightAt(this.pos.x, this.pos.z) + 3.5 * (1 - land));
    let want = Math.atan2(t.x, t.z) - this.steer * 0.35;
    let d = want - this.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.heading += d * (1 - Math.exp(-3 * dt));
    this.vel.set(Math.sin(this.heading) * this.speed, Math.cos(this.heading) * this.speed);
    this.trackIndex = i; this.lateral = this.glideLat;
    this.onRoad = true; this.onGravel = false;
    this.glideBank = -this.steer * 0.35;
    if (this.glideS >= cfg.land) {        // landet: videre på hjul
      this.gliding = false; this.lifted = false;
      this.heading = Math.atan2(t.x, t.z);
      this.vel.set(t.x * this.speed, t.z * this.speed);
      this.pos.y = track.heightAt(this.pos.x, this.pos.z);
      this.hop = 1;
    }
    this.#animate(dt, track);
    return true;
  }

  /** Paraglidervinge (skjult til den trengs): buet vinge i celler, med liner ned til bilen. */
  #buildGlider(color) {
    const g = new THREE.Group(); g.visible = false;
    const R = 5.2, cy = 2.2, cells = 9;
    const mats = [toon(color), toon(0xffffff)];
    const ends = [];
    for (let k = 0; k < cells; k++) {
      const a = -1.0 + (2.0 * k) / (cells - 1);
      const cell = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.32, 2.6), mats[k % 2]);
      cell.position.set(R * Math.sin(a), cy + R * Math.cos(a), 0.2);
      cell.rotation.z = -a; g.add(cell);
      ends.push(cell.position);
    }
    const pts = [];
    for (const e of ends) for (const z of [-0.8, 1.2]) pts.push(e.x, e.y - 0.15, z, e.x * 0.12, 1.3, 0);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x374151 })));
    return g;
  }

  /** Gjerdet: stopp ved høyballene (i vannet: bøyene). */
  #barrier(track, sky = false) {
    const n2 = track.nearest(this.pos.x, this.pos.z, this.trackIndex);
    // oppe på skybanen: hold bilen like ved skyveien, så den ikke kjører inn i skyballene langs kanten
    // (der havner kameraet inni skyene og man ser ingenting)
    const limit = sky ? track.halfWidth + SKY_EDGE : track.halfWidth + track.barrier - 1;
    if (Math.abs(n2.lateral) > limit && !this.extraRoad) {
      const push = Math.abs(n2.lateral) - limit, sgn = Math.sign(n2.lateral);
      const nx = -n2.tangent.z * sgn, nz = n2.tangent.x * sgn; // utover
      this.pos.x -= nx * push; this.pos.z -= nz * push;
      const into = this.vel.x * nx + this.vel.y * nz;
      if (into > 0) { this.vel.x -= nx * into * 1.4; this.vel.y -= nz * into * 1.4; }
      this.vel.multiplyScalar(0.993); // skraping mot høyballene
    }
  }

  /**
   * Kano: input.pl / input.pr = nytt tak på venstre / høyre side (ett fysikk-steg).
   * Annenhver side gir mest fart. Tak på høyre side snur kanoen mot venstre, og omvendt.
   */
  #paddle(dt, input, track, T, fwd, side) {
    const K = { ...KAYAK, ...(T.kajakk || {}) };
    this.onRoad = true; this.onGravel = false; this.extraRoad = false;
    this.strokeCd = Math.max(0, this.strokeCd - dt);
    const boosting = this.boostTime > 0;
    this.boostTime = Math.max(0, this.boostTime - dt);
    // et tak som kommer litt for tidlig, huskes et øyeblikk (så raske trykk ikke går tapt)
    if (input.pl || input.pr) { this.want = input.pl && input.pr ? 'B' : input.pl ? 'L' : 'R'; this.wantT = 0.2; }
    if (this.wantT > 0) this.wantT -= dt; else this.want = null;
    // ikke padle midt i hoppet eller når man snurrer
    if (this.fx.spin <= 0 && this.swapT <= 0.15 && this.want && this.strokeCd <= 0) {
      const sideS = this.want === 'B' ? (this.lastStroke === 'L' ? 'R' : 'L') : this.want;
      this.want = null;
      const alternate = sideS !== this.lastStroke;
      const top = K.toppfart * this.speedScale;
      fwd += K.tak_fart * (alternate ? 1 : K.samme_side) * clamp(1 - fwd / top, 0, 1);
      this.yawVel += (sideS === 'L' ? -1 : 1) * K.tak_sving; // venstre tak: svinger til høyre
      this.lastStroke = sideS; this.strokeCd = K.min_takt; this.paddleAnim = this.paddleTo = sideS === 'L' ? -1 : 1; this.strokeT = 0;
      this.strokes = (this.strokes || 0) + 1; this.onStroke?.(sideS);
    }
    if (this.fx.spin > 0) fwd *= Math.exp(-2.2 * dt);
    fwd -= fwd * K.vannmotstand * dt;                                       // vannet bremser
    const cap = K.toppfart * this.speedScale * (boosting ? 1.45 : 1);
    if (boosting && fwd < cap) fwd = approach(fwd, cap, 3, dt);
    if (fwd > cap) fwd = approach(fwd, cap, 1.6, dt);                       // farten fra bilen dør ut
    if (fwd < 0) fwd = approach(fwd, 0, 3, dt);
    this.yawVel *= Math.exp(-K.svingdemping * dt);
    this.heading += this.yawVel * dt;
    this.steer = approach(this.steer, clamp(-this.yawVel / 1.2, -1, 1), 8, dt); // til lyd/animasjon
    side *= Math.exp(-3.5 * dt);
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    this.vel.set(nfx * fwd - nfz * side, nfz * fwd + nfx * side);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.y * dt;
    this.speed = fwd; this.slope = 0;
    this.#barrier(track);
    this.pos.y = SEA;
    this.hop = 0;
    this.#animate(dt, track);
  }

  /** Vennens bil («Spill med en venn»): følger posisjonene som kommer over nettet, uten egen fysikk. */
  follow(s, dt, track, T) {
    this._T = T;
    if (this.leftovers.length) this.#tickLeftovers(dt);
    if (this.swapT > 0) this.swapT = Math.max(0, this.swapT - dt);
    const far = Math.hypot(s.x - this.pos.x, s.z - this.pos.z) > 15; // flyttet tilbake på veien: ikke gli dit
    const w = !!(s.f & 8); if (w !== this.inWater) this.#setWater(w, !far);
    const a = far ? 1 : 1 - Math.exp(-20 * dt);
    this.pos.x += (s.x - this.pos.x) * a; this.pos.y += (s.y - this.pos.y) * a; this.pos.z += (s.z - this.pos.z) * a;
    this.heading += Math.atan2(Math.sin(s.h - this.heading), Math.cos(s.h - this.heading)) * a;
    this.speed = s.v; this.steer = s.st; this.trackIndex = clamp(s.i, 0, track.count - 1);
    this.vel.set(Math.sin(this.heading) * s.v, Math.cos(this.heading) * s.v);
    this.drifting = !!(s.f & 1); this.driftDir = s.f & 2 ? 1 : -1; this.driftTime = s.dt;
    this.boostTime = s.f & 4 ? 0.2 : 0; this.gliding = !!(s.f & 16);
    this.fx.glow = s.f & 32 ? 3 : 0; this.flare = s.f & 64 ? 0.4 : 0;
    if (s.k !== this.strokes) { if (this.strokes !== undefined) { this.paddleTo = this.paddleAnim = s.f & 128 ? 1 : -1; this.strokeT = 0; } this.strokes = s.k; }
    this.onRoad = true;
    this.#animate(dt, track);
  }

  // ---------------- utseende ----------------

  #buildMesh(color, character) {
    const root = new THREE.Group();
    const body = new THREE.Group(); // vippes/vris i drift
    root.add(body);
    this.body = body;

    // skygge (en myk mørk flekk)
    const sc = document.createElement('canvas'); sc.width = sc.height = 64;
    const sx = sc.getContext('2d'), grad = sx.createRadialGradient(32, 32, 4, 32, 32, 32);
    grad.addColorStop(0, 'rgba(0,0,0,.45)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    sx.fillStyle = grad; sx.fillRect(0, 0, 64, 64);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.4),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.05;
    root.add(shadow);

    const paint = toon(color), dark = toon(0x1f2937), metal = toon(0xcbd5e1);
    // bildelene i egen gruppe, så de kan skjules når sjåføren sitter i kanoen
    const car = new THREE.Group(); body.add(car); this.car = car;
    this.kayak = this.#buildKayak(color); body.add(this.kayak);
    this.#buildCanoeArms(character);
    {
    const body = car; // (alt under her er bilen)
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.35, 2.4), paint);
    chassis.position.y = 0.45; body.add(chassis);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.6), paint);
    nose.position.set(0, 0.5, 1.35); nose.rotation.x = 0.25; body.add(nose);
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.2, 0.25), dark);
    bumper.position.set(0, 0.35, 1.65); body.add(bumper);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.45, 0.25), dark);
    seat.position.set(0, 0.8, -0.6); body.add(seat);
    const engine = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.28, 0.5), metal);
    engine.position.set(0, 0.68, -1.05); body.add(engine);
    // eksosrør + turboflamme
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.5, 8), dark);
    pipe.rotation.x = Math.PI / 2; pipe.position.set(0.35, 0.65, -1.4); body.add(pipe);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.1, 10),
      new THREE.MeshBasicMaterial({ color: 0xffa62b, transparent: true, opacity: 0.85 }));
    flame.rotation.x = -Math.PI / 2; flame.position.set(0.35, 0.65, -2.0); flame.visible = false;
    body.add(flame); this.flame = flame;
    // ratt
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.05, 6, 16), dark);
    wheel.position.set(0, 1.0, 0.35); wheel.rotation.x = -0.9; body.add(wheel);

    // hjul
    this.wheels = []; this.frontPivots = [];
    const tyreGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.38, 14); tyreGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.4, 10); hubGeo.rotateZ(Math.PI / 2);
    for (const [x, z, front] of [[-0.92, 0.95, 1], [0.92, 0.95, 1], [-0.95, -0.85, 0], [0.95, -0.85, 0]]) {
      const pivot = new THREE.Group(); pivot.position.set(x, 0.42, z); body.add(pivot);
      const w = new THREE.Group();
      w.add(new THREE.Mesh(tyreGeo, dark), new THREE.Mesh(hubGeo, metal));
      if (!front) w.scale.set(1.1, 1.1, 1.1);
      pivot.add(w); this.wheels.push(w);
      if (front) this.frontPivots.push(pivot);
    }

    // sjåfør
    const driver = makeDriver(character);
    driver.position.set(0, 0.7, -0.3);
    this.body.add(driver); this.driver = driver; // sjåføren hører ikke til bilen (hopper over i kanoen)

    // driftgnister (to små lysende kuler ved bakhjulene)
    this.sparks = [-1, 1].map((s) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.9 }));
      m.position.set(s * 0.95, 0.15, -1.25); m.visible = false; body.add(m); return m;
    });
    }
    return root;
  }

  /** Åpen kano med spisse, løftede stevner, og en åre med ett blad. (+x = venstre side) */
  #buildKayak(color) {
    const g = new THREE.Group(); g.visible = false;
    const L = 2.6, W = 0.66;
    const wide = (u) => W * Math.pow(Math.max(0, 1 - Math.abs(u) ** 2.4), 0.75) + 0.02;
    const edge = (u) => 0.42 + 0.34 * Math.abs(u) ** 3;            // ripa løfter seg mot stevnene
    // skrog: fra ripe til ripe under båten. inner = innsiden (bunnen ligger over vannet, så det ikke synes i båten)
    const shell = (inner) => {
      const N = 28, M = 12, P = [], I = [];
      for (let i = 0; i <= N; i++) {
        const u = -1 + (2 * i) / N, w = wide(u) - (inner ? 0.03 : 0), top = edge(u);
        const bottom = inner ? 0.14 + 0.3 * u ** 4 : -0.12 + 0.3 * u ** 4;
        for (let j = 0; j <= M; j++) {
          const v = (j / M) * Math.PI;
          P.push(Math.max(0, w) * Math.cos(v), top - (top - bottom) * Math.pow(Math.sin(v), 0.6), u * L);
        }
      }
      for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
        const q = i * (M + 1) + j, r = q + M + 1;
        I.push(q, r, q + 1, r, r + 1, q + 1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(I); geo.computeVertexNormals();
      return geo;
    };
    const both = (c) => new THREE.MeshToonMaterial({ color: c, side: THREE.DoubleSide });
    g.add(new THREE.Mesh(shell(false), both(color)), new THREE.Mesh(shell(true), both(0xd6a562)));
    const wood = toon(0x7c4a1e);
    for (const s of [-1, 1]) {
      const pts = Array.from({ length: 21 }, (_, i) => { const u = -1 + i / 10; return new THREE.Vector3(s * wide(u), edge(u), u * L); });
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.045, 6), wood));
    }
    // tverrbord og sete
    for (const [z, d, y] of [[1.25, 0.12, 0.42], [-1.45, 0.12, 0.42], [-0.3, 0.42, 0.3]]) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(wide(z / L) * 2, 0.06, d), wood); t.position.set(0, y, z); g.add(t);
    }
    // åre: håndtak øverst, blad nederst. Dreier om den øverste hånden.
    const paddle = new THREE.Group(); g.add(paddle);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.15, 6), wood); shaft.position.y = -0.5; paddle.add(shaft);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.08), wood); grip.position.y = 0.08; paddle.add(grip);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.05), toon(0xfacc15)); blade.position.y = -1.32; paddle.add(blade);
    this.paddle = paddle;
    return g;
  }

  /** Armene i kanoen: går fra skuldrene til åra, uansett hvor den er. */
  #buildCanoeArms(character) {
    const sleeve = toon(character?.genser || '#2563eb'), skin = toon(character?.hud || '#f6d2b8');
    this.canoeArms = [1, -1].map((side) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 1, 8), sleeve);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), skin);
      m.visible = hand.visible = false; this.body.add(m, hand);
      return { m, hand, side };
    });
  }

  /** Åra står på siden man padler: bladet settes i foran, trekkes bakover og løftes frem igjen. */
  #paddlePose(dt) {
    this.strokeT = Math.min(1, this.strokeT + dt / 0.42);
    this.paddleSide = approach(this.paddleSide, this.paddleTo, 16, dt);
    const p = this.strokeT, s = this.paddleSide, over = 1 - Math.min(1, Math.abs(s));
    const pull = clamp(p / 0.6, 0, 1), back = clamp((p - 0.6) / 0.4, 0, 1);
    const swing = p < 0.6 ? -0.7 + 1.35 * pull : 0.65 - 1.0 * back;
    const lift = 0.3 * back + 0.45 * over;
    this.paddle.position.set(-s * 0.5, 1.08 + lift, 0.4 - 0.2 * pull * (1 - back));
    this.paddle.rotation.set(swing, 0, -s * 0.32);
    // armene
    const show = this.inWater && this.swapT <= 0;
    const d = this.driver.userData;
    if (d.arm) d.arm.visible = !show;
    if (d.throwArm) d.throwArm.visible = !show;
    this.paddle.updateMatrix();
    for (const a of this.canoeArms) {
      a.m.visible = a.hand.visible = show; if (!show) continue;
      // hånden på padlesiden holder nede på skaftet, den andre øverst
      const low = a.side === (s > 0 ? -1 : 1);
      const from = ARM_A.set(a.side * 0.27, 0.8, -0.2), to = ARM_B.set(0, low ? -0.55 : 0.08, 0).applyMatrix4(this.paddle.matrix);
      a.hand.position.copy(to);
      a.m.position.copy(from).add(to).multiplyScalar(0.5);
      const v = to.sub(from), len = v.length();
      a.m.scale.y = len; a.m.quaternion.setFromUnitVectors(UP, v.divideScalar(len));
    }
  }

  #animate(dt, track) {
    const m = this.mesh;
    m.position.copy(this.pos);
    m.rotation.order = 'YXZ';
    m.rotation.y = this.heading;
    if (this.glider) {
      this.glider.visible = this.gliding;
      if (this.gliding) { const t = performance.now() / 1000; this.glider.rotation.z = (this.glideBank || 0) + Math.sin(t * 1.3) * 0.04; }
    }
    // hoppet mellom bil og kano: sjåføren flyr i en bue
    const jump = this.swapT > 0 ? Math.sin(Math.PI * (1 - this.swapT / SWAP_TIME)) * 2.4 : 0;
    this.driver.position.y = (this.inWater ? 0.1 : 0.7) + jump;
    this.driver.position.z = this.inWater ? -0.25 : -0.3;
    if (this.inWater) {
      const t = performance.now() / 1000;
      m.rotation.x = Math.sin(t * 2.1 + this.pos.x) * 0.03;
      m.rotation.z = Math.sin(t * 1.7 + this.pos.z) * 0.04 + this.paddleAnim * 0.06;
      m.position.y = this.pos.y + Math.sin(t * 2.6 + this.pos.x * 0.3) * 0.05;
      this.body.rotation.y = this.fx.spin > 0 ? this.spinAngle : approach(this.body.rotation.y % (Math.PI * 2), 0, 8, dt);
      this.body.position.set(0, 0, 0); this.body.rotation.z = 0;
      this.paddleAnim = approach(this.paddleAnim, 0, 5, dt);
      this.#paddlePose(dt);
      for (const s of this.sparks) s.visible = false;
      this.flame.visible = false; this.driftLevel = 0;
      if (this.driver.userData.lean) this.driver.userData.lean(-this.paddleAnim * 0.5);
      return;
    }
    // følg terrenget: vipp forover/bakover og sidelengs
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const h = (dx, dz) => track.heightAt(this.pos.x + dx, this.pos.z + dz);
    const pitch = Math.atan2(h(fx * 1.2, fz * 1.2) - h(-fx * 1.2, -fz * 1.2), 2.4);
    const roll = Math.atan2(h(fz * 0.9, -fx * 0.9) - h(-fz * 0.9, fx * 0.9), 1.8); // venstre minus høyre
    m.rotation.x = approach(m.rotation.x, -pitch, 12, dt);
    m.rotation.z = approach(m.rotation.z, roll, 12, dt);

    // karosseriet: vri i drift, len i sving, lite hopp
    const yaw = this.drifting ? this.driftDir * -0.38 : 0;
    if (this.fx.spin > 0) this.body.rotation.y = this.spinAngle;
    else this.body.rotation.y = approach(this.body.rotation.y % (Math.PI * 2), yaw, 8, dt);
    if (this.fx.shake > 0) this.body.position.x = (Math.random() - 0.5) * 0.15; else this.body.position.x = 0;
    this.body.rotation.z = approach(this.body.rotation.z, this.steer * 0.06 * clamp(this.speed / 15, 0, 1), 6, dt);
    this.body.position.y = Math.sin(this.hop * Math.PI) * 0.35;
    if (!this.onRoad && Math.abs(this.speed) > 3) this.body.position.y += (Math.random() - 0.5) * 0.05;

    this.wheelSpin += (this.speed / 0.42) * dt;
    for (const w of this.wheels) w.rotation.x = this.wheelSpin;
    for (const p of this.frontPivots) p.rotation.y = -this.steer * 0.45;
    if (this.driver.userData.lean) this.driver.userData.lean(this.steer);

    // gnister: blå -> oransje etter hvor lenge man har driftet
    const t1 = this._T?.drift.turbo_tid_1 ?? 0.9, t2 = this._T?.drift.turbo_tid_2 ?? 1.9;
    const level = !this.drifting ? 0 : this.driftTime >= t2 ? 2 : this.driftTime >= t1 ? 1 : 0;
    for (const s of this.sparks) {
      s.visible = level > 0 && Math.random() > 0.25;
      s.material.color.setHex(level === 2 ? 0xff8a1f : 0x60a5fa);
      s.scale.setScalar(0.6 + Math.random() * 0.8);
    }
    this.driftLevel = level;

    this.flame.visible = this.boostTime > 0;
    if (this.flame.visible) this.flame.scale.set(1, 0.7 + Math.random() * 0.6, 1);
  }
}
