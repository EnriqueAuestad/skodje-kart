// Lobbyen: spill på PC (tastatur/håndkontroll) eller koble til mobiler med QR-kode.
import qrcode from '../vendor/qrcode.mjs';
import { MAX_PLAYERS } from './net.js';
import { isTouchDevice } from './touch.js';

export class Lobby {
  /**
   * @param roster  funksjon som gir lista over spillere: [{ label, color, kind: 'phone'|'keyboard'|'gamepad', connected, id, keys }]
   * @param actions { addKeyboard(), remove(id), start() }
   */
  constructor(el, roster, actions) {
    this.el = el; this.roster = roster; this.actions = actions;
    this.code = null; this.url = null; this.status = 'connecting';
    el.innerHTML = `
      <div class="lb-card">
        <button class="lb-help" id="lb-help" title="Veiledning">?</button>
        <h1>Skodje Kart</h1>
        <button class="lb-flere" id="lb-flere">👥 Slik spiller dere sammen</button>
        <div class="lb-cols">
          <div class="lb-col">
            <h2>🖥️ Spill på PC</h2>
            <p class="lb-hint">Én eller to på tastaturet, eller håndkontroll (Xbox/PlayStation).</p>
            <button class="lb-btn" id="lb-add-kb">+ Tastaturspiller</button>
            <p class="lb-hint">🎮 Håndkontroll: trykk <b>A</b> for å bli med.</p>
            <div class="lb-keys">
              <div><b>Alene:</b> piltaster eller A/D · Mellomrom = drift · E = gjenstand</div>
              <div><b>To på tastaturet:</b> spiller 1 bruker A/D + Mellomrom, spiller 2 bruker piltaster + høyre Shift</div>
              <div>Gassen går av seg selv.</div>
            </div>
          </div>
          <div class="lb-col lb-phone">
            <h2>📱 Eller bruk mobilen som ratt</h2>
            <div class="lb-phone-row">
              <div class="lb-qr" id="lb-qr"><span>Lager rom …</span></div>
              <div>
                <div class="lb-code">Romkode<br><b id="lb-code">····</b></div>
                <div class="lb-hint">Samme wifi som PC-en.<br>Skann koden og trykk <b>Bli med</b>.</div>
                <div class="lb-hint">Vil du spille alene på mobilen? Skann koden og velg <b>Spill på mobilen</b>.</div>
                <div class="lb-url" id="lb-url"></div>
              </div>
            </div>
          </div>
        </div>
        <div class="lb-settings">
          <div><span class="lb-lbl">Bane:</span>
            <span class="lb-seg lb-bane" id="lb-bane"></span></div>
          <div><span class="lb-lbl">Vanskelighet:</span>
            <span class="lb-seg" id="lb-diff">
              <button data-diff="lett">Lett</button><button data-diff="middels">Middels</button><button data-diff="vanskelig">Vanskelig</button>
            </span></div>
          <div><span class="lb-lbl">Motstandere:</span>
            <span class="lb-seg" id="lb-mode">
              <button data-practice="0">Løp mot 8 roboter</button><button data-practice="1">Øvelse (alene på banen)</button>
            </span></div>
        </div>
        <h2>Karakterene <small class="lb-small">klikk på en for å velge den</small></h2>
        <div class="lb-chars" id="lb-chars"></div>
        <h2>Spillere <small class="lb-small">velg karakter med ◀ ▶ (tastatur: A/D eller piltaster, håndkontroll: pil, mobil: på skjermen)</small></h2>
        <div class="lb-players" id="lb-players"></div>
        <div class="lb-status" id="lb-status"></div>
        <button class="lb-start" id="lb-start">Start løp ▶</button>
        <div class="lb-foot">Enter = start · Mobil: «Start løp» · Håndkontroll: Start · M = lyd av/på · F = fullskjerm</div>
        <div class="lb-secrets" id="lb-secrets"></div>
      </div>`;
    if (isTouchDevice()) this.#mobil();
    el.querySelector('#lb-add-kb').onclick = () => actions.addKeyboard();
    el.querySelector('#lb-start').onclick = () => actions.start();
    el.querySelector('#lb-help').onclick = () => actions.help();
    el.querySelector('#lb-flere').onclick = () => showMultiplayerHelp();
    el.querySelector('#lb-secrets').onclick = (e) => {
      if (e.target.id === 'lb-reward') actions.showReward();
      if (e.target.id === 'lb-reset') actions.resetSecrets();
    };
    el.querySelector('#lb-players').onclick = (e) => {
      const id = e.target.closest('[data-remove]')?.dataset.remove;
      if (id) actions.remove(id);
      const c = e.target.closest('[data-char]');
      if (c) actions.changeChar(c.dataset.char, Number(c.dataset.dir));
    };
    el.querySelector('#lb-players').addEventListener('input', (e) => { const k = e.target.dataset.name; if (k) actions.setName(k, e.target.value); });
    el.querySelector('#lb-players').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.name) e.target.blur(); });
    el.querySelector('#lb-chars').onclick = (e) => { const t = e.target.closest('[data-pick]'); if (t) actions.pickChar(Number(t.dataset.pick)); };
    el.querySelector('#lb-diff').onclick = (e) => { const d = e.target.dataset.diff; if (d) actions.setDifficulty(d); };
    el.querySelector('#lb-bane').onclick = (e) => { const b = e.target.closest('[data-bane]')?.dataset.bane; if (b) actions.setBane(b); };
    el.querySelector('#lb-bane').innerHTML = (actions.baner?.() || []).map((b) =>
      `<button data-bane="${b.id}" title="${esc(b.beskrivelse || '')}">${esc(b.navn)}<small>${esc(b.beskrivelse || '')}</small></button>`).join('');
    el.querySelector('#lb-mode').onclick = (e) => { const p = e.target.dataset.practice; if (p) actions.setPractice(p === '1'); };
    this.refresh();
  }

  /** Spillet kjøres rett på mobilen: bare én spiller, og navnet skrives øverst. */
  #mobil() {
    const q = (s) => this.el.querySelector(s);
    const players = q('.lb-players'), head = players.previousElementSibling;
    head.textContent = 'Navnet ditt';
    q('.lb-settings').before(head, players);
    q('#lb-chars').previousElementSibling.querySelector('small').textContent = 'trykk på en for å velge den';
    q('.lb-foot').remove();
  }

  /** Ber om navn: setter markøren i navnefeltet. */
  askName(key) {
    const i = this.el.querySelector(`[data-name="${key}"]`);
    this.el.querySelector('#lb-status').textContent = 'Skriv navnet ditt, og trykk start.';
    i?.scrollIntoView({ block: 'center' }); i?.focus();
  }

  async setStatus(what, info) {
    if (what === 'open') {
      this.code = info; this.status = 'open';
      this.el.querySelector('#lb-code').textContent = info;
      this.url = await controllerUrl(info);
      this.#drawQr();
    } else if (what === 'error') {
      this.status = 'error';
      this.el.querySelector('#lb-status').textContent = info + ' (PC-spill virker fortsatt.)';
    }
    this.refresh();
  }

  #drawQr() {
    const qr = qrcode(0, 'M');
    qr.addData(this.url); qr.make();
    this.el.querySelector('#lb-qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    this.el.querySelector('#lb-url').textContent = this.url.replace(/^https?:\/\//, '');
  }

  refresh() {
    const list = this.roster();
    const icon = { phone: '📱', keyboard: '⌨️', gamepad: '🎮', touch: '📱' };
    let html = '';
    for (const p of list) {
      const color = '#' + p.color.toString(16).padStart(6, '0');
      const sub = p.kind === 'phone' ? (p.connected ? 'klar' : 'mistet kontakt') : p.keys || '';
      const img = this.actions.chars?.()[p.charIndex]?.img;
      html += `<div class="lb-p ${p.connected === false ? 'gone' : ''}">${img ? `<img class="lb-face" src="${img}" alt="">` : ''}<i style="background:${color}"></i>
        ${p.nameKey ? `<input class="lb-name" data-name="${p.nameKey}" value="${esc(p.name)}" maxlength="16" placeholder="Skriv navn" autocomplete="off" spellcheck="false" enterkeyhint="done" aria-label="Navn">` : `<span>${icon[p.kind]} ${esc(p.label)}</span>`}
        ${p.kind !== 'phone' && p.kind !== 'touch' ? `<button class="lb-x" data-remove="${p.id}" title="Fjern">✕</button>` : ''}
        <div class="lb-char"><button data-char="${p.id}" data-dir="-1">◀</button><b>${esc(p.charName || '')}</b><button data-char="${p.id}" data-dir="1">▶</button></div>
        <small>${p.what && p.kind !== 'touch' ? `${icon[p.kind]} ${p.what}: ` : ''}${sub}</small></div>`;
    }
    // galleri med alle karakterene; prikkene viser hvem som har valgt hvem
    const chars = this.actions.chars?.() || [];
    this.el.querySelector('#lb-chars').innerHTML = chars.map((c, i) => {
      const who = list.filter((p) => p.charIndex === i);
      const dots = who.map((p) => `<i style="background:#${p.color.toString(16).padStart(6, '0')}" title="${esc(p.label)}"></i>`).join('');
      return `<button class="lb-ch ${who.length ? 'on' : ''}" data-pick="${i}" style="--c:${c.color || '#f97316'}">
        <img src="${c.img}" alt=""><span>${dots}</span></button>`;
    }).join('');
    if (!isTouchDevice()) for (let i = list.length; i < MAX_PLAYERS; i++) html += `<div class="lb-p empty"><i></i>Ledig plass</div>`;
    // behold markøren i navnefeltet hvis noen skriver mens lobbyen tegnes på nytt
    const act = document.activeElement?.dataset?.name, pos = act && document.activeElement.selectionStart;
    this.el.querySelector('#lb-players').innerHTML = html;
    if (act) { const f = this.el.querySelector(`[data-name="${act}"]`); f?.focus(); f?.setSelectionRange(pos, pos); }
    this.el.querySelector('[data-practice="0"]').textContent = `Løp mot ${this.actions.robots()} roboter`;
    const kbCount = list.filter((p) => p.kind === 'keyboard').length;
    const addBtn = this.el.querySelector('#lb-add-kb');
    addBtn.disabled = kbCount >= 2 || list.length >= MAX_PLAYERS;
    addBtn.textContent = kbCount === 0 ? '+ Tastaturspiller' : kbCount === 1 ? '+ Tastaturspiller 2 (piltaster)' : 'To på tastaturet (maks)';
    this.el.querySelector('#lb-start').textContent = list.length ? `Start løp ▶` : 'Start løp med tastaturet ▶';
    if (this.status === 'open') this.el.querySelector('#lb-status').textContent = '';
    const sc = this.actions.secrets();
    this.el.querySelector('#lb-secrets').innerHTML = sc.total ? (sc.all
      ? `✨ Alle ${sc.total} skjulte funn er funnet! <button id="lb-reward">Les beskjeden</button><button id="lb-reset">Gjem dem igjen</button>`
      : `✨ Skjulte funn: ${sc.count} av ${sc.total}` + (sc.count ? ' <button id="lb-reset">Gjem dem igjen</button>' : '')) : '';
    const st = this.actions.settings();
    this.el.querySelectorAll('#lb-bane button').forEach((b) => b.classList.toggle('on', b.dataset.bane === this.actions.bane?.()));
    this.el.querySelectorAll('#lb-diff button').forEach((b) => b.classList.toggle('on', b.dataset.diff === st.difficulty));
    this.el.querySelectorAll('#lb-mode button').forEach((b) => b.classList.toggle('on', (b.dataset.practice === '1') === st.practice));
  }

  show() { this.el.classList.remove('hidden'); this.refresh(); }
  hide() { this.el.classList.add('hidden'); }
}

