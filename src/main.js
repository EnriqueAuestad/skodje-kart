// Skodje Kart – hovedfil. Setter sammen verden, biler, kameraer, kontroller, lobby, løp og panel.
import * as THREE from 'three';
import { loadTuning, T } from './tuning.js';
import { loadWorld } from './world.js';
import { Kart } from './kart.js';
import { ChaseCamera } from './camera.js';
import { KeyboardInput, GamepadInput, padPresses, onKeyAction, settings, PAD } from './input.js';
import { buildPanel } from './panel.js';
import { Race, fmtTime } from './race.js';
import { Minimap } from './minimap.js';
import { Host, PLAYER_COLORS, MAX_PLAYERS } from './net.js';
import { Lobby } from './lobby.js';
import { AIDriver, DIFFICULTY } from './ai.js';
import { Results } from './results.js';
import { ItemSystem, ITEMS, NATTVERD } from './items.js';
import { sfx, playSound, FALLBACK, setEcho, backgroundMusic, isMuted, setMuted } from './audio.js';
import { PhotoSigns } from './signs.js';
import { Secrets } from './secrets.js';
import { Tutorial } from './tutorial.js';
import { Ceremony } from './ceremony.js';
import { Places } from './places.js';
import { buildFences, buildCows } from './fences.js';
import { makePortraits } from './portraits.js';
import { isTouchDevice, TouchInput, TouchControls } from './touch.js';
import { lockZoom, addFullscreenButton } from './skjerm.js';
import { robotNames, nameTag } from './navn.js';
import { Venn } from './venn.js';

await loadTuning();
const CHARS = (await (await fetch('content/characters.json', { cache: 'no-store' })).json()).karakterer;
const PORTRAITS = makePortraits(CHARS); // bilder av karakterene til lobbyen
const TOTAL_KARTS = 10, MAX_ROBOTS = 8; // aldri flere enn 8 roboter, og aldri flere enn 10 biler til sammen
const robotCount = (humans) => Math.min(MAX_ROBOTS, TOTAL_KARTS - Math.max(1, humans));
const SOLO = isTouchDevice(); // spillet kjøres rett på mobilen: én spiller, ingen tilkobling
const hexNum = (s) => parseInt(String(s).replace('#', ''), 16);
const css = (n) => '#' + n.toString(16).padStart(6, '0');

// innstillinger fra lobbyen (huskes til neste gang)
const gameSettings = Object.assign({ difficulty: 'lett', practice: false },
  JSON.parse(localStorage.getItem('skodjeKart.settings') || '{}'));
// Lett er standard. Eldre lagringer har «middels» uten at noen valgte det, så de nullstilles én gang
if (!DIFFICULTY[gameSettings.difficulty] || !gameSettings.lettStandard) gameSettings.difficulty = 'lett';
gameSettings.lettStandard = true;
const saveSettings = () => localStorage.setItem('skodjeKart.settings', JSON.stringify(gameSettings));
// karaktervalg per spiller (id -> indeks i CHARS)
const charChoice = new Map();
let secretsRef = null; // settes når de skjulte funnene er lastet

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd3f0);
scene.fog = new THREE.Fog(0x9fd3f0, 300, 1700);
scene.add(new THREE.HemisphereLight(0xdff3ff, 0x6b8e4e, 1.6));
const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
sun.position.set(-200, 300, 120); scene.add(sun);

// banen: fra adressen (?bane=berg), ellers det som ble valgt i lobbyen sist
const BANER = (await (await fetch('content/baner.json', { cache: 'no-store' })).json()).baner;
const urlBane = new URLSearchParams(location.search).get('bane');
const BANE = BANER.find((b) => b.id === urlBane) || BANER.find((b) => b.id === gameSettings.baneValg) || BANER[0]; // den første i baner.json er standard
const world = await loadWorld(scene, BANE);
const { track } = world;
track.collider = world.collider;

const $ = (id) => document.getElementById(id);

// ---------------- spillere ----------------
// PC-spillere (tastatur/håndkontroll) legges til i lobbyen. Mobiler kobler seg til via romkoden.
// Hver spiller i løpet: { kart, cam, input, label, color, hud, slot, kind }
let players = [];
let karts = [];     // alle biler i løpet (spillere + datastyrte)
let ais = [];       // [{ kart, ai }]
let mode = 'lobby'; // 'lobby' | 'race'
let paused = false;  // hele løpet står stille (pausetegnet)
let touchCtl = null, pauseMusic = false;
let race = null;
let vennLop = null, ghost = null; // løp mot en venn på en annen skjerm, og vennens bil
let raceQr = null, tutorialRef = null; // QR-koden for rommet, når den er klar
let locals = [];    // [{ id, kind: 'keyboard'|'gamepad', input }]
let localSeq = 0;

const host = new Host({
  onStatus: (what, info) => lobby.setStatus(what, info),
  onJoin: (slot, input) => { input.T = T; lobby.refresh(); updateRaceQr(); },
  onLeave: () => { lobby.refresh(); updateRaceQr(); },
  onStart: () => startPressed(),
  onChar: (slot, d) => { if (mode === 'lobby') changeChar('phone' + slot, d); },
  onPause: (on) => { if (mode === 'race') setPaused(on); },
  onLobby: () => { if (mode === 'race') toLobby(); },
  offline: SOLO,
});
host.capacity = () => MAX_PLAYERS - locals.length;

