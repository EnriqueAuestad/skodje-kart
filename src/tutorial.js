// Veiledning første gang: lærerinnen i rød kjole viser hvordan man kobler til mobilen (tre steg).
import { isTouchDevice } from './touch.js';

const KEY = 'skodjeKart.veiledningSett';

const TEACHER = `
<svg viewBox="0 0 200 320" class="tu-teacher">
  <ellipse cx="100" cy="312" rx="60" ry="7" fill="rgba(0,0,0,.25)"/>
  <rect x="80" y="250" width="14" height="58" rx="6" fill="#f6d2b8"/><rect x="106" y="250" width="14" height="58" rx="6" fill="#f6d2b8"/>
  <path d="M78 306 h20 v8 h-24 z M104 306 h20 v8 h-20 z" fill="#7f1d1d"/>
  <path d="M70 140 Q100 128 130 140 L158 262 Q100 280 42 262 Z" fill="#dc2626"/>
  <path d="M72 142 Q100 132 128 142 L122 182 Q100 190 78 182 Z" fill="#b91c1c"/>
  <g class="tu-arm"><path d="M128 150 Q160 140 182 108" stroke="#dc2626" stroke-width="16" stroke-linecap="round" fill="none"/>
    <circle cx="184" cy="104" r="9" fill="#f6d2b8"/><path d="M186 98 l10 -16" stroke="#f6d2b8" stroke-width="5" stroke-linecap="round"/></g>
  <path d="M74 152 Q56 200 70 228" stroke="#dc2626" stroke-width="16" stroke-linecap="round" fill="none"/><circle cx="71" cy="232" r="9" fill="#f6d2b8"/>
  <g fill="#fff" stroke="#e5e7eb" stroke-width="1">
    <circle cx="84" cy="142" r="4.5"/><circle cx="91" cy="147" r="4.5"/><circle cx="100" cy="149" r="4.5"/><circle cx="109" cy="147" r="4.5"/><circle cx="116" cy="142" r="4.5"/>
  </g>
  <rect x="92" y="112" width="16" height="22" fill="#f6d2b8"/>
  <path d="M60 62 Q100 18 140 62 Q150 100 132 110 L68 110 Q50 100 60 62Z" fill="#6b3e26"/>
  <ellipse cx="100" cy="80" rx="36" ry="40" fill="#f6d2b8"/>
  <path d="M64 70 Q100 28 136 70 Q122 50 100 50 Q78 50 64 70Z" fill="#6b3e26"/>
  <ellipse cx="146" cy="72" rx="12" ry="22" fill="#6b3e26" transform="rotate(25 146 72)"/>
  <circle cx="86" cy="80" r="5" fill="#1e293b"/><circle cx="114" cy="80" r="5" fill="#1e293b"/>
  <circle cx="78" cy="94" r="6" fill="#fca5a5" opacity=".6"/><circle cx="122" cy="94" r="6" fill="#fca5a5" opacity=".6"/>
  <ellipse class="tu-mouth" cx="100" cy="101" rx="9" ry="5" fill="#9f1239"/>
</svg>`;

const PHONE = (inner, cls = '') => `<div class="tu-phone ${cls}"><div class="tu-screen">${inner}</div></div>`;
const QR = `<div class="tu-qr">${Array.from({ length: 49 }, (_, i) => `<i style="opacity:${[0, 1, 2, 4, 6, 7, 13, 14, 20, 21, 27, 28, 34, 35, 42, 43, 44, 46, 48, 9, 17, 24, 31, 38].includes(i) ? 1 : (i * 7) % 3 ? 0 : 1}"></i>`).join('')}</div>`;

const CTL = PHONE('<div class="tu-ctl"><div class="tu-slide"><i></i></div><div class="tu-btns"><b class="x">Angrep</b><b class="a">Gass</b><b class="b">Brems</b></div></div>', 'wide');

