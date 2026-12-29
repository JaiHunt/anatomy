// Turns the raw Blender export into compact, web-ready files.
//   node tools/2_build_data.js <raw_dir> <out_dir>     (after tools/body_types.js)
// One worker per body layer: weld -> smooth normals -> simplify -> quantize -> meshopt.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import { TYPES as MALE, FEMALE, sampler, place, field, press } from './body_types.js';
const TYPES = [...MALE, ...FEMALE];

const [raw, out] = isMainThread ? process.argv.slice(2) : [workerData.raw, workerData.out];

// Shared quantisation box for the whole body, in metres (step = 0.03 mm).
export const ORIGIN = [-1, -1, -0.1], SPAN = 2;

/** Read [offset, offset+bytes) of a file into its own ArrayBuffer. */
function slice(fd, offset, bytes) {
  const b = new Uint8Array(new ArrayBuffer(bytes));
  fs.readSync(fd, b, 0, bytes, offset);
  return b.buffer;
}

function weld(pos, idx, ...more) {
  const map = new Map(), remap = new Uint32Array(pos.length / 3), keep = [];
  for (let i = 0; i < remap.length; i++) {
    const k = Math.round(pos[i * 3] * 1e6) + ',' + Math.round(pos[i * 3 + 1] * 1e6) + ',' + Math.round(pos[i * 3 + 2] * 1e6);
    let j = map.get(k);
    if (j === undefined) { j = keep.length; map.set(k, j); keep.push(i); }
    remap[i] = j;
  }
  const p = new Float32Array(keep.length * 3);
  keep.forEach((s, d) => { p[d * 3] = pos[s * 3]; p[d * 3 + 1] = pos[s * 3 + 1]; p[d * 3 + 2] = pos[s * 3 + 2]; });
  const t = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a !== b && b !== c && a !== c) t.push(a, b, c);
  }
  return [p, new Uint32Array(t), ...more.map(m => m && Float32Array.from({ length: p.length }, (_, i) => m[keep[i / 3 | 0] * 3 + i % 3]))];
}

function normals(p, t) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += x; n[k + 1] += y; n[k + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Octahedral normal packed into 16 bits. */
function oct(x, y, z) {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1; let a = x / s, b = y / s;
  if (z < 0) { const t = a; a = (1 - Math.abs(b)) * (t < 0 ? -1 : 1); b = (1 - Math.abs(t)) * (b < 0 ? -1 : 1); }
  return Math.round((a + 1) * 127) * 256 + Math.round((b + 1) * 127) - 32768;
}
const box = (p, t) => { const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const v of t) for (let k = 0; k < 3; k++) { const x = p[v * 3 + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; } return [lo, hi]; }; // from triangles only: the source has a few loose vertices far from their part
export const MORPH = 0.00002; // metres per step of the body-shape offsets

/** Lean skin hugs the muscles, so vessels, nerves and fascia that ran through the fat sink on to the
 *  muscle surface. Whole cross-sections move together, so vessels stay round. */
function tuck(x, f, top, ring) {
  const c = .004, key = (a, b, d) => (a + 300) * 1e6 + (b + 300) * 1e3 + d + 100, cell = new Map(), n = x.length / 3, at = i => [Math.floor(x[i * 3] / c), Math.floor(x[i * 3 + 1] / c), Math.floor(x[i * 3 + 2] / c)], own = new Float32Array(n); let any = false;
  for (let i = 0; i < n; i++) { const d = f.v(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]) - top; if (d > 0) { any = true; own[i] = d; } const k = key(...at(i)); cell.set(k, Math.max(cell.get(k) ?? 0, d)); }
  if (!any) return;
  const around = (m, how) => { const o = new Map(); for (const k of m.keys()) { let s = 0, q = 0; for (const a of [-1e6, 0, 1e6]) for (const b of [-1e3, 0, 1e3]) for (const d of [-1, 0, 1]) { const v = m.get(k + a + b + d); if (v !== undefined) { s = how ? s + v : Math.max(s, v); q++; } } o.set(k, how ? s / q : s); } return o; };
  const sh = around(around(cell, 0), 1), move = Float32Array.from({ length: n }, (_, i) => sh.get(key(...at(i))));
  for (let i = 0; i < n; i++) { let m = ring ? Math.max(move[i], own[i]) : own[i]; if (x[i * 3 + 2] > 1.5) m *= Math.max(0, 1 - (x[i * 3 + 2] - 1.5) / .03); for (let q = 0; q < 6 && m > 1e-5; q++) { const h = Math.min(m, .004), g = f.g(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]); for (let k = 0; k < 3; k++) x[i * 3 + k] -= g[k] * h; m -= h; } }
}

