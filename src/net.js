// Nettverk: PC-en er «vert», mobilene kobler seg direkte til den med WebRTC (via PeerJS).
// PeerJS sin gratis «møteplass» brukes bare til å finne hverandre; selve styringen går direkte.
//
// Meldinger fra mobil:  {t:'hello', cid, name}  {t:'in', m:'tilt'|'touch', v, g (gass 0..1), d, b, i, pl, pr}  {t:'start'}  {t:'char', d:±1}
//   {t:'pause', on}  {t:'lobby'}  (pausetegnet på mobilen)
//   pl / pr = hvor mange padletak (venstre / høyre) mobilen har sendt til sammen (teller, så ingen tak går tapt)
// Meldinger til mobil:  {t:'welcome', slot, color}  {t:'full'}  {t:'hud', lap, laps, state, kajakk, paused}  {t:'kajakk', on}

export const PREFIX = 'skodjekart-';
export const MAX_PLAYERS = 4;
export const PLAYER_COLORS = [0xf97316, 0x3b82f6, 0x22c55e, 0xec4899];
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // uten I og O (ligner 1 og 0)

export function newRoomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  return s;
}

/** En spiller som styres fra mobil. read() gir samme slags input som tastaturet. */
export class RemoteInput {
  constructor() {
    this.raw = { m: 'touch', v: 0, d: 0, b: 0, i: 0 };
    this.seenL = null; this.seenR = null; this.queueL = 0; this.queueR = 0; // padletak som ikke er brukt ennå
    this.connected = true;
    this.lastSeen = performance.now();
    this.T = null;
    this.onItem = () => {};
  }
  set(msg) {
    if (msg.i && !this.raw.i) this.onItem();
    // nye padletak siden sist (tellerne kommer med hver melding)
    if (typeof msg.pl === 'number') {
      if (this.seenL !== null && msg.pl > this.seenL) this.queueL = Math.min(4, this.queueL + msg.pl - this.seenL);
      this.seenL = msg.pl;
    }
    if (typeof msg.pr === 'number') {
      if (this.seenR !== null && msg.pr > this.seenR) this.queueR = Math.min(4, this.queueR + msg.pr - this.seenR);
      this.seenR = msg.pr;
    }
    this.raw = msg; this.lastSeen = performance.now();
  }
  read() {
    const r = this.raw, M = this.T?.mobil;
    let steer = 0;
    if (r.m === 'tilt' && M) {
      // v = vinkel i grader. Dødsone, så fullt utslag ved tilt_maks_grader, ganget med følsomhet.
      const a = Math.abs(r.v), dz = M.tilt_dodsone;
      steer = Math.sign(r.v) * Math.max(0, a - dz) / Math.max(1, M.tilt_maks_grader - dz) * M.tilt_folsomhet;
    } else if (r.m === 'touch') {
      steer = r.v * (M?.beroring_folsomhet ?? 1);
    }
    steer = Math.max(-1, Math.min(1, steer));
    // mistet kontakt? slipp alt
    if (!this.connected || performance.now() - this.lastSeen > 1500) { this.queueL = this.queueR = 0; return { steer: 0, throttle: 0, brake: false, drift: false }; }
    // ett padletak per fysikk-steg (flere tak fra samme melding brukes i stegene etter)
    const pl = this.queueL > 0, pr = !pl && this.queueR > 0;
    if (pl) this.queueL--; if (pr) this.queueR--;
    return { steer, throttle: r.g ?? 1, brake: !!r.b, drift: !!r.d, item: !!r.i, pl, pr };
  }
}

export class Host {
  constructor({ onJoin, onLeave, onStart, onStatus, onChar, onPause, onLobby, offline } = {}) {
    this.onChar = onChar; this.onPause = onPause; this.onLobby = onLobby;
    this.onJoin = onJoin || (() => {}); this.onLeave = onLeave || (() => {});
    this.onStart = onStart || (() => {}); this.onStatus = onStatus || (() => {});
    this.slots = new Array(MAX_PLAYERS).fill(null); // { cid, input, conn }
    this.capacity = () => MAX_PLAYERS;
    this.code = sessionStorage.getItem('skodjeKart.rom') || newRoomCode();
    if (!offline) this.open(0); // rett på mobilen trengs ingen tilkobling
  }

  open(attempt) {
    if (!window.Peer) { this.onStatus('error', 'Fant ikke PeerJS'); return; }
    this.peer = new window.Peer(PREFIX + this.code, { debug: 1 });
    this.peer.on('open', () => {
      sessionStorage.setItem('skodjeKart.rom', this.code);
      this.onStatus('open', this.code);
    });
    this.peer.on('connection', (conn) => this.#accept(conn));
    this.peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        // koden er opptatt (f.eks. rett etter at siden ble lastet på nytt): prøv litt til, så ny kode
        this.peer.destroy();
        if (attempt >= 3) this.code = newRoomCode();
        setTimeout(() => this.open(attempt + 1), 1500);
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        this.onStatus('error', 'Får ikke kontakt med møteplassen på nett. Sjekk internett.');
        setTimeout(() => { if (this.peer.disconnected && !this.peer.destroyed) this.peer.reconnect(); }, 3000);
      } else {
        console.warn('PeerJS:', err.type, err);
      }
    });
    this.peer.on('disconnected', () => { if (!this.peer.destroyed) setTimeout(() => this.peer.reconnect(), 2000); });
  }

  #accept(conn) {
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') {
        // samme mobil som før? få samme plass igjen
        let slot = this.slots.findIndex((s) => s && s.cid === msg.cid);
        if (slot < 0) {
          // plass til flere? (PC-spillere på tastatur/håndkontroll tar også plass)
          const used = this.slots.filter(Boolean).length;
          slot = used < this.capacity() ? this.slots.findIndex((s) => s === null) : -1;
        }
        if (slot < 0) { conn.send({ t: 'full' }); return; }
        const existing = this.slots[slot];
        const input = existing?.input || new RemoteInput();
        input.connected = true;
        this.slots[slot] = { cid: msg.cid, name: String(msg.name || '').slice(0, 16), input, conn };
        conn.slot = slot;
        conn.send({ t: 'welcome', slot, color: PLAYER_COLORS[slot] });
        if (!existing) this.onJoin(slot, input); else this.onStatus('rejoin', slot);
      } else if (msg.t === 'in' && conn.slot !== undefined) {
        this.slots[conn.slot]?.input.set(msg);
      } else if (msg.t === 'char' && conn.slot !== undefined) {
        this.onChar?.(conn.slot, msg.d > 0 ? 1 : -1);
      } else if (msg.t === 'pause' && conn.slot !== undefined) {
        this.onPause?.(!!msg.on);
      } else if (msg.t === 'lobby' && conn.slot !== undefined) {
        this.onLobby?.();
      } else if (msg.t === 'start' && conn.slot !== undefined) {
        this.onStart(conn.slot);
      }
    });
    conn.on('close', () => {
      if (conn.slot === undefined) return;
      const s = this.slots[conn.slot];
      if (s && s.conn === conn) { s.input.connected = false; this.onLeave(conn.slot); }
    });
  }

  /** Fjern spillere som har vært borte (brukes i lobbyen). */
  dropDisconnected() {
    this.slots.forEach((s, i) => { if (s && !s.input.connected) this.slots[i] = null; });
  }

  send(slot, msg) {
    const s = this.slots[slot];
    if (s?.conn?.open) try { s.conn.send(msg); } catch { /* ignorer */ }
  }
}
