// Lyd. Spiller filer fra assets/audio/<navn>.mp3. Finnes ikke fila ennå, brukes en enkel «plassholderlyd».
// Alle lyder går gjennom en felles «buss» som kan få ekko (inne i bedehuset).
let ctx = null, bus = null, echoSend = null;
function ac() {
  if (ctx) return ctx;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  bus = ctx.createGain(); bus.connect(ctx.destination);
  // ekko: forsinkelse med tilbakekobling
  echoSend = ctx.createGain(); echoSend.gain.value = 0;
  const delay = ctx.createDelay(1); delay.delayTime.value = 0.27;
  const fb = ctx.createGain(); fb.gain.value = 0.42;
  const wet = ctx.createGain(); wet.gain.value = 0.8;
  bus.connect(echoSend); echoSend.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(ctx.destination);
  return ctx;
}
// nettlesere starter lyd først etter et trykk
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => { const c = ac(); if (c.state === 'suspended') c.resume(); }, { capture: true });

// lyd av/på (M), huskes
let muted = localStorage.getItem('skodjeKart.mute') === '1';
const allAudio = new Set();
export function isMuted() { return muted; }
export function setMuted(m) {
  muted = m; localStorage.setItem('skodjeKart.mute', m ? '1' : '0');
  const c = ac(); bus.gain.setTargetAtTime(m ? 0 : 1, c.currentTime, 0.05);
  for (const a of allAudio) a.muted = m;
}
setTimeout(() => { if (muted) setMuted(true); });

let echoOn = false;
/** Slå ekko av/på (bedehuset). */
export function setEcho(on) {
  if (on === echoOn) return; echoOn = on;
  const c = ac(); echoSend.gain.setTargetAtTime(on ? 0.7 : 0, c.currentTime, 0.08);
}

const playing = new Map();

function route(a) {
  const c = ac();
  if (c.state !== 'running') return; // før første trykk: spill direkte
  try { c.createMediaElementSource(a).connect(bus); } catch { /* ok */ }
}

/** Spill en lydfil. Returnerer et objekt med stop(). */
export function playSound(name, { volume = 0.8, loop = false, fallback = null } = {}) {
  stopSound(name);
  const a = new Audio(`assets/audio/${name}.mp3`);
  a.volume = volume; a.loop = loop; a.muted = muted;
  allAudio.add(a); a.addEventListener('ended', () => allAudio.delete(a));
  let stopped = false, synth = null;
  const handle = { stop() { stopped = true; a.pause(); allAudio.delete(a); synth?.stop(); },
    setVolume(v) { a.volume = Math.max(0, Math.min(1, v)); synth?.setVolume?.(v); } };
  a.addEventListener('error', () => { if (!stopped && fallback) synth = fallback(); }, { once: true });
  a.addEventListener('canplay', () => route(a), { once: true });
  a.play().catch(() => { if (!stopped && fallback && !synth) synth = fallback(); });
  playing.set(name, handle);
  return handle;
}
export function stopSound(name) { playing.get(name)?.stop(); playing.delete(name); }

/** Enkle syntetiske toner som plassholdere. notes: [[frekvens, varighet], ...] */
export function synth(notes, { type = 'triangle', volume = 0.15, slide = false, overlap = 0 } = {}) {
  const c = ac(); let t = c.currentTime + 0.02; const nodes = [];
  for (const [f, d] of notes) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(f * 0.94, t + d);
    const len = d + overlap;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.02);
    g.gain.setValueAtTime(volume, t + len * 0.6); g.gain.linearRampToValueAtTime(0, t + len);
    o.connect(g).connect(bus); o.start(t); o.stop(t + len + 0.02);
    nodes.push(o); t += d;
  }
  return { stop() { for (const o of nodes) try { o.stop(); } catch { /* ok */ } } };
}

/** Plukket gitar: akkord som brytes opp. */
function strum(root, volume) {
  const notes = [root, root * 1.25, root * 1.5, root * 2, root * 1.5, root * 1.25].map((f) => [f, 0.11]);
  return synth(notes, { type: 'triangle', volume, overlap: 0.5 });
}

