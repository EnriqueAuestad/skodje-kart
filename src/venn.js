// «Spill med en venn» (prøveversjon skjult i velkomstguiden: venstre side av ansiktet til jenta): to spillere på hver sin mobil eller PC.
// Hver skjerm kjører sin egen bil og sender hvor den er ca. 20 ganger i sekundet. Bilene kan ikke dytte
// eller angripe hverandre, så skjermene trenger aldri å bli enige om treff.
//
// Verten lager rommet (PeerJS), vennen åpner lenken ?bane=…&venn=KODE. Vertens klokke er fasit.
// Meldinger: hei (navn, figur, klar – hvert sekund) · ping/pong (klokke) · start · s (hvor bilen er)
//            maal (tid) · slutt (rakk ikke mål) · ut (gikk til lobbyen) · full
import { PLAYER_COLORS } from './net.js';

const PREFIX = 'skodjekart-venn-', LAGRET = 'skodjeKart.vennRom';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const START_OM = 5000;     // ms fra trykket på start til KJØR (begge må rekke å gjøre klart)
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const r2 = (v) => Math.round(v * 100) / 100;
const kode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => LETTERS[b % LETTERS.length]).join('');
const id = () => Math.random().toString(36).slice(2, 10);

export class Venn {
  /** api: { bane: {id, navn}, me() -> {name, char}, setName(s), changeChar(±1), img(i), chars, onStart({at, rid}), onClose() } */
  constructor(el, api) {
    this.el = el; this.api = api;
    this.role = null; this.cid = id(); this.friend = null;
    this.offset = 0; this.pings = []; this.lastSeen = 0; this.nextTry = 0;
    this.run = null;               // løpet som pågår: { rid, at, buf, delay, … }
    const inv = new URLSearchParams(location.search).get('venn');
    let old = null; try { old = JSON.parse(sessionStorage.getItem(LAGRET)); } catch { /* ok */ }
    if (/^[A-Z]{6}$/.test(inv || '')) { this.role = 'gjest'; this.code = inv; }
    // mobilen kan ha lastet siden på nytt mens man sendte lenken: åpne det samme rommet igjen
    else if (old && old.bane === api.bane.id && Date.now() - old.tid < 36e5) { this.role = 'vert'; this.code = old.kode; }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.hiddenAt = Date.now(); return; }
      if (this.role && !this.alive && Date.now() - (this.hiddenAt || 0) > 4000) this.#restart(); // forbindelsen døde mens man var i en annen app
    });
  }
  get open() { return !this.el.classList.contains('hidden'); }
  get invited() { return this.role === 'gjest'; }
  get active() { return !!this.role; }
  get alive() { return !!this.conn?.open && Date.now() - this.lastSeen < 3500; }
  get color() { return PLAYER_COLORS[this.role === 'gjest' ? 1 : 0]; }
  get friendColor() { return PLAYER_COLORS[this.role === 'gjest' ? 0 : 1]; }
  now() { return Date.now() + this.offset; }

  // ---------------- tilkobling ----------------
  /** Åpner panelet, og rommet hvis det ikke er åpent. */
  show() {
    if (!this.role) { this.role = 'vert'; this.code = kode(); this.joined = true; }
    if (this.role === 'vert') { this.joined = true; sessionStorage.setItem(LAGRET, JSON.stringify({ kode: this.code, bane: this.api.bane.id, tid: Date.now() })); }
    this.el.classList.remove('hidden');
    this.#draw();
    if (!this.timer) { this.timer = setInterval(() => this.#tick(), 1000); this.#tick(); }
    this.#hello();
  }
  hide() { this.el.classList.add('hidden'); this.#hello(); }
  close() {
    this.leave(); clearInterval(this.timer); this.timer = null;
    const p = this.peer; this.peer = this.conn = null; setTimeout(() => p?.destroy(), 200); // (så «ut» rekker frem)
    this.role = null; this.friend = null; this.joined = false; this.offset = 0; this.pings = [];
    sessionStorage.removeItem(LAGRET);
    const u = new URL(location.href); u.searchParams.delete('venn'); history.replaceState(null, '', u);
    this.el.classList.add('hidden'); this.api.onClose?.();
  }
  #restart() { this.peer?.destroy(); this.peer = this.conn = null; this.nextTry = 0; this.#tick(); }

  #tick() {
    const t = Date.now();
    if (this.role === 'vert') {
      if (!this.peer) { if (t >= this.nextTry) this.#openHost(); }
      else if (this.peer.disconnected && !this.peer.destroyed) try { this.peer.reconnect(); } catch { /* prøver igjen */ }
    } else if (this.joined && !this.alive && t >= this.nextTry) {
      this.nextTry = t + 9000; this.#join();
    }
    this.#hello();
    if (this.role === 'gjest' && this.alive && !this.run) this.#send({ t: 'ping', a: Date.now() });
    if (this.open) this.#status();
  }

  #openHost() {
    if (!window.Peer) return;
    const p = this.peer = new window.Peer(PREFIX + this.code, { debug: 0 });
    p.on('open', () => { this.netErr = false; this.#status(); });
    p.on('connection', (c) => this.#listen(c));
    p.on('error', (e) => {
      if (e.type === 'unavailable-id') { // rommet henger igjen fra før siden ble lastet på nytt
        p.destroy(); if (this.peer === p) this.peer = null; this.nextTry = Date.now() + 2500;
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        this.netErr = true; this.#status();
        if (!this.alive) { p.destroy(); if (this.peer === p) this.peer = null; this.nextTry = Date.now() + 3000; }
      }
    });
  }

  #join() {
    if (!window.Peer) return;
    const connect = () => { this.conn?.close?.(); this.#listen(this.peer.connect(PREFIX + this.code, { reliable: false, serialization: 'json' })); };
    if (this.peer?.open) { connect(); return; }
    this.peer?.destroy();
    const p = this.peer = new window.Peer({ debug: 0 });
    p.on('open', () => { if (this.peer === p) { this.netErr = false; connect(); } });
    p.on('error', (e) => {
      if (e.type === 'peer-unavailable') this.noRoom = true;
      else this.netErr = true;
      this.nextTry = Date.now() + 2500; this.#status();
    });
  }

  #listen(c) {
    if (this.role === 'gjest') this.conn = c;
    c.on('open', () => { if (this.role === 'gjest') { this.lastSeen = Date.now(); this.#hello(); for (let i = 0; i < 6; i++) setTimeout(() => { if (!this.run) this.#send({ t: 'ping', a: Date.now() }); }, i * 150); } });
    c.on('data', (m) => { if (m && typeof m === 'object') this.#got(c, m); });
    c.on('close', () => { if (this.conn === c) { this.lastSeen = 0; this.nextTry = Date.now() + 500; this.#status(); } });
  }

  #send(m) { if (this.conn?.open) try { this.conn.send(m); } catch { /* prøver igjen */ } }
  #hello() {
    const me = this.api.me();
    this.#send({ t: 'hei', cid: this.cid, name: me.name, char: me.char, bane: this.api.bane.id, klar: !!(this.open && this.joined && !this.run && (this.role === 'vert' || this.pings.length >= 3)) });
  }

  #got(c, m) {
    if (this.role === 'vert' && c !== this.conn) {
      // ny forbindelse: vennen (igjen), eller en annen når plassen er ledig
      if (m.t !== 'hei') return;
      if (this.conn && this.alive && this.friend && this.friend.cid !== m.cid) { c.send({ t: 'full' }); return; }
      const old = this.conn; this.conn = c; if (old) old.close();
    } else if (c !== this.conn) return;
    this.lastSeen = Date.now(); this.noRoom = this.full = false;
    const run = this.run, same = run && m.rid === run.rid;
    if (m.t === 'hei') {
      const fresh = !this.friend || this.friend.cid !== m.cid;
      this.friend = { cid: String(m.cid), name: String(m.name || '').slice(0, 16) || 'Vennen din', char: Math.max(0, Math.min(this.api.chars - 1, num(m.char) | 0)), klar: !!m.klar, bane: String(m.bane || '') };
      if (fresh) this.#hello();
      if (this.role === 'gjest' && !run && this.friend.bane && this.friend.bane !== this.api.bane.id && /^[\w-]+$/.test(this.friend.bane)) {
        const u = new URL(location.href); u.searchParams.set('bane', this.friend.bane); location.replace(u); return; // samme bane som verten
      }
      if (this.open) this.#status();
    } else if (m.t === 'ping') this.#send({ t: 'pong', a: m.a, b: Date.now() });
    else if (m.t === 'pong' && !run) {
      const t = Date.now(), rtt = t - m.a;
      this.pings.push({ rtt, off: num(m.b) - (m.a + t) / 2 }); if (this.pings.length > 12) this.pings.shift();
      this.offset = this.pings.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
      if (this.pings.length === 3) this.#hello();
    } else if (m.t === 'full') { this.full = true; this.nextTry = Date.now() + 15000; this.#status(); }
    else if (m.t === 'start' && this.role === 'gjest' && this.joined && !run) this.#begin(num(m.at), String(m.rid));
    else if (m.t === 's' && same) this.#state(m);
    else if (m.t === 'maal' && same) run.fin = num(m.tid);
    else if (m.t === 'slutt' && same) run.slutt = true;
    else if (m.t === 'ut' && same) run.ut = true;
  }

  // ---------------- løpet ----------------
  start() {
    if (this.role !== 'vert' || !this.alive || !this.friend?.klar || this.run) return;
    const at = Date.now() + START_OM, rid = id();
    this.#send({ t: 'start', at, rid });
    this.#begin(at, rid);
  }
  #begin(at, rid) {
    this.run = { rid, at, buf: [], delay: 0.15, sendT: 0, fin: 0, slutt: false, ut: false };
    this.api.onStart(this.run);
  }
  /** Felles klokke: sekunder siden KJØR (negativt under nedtellingen). */
  clock() { return (this.now() - this.run.at) / 1000; }

  #state(m) {
    const run = this.run, s = { tm: num(m.tm), x: num(m.x), y: num(m.y), z: num(m.z), h: num(m.h), v: num(m.v), st: num(m.st), i: num(m.i) | 0, lap: num(m.lap, 1), cp: num(m.cp), f: num(m.f) | 0, dt: num(m.dt), k: num(m.k) | 0 };
    // vis vennen akkurat så sent at det nesten alltid finnes en ny posisjon å gå mot
    const need = Math.min(0.6, this.clock() - s.tm + 0.07);
    run.delay = need > run.delay ? run.delay + (need - run.delay) * 0.3 : run.delay + (Math.max(0.08, need) - run.delay) * 0.01;
    let j = run.buf.length; while (j > 0 && run.buf[j - 1].tm > s.tm) j--;
    run.buf.splice(j, 0, s); if (run.buf.length > 30) run.buf.shift();
  }

  /** Der vennens bil skal tegnes nå. */
  #sample() {
    const { buf, delay } = this.run; if (!buf.length) return null;
    const t = this.clock() - delay;
    let b = buf.length - 1; while (b > 0 && buf[b - 1].tm > t) b--;
    const q = buf[b], p = buf[b - 1];
    if (q.tm > t && p) {
      const u = Math.max(0, Math.min(1, (t - p.tm) / Math.max(0.001, q.tm - p.tm)));
      let dh = q.h - p.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      const m = (a, c) => a + (c - a) * u;
      return { ...q, f: p.f, x: m(p.x, q.x), y: m(p.y, q.y), z: m(p.z, q.z), h: p.h + dh * u, v: m(p.v, q.v), st: m(p.st, q.st) };
    }
    const e = q.tm > t ? 0 : Math.min(0.35, t - q.tm); // ingenting nytt: fortsett rett frem et lite øyeblikk
    return { ...q, x: q.x + Math.sin(q.h) * q.v * e, z: q.z + Math.cos(q.h) * q.v * e };
  }

  /** Hvert bilde: send min bil, flytt vennens bil. */
  frame(dt, race, mine, ghost, track, T) {
    const run = this.run; if (!run) return;
    const r = race.info.get(mine);
    run.sendT -= dt;
    if (run.sendT <= 0) {
      run.sendT = 0.05;
      const f = (mine.drifting ? 1 : 0) | (mine.driftDir > 0 ? 2 : 0) | (mine.boostTime > 0 ? 4 : 0) | (mine.inWater ? 8 : 0) | (mine.gliding ? 16 : 0) | (mine.fx.glow > 0 ? 32 : 0) | (mine.flare > 0 ? 64 : 0) | (mine.paddleTo > 0 ? 128 : 0);
      this.#send({ t: 's', rid: run.rid, tm: Math.round(this.clock() * 1000) / 1000, x: r2(mine.pos.x), y: r2(mine.pos.y), z: r2(mine.pos.z), h: r2(mine.heading), v: r2(mine.speed), st: r2(mine.steer), i: mine.trackIndex, lap: r.lap, cp: r.checkpoint, f, dt: r2(mine.driftTime), k: mine.strokes || 0 });
      if (r.finished) this.#send({ t: 'maal', rid: run.rid, tid: r.finishTime });
    }
    const s = this.#sample();
    if (s) ghost.follow(s, dt, track, T);
    ghost.net = { lap: s?.lap ?? 1, cp: s?.cp ?? 0, fin: run.fin };
    const silent = Date.now() - Math.max(this.lastSeen, run.at - START_OM);
    ghost.gone = !run.fin && (run.ut || silent > 15000); // da venter vi ikke på vennen lenger
    this.info = run.fin || run.slutt ? '' : run.ut ? `${this.friend.name} forlot løpet` : silent > 2500 ? `Mistet kontakten med ${this.friend.name} …` : '';
  }

  /** Kan løpet avsluttes her? Den som ikke er i mål, bestemmer selv, så begge får samme resultat. */
  mayEnd(race, mine, ghost) {
    const run = this.run; if (!run) return true;
    if (!race.info.get(mine).finished) { if (!run.sagt) { run.sagt = true; this.#send({ t: 'slutt', rid: run.rid }); } return true; }
    if (run.fin || run.slutt || ghost.gone) return true;
    run.venter ??= Date.now();
    return Date.now() - run.venter > 8000;
  }

  /** Ferdig med løpet, eller gikk ut av det. */
  leave(done = false) {
    if (!this.run) return;
    if (!done) this.#send({ t: 'ut', rid: this.run.rid });
    this.run = null; this.info = '';
  }

  // ---------------- panelet ----------------
  get link() { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('bane', this.api.bane.id); u.searchParams.set('venn', this.code); return u.href; }

  #draw() {
    const vert = this.role === 'vert', me = this.api.me();
    this.el.innerHTML = `<div class="vn-card" role="dialog" aria-label="Spill med en venn">
      <button type="button" class="vn-x" aria-label="Lukk">✕</button>
      <h2>Spill med en venn <small>prøveversjon</small></h2>
      <div class="vn-cols"><div class="vn-meg">
        <div class="vn-fig"><button type="button" data-d="-1" aria-label="Forrige figur">◀</button><img src="${this.api.img(me.char)}" alt=""><button type="button" data-d="1" aria-label="Neste figur">▶</button></div>
        <input class="vn-navn" value="${esc(me.name)}" maxlength="16" placeholder="Skriv navnet ditt" autocomplete="off" spellcheck="false" enterkeyhint="done" aria-label="Navnet ditt">
      </div><div class="vn-hoyre">
        ${vert ? `<div class="vn-inv"><p>Send lenken til vennen din. Dere spiller på hver deres skjerm, og kan være hvor som helst.</p>
          <div class="vn-rad">${navigator.share ? '<button type="button" class="vn-btn" id="vn-del">Send lenken</button>' : ''}<button type="button" class="vn-btn" id="vn-kopi">Kopier lenken</button></div>
          <input class="vn-lenke" readonly value="${esc(this.link)}" aria-label="Lenken til vennen din"></div>` : ''}
        <p class="vn-status" role="status"></p>
        <button type="button" class="vn-start"></button>
      </div></div>
      <p class="vn-tips"><b>${esc(this.api.bane.navn)}</b> · Bare boost, ingen angrep, og dere kan ikke dytte hverandre. I vannet padler du annenhver gang på høyre og venstre side.</p></div>`;
    const q = (s) => this.el.querySelector(s);
    q('.vn-x').onclick = () => this.close();
    q('.vn-navn').oninput = (e) => { this.api.setName(e.target.value); this.#hello(); };
    this.el.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); };
    for (const b of this.el.querySelectorAll('[data-d]')) b.onclick = () => { this.api.changeChar(Number(b.dataset.d)); q('.vn-fig img').src = this.api.img(this.api.me().char); this.#hello(); };
    if (vert) {
      if (q('#vn-del')) q('#vn-del').onclick = () => navigator.share({ title: 'Skodje Kart', text: 'Kjør mot meg i Skodje Kart!', url: this.link }).catch(() => {});
      q('#vn-kopi').onclick = async (e) => {
        const b = e.currentTarget;
        try { await navigator.clipboard.writeText(this.link); } catch { q('.vn-lenke').select(); document.execCommand('copy'); }
        b.textContent = 'Kopiert ✓'; setTimeout(() => { b.textContent = 'Kopier lenken'; }, 2000);
      };
      q('.vn-lenke').onclick = (e) => e.target.select();
    }
    q('.vn-start').onclick = () => {
      if (!this.api.me().name) { q('.vn-navn').focus(); this.needName = true; this.#status(); return; }
      if (vert) this.start(); else { this.joined = true; this.nextTry = 0; this.#tick(); }
    };
    this.#status();
  }

  #status() {
    const s = this.el.querySelector('.vn-status'), b = this.el.querySelector('.vn-start'); if (!s) return;
    const f = this.friend, on = this.alive && f, vert = this.role === 'vert';
    if (this.api.me().name) this.needName = false;
    let txt, btn = null, ok = false;
    if (vert) {
      btn = 'Start løp ▶'; ok = !!(on && f.klar);
      txt = ok ? `${f.name} er klar!` : on ? `${f.name} er på vei …` : f ? `Venter på at ${f.name} kommer tilbake …` : this.netErr ? 'Får ikke kontakt med nettet. Prøver igjen …' : this.peer?.open ? 'Venter på at vennen din åpner lenken …' : 'Lager rom …';
    } else if (!this.joined) { btn = 'Bli med!'; ok = true; txt = 'Du er invitert til et løp. Skriv navnet ditt og bli med.'; }
    else txt = this.full ? 'Det er allerede to med i dette løpet.' : on ? `Du er med! Venter på at ${f.name} starter …` : this.netErr ? 'Får ikke kontakt med nettet. Prøver igjen …' : this.noRoom ? 'Vennen din er ikke inne i spillet akkurat nå. Prøver igjen …' : 'Kobler til …';
    s.textContent = this.needName ? 'Skriv navnet ditt først.' : txt; s.classList.toggle('ok', ok && vert);
    b.classList.toggle('hidden', !btn); if (btn) { b.textContent = btn; b.disabled = !ok; }
    this.el.querySelector('.vn-inv')?.classList.toggle('hidden', !!on);
  }
}
