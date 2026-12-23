// Høydekart: Kartverket-terrenget, men glattet ut langs løypa så veien blir jevn.
// Ett tall per 2 meter. Brukes både til bakken som tegnes og til hvor høyt bilen står.

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class HeightField {
  constructor(terrain, track, { cell = 2, margin = 300, flat = 5, blend = 24, extra = [] } = {}) {
    this.t = terrain;
    this.cell = cell;
    const w = (terrain.nx - 1) * terrain.dx, d = (terrain.nz - 1) * terrain.dz;
    this.x0 = terrain.x0 - margin; this.z0 = terrain.z0 - margin;
    this.nx = Math.ceil((w + 2 * margin) / cell) + 1;
    this.nz = Math.ceil((d + 2 * margin) / cell) + 1;
    const N = this.nx * this.nz;
    const dist = new Float32Array(N).fill(1e9), roadY = new Float32Array(N);

    // «stemple» løypa inn: for hver celle nær veien, husk avstand og veihøyde
    const R = track.halfWidth + flat + blend;
    const rc = Math.ceil(R / cell);
    // extra: ekstra punkter som skal være flate som veien (snarveien gjennom bedehuset)
    for (const p of [...track.samples, ...extra]) {
      const ci = Math.round((p.x - this.x0) / cell), cj = Math.round((p.z - this.z0) / cell);
      for (let j = cj - rc; j <= cj + rc; j++) {
        if (j < 0 || j >= this.nz) continue;
        for (let i = ci - rc; i <= ci + rc; i++) {
          if (i < 0 || i >= this.nx) continue;
          const x = this.x0 + i * cell, z = this.z0 + j * cell;
          const dd = Math.hypot(x - p.x, z - p.z), k = j * this.nx + i;
          if (dd < dist[k]) { dist[k] = dd; roadY[k] = p.y; }
        }
      }
    }
    this.h = new Float32Array(N);
    this.roadDist = dist;
    const inner = track.halfWidth + flat;
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const k = j * this.nx + i, x = this.x0 + i * cell, z = this.z0 + j * cell;
      const raw = this.raw(x, z);
      const b = smoothstep(inner, inner + blend, dist[k]);
      this.h[k] = dist[k] > 1e8 ? raw : roadY[k] * (1 - b) + raw * b;
    }
  }

  /** Uglattet terrenghøyde fra Kartverket-rutenettet. */
  raw(x, z) {
    const t = this.t;
    let gx = (x - t.x0) / t.dx, gz = (z - t.z0) / t.dz;
    gx = Math.min(Math.max(gx, 0), t.nx - 1.001); gz = Math.min(Math.max(gz, 0), t.nz - 1.001);
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, H = t.h, n = t.nx;
    return H[j * n + i] * (1 - fx) * (1 - fz) + H[j * n + i + 1] * fx * (1 - fz) +
      H[(j + 1) * n + i] * (1 - fx) * fz + H[(j + 1) * n + i + 1] * fx * fz;
  }

  /** Terrengtype (0 åpent, 1 skog, 2 sjø, 3 dyrket mark, 4 tettsted, 5 myr, 6 åpent område). */
  type(x, z) {
    const t = this.t;
    const i = Math.round(Math.min(Math.max((x - t.x0) / t.dx, 0), t.nx - 1));
    const j = Math.round(Math.min(Math.max((z - t.z0) / t.dz, 0), t.nz - 1));
    return t.type[j * t.nx + i];
  }

  at(x, z) {
    let gx = (x - this.x0) / this.cell, gz = (z - this.z0) / this.cell;
    gx = Math.min(Math.max(gx, 0), this.nx - 1.001); gz = Math.min(Math.max(gz, 0), this.nz - 1.001);
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, H = this.h, n = this.nx;
    return H[j * n + i] * (1 - fx) * (1 - fz) + H[j * n + i + 1] * fx * (1 - fz) +
      H[(j + 1) * n + i] * (1 - fx) * fz + H[(j + 1) * n + i + 1] * fx * fz;
  }

  /** Høyden slik terrengflaten faktisk er tegnet (hver 2. celle, trekanter), så ting kan ligge oppå den. */
  meshAt(x, z) {
    const s = 2 * this.cell, nxm = Math.floor((this.nx - 1) / 2), nzm = Math.floor((this.nz - 1) / 2);
    let gx = (x - this.x0) / s, gz = (z - this.z0) / s;
    gx = Math.min(Math.max(gx, 0), nxm - 0.001); gz = Math.min(Math.max(gz, 0), nzm - 0.001);
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j;
    const H = (a, b) => this.h[(b * 2) * this.nx + a * 2];
    const ha = H(i, j), hb = H(i + 1, j), hc = H(i, j + 1), hd = H(i + 1, j + 1);
    return fx + fz < 1 ? ha + (hb - ha) * fx + (hc - ha) * fz : hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fz);
  }

  /** Avstand til løypa (grovt, fra rutenettet). */
  distToRoad(x, z) {
    const i = Math.round((x - this.x0) / this.cell), j = Math.round((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return 1e9;
    return this.roadDist[j * this.nx + i];
  }
}