/** Hvem er med? Mobiler beholder fargen sin, PC-spillere får de ledige fargene. */
function roster() {
  const list = [];
  host.slots.forEach((s, i) => {
    if (s) list.push({ kind: 'phone', id: 'phone' + i, slot: i, input: s.input, label: s.name || `Spiller ${i + 1}`, color: PLAYER_COLORS[i], connected: s.input.connected });
  });
  const used = new Set(list.map((p) => p.color));
  const kbCount = locals.filter((l) => l.kind === 'keyboard').length;
  let kbNo = 0;
  for (const l of locals) {
    const color = PLAYER_COLORS.find((c) => !used.has(c)); used.add(color);
    let what, keys, nameKey;
    if (l.kind === 'keyboard') {
      kbNo++;
      l.input.setScheme(kbCount === 1 ? 'solo' : kbNo === 1 ? 'wasd' : 'arrows');
      what = kbCount === 1 ? 'Tastatur' : `Tastatur ${kbNo}`; nameKey = 'tastatur' + kbNo;
      keys = kbCount === 1 ? 'piltaster / A-D · Mellomrom = drift' : kbNo === 1 ? 'A/D · Mellomrom = drift' : 'piltaster · høyre Shift = drift';
    } else if (l.kind === 'touch') {
      what = 'Denne mobilen'; nameKey = 'mobil'; keys = 'glidebryter · Gass · Brems · Angrep';
    } else {
      what = `Håndkontroll ${l.input.index + 1}`; nameKey = 'pad' + l.input.index; keys = 'spak · RB/A = drift';
    }
    const name = (gameSettings.navn?.[nameKey] || '').trim();
    list.push({ ...l, label: name || `Spiller ${list.length + 1}`, name, nameKey, what, keys, color, slot: PLAYER_COLORS.indexOf(color) });
  }
  const out = list.slice(0, MAX_PLAYERS);
  // karakter: hver spiller får sin egen (første ledige) hvis de ikke har valgt
  const taken = new Set();
  for (const p of out) if (charChoice.has(p.id)) taken.add(charChoice.get(p.id));
  for (const p of out) {
    if (!charChoice.has(p.id)) {
      let c = 0; while (taken.has(c) && c < CHARS.length - 1) c++;
      charChoice.set(p.id, c); taken.add(c);
    }
    p.charIndex = charChoice.get(p.id); p.charName = `Figur ${p.charIndex + 1}`;
  }
  return out;
}

function changeChar(id, dir) {
  const cur = charChoice.get(id) ?? 0;
  charChoice.set(id, (cur + dir + CHARS.length) % CHARS.length);
  lobby.refresh(); sendHud(true);
}

function addLocal(kind, input) {
  if (SOLO && locals.length) return false;
  if (roster().length >= MAX_PLAYERS) return false;
  locals.push({ id: 'local' + (++localSeq), kind, input });
  lobby.refresh();
  return true;
}
function removeLocal(id) { locals = locals.filter((l) => l.id !== id); lobby.refresh(); }

