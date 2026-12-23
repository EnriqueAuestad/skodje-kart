// Animert forklaring på flerspiller: vises oppå lobbyen, både på PC og mobil.
import { MAX_PLAYERS } from './net.js';

const STEG_FELLES = ['Åpne spillet på en <b>PC</b>, gjerne koblet til TV', 'Alle skanner samme <b>QR-kode</b> med mobilen', 'Skriv navn og trykk <b>«Bli med!»</b>', 'Trykk <b>«Start løp»</b> når alle er med', 'Hold mobilen <b>på tvers</b> og bruk den som ratt'];
const DEFS = `<defs><g id="mpa-bil"><rect x="-20" y="-4" width="40" height="12" rx="5"/><circle cx="0" cy="-10" r="7" fill="#fbbf24"/><circle cx="-13" cy="9" r="6" fill="#1f2937"/><circle cx="13" cy="9" r="6" fill="#1f2937"/></g>
  <g id="mpa-land"><path d="M0 60L45 25l40 35 45-42 75 42v110H0z" fill="#7c93a8"/><path d="M0 60h205v110H0z" fill="#4d9a51"/><path d="M92 60h21l62 110H30z" fill="#6b7280"/></g>
  <g id="mpa-qr" fill="#111827"><path d="M0 0h20v20H0zM40 0h20v20H40zM0 40h20v20H0z"/><path d="M5 5h10v10H5zM45 5h10v10H45zM5 45h10v10H5z" fill="#fff"/><path d="M8 8h4v4H8zM48 8h4v4h-4zM8 48h4v4H8zM26 2h6v10h-6zM24 18h10v6H24zM2 26h8v6H2zM16 28h12v6H16zM34 30h8v8h-8zM48 26h10v6H48zM26 42h8v14h-8zM40 44h8v6h-8zM52 40h6v10h-6zM42 54h14v5H42z"/></g></defs>`;
const medspillere = '<rect x="135" y="80" width="200" height="34" rx="8" fill="#dc2626"/><text x="150" y="102" font-size="16" fill="#fff">Kari er med</text><rect x="135" y="122" width="200" height="34" rx="8" fill="#2563eb"/><text x="150" y="144" font-size="16" fill="#fff">Ola er med</text>';
const lobby = '<rect x="115" y="22" width="410" height="170" fill="#1e3a5f"/><text x="135" y="58" font-size="24" font-weight="700" fill="#fff">Skodje Kart</text>';
const mobil = (navn, x, farge) => `<g transform="translate(${x - 36} 186)"><g class="tlf"><rect width="72" height="134" rx="11" fill="#111827"/><rect x="5" y="7" width="62" height="120" rx="6" fill="#f8fafc"/>
  <g class="v a1"><rect x="5" y="7" width="62" height="120" rx="6" fill="#334155"/><rect x="13" y="42" width="46" height="46" fill="#fff"/><use href="#mpa-qr" transform="translate(16 45) scale(.66)"/></g>
  <g class="v a2"><rect x="11" y="36" width="50" height="24" rx="5" fill="#fff" stroke="#94a3b8"/><text x="36" y="53" text-anchor="middle" font-size="14" fill="#111827">${navn}</text><rect x="11" y="72" width="50" height="26" rx="6" fill="#16a34a"/><text x="36" y="89" text-anchor="middle" font-size="12" fill="#fff">Bli med!</text></g>
  <g class="v a3"><rect x="5" y="7" width="62" height="120" rx="6" fill="${farge}"/><path d="M22 66l10 11 19-24" fill="none" stroke="#fff" stroke-width="6"/></g>
  <g class="v a4"><rect x="5" y="7" width="62" height="120" rx="6" fill="${farge}"/><g transform="translate(36 67) rotate(90)"><rect x="-52" y="-9" width="46" height="18" rx="9" fill="#1f2937"/><g transform="translate(-29 0)"><circle class="kjor" r="11" fill="#fff"/></g><circle cx="34" cy="0" r="19" fill="#16a34a"/><text x="34" y="4" text-anchor="middle" font-size="12" fill="#fff">Gass</text></g></g></g></g>`;
