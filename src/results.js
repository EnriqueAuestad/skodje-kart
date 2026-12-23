// Resultatskjermen: plasseringer, stor kaffekopp til vinneren og tapersang til den som kom sist.
import { fmtTime } from './race.js';
import { isTouchDevice } from './touch.js';
import { playSound, FALLBACK } from './audio.js';

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CUP_SVG = `
<svg viewBox="0 0 200 200" class="cup">
  <ellipse cx="100" cy="182" rx="70" ry="10" fill="rgba(0,0,0,.25)"/>
  <path d="M40 60 h110 l-10 100 q-2 16 -18 16 h-54 q-16 0 -18 -16 z" fill="#fde047" stroke="#a16207" stroke-width="5"/>
  <path d="M148 80 q38 0 34 30 q-4 28 -40 26" fill="none" stroke="#a16207" stroke-width="12"/>
  <path d="M148 80 q38 0 34 30 q-4 28 -40 26" fill="none" stroke="#fde047" stroke-width="6"/>
  <ellipse cx="95" cy="62" rx="55" ry="10" fill="#7c4a26" stroke="#a16207" stroke-width="4"/>
  <path d="M75 50 q-10 -15 5 -28 q12 -10 0 -22" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8" class="steam"/>
  <path d="M110 50 q-10 -15 5 -28 q12 -10 0 -22" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8" class="steam s2"/>
  <text x="95" y="128" text-anchor="middle" font-size="26" font-weight="bold" fill="#a16207">1.</text>
</svg>`;

export class Results {
  constructor(el) { this.el = el; this.song = null; }

  show(results) {
    const winner = results[0];
    const humans = results.filter((r) => r.kart.isHuman);
    // tapersang: den siste av de menneskelige spillerne (spiller du alene: bare hvis du kom sist av alle)
    let loser = null;
    if (humans.length >= 2) loser = humans[humans.length - 1];
    else if (humans.length === 1 && humans[0].place === results.length && results.length > 1) loser = humans[0];

    const rows = results.map((r) => `
      <div class="rs-row ${r.kart.isHuman ? 'human' : ''} ${r === loser ? 'loser' : ''}">
        <b>${r.place}.</b><i style="background:${r.kart.colorCss}"></i>
        <span>${esc(r.kart.name)}</span>
        <em>${r.finished ? fmtTime(r.time) : 'ikke i mål'}</em>
        ${r === loser ? '<u>🎺 tapersang</u>' : ''}
      </div>`).join('');
    this.el.innerHTML = `
      <div class="rs-card">
        <div class="rs-winner">
          ${CUP_SVG}
          <div class="rs-wname">${esc(winner.kart.name)} vant!</div>
        </div>
        <div class="rs-list">${rows}</div>
        <div class="rs-foot">${isTouchDevice() ? '<button id="rs-lobby">Til lobbyen ▶</button>' : 'Enter, «Start løp» på mobilen eller Start på håndkontrollen: tilbake til lobbyen'}</div>
      </div>`;
    this.el.classList.remove('hidden');
    this.song?.stop();
    if (loser) setTimeout(() => { this.song = playSound('taper', { volume: 0.9, fallback: FALLBACK.taper }); }, 1200);
    else this.song = playSound('seier', { volume: 0.8, fallback: FALLBACK.seier });
  }

  hide() { this.el.classList.add('hidden'); this.song?.stop(); this.shown = false; }
}
