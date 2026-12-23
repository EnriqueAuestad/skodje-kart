// Skjermen på mobil: fullskjermknapp, og sperre mot at siden forstørres (dobbelttrykk og knip).
const ICON = {
  inn: 'M4 14V4h10 M26 4h10v10 M36 26v10H26 M14 36H4V26',   // hjørner utover: gå til fullskjerm
  ut: 'M14 4v10H4 M36 14H26V4 M26 36V26h10 M4 26h10v10',    // hjørner innover: gå ut igjen
};
const current = () => document.fullscreenElement || document.webkitFullscreenElement;
const root = document.documentElement;
const canFullscreen = () => !!(root.requestFullscreen || root.webkitRequestFullscreen);

/** Går til fullskjerm og låser skjermen på tvers der telefonen tillater det. */
export async function enterFullscreen() {
  try {
    if (!current()) await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen?.());
  } catch { /* ikke tillatt her */ }
  try { await screen.orientation?.lock?.('landscape'); } catch { /* ok */ }
}

/** Liten knapp øverst. Åpnet fra Hjem-skjermen er spillet allerede uten faner, da trengs den ikke. */
export function addFullscreenButton() {
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) return;
  const b = document.createElement('button');
  b.id = 'fs-btn'; b.type = 'button';
  const draw = () => {
    b.title = current() ? 'Gå ut av fullskjerm' : 'Fullskjerm';
    b.setAttribute('aria-label', b.title);
    b.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="${current() ? ICON.ut : ICON.inn}" fill="none" stroke="currentColor" stroke-width="5"/></svg>`;
  };
  b.addEventListener('click', () => {
    if (!canFullscreen()) showHelp();
    else if (current()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else enterFullscreen();
  });
  document.addEventListener('fullscreenchange', draw);
  document.addEventListener('webkitfullscreenchange', draw);
  draw(); document.body.append(b);
}

// Nettleseren på iPhone har ikke fullskjerm for nettsider. Der må spillet legges på Hjem-skjermen.
function showHelp() {
  if (document.getElementById('fs-help')) return;
  const d = document.createElement('div');
  d.id = 'fs-help';
  d.innerHTML = `<div><h2>Fullskjerm på denne mobilen</h2>
    <ol><li>Trykk på <b>Del</b> i nettleseren.</li><li>Velg <b>Legg til på Hjem-skjerm</b>.</li><li>Åpne spillet fra ikonet på Hjem-skjermen.</li></ol>
    <p>Da vises ingen faner. Spør mobilen om romkode, skriver du den som står på PC-skjermen.</p>
    <button type="button">Greit</button></div>`;
  d.querySelector('button').addEventListener('click', () => d.remove());
  document.body.append(d);
}

/** Siden skal aldri kunne forstørres. (iPhone bryr seg ikke om user-scalable=no, derfor stoppes det også her.) */
export function lockZoom() {
  const stop = (e) => { if (e.cancelable) e.preventDefault(); };
  const opt = { passive: false };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick']) document.addEventListener(t, stop, opt);
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) stop(e); }, opt);
  // raske trykk på spillknappene: aldri dobbelttrykk, lupe eller merking av tekst
  document.addEventListener('touchstart', (e) => { if (e.target.closest?.('.tc-slider, .tc-btn, #pad-l, #pad-r')) stop(e); }, opt);
  // dobbelttrykk andre steder (vanlige knapper må få virke ved raske trykk)
  let last = 0;
  document.addEventListener('touchend', (e) => {
    const fast = e.timeStamp - last < 350; last = e.timeStamp;
    if (fast && !e.target.closest?.('button, input, a, label')) stop(e);
  }, opt);
}
