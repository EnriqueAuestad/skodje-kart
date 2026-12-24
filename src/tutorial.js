// Veiledning første gang: figur 1 (langt rødt hår, blå genser) viser hvordan man kobler til mobilen (tre steg).
import { isTouchDevice } from './touch.js';

const KEY = 'skodjeKart.veiledningSett';

const GUIDE = `
<svg viewBox="0 0 200 320" class="tu-teacher">
  <ellipse cx="100" cy="312" rx="60" ry="7" fill="rgba(0,0,0,.25)"/>
  <path d="M58 76 Q58 34 100 34 Q142 34 142 76 L148 178 Q124 190 100 186 Q76 190 52 178 Z" fill="#b83a14"/>
  <path d="M74 216 H126 L124 304 H104 L100 240 L96 304 H76 Z" fill="#1f2937"/>
  <path d="M74 302 h22 v12 h-28 q0 -10 6 -12 z M104 302 h22 q6 2 6 12 h-28 z" fill="#f8fafc" stroke="#cbd5e1"/>
  <g class="tu-arm"><path d="M126 150 Q160 140 182 108" stroke="#2563eb" stroke-width="17" stroke-linecap="round" fill="none"/>
    <circle cx="184" cy="104" r="9" fill="#f6d2b8"/><path d="M186 98 l10 -16" stroke="#f6d2b8" stroke-width="5" stroke-linecap="round"/></g>
  <path d="M74 152 Q54 190 66 224" stroke="#1d4ed8" stroke-width="17" stroke-linecap="round" fill="none"/><circle cx="68" cy="231" r="9" fill="#f6d2b8"/>
  <path d="M68 148 Q72 136 90 134 H110 Q128 136 132 148 L130 226 Q100 234 70 226 Z" fill="#2563eb"/>
  <path d="M71 217 Q100 225 130 217 L130 226 Q100 234 70 226 Z" fill="#1d4ed8"/>
  <path d="M90 112 H110 V134 Q100 144 90 134 Z" fill="#e9bd9f"/>
  <path d="M86 133 Q100 150 114 133" stroke="#1d4ed8" stroke-width="5" stroke-linecap="round" fill="none"/>
  <ellipse cx="100" cy="80" rx="36" ry="40" fill="#f6d2b8"/>
  <path d="M100 34 Q56 34 57 82 Q58 130 54 172 Q66 180 77 172 Q80 130 70 98 Q66 78 78 64 Q92 60 100 50 Q108 60 122 64 Q134 78 130 98 Q120 130 123 172 Q134 180 146 172 Q142 130 143 82 Q144 34 100 34Z" fill="#d9481c"/>
  <circle cx="86" cy="82" r="5" fill="#1e293b"/><circle cx="114" cy="82" r="5" fill="#1e293b"/>
  <circle cx="80" cy="96" r="6" fill="#fca5a5" opacity=".6"/><circle cx="120" cy="96" r="6" fill="#fca5a5" opacity=".6"/>
  <ellipse class="tu-mouth" cx="100" cy="102" rx="9" ry="5" fill="#9f1239"/>
  <path class="tu-kinn" data-tu="kinn" d="M30 28 H99 V128 H30 Z" fill="transparent"/>
</svg>`; // tu-kinn: usynlig, venstre side av ansiktet åpner «Spill med en venn»

const PHONE = (inner, cls = '') => `<div class="tu-phone ${cls}"><div class="tu-screen">${inner}</div></div>`;
const QR = `<div class="tu-qr">${Array.from({ length: 49 }, (_, i) => `<i style="opacity:${[0, 1, 2, 4, 6, 7, 13, 14, 20, 21, 27, 28, 34, 35, 42, 43, 44, 46, 48, 9, 17, 24, 31, 38].includes(i) ? 1 : (i * 7) % 3 ? 0 : 1}"></i>`).join('')}</div>`;

const CTL = PHONE('<div class="tu-ctl"><div class="tu-slide"><i></i></div><div class="tu-btns"><b class="x">Angrep</b><b class="a">Gass</b><b class="b">Brems</b></div></div>', 'wide');

