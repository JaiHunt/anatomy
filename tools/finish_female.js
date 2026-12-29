// Final pass of 2_build_data.js. Use corresponding vertices in the packed models
// so fitting can also be repeated without the Blender export.
import fs from 'node:fs';
import path from 'node:path';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { normals, oct } from './mesh.js';
import { addAnatomy } from './surface_parts.js';

const types = ['', 'lean', 'obese', 'female', 'female_lean', 'female_obese'];
const clamp = t => Math.max(0, Math.min(1, t));
const smooth = t => clamp(t) ** 2 * (3 - 2 * clamp(t));
const bell = t => Math.exp(-t * t);
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

function unpack(dir, L, { span, origin, morph }) {
  const read = type => fs.readFileSync(path.join(dir, type, L.key + '.bin'));
  const data = read(''), vb = new Uint8Array(12 * L.vn), idx = new Uint32Array(L.in);
  MeshoptDecoder.decodeVertexBuffer(vb, L.vn, 12, data.subarray(0, L.vb));
  MeshoptDecoder.decodeIndexBuffer(bytes(idx), L.in, 4, data.subarray(L.vb));
  const v = new Uint16Array(vb.buffer), rest = new Float32Array(L.vn * 3);
  for (let i = 0; i < L.vn; i++) for (let k = 0; k < 3; k++)
    rest[i * 3 + k] = v[i * 6 + k] * span / 65535 + origin[k];
  const pos = [rest], offsets = [null];
  for (let t = 1; t <= L.extra.length; t++) {
    const d = new Int16Array(L.vn * 4), p = new Float32Array(rest.length);
    MeshoptDecoder.decodeVertexBuffer(bytes(d), L.vn, 8, read(types[t]));
    for (let i = 0; i < L.vn; i++) for (let k = 0; k < 3; k++)
      p[i * 3 + k] = rest[i * 3 + k] + d[i * 4 + k] * morph;
    pos.push(p); offsets.push(d);
  }
  return { vb, idx, pos, offsets, id: i => v[i * 6 + 3] };
}

// Average displacement per 10 mm cell first, so a densely triangulated muscle
// has no more influence than its neighbours. Interpolate residuals after a
// uniform shrink, extending smoothly to skin, hair and nails outside the grid.
function surfaceField() {
  const cells = new Map(), key = (x, y, z) => x * 65536 + y * 256 + z;
  function add({ pos, id }, parts) {
    for (let i = 0; i < pos[0].length; i += 3) {
      if (parts.get(id(i / 3)).x) continue;
      const k = key(...[0, 1, 2].map(j => Math.round(pos[0][i + j] * 100)));
      if (!cells.has(k)) cells.set(k, new Float64Array(10));
      const c = cells.get(k);
      for (let j = 0; j < 3; j++) {
        c[j] += pos[0][i + j];
        c[3 + j] += pos[3][i + j] - .93 * pos[0][i + j];
        c[6 + j] += pos[4][i + j] - .93 * pos[1][i + j];
      }
      c[9]++;
    }
  }
  function fit(p) {
    const a = new Float32Array(p.length), b = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const center = key(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
      let total = 0;
      for (let r = 4; total < 1e-7 && r <= 16; r *= 2) {
        const h = (r * .01) ** 2;
        for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) {
          const start = center + key(u, v, 0);
          for (let w = -r; w <= r; w++) {
            const c = cells.get(start + w);
            if (!c) continue;
            const d = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2;
            if (d >= h) continue;
            const weight = (1 - d / h) ** 3;
            total += weight;
            for (let j = 0; j < 3; j++) {
              a[i + j] += weight * c[j + 3];
              b[i + j] += weight * c[j + 6];
            }
          }
        }
      }
      if (!total) throw Error('No corresponding tissue near ' + [x, y, z]);
      for (let j = 0; j < 3; j++) { a[i + j] /= total; b[i + j] /= total; }
    }
    return [a, b];
  }
  return { add, fit, finish() { for (const c of cells.values()) for (let k = 0; k < 9; k++) c[k] /= c[9]; } };
}

// Extra subcutaneous thickness in metres. Keep the medial thighs separate,
// and taper the chest contour towards the sternum, axilla and abdomen.
function contour(p, t, i, fat) {
  const x = Math.abs(p[i]), y = p[i + 1], z = p[i + 2], lean = t === 4, heavy = t === 5;
  const side = Math.sign(p[i]), outer = smooth((x - .055) / .075);
  const hips = bell((z - .81) / .144), thigh = bell((z - .64) / .17);
  const trunk = 1 - smooth((x - .18 - (heavy ? .05 : 0)) / .035);
  const f = lean ? .32 : heavy ? 1.45 : 1;
  p[i] += side * f * trunk * outer * (.012 * hips + .007 * thigh);
  p[i + 1] += f * trunk * (.014 * hips + .006 * thigh) * Math.tanh((y - .02) / .065);
  if (fat || y >= 0 || z < 1.01 || z > 1.4 || x > .21) return;
  const center = heavy ? .098 : .081, height = heavy ? 1.167 : 1.19;
  const dx = (x - center) / (heavy ? .093 : .081), dz = (z - height) / (z < height ? .081 : .111);
  const volume = Math.max(0, 1 - dx * dx - dz * dz) ** 2 * smooth(-y / .055);
  p[i + 1] -= volume * (lean ? .038 : heavy ? .056 : .046);
  p[i] += side * .008 * volume;
  p[i + 2] -= (heavy ? .02 : .012) * volume;
}

