// Mobilkontrolleren (mobilen som ratt for PC-skjermen). Samme knapper som når spillet kjøres på mobilen:
// venstre tommel = glidebryter (tilbake til midten når du slipper), høyre tommel i DS-stil: Gass, Brems og Angrep.
// Pausetegnet øverst i midten setter hele løpet på pause.
import { PREFIX } from './net.js';
import { TouchInput, TouchControls } from './touch.js';
import { lockZoom, addFullscreenButton, enterFullscreen } from './skjerm.js';

lockZoom();
addFullscreenButton();

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('skodjeKart.ctl.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('skodjeKart.ctl.' + k, JSON.stringify(v)),
};

// fast id for denne mobilen, så den får samme plass igjen hvis den mister kontakten
let cid = params.get('cid') || store.get('cid', null); // ?cid= brukes bare til testing
if (!cid) { cid = Math.random().toString(36).slice(2, 10); store.set('cid', cid); }

$('code').value = (params.get('rom') || store.get('code', '')).toUpperCase();
$('name').value = store.get('name', '');

const ti = new TouchInput();   // glidebryter og knapper
const state = { pl: 0, pr: 0 };  // padletak til sammen (kajakk), venstre og høyre
let paused = false;

// ---------------- tilkobling ----------------
let peer = null, conn = null, retry = 0, joined = false, slot = -1;

function toast(text, ms = 1800) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}

function connect() {
  const code = $('code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { $('join-msg').textContent = 'Romkoden er fire bokstaver (står på PC-skjermen).'; return; }
  store.set('code', code); store.set('name', $('name').value.trim());
  if (!retry) $('join-msg').textContent = 'Kobler til …';
  if (!peer || peer.destroyed) {
    peer = new window.Peer({ debug: 1 });
    peer.on('open', () => openConn(code));
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') { setStatus('Fant ikke rommet ' + code + '. Er spillet åpent på PC-en?'); }
      else setStatus('Nettverksfeil: ' + e.type);
      scheduleRetry();
    });
    peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
  } else openConn(code);
}

function openConn(code) {
  conn = peer.connect(PREFIX + code, { reliable: false, serialization: 'json' });
  conn.on('open', () => { retry = 0; conn.send({ t: 'hello', cid, name: store.get('name', '') }); });
  conn.on('data', onMessage);
  conn.on('close', () => { setStatus('Mistet kontakten …'); $('dot').style.background = '#64748b'; scheduleRetry(); });
}

function scheduleRetry() {
  if (!joined) return;
  clearTimeout(scheduleRetry.h);
  scheduleRetry.h = setTimeout(() => { if (!conn || !conn.open) connect(); }, Math.min(5000, 800 * ++retry));
}

function setStatus(text) {
  if (slot >= 0) $('who').textContent = text; // før man er med, står meldingen under «Bli med»-knappen
  else $('join-msg').textContent = text;
}

function onMessage(msg) {
  if (msg.t === 'welcome') {
    slot = msg.slot;
    $('dot').style.background = '#' + msg.color.toString(16).padStart(6, '0');
    $('who').textContent = `Spiller ${slot + 1}`;
    showPad();
  } else if (msg.t === 'full') {
    setStatus('Rommet er fullt (4 spillere).');
  } else if (msg.t === 'hud') {
    $('start').classList.toggle('hidden', !(msg.state === 'lobby' || msg.state === 'finished'));
    $('charpick').classList.toggle('hidden', msg.state !== 'lobby');
    if (msg.char) $('char-name').textContent = msg.char;
    $('place').textContent = msg.state === 'racing' && msg.place ? msg.place + '.' : '';
    setKayak(!!msg.kajakk);
    controls.setHint(!!msg.angrip); $('angrip').classList.toggle('hidden', !msg.angrip);
    if (!!msg.paused !== paused) { paused = !!msg.paused; controls.setPaused(paused); }
    $('race-info').textContent = msg.state === 'racing' ? `Runde ${msg.lap}/${msg.laps}` :
      msg.state === 'countdown' ? 'Gjør deg klar!' : msg.state === 'finished' ? 'I mål!' : 'Venter på start';
  } else if (msg.t === 'kajakk') {
    setKayak(!!msg.on);
  } else if (msg.t === 'buzz' && navigator.vibrate) {
    navigator.vibrate(msg.ms || 60);
  }
}

function send() {
  if (!conn || !conn.open) return;
  const r = ti.read();
  conn.send({ t: 'in', m: 'touch', v: +r.steer.toFixed(3), g: r.throttle, d: 0, b: r.brake ? 1 : 0, i: r.item ? 1 : 0, pl: state.pl, pr: state.pr });
}

// ---------------- kajakk ----------------
let inKayak = false;
function setKayak(on) {
  if (on === inKayak) return;
  inKayak = on;
  $('kayak').classList.toggle('hidden', !on);
  controls.setKayak(on);
  if (on) { navigator.vibrate?.([40, 40, 40]); toast('🛶 Kajakk! Padle annenhver gang', 2200); }
}
for (const [id, key] of [['pad-l', 'pl'], ['pad-r', 'pr']]) {
  const el = $(id);
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); state[key]++; el.classList.add('down'); navigator.vibrate?.(12); send();
  });
  const up = () => el.classList.remove('down');
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up);
}
setInterval(send, 33); // ca 30 ganger i sekundet

// ---------------- skjermer ----------------
async function joinClicked() {
  if (!$('name').value.trim()) { $('join-msg').textContent = 'Skriv navnet ditt først.'; $('name').focus(); return; }
  joined = false; retry = 0;
  enterFullscreen(); // ikke vent på svaret, så «Bli med» aldri henger
  try { await navigator.wakeLock?.request('screen'); } catch { /* ok */ }
  joined = true;
  connect();
}
$('join-btn').addEventListener('click', joinClicked);

function showPad() {
  $('join').classList.add('hidden'); $('pad').classList.remove('hidden'); document.body.classList.add('playing');
  controls.show();
}

// glidebryter, A/B/X og pause (samme som når spillet kjøres på mobilen)
const sendMsg = (m) => conn?.open && conn.send(m);
const controls = new TouchControls(ti, {
  pause: () => sendMsg({ t: 'pause', on: true }),
  resume: () => sendMsg({ t: 'pause', on: false }),
  toLobby: () => sendMsg({ t: 'lobby' }),
});

$('char-prev').addEventListener('click', () => conn?.open && conn.send({ t: 'char', d: -1 }));
$('char-next').addEventListener('click', () => conn?.open && conn.send({ t: 'char', d: 1 }));
$('start').addEventListener('click', () => conn?.open && conn.send({ t: 'start' }));
addEventListener('contextmenu', (e) => e.preventDefault());

// ferdig utfylt romkode fra QR-koden: rett til «Bli med»
if (params.get('rom')) $('join-btn').focus();
// «Spill på mobilen»: navnet følger med til lobbyen der
$('solo').addEventListener('click', () => {
  const name = $('name').value.trim(); if (!name) return;
  const s = JSON.parse(localStorage.getItem('skodjeKart.settings') || '{}');
  localStorage.setItem('skodjeKart.settings', JSON.stringify({ ...s, navn: { ...s.navn, mobil: name } }));
});