const lobby = new Lobby($('lobby'), roster, {
  addKeyboard: () => { if (locals.filter((l) => l.kind === 'keyboard').length < 2) addLocal('keyboard', new KeyboardInput()); },
  remove: removeLocal,
  start: () => startPressed(true),
  setName: (key, name) => { gameSettings.navn = { ...gameSettings.navn, [key]: name.slice(0, 16) }; saveSettings(); },
  robots: () => robotCount(roster().length),
  changeChar,
  chars: () => CHARS.map((c, i) => ({ navn: c.navn, img: PORTRAITS[i], color: c.bilfarge })),
  pickChar: (i) => {
    // klikk på en karakter: gjelder spilleren på PC-en (eller den eneste spilleren)
    if (roster().length === 0) addLocal('keyboard', new KeyboardInput());
    const r = roster(), p = r.length === 1 ? r[0] : r.find((q) => q.kind !== 'phone') || r[0];
    charChoice.set(p.id, i); lobby.refresh(); sendHud(true);
  },
  setDifficulty: (d) => { gameSettings.difficulty = d; saveSettings(); lobby.refresh(); },
  setPractice: (v) => { gameSettings.practice = v; saveSettings(); lobby.refresh(); },
  baner: () => BANER, bane: () => BANE.id,
  // ny bane: husk valget og last spillet på nytt (mobilene kobler seg til igjen av seg selv)
  setBane: (id) => {
    if (id === BANE.id) return;
    gameSettings.baneValg = id; saveSettings();
    const u = new URL(location.href); u.searchParams.delete('bane'); location.href = u.href;
  },
  settings: () => gameSettings,
  help: () => tutorial.show(),
  fullscreen: () => toggleFullscreen(),
  friend: () => venn.show(),
  onQr: (svg, code) => { raceQr = { svg, code }; updateRaceQr(); tutorialRef?.refresh(); },
  secrets: () => (!secretsRef ? { count: 0, total: 0 } : { count: secretsRef.count, total: secretsRef.total, all: secretsRef.allFound }),
  showReward: () => showReward(),
  resetSecrets: () => { if (confirm('Vil du gjemme alle funnene igjen?')) { secrets.reset(); lobby.refresh(); } },
});
/** Spilleren på denne skjermen (når man spiller med en venn). */
function localPlayer() {
  if (!locals.length) addLocal('keyboard', new KeyboardInput());
  const r = roster(); return r.find((p) => p.kind !== 'phone') || r[0];
}
const venn = new Venn($('venn'), {
  bane: BANE, chars: CHARS.length, img: (i) => PORTRAITS[i],
  me: () => { const p = localPlayer(); return { name: p.name ?? p.label, char: p.charIndex }; },
  setName: (s) => { lobby.actions.setName(localPlayer().nameKey, s); lobby.refresh(); },
  changeChar: (d) => changeChar(localPlayer().id, d),
  onStart: (run) => startRace(run),
});
const results = new Results($('results'));
const PLACES_CFG = await (await fetch('content/places.json', { cache: 'no-store' })).json();
const places = new Places(scene, world, PLACES_CFG, CHARS);
// gjerder der bilene stoppes, og kuer på jordene bak
const fences = buildFences(scene, world, places);
const cows = buildCows(scene, world);
const items = new ItemSystem(scene, track, world);
const [SIGNS_CFG, SECRETS_CFG] = await Promise.all(['signs', 'secrets'].map((n) => fetch(`content/${n}.json`, { cache: 'no-store' }).then((r) => r.json())));
const signs = new PhotoSigns(scene, world, SIGNS_CFG);
const secrets = new Secrets(scene, world, SECRETS_CFG, places);
secretsRef = secrets; lobby.refresh();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
secrets.onFound = (kart, f, count, total) => {
  const p = players.find((q) => q.kart === kart); if (!p) return;
  const el = p.hud.el.secret;
  el.innerHTML = `✨ ${esc(f.melding)}<small>Skjult funn ${count} av ${total}</small>`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(el._h); el._h = setTimeout(() => el.classList.remove('show'), 5000);
};
function showReward() {
  const b = SECRETS_CFG.belonning || {};
  $('reward').innerHTML = `<div class="rw-card"><h2>${esc(b.tittel || 'Du fant alle!')}</h2><p>${esc(b.tekst || '')}</p><button id="rw-ok">Så fint ⭐</button></div>`;
  $('reward').classList.remove('hidden');
  $('rw-ok').onclick = () => $('reward').classList.add('hidden');
}
secrets.onAll = showReward;
const tutorial = tutorialRef = new Tutorial($('tutorial'), { qr: () => raceQr?.svg, onPractice: () => { gameSettings.practice = true; saveSettings(); lobby.refresh(); if (mode === 'lobby') startRace(); } });
const ceremony = new Ceremony(scene, world, places, $('ceremony-cap'));
let music = null;
function updateMuteBtn() { $('mute').textContent = isMuted() ? '🔇' : '🔊'; }
$('mute').onclick = () => { setMuted(!isMuted()); updateMuteBtn(); $('mute').blur(); };
updateMuteBtn();
items.onHit = (kart, kind) => {
  if (!kart.isHuman) return;
  sfx('au', 0.6);
};

function buildPlayers() {
  for (const k of karts) { scene.remove(k.mesh); k.tag?.userData.free(); }
  for (const p of players) p.hud.remove();
  host.dropDisconnected();
  if (roster().length === 0) addLocal('keyboard', new KeyboardInput()); // ingen med? da kjører tastaturet
  const humans = vennLop ? [{ ...localPlayer(), color: venn.color }] : roster();
  const nAI = vennLop || gameSettings.practice ? 0 : robotCount(humans.length);
  const names = robotNames(nAI);
  const total = humans.length + nAI + (vennLop ? 1 : 0);
  // startoppstilling: to og to ved siden av hverandre. Datastyrte foran, spillerne bakerst.
  const grid = (g) => [(g % 2 ? 3 : -3), 6 + (g % 2) * 3 + Math.floor(g / 2) * 12];
  karts = []; ais = [];

  // datastyrte: karakterene ingen spillere har valgt først, så gjentas de
  const used = new Set(humans.map((p) => p.charIndex));
  // karakter 1 kjøres bare av en ekte spiller
  const pool = [...CHARS.keys()].filter((i) => i > 0 && !used.has(i));
  const all = [...CHARS.keys()].filter((i) => i > 0);
  for (let a = 0; a < nAI; a++) {
    const ci = a < pool.length ? pool[a] : all[(a - pool.length) % all.length];
    const ch = CHARS[ci];
    let color = hexNum(ch.bilfarge);
    if (a >= pool.length) color = (color ^ 0x335577) & 0xffffff; // gjentatt karakter: annen bilfarge
    const kart = new Kart({ color, character: ch });
    Object.assign(kart, { isHuman: false, name: names[a], character: ch, colorCss: css(color) });
    kart.tag = nameTag(names[a]); kart.mesh.add(kart.tag);
    const [side, back] = grid(a);
    kart.placeAt(track, 0, side, back);
    scene.add(kart.mesh);
    karts.push(kart);
    ais.push({ kart, ai: new AIDriver(kart, track, gameSettings.difficulty, a + 1) });
  }

  players = humans.map((p, i) => {
    const ch = CHARS[p.charIndex];
    const kart = new Kart({ color: p.color, character: ch });
    Object.assign(kart, { isHuman: true, name: p.label, character: ch, colorCss: css(p.color) });
    const [side, back] = grid(vennLop && venn.invited ? 1 : nAI + i);
    kart.placeAt(track, 0, side, back);
    scene.add(kart.mesh);
    karts.push(kart);
    const player = { ...p, kart, cam: new ChaseCamera(), hud: makeHud(esc(p.label), kart.colorCss, p.input.k?.help, total) };
    kart.onHit = () => { if (p.kind === 'phone') host.send(p.slot, { t: 'buzz', ms: 150 }); };
    return player;
  });
  ghost = null;
  if (vennLop) {
    const f = venn.friend, ch = CHARS[f.char];
    ghost = new Kart({ color: venn.friendColor, character: ch });
    Object.assign(ghost, { isHuman: true, ghost: true, name: f.name, character: ch, colorCss: css(venn.friendColor) });
    ghost.tag = nameTag(f.name); ghost.mesh.add(ghost.tag);
    const [side, back] = grid(venn.invited ? 0 : 1);
    ghost.placeAt(track, 0, side, back); ghost.mesh.position.copy(ghost.pos); ghost.mesh.rotation.y = ghost.heading;
    scene.add(ghost.mesh); karts.push(ghost);
  }
  layoutHuds();
}

