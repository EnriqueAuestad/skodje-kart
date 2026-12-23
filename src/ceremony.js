// Premieseremoni etter løpet: de tre beste på en pall ved Gode bønner-teltet. Vinneren løfter en stor kaffekopp,
// de ansatte jubler og kaster kokos. Varer ca. 8 sekunder (Enter hopper over), så kommer resultatlista.
import * as THREE from 'three';
import { isTouchDevice } from './touch.js';
import { makePerson } from './places.js';
import { playSound, FALLBACK } from './audio.js';

const toon = (c) => new THREE.MeshToonMaterial({ color: c });
const DURATION = 8.5;

function numberTex(n, color) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fff'; g.font = 'bold 96px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function trophy() {
  const g = new THREE.Group(), gold = new THREE.MeshToonMaterial({ color: '#facc15', emissive: '#4a3500' });
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.38, 0.85, 18), gold); g.add(cup);
  const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 18), toon('#5b2e12')); coffee.position.y = 0.4; g.add(coffee);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.07, 8, 14), gold); handle.position.x = 0.62; g.add(handle);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 0.15, 14), gold); foot.position.y = -0.5; g.add(foot);
  for (const x of [-0.15, 0.15]) {
    const steam = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.03, 6, 10, Math.PI * 1.3), toon('#ffffff'));
    steam.position.set(x, 0.75, 0); g.add(steam);
  }
  return g;
}

export class Ceremony {
  constructor(scene, world, places, capEl) {
    this.scene = scene; this.world = world; this.places = places; this.capEl = capEl;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 3000);
    this.active = false;
    const tr = world.track, i = 4, p = tr.samples[i], t = tr.tangents[i], lat = 15;
    this.center = new THREE.Vector3(p.x - t.z * lat, 0, p.z + t.x * lat);
    this.center.y = tr.heightAt(this.center.x, this.center.z);
    // retning mot veien
    this.toRoad = new THREE.Vector3(p.x - this.center.x, 0, p.z - this.center.z).normalize();
  }

  start(results) {
    this.stop();
    this.active = true; this.time = 0; this.burstT = 0;
    const g = this.group = new THREE.Group();
    g.position.copy(this.center); g.rotation.y = Math.atan2(this.toRoad.x, this.toRoad.z);
    this.scene.add(g);
    const blocks = [[0, 1.6, '#f59e0b', 1], [-2.3, 1.1, '#94a3b8', 2], [2.3, 0.7, '#b45309', 3]];
    this.people = [];
    for (const [x, h, col, place] of blocks) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.2, h, 2.2), [toon(col), toon(col), toon(col), toon(col), new THREE.MeshToonMaterial({ map: numberTex(place, col) }), toon(col)]);
      b.position.set(x, h / 2, 0); g.add(b);
      const r = results[place - 1];
      if (!r) continue;
      const person = makePerson({ ...(r.kart.character || {}), genser: r.kart.colorCss || '#2563eb' });
      person.position.set(x, h, 0); g.add(person);
      this.people.push({ person, place, h });
      if (place === 1) { const cup = trophy(); cup.position.set(0, 2.7, 0.2); person.add(cup); this.cup = cup; }
    }
    const carpet = new THREE.Mesh(new THREE.BoxGeometry(9, 0.08, 4), toon('#b91c1c')); carpet.position.y = 0.04; g.add(carpet);
    const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    this.capEl.innerHTML = `🏆 ${esc(results[0]?.kart.name)} vant!<small>${results.slice(1, 3).map((r) => `${r.place}. ${esc(r.kart.name)}`).join(' · ')}<br>${isTouchDevice() ? 'Trykk på skjermen for å gå videre' : 'Enter: hopp over'}</small>`;
    this.capEl.classList.remove('hidden');
    this.music = playSound('seremoni', { volume: 0.8, fallback: FALLBACK.seier });
    this.places.cheer = DURATION; this.places.cafeBoost = 0.5;
  }

  get done() { return this.active && this.time >= DURATION; }

  update(dt, aspect) {
    if (!this.active) return;
    this.time += dt;
    const t = this.time;
    for (const { person, place, h } of this.people) {
      person.position.y = h + Math.abs(Math.sin(t * (place === 1 ? 6 : 4) + place)) * (place === 1 ? 0.5 : 0.25);
      person.rotation.y = Math.sin(t * 1.5 + place) * 0.3;
    }
    if (this.cup) this.cup.rotation.z = Math.sin(t * 5) * 0.2;
    this.burstT -= dt;
    if (this.burstT <= 0) { this.burstT = 1.1; const c = this.center; this.places.flakes.burst(c.x + (Math.random() - 0.5) * 4, c.y + 6, c.z + (Math.random() - 0.5) * 4, 120, 6); }
    // kamera som sveiper rundt pallen
    const a = -0.9 + Math.min(1, t / DURATION) * 1.8;
    const dir = this.toRoad.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    const dist = 11 - Math.min(1, t / 3) * 3;
    this.camera.position.set(this.center.x + dir.x * dist, this.center.y + 3.2 + Math.sin(t * 0.6) * 0.5, this.center.z + dir.z * dist);
    this.camera.lookAt(this.center.x, this.center.y + 2.4, this.center.z);
    this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
  }

  stop() {
    if (this.group) this.scene.remove(this.group);
    this.group = null; this.cup = null; this.active = false;
    this.capEl.classList.add('hidden');
    this.music?.stop(); this.music = null;
    if (this.places) { this.places.cafeBoost = 0; }
  }
}
