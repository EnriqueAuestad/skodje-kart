// Navn i løpet: tilfeldige robotnavn (content/robotnavn.json) og navneskilt over bilene.
import * as THREE from 'three';

const NAMES = (await (await fetch('content/robotnavn.json', { cache: 'no-store' })).json()).bokstaver;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
let last = new Set(); // navnene fra forrige løp, så de ikke kommer to ganger på rad

/** n forskjellige navn med samme forbokstav på begge ordene, f.eks. «Beate Brunost». */
export function robotNames(n) {
  const letters = Object.keys(NAMES);
  for (let i = letters.length - 1; i > 0; i--) { // stokk bokstavene
    const j = Math.floor(Math.random() * (i + 1)); [letters[i], letters[j]] = [letters[j], letters[i]];
  }
  const out = letters.slice(0, n).map((l) => {
    let name;
    for (let t = 0; t < 10; t++) { name = `${pick(NAMES[l].fornavn)} ${pick(NAMES[l].ord)}`; if (!last.has(name)) break; }
    return name;
  });
  last = new Set(out);
  return out;
}

/** Lite navneskilt som svever over bilen. */
export function nameTag(text) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const font = 'bold 40px "Trebuchet MS", "Segoe UI", sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 36; c.height = 60;
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(15,23,42,.65)';
  g.beginPath(); if (g.roundRect) g.roundRect(0, 0, c.width, c.height, 18); else g.rect(0, 0, c.width, c.height); g.fill();
  g.fillStyle = '#fff'; g.fillText(text, c.width / 2, c.height / 2 + 2);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  s.scale.set(0.55 * c.width / c.height, 0.55, 1); s.position.y = 2.9;
  s.userData.free = () => { map.dispose(); s.material.dispose(); };
  return s;
}
