// Lite kart i hjørnet som viser løypa og hvor bilene er.
export class Minimap {
  constructor(canvas, track, landmarks = []) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.track = track;
    const xs = track.samples.map((p) => p.x), zs = track.samples.map((p) => p.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const pad = 14, W = canvas.width, H = canvas.height;
    this.s = Math.min((W - 2 * pad) / (maxX - minX), (H - 2 * pad) / (maxZ - minZ));
    this.ox = (W - (maxX - minX) * this.s) / 2 - minX * this.s;
    this.oz = (H - (maxZ - minZ) * this.s) / 2 - minZ * this.s;
    // bakgrunn tegnes én gang
    this.bg = document.createElement('canvas'); this.bg.width = W; this.bg.height = H;
    const g = this.bg.getContext('2d');
    g.lineCap = g.lineJoin = 'round';
    for (const [w, col] of [[9, 'rgba(15,23,42,.55)'], [5, '#f8fafc']]) {
      g.strokeStyle = col; g.lineWidth = w; g.beginPath();
      track.samples.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...this.xy(p.x, p.z)));
      g.closePath(); g.stroke();
    }
    // vannetappen (kajakk): blå
    if (track.hasWater) {
      g.strokeStyle = '#38bdf8'; g.lineWidth = 5; g.beginPath();
      let on = false;
      track.samples.forEach((p, i) => {
        if (track.water[i]) { g[on ? 'lineTo' : 'moveTo'](...this.xy(p.x, p.z)); on = true; } else on = false;
      });
      g.stroke();
    }
    // snarveier: brun stiplet linje
    g.setLineDash([3, 3]); g.strokeStyle = '#92400e'; g.lineWidth = 3;
    for (const sc of track.shortcuts || []) { g.beginPath(); const P = sc.pts || [sc.a, sc.b]; g.moveTo(...this.xy(P[0].x, P[0].z)); for (const q of P.slice(1)) g.lineTo(...this.xy(q.x, q.z)); g.stroke(); }
    g.setLineDash([]);
    const p0 = track.samples[0]; g.fillStyle = '#111'; g.fillRect(...this.xy(p0.x, p0.z).map((v) => v - 4), 8, 8);
    g.font = 'bold 10px sans-serif'; g.textAlign = 'center';
    for (const l of landmarks) {
      const [x, y] = this.xy(l.x, l.z);
      g.fillStyle = '#1e3a8a'; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
    }
  }
  xy(x, z) { return [this.ox + x * this.s, this.oz + z * this.s]; }

  draw(karts) {
    const g = this.g;
    g.clearRect(0, 0, this.c.width, this.c.height);
    g.drawImage(this.bg, 0, 0);
    for (const k of karts) {
      const [x, y] = this.xy(k.pos.x, k.pos.z);
      g.fillStyle = k.colorCss || '#f97316'; g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.stroke();
    }
  }
}