/** Biler som kolliderer med hverandre dyttes fra hverandre. Den som gløder (nattverd) dytter de andre langt. */
function collideKarts() {
  const R = 2.3;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= R * R || d2 < 1e-6 || Math.abs(a.pos.y - b.pos.y) > 2) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, over = R - d;
      const ga = a.fx.glow > 0, gb = b.fx.glow > 0;
      const wa = ga && !gb ? 0 : gb && !ga ? 1 : 0.5;
      a.pos.x -= nx * over * wa; a.pos.z -= nz * over * wa;
      b.pos.x += nx * over * (1 - wa); b.pos.z += nz * over * (1 - wa);
      // fart langs kollisjonsretningen byttes (litt sprett)
      const va = a.vel.x * nx + a.vel.y * nz, vb = b.vel.x * nx + b.vel.y * nz;
      const rel = va - vb;
      if (rel > 0) {
        const imp = rel * 0.6;
        a.vel.x -= nx * imp * wa * 2; a.vel.y -= nz * imp * wa * 2;
        b.vel.x += nx * imp * (1 - wa) * 2; b.vel.y += nz * imp * (1 - wa) * 2;
      }
      // gløding: den andre blir kastet til siden
      if (ga !== gb) {
        const victim = ga ? b : a, s = ga ? 1 : -1;
        victim.vel.x += nx * s * 14; victim.vel.y += nz * s * 14;
        victim.spinOut(0.8);
      }
    }
  }
}

/** run = løp mot en venn (fra Venn), ellers vanlig løp. */
function startRace(run = null) {
  vennLop = run;
  for (const k of karts) k.clearLeftovers?.();
  buildPlayers();
  race = new Race(track, karts);
  if (vennLop) { const me = players[0].kart, g = ghost, rc = race; race.clock = () => venn.clock(); race.countdown = -venn.clock(); race.mayEnd = () => venn.mayEnd(rc, me, g); }
  venn.hide();
  items.start(karts, race, vennLop ? VENN_ITEMS : null);
  touchCtl?.setMode(!!vennLop); $('pause-pc').querySelector('b').textContent = vennLop ? 'Løpet går videre' : 'Pause';
  places.start(karts);
  results.hide(); ceremony.stop();
  signs.setLap(1);
  music?.stop(); music = backgroundMusic(0.18);
  mode = 'race'; setPaused(false);
  touchCtl?.setKayak(false); touchCtl?.show();
  lobby.hide();
  document.activeElement?.blur?.();
  $('hud').classList.remove('hidden');
  $('views').classList.remove('hidden'); $('minimap').classList.remove('hidden');
  const kb = players.filter((p) => p.kind === 'keyboard');
  $('help').classList.toggle('hidden', kb.length !== 1 || players.length !== 1);
  sendHud(true);
}

function toLobby() {
  if (vennLop) { venn.leave(race?.state === 'finished'); vennLop = null; $('venn-info').textContent = ''; }
  mode = 'lobby'; setPaused(false);
  touchCtl?.hide();
  results.hide(); ceremony.stop();
  music?.stop(); music = null; setEcho(false);
  signs.setLap(1);
  items.clear();
  for (const k of karts) k.clearLeftovers?.();
  lobby.show();
  if (venn.active) venn.show(); // klar for omkamp
  $('hud').classList.add('hidden');
  sendHud(true);
}

/** ask = startet på denne skjermen: mangler et navn, spør vi om det én gang før løpet starter. */
let askedName = false;
function startPressed(ask = false) {
  if (mode === 'lobby') {
    if (venn.open) return; // der startes løpet med egen knapp
    if (ask && !askedName) {
      if (roster().length === 0) addLocal('keyboard', new KeyboardInput());
      const p = roster().find((q) => q.nameKey && !q.name);
      if (p) { askedName = true; lobby.askName(p.nameKey); return; }
    }
    askedName = false;
    startRace();
  }
  else if (ceremony.active) endCeremony();
  else if (results.shown) toLobby();
}

// pause på PC: knappen øverst eller P. Bare mens løpet pågår (ikke på pallen eller i resultatlista)
function pausePc() {
  if (mode !== 'race' || ceremony.active || results.shown) return;
  setPaused(!paused);
}
for (const [id, fn] of [['pause-btn', pausePc], ['pc-fortsett', () => setPaused(false)], ['pc-lobby', () => toLobby()]]) {
  $(id).onclick = (e) => { e.currentTarget.blur(); fn(); }; // (blur: ellers trykker Mellomrom på knappen)
}

