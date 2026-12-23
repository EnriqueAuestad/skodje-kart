// Animert forklaring for iPhone: slik legges spillet på Hjem-skjermen, så det åpnes uten faner.
const KART = '<rect x="8" y="24" width="64" height="18" rx="7" fill="#dc2626"/><circle cx="40" cy="14" r="11" fill="#fbbf24"/><circle cx="20" cy="44" r="10" fill="#1f2937"/><circle cx="60" cy="44" r="10" fill="#1f2937"/>';
const IKON = (stil) => `<img class="hs-ico" src="assets/ikon.png" alt="" style="${stil}">`;
const STEG = ['Trykk på <b>Del</b> nederst', 'Bla ned og velg <b>Legg til på Hjem-skjerm</b>', 'Trykk på <b>Legg til</b> oppe til høyre', 'Åpne spillet fra ikonet, og hold mobilen på tvers'];
const TRYKK = [[96, 370], [96, 294], [162, 42], [96, 131], [96, 131]]; // hvor den røde ringen trykker i hvert bilde

export function showHomeHelp() {
  if (document.getElementById('fs-help')) return;
  const d = document.createElement('div');
  d.id = 'fs-help';
  d.innerHTML = `<div class="hs-card" role="dialog" aria-label="Fullskjerm på iPhone">
    <div class="hs-stage" aria-hidden="true"><div class="hs-ph">
      <div class="hs-gress"></div><div class="hs-navn">Skodje Kart</div>
      <svg style="left:56px;top:170px" width="80" height="56" viewBox="0 0 80 56">${KART}</svg>
      <div class="hs-bar"><div class="hs-adr">Skodje Kart</div>
        <svg style="left:84px;top:32px" width="24" height="28" viewBox="0 0 24 28" fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17V2M7 7l5-5 5 5M8 11H4v14h16V11h-4"/></svg></div>
      <div class="hs-sheet"><div class="hs-tittel">Skodje Kart</div>
        <div class="hs-row" style="top:42px">Kopier</div><div class="hs-row" style="top:88px">Legg til bokmerke</div>
        <div class="hs-row valgt" style="top:134px">Legg til på Hjem-skjerm</div><div class="hs-row" style="top:180px">Finn på siden</div></div>
      <div class="hs-add"><div style="left:12px;top:34px;color:#4b5563">Avbryt</div><div style="right:12px;top:32px;font-size:14px;font-weight:700;color:#2563eb">Legg til</div>
        <div class="hs-felt">${IKON('left:10px;top:11px;width:44px;height:44px')}<div style="left:64px;top:23px;font-size:14px">Skodje Kart</div></div></div>
      <div class="hs-home">${[[20, 50], [78, 50], [136, 50], [20, 112]].map(([x, y]) => `<div class="hs-app" style="left:${x}px;top:${y}px"></div>`).join('')}
        ${IKON('left:73px;top:108px;width:46px;height:46px')}<div style="left:46px;width:100px;top:157px;text-align:center;color:#fff">Skodje Kart</div></div>
      <div class="hs-game"><svg width="390" height="192" viewBox="0 0 390 192"><path d="M0 85L70 35l60 50 70-60 90 60 50-30 50 30v107H0z" fill="#7c93a8"/><path d="M0 85h390v107H0z" fill="#4d9a51"/><path d="M175 85h40l95 107H80z" fill="#6b7280"/><g transform="translate(150 105) scale(1.1)">${KART}</g><circle cx="345" cy="145" r="28" fill="#16a34a"/><text x="345" y="150" text-anchor="middle" font-size="15" fill="#fff">Gass</text><rect x="20" y="132" width="90" height="26" rx="13" fill="#1f2937"/><circle cx="65" cy="145" r="17" fill="#fff"/></svg></div>
      <div class="hs-dot"></div>
    </div></div>
    <div class="hs-txt"><h2>Slik får du fullskjerm på iPhone</h2>
      ${STEG.map((t, i) => `<button type="button" class="hs-st" data-i="${i}"><i>${i + 1}</i><span>${t}</span></button>`).join('')}
      <p>Ser du ikke Del? Trykk på de tre prikkene (•••) først.</p>
      <button type="button" class="hs-ok">Greit</button></div></div>`;
  const card = d.querySelector('.hs-card'), dot = d.querySelector('.hs-dot'), knapper = [...d.querySelectorAll('.hs-st')];
  let timers = [];
  let auto = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vis = (i) => {
    timers.forEach(clearTimeout); timers = [];
    card.dataset.s = i;
    dot.classList.remove('tap'); dot.style.left = TRYKK[i][0] + 'px'; dot.style.top = TRYKK[i][1] + 'px';
    knapper.forEach((k, n) => k.setAttribute('aria-pressed', String(n === Math.min(i, 3))));
    if (i < 4) timers.push(setTimeout(() => dot.classList.add('tap'), 1100));
    if (auto) timers.push(setTimeout(() => vis((i + 1) % 5), i === 4 ? 3200 : 2700));
  };
  // trykk på et steg: vis bare det steget. Trykk på det samme en gang til: spill videre.
  knapper.forEach((k) => k.addEventListener('click', () => {
    const i = Number(k.dataset.i);
    auto = !auto && k.getAttribute('aria-pressed') === 'true';
    vis(i);
  }));
  const lukk = () => { timers.forEach(clearTimeout); d.remove(); };
  d.querySelector('.hs-ok').addEventListener('click', lukk);
  d.addEventListener('click', (e) => { if (e.target === d) lukk(); });
  document.body.append(d);
  vis(0);
}
