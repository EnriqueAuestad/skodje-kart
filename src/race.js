// Løpet: nedtelling, runder (1), plasseringer, rundetider og mål.
export class Race {
  /** karts: alle biler. Biler med isHuman = true bestemmer når løpet er ferdig. */
  constructor(track, karts, laps = 1) {
    this.track = track; this.karts = karts; this.laps = laps;
    this.countdown = 3.5;   // sekunder før start (3, 2, 1, KJØR!)
    this.time = 0;
    this.state = 'countdown';
    this.info = new Map();
    this.finishOrder = [];
    this.endTimer = null;
    for (const k of karts) {
      k.frozen = true;
      this.info.set(k, { lap: 1, checkpoint: 0, lastIndex: k.trackIndex, lapStart: 0, lapTimes: [], finished: false, finishTime: 0, wrongWay: 0, place: 0, lastLapShown: 1 });
    }
  }

  /** Hvor langt har bilen kommet totalt (meter). */
  progress(k) {
    const r = this.info.get(k), n = this.track.count;
    if (r.finished) return this.laps * n + 1e6 - r.finishTime; // i mål: rekkefølge etter tid
    let idx = k.trackIndex;
    if (r.checkpoint === 0 && idx > n * 0.5) idx -= n; // før mållinja i starten av runden
    return (r.lap - 1) * n + idx;
  }

  update(dt) {
    if (this.state === 'countdown') {
      if (this.clock) this.countdown = -this.clock(); else this.countdown -= dt; // clock: felles klokke med en venn
      if (this.countdown <= 0) { this.state = 'racing'; for (const k of this.karts) k.frozen = false; }
      return;
    }
    if (this.state === 'finished') return;
    if (this.clock) this.time = Math.max(this.time, this.clock()); else this.time += dt;
    const n = this.track.count;
    for (const k of this.karts) {
      const r = this.info.get(k);
      if (k.ghost) { // vennens bil: runde og måltid kommer fra vennens egen skjerm
        const n = k.net || {}; r.lap = n.lap ?? 1; r.checkpoint = n.cp ?? 0;
        if (n.fin && !r.finished) { r.finished = true; r.finishTime = n.fin; this.finishOrder.push(k); }
        continue;
      }
      const i = k.trackIndex, prev = r.lastIndex;
      // sjekkpunkter ved 25 %, 50 % og 75 % må passeres i rekkefølge
      const cpAt = [0.25, 0.5, 0.75];
      if (r.checkpoint < 3 && i > cpAt[r.checkpoint] * n && i < cpAt[r.checkpoint] * n + 60) r.checkpoint++;
      // over mållinja forover
      if (prev > n * 0.85 && i < n * 0.15 && r.checkpoint >= 3 && !r.finished) {
        r.lapTimes.push(this.time - r.lapStart); r.lapStart = this.time; r.checkpoint = 0;
        if (r.lap >= this.laps) { r.finished = true; r.finishTime = this.time; this.finishOrder.push(k); }
        else r.lap++;
      }
      // feil vei?
      const t = this.track.tangents[i];
      const dot = Math.sin(k.heading) * t.x + Math.cos(k.heading) * t.z;
      r.wrongWay = dot < -0.3 && Math.abs(k.speed) > 3 ? r.wrongWay + dt : 0;
      r.lastIndex = i; k._lap = r.lap;
    }
    // plasseringer
    const order = [...this.karts].sort((a, b) => this.progress(b) - this.progress(a));
    order.forEach((k, idx) => { this.info.get(k).place = idx + 1; });

    // ferdig når alle mennesker er i mål (litt pause så man ser målgangen)
    const humans = this.karts.filter((k) => k.isHuman && !k.gone);
    // ... eller 60 sekunder etter at vinneren kom i mål (så løpet aldri henger)
    const first = this.finishOrder[0];
    const timeUp = first && this.time - this.info.get(first).finishTime > 60;
    const left = humans.filter((k) => !this.info.get(k).finished).length;
    // flere spillere: når bare den siste mangler, får hen 5 sekunder på seg før vi går til pallen
    const lastOne = humans.length > 1 && left === 1;
    this.lastCall = lastOne;
    if ((humans.length && left === 0) || timeUp || lastOne) {
      this.endTimer = Math.min(this.endTimer ?? Infinity, lastOne && !timeUp ? 5 : 3);
      this.endTimer -= dt;
      if (this.endTimer <= 0 && (!this.mayEnd || this.mayEnd())) this.state = 'finished';
    }
  }

  /** Sluttresultat: alle biler i rekkefølge. Biler som ikke kom i mål får anslått tid. */
  results() {
    const order = [...this.karts].sort((a, b) => this.progress(b) - this.progress(a));
    const total = this.track.count * this.laps;
    return order.map((k, i) => {
      const r = this.info.get(k);
      let time = r.finishTime, estimated = false;
      if (!r.finished) {
        const done = Math.max(1, this.progress(k));
        time = this.time * total / done; estimated = true;
      }
      return { kart: k, place: i + 1, time, estimated, finished: r.finished };
    });
  }

  /** Tekst til nedtellingen, eller null. */
  countdownText() {
    if (this.state === 'countdown') return this.countdown > 3 ? '' : String(Math.ceil(this.countdown));
    if (this.time < 1) return 'KJØR!';
    return null;
  }
}

export const fmtTime = (s) => {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return `${m}:${sec.toFixed(2).padStart(5, '0')}`;
};