// ---------------- taster ----------------
const panel = buildPanel($('panel'));
// F = fullskjerm av/på
function toggleFullscreen() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
}
onKeyAction((code) => {
  if (code === 'KeyF') { toggleFullscreen(); return; }
  if (tutorial.key(code)) return;
  if (!$('reward').classList.contains('hidden') && (code === 'Enter' || code === 'Escape')) { $('reward').classList.add('hidden'); return; }
  if (code === 'KeyM') { setMuted(!isMuted()); updateMuteBtn(); }
  if (venn.open) return;
  if (code === 'KeyP') pausePc();
  if (code === 'KeyJ') panel.toggle(); // justeringspanelet (for testing)
  if (code === 'Enter' || code === 'NumpadEnter') startPressed(true);
  if (code === 'Escape' && mode === 'race') toLobby();
  if (code === 'KeyG') { settings.autoGas = !settings.autoGas; $('autogas').textContent = settings.autoGas ? 'på' : 'av'; }
  if (code === 'KeyK' && mode === 'lobby') lobby.actions.addKeyboard();
  if (mode === 'lobby' && ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(code)) {
    // velg karakter med tastaturet
    if (!locals.some((l) => l.kind === 'keyboard') && roster().length === 0) addLocal('keyboard', new KeyboardInput());
    const kbs = roster().filter((p) => p.kind === 'keyboard');
    const who = kbs.length === 1 ? kbs[0] : kbs.find((p) => (p.input.schemeName === 'arrows') === code.startsWith('Arrow'));
    if (who) changeChar(who.id, code === 'KeyA' || code === 'ArrowLeft' ? -1 : 1);
  }
  if (code === 'KeyR' && mode === 'race') {
    for (const p of players) if (p.kind === 'keyboard') { p.kart.placeAt(track, p.kart.trackIndex, 0, 0); p.cam.snap(); }
  }
});

// håndkontroller: A = bli med (i lobbyen), B = gå ut, Start = start løp, Back = tilbake på veien
function pollPads() {
  for (const { index, button } of padPresses()) {
    const joined = locals.find((l) => l.kind === 'gamepad' && l.input.index === index);
    if (mode === 'lobby') {
      if (button === PAD.START && (joined || roster().length)) startPressed();
      else if (button === PAD.A && !joined) addLocal('gamepad', new GamepadInput(index));
      else if (button === PAD.B && joined) removeLocal(joined.id);
      else if ((button === PAD.LEFT || button === PAD.RIGHT) && joined) changeChar(joined.id, button === PAD.LEFT ? -1 : 1);
    } else {
      if (button === PAD.START) startPressed();
      if (button === PAD.BACK && joined) {
        const p = players.find((q) => q.input === joined.input);
        if (p) { p.kart.placeAt(track, p.kart.trackIndex, 0, 0); p.cam.snap(); }
      }
    }
  }
}

// ---------------- HUD per spiller ----------------
function makeHud(label, color, keysHelp, total) {
  const d = document.createElement('div');
  d.className = 'phud';
  d.innerHTML = `
    <div class="p-name"><i style="background:${color}"></i>${label}</div>
    <div class="p-race"><b class="p-lap">Runde 1/1</b><span class="p-time">0:00.00</span><small class="p-laps"></small></div>
    <div class="p-speed"><b class="p-kmh">0</b><small>km/t</small></div>
    <div class="p-drift"><div class="p-drift-bar"></div></div>
    ${total > 1 ? '<div class="p-place"></div>' : ''}
    <div class="p-item"><b class="p-icon"></b><span class="p-iname"></span><small class="p-uses"></small></div>
    <div class="p-grey"><div class="p-slider"><span>Metning</span><i></i></div></div>
    <div class="p-caf">KOFFEINSJOKK!</div>
    <div class="p-secret"></div>
    <div class="p-wrong">Feil vei!</div>
    <div class="p-kajakk">🛶 PADLE! <span></span></div>
    <div class="p-angrip"></div>
    <div class="p-slutt"></div>
    <div class="p-finish"><b>MÅL!</b><span class="p-ftime"></span></div>
    ${keysHelp ? `<div class="p-keys">${keysHelp}</div>` : ''}`;
  $('views').append(d);
  const q = (c) => d.querySelector(c);
  d.el = { lap: q('.p-lap'), time: q('.p-time'), laps: q('.p-laps'), kmh: q('.p-kmh'), drift: q('.p-drift-bar'), wrong: q('.p-wrong'), kajakk: q('.p-kajakk'), padle: q('.p-kajakk span'), angrip: q('.p-angrip'), slutt: q('.p-slutt'), finish: q('.p-finish'), ftime: q('.p-ftime'), place: q('.p-place'),
    item: q('.p-item'), icon: q('.p-icon'), iname: q('.p-iname'), uses: q('.p-uses'), grey: q('.p-grey'), caf: q('.p-caf'), secret: q('.p-secret') };
  return d;
}

/** Ruter på skjermen: [x, y fra toppen, bredde, høyde] i prosent. */
function rects(n) {
  if (n <= 1) return [[0, 0, 100, 100]];
  if (n === 2) return [[0, 0, 100, 50], [0, 50, 100, 50]];
  return [[0, 0, 50, 50], [50, 0, 50, 50], [0, 50, 50, 50], [50, 50, 50, 50]];
}

function layoutHuds() {
  const r = rects(players.length);
  players.forEach((p, i) => {
    const [x, y, w, h] = r[i];
    Object.assign(p.hud.style, { left: x + '%', top: y + '%', width: w + '%', height: h + '%' });
    p.hud.classList.toggle('compact', players.length > 1);
  });
  const mm = $('minimap');
  mm.className = players.length === 3 ? 'mm-big' : players.length >= 2 ? 'mm-center' : '';
  $('hud-title').classList.toggle('hidden', players.length > 1);
  updateRaceQr();
}