export const FALLBACK = {
  // trist trombone: «wah wah wah waaah»
  taper: () => synth([[293, 0.45], [277, 0.45], [261, 0.45], [246, 1.4]], { type: 'sawtooth', volume: 0.12, slide: true }),
  // liten fanfare
  seier: () => synth([[523, 0.15], [659, 0.15], [784, 0.15], [1046, 0.5]], { type: 'square', volume: 0.08 }),
  pling: () => synth([[880, 0.08], [1320, 0.12]], { type: 'square', volume: 0.06 }),
  pang: () => synth([[180, 0.06], [90, 0.12]], { type: 'square', volume: 0.12 }),
  spytt: () => synth([[600, 0.05], [300, 0.07]], { type: 'sawtooth', volume: 0.06 }),
  klirr: () => synth([[1800, 0.05], [2400, 0.08]], { type: 'triangle', volume: 0.08 }),
  boost: () => synth([[300, 0.08], [500, 0.12]], { type: 'sawtooth', volume: 0.06 }),
  au: () => synth([[500, 0.08], [250, 0.2]], { type: 'triangle', volume: 0.12, slide: true }),
  // rolig klokkeklang når man kjører inn i bedehuset
  ekko: () => synth([[523, 0.22], [659, 0.22], [784, 0.5]], { type: 'sine', volume: 0.12, overlap: 0.4 }),
};

/** Kort effektlyd: fil hvis den finnes, ellers plassholder. */
export function sfx(name, volume = 0.6) {
  return playSound(name, { volume, fallback: FALLBACK[name] });
}

/**
 * Lyd i løkke med volum som kan endres (f.eks. gitaren ved skolen).
 * Uten fil: plassholderen spilles om igjen så lenge volumet er over null.
 */
export function ambient(name, { fallbackTick = null, interval = 1 } = {}) {
  let vol = 0, useFile = true, timer = null;
  const a = new Audio(`assets/audio/${name}.mp3`); a.loop = true; a.volume = 0; a.muted = muted; allAudio.add(a);
  a.addEventListener('error', () => { useFile = false; }, { once: true });
  a.addEventListener('canplay', () => route(a), { once: true });
  const tick = () => { if (!useFile && vol > 0.02 && fallbackTick) fallbackTick(vol); };
  return {
    setVolume(v) {
      vol = Math.max(0, Math.min(1, v));
      if (useFile) {
        a.volume = vol;
        if (vol > 0.01 && a.paused) a.play().catch(() => {});
        else if (vol <= 0.01 && !a.paused) a.pause();
      } else if (vol > 0.02 && !timer) { tick(); timer = setInterval(tick, interval * 1000); }
      else if (vol <= 0.02 && timer) { clearInterval(timer); timer = null; }
    },
    stop() { this.setVolume(0); },
  };
}

/** Kort støy (damp, knitring). */
export function noise(dur, volume, freq = 3000, q = 0.7) {
  const c = ac(), n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); g.gain.value = volume;
  src.connect(f).connect(g).connect(bus); src.start();
  return { stop() { try { src.stop(); } catch { /* ok */ } } };
}

/**
 * Bakgrunnssang under løpet. Fra fil (assets/audio/bakgrunn.mp3) hvis den finnes,
 * ellers en enkel, selvlaget melodi i løkke.
 */
export function backgroundMusic(volume = 0.35) {
  let timer = null, stopped = false, vol = volume, step = 0;
  const bass = [131, 131, 165, 165, 175, 175, 147, 196];
  const mel = [523, 0, 659, 587, 523, 0, 440, 0, 494, 523, 587, 0, 659, 0, 587, 0];
  const tick = () => {
    if (stopped) return;
    const b = bass[Math.floor(step / 4) % bass.length];
    // roligere plassholder: myke toner (ingen skarp «square»), lavere og saktere
    if (step % 2 === 0) synth([[b, 0.4]], { type: 'sine', volume: 0.035 * vol / 0.35 });
    const m = step % 2 === 0 ? mel[(step / 2) % mel.length] : 0;
    if (m) synth([[m / 2, 0.3]], { type: 'sine', volume: 0.012 * vol / 0.35 });
    step++;
  };
  const h = playSound('bakgrunn', { volume, loop: true, fallback: () => { timer = setInterval(tick, 240); return { stop() { clearInterval(timer); } }; } });
  return { stop() { stopped = true; h.stop(); clearInterval(timer); }, setVolume(v) { vol = v; h.setVolume(v); } };
}

export const AMBIENT_FALLBACK = {
  // damp fra espressomaskinen og knitring fra kverna
  kaffebar: (v) => { noise(0.5, 0.12 * v, 4500, 0.5); for (let i = 0; i < 4; i++) setTimeout(() => noise(0.04, 0.25 * v, 1800, 2), Math.random() * 600); },
  gitar: (() => { let i = 0; const chords = [196, 262, 294, 196]; return (v) => strum(chords[i++ % 4], 0.09 * v); })(),
};
