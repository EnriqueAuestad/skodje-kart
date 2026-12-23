// Skilt med bilder av paret langs veien. Meldingen under bildet skifter for hver runde.
// Innhold: content/signs.json og bildene i assets/photos.
import * as THREE from 'three';

const toon = (c) => new THREE.MeshToonMaterial({ color: c });

function starGeometry(r = 0.6) {
  const sh = new THREE.Shape();
  for (let k = 0; k < 10; k++) {
    const a = Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    k ? sh.lineTo(x, y) : sh.moveTo(x, y);
  }
  return new THREE.ExtrudeGeometry(sh, { depth: 0.16, bevelEnabled: false });
}

function placeholder(i) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 340;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 512, 340); gr.addColorStop(0, '#fde68a'); gr.addColorStop(1, '#fb7185');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 340);
  g.fillStyle = '#fff'; g.font = '150px sans-serif'; g.textAlign = 'center'; g.fillText('★', 256, 200);
  g.font = 'bold 30px "Trebuchet MS", sans-serif'; g.fillStyle = '#7f1d1d';
  g.fillText(`Bilde ${i + 1}`, 256, 270); g.font = '22px "Trebuchet MS", sans-serif'; g.fillText('legg inn i assets/photos', 256, 305);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function captionTexture(text) {
  const c = document.createElement('canvas'); c.width = 768; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fffbeb'; g.fillRect(0, 0, 768, 128);
  g.fillStyle = '#7f1d1d'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 54; g.font = `bold ${size}px "Trebuchet MS", sans-serif`;
  while (g.measureText(text).width > 730 && size > 20) { size -= 3; g.font = `bold ${size}px "Trebuchet MS", sans-serif`; }
  g.fillText(text, 384, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class PhotoSigns {
  constructor(scene, world, cfg) {
    this.signs = []; this.lap = 0;
    const tr = world.track, n = tr.count, loader = new THREE.TextureLoader();
    (cfg?.skilt || []).forEach((s, i) => {
      let idx = Math.floor((s.andel ?? i / 6) * n) % n;
      const side = s.side || 1;
      const lat = side * (tr.halfWidth + 4.5);
      // flytt litt hvis det står noe annet der (bedehus, marked, telt ...)
      for (let k = 0; k < 40; k++) {
        const p = tr.samples[idx], t = tr.tangents[idx];
        const x = p.x - t.z * lat, z = p.z + t.x * lat;
        const busy = tr.water?.[idx] || world.plan.zones.some((zn) => world.plan.near(x, z, zn) < zn.r + 4) || world.collider.isInside(x, z, 3);
        if (!busy) break;
        idx = (idx + 6) % n;
      }
      const p = tr.samples[idx], t = tr.tangents[idx];
      const x = p.x - t.z * lat, z = p.z + t.x * lat;
      const g = new THREE.Group();
      g.position.set(x, tr.heightAt(x, z), z);
      // vender mot bilene som kommer, litt skrått inn mot veien
      g.rotation.y = Math.atan2(-t.x, -t.z) - side * 0.45;
      for (const sx of [-2.6, 2.6]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 6, 8), toon('#78350f'));
        post.position.set(sx, 3, -0.15); g.add(post);
      }
      const frame = new THREE.Mesh(new THREE.BoxGeometry(5.8, 4.8, 0.2), toon('#ffffff')); frame.position.y = 4.1; g.add(frame);
      const mat = new THREE.MeshBasicMaterial({ map: placeholder(i) });
      const photo = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.45), mat); photo.position.set(0, 4.6, 0.11); g.add(photo);
      if (s.bilde) loader.load(`assets/photos/${s.bilde}`, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace; mat.map = tex; mat.needsUpdate = true;
        // behold bildets form
        const a = tex.image.width / tex.image.height;
        photo.scale.set(Math.min(1, a / 1.507), Math.min(1, 1.507 / a), 1);
      }, undefined, () => { /* plassholder */ });
      const capMat = new THREE.MeshBasicMaterial({ map: captionTexture(s.tekster?.[0] || '') });
      const cap = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.93), capMat); cap.position.set(0, 2.3, 0.11); g.add(cap);
      // en gullstjerne på toppen
      const star = new THREE.Mesh(starGeometry(), toon('#facc15'));
      star.position.set(0, 7.0, -0.08); g.add(star);
      scene.add(g);
      this.signs.push({ s, capMat, g });
    });
  }

  /** Vis meldingen for runde «lap» (1, 2, 3). */
  setLap(lap) {
    if (lap === this.lap) return;
    this.lap = lap;
    for (const { s, capMat } of this.signs) {
      const txt = s.tekster?.[Math.min(lap, s.tekster.length) - 1] ?? '';
      capMat.map?.dispose(); capMat.map = captionTexture(txt); capMat.needsUpdate = true;
    }
  }
}