/** QR-koden ved kartet på PC-skjermen: flere kan bli med i neste løp. Skjules når alle plassene er tatt. */
function updateRaceQr() {
  const el = $('race-qr');
  el.className = !raceQr || SOLO || vennLop || roster().length >= MAX_PLAYERS ? 'hidden' : `n${players.length}`;
  if (raceQr && el._k !== raceQr.code) { el._k = raceQr.code; el.innerHTML = `<div>${raceQr.svg}</div><b>Bli med!</b><span>${raceQr.code}</span>`; }
}

/** Hvordan denne spilleren padler. */
const padleTekst = (p) => p.kind === 'keyboard' ? ({ wasd: 'Trykk A og D annenhver gang', arrows: 'Trykk ← og → annenhver gang' }[p.input.schemeName] || 'Trykk ← og → (eller A og D) annenhver gang')
  : p.kind === 'gamepad' ? 'Trykk LT og RT annenhver gang' : p.kind === 'phone' ? 'Trykk annenhver gang på mobilen' : 'annenhver';
/** Teksten som blinker når man har plukket opp noe fra en boks. */
const angripTekst = (p) => p.kind === 'keyboard' ? (p.input.schemeName === 'arrows' ? 'Klikk punktum (.)' : 'Klikk E') : p.kind === 'gamepad' ? 'Trykk X' : vennLop ? 'BOOST!' : 'ANGRIP!';
/** Blinker i fem sekunder etter at gjenstanden er klar, eller til den brukes. */
function angripHint(k, r) {
  if (!k.item || k.roll > 0 || k.inWater) { k.hintFrom = null; return false; }
  if (k.hintFrom == null) { k.hintFrom = race.time; k.hintUses = k.item.uses; }
  return !r.finished && race.state === 'racing' && k.item.uses === k.hintUses && race.time - k.hintFrom < 5;
}

function updateHud() {
  for (const p of players) {
    const k = p.kart, r = race.info.get(k), e = p.hud.el;
    e.kmh.textContent = Math.round(Math.abs(k.speed) * 3.6);
    const charge = k.drifting ? Math.min(1, k.driftTime / T.drift.turbo_tid_2) : 0;
    e.drift.style.width = `${charge * 100}%`;
    e.drift.style.background = k.driftLevel === 2 ? '#fb923c' : '#60a5fa';
    e.lap.textContent = `Runde ${Math.min(r.lap, race.laps)}/${race.laps}`;
    e.time.textContent = fmtTime(r.finished ? r.finishTime : race.time);
    e.laps.innerHTML = r.lapTimes.map((t, i) => `R${i + 1}: ${fmtTime(t)}`).join('<br>');
    e.wrong.classList.toggle('show', r.wrongWay > 1);
    // kajakk: vis padlebeskjeden de første sekundene i vannet
    if (k.inWater) k.waterT = (k.waterT || 0) + 1 / 60; else k.waterT = 0;
    if (p.kind === 'touch') touchCtl.setKayak(k.inWater && !r.finished, true); // to store padleknapper
    if (k.inWater) e.padle.textContent = padleTekst(p);
    // vises de første sekundene, og så lenge man ikke har kommet i gang
    e.kajakk.classList.toggle('show', k.inWater && !r.finished && (k.waterT < 4 || k.speed < 3) && race.state !== 'countdown');
    p.angrip = angripHint(k, r);
    if (p.angrip) e.angrip.textContent = angripTekst(p);
    e.angrip.classList.toggle('show', p.angrip);
    if (p.kind === 'touch') touchCtl.setHint(p.angrip);
    e.finish.classList.toggle('show', r.finished);
    p.hud.classList.toggle('klar', race.state === 'countdown'); // stort navn til løpet starter
    e.slutt.textContent = race.lastCall && !r.finished && race.state === 'racing' ? `Løpet slutter om ${Math.max(1, Math.ceil(race.endTimer))}` : '';
    if (r.finished) e.ftime.textContent = fmtTime(r.finishTime);
    updateItemHud(k, e);
    if (e.place && race.state !== 'countdown') {
      const txt = `${r.place}.<small>/${karts.length}</small>`;
      if (e.place._t !== txt) { e.place.innerHTML = txt; e.place._t = txt; }
    }
  }
  const cd = race.countdownText();
  $('countdown').textContent = cd ?? '';
  $('countdown').classList.toggle('go', cd === 'KJØR!');
  if (race.state === 'finished' && !results.shown && !ceremony.active) {
    // premieseremoni først, så resultatlista
    music?.stop(); music = null;
    ceremony.start(race.results());
    touchCtl?.hide(); // styreknappene skal ikke ligge oppå pallen og resultatlista
    $('views').classList.add('hidden'); $('minimap').classList.add('hidden'); $('help').classList.add('hidden');
  }
  if (ceremony.done) endCeremony();
  // meldingene på bildeskiltene følger den beste spilleren
  signs.setLap(Math.min(race.laps, Math.max(...players.map((p) => race.info.get(p.kart).lap))));
  // datastyrte biler tegnes først, spillerne oppå
  minimap.draw([...ais.map((a) => a.kart), ...(ghost ? [ghost] : []), ...players.map((p) => p.kart)]);
}