async function build({ key, items }) {
  const TYPES = /^(skin|fat)$/.test(key) ? MALE : [...MALE, ...FEMALE]; // the female body starts at the fascia
  await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
  const { bodies, W, U, phi } = workerData, lean = field(phi), cover = workerData.cover.map(field), sw = sampler(W, 6), su = TYPES.map(k => sampler(U[k], 3));
  const fp = fs.openSync(path.join(raw, 'pos.f32')), fi = fs.openSync(path.join(raw, 'idx.u32')), fb = fs.openSync(path.join(raw, 'bodies', 'pieces.bin'));
  const part = (r, b = 4) => slice(fb, r[0], r[1] * b), piece = new Map(bodies.pieces.map(q => [q.name, q])), moved = new Map(bodies.moved.map(q => [q.name, q]));
  const VB = [], IB = [], DB = TYPES.map(() => []), meta = [];
  let vo = 0, io = 0, before = 0;
  for (const s of items) {
    let pos, idx, shapes, N, SN; const q = piece.get(s.name);
    if (q) { pos = new Float32Array(part(q.rest)); idx = new Uint32Array(part(q.t)); shapes = TYPES.map(k => new Float32Array(part(q[k]))); if (q.n_rest) { N = new Float32Array(part(q.n_rest)); SN = TYPES.map(k => new Float32Array(part(q['n_' + k]))); } }
    else {
      pos = new Float32Array(slice(fp, s.vo * 12, s.vn * 12));
      idx = new Uint32Array(slice(fi, s.io * 4, s.im * 4));
    }
    before += idx.length / 3;
    let p, t, sh; const mv = moved.get(s.name);
    if (N) [p, t, sh] = [pos, idx, shapes]; else [p, t, ...sh] = weld(pos, idx, ...(shapes || (mv ? FEMALE.map(k => new Float32Array(part(mv[k]))) : [])));
    if (!shapes) { // carried by the solved field; bones move rigidly
      const body = key === 'skeleton' ? bodies.limb[s.name] : undefined, still = key === 'attach', one = [0, 0, 0, 0, 0, 0], z = [0, 0, 0]; if (body) one[body - 1] = 1;
      const hers = sh; sh = TYPES.map((k, a) => { if (mv && FEMALE.includes(k)) return hers[FEMALE.indexOf(k)]; const o = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) place(bodies.moves[k], body === undefined ? sw(p[i], p[i + 1], p[i + 2]) : one, body === undefined && !still ? su[a](p[i], p[i + 1], p[i + 2]) : z, p[i], p[i + 1], p[i + 2], o, i); return o; });
    }
    if (/fascia|vessels|nerves|lymph/.test(key)) tuck(sh[0], lean, key === 'fascia' ? .0002 : .0012, key !== 'fascia');
    if (/fascia|vessels|nerves|lymph|muscles|joints/.test(key)) MALE.forEach((_, a) => press(sh[a], cover[a], key === 'fascia' ? .003 : .0018, 1.52)); // the eyes and mouth sit in openings in the skin
    const n = N || normals(p, t), sn = SN || sh.map(x => normals(x, t)), [lo, hi] = box(p, t), boxes = sh.map(x => box(x, t));
    const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    // Allowed deviation: 0.25 mm, tighter for small parts so they hold up when isolated.
    // Organs are looked at closest, so they keep nearly all of their source detail.
    const err = key === 'organs' ? Math.min(0.00005, diag * 0.0005) : Math.min(q ? 0.00035 : 0.00025, diag * 0.0022);
    if (q?.n_rest || key === 'fascia') { // detail that only shows in another body shape has to survive too
      const ext = Math.max(...hi.map((x, k) => x - lo[k])); // the simplifier measures attributes relative to the part's size
      const w = sh.length * 3, A = new Float32Array(p.length * sh.length); for (let i = 0; i < p.length; i += 3) sh.forEach((x, a) => { for (let k = 0; k < 3; k++) A[i * sh.length + a * 3 + k] = (x[i + k] - p[i + k]) * (q && a === 1 ? .35 : 1); });
      [t] = MeshoptSimplifier.simplifyWithAttributes(t, p, 3, A, w, Array(w).fill(1 / ext), q ? new Uint8Array(part(q.lock, 1)) : null, 0, err, ['ErrorAbsolute']);
    } else if (t.length > 900) [t] = MeshoptSimplifier.simplify(t, p, 3, 0, err, ['ErrorAbsolute']);
    if (!t.length) continue;
    const used = new Int32Array(p.length / 3).fill(-1); let c = 0;
    const T = new Uint32Array(t.length);
    for (let i = 0; i < t.length; i++) { if (used[t[i]] < 0) used[t[i]] = c++; T[i] = used[t[i]] + vo; }
    const V = new Uint8Array(c * 12), dv = new DataView(V.buffer), D = TYPES.map(() => new Int16Array(c * 4));
    for (let i = 0; i < used.length; i++) {
      if (used[i] < 0) continue;
      const o = used[i] * 12;
      for (let k = 0; k < 3; k++) dv.setUint16(o + k * 2, Math.round((p[i * 3 + k] - ORIGIN[k]) / SPAN * 65535), true);
      dv.setUint16(o + 6, s.id, true);
      for (let k = 0; k < 3; k++) dv.setInt8(o + 8 + k, Math.round(n[i * 3 + k] * 127));
      sh.forEach((x, a) => { const d = D[a], e = used[i] * 4; for (let k = 0; k < 3; k++) d[e + k] = Math.round((x[i * 3 + k] - p[i * 3 + k]) / MORPH); d[e + 3] = oct(sn[a][i * 3], sn[a][i * 3 + 1], sn[a][i * 3 + 2]); });
    }
    VB.push(V); IB.push(T); D.forEach((d, a) => DB[a].push(new Uint8Array(d.buffer)));
    meta.push({ id: s.id, io, in: T.length, lo: lo.map(r5), hi: hi.map(r5), alt: boxes.map(([a, b]) => [...a, ...b].map(r5)) });
    vo += c; io += T.length;
  }
  const join = (list, bytes) => { const o = new Uint8Array(bytes); let a = 0; for (const x of list) { o.set(x, a); a += x.length; } return o; };
  const V = join(VB, vo * 12), I = new Uint32Array(io);
  let a = 0; for (const x of IB) { I.set(x, a); a += x.length; }
  const ev = MeshoptEncoder.encodeVertexBuffer(V, vo, 12);
  const ei = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(I.buffer), io, 4);
  const file = Buffer.concat([ev, ei]);
  fs.writeFileSync(path.join(out, key + '.bin'), file);
  const extra = TYPES.map((k, i) => { const e = MeshoptEncoder.encodeVertexBuffer(join(DB[i], vo * 8), vo, 8); fs.mkdirSync(path.join(out, k), { recursive: true }); fs.writeFileSync(path.join(out, k, key + '.bin'), e); return e.length; });
  return { key, vn: vo, in: io, vb: ev.length, ib: ei.length, bytes: file.length, extra, before, meta };
}
const r5 = x => Math.round(x * 1e5) / 1e5;

