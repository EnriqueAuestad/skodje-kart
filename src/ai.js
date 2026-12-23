// Datastyrte sjåfører. De «ser» fremover langs løypa, bremser før krappe svinger
// og justerer farten etter vanskelighetsgrad og hvor langt foran/bak de menneskelige spillerne er.
//
// Tallene per vanskelighetsgrad:
//   speed      toppfart i forhold til spillerens (1 = like rask som deg på rett strekning)
//   wobble     hvor mye de slingrer
//   catchUp    hvor mye raskere de blir når de ligger bak deg (0.1 = 10 %)
//   holdBack   hvor mye tregere de blir når de ligger langt foran deg
//   boosts     hvor ofte de får turbo i svingene
//   cornerMin  hvor mye de senker farten i de krappeste svingene (1 = ikke i det hele tatt)
//   shortcut   sjanse for å ta en snarvei (0–1)
//   itemDelay  hvor lenge de venter med å bruke gjenstander (lavere = raskere)
//   paddle     padletak per sekund i kajakken
//   feil       sekunder mellom hver gang de roter det til (kjører utenfor veien eller krasjer), i snitt
export const DIFFICULTY = {
  lett:      { navn: 'Lett',      speed: 0.79, wobble: 0.6,  catchUp: 0,    holdBack: 0.18, boosts: 0,   cornerMin: 0.54, shortcut: 0,    itemDelay: 2.5, paddle: 2.9, feil: 14 },
  middels:   { navn: 'Middels',   speed: 0.9,  wobble: 0.3,  catchUp: 0.04, holdBack: 0.1,  boosts: 0.2, cornerMin: 0.58, shortcut: 0.15, itemDelay: 1.5, paddle: 3.6, feil: 24 },
  vanskelig: { navn: 'Vanskelig', speed: 1.02, wobble: 0.08, catchUp: 0.12, holdBack: 0.03, boosts: 1.4, cornerMin: 0.72, shortcut: 0.7,  itemDelay: 0.7, paddle: 4.8, feil: 45 },
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class AIDriver {
  constructor(kart, track, level, seed) {
    this.kart = kart; this.track = track;
    this.level = typeof level === 'object' ? level : (DIFFICULTY[level] || DIFFICULTY.middels);
    kart.aiLevel = this.level;
    this.kind = 'ai';
    this.seed = seed;
    // hver sjåfør har sin egen «stil»: litt ulik fart og kjørelinje
    this.personal = 0.97 + ((seed * 37) % 7) / 100;
    this.lane = (((seed * 53) % 9) - 4) * 0.9;
    this.t = seed * 3.1;
    this.stuck = 0;
    this.sc = null;          // snarvei vi kjører på nå
    this.scChoice = new Map(); // snarvei -> runde vi bestemte oss
    this.itemWish = 0;
    this.useItem = false;
    this.feilIn = (this.level.feil || Infinity) * (0.4 + Math.random()); // tid til neste tabbe
    this.feil = null;
  }

  /** Kalles hver fysikk-steg før read(). progressGap = meter foran (+) eller bak (-) beste menneske. */
  think(dt, progressGap) {
    const k = this.kart, L = this.level;
    this.t += dt;
    // gummistrikk: ligger de bak deg, kjører de fortere; langt foran slapper de litt av
    let band = 0;
    if (progressGap < -20) band = L.catchUp * clamp((-progressGap - 20) / 150, 0, 1);
    else if (progressGap > 120) band = -L.holdBack * clamp((progressGap - 120) / 200, 0, 1);
    k.speedScale = L.speed * this.personal * (1 + band);
    if (k.fx.grey > 0) k.speedScale *= 0.95; // metningsglidebryteren forvirrer litt

    // tabber: skjener ut i veikanten en liten stund, og noen ganger ender det med en snurr
    if (this.feil) {
      this.feil.t -= dt;
      if (this.feil.krasj && !k.onRoad) { k.spinOut(1); this.feil = null; }
      else if (this.feil.t <= 0 || k.inWater || this.sc) this.feil = null;
    } else if (!k.frozen && !k.inWater && !this.sc && k.speed > 8 && (this.feilIn -= dt) <= 0) {
      this.feilIn = L.feil * (0.6 + Math.random() * 0.8);
      this.feil = { t: 1.4 + Math.random(), side: Math.random() < 0.5 ? -1 : 1, krasj: Math.random() < 0.4 };
    }

    // kjørt seg fast? sett tilbake på veien
    if (!k.frozen && Math.abs(k.speed) < 2 && k.fx.spin <= 0) this.stuck += dt; else this.stuck = 0;
    if (this.stuck > 2.5) { this.sc = null; k.placeAt(this.track, k.trackIndex, this.lane * 0.5, 0); this.stuck = 0; }
  }

  /** Skal vi ta en snarvei? Bestemmes én gang per runde per snarvei, rett før avkjørselen. */
  #pickShortcut(i) {
    const list = this.track.shortcuts; if (!list || !this.level.shortcut) return;
    const n = this.track.count;
    for (const sc of list) {
      if (!sc.ai) continue;
      const before = (sc.i - i + n) % n;
      if (before > 30) continue;
      const lap = this.kart._lap || 0;
      if (this.scChoice.get(sc) === lap) continue;
      this.scChoice.set(sc, lap);
      const r = ((Math.sin(this.seed * 12.9898 + lap * 78.233 + sc.i) * 43758.5453) % 1 + 1) % 1;
      if (r < this.level.shortcut) this.sc = sc;
    }
  }

  read() {
    const k = this.kart, tr = this.track, n = tr.count, L = this.level;
    const i = Math.max(0, k.trackIndex);
    const look = 9 + Math.max(0, k.speed) * 0.55;
    let tx, tz;

    if (!this.sc) this.#pickShortcut(i);
    if (this.sc) {
      // følg snarveien (en linje med knekkpunkter)
      const s = this.sc;
      const along = s.poly.project(k.pos.x, k.pos.z).s;
      const ahead = (i - s.i + n) % n;
      if (along > s.cl - 4 || (ahead > s.L + 10 && ahead < n / 2)) this.sc = null;
      else {
        const q = s.poly.at(clamp(along + look, 0, s.cl + 6));
        tx = q.x; tz = q.z;
      }
    }
    if (tx === undefined) {
      const ti = (i + Math.round(look)) % n;
      const p = tr.samples[ti], t = tr.tangents[ti];
      // kjørelinje: egen fil som vandrer sakte
      let lane = clamp(this.lane + Math.sin(this.t * 0.4) * 1.5, -tr.halfWidth + 2, tr.halfWidth - 2);
      // hindringer i veien (kasser på markedet): kjør rundt
      for (const o of tr.obstacles || []) {
        const ahead = (o.idx - i + n) % n;
        if (ahead < 2 || ahead > 35) continue;
        if (Math.abs(lane - o.lat) < o.r + 2.2) {
          const dir = lane >= o.lat ? 1 : -1;
          let nl = o.lat + dir * (o.r + 2.4);
          if (Math.abs(nl) > tr.halfWidth - 1) nl = o.lat - dir * (o.r + 2.4);
          lane = clamp(nl, -tr.halfWidth + 1, tr.halfWidth - 1);
        }
      }
      if (this.feil) lane = this.feil.side * (tr.halfWidth + Math.min(3, tr.barrier - 1.2)); // ut i veikanten
      tx = p.x + -t.z * lane; tz = p.z + t.x * lane;
    }
    const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
    const dx = tx - k.pos.x, dz = tz - k.pos.z, d = Math.hypot(dx, dz) || 1;
    let steer = ((dx * -fz + dz * fx) / d) * 2.6;
    steer += Math.sin(this.t * 2.3 + this.seed) * L.wobble * 0.3;

    // krapp sving fremover? sakk av (ikke på snarveien, den er rett)
    let target = 26 * k.speedScale;
    if (!this.sc) {
      const a = tr.tangents[(i + 12) % n], b = tr.tangents[(i + 45) % n];
      const bend = Math.acos(clamp(a.x * b.x + a.z * b.z, -1, 1)); // radianer
      target *= clamp(1.15 - bend * 0.55, L.cornerMin, 1);
      // innimellom en liten turbo i svingene (som om de drifter)
      if (L.boosts && bend > 0.6 && Math.random() < L.boosts * 0.004 && k.boostTime <= 0) k.boost(0.7);
    }
    // skarpt rattutslag (f.eks. inn på snarveien): litt saktere
    if (Math.abs(steer) > 1.2) target *= 0.85;
    const throttle = k.speed > target + 1.5 ? 0 : 1;
    const brake = k.speed > target + 6;

    const item = this.useItem; this.useItem = false;
    let pl = false, pr = false;
    if (k.inWater) {
      // kajakk: jevn takt, og tak på motsatt side av der de vil svinge
      const rate = (L.paddle || 4.4) * this.personal;
      if (this.t - (this.lastStroke ?? -9) >= 1 / rate) {
        this.lastStroke = this.t;
        if (steer > 0.35) pl = true;            // vil til høyre: tak på venstre side
        else if (steer < -0.35) pr = true;      // vil til venstre: tak på høyre side
        else if (k.lastStroke === 'L') pr = true; else pl = true;
      }
    }
    return { steer: clamp(steer, -1, 1), throttle, brake, drift: false, item, pl, pr };
  }
}
