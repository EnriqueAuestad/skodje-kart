// Justeringspanelet (tast P). Bygges automatisk fra content/tuning.json.
import { T, tuningFile, saveTuning, resetTuning, isChanged, exportTuningJson } from './tuning.js';

const GROUP_NAMES = { fart: 'Fart', sving: 'Sving og grep', drift: 'Drift og turbo', kamera: 'Kamera', mobil: 'Mobil (fra fase 3)' };

export function buildPanel(el) {
  const render = () => {
    el.innerHTML = `
      <h2>Justeringspanel</h2>
      <div class="note">Dra i glidebryterne mens du kjører. Endringer huskes i denne nettleseren.
      Når du er fornøyd: trykk <b>Kopier tall</b> og send dem til meg (eller lim dem inn i <code>content/tuning.json</code>).</div>
      <div class="buttons">
        <button id="p-copy">Kopier tall</button>
        <button id="p-reset" class="ghost">Tilbakestill</button>
        <button id="p-close" class="ghost">Lukk (P)</button>
      </div>
      <div class="toast" id="p-toast"></div>`;
    for (const [group, items] of Object.entries(tuningFile)) {
      if (group.startsWith('_')) continue;
      const h = document.createElement('h3'); h.textContent = GROUP_NAMES[group] || group; el.append(h);
      for (const [key, def] of Object.entries(items)) {
        const row = document.createElement('div'); row.className = 'row';
        const nice = key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()).replace('hoyde', 'høyde').replace('dodsone', 'dødsone').replace('folsomhet', 'følsomhet').replace('beroring', 'berøring');
        row.innerHTML = `<label><span>${nice}</span><output>${T[group][key]}</output></label>
          <input type="range" min="${def.min}" max="${def.max}" step="${def.steg}" value="${T[group][key]}">
          <div class="why">${def.forklaring}</div>`;
        const input = row.querySelector('input'), out = row.querySelector('output');
        const mark = () => row.classList.toggle('changed', isChanged(group, key));
        input.addEventListener('input', () => {
          T[group][key] = Number(input.value); out.textContent = input.value; mark(); saveTuning();
        });
        mark();
        el.append(row);
      }
    }
    const toast = el.querySelector('#p-toast');
    el.querySelector('#p-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(exportTuningJson()); toast.textContent = 'Kopiert! Lim inn i en melding til meg.'; }
      catch { toast.textContent = 'Klarte ikke kopiere automatisk.'; console.log(exportTuningJson()); }
    };
    el.querySelector('#p-reset').onclick = () => { resetTuning(); render(); toast.textContent = 'Tilbake til tallene i fila.'; };
    el.querySelector('#p-close').onclick = () => el.classList.add('hidden');
  };
  render();
  return { toggle: () => el.classList.toggle('hidden') };
}