const ITEM_IDS = Object.keys(ITEMS), VENN_ITEMS = ['flatwhite', 'storm']; // med en venn: bare det som hjelper en selv
function updateItemHud(k, e) {
  let icon = '', name = '', uses = '';
  const ids = vennLop ? VENN_ITEMS : ITEM_IDS;
  if (k.roll > 0) { icon = ITEMS[ids[Math.floor(performance.now() / 80) % ids.length]].ikon; name = '…'; }
  else if (k.eat > 0 || k.fx.glow > 0) { icon = NATTVERD.ikon; name = k.eat > 0 ? 'Nattverd' : 'Du gløder ✨'; }
  else if (k.item) {
    const it = ITEMS[k.item.id]; icon = it.ikon; name = it.navn.replace(' ×3', '');
    if (k.item.id === 'storm') uses = '▮'.repeat(k.item.uses) + '▯'.repeat(5 - k.item.uses) + ` ${k.item.uses * 20} %`;
    else if (k.item.id === 'flatwhite') uses = '☕'.repeat(k.item.uses);
  }
  const key = icon + name + uses;
  if (e.item._k !== key) { e.icon.innerHTML = icon; /* faste ikoner fra items.js */ e.iname.textContent = name; e.uses.textContent = uses; e.item._k = key; }
  e.item.classList.toggle('empty', !icon);
  e.item.classList.toggle('rolling', k.roll > 0);
  e.item.classList.toggle('glow', k.fx.glow > 0 || k.eat > 0);
  // metningsglidebryteren: farger forsvinner fra skjermen
  const grey = k.fx.grey;
  e.grey.classList.toggle('show', grey > 0);
  if (grey > 0) e.grey.style.opacity = Math.min(1, grey / 0.6);
  e.caf.classList.toggle('show', k.fx.caffeine > 0);
}

function endCeremony() {
  ceremony.stop();
  $('views').classList.remove('hidden'); $('minimap').classList.remove('hidden');
  results.show(race.results()); results.shown = true;
}

// send runde-info til mobilene (et par ganger i sekundet)
let hudTimer = 0, lastState = '', lastWet = '';
function sendHud(force) {
  const state = mode === 'lobby' ? 'lobby' : race.state;
  // mobilene må få vite med en gang når bilen blir kajakk (andre knapper), og når Angrep skal blinke
  const wet = players.map((p) => (mode === 'race' ? (p.kart.inWater ? 1 : 0) + (p.angrip ? 2 : 0) : 0)).join('');
  if (!force && state === lastState && wet === lastWet && hudTimer > 0) return;
  lastState = state; lastWet = wet; hudTimer = 0.5;
  host.slots.forEach((s, i) => {
    if (!s) return;
    const p = players.find((q) => q.slot === i && q.input === s.input);
    const lap = p && race ? Math.min(race.info.get(p.kart).lap, race.laps) : 0;
    const place = p && race ? race.info.get(p.kart).place : 0;
    const kajakk = !!(p && mode === 'race' && p.kart.inWater);
    host.send(i, { t: 'hud', state: p || mode === 'lobby' ? state : 'lobby', lap, laps: race?.laps ?? 1, place, char: `Figur ${(charChoice.get('phone' + i) ?? 0) + 1}`, kajakk, angrip: !!(p?.angrip && mode === 'race'), paused });
  });
}

const minimap = new Minimap($('minimap'), track, world.landmarks);

// ---------------- tegning ----------------
function resize() { renderer.setSize(innerWidth, innerHeight, false); }
addEventListener('resize', resize); resize();

const lobbyCam = new THREE.PerspectiveCamera(50, 1, 1, 4000);
let lobbyT = 0;

function render(dt) {
  const w = innerWidth, h = innerHeight;
  renderer.setScissorTest(true);
  if (mode === 'lobby') {
    // sakte flytur rundt Skodje bak lobbyen
    lobbyT += dt * 0.03;
    const c = track.samples[Math.floor(track.count * 0.4)];
    lobbyCam.position.set(c.x + Math.cos(lobbyT) * 420, 220, c.z + Math.sin(lobbyT) * 420);
    lobbyCam.lookAt(c.x, 20, c.z);
    lobbyCam.aspect = w / h; lobbyCam.updateProjectionMatrix();
    renderer.setViewport(0, 0, w, h); renderer.setScissor(0, 0, w, h);
    renderer.render(scene, lobbyCam);
    return;
  }
  if (ceremony.active) {
    renderer.setViewport(0, 0, w, h); renderer.setScissor(0, 0, w, h);
    renderer.render(scene, ceremony.camera);
    return;
  }
  const r = rects(players.length);
  renderer.setClearColor(0x0f172a); renderer.setViewport(0, 0, w, h); renderer.setScissor(0, 0, w, h); renderer.clear();
  players.forEach((p, i) => {
    const [px, py, pw, ph] = r[i];
    const x = Math.round(px / 100 * w), vw = Math.round(pw / 100 * w), vh = Math.round(ph / 100 * h);
    const y = h - Math.round(py / 100 * h) - vh; // WebGL teller nedenfra
    const gap = players.length > 1 ? 2 : 0;
    renderer.setViewport(x + gap, y + gap, vw - 2 * gap, vh - 2 * gap);
    renderer.setScissor(x + gap, y + gap, vw - 2 * gap, vh - 2 * gap);
    p.cam.camera.aspect = vw / vh;
    renderer.render(scene, p.cam.camera);
  });
}

