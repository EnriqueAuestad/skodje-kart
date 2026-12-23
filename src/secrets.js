// Skjulte funn (inside jokes). Innhold: content/secrets.json. Hva som er funnet huskes i nettleseren.
import * as THREE from 'three';
import { synth } from './audio.js';

const toon = (c) => new THREE.MeshToonMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.25) });
const KEY = 'skodjeKart.funn';

function shape(form) {
  const g = new THREE.Group();
  switch (form) {
    case 'kopp': {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 0.7, 14), toon('#ffffff')); g.add(c);
      const h = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 6, 12), toon('#ffffff')); h.position.x = 0.5; g.add(h);
      const k = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.05, 14), toon('#7c4a26')); k.position.y = 0.33; g.add(k);
      break;
    }
    case 'vaffel': {
      for (let i = 0; i < 5; i++) { const h = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), toon('#f59e0b')); h.scale.set(1, 1, 0.3); h.position.set(Math.cos(i * 1.257) * 0.35, Math.sin(i * 1.257) * 0.35, 0); g.add(h); }
      break;
    }
    case 'gitar': {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 10), toon('#b45309')); b.scale.set(1, 1.2, 0.35); g.add(b);
      const n = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.06), toon('#78350f')); n.position.y = 0.75; g.add(n);
      break;
    }
    case 'kokos': {
      const k = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), toon('#78350f')); g.add(k);
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), toon('#ffffff')); w.position.y = 0.05; g.add(w);
      break;
    }
    case 'stein': { g.add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.5, 0), toon('#a8a29e'))); break; }
    case 'hjerte': {
      for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), toon('#e11d48')); b.position.set(s * 0.2, 0.1, 0); g.add(b); }
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.6, 12), toon('#e11d48')); t.rotation.z = Math.PI; t.position.y = -0.25; g.add(t);
      break;
    }
    case 'bolle': { const b = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), toon('#d97706')); b.scale.y = 0.6; g.add(b); break; }
    default: { const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), toon('#facc15')); g.add(s); }
  }
  g.scale.setScalar(1.4);
  return g;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,245,200,.9)'); gr.addColorStop(1, 'rgba(255,245,200,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

export class Secrets {
  constructor(scene, world, cfg, places = null) {
    this.cfg = cfg || {}; this.items = []; this.t = 0;
    this.found = new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
    this.onFound = () => {}; this.onAll = () => {};
    const tr = world.track, n = tr.count, glow = glowTexture();
    for (const f of this.cfg.funn || []) {
      const idx = Math.floor((f.andel ?? 0) * n) % n, p = tr.samples[idx], t = tr.tangents[idx];
      // ikke inne i et hus eller en vegg (f.eks. bedehuset): prøv nærmere veien, ellers den andre siden
      const bad = (x, z) => world.collider.isInside(x, z, 2) || !!places?.blocked?.(x, z, 2.5);
      let x, z;
      for (const sd of [1, -1]) {
        const lat = sd * (f.side || 1) * (f.avstand ?? 14);
        x = p.x - t.z * lat; z = p.z + t.x * lat;
        for (let k = 0; k < 10 && bad(x, z); k++) { const l2 = lat * (1 - 0.06 * (k + 1)); x = p.x - t.z * l2; z = p.z + t.x * l2; }
        if (!bad(x, z)) break;
      }
      const g = new THREE.Group(); g.position.set(x, tr.heightAt(x, z) + 1.6, z);
      g.add(shape(f.form));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
      halo.scale.set(3.2, 3.2, 1); g.add(halo);
      scene.add(g);
      this.items.push({ f, g, x, z });
    }
    this.#refresh();
  }

  get total() { return this.items.length; }
  get count() { return this.items.filter((i) => this.found.has(i.f.id)).length; }
  get allFound() { return this.total > 0 && this.count === this.total; }

  #refresh() { for (const i of this.items) i.g.visible = !this.found.has(i.f.id); }
  reset() { this.found.clear(); localStorage.removeItem(KEY); this.#refresh(); }

  /** Spillere som kjører borti en ting finner den. */
  check(karts) {
    for (const i of this.items) {
      if (this.found.has(i.f.id)) continue;
      for (const k of karts) {
        if (!k.isHuman) continue;
        if (Math.hypot(k.pos.x - i.x, k.pos.z - i.z) < 2.8) {
          this.found.add(i.f.id); localStorage.setItem(KEY, JSON.stringify([...this.found]));
          i.g.visible = false;
          synth([[784, 0.1], [988, 0.1], [1175, 0.1], [1568, 0.3]], { type: 'triangle', volume: 0.1 });
          this.onFound(k, i.f, this.count, this.total);
          if (this.allFound) setTimeout(() => this.onAll(), 2500);
          break;
        }
      }
    }
  }

  animate(dt) {
    this.t += dt;
    for (const [n, i] of this.items.entries()) {
      if (!i.g.visible) continue;
      i.g.children[0].rotation.y = this.t * 1.5 + n;
      i.g.children[0].position.y = Math.sin(this.t * 2 + n) * 0.25;
    }
  }
}