/** Forklaring på flerspiller: vises oppå lobbyen, både på PC og mobil. */
function showMultiplayerHelp() {
  const d = document.createElement('div');
  d.id = 'mp-help';
  d.innerHTML = `<div class="mp-card">
    <h2>👥 Slik spiller dere sammen</h2>
    <p>Opptil ${MAX_PLAYERS} spillere på samme skjerm. PC-en viser løpet, og mobilene er ratt.</p>
    <ol>
      <li><b>Åpne spillet på en PC.</b> Koble den gjerne til en TV, så alle ser godt.</li>
      <li><b>Skann QR-koden</b> på PC-skjermen med mobilkameraet. Alle skanner den samme koden, og mobilene bør være på samme wifi som PC-en.</li>
      <li><b>Skriv navnet ditt</b> og trykk «Bli med!». Velg figur med ◀ ▶.</li>
      <li><b>Trykk «Start løp»</b> når alle er med. Skjermen deles, så hver spiller får sin egen rute.</li>
      <li><b>Hold mobilen på tvers.</b> Venstre tommel svinger, høyre tommel har Gass, Brems og Angrep. Ved vannet kommer to store padleknapper: trykk annenhver gang.</li>
    </ol>
    <p><b>Uten mobil:</b> To kan dele tastaturet på PC-en, og håndkontroller virker også.</p>
    <p><b>Alene:</b> Åpne spillet rett på mobilen. Da kjører du mot robotene, og man kan ikke møte andre mobiler.</p>
    <button>Skjønner!</button></div>`;
  d.addEventListener('click', (e) => { if (e.target === d || e.target.tagName === 'BUTTON') d.remove(); });
  d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') d.remove(); }); // Enter skal ikke starte løpet
  document.body.append(d);
  d.querySelector('button').focus({ preventScroll: true });
}

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Lenken mobilene skal åpne. Lokalt: PC-ens adresse på wifi-nettet (https). På nett: samme adresse som spillet. */
async function controllerUrl(code) {
  const path = location.pathname.replace(/[^/]*$/, '') + 'controller.html?rom=' + code;
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    try {
      const lan = await (await fetch('lan.json', { cache: 'no-store' })).json();
      if (lan.ip) return lan.httpsPort ? `https://${lan.ip}:${lan.httpsPort}${path}` : `http://${lan.ip}:${location.port}${path}`;
    } catch { /* ikke lokal server */ }
  }
  return location.origin + path;
}