const inputs = new Map();
function physicsStep() {
  inputs.clear();
  for (const p of players) { const inp = p.input.read(); inputs.set(p.kart, inp); p.kart.update(STEP, inp, track, T); }
  if (ais.length) {
    const best = Math.max(...players.map((p) => race.progress(p.kart)));
    for (const { kart, ai } of ais) { ai.think(STEP, race.progress(kart) - best); kart.update(STEP, ai.read(), track, T); }
  }
  if (!vennLop) collideKarts(); // en venn kan man kjøre rett gjennom
  places.step(STEP, items.own);
  if (race.state === 'racing') items.update(STEP, inputs);
  race.update(STEP);
  driveHelp();
}

// Styrehjelp: kommer en spiller ikke nærmere mål på 3,5 sekunder (står fast, kjører feil vei,
// har havnet utenfor veien), settes bilen midt i veibanen igjen, med fronten riktig vei.
const HELP_TIME = 3.5;   // sekunder uten fremgang før hjelpen slår inn
const HELP_GAIN = 2;     // så mange meter fremover må man komme for at det teller som fremgang
function driveHelp() {
  for (const p of players) {
    const k = p.kart, r = race.info.get(k);
    if (race.state !== 'racing' || !r || r.finished || k.frozen) { p.helpT = 0; p.helpBest = -Infinity; continue; }
    const prog = race.progress(k);
    if (p.helpBest === undefined || prog > p.helpBest + HELP_GAIN || !isFinite(p.helpBest)) { p.helpBest = prog; p.helpT = 0; continue; }
    p.helpT += STEP;
    if (p.helpT >= HELP_TIME) {
      k.placeAt(track, k.trackIndex, 0, 0); p.cam.snap();
      p.helpT = 0; p.helpBest = race.progress(k);
    }
  }
}

// Fast fysikk-takt (120 ganger i sekundet) så kjørefølelsen er lik på alle maskiner
const STEP = 1 / 120;
let acc = 0, last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  pollPads();
  if (mode === 'race' && paused && !vennLop) {
    // pause: alt står stille, bare bildet tegnes
  } else if (mode === 'race') {
    acc += dt;
    while (acc >= STEP) {
      physicsStep();
      acc -= STEP;
    }
    for (const p of players) {
      p.cam.update(dt, p.kart, T, track);
      // koffeinsjokk: skjermen rister
      if (p.kart.fx.caffeine > 0) { const c = p.cam.camera, a = 0.035; c.rotateZ((Math.random() - 0.5) * a); c.rotateX((Math.random() - 0.5) * a * 0.6); }
    }
    if (vennLop) { venn.frame(dt, race, players[0].kart, ghost, track, T); $('venn-info').textContent = race.state === 'finished' ? '' : venn.info || ''; }
    items.animate(dt);
    places.update(dt, karts, race, true);
    secrets.check(items.own); secrets.animate(dt); cows.animate(dt);
    ceremony.update(dt, innerWidth / innerHeight);
    updateHud();
    hudTimer -= dt; sendHud(false);
  } else {
    places.update(dt, null, null, false);
    secrets.animate(dt); cows.animate(dt);
    hudTimer -= dt; sendHud(false);
  }
  render(dt);
  requestAnimationFrame(frame);
}
// ---------------- spill rett på mobilen ----------------
// På mobil/nettbrett er denne skjermen selv en spiller, med knapper på skjermen.
/** Pause for hele løpet (fra pausetegnet på denne mobilen eller på en mobilkontroll). */
function setPaused(on) {
  if (on === paused) return;
  paused = on;
  if (vennLop) { /* mot en venn går løpet videre, bare menyen vises */ }
  else if (on) { pauseMusic = !!music; music?.stop(); music = null; }
  else if (pauseMusic && mode === 'race' && race?.state !== 'finished') { music = backgroundMusic(0.18); pauseMusic = false; }
  touchCtl?.setPaused(on);
  $('pause-pc').classList.toggle('hidden', !on);
  sendHud(true);
}
addFullscreenButton();
if (!isTouchDevice()) document.body.classList.add('pc');
else {
  lockZoom();
  const ti = new TouchInput();
  touchCtl = new TouchControls(ti, {
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    toLobby: () => toLobby(),
  });
  addLocal('touch', ti);
  // under seremonien: trykk på skjermen for å gå videre til resultatlista (den har egen knapp til lobbyen).
  // Trykket må ha startet under seremonien, så den ikke hoppes over når man slipper gassen i mål.
  let tapped = false;
  addEventListener('pointerdown', (e) => { tapped = ceremony.active && !e.target.closest('button, #fs-help'); });
  addEventListener('pointerup', () => { if (tapped && mode === 'race' && ceremony.active) endCeremony(); tapped = false; });
  $('results').addEventListener('click', (e) => { if (e.target.closest('#rs-lobby')) toLobby(); });
}

$('loading').classList.add('done');
toLobby();
if (tutorial.firstTime && !venn.active) tutorial.show();
requestAnimationFrame(frame);

// for testing fra konsollen
window.__game = { renderer, physicsStep, get players() { return players; }, get locals() { return locals; }, lobby, track, T, scene, world, get race() { return race; }, get karts() { return karts; }, get ais() { return ais; }, results, venn, get ghost() { return ghost; }, gameSettings, items, places, signs, secrets, fences, cows, tutorial, ceremony, host, fastForward: (sec) => { for (let i = 0; i < sec / STEP && race.state !== 'finished'; i++) physicsStep(); }, startRace, toLobby, get mode() { return mode; } };