// Regions are closed slabs. Smooth the chest across shared borders, omitting
// the narrow triangles joining the outer and inner sides of each slab.
function smoothChest(mesh) {
  const { pos, vb, idx } = mesh, n = new Int8Array(vb.buffer);
  const weld = new Map(), verts = [];
  for (let v = 0; v < vb.length / 12; v++) {
    const [x, y, z] = pos[0].subarray(v * 3, v * 3 + 3);
    if (z < 1.07 || z > 1.46 || y > -.015 || Math.abs(x) > .19) continue;
    const key = [x, y, z].join();
    if (!weld.has(key)) weld.set(key, { ids: [], adjacent: new Set(), i: 3 * v });
    verts[v] = weld.get(key);
    verts[v].ids.push(3 * v);
  }
  const faces = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (!verts[a] || !verts[b] || !verts[c]) continue;
    if (Math.sign(n[a * 12 + 9]) !== Math.sign(n[b * 12 + 9]) ||
        Math.sign(n[a * 12 + 9]) !== Math.sign(n[c * 12 + 9])) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      verts[u].adjacent.add(verts[v].i);
      verts[v].adjacent.add(verts[u].i);
    }
    faces.push(verts[a].i / 3, verts[b].i / 3, verts[c].i / 3);
  }
  mesh.shading = {};
  for (let t = 3; t <= 5; t++) {
    const p = pos[t], tmp = new Float32Array(p.length);
    for (const v of weld.values()) {
      const [x, y, z] = p.subarray(v.i, v.i + 3);
      v.weight = smooth((.105 - Math.abs(z - (t === 5 ? 1.16 : 1.18))) / .045)
        * smooth((.164 - Math.abs(x)) / .04) * smooth((-y - .05) / .035);
    }
    for (let pass = 0; pass < 6; pass++) {
      tmp.set(p);
      for (const { i, ids, adjacent, weight } of weld.values()) {
        if (!weight || !adjacent.size) continue;
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (const j of adjacent) sum += tmp[j + k];
          for (const j of ids) p[j + k] = tmp[i + k] + .4 * weight * (sum / adjacent.size - tmp[i + k]);
        }
      }
    }
    const N = normals(p, faces);
    mesh.shading[t] = { N, weld };
  }
}

// Retain the source's continuous shading at the boundaries of skin regions.
function surfaceNormals(mesh, t) {
  const src = t === 3 ? 0 : t === 4 ? 1 : 2, raw = new Int8Array(mesh.vb.buffer);
  const out = new Float32Array(mesh.pos[t].length);
  for (let v = 0; v < out.length / 3; v++) {
    let x, y, z;
    if (src) {
      const a = mesh.offsets[src][v * 4 + 3] + 32768;
      x = (a >> 8) / 127 - 1; y = (a & 255) / 127 - 1; z = 1 - Math.abs(x) - Math.abs(y);
      if (z < 0) [x, y] = [Math.sign(x) * (1 - Math.abs(y)), Math.sign(y) * (1 - Math.abs(x))];
    } else [x, y, z] = raw.subarray(v * 12 + 8, v * 12 + 11);
    const len = Math.hypot(x, y, z) || 1;
    out.set([x / len, y / len, z / len], v * 3);
  }
  const { N, weld } = mesh.shading[t];
  for (const { ids, i, weight } of weld.values()) for (const j of ids)
    for (let k = 0; k < 3; k++) out[j + k] += weight * (N[i + k] - out[j + k]);
  return out;
}

function fitSurface(mesh, field, fat) {
  const { pos } = mesh, [a, b] = field.fit(pos[0]);
  pos[3] = pos[0].map((x, i) => .93 * x + a[i]);
  pos[4] = pos[1].map((x, i) => .93 * x + b[i]);
  pos[5] = pos[2].map((x, i) => .93 * x + a[i]);
  for (let t = 3; t <= 5; t++) for (let i = 0; i < a.length; i += 3)
    contour(pos[t], t, i, fat);
  smoothChest(mesh);
}