const STEPS_PC = [
  { tekst: 'Hei, og velkommen til Skodje! Jeg skal vise deg hvordan du styrer. Det tar bare tre små steg.', bilde: '<div class="tu-big">🏁</div>' },
  { tekst: '1. Ta fram mobilen og skann QR-koden på skjermen. Mobilen må være på samme wifi som PC-en.', bilde: PHONE(QR, 'scan') },
  { tekst: '2. Skriv navnet ditt og trykk «Bli med». Da får du din egen farge.', bilde: PHONE('<div class="tu-in">Navnet ditt</div><div class="tu-btn">Bli med!</div>') },
  { tekst: '3. Hold mobilen på tvers. Dra venstre tommel til sidene for å svinge. Med høyre tommel holder du inne Gass for å kjøre. Brems stopper bilen, og holder du den inne, rygger du. Trykk Angrep når du har noe i boksen.', bilde: CTL },
  { tekst: 'Vil du heller spille på PC? Gassen går av seg selv. Styr med piltastene, bruk Mellomrom for drift og E for gjenstand. Lykke til! Bare plasseringen teller.', bilde: '<div class="tu-keys"><kbd>←</kbd><kbd>→</kbd><kbd class="w">Mellomrom</kbd><kbd>E</kbd></div>', last: true },
];

// spillet kjøres rett på mobilen: ingen QR-kode eller tastatur
const STEPS_MOBIL = [
  { tekst: 'Hei, og velkommen til Skodje! Jeg skal vise deg hvordan du styrer. Det tar bare tre små steg.', bilde: '<div class="tu-big">🏁</div>' },
  { tekst: '1. Hold mobilen på tvers. Dra venstre tommel til sidene for å svinge. Slipper du, kjører bilen rett frem.', bilde: CTL },
  { tekst: '2. Hold inne Gass med høyre tommel for å kjøre. Brems stopper bilen, og holder du den inne, rygger du.', bilde: CTL },
  { tekst: '3. Kjør gjennom boksene med spørsmålstegn, og trykk Angrep for å bruke det du får. Lykke til! Bare plasseringen teller.', bilde: '<div class="tu-big">❓</div>', last: true },
];
const STEPS = isTouchDevice() ? STEPS_MOBIL : STEPS_PC;

export class Tutorial {
  constructor(el, { onPractice } = {}) {
    this.el = el; this.onPractice = onPractice; this.i = 0;
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-tu]')?.dataset.tu;
      if (a === 'skip' || a === 'done') this.hide();
      else if (a === 'next') { this.i++; this.#draw(); }
      else if (a === 'back') { this.i = Math.max(0, this.i - 1); this.#draw(); }
      else if (a === 'practice') { this.hide(); this.onPractice?.(); }
    });
  }
  get firstTime() { return !localStorage.getItem(KEY); }
  get open() { return !this.el.classList.contains('hidden'); }
  show() { this.i = 0; this.#draw(); this.el.classList.remove('hidden'); }
  hide() { this.el.classList.add('hidden'); localStorage.setItem(KEY, '1'); }
  /** Enter/høyrepil = neste, Esc = hopp over. */
  key(code) {
    if (!this.open) return false;
    if (code === 'Escape') this.hide();
    else if (code === 'Enter' || code === 'ArrowRight' || code === 'Space') { if (STEPS[this.i].last) this.hide(); else { this.i++; this.#draw(); } }
    else if (code === 'ArrowLeft') { this.i = Math.max(0, this.i - 1); this.#draw(); }
    return true;
  }
  #draw() {
    const s = STEPS[this.i];
    this.el.innerHTML = `
      <div class="tu-card">
        <button class="tu-skip" data-tu="skip">Hopp over ✕</button>
        <div class="tu-row">
          ${TEACHER}
          <div class="tu-main">
            <div class="tu-board">${s.bilde}</div>
            <div class="tu-bubble">${s.tekst}</div>
          </div>
        </div>
        <div class="tu-nav">
          <span class="tu-dots">${STEPS.map((_, i) => `<i class="${i === this.i ? 'on' : ''}"></i>`).join('')}</span>
          ${this.i > 0 ? '<button data-tu="back">◀ Tilbake</button>' : ''}
          ${s.last ? '<button data-tu="practice" class="alt">Prøv en øvelsesrunde</button><button data-tu="done">Til lobbyen ▶</button>' : '<button data-tu="next">Neste ▶</button>'}
        </div>
      </div>`;
  }
}