const SCENE = `<svg class="mpa-scene" viewBox="0 0 640 330" aria-hidden="true">${DEFS}
  <rect y="282" width="640" height="48" fill="#b08968"/>
  <rect x="105" y="12" width="430" height="190" rx="10" fill="#1f2937"/><rect x="290" y="202" width="60" height="22" fill="#374151"/><rect x="240" y="222" width="160" height="8" rx="4" fill="#374151"/>
  <rect x="115" y="22" width="410" height="170" fill="#1e3a5f"/>
  <g class="v a0 a1 a2">${lobby}<rect x="425" y="40" width="80" height="80" rx="6" fill="#fff"/><use href="#mpa-qr" x="435" y="50"/><rect x="415" y="145" width="100" height="34" rx="9" fill="#16a34a"/><text x="465" y="167" text-anchor="middle" font-size="15" fill="#fff">Start løp</text></g>
  <g class="v a0"><text x="135" y="100" font-size="16" fill="#cbd5e1">Åpnet på en PC eller TV</text></g>
  <g class="v a1"><rect x="425" y="42" width="80" height="24" fill="#dc2626" opacity=".45" class="scan"/></g>
  <g class="v a2">${medspillere}</g>
  <g class="v a3">${lobby}${medspillere}<rect x="365" y="85" width="140" height="56" rx="12" fill="#16a34a"/><text x="435" y="112" text-anchor="middle" font-size="22" fill="#fff">Start løp</text><circle class="trykk" cx="435" cy="130" r="17" fill="#dc2626" fill-opacity=".4" stroke="#dc2626" stroke-width="3"/></g>
  <g class="v a4"><rect x="115" y="22" width="410" height="170" fill="#8ecae6"/><use href="#mpa-land" x="115" y="22"/><use href="#mpa-land" x="320" y="22"/><rect x="317" y="22" width="6" height="170" fill="#1f2937"/><g transform="translate(217 150)"><use class="kjor" href="#mpa-bil" fill="#dc2626"/></g><g transform="translate(422 150)"><use class="kjor" href="#mpa-bil" fill="#2563eb"/></g><text x="125" y="42" font-size="15" font-weight="700" fill="#111827">Kari</text><text x="333" y="42" font-size="15" font-weight="700" fill="#111827">Ola</text></g>
  ${mobil('Kari', 200, '#dc2626')}${mobil('Ola', 440, '#2563eb')}</svg>`;

/** solo = åpnet på mobil (ikke noe rom der). rom() gir { code, qr } når rommet er klart. */
export function showMultiplayerHelp({ solo, rom }) {
  if (document.getElementById('mp-help')) return;
  const d = document.createElement('div');
  const STEG = [...STEG_FELLES, solo ? '<b>Åpne adressen på PC-en</b>, så vises QR-koden der' : '<b>Skann koden nå</b>, og bli med!'];
  const adresse = location.host + location.pathname.replace(/[^/]*$/, '');
  d.id = 'mp-help';
  d.innerHTML = `<div class="mp-card" role="dialog" aria-label="Slik spiller dere sammen">
    <h2>👥 Slik spiller dere sammen</h2>
    <div class="mpa"><div class="mpa-bilde">${SCENE}<div class="mpa-kode"></div></div><div class="mpa-steg">${STEG.map((t, i) => `<button type="button" class="mpa-st" data-i="${i}"><i>${i + 1}</i><span>${t}</span></button>`).join('')}</div></div>
    <p>Opptil ${MAX_PLAYERS} spillere. Mobilene bør være på samme wifi som PC-en. Tastatur og håndkontroll virker også.</p>
    <p class="mpa-alene"><b>Alene?</b> Åpne spillet rett på mobilen og kjør mot robotene.</p>
    <button type="button" class="mpa-ok">Skjønner!</button></div>`;
  const card = d.querySelector('.mp-card'), knapper = [...d.querySelectorAll('.mpa-st')];
  let timer, auto = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tegnKode = () => {
    const r = rom(), el = d.querySelector('.mpa-kode');
    el.innerHTML = solo ? `<span>Skriv dette i nettleseren på PC-en:</span><b class="adr">${adresse}</b>`
      : r.qr ? `<div>${r.qr}</div><p>Romkode<b>${r.code}</b></p>` : '<span>Lager rom …</span>';
    if (!solo && !r.qr && d.isConnected) timer = setTimeout(tegnKode, 500);
  };
  const vis = (i) => {
    clearTimeout(timer);
    card.dataset.s = i;
    if (i === 5) tegnKode();
    knapper.forEach((k, n) => k.setAttribute('aria-pressed', String(n === i)));
    if (auto && i < 5) timer = setTimeout(() => vis(i + 1), i === 4 ? 4500 : 3000); // stopper på koden, så alle rekker å skanne
  };
  // trykk på et steg: stopp der. Trykk på det samme en gang til: spill videre.
  knapper.forEach((k) => k.addEventListener('click', () => {
    const i = Number(k.dataset.i);
    auto = !auto && i < 5 && k.getAttribute('aria-pressed') === 'true';
    vis(i);
  }));
  const lukk = () => { clearTimeout(timer); d.remove(); };
  d.querySelector('.mpa-ok').addEventListener('click', lukk);
  d.addEventListener('click', (e) => { if (e.target === d) lukk(); });
  d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') lukk(); }); // Enter skal ikke starte løpet
  document.body.append(d);
  vis(0);
  d.querySelector('.mpa-ok').focus({ preventScroll: true });
}
