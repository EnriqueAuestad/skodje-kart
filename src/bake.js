// Slår sammen faste biter (som aldri flytter seg) til noen få store biter, så grafikkortet
// får mye færre ting å tegne. Ser helt likt ut. Brukes på stedene langs løypa (places.js).
// Bare helt vanlige, ugjennomsiktige biter slås sammen. Alt som beveger seg, blinker,
// er gjennomsiktig eller er en partikkel/sprite, står urørt.
import * as THREE from 'three';

const PLAIN = new Set(['MeshToonMaterial', 'MeshLambertMaterial', 'MeshBasicMaterial', 'MeshStandardMaterial', 'MeshPhongMaterial']);
const hex = (c) => (c ? c.getHexString() : '-');
const id = (t) => (t ? t.uuid : '-');

/** Nøkkel for materialer som ser like ut. null = skal ikke slås sammen. */
function matKey(m) {
  if (!m || Array.isArray(m) || !PLAIN.has(m.type)) return null;
  if (m.transparent || m.opacity < 1 || m.alphaTest > 0 || m.alphaMap || m.normalMap || m.bumpMap || m.envMap
    || m.vertexColors || m.wireframe || m.polygonOffset || m.onBeforeCompile?.toString() !== THREE.Material.prototype.onBeforeCompile.toString()
    || m.clippingPlanes || m.displacementMap) return null;
  return [m.type, hex(m.color), hex(m.emissive), id(m.map), id(m.emissiveMap), id(m.gradientMap), id(m.aoMap), id(m.lightMap),
    m.side, m.flatShading, m.depthTest, m.depthWrite, m.fog, m.toneMapped, m.blending, m.colorWrite,
    m.emissiveIntensity, m.specular ? hex(m.specular) : '', m.shininess ?? '', m.roughness ?? '', m.metalness ?? ''].join('|');
}

/** Gjør geometrien klar: posisjon, normal og uv (lager tomme uv-er om de mangler), med indeks. */
function prep(geo, matrix) {
  const g = new THREE.BufferGeometry();
  const pos = geo.attributes.position, n = pos.count;
  if (!pos || pos.itemSize !== 3) return null;
  g.setAttribute('position', pos.clone());
  if (geo.attributes.normal) g.setAttribute('normal', geo.attributes.normal.clone());
  else return null;
  g.setAttribute('uv', geo.attributes.uv ? geo.attributes.uv.clone() : new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  let idx = geo.index ? Array.from(geo.index.array) : Array.from({ length: n }, (_, i) => i);
  // (geometri-grupper betyr bare noe med flere materialer, og slike er allerede sortert bort)
  g.applyMatrix4(matrix);
  // speilvendt (negativ skala): snu trekantene så forsiden fortsatt peker ut
  if (matrix.determinant() < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  g.userData.idx = idx;
  return g;
}

function merge(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.userData.idx.length; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2);
  const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array.subarray(0, c * 3), vo * 3);
    N.set(g.attributes.normal.array.subarray(0, c * 3), vo * 3);
    U.set(g.attributes.uv.array.subarray(0, c * 2), vo * 2);
    for (const k of g.userData.idx) I[io++] = k + vo;
    vo += c;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}

/**
 * Slå sammen biter som står i ro i forhold til «container». Går gjennom «roots» (med alt under seg),
 * hopper over alt i «skip», og legger de sammenslåtte bitene i container (i containerens eget rom,
 * så de følger med hvis containeren flytter seg).
 */
function bakeIn(container, roots, skip) {
  const inv = new THREE.Matrix4().copy(container.matrixWorld).invert();
  const groups = new Map();
  const walk = (o, visible) => {
    if (skip.has(o)) return;
    const vis = visible && o.visible;
    if (o.isMesh && vis && o.children.length === 0 && !o.isInstancedMesh && !o.isSkinnedMesh && !o.morphTargetInfluences
      && o.onBeforeRender === THREE.Object3D.prototype.onBeforeRender && o.renderOrder === 0 && o.layers.mask === 1) {
      const key = matKey(o.material);
      if (key) { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(o); }
    }
    for (const c of o.children) walk(c, vis);
  };
  for (const r of roots) walk(r, true);
  for (const [, meshes] of groups) {
    if (meshes.length < 2) continue;
    const geos = [], used = [];
    for (const m of meshes) {
      const g = prep(m.geometry, new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      if (g) { geos.push(g); used.push(m); }
    }
    if (used.length < 2) { geos.forEach((g) => g.dispose()); continue; }
    const big = new THREE.Mesh(merge(geos), used[0].material);
    big.name = 'samlet';
    big.castShadow = used.some((m) => m.castShadow); big.receiveShadow = used.some((m) => m.receiveShadow);
    container.add(big);
    for (const m of used) m.parent.remove(m);
  }
}

const countMeshes = (o) => { let n = 0; o.traverse((x) => { if (x.isMesh) n++; }); return n; };

/**
 * Slå sammen faste biter under root. Hvert barn av root (ett sted) slås sammen for seg,
 * så steder utenfor bildet fortsatt hoppes over.
 * keep  = objekter som skal stå helt urørt (med alt under seg).
 * rigid = figurer som flytter seg som en helhet: bitene inni hver slås sammen og følger figuren.
 *         Hver er { obj, keep: [deler inni som beveger seg for seg, f.eks. hode og gitar] }.
 * Svarer med { before, after } = antall biter.
 */
export function bakeStatic(root, keep = [], rigid = []) {
  root.updateMatrixWorld(true);
  const before = countMeshes(root);
  const skipAll = new Set([...keep, ...rigid.map((r) => r.obj)].filter(Boolean));
  for (const place of [...root.children]) bakeIn(root, [place], skipAll);
  for (const r of rigid) {
    if (!r.obj) continue;
    bakeIn(r.obj, [r.obj], new Set([...keep, ...(r.keep || [])].filter(Boolean)));
  }
  return { before, after: countMeshes(root) };
}

/** Slå sammen faste biter inni én gruppe (i gruppens eget rom). skip = deler som beveger seg for seg. */
export function bakeGroup(obj, skip = []) {
  if (!obj) return;
  obj.updateMatrixWorld(true);
  bakeIn(obj, [obj], new Set(skip.filter(Boolean)));
}