// fullskjerm: vinduet vokser til hele skjermen
const FULL = (inner, cls) => `<div class="tu-fs ${cls}"><div class="tu-mon"><div class="tu-win"><u></u><span>🏎️</span></div></div>${inner}</div>`;
const FS_IKON = '<svg viewBox="0 0 40 40" width="38" height="38"><path d="M4 14V4h10 M26 4h10v10 M36 26v10H26 M14 36H4V26" fill="none" stroke="currentColor" stroke-width="5"/></svg>';

const STEPS_PC = [
  { tekst: 'Hei, og velkommen til Skodje! Jeg skal vise deg hvordan du styrer. Det tar bare tre små steg.', bilde: '<div class="tu-big">🏁</div>' },
  { tekst: '1. Ta fram mobilen og skann QR-koden på skjermen. Mobilen må være på samme wifi som PC-en.', bilde: PHONE(QR, 'scan'), qr: true },
  { tekst: '2. Skriv navnet ditt og trykk «Bli med». Da får du din egen farge.', bilde: PHONE('<div class="tu-in">Navnet ditt</div><div class="tu-btn">Bli med!</div>') },
  { tekst: '3. Hold mobilen på tvers. Dra venstre tommel til sidene for å svinge. Med høyre tommel holder du inne Gass for å kjøre. Brems stopper bilen, og holder du den inne, rygger du. Trykk Angrep når du har noe i boksen.', bilde: CTL },
  { tekst: 'Vil du heller spille på PC? Gassen går av seg selv. Styr med piltastene, bruk Mellomrom for drift og E for gjenstand.', bilde: '<div class="tu-keys"><kbd>←</kbd><kbd>→</kbd><kbd class="w">Mellomrom</kbd><kbd>E</kbd></div>' },
  { tekst: 'Vil du ha spillet på hele skjermen? Trykk på F på tastaturet, eller på «Fullskjerm» i lobbyen. Trykk F igjen for å gå ut. Lykke til! Bare plasseringen teller.', bilde: FULL('<kbd>F</kbd>', 'pc'), last: true },
];

// spillet kjøres rett på mobilen: ingen QR-kode eller tastatur
const STEPS_MOBIL = [
  { tekst: 'Hei, og velkommen til Skodje! Jeg skal vise deg hvordan du styrer. Det tar bare tre små steg.', bilde: '<div class="tu-big">🏁</div>' },
  { tekst: '1. Hold mobilen på tvers. Dra venstre tommel til sidene for å svinge. Slipper du, kjører bilen rett frem.', bilde: CTL },
  { tekst: '2. Hold inne Gass med høyre tommel for å kjøre. Brems stopper bilen, og holder du den inne, rygger du. Ved vannet kommer to store padleknapper: trykk annenhver gang.', bilde: CTL },
  { tekst: '3. Kjør gjennom boksene med spørsmålstegn, og trykk Angrep når det blinker.', bilde: '<div class="tu-big">❓</div>' },
  { tekst: 'Vil du ha spillet på hele skjermen? Trykk på denne knappen øverst. På iPhone viser den hvordan du gjør det. Lykke til! Bare plasseringen teller.', bilde: FULL(`<b class="tu-fsb">${FS_IKON}</b>`, 'mob'), last: true },
];
const STEPS = isTouchDevice() ? STEPS_MOBIL : STEPS_PC;

export class Tutorial {
  constructor(el, { onPractice, onSecret, qr } = {}) {
    this.el = el; this.qr = qr; this.onPractice = onPractice; this.onSecret = onSecret; this.i = 0;
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-tu]')?.dataset.tu;
      if (a === 'skip' || a === 'done') this.hide();
      else if (a === 'next') { this.i++; this.#draw(); }
      else if (a === 'back') { this.i = Math.max(0, this.i - 1); this.#draw(); }
      else if (a === 'kinn') { this.hide(); this.onSecret?.(); }
      else if (a === 'practice') { this.hide(); this.onPractice?.(); }
    });
  }
  get firstTime() { return !localStorage.getItem(KEY); }
  get open() { return !this.el.classList.contains('hidden'); }
  show() { this.i = 0; this.#draw(); this.el.classList.remove('hidden'); }
  /** Tegn på nytt, f.eks. når QR-koden er klar. */
  refresh() { if (this.open) this.#draw(); }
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
          ${GUIDE}
          <div class="tu-main">
            <div class="tu-board">${s.qr && this.qr?.() ? `<div class="tu-ekte"><div>${this.qr()}</div>${s.bilde}</div>` : s.bilde}</div>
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
