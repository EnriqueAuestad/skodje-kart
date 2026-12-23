// Kontroll på PC: tastatur (én eller to spillere på samme tastatur) og håndkontroller (gamepad).
// Mobilkontrolleren (net.js) gir samme slags input: { steer -1..1, throttle 0..1, brake, drift, item, pl, pr }.
// pl / pr = nytt padletak på venstre / høyre side (kajakk): sant i ett fysikk-steg per trykk.

// Tastene beskrives med e.code, så det virker likt på norsk og engelsk tastatur.
export const KEY_SCHEMES = {
  // alene på tastaturet: begge sider virker
  solo: {
    left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], gas: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'],
    drift: ['Space', 'ShiftLeft', 'ShiftRight'], item: ['KeyE', 'ControlLeft', 'ControlRight'],
    help: '←/→ eller A/D: styr · <b>Mellomrom</b>: drift · <b>E</b>: gjenstand · ↓/S: rygg',
  },
  // to spillere på ett tastatur
  wasd: {
    left: ['KeyA'], right: ['KeyD'], gas: ['KeyW'], brake: ['KeyS'], drift: ['Space', 'ShiftLeft'], item: ['KeyE', 'KeyQ'],
    help: '<b>A/D</b>: styr · <b>Mellomrom</b>: drift · <b>E</b>: gjenstand · <b>S</b>: rygg',
  },
  arrows: {
    left: ['ArrowLeft'], right: ['ArrowRight'], gas: ['ArrowUp'], brake: ['ArrowDown'],
    drift: ['ShiftRight', 'Slash', 'Numpad0'], item: ['ControlRight', 'Period', 'NumpadDecimal'],
    help: '<b>←/→</b>: styr · <b>høyre Shift</b> eller <b>-</b>: drift · <b>høyre Ctrl</b> eller <b>.</b>: gjenstand · <b>↓</b>: rygg',
  },
};

const pressed = new Set();
// hvert tastetrykk i rekkefølge, så korte trykk (padletak) ikke går tapt når bildet henger litt
const taps = []; let tapNr = 0;
const PREVENT = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Slash', 'Period']);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (PREVENT.has(e.code)) e.preventDefault();
  pressed.add(e.code);
  if (!e.repeat) { taps.push({ code: e.code, nr: ++tapNr }); if (taps.length > 32) taps.shift(); }
});
addEventListener('keyup', (e) => pressed.delete(e.code));
addEventListener('blur', () => pressed.clear());
const any = (codes) => codes.some((c) => pressed.has(c));

export const settings = { autoGas: true };

export class KeyboardInput {
  constructor(scheme = 'solo') { this.kind = 'keyboard'; this.setScheme(scheme); this.seen = tapNr; this.strokes = []; }
  setScheme(name) { this.schemeName = name; this.k = KEY_SCHEMES[name]; }
  read() {
    const k = this.k;
    // padling: hvert nytt trykk på venstre/høyre er ett tak (ett tak per fysikk-steg)
    for (const t of taps) if (t.nr > this.seen) { this.seen = t.nr; if (k.left.includes(t.code)) this.strokes.push('L'); else if (k.right.includes(t.code)) this.strokes.push('R'); }
    if (this.strokes.length > 4) this.strokes.splice(0, this.strokes.length - 4);
    const s = this.strokes.shift(), pl = s === 'L', pr = s === 'R';
    return {
      pl, pr,
      steer: (any(k.right) ? 1 : 0) - (any(k.left) ? 1 : 0),
      throttle: settings.autoGas || any(k.gas) ? 1 : 0,
      brake: any(k.brake),
      drift: any(k.drift),
      item: any(k.item),
    };
  }
}

// ---------------- håndkontroll ----------------
// Standard oppsett (Xbox/PlayStation): 0=A/✕ 1=B/○ 2=X/□ 3=Y/△ 4=LB 5=RB 6=LT 7=RT 8=Back 9=Start 14=← 15=→
export const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, LEFT: 14, RIGHT: 15 };

export function getPad(index) { return (navigator.getGamepads?.() || [])[index] || null; }
const btn = (pad, i) => !!pad?.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.3);

export class GamepadInput {
  constructor(index) { this.kind = 'gamepad'; this.index = index; this.prevL = false; this.prevR = false; }
  read() {
    const p = getPad(this.index);
    if (!p) return { steer: 0, throttle: 0, brake: false, drift: false, item: false };
    // padling: spaken eller pilene til siden, eller LT/RT (ett tak per trykk)
    const ax = p.axes[0] || 0;
    const L = ax < -0.55 || btn(p, PAD.LEFT) || btn(p, PAD.LT), R = ax > 0.55 || btn(p, PAD.RIGHT) || btn(p, PAD.RT);
    const pl = L && !this.prevL, pr = R && !this.prevR;
    this.prevL = L; this.prevR = R;
    let steer = p.axes[0] || 0;
    steer = Math.abs(steer) < 0.15 ? 0 : (steer - Math.sign(steer) * 0.15) / 0.85; // dødsone
    if (btn(p, PAD.LEFT)) steer = -1;
    if (btn(p, PAD.RIGHT)) steer = 1;
    return {
      steer, pl, pr,
      throttle: 1,
      brake: btn(p, PAD.B) || btn(p, PAD.LT),
      drift: btn(p, PAD.RB) || btn(p, PAD.RT) || btn(p, PAD.A),
      item: btn(p, PAD.X) || btn(p, PAD.LB) || btn(p, PAD.Y),
    };
  }
}

/** Finner nye knappetrykk på alle håndkontroller (for lobbyen). Returnerer [{index, button}]. */
const prevButtons = new Map();
export function padPresses() {
  const out = [];
  for (const p of navigator.getGamepads?.() || []) {
    if (!p) continue;
    const prev = prevButtons.get(p.index) || [];
    const now = p.buttons.map((b) => b.pressed);
    now.forEach((v, i) => { if (v && !prev[i]) out.push({ index: p.index, button: i }); });
    prevButtons.set(p.index, now);
  }
  return out;
}

/** Tastetrykk som ikke er kjøring (lobby, panel osv.). */
export function onKeyAction(fn) {
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.repeat) return;
    fn(e.code, e);
  });
}