if (!isMainThread) build(workerData.job).then(r => parentPort.postMessage(r));
else {
  const { default: catalog } = await import('./catalog.js');
  const { jobs, finish } = catalog(raw);
  fs.mkdirSync(out, { recursive: true });
  const t0 = Date.now();
  // body shapes from tools/body_types.js
  const dir = path.join(raw, 'bodies'), bodies = JSON.parse(fs.readFileSync(path.join(dir, 'bodies.json'), 'utf8')), load = f => { const b = fs.readFileSync(path.join(dir, f)), s = new Uint8Array(new SharedArrayBuffer(b.length)); s.set(b); return new Float32Array(s.buffer); };
  const phi = load('cache/' + bodies.under), cover = bodies.cover.map(f => load('cache/' + f)), W = load('weights.f32'), U = Object.fromEntries(TYPES.map(k => [k, load(`grow_${k}.f32`)]));
  const results = await Promise.all(jobs.map(job => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { job, raw, out, bodies, W, U, phi, cover } });
    w.once('message', ok); w.once('error', no);
  })));
  for (const r of results) console.log(r.key.padEnd(14), r.meta.length + ' parts', Math.round(r.before / 1e3) + 'k ->', Math.round(r.in / 3e3) + 'k tris', (r.bytes / 1e6).toFixed(2) + ' MB', r.extra.map(x => (x / 1e6).toFixed(2)).join(' + '));
  console.log('total', (results.reduce((s, r) => s + r.bytes, 0) / 1e6).toFixed(1), 'MB,', Math.round(results.reduce((s, r) => s + r.in, 0) / 3e3) + 'k tris,', ((Date.now() - t0) / 1e3).toFixed(1) + 's');
  finish(results, out, { origin: ORIGIN, span: SPAN, morph: MORPH });
}
