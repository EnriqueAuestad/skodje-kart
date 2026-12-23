// Bilder av karakterene til lobbyen: hver figur tegnes én gang i 3D og lagres som et bilde.
// Figurene bygges fra content/characters.json, så endrer du en karakter der, endres bildet også.
import * as THREE from 'three';
import { makePerson } from './places.js';

export function makePortraits(chars, { w = 220, h = 280 } = {}) {
  const canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.setSize(w, h, false); r.outputColorSpace = THREE.SRGBColorSpace;
  r.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.9));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.6); sun.position.set(2, 4, 5); scene.add(sun);
  const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 50);
  cam.position.set(0.7, 1.5, 4.7); cam.lookAt(0, 1.12, 0);
  const out = [];
  for (const ch of chars) {
    // samme figur som står i Gode bønner-teltet: genser, hår, briller, kjole osv.
    const p = makePerson({ bukse: '#1f2937', ...ch });
    p.rotation.y = 0.35;
    scene.add(p);
    r.render(scene, cam);
    out.push(canvas.toDataURL('image/png'));
    scene.remove(p);
  }
  r.dispose();
  return out;
}
