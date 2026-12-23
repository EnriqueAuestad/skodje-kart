// Spill rett på mobilen: kontrollene ligger oppå spillbildet.
// Venstre tommel: glidebryter til sidene. Slipper du, går den tilbake til midten og bilen kjører rett frem.
// Høyre tommel: knapper som på en DS. Gass, Brems og Angrep (gjenstand).
// Pauseknappen øverst i midten er et vanlig pausetegn (samme størrelse og stil som før).

/** Er dette en mobil/nettbrett med berøringsskjerm? (?mobil=1 tvinger det på, ?mobil=0 av) */
export function isTouchDevice() {
  const p = new URLSearchParams(location.search).get('mobil');
  if (p === '1') return true;
  if (p === '0') return false;
  return matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}

// Tastatur i tillegg, så mobilversjonen kan prøves på PC: piler/WASD styrer, ↑/W = A, ↓/S = B, E/Ctrl = X
const keys = new Set();
addEventListener('keydown', (e) => { if (e.target.tagName !== 'INPUT') keys.add(e.code); });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const k = (...codes) => codes.some((c) => keys.has(c));

// Pausetegn: to loddrette streker
const PAUSE_ICON = `<svg viewBox="0 0 40 40" aria-hidden="true">
  <rect x="10" y="8" width="7" height="24" rx="1.5" fill="currentColor"/>
  <rect x="23" y="8" width="7" height="24" rx="1.5" fill="currentColor"/>
</svg>`;

// Hvor myk styringen er: 1 = som før (rett linje), høyere tall = mindre følsom rundt midten.
const STEER_CURVE = 1.5;

export class TouchInput {
  constructor() {
    this.kind = 'touch';
    this.steer = 0; this.gas = false; this.brake = false; this.attack = false;
    this.prevL = false; this.prevR = false;
  }
  read() {
    // kajakk: glidebryteren helt ut til en side = ett padletak
    const kl = k('ArrowLeft', 'KeyA'), kr = k('ArrowRight', 'KeyD');
    const steer = this.steer || (kr ? 1 : 0) - (kl ? 1 : 0);
    const L = steer < -0.55, R = steer > 0.55;
    const pl = L && !this.prevL, pr = R && !this.prevR;
    this.prevL = L; this.prevR = R;
    const gas = this.gas || k('ArrowUp', 'KeyW', 'Space');
    const brake = this.brake || k('ArrowDown', 'KeyS');
    const item = this.attack || k('KeyE', 'ControlLeft', 'ControlRight');
    // litt mindre følsom styring: små bevegelser gir mindre sving, helt ute gir fortsatt full sving
    const soft = Math.sign(steer) * Math.abs(steer) ** STEER_CURVE;
    return { steer: soft, throttle: gas ? 1 : 0, brake, drift: false, item, pl, pr };
  }
}

/** Lager kontrollene på skjermen. actions: { pause(), resume(), toLobby() } */
export class TouchControls {
  constructor(input, actions) {
    this.input = input; this.actions = actions;
    document.body.classList.add('touch');
    const el = this.el = document.createElement('div');
    el.id = 'touch';
    el.className = 'hidden';
    el.innerHTML = `
      <div class="tc-slider" id="tc-slider">
        <div class="tc-track"><span>◀</span><span>▶</span></div>
        <div class="tc-knob" id="tc-knob"></div>
      </div>
      <div class="tc-pad">
        <button class="tc-btn tc-x" data-k="attack">Angrep</button>
        <button class="tc-btn tc-a" data-k="gas">Gass</button>
        <button class="tc-btn tc-b" data-k="brake">Brems</button>
      </div>
      <button class="tc-pause" id="tc-pause" title="Pause">${PAUSE_ICON}</button>
      <div class="tc-menu hidden" id="tc-menu">
        <div class="tc-menu-card">
          <h2>Pause</h2>
          <button id="tc-resume">Fortsett ▶</button>
          <button id="tc-lobby">Til lobbyen</button>
        </div>
      </div>`;
    document.body.append(el);
    this.#slider();
    for (const b of el.querySelectorAll('.tc-btn')) this.#hold(b, b.dataset.k);
    el.querySelector('#tc-pause').addEventListener('click', () => this.pause());
    el.querySelector('#tc-resume').addEventListener('click', () => this.resume());
    el.querySelector('#tc-lobby').addEventListener('click', () => { this.#closeMenu(); actions.toLobby(); });
    addEventListener('contextmenu', (e) => { if (e.target.closest('#touch')) e.preventDefault(); });
  }

  show() { this.el.classList.remove('hidden'); }
  hide() { this.el.classList.add('hidden'); this.#closeMenu(); this.#release(); }

  pause() { this.setPaused(true); this.actions.pause(); }
  resume() { this.setPaused(false); this.actions.resume(); }
  /** Vis/skjul pausemenyen uten å si fra (brukes når PC-en forteller at spillet står på pause). */
  setPaused(on) {
    if (on) this.#release();
    this.el.querySelector('#tc-menu').classList.toggle('hidden', !on);
  }
  /** Kajakk på kontrollsiden: skjul glidebryter og knapper (padleknappene tar over), behold pause. */
  setKayak(on) { this.el.classList.toggle('kayak', on); if (on) this.#release(); }
  #closeMenu() { this.el.querySelector('#tc-menu').classList.add('hidden'); }

  #release() {
    const i = this.input;
    i.steer = 0; i.gas = false; i.brake = false; i.attack = false;
    this.el.querySelector('#tc-knob').style.transform = 'translateX(0)';
    this.el.querySelectorAll('.tc-btn.down').forEach((b) => b.classList.remove('down'));
  }

  // venstre: glidebryter. Tommelen kan sette seg ned hvor som helst i feltet og dra til sidene.
  #slider() {
    const zone = this.el.querySelector('#tc-slider'), knob = this.el.querySelector('#tc-knob');
    let id = null, startX = 0;
    const set = (v) => {
      this.input.steer = Math.max(-1, Math.min(1, v));
      const half = zone.querySelector('.tc-track').clientWidth / 2 - knob.clientWidth / 2;
      knob.style.transform = `translateX(${this.input.steer * half}px)`;
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault(); id = e.pointerId; startX = e.clientX;
      try { zone.setPointerCapture(id); } catch { /* ok */ }
      zone.classList.add('on');
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const half = zone.querySelector('.tc-track').clientWidth / 2 - knob.clientWidth / 2;
      set((e.clientX - startX) / Math.max(40, half));
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; zone.classList.remove('on');
      knob.classList.add('back'); set(0); // tilbake til midten = rett frem
      setTimeout(() => knob.classList.remove('back'), 160);
    };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
  }

  #hold(el, key) {
    const down = (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch { /* ok */ }
      this.input[key] = true; el.classList.add('down'); navigator.vibrate?.(12);
    };
    const up = () => { this.input[key] = false; el.classList.remove('down'); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
  }
}