function bounds(s, p, idx, type) {
  const b = [9, 9, 9, -9, -9, -9];
  for (let i = s.i[0]; i < s.i[0] + s.i[1]; i++) for (let k = 0; k < 3; k++) {
    const v = p[3 * idx[i] + k];
    b[k] = Math.min(b[k], v); b[k + 3] = Math.max(b[k + 3], v);
  }
  if (!b.every(Number.isFinite)) throw Error('Invalid bounds for ' + s.n);
  if (!type || b.some((v, k) => Math.abs(v - s.b[k]) > .0008))
    s[type ? 'b' + type : 'b'] = b.map(x => Math.round(x * 1e5) / 1e5);
}

function writeLayer(out, M, L, mesh, extra) {
  const { origin, span, morph } = M.quant, { pos, offsets } = mesh;
  const first = L.extra.length + 1, start = L.vn;
  const vn = start + extra.reduce((n, a) => n + a.shapes[0].length / 3, 0);
  const idx = new Uint32Array(L.in + extra.reduce((n, a) => n + a.tri.length, 0));
  idx.set(mesh.idx);
  const vb = new Uint8Array(vn * 12), v = new Uint16Array(vb.buffer), n = new Int8Array(vb.buffer);
  vb.set(mesh.vb);
  for (const { part, shapes, tri } of extra) {
    const p = shapes[0], N = normals(p, tri);
    part.i = [L.in, tri.length];
    for (let i = 0; i < p.length / 3; i++) {
      for (let j = 0; j < 3; j++) {
        v[6 * (L.vn + i) + j] = Math.round((p[i * 3 + j] - origin[j]) * 65535 / span);
        n[12 * (L.vn + i) + 8 + j] = Math.round(127 * N[i * 3 + j]);
      }
      v[6 * (L.vn + i) + 3] = part.id;
    }
    for (const x of tri) idx[L.in++] = L.vn + x;
    L.vn += p.length / 3;
  }
  const file = L.key + '.bin';
  if (extra.length) {
    const a = MeshoptEncoder.encodeVertexBuffer(vb, vn, 12);
    const b = MeshoptEncoder.encodeIndexBuffer(bytes(idx), idx.length, 4);
    L.vb = a.length; L.ib = b.length; L.bytes = L.vb + L.ib;
    fs.writeFileSync(path.join(out, file), Buffer.concat([a, b]));
  }
  const parts = M.structs.filter(s => M.layers[s.L] === L);
  for (let t = 0; t < types.length; t++) {
    if (!extra.length && t < first) continue;
    const p = new Float32Array(vn * 3);
    p.set(pos[t]);
    let at = start * 3;
    for (const { shapes } of extra) {
      p.set(shapes[Math.max(t - 3, 0)], at);
      at += shapes[0].length;
    }
    if (t >= first) for (const s of parts) bounds(s, p, idx, t);
    else if (!t || t >= 3) for (const { part } of extra) bounds(part, p, idx, t);
    if (!t) { pos[0] = p; continue; }
    const d = new Int16Array(vn * 4);
    if (offsets[t]) d.set(offsets[t]);
    const N = normals(p, idx);
    if (first === 3 && t >= first) N.set(surfaceNormals(mesh, t));
    for (let i = offsets[t] ? start : 0; i < vn; i++) {
      for (let k = 0; k < 3; k++) {
        const delta = Math.round((p[i * 3 + k] - pos[0][i * 3 + k]) / morph);
        if (Math.abs(delta) > 32767) throw Error('Morph exceeded quantisation range');
        d[i * 4 + k] = delta;
      }
      d[i * 4 + 3] = oct(N[3 * i], N[3 * i + 1], N[3 * i + 2]);
    }
    const data = MeshoptEncoder.encodeVertexBuffer(bytes(d), vn, 8);
    fs.mkdirSync(path.join(out, types[t]), { recursive: true });
    fs.writeFileSync(path.join(out, types[t], file), data);
    L.extra[t - 1] = data.length;
  }
}

export async function finishFemale(dir, out = dir) {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const M = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')));
  if (M.layers[0].extra.length !== 2) throw Error('Expected the first-stage atlas from 2_build_data.js');
  const parts = new Map(M.structs.map(s => [s.id, s])), field = surfaceField();
  const read = L => unpack(dir, L, M.quant);
  for (const L of M.layers) if (['muscles', 'fascia', 'skeleton', 'joints'].includes(L.key))
    field.add(read(L), parts);
  field.finish();
  const skin = read(M.layers[0]);
  fitSurface(skin, field, false);
  const additions = addAnatomy(M, skin);
  for (const L of M.layers) {
    const mesh = L.key === 'skin' ? skin : read(L);
    if (L.key === 'fat') fitSurface(mesh, field, true);
    else if (L.key !== 'skin') {
      // Carry the fitted female organs with the male variant's pose and
      // abdominal displacement, scaled to the shorter frame.
      const p = mesh.pos;
      p[5] = p[3].map((x, i) => x + .93 * (p[2][i] - p[0][i]));
    }
    writeLayer(out, M, L, mesh, additions.filter(a => M.layers[a.part.L] === L));
  }
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(M));
  console.log('Fitted three female surfaces and added', additions.length, 'structures');
}
