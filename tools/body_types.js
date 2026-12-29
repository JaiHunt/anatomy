// Works out the other bodies from the scanned one: lean and muscular, obese, and the female frame and organs.
//   node tools/body_types.js <raw_dir>        writes <raw_dir>/bodies/
//
// 1. pose    arms (and slightly legs) swing out so the bigger bodies fit; each bone moves rigidly
//            and soft tissue blends between bones (weights from a diffusion solve)
// 2. growth  every voxel gets a wanted local stretch (muscle swelling, or fat around the gut).
//            Solving for the displacement that best matches it, with bones held still, moves
//            muscles, vessels, nerves and organs together
// 3. skin    lean: shrink-wrapped on to the grown muscles. obese: inflated in steps by a
//            per-region fat thickness, with gravity and self-contact
// 4. fat     the space between skin and muscle becomes a solid layer of its own
// 5. female  bones are reshaped first (see female.js), then soft tissue is solved to follow them and to
//            make room for the womb, ovaries and tubes. finish_female.js fits the outer layers to the packed meshes
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import catalog from './catalog.js';
import * as her from './female.js';

export const TYPES = ['lean', 'obese'], FEMALE = ['female', 'female_lean'];
const DEG = Math.PI / 180;
const POSE = { lean: { arm: 17, leg: 3.5 }, obese: { arm: 22, leg: 5 }, female: { arm: 0, leg: 0 }, female_lean: { arm: 15, leg: 3.5 } };

/* ---------- grids ---------- */
export const H = 0.005, ORG = [-0.4, -0.2, -0.03], DIM = [160, 80, 362];       // coarse solve grid, rest pose
const NC = DIM[0] * DIM[1] * DIM[2];
class Grid {
  constructor(h, org, dim) { this.h = h; this.org = org; this.dim = dim; this.n = dim[0] * dim[1] * dim[2]; this.sy = dim[0]; this.sz = dim[0] * dim[1]; }
  at(x, y, z) { const [a, b, c] = this.dim, i = Math.floor((x - this.org[0]) / this.h), j = Math.floor((y - this.org[1]) / this.h), k = Math.floor((z - this.org[2]) / this.h); return i < 0 || j < 0 || k < 0 || i >= a || j >= b || k >= c ? -1 : i + j * this.sy + k * this.sz; }
}
const coarse = new Grid(H, ORG, DIM);
/** Visit points covering every triangle at the given spacing. */
function splat(p, t, step, f) {
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const L = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz)), n = Math.max(1, Math.ceil(L / step));
    for (let q = 0; q <= n; q++) for (let r = 0; r <= n - q; r++) { const s = q / n, w = r / n; f(p[a] + ux * s + vx * w, p[a + 1] + uy * s + vy * w, p[a + 2] + uz * s + vz * w); }
  }
}
/** Mark everything reachable from the box edge without crossing a filled cell. */
function outside(solid, g) {
  const out = new Uint8Array(g.n), q = new Int32Array(g.n); let a = 0, b = 0; const [X, Y, Z] = g.dim;
  const go = i => { if (!out[i] && !solid[i]) { out[i] = 1; q[b++] = i; } };
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) if (!i || !j || !k || i === X - 1 || j === Y - 1 || k === Z - 1) go(i + j * g.sy + k * g.sz);
  while (a < b) { const c = q[a++], i = c % X, j = Math.floor(c / X) % Y, k = Math.floor(c / g.sz); if (i) go(c - 1); if (i < X - 1) go(c + 1); if (j) go(c - g.sy); if (j < Y - 1) go(c + g.sy); if (k) go(c - g.sz); if (k < Z - 1) go(c + g.sz); }
  return out;
}
/** Trilinear sampler for an interleaved field with values at cell centres. */
export function sampler(field, comps, g = coarse) {
  const [X, Y, Z] = g.dim, out = new Float64Array(comps);
  return (x, y, z) => {
    let fx = (x - g.org[0]) / g.h - .5, fy = (y - g.org[1]) / g.h - .5, fz = (z - g.org[2]) / g.h - .5;
    fx = Math.max(0, Math.min(X - 1.001, fx)); fy = Math.max(0, Math.min(Y - 1.001, fy)); fz = Math.max(0, Math.min(Z - 1.001, fz));
    const i = fx | 0, j = fy | 0, k = fz | 0, a = fx - i, b = fy - j, c = fz - k, o = (i + j * g.sy + k * g.sz) * comps, dy = g.sy * comps, dz = g.sz * comps;
    const w = [(1 - a) * (1 - b) * (1 - c), a * (1 - b) * (1 - c), (1 - a) * b * (1 - c), a * b * (1 - c), (1 - a) * (1 - b) * c, a * (1 - b) * c, (1 - a) * b * c, a * b * c];
    for (let q = 0; q < comps; q++) out[q] = w[0] * field[o + q] + w[1] * field[o + comps + q] + w[2] * field[o + dy + q] + w[3] * field[o + dy + comps + q] + w[4] * field[o + dz + q] + w[5] * field[o + dz + comps + q] + w[6] * field[o + dz + dy + q] + w[7] * field[o + dz + dy + comps + q];
    return out;
  };
}
/** Spread values from known cells into the empty ones around them. */
function extend(field, comps, known, rounds) {
  const g = coarse, nb = [-1, 1, -g.sy, g.sy, -g.sz, g.sz]; let have = Uint8Array.from(known);
  for (let r = 0; r < rounds; r++) {
    const next = Uint8Array.from(have);
    for (let i = g.sz; i < g.n - g.sz; i++) {
      if (have[i]) continue; let n = 0;
      for (const d of nb) if (have[i + d]) { n++; for (let q = 0; q < comps; q++) field[i * comps + q] += field[(i + d) * comps + q]; }
      if (n) { for (let q = 0; q < comps; q++) field[i * comps + q] /= n; next[i] = 1; }
    }
    have = next;
  }
}

/* ---------- pose ---------- */
// Bodies that move rigidly: 1/2 left/right arm, 3/4 left/right leg, 5/6 left/right foot. 0 is the trunk.
/** One rigid move per body, as [cos, sin, dx, dz] in the x-z plane. */
export function moves(type, J) {
  const { arm, leg } = POSE[type], rot = (c, a) => { const C = Math.cos(a), S = Math.sin(a); return [C, S, c[0] - C * c[0] + S * c[2], c[2] - S * c[0] - C * c[2]]; };
  const m = [[1, 0, 0, 0]];
  for (const s of [1, -1]) m.push(rot([J.shoulder[0] * s, 0, J.shoulder[2]], arm * DEG * s));
  for (const s of [1, -1]) m.push(rot([J.hip[0] * s, 0, J.hip[2]], leg * DEG * s));
  for (const s of [1, -1]) { const [C, S, dx, dz] = m[s > 0 ? 3 : 4], x = J.ankle[0] * s, z = J.ankle[2]; m.push([1, 0, C * x - S * z + dx - x, S * x + C * z + dz - z]); } // feet stay flat
  return m;
}
export function place(m, w, u, x, y, z, o, i) { // w: 6 limb weights, u: growth
  let r = 1; for (let k = 0; k < 6; k++) r -= w[k];
  let X = r * (x + u[0]), Z = r * (z + u[2]);
  for (let k = 0; k < 6; k++) if (w[k] > 1e-5) { const [C, S, dx, dz] = m[k + 1], a = x + u[0], b = z + u[2]; X += w[k] * (C * a - S * b + dx); Z += w[k] * (S * a + C * b + dz); }
  o[i] = X; o[i + 1] = y + u[1]; o[i + 2] = Z;
}

/* ---------- solves ---------- */
/** Diffuse limb weights through soft tissue, bones fixed. */
function solveWeights({ tissue, bone }) {
  const g = coarse, W = new Float32Array(new SharedArrayBuffer(NC * 24)), cells = [], nb = [-1, 1, -g.sy, g.sy, -g.sz, g.sz];
  for (let i = 0; i < NC; i++) if (bone[i]) { if (bone[i] > 1) W[i * 6 + bone[i] - 2] = 1; } else if (tissue[i]) cells.push(i);
  // start from the nearest bone, which is already close
  const own = Uint8Array.from(bone), q = []; for (let i = 0; i < NC; i++) if (bone[i]) q.push(i);
  for (let a = 0; a < q.length; a++) for (const d of nb) { const j = q[a] + d; if (j >= 0 && j < NC && tissue[j] && !own[j]) { own[j] = own[q[a]]; if (own[j] > 1) W[j * 6 + own[j] - 2] = 1; q.push(j); } }
  for (let it = 0; it < 260; it++) for (let e = 0; e < cells.length; e++) {
    const i = cells[it & 1 ? cells.length - 1 - e : e]; let n = 0; const s = [0, 0, 0, 0, 0, 0];
    for (const d of nb) if (tissue[i + d]) { n++; for (let k = 0; k < 6; k++) s[k] += W[(i + d) * 6 + k]; }
    if (n) for (let k = 0; k < 6; k++) W[i * 6 + k] += 1.6 * (s[k] / n - W[i * 6 + k]) * (it < 250 ? 1 : .625);
  }
  extend(W, 6, tissue, 10); return W;
}
/** Least squares: grad U should match the wanted stretch G (symmetric, 6 numbers per cell). */
function solveGrowth({ tissue, bone, G, stiff, U0 }) { // U0: where bones go when they move; they stay put without it
  const g = coarse, U = new Float32Array(new SharedArrayBuffer(NC * 12)), cells = [];
  for (let i = 0; i < NC; i++) if (tissue[i] && !bone[i]) cells.push(i);
  if (U0) { // start every cell from its nearest bone
    const own = Uint8Array.from(bone), q = []; for (let i = 0; i < NC; i++) if (bone[i]) { q.push(i); for (let k = 0; k < 3; k++) U[i * 3 + k] = U0[i * 3 + k]; }
    for (let a = 0; a < q.length; a++) for (const d of [-1, 1, -g.sy, g.sy, -g.sz, g.sz]) { const j = q[a] + d; if (j >= 0 && j < NC && tissue[j] && !own[j]) { own[j] = 1; for (let k = 0; k < 3; k++) U[j * 3 + k] = U[q[a] * 3 + k]; q.push(j); } }
  }
  const col = [[0, 3, 4], [3, 1, 5], [4, 5, 2]], step = [1, g.sy, g.sz], n = cells.length;
  const inv = new Float32Array(n), rhs = new Float32Array(n * 3), wt = new Float32Array(n * 6);
  cells.forEach((i, e) => { let s = 0; for (let a = 0; a < 3; a++) for (const sg of [-1, 1]) { const j = i + sg * step[a]; if (!tissue[j]) continue; const w = (stiff[i] + stiff[j]) / 2; wt[e * 6 + a * 2 + (sg > 0)] = w; s += w; for (let k = 0; k < 3; k++) rhs[e * 3 + k] -= sg * w * H * (G[i * 6 + col[a][k]] + G[j * 6 + col[a][k]]) / 2; } inv[e] = s ? 1 / s : 0; });
  for (let it = 0; it < 420; it++) for (let q = 0; q < n; q++) {
    const e = it & 1 ? n - 1 - q : q, i = cells[e]; let x = rhs[e * 3], y = rhs[e * 3 + 1], z = rhs[e * 3 + 2];
    for (let a = 0; a < 6; a++) { const w = wt[e * 6 + a]; if (!w) continue; const j = (i + (a & 1 ? 1 : -1) * step[a >> 1]) * 3; x += w * U[j]; y += w * U[j + 1]; z += w * U[j + 2]; }
    const o = i * 3, k = inv[e], r = it < 400 ? 1.7 : 1; U[o] += r * (x * k - U[o]); U[o + 1] += r * (y * k - U[o + 1]); U[o + 2] += r * (z * k - U[o + 2]);
  }
  extend(U, 3, tissue, 10); return U;
}

/* ---------- distance to the body under the skin ---------- */
const FH = 0.0025;
function edt1(f, n, d, v, z) { // squared distance transform of one line (Felzenszwalb)
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) { let s; for (;;) { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); if (s > z[k]) break; k--; } k++; v[k] = q; z[k] = s; z[k + 1] = 1e20; }
  k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
function edt(mask, g) {
  const f = new Float32Array(g.n), m = Math.max(...g.dim), a = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (let i = 0; i < g.n; i++) f[i] = mask[i] ? 0 : 1e6;
  const [X, Y, Z] = g.dim, run = (o, s, n) => { let any = 0; for (let i = 0; i < n; i++) { a[i] = f[o + i * s]; if (a[i] < 1e6) any = 1; } if (!any) return; edt1(a, n, d, v, z); for (let i = 0; i < n; i++) f[o + i * s] = d[i]; };
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) run(j * g.sy + k * g.sz, 1, X);
  for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) run(i + k * g.sz, g.sy, Y);
  // the long stride is slow on memory, so turn each x-z plane on its side first
  const pl = new Float32Array(X * Z);
  for (let j = 0; j < Y; j++) {
    for (let k = 0; k < Z; k++) for (let i = 0, o = j * g.sy + k * g.sz; i < X; i++) pl[i * Z + k] = f[o + i];
    for (let i = 0; i < X; i++) { let any = 0; for (let k = 0; k < Z; k++) { a[k] = pl[i * Z + k]; if (a[k] < 1e6) any = 1; } if (!any) continue; edt1(a, Z, d, v, z); for (let k = 0; k < Z; k++) pl[i * Z + k] = d[k]; }
    for (let k = 0; k < Z; k++) for (let i = 0, o = j * g.sy + k * g.sz; i < X; i++) f[o + i] = pl[i * Z + k];
  }
  return f;
}
/** Signed distance (metres) to the outside of everything under the skin, lightly smoothed.
 *  `bridge` fills hollows narrower than a ball of that radius, the way taut skin spans them. */
function under({ parts, bridge }) {
  const g = new Grid(FH, [-0.56, -0.25, -0.03], [448, 216, 716]), solid = new Uint8Array(g.n);
  for (const { p, t } of parts) splat(p, t, FH * .7, (x, y, z) => { const c = g.at(x, y, z); if (c >= 0) solid[c] = 1; });
  let out; const inn = new Uint8Array(g.n);
  if (bridge) { // thicken, flood from outside, thin again: also stops leaks through small openings
    const r = (bridge / FH) ** 2, d = edt(solid, g); for (let i = 0; i < g.n; i++) inn[i] = d[i] <= r ? 1 : 0;
    const back = edt(outside(inn, g), g); out = new Uint8Array(g.n); for (let i = 0; i < g.n; i++) out[i] = back[i] <= r && !solid[i] ? 1 : 0;
  } else out = outside(solid, g);
  for (let i = 0; i < g.n; i++) inn[i] = out[i] ? 0 : 1;
  const a = edt(inn, g), b = edt(out, g), f = new Float32Array(new SharedArrayBuffer(g.n * 4));
  for (let i = 0; i < g.n; i++) f[i] = (Math.sqrt(a[i]) - Math.sqrt(b[i])) * FH + (out[i] ? -.5 : .5) * FH;
  for (const s of [1, g.sy, g.sz]) { let p = 0; for (let i = s; i < g.n - s; i++) { const c = f[i], l = i - s >= s && s === 1 ? p : f[i - s]; p = c; f[i] = s === 1 ? (l + 2 * c + f[i + s]) / 4 : c; } if (s !== 1) { const src = Float32Array.from(f); for (let i = s; i < g.n - s; i++) f[i] = (src[i - s] + 2 * src[i] + src[i + s]) / 4; } }
  return f;
}
export const fine = new Grid(FH, [-0.56, -0.25, -0.03], [448, 216, 716]);
/** Push points that would break through the skin back to `deep` metres below it. */
export function press(x, f, deep, top = 9) {
  for (let i = 0; i < x.length; i += 3) for (let q = 0; q < 4 && x[i + 2] < top; q++) { const d = f.v(x[i], x[i + 1], x[i + 2]) + deep; if (d < 1e-5) break; const g = f.g(x[i], x[i + 1], x[i + 2]); for (let k = 0; k < 3; k++) x[i + k] -= g[k] * d; }
  return x;
}
export function field(phi) { const s = sampler(phi, 1, fine), e = FH; const v = (x, y, z) => s(x, y, z)[0]; return { phi, v, g: (x, y, z) => { const a = v(x + e, y, z) - v(x - e, y, z), b = v(x, y + e, z) - v(x, y - e, z), c = v(x, y, z + e) - v(x, y, z - e), l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l]; } }; }

/* ---------- skin shapers ---------- */
function leanSkin({ p, t, adj, phi, x0, hug }) {
  const f1 = field(phi), nv = p.length / 3, x = Float32Array.from(x0);
  for (let it = 0; it < 12; it++) {
    for (let i = 0; i < nv; i++) { const o = i * 3, d = f1.v(x[o], x[o + 1], x[o + 2]) - .0024, n = f1.g(x[o], x[o + 1], x[o + 2]), k = Math.max(-.004, Math.min(.004, d)) * .8; for (let q = 0; q < 3; q++) x[o + q] -= n[q] * k; }
    if (it < 10) relax(x, adj, .4);
  }
  for (let i = 0; i < nv; i++) for (let q = 0; q < 3; q++) x[i * 3 + q] = x0[i * 3 + q] + hug[i] * (x[i * 3 + q] - x0[i * 3 + q]);
  return x;
}
function obeseSkin({ p, t, adj, phi, x0, T }) {
  const f2 = field(phi), nv = p.length / 3, x = Float32Array.from(x0), steps = 40;
  const cell = .009, key = (a, b, c) => (a + 200) + (b + 100) * 400 + (c + 20) * 80000;
  for (let it = 0; it < steps; it++) {
    const n = normals(x, t); for (let q = 0; q < 6; q++) { const m = Float32Array.from(n); for (let i = 0; i < nv; i++) for (let e = adj.o[i]; e < adj.o[i + 1]; e++) for (let k = 0; k < 3; k++) m[i * 3 + k] += n[adj.a[e] * 3 + k] * .5; for (let i = 0; i < nv; i++) { const l = Math.hypot(m[i * 3], m[i * 3 + 1], m[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) n[i * 3 + k] = m[i * 3 + k] / l; } }
    // facing skin (thigh to thigh, arm to flank, fold to fold) stops growing where it meets
    const hash = new Map(); for (let i = 0; i < nv; i++) { const k = key(Math.floor(x[i * 3] / cell), Math.floor(x[i * 3 + 1] / cell), Math.floor(x[i * 3 + 2] / cell)); let a = hash.get(k); if (!a) hash.set(k, a = []); a.push(i); }
    const v = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      const o = i * 3; if (T[i] < .05) continue; let room = 1;
      const a = Math.floor(x[o] / cell), b = Math.floor(x[o + 1] / cell), c = Math.floor(x[o + 2] / cell);
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) for (let dc = -1; dc <= 1; dc++) for (const j of hash.get(key(a + da, b + db, c + dc)) || []) {
        const p = j * 3, dot = n[o] * n[p] + n[o + 1] * n[p + 1] + n[o + 2] * n[p + 2]; if (dot > -.35) continue;
        const s = (x[p] - x[o]) * n[o] + (x[p + 1] - x[o + 1]) * n[o + 1] + (x[p + 2] - x[o + 2]) * n[o + 2]; if (s > -.004) room = Math.min(room, Math.max(-.6, (s - .003) / .006));
      }
      const h = T[i] / 1e3 / steps, heavy = Math.max(0, (T[i] - 24) / 40), sag = heavy * h * .5 * Math.max(0, n[o + 1] < 0 ? 1 : .45);
      for (let q = 0; q < 3; q++) v[o + q] = n[o + q] * h * room; v[o + 2] -= sag * Math.max(0, room);
    }
    for (let i = 0; i < nv * 3; i++) x[i] += v[i];
    relax(x, adj, .5, i => Math.min(1, T[i] / 16)); relax(x, adj, .5, i => Math.min(1, T[i] / 16));
  }
  for (let it = 0; it < 6; it++) { for (let i = 0; i < nv; i++) { if (T[i] < 1) continue; const o = i * 3, need = .003 + Math.min(.006, T[i] * 2e-4), d = f2.v(x[o], x[o + 1], x[o + 2]); if (d < need) { const n = f2.g(x[o], x[o + 1], x[o + 2]); for (let q = 0; q < 3; q++) x[o + q] += n[q] * (need - d) * .7; } } relax(x, adj, .4, i => Math.min(1, T[i] / 16)); }
  return x;
}

/** March from just under the skin down to the muscle: the floor of the fat layer. */
function fatFloor({ x, adj, phi }) {
  const f = field(phi), nv = x.length / 3;
  for (let it = 0; it < 24; it++) { for (let i = 0; i < nv; i++) { const o = i * 3, d = f.v(x[o], x[o + 1], x[o + 2]) - .0004; if (d <= 0) continue; const n = f.g(x[o], x[o + 1], x[o + 2]), h = Math.min(d, .006) * .85; for (let q = 0; q < 3; q++) x[o + q] -= n[q] * h; } if (it < 20) relax(x, adj, .3); }
  return x;
}

/* ---------- worker entry ---------- */
if (!isMainThread && workerData?.task) { const { task, arg } = workerData; parentPort.postMessage({ weights: solveWeights, growth: solveGrowth, under, lean: leanSkin, obese: obeseSkin, floor: fatFloor }[task](arg)); }
/** Same inputs, same answer: keep finished solves so that later stages can be tuned quickly. */
const fresh = new Set();
async function kept(dir, task, arg, by = arg) {
  const h = createHash('sha1').update(task + (task === 'under' ? under : task === 'weights' ? solveWeights : solveGrowth)); for (const k in by) h.update(ArrayBuffer.isView(by[k]) ? new Uint8Array(by[k].buffer) : JSON.stringify(by[k])); const f = path.join(dir, h.digest('hex') + '.f32'); fresh.add(path.basename(f));
  if (fs.existsSync(f)) { const b = fs.readFileSync(f), s = new Uint8Array(new SharedArrayBuffer(b.length)); s.set(b); return Object.assign(new Float32Array(s.buffer), { file: path.basename(f) }); }
  const r = await run(task, typeof arg === 'function' ? arg() : arg); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, new Uint8Array(r.buffer)); return Object.assign(r, { file: path.basename(f) });
}
const run = (task, arg) => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { task, arg } }); w.once('message', ok); w.once('error', no); });

/* ---------- how much each muscle grows, as linear stretch across the fibres ---------- */
const GROW = [
  [/deltoid muscle/, .62], [/pectoralis major/, 1.25, 1], [/Pectoralis minor/, .3], [/trapezius/, 1.25, 1], [/Latissimus dorsi/, 1.35, 1], [/biceps brachii/, .68], [/Brachialis|Coracobrachialis/, .42], [/triceps brachii/, .66],
  [/Brachioradialis/, .5], [/carpi|digitorum superficialis|digitorum profundus|Extensor digitorum(\.|$)|Pronator teres|Palmaris longus|pollicis longus|Anconeus|Supinator/i, .34], [/Rhomboid|Infraspinatus|Supraspinatus|Teres|Subscapularis|Levator scapulae/, .5],
  [/Longissimus thoracis|Iliocostalis (lumborum|thoracis)|Multifidus (lumborum|thoracis)|Spinalis thoracis/, .52], [/Rectus abdominis/, 1.1, 1], [/External abdominal oblique/, .6, 1], [/Serratus anterior/, 1, 1], [/Gluteus/, .4], [/Tensor/, .3],
  [/Rectus femoris|Vastus/, .5], [/Adductor (magnus|longus|brevis|minimus)|Pectineus/, .24], [/Gracilis|Sartorius/, .22], [/biceps femoris|Semitendinosus|Semimembranosus/, .42], [/gastrocnemius/, .62], [/Soleus/, .34], [/Tibialis anterior|Fibularis (longus|brevis)|Extensor digitorum longus/, .3],
  [/Sternocleidomastoid/, .42], [/Splenius|Semispinalis c|Scalenus/, .15], [/masseter/, .25], [/Temporalis/, .1],
];
/* ---------- fat under the skin when obese, millimetres, by skin region ---------- */
const FAT = [
  [/Hypogastric|Umbilical|Umbilicus/, 62], [/Lateral region of abdomen/, 60], [/Epigastric/, 46], [/Hypochondriac/, 48], [/Lumbar region/, 46], [/Inguinal/, 34], [/Hip region/, 50], [/Sacral/, 30],
  [/Gluteal region/, 50], [/Gluteal fold/, 34], [/Mammary/, 50], [/Inframammary/, 46], [/Pectoral region/, 34], [/Presternal/, 20], [/Lateral region of thorax/, 40], [/Infrascapular/, 34], [/Scapular region|auscultation/, 26], [/Interscapular/, 20], [/Vertebral region/, 17],
  [/Infraclavicular|Deltopectoral/, 18], [/supraclavicular/, 13], [/Deltoid region/, 20], [/(Anterior|Posterior) region of arm|bicipital groove/, 27], [/region of elbow|Cubital/, 13], [/forearm/, 12], [/wrist|foveola/, 4], [/Dorsum of hand|Palm\./, 3],
  [/Femoral triangle/, 34], [/Anterior region of thigh/, 38], [/Posterior region of thigh/, 40], [/region of knee|Popliteal/, 17], [/Posterior region of leg/, 19], [/Anterior region of leg/, 14], [/region of ankle|malleol/, 6], [/Dorsum of foot/, 4],
  [/Posterior region of neck/, 19], [/Lateral region of neck|Sternocleidomastoid/, 18], [/Carotid|Muscular triangle/, 17], [/Submandibular|Submental/, 19], [/Mental region/, 7], [/Buccal/, 14], [/Parotideo/, 13], [/Zygomatic/, 6], [/Mastoid/, 4], [/Infra-orbital/, 3], [/Nasolabial/, 4], [/Mentolabial/, 3], [/Urogenital/, 5], [/Anal region/, 12],
];
/* ---------- how tightly lean skin hugs what is below, 0 to 1, by skin region ---------- */
const FIXED = /^(Orbital|Oral|Labial|Philtrum|Nasal|Eyebrow|Urogenital)|\bmouth|\blip\b|digits|[Aa]uric|[Hh]elix|helica|[Tt]rag[iu]|[Cc]onch|[Ss]capha|[Tt]riangular[ei]?s? fossa|triangularis/, HUG = [[FIXED, 0], [/^Umbilicus|Anal region/, .3], [/Frontal|Parietal|Occipital|Infra-orbital|Mental region|Mentolabial|Nasolabial|Mastoid/, .25], [/Buccal|Zygomatic|Parotideo|Temporal/, .55], [/hand|Palm|foot|Heel|Sole|Metatarsal|Hallucial|wrist|foveola/, .35], [/./, 1]];
const pickRe = (list, n) => list.find(([r]) => r.test(n));
/* ---------- fat layer pieces ---------- */
export const FATS = [
  ['Subcutaneous fat of head and neck', /neck|carot|cervic|Sternocleido|supraclav|Muscular tri|Submand|Subment|Mental|Buccal|Parotid|Zygom|Mastoid|Frontal|Parietal|Occipital|Temporal|Infra-orb|Nasolab|Mentolab/i],
  ['Subcutaneous fat of chest', /Mammary|Pectoral|Presternal|Inframammary|Infraclav|thorax/], ['Subcutaneous fat of back', /scapular|Vertebral|Interscap|auscult|Lumbar/i],
  ['Subcutaneous fat of abdomen', /Hypogas|Umbil|abdomen|Epigas|Hypochond|Inguinal/], ['Subcutaneous fat of hips and buttocks', /Hip region|Sacral|Gluteal/],
  ['Subcutaneous fat of upper limb', /Deltoid region|Deltopec|of arm|bicipital|elbow|Cubital|forearm|wrist|foveola|Dorsum of hand|Palm\./], ['Subcutaneous fat of lower limb', /Femoral tri|thigh|knee|Popliteal|of leg|ankle|malleol|Dorsum of foot|Heel|Sole|foot\.|Metatarsal|Hallucial/],
];

/* ---------- main ---------- */
async function main(raw) {
  const t0 = Date.now(), say = (...a) => console.log(((Date.now() - t0) / 1e3).toFixed(1) + 's', ...a);
  const P = new Float32Array(fs.readFileSync(path.join(raw, 'pos.f32')).buffer), I = new Uint32Array(fs.readFileSync(path.join(raw, 'idx.u32')).buffer);
  const { jobs } = catalog(raw), L = Object.fromEntries(jobs.map(j => [j.key, j.items.filter(s => !s.obj)]));
  const geo = s => ({ p: P.subarray(s.vo * 3, (s.vo + s.vn) * 3), t: I.subarray(s.io, s.io + s.im) });
  const mid = s => { const { p } = geo(s), a = [9, 9, 9], b = [-9, -9, -9]; for (let i = 0; i < p.length; i++) { a[i % 3] = Math.min(a[i % 3], p[i]); b[i % 3] = Math.max(b[i % 3], p[i]); } return { a, b, c: a.map((x, k) => (x + b[k]) / 2) }; };

  /* bones: which limb each belongs to */
  const limb = {};
  for (const s of [...L.skeleton]) {
    const { c } = mid(s), n = s.name, side = c[0] > 0 ? 0 : 1; let b = 0;
    if (/humerus|radius|ulna|hand|carpal|scaphoid|lunate|triquet|pisiform|trapezi|capitate|hamate/i.test(n) || (Math.abs(c[0]) > .2 && c[2] > .7)) b = 1 + side;
    else if (/femur|tibia|fibula|patella/i.test(n)) b = 3 + side; else if (c[2] < .12) b = 5 + side;
    limb[s.name] = b;
  }
  const hum = mid(L.skeleton.find(s => /^Humerus\.l$/.test(s.name))), fem = mid(L.skeleton.find(s => /^Femur\.l$/.test(s.name))), tal = mid(L.skeleton.find(s => /^Talus\.l$/.test(s.name)));
  const J = { shoulder: null, hip: null, ankle: [tal.c[0], 0, tal.b[2]] };
  { // joint centres: middle of the head of the humerus and femur
    const top = (s, dz, inner) => { const { p } = geo(s), m = mid(s), v = [0, 0, 0]; let n = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 2] > m.b[2] - dz && (!inner || p[i] < m.a[0] + .045)) { n++; for (let k = 0; k < 3; k++) v[k] += p[i + k]; } return v.map(x => x / n); };
    J.shoulder = top(L.skeleton.find(s => s.name === 'Humerus.l'), .045); J.hip = top(L.skeleton.find(s => s.name === 'Femur.l'), .05, true);
  }
  say('joints', JSON.stringify(J, (k, v) => typeof v === 'number' ? +v.toFixed(3) : v), 'limb bones', [1, 2, 3, 4, 5, 6].map(b => Object.values(limb).filter(x => x === b).length).join());

  /* one continuous outer skin, regions welded together, refined for detail */
  // Most regions are a face plus a copy 3 mm in. The rest (ears, toes) keep their own mesh, like hair.
  const shell = s => { if (!/^Skin/.test(s.mat) || s.vn % 2) return false; const { p } = geo(s), h = s.vn / 2 * 3; for (let i = 0; i < h; i += 3) if (Math.abs(Math.hypot(p[i] - p[i + h], p[i + 1] - p[i + h + 1], p[i + 2] - p[i + h + 2]) - .003) > .0002) return false; return true; };
  const skin = L.skin.filter(shell), hair = L.skin.filter(s => !shell(s)); say('kept as they are:', hair.map(s => s.name).filter(n => !/\.r$/.test(n)).join(', '));
  const sheet = weldSkin(skin, geo); refine(sheet, .0055); say('skin sheet', sheet.p.length / 3, 'verts', sheet.t.length / 3, 'tris');

  /* voxels */
  const g = coarse, solid = new Uint8Array(NC), bone = new Uint8Array(new SharedArrayBuffer(NC)), tissue = new Uint8Array(new SharedArrayBuffer(NC));
  const shoot = (p, t, f) => splat(p, t, H * .45, (x, y, z) => { const c = g.at(x, y, z); if (c >= 0) f(c); });
  shoot(sheet.p, sheet.t, c => solid[c] = 1); for (const s of hair) if (/^Skin/.test(s.mat)) { const { p, t } = geo(s); shoot(p, t, c => solid[c] = 1); }
  for (const k of ['muscles', 'nerves', 'organs', 'skeleton', 'joints']) for (const s of L[k]) { const { p, t } = geo(s); shoot(p, t, c => solid[c] = 1); }
  const out = outside(solid, g); for (let i = 0; i < NC; i++) tissue[i] = out[i] ? 0 : 1;
  for (const s of L.skeleton) { const { p, t } = geo(s); shoot(p, t, c => bone[c] = limb[s.name] + 1); }
  /** Solid voxels of a closed part. */
  const fill = s => { const { p, t } = geo(s), m = mid(s), lo = m.a.map((x, k) => Math.floor((x - ORG[k]) / H) - 2), d = m.b.map((x, k) => Math.floor((x - ORG[k]) / H) + 3 - lo[k]), q = new Grid(H, lo.map((x, k) => ORG[k] + x * H), d), a = new Uint8Array(q.n); splat(p, t, H * .45, (x, y, z) => { const c = q.at(x, y, z); if (c >= 0) a[c] = 1; }); const o = outside(a, q), r = []; for (let c = 0; c < q.n; c++) if (!o[c]) r.push((c % d[0]) + lo[0] + ((Math.floor(c / d[0]) % d[1]) + lo[1]) * g.sy + (Math.floor(c / q.sz) + lo[2]) * g.sz); return r; };
  // direction out of the body, for sheet-like muscles
  const depth = edt(out, g), outward = c => { const v = [depth[c - 1] ** .5 - depth[c + 1] ** .5, depth[c - g.sy] ** .5 - depth[c + g.sy] ** .5, depth[c - g.sz] ** .5 - depth[c + g.sz] ** .5], l = Math.hypot(...v) || 1; return v.map(x => x / l); };

  /* wanted stretch: lean */
  const shared = n => new Float32Array(new SharedArrayBuffer(NC * 4 * n)), Gl = shared(6), Gf = shared(6), stL = shared(1).fill(.35), stF = shared(1).fill(.25);
  const muscle = new Uint8Array(NC);
  for (const s of L.muscles) {
    const cells = fill(s), row = pickRe(GROW, s.name); for (const c of cells) { muscle[c] = 1; stL[c] = 1; stF[c] = .35; }
    if (!row) continue; const [, k, sheetLike] = row, ax = axis(geo(s).p);
    for (const c of cells) { const o = c * 6, v = sheetLike ? outward(c) : ax, sg = sheetLike ? 1 : -1, b = sheetLike ? 0 : 1; for (let q = 0; q < 3; q++) Gl[o + q] = k * (b + sg * v[q] * v[q]); Gl[o + 3] = k * sg * v[0] * v[1]; Gl[o + 4] = k * sg * v[0] * v[2]; Gl[o + 5] = k * sg * v[1] * v[2]; }
  }
  /* wanted stretch: obese. Fat gathers in the omentum, the mesentery and the gaps between organs. */
  const organ = new Uint8Array(NC), gut = new Uint8Array(NC);
  for (const s of L.organs) { const cells = fill(s), loose = /omentum|mesocolon|Pleura/i.test(s.name); for (const c of cells) if (!loose) { organ[c] = 1; stF[c] = 2.5; } const m = mid(s); if (m.c[2] < 1.28 && m.c[2] > .92 && !/Pleura|lung|Kidney|Ureter|Suprarenal/i.test(s.name)) for (const c of cells) gut[c] = 1; }
  { const near = edt(gut, g), r2 = (.022 / H) ** 2; let n = 0; for (let i = 0; i < NC; i++) if (tissue[i] && !bone[i] && !muscle[i] && !organ[i] && near[i] <= r2) { const z = ORG[2] + (Math.floor(i / g.sz) + .5) * H; if (z < .93 || z > 1.24) continue; const y = ORG[1] + (Math.floor(i / g.sy) % DIM[1] + .5) * H, k = y < 0 ? 3.2 : 1; Gf[i * 6] = k * .8; Gf[i * 6 + 1] = k; Gf[i * 6 + 2] = k * .35; n++; } say('fat voxels around the gut', n, 'tissue', tissue.reduce((a, b) => a + b, 0)); }

  const cache = path.join(raw, 'bodies', 'cache');
  const [W, Ul, Uf] = await Promise.all([kept(cache, 'weights', { tissue, bone }), kept(cache, 'growth', { tissue, bone, G: Gl, stiff: stL }), kept(cache, 'growth', { tissue, bone, G: Gf, stiff: stF })]);
  const most = U => { let m = 0, a = 0; for (let i = 0; i < NC; i++) if (tissue[i]) { const l = Math.hypot(U[i * 3], U[i * 3 + 1], U[i * 3 + 2]); if (l > m) { m = l; a = i; } } return [m, (a % DIM[0]) * H + ORG[0], (Math.floor(a / g.sy) % DIM[1]) * H + ORG[1], Math.floor(a / g.sz) * H + ORG[2]].map(x => +x.toFixed(3)).join(' '); };
  say('solved; largest growth (m, at x y z): lean', most(Ul), '| obese', most(Uf));
  { const m = +most(Uf).split(' ')[0], k = Math.min(1.6, .062 / m); for (let i = 0; i < Uf.length; i++) Uf[i] *= k; }

  /* her body: bones, organs of the pelvis, then everything soft in between */
  const plus = (a, b, k) => { const o = shared(3); for (let i = 0; i < o.length; i++) o[i] = a[i] + k * b[i]; return o; };
  const kit = await herBody({ raw, cache, L, geo, mid, limb, J, tissue, bone, fill, outward, shoot, shared, say }), hers = herParts({ kit, cache, L, geo, limb, Ul, F: { female: { U: kit.U, m: moves('female', kit.S.J) }, female_lean: { U: plus(kit.U, Ul, .62), m: moves('female_lean', kit.S.J) } } }); say('female parts', hers.extra.length, 'and', hers.moved.length, 'reshaped');

  /* move everything under the skin, then measure distance to it */
  const F = { lean: { U: Ul, m: moves('lean', J) }, obese: { U: Uf, m: moves('obese', J) } };
  const sw = sampler(W, 6), carry = (type, p, rigid) => { const { U, m } = F[type], su = sampler(U, 3), o = new Float32Array(p.length), one = [0, 0, 0, 0, 0, 0], z0 = [0, 0, 0]; if (rigid) one[rigid - 1] = 1; for (let i = 0; i < p.length; i += 3) place(m, rigid === undefined ? sw(p[i], p[i + 1], p[i + 2]) : one, rigid === undefined ? su(p[i], p[i + 1], p[i + 2]) : z0, p[i], p[i + 1], p[i + 2], o, i); return o; };
  const below = [...L.muscles, ...L.skeleton, ...L.joints, ...L.organs, ...L.nerves.filter(s => /bulb|sclera|cornea|lacrimal|spinal cord|cerebell|gyrus/i.test(s.name))];
  const parts = type => below.map(s => { const { p, t } = geo(s); return { p: type ? carry(type, p, limb[s.name]) : p, t }; });
  const [f0, f1, f2] = (await Promise.all([null, ...TYPES].map(t => kept(cache, 'under', () => ({ parts: parts(t), bridge: t === 'lean' ? .017 : 0 }), t ? { W, U: F[t].U, m: F[t].m, r: t === 'lean' ? .017 : 0 } : { n: below.length })))).map((x, i) => Object.assign(field(x), { file: x.file })); say('distance fields');

  /* skin */
  const N0 = normals(sheet.p, sheet.t), nv = sheet.p.length / 3, adj = neighbours(sheet), gap = new Float32Array(nv);
  for (let i = 0; i < nv; i++) gap[i] = f0.v(sheet.p[i * 3], sheet.p[i * 3 + 1], sheet.p[i * 3 + 2]);
  { const s = Float32Array.from(gap).sort(); say('skin to muscle or bone now, mm:', [.05, .25, .5, .75, .95].map(q => (s[Math.floor(q * nv)] * 1e3).toFixed(1)).join(' / ')); }
  const perV = (list, d) => { const v = new Float32Array(nv).fill(d); sheet.r.forEach((r, i) => { const m = pickRe(list, skin[r].name); if (m) v[i] = m[1]; }); return v; };
  const S0 = { p: sheet.p, t: sheet.t, adj };
  const [lean, obese] = await Promise.all([run('lean', { ...S0, phi: f1.phi, x0: carry('lean', sheet.p), hug: smooth(perV(HUG, 1), adj, 14, 1) }), run('obese', { ...S0, phi: f2.phi, x0: carry('obese', sheet.p), T: smooth(perV(FAT, 0).map(x => x * 1.14), adj, 60, 1) })]); say('skins shaped');


  /* hair and nails follow the nearest skin */
  const sheets = { rest: sheet.p, lean, obese }, kept_ = [];
  const find = nearest(sheet.p); for (const s of hair) {
    const { p, t } = geo(s), r = { name: s.name, t: Uint32Array.from(t), rest: Float32Array.from(p) };
    for (const k of TYPES) { const o = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { const q = find(p[i], p[i + 1], p[i + 2]); let w = 0; const d = [0, 0, 0]; for (const [v, dist] of q) { const u = 1 / (dist + 1e-6); w += u; for (let a = 0; a < 3; a++) d[a] += u * (sheets[k][v * 3 + a] - sheet.p[v * 3 + a]); } for (let a = 0; a < 3; a++) o[i + a] = p[i + a] + d[a] / w; } r[k] = o; }
    kept_.push(r);
  }
  /* distance to the finished skins, so nothing underneath pokes through */
  const cover = Object.fromEntries(await Promise.all(TYPES.map(async k => { const u = await kept(cache, 'under', () => ({ parts: [{ p: sheets[k], t: sheet.t }, ...kept_.filter((r, i) => /^Skin/.test(hair[i].mat)).map(r => ({ p: r[k], t: r.t })), ...parts(k)], bridge: .006 }), { x: sheets[k], n: 2 }); return [k, Object.assign(field(u), { file: u.file })]; }))); say('distance to finished skins');

  /* solid pieces: skin regions, and fat between skin and muscle */
  const nrm = Object.fromEntries(Object.entries(sheets).map(([k, p]) => [k, k === 'rest' ? N0 : normals(p, sheet.t)]));
  const crisp = { ...nrm }; { const a = Float32Array.from(nrm.lean); relax(a, adj, .5); relax(a, adj, .5); const b = Float32Array.from(a), hug = smooth(perV(HUG, 1), adj, 14, 1); for (let q = 0; q < 14; q++) relax(b, adj, .6); const c = crisp.lean = Float32Array.from(a); for (let i = 0; i < nv; i++) { const v = [0, 1, 2].map(q => a[i * 3 + q] + .7 * hug[i] * (a[i * 3 + q] - b[i * 3 + q])), l = Math.hypot(...v) || 1; v.forEach((x, q) => c[i * 3 + q] = x / l); } }
  const inset = (k, i, d) => [0, 1, 2].map(q => sheets[k][i * 3 + q] - nrm[k][i * 3 + q] * d);
  const soft = Object.fromEntries(Object.entries(nrm).map(([k, n]) => { const m = Float32Array.from(n); for (let q = 0; q < 6; q++) relax(m, adj, .6); return [k, m]; }));
  const sink = (k, i, d) => { const x = sheets[k], o = i * 3, n = k === 'lean' ? f1.g(x[o], x[o + 1], x[o + 2]) : [soft[k][o], soft[k][o + 1], soft[k][o + 2]], l = Math.hypot(...n) || 1; return n.map((v, q) => x[o + q] - v / l * d); };
  const none = n => FIXED.test(n) || /Anal region/.test(n);
  // beside regions without a fat layer the skin bends sharply, so stay close under it there
  const brink = smooth(Float32Array.from(sheet.r, r => none(skin[r].name) ? 1 : 0), adj, 10, 1), sinkFat = (v) => { const w = Math.min(1, brink[v] * 6), a = sink('obese', v, .0055), b = inset('obese', v, .002); return a.map((x, q) => x + (b[q] - x) * w); };
  const pieces = [...kept_];
  const slab = (tris, top, bottom) => { // two sheets joined round the edge
    const id = new Map(), used = []; for (const v of tris) if (!id.has(v)) { id.set(v, used.length); used.push(v); }
    const n = used.length, t = [], edge = new Map(); for (let i = 0; i < tris.length; i += 3) { const [a, b, c] = [id.get(tris[i]), id.get(tris[i + 1]), id.get(tris[i + 2])]; t.push(a, b, c, a + n, c + n, b + n); for (const [p, q] of [[a, b], [b, c], [c, a]]) { if (edge.has(q + '_' + p)) edge.delete(q + '_' + p); else edge.set(p + '_' + q, [p, q]); } }
    for (const [p, q] of edge.values()) t.push(q, p, p + n, q, p + n, q + n);
    const lock = new Uint8Array(n * 2); for (const [p] of edge.values()) lock[p] = lock[p + n] = 1;
    const r = { t: new Uint32Array(t), lock }; for (const k of ['rest', ...TYPES]) { const o = new Float32Array(n * 6), m = new Float32Array(n * 6); used.forEach((v, i) => { o.set(top(k, v), i * 3); o.set(bottom(k, v), (i + n) * 3); for (let q = 0; q < 3; q++) { m[i * 3 + q] = crisp[k][v * 3 + q]; m[(i + n) * 3 + q] = -crisp[k][v * 3 + q]; } }); r[k] = o; r['n_' + k] = m; } return r;
  };
  const trisOf = f => { const a = []; for (let i = 0; i < sheet.tr.length; i++) if (f(sheet.tr[i])) a.push(sheet.t[i * 3], sheet.t[i * 3 + 1], sheet.t[i * 3 + 2]); return a; };
  const thick = { rest: .003, lean: .0015, obese: .003 };
  skin.forEach((s, r) => pieces.push({ name: s.name, ...slab(trisOf(q => q === r), (k, v) => inset(k, v, 0), (k, v) => inset(k, v, thick[k])) }));
  const F3 = { rest: f0, lean: f1 };
  const deep = Object.fromEntries(await Promise.all(['rest', 'lean'].map(async k => { const x = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) x.set(inset(k, i, .002), i * 3); return [k, await run('floor', { x, adj, phi: F3[k].phi })]; })));
  // the skin folds back on itself round the groin; let the fat thin out on to the muscle before the crease
  deep.obese = carry('obese', deep.rest); // the scan's fat floor already lies on muscle, so take it along
  const crease = along(sheet.p, adj, i => /^Urogenital/.test(skin[sheet.r[i]].name), .1), slope = v => { const t = Math.max(0, Math.min(1, (.085 - crease[v]) / .055)); return t * t * (3 - 2 * t); };
  const floor = { rest: deep.rest, lean: carry('lean', deep.rest), obese: deep.obese }, feather = (k, v, a) => { const w = slope(v); return a.map((x, q) => x + (floor[k][v * 3 + q] - x) * w); }, clear = tris => { const a = []; for (let i = 0; i < tris.length; i += 3) if (Math.min(crease[tris[i]], crease[tris[i + 1]], crease[tris[i + 2]]) > .03) a.push(tris[i], tris[i + 1], tris[i + 2]); return a; };
  const group = skin.map(s => none(s.name) ? null : (([n]) => /limb/.test(n) ? n + (/\.l$/.test(s.name) ? '.l' : '.r') : n)(FATS.find(([, r]) => r.test(s.name)) || (console.log('no fat group for', s.name), FATS[3])));
  for (const n of [...new Set(group)].filter(Boolean)) { const r = slab(clear(trisOf(r => group[r] === n)), (k, v) => feather(k, v, k === 'obese' ? sinkFat(v) : sink(k, v, k === 'lean' ? .0034 : Math.max(.0012, Math.min(.003, gap[v] * .4)))), (k, v) => { const o = v * 3, a = sink(k, v, .007); const d = deep[k]; const dep = -((d[o] - sheets[k][o]) * nrm[k][o] + (d[o + 1] - sheets[k][o + 1]) * nrm[k][o + 1] + (d[o + 2] - sheets[k][o + 2]) * nrm[k][o + 2]); const b = dep > .007 ? [d[o], d[o + 1], d[o + 2]] : a, w = slope(v) > 0 ? 0 : Math.min(1, brink[v] * 2.4), e = inset(k, v, .003); return feather(k, v, b.map((x, q) => x + (e[q] - x) * w)); }); for (const k of TYPES) press(r[k], cover[k], k === 'lean' ? .0045 : .0035); pieces.push({ name: n, fat: 1, ...r }); }

  /* write */
  const dir = path.join(raw, 'bodies'); fs.mkdirSync(dir, { recursive: true });
  const w = (n, a) => fs.writeFileSync(path.join(dir, n), new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  w('weights.f32', W); for (const k of TYPES) w('grow_' + k + '.f32', F[k].U); for (const k of FEMALE) w('grow_' + k + '.f32', hers.F[k].U);
  const chunks = [], list = []; let at = 0; const put = a => { chunks.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); const r = [at, a.length]; at += a.byteLength; const z = -at & 3; if (z) { chunks.push(new Uint8Array(z)); at += z; } return r; };
  for (const q of pieces) { const e = { name: q.name, fat: q.fat }; for (const k in q) if (ArrayBuffer.isView(q[k])) e[k] = put(q[k]); list.push(e); }
  const moved = hers.moved.map(q => ({ name: q.name, female: put(q.female), female_lean: put(q.female_lean) })); for (const q of hers.extra) { const r = put(q.rest); list.push({ name: q.name, t: put(q.t), rest: r, lean: r, obese: r, female: r, female_lean: put(q.female_lean) }); }
  fs.writeFileSync(path.join(dir, 'pieces.bin'), Buffer.concat(chunks)); fs.writeFileSync(path.join(dir, 'bodies.json'), JSON.stringify({ under: f1.file, cover: TYPES.map(k => cover[k].file), moves: Object.fromEntries([...TYPES.map(k => [k, F[k].m]), ...FEMALE.map(k => [k, hers.F[k].m])]), limb, moved, pieces: list }));
  for (const f of fs.readdirSync(cache)) if (!fresh.has(f)) fs.rmSync(path.join(cache, f)); // drop answers to old inputs
  const vol = p => { let v = 0; for (let i = 0; i < sheet.t.length; i += 3) { const [a, b, c] = [0, 1, 2].map(q => sheet.t[i + q] * 3); v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); } return v / 6 * 1e3; };
  say('written', (at / 1e6).toFixed(0) + ' MB; body volume in litres:', ...Object.entries(sheets).map(([k, p]) => k + ' ' + vol(p).toFixed(1)));
}

async function herBody({ raw, cache, L, geo, mid, limb, J, tissue, bone, fill, outward, shoot, shared, say }) {
  const g = coarse, all = new Map(Object.values(L).flat().map(s => [s.name, s])), get = n => geo(all.get(n)), src = p => fs.readFileSync(p), h = createHash('sha1').update(src(path.join(path.dirname(fileURLToPath(import.meta.url)), 'female.js'))).update(src(path.join(raw, 'female.bin'))).digest('hex').slice(0, 16);
  fs.mkdirSync(cache, { recursive: true }); const file = path.join(cache, `plan_${h}.json`); fresh.add(path.basename(file)); let S;
  if (fs.existsSync(file)) S = JSON.parse(fs.readFileSync(file, 'utf8')); else { S = her.plan(raw, get, J); const r = her.reference(raw); S.bladder = her.organ(S, r, get, 'Urinary bladder', 'fundus_of_urinary_bladder_base', 'fundus_of_urinary_bladder_dome', 'urinary_bladder_neck_smooth_muscle'); S.rectum = her.organ(S, r, get, 'Sigmoid colon', 'rectum'); fs.writeFileSync(file, JSON.stringify(S)); } say('female bones placed');
  S.rule = Object.fromEntries(L.skeleton.map(s => [s.name, her.rule(s.name, mid(s).c, limb[s.name])]));
  const U0 = shared(3), fixed = new Uint8Array(new SharedArrayBuffer(NC)), who = new Int16Array(NC).fill(-1), mids = c => [ORG[0] + (c % DIM[0] + .5) * H, ORG[1] + (Math.floor(c / g.sy) % DIM[1] + .5) * H, ORG[2] + (Math.floor(c / g.sz) + .5) * H];
  L.skeleton.forEach((s, i) => { const { p, t } = geo(s); shoot(p, t, c => who[c] = i); });
  const loose = new Uint8Array(NC), hold = (c, to) => { const m = mids(c); fixed[c] = 1; for (let k = 0; k < 3; k++) U0[c * 3 + k] = to[k] - m[k]; };
  for (let c = 0; c < NC; c++) if (who[c] >= 0) hold(c, her.moveBone(S, S.rule[L.skeleton[who[c]].name], ...mids(c)));
  for (const [n, f] of [['Urinary bladder', S.bladder], ['Sigmoid colon', S.rectum]]) for (const c of fill(all.get(n))) if (!fixed[c]) { loose[c] = 1; hold(c, her.bent(f, ...mids(c))); }
  // everything soft shrinks with the smaller frame; muscles thin out more, across their fibres
  const G = shared(6), st = shared(1).fill(.35), a = -.07; for (let c = 0; c < NC; c++) if (tissue[c]) G[c * 6] = G[c * 6 + 1] = G[c * 6 + 2] = a;
  for (const s of L.muscles) { const b = pickRe(her.SLIM, s.name)[1] - 1, flat = pickRe(GROW, s.name)?.[2], ax = axis(geo(s).p); for (const c of fill(s)) { const v = flat ? outward(c) : ax, [p, q] = flat ? [a, b] : [b, a], o = c * 6; for (let k = 0; k < 3; k++) G[o + k] = p + (q - p) * v[k] * v[k]; G[o + 3] = (q - p) * v[0] * v[1]; G[o + 4] = (q - p) * v[0] * v[2]; G[o + 5] = (q - p) * v[1] * v[2]; st[c] = 1; } }
  let U = await kept(cache, 'growth', { tissue, bone: fixed, G, stiff: st, U0 }); say('female soft tissue solved');
  // make room for the womb, ovaries and vagina: bowel goes up, rectum goes back
  const ref = her.reference(raw), sit = her.seat(S, 1), own = ['body_of_uterus', 'fundus_of_uterus', 'lower_uterine_segment', 'cervix', 'cornua', 'vagina', 'cervicovaginal_junction', 'left_ovary', 'right_ovary', 'ampulla_of_uterine_tube_L', 'ampulla_of_uterine_tube_R'].map(n => her.mapped(ref(n), sit));
  const box = new Grid(.0025, [-.13, -.13, .66], [104, 128, 120]), solid = new Uint8Array(box.n); for (const { p, t } of own) splat(p, t, .0015, (x, y, z) => { const c = box.at(x, y, z); if (c >= 0) solid[c] = 1; });
  const r2 = 6, fat = edt(solid, box).map(d => d <= r2 ? 1 : 0), back = edt(outside(fat, box), box), inn = Uint8Array.from(back, d => d > r2 ? 1 : 0), dIn = edt(inn, box), dOut = edt(inn.map(x => 1 - x), box), phi = Float32Array.from(dIn, (d, i) => (Math.sqrt(d) - Math.sqrt(dOut[i])) * box.h), near = sampler(phi, 1, box), dist = (x, y, z) => box.at(x, y, z) < 0 ? 1 : near(x, y, z)[0];
  const kind = new Uint8Array(NC); for (const s of L.organs) if (/Jejunum|colon|appendix|omentum|mesocolon/i.test(s.name)) for (const c of fill(s)) kind[c] = s.name === 'Sigmoid colon' ? 2 : 1;
  // the loops of bowel in front of the rectum are eased up over the womb together, by one smooth rule for their whole surface
  const U1 = U, s1 = sampler(U1, 3), step = (a, b, t) => { t = Math.max(0, Math.min(1, (t - a) / (b - a))); return t * t * (3 - 2 * t); }, top = 1, over = (x, y, z) => { const u = s1(x, y, z); return [x + u[0], y + u[1], z + u[2]]; }; let low = 9, floor = -9;
  for (const s of L.organs) if (/^(Jejunum|Descending colon)$/.test(s.name)) { const { p } = geo(s); for (let i = 0; i < p.length; i += 3) { const q = over(p[i], p[i + 1], p[i + 2]); if (Math.abs(q[0]) < .07 && q[1] < .03) low = Math.min(low, q[2]); } }
  for (const g of own.slice(0, 5)) for (let i = 2; i < g.p.length; i += 3) floor = Math.max(floor, g.p[i]); floor += .004; say('  lowest bowel', low.toFixed(3), 'womb reaches', floor.toFixed(3));
  const rise = (x, y, z) => { const q = over(x, y, z); if (q[2] < top && low < floor) q[2] += (top - (top - q[2]) * (top - floor) / (top - low) - q[2]) * (1 - step(.03, .075, q[1])); return q; };
  for (let round = 0; round < 4; round++) {
    let n = 0, most = 0; const fx = new Uint8Array(new SharedArrayBuffer(NC)), V0 = shared(3); fx.set(fixed); V0.set(U0);
    for (let c = 0; c < NC; c++) { if (!tissue[c] || kind[c] === 1 || (fixed[c] && !loose[c])) continue; const m = mids(c), q = m.map((v, k) => v + U[c * 3 + k]); let d = dist(...q); if (d > .0035) continue; const q0 = [...q];
      for (let it = 0; it < 40 && d <= .0035; it++) { const e = .0025, v = [dist(q[0] + e, q[1], q[2]) - dist(q[0] - e, q[1], q[2]), dist(q[0], q[1] + e, q[2]) - dist(q[0], q[1] - e, q[2]), dist(q[0], q[1], q[2] + e) - dist(q[0], q[1], q[2] - e)], l = Math.hypot(...v) || 1, w = kind[c] === 2 ? [v[0] / l * .2, 1, v[2] / l * .2] : v.map(x => x / l); for (let k = 0; k < 3; k++) q[k] += w[k] * .002; d = dist(...q); }
      fx[c] = 1; n++; most = Math.max(most, Math.hypot(...q.map((v, k) => v - q0[k]))); for (let k = 0; k < 3; k++) V0[c * 3 + k] = q[k] - m[k]; }
    say('  making room, round', round + 1, n, 'cells, up to', (most * 1e3).toFixed(0), 'mm'); if (n < 40) break; U = await kept(cache, 'growth', { tissue, bone: fx, G, stiff: st, U0: V0 });
  }
  /** Where a point of the female body sits in the scan the atlas is built on. */
  const su = sampler(U, 3), undo = (x, y, z) => { let q = [x, y, z - .0]; for (let it = 0; it < 60; it++) { const u = su(...q), e = [x - q[0] - u[0], y - q[1] - u[1], z - q[2] - u[2]]; for (let k = 0; k < 3; k++) q[k] += .6 * e[k]; if (Math.hypot(...e) < 1e-5) break; } return q; };
  const clear = q => { for (let it = 0; it < 20; it++) { const d = dist(...q); if (d > .0012) break; const e = .0025, v = [0, 1, 2].map(k => dist(...q.map((x, i) => i === k ? x + e : x)) - dist(...q.map((x, i) => i === k ? x - e : x))), l = Math.hypot(...v) || 1; q = q.map((x, k) => x + v[k] / l * .001); } return q; };
  return { S, U, ref, undo, sit, dist, clear, rise, id: h };
}

/** Parts that don't simply follow the soft tissue: bones, muscle attachments, bladder and rectum, and the organs only she has. */
function herParts({ kit, cache, L, geo, limb, Ul, F }) {
  const { S, U } = kit, one = r => [0, 1, 2, 3, 4, 5].map(k => k === r - 1 ? 1 : 0), su = sampler(U, 3), grow = sampler(Ul, 3), soft = (x, y, z) => { const u = su(x, y, z); return [x + u[0], y + u[1], z + u[2]]; };
  const pose = (p, to, r, k) => { const o = new Float32Array(p.length), w = one(r); for (let i = 0; i < p.length; i += 3) place(F[k].m, w, [to[i] - p[i], to[i + 1] - p[i + 1], to[i + 2] - p[i + 2]], p[i], p[i + 1], p[i + 2], o, i); return o; };
  // bending the pelvis takes half a minute, so finished answers are kept
  const file = path.join(cache, `moved_${kit.id}.f32`), old = fs.existsSync(file) ? new Float32Array(fs.readFileSync(file).buffer) : null, all = []; let at = 0; fresh.add(path.basename(file));
  const moved = [], add = (s, r, f) => { const { p } = geo(s), to = old ? old.subarray(at, at += p.length) : new Float32Array(p.length), seen = new Map(); all.push(to); if (!old) for (let i = 0; i < p.length; i += 3) { const k = p[i] + ',' + p[i + 1] + ',' + p[i + 2]; let q = seen.get(k); if (!q) seen.set(k, q = f(p[i], p[i + 1], p[i + 2])); to.set(q, i); } moved.push({ name: s.name, female: pose(p, to, r, 'female'), female_lean: pose(p, to, r, 'female_lean') }); return moved.at(-1); };
  for (const s of L.skeleton) add(s, limb[s.name], (x, y, z) => her.moveBone(S, S.rule[s.name], x, y, z));
  for (const s of L.attach) { const b = s.chain.find(n => S.rule[n]); if (b) add(s, limb[b], (x, y, z) => her.moveBone(S, S.rule[b], x, y, z)); }
  const by = n => L.organs.find(s => s.name === n), bladder = add(by('Urinary bladder'), 0, (x, y, z) => kit.clear(her.bent(S.bladder, x, y, z))).female; add(by('Sigmoid colon'), 0, (x, y, z) => kit.clear(her.bent(S.rectum, x, y, z)));
  if (!old) fs.writeFileSync(file, Buffer.concat(all.map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength)))); else if (at !== old.length) throw new Error('out of date: delete ' + file);
  for (const s of [...L.organs, ...L.vessels, ...L.nerves, ...L.lymph]) if (her.BOWEL.test(s.name)) { const { p } = geo(s), to = new Float32Array(p.length), more = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { const q = kit.rise(p[i], p[i + 1], p[i + 2]), g = grow(p[i], p[i + 1], p[i + 2]); to.set(q, i); for (let k = 0; k < 3; k++) more[i + k] = q[k] + .62 * g[k]; } moved.push({ name: s.name, female: to, female_lean: more }); }
  for (const s of L.vessels) if (/external pudendal/i.test(s.name)) { // in the male body these reach the scrotum
    const g = geo(s).p, to = new Float32Array(g.length), top = kit.S.J.hip[2] - .03, len = .32; for (let i = 0; i < g.length; i += 3) { const q = soft(g[i], g[i + 1], g[i + 2]); if (q[2] < top) q[2] = top - (top - q[2]) * len; to.set(q, i); } moved.push({ name: s.name, female: pose(g, to, 0, 'female'), female_lean: pose(g, to, 0, 'female_lean') }); }
  const extra = [], own = (name, { p, t }) => { const o = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { const u = grow(...kit.undo(p[i], p[i + 1], p[i + 2])); for (let k = 0; k < 3; k++) o[i + k] = p[i + k] + .62 * u[k]; } extra.push({ name, t, rest: p, female_lean: o }); };
  const part = (...n) => her.mapped(kit.ref(...n), kit.sit);
  // the scan's vagina is stretched downwards, so its lower part is drawn up to the level of the pelvic floor
  const base = Math.min(...['l', 'r'].map(d => { const p = moved.find(q => q.name === 'Hip bone.' + d).female; let m = 9; for (let i = 2; i < p.length; i += 3) m = Math.min(m, p[i]); return m; })) + .002, lift = g => { let lo = 9; for (let i = 2; i < g.p.length; i += 3) lo = Math.min(lo, g.p[i]); const top = base + .045; for (let i = 2; i < g.p.length; i += 3) if (g.p[i] < top) g.p[i] = top - (top - g.p[i]) * (top - base) / (top - lo); return g; };
  for (const q of her.PARTS) if (q.from) { const g = part(...q.from); if (q.name === 'Vagina') lift(g); if (/^Round/.test(q.name)) for (let i = 1; i < g.p.length; i += 3) g.p[i] += .012 * Math.max(0, Math.min(1, (-.02 - g.p[i]) / .03)); /* it runs inside the wall of the abdomen */ own(q.name, g); }
  { // urethra: from the neck of the bladder down the front of the vagina
    const v = lift(part('vagina')).p; let a = [0, 0, 9], low = 9; for (let i = 0; i < bladder.length; i += 3) if (bladder[i + 2] < a[2]) a = [0, bladder[i + 1], bladder[i + 2]]; for (let i = 2; i < v.length; i += 3) low = Math.min(low, v[i]);
    const front = z => { // front wall of the vagina at this height
      let y = 9; for (let i = 0; i < v.length; i += 3) if (Math.abs(v[i + 2] - z) < .004) y = Math.min(y, v[i + 1]); return y - .005; }, end = low + .004, e = front(end), path = [0, 1, 2, 3, 4].map(i => { const k = i / 4, z = a[2] + .004 + (end - a[2] - .004) * k; return [0, a[1] + (e - a[1]) * k, z]; }), over = Math.max(0, ...path.map(q => q[1] - front(q[2]))); path.forEach((q, i) => q[1] -= over * Math.sin(i / 4 * Math.PI));
    own('Female urethra', her.tube(path, .003, { steps: 40 })); }
  for (const [sd, side, ref] of [['l', 'Left', 'left'], ['r', 'Right', 'right']]) { // ovarian vessels start where the testicular ones do, then turn in to the ovary
    const lig = part('suspensory_ligament_of_ovary_' + sd.toUpperCase()).p, ov = part(ref + '_ovary').p; let hi = [0, 0, -9]; const c = [0, 0, 0]; for (let i = 0; i < lig.length; i += 3) if (lig[i + 2] > hi[2]) hi = [lig[i], lig[i + 1], lig[i + 2]]; for (let i = 0; i < ov.length; i++) c[i % 3] += ov[i] * 3 / ov.length;
    const find = n => geo(L.vessels.find(s => s.name.startsWith(`${side} testicular ${n}`))).p; own('Ovarian artery.' + sd, her.ovarian(find('artery'), soft, hi, c, .0011)); own('Ovarian vein.' + sd, her.ovarian(find('vein'), soft, hi.map((v, k) => v + (k === 1 ? .003 : 0)), c, .0015)); }
  return { moved, extra, F };
}

/* ---------- mesh helpers ---------- */
function axis(p) { // main direction of a muscle (power iteration on its spread)
  const n = p.length / 3, c = [0, 0, 0], m = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < p.length; i++) c[i % 3] += p[i] / n;
  for (let i = 0; i < p.length; i += 3) { const x = p[i] - c[0], y = p[i + 1] - c[1], z = p[i + 2] - c[2]; m[0] += x * x; m[1] += y * y; m[2] += z * z; m[3] += x * y; m[4] += x * z; m[5] += y * z; }
  let v = [.3, .3, .9]; for (let i = 0; i < 40; i++) { const u = [m[0] * v[0] + m[3] * v[1] + m[4] * v[2], m[3] * v[0] + m[1] * v[1] + m[5] * v[2], m[4] * v[0] + m[5] * v[1] + m[2] * v[2]], l = Math.hypot(...u) || 1; v = u.map(x => x / l); } return v;
}
function weldSkin(skin, geo) {
  const near = new Map(), c = .0006, p = [], t = [], tr = [], r = [];
  const look = (x, y, z, ri) => { const a = Math.floor(x / c), b = Math.floor(y / c), d = Math.floor(z / c); let best = c, hit = -1; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const v of near.get((a + i) + ',' + (b + j) + ',' + (d + k)) || []) { const l = Math.hypot(p[v * 3] - x, p[v * 3 + 1] - y, p[v * 3 + 2] - z); if (l < (r[v] === ri ? 1e-6 : best)) { best = l; hit = v; } } if (hit < 0) { hit = p.length / 3; p.push(x, y, z); r.push(ri); const k = a + ',' + b + ',' + d; near.has(k) ? near.get(k).push(hit) : near.set(k, [hit]); } return hit; };
  skin.forEach((s, ri) => { // the first half of each region is its outer face, the second half the same face 3 mm in
    const { p: q, t: u } = geo(s), h = s.vn / 2, id = []; for (let i = 0; i < h; i++) id.push(look(q[i * 3], q[i * 3 + 1], q[i * 3 + 2], ri));
    for (let i = 0; i < u.length; i += 3) if (u[i] < h && u[i + 1] < h && u[i + 2] < h) { const [a, b, c] = [id[u[i]], id[u[i + 1]], id[u[i + 2]]]; if (a !== b && b !== c && a !== c) { t.push(a, b, c); tr.push(ri); } }
  });
  // close the small gaps the source leaves between neighbouring regions, such as fingers and palm
  const half = new Map(); for (let i = 0; i < t.length; i++) { const a = t[i], b = t[i % 3 === 2 ? i - 2 : i + 1]; half.set(a + '_' + b, [a, b, tr[i / 3 | 0]]); }
  const next = new Map(); for (const [a, b, q] of half.values()) if (!half.has(b + '_' + a)) { if (!next.has(b)) next.set(b, []); next.get(b).push([a, q]); } // walk the hole, not the skin
  let filled = 0; for (const start of [...next.keys()]) for (let again = 0; again < 3; again++) {
    const loop = [start]; let q = 0, at = start; while (loop.length < 10) { const o = next.get(at); if (!o?.length) break; const e = o.find(([v]) => v === start) || o[0]; q = e[1]; at = e[0]; if (at === start) break; if (loop.includes(at)) { at = -1; break; } loop.push(at); }
    if (at !== start || loop.length < 3 || loop.length > 8) break;
    loop.forEach((v, i) => { const w = loop[(i + 1) % loop.length], o = next.get(v); o.splice(o.findIndex(([x]) => x === w), 1); }); for (let i = 1; i < loop.length - 1; i++) { t.push(loop[0], loop[i], loop[i + 1]); tr.push(q); } filled++;
  }
  console.log('small gaps closed', filled);
  return { p: new Float32Array(p), t: new Uint32Array(t), tr, r };
}
/** Split long edges until the sheet is fine enough, curving new points to follow the surface. */
function refine(s, max) {
  for (let round = 0; round < 5; round++) {
    const n = normals(s.p, s.t), p = Array.from(s.p), r = s.r, mid = new Map(), t = [], tr = []; let cut = 0;
    const split = (a, b) => { const k = a < b ? a * 1e7 + b : b * 1e7 + a; if (mid.has(k)) return mid.get(k); const d = [0, 1, 2].map(q => s.p[b * 3 + q] - s.p[a * 3 + q]); let v = -1; if (Math.hypot(...d) > max) { cut++; const ha = d[0] * n[a * 3] + d[1] * n[a * 3 + 1] + d[2] * n[a * 3 + 2], hb = d[0] * n[b * 3] + d[1] * n[b * 3 + 1] + d[2] * n[b * 3 + 2]; v = p.length / 3; for (let q = 0; q < 3; q++) p.push((s.p[a * 3 + q] + s.p[b * 3 + q]) / 2 + .125 * (hb * n[b * 3 + q] - ha * n[a * 3 + q])); r.push(r[a]); } mid.set(k, v); return v; };
    for (let i = 0; i < s.t.length; i += 3) {
      const v = [s.t[i], s.t[i + 1], s.t[i + 2]], m = [split(v[0], v[1]), split(v[1], v[2]), split(v[2], v[0])], c = m.filter(x => x >= 0).length, add = (...a) => { t.push(...a); tr.push(s.tr[i / 3]); };
      if (!c) add(...v); else if (c === 3) { add(v[0], m[0], m[2]); add(m[0], v[1], m[1]); add(m[2], m[1], v[2]); add(...m); }
      else if (c === 1) { const k = m.findIndex(x => x >= 0); add(v[k], m[k], v[(k + 2) % 3]); add(m[k], v[(k + 1) % 3], v[(k + 2) % 3]); }
      else { const k = m.findIndex(x => x < 0), a = v[k], b = v[(k + 1) % 3], e = v[(k + 2) % 3], x = m[(k + 1) % 3], y = m[(k + 2) % 3]; add(x, e, y); add(a, b, x); add(a, x, y); }
    }
    s.p = new Float32Array(p); s.t = new Uint32Array(t); s.tr = tr; if (!cut) break;
  }
}
export function normals(p, t) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const k of [a, b, c]) { n[k] += x; n[k + 1] += y; n[k + 2] += z; } }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } return n;
}
function neighbours(s) { const nv = s.p.length / 3, sets = Array.from({ length: nv }, () => new Set()); for (let i = 0; i < s.t.length; i += 3) for (let q = 0; q < 3; q++) { const a = s.t[i + q], b = s.t[i + (q + 1) % 3]; sets[a].add(b); sets[b].add(a); } const o = new Uint32Array(nv + 1), a = []; sets.forEach((x, i) => { a.push(...x); o[i + 1] = a.length; }); return { o, a: new Uint32Array(a) }; }
function smooth(v, adj, rounds, k) { for (let r = 0; r < rounds; r++) { const u = Float32Array.from(v); for (let i = 0; i < v.length; i++) { const n = adj.o[i + 1] - adj.o[i]; if (!n) continue; let s = 0; for (let e = adj.o[i]; e < adj.o[i + 1]; e++) s += u[adj.a[e]]; v[i] += k * .7 * (s / n - v[i]); } } return v; }
function relax(x, adj, k, w) { const u = Float32Array.from(x); for (let i = 0; i < x.length / 3; i++) { const n = adj.o[i + 1] - adj.o[i]; if (!n) continue; const f = w ? k * w(i) : k; if (!f) continue; for (let q = 0; q < 3; q++) { let s = 0; for (let e = adj.o[i]; e < adj.o[i + 1]; e++) s += u[adj.a[e] * 3 + q]; x[i * 3 + q] += f * (s / n - u[i * 3 + q]); } } }
/** Distance along the surface from the marked points, up to `max` metres. */
function along(p, adj, from, max) {
  const n = p.length / 3, d = new Float32Array(n).fill(max); let q = []; for (let i = 0; i < n; i++) if (from(i)) { d[i] = 0; q.push(i); }
  while (q.length) { const next = new Set(); for (const i of q) for (let e = adj.o[i]; e < adj.o[i + 1]; e++) { const j = adj.a[e], l = d[i] + Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]); if (l < d[j] - 1e-6) { d[j] = l; next.add(j); } } q = [...next]; }
  return d;
}
function nearest(p) { const h = .02, m = new Map(), key = (a, b, c) => a * 1e6 + b * 1e3 + c, q = v => Math.floor(v / h) + 100; for (let i = 0; i < p.length; i += 3) { const k = key(q(p[i]), q(p[i + 1]), q(p[i + 2])); if (!m.has(k)) m.set(k, []); m.get(k).push(i / 3); } return (x, y, z) => { for (let r = 1; r < 6; r++) { const c = []; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let d = -r; d <= r; d++) for (const v of m.get(key(q(x) + a, q(y) + b, q(z) + d)) || []) c.push([v, Math.hypot(p[v * 3] - x, p[v * 3 + 1] - y, p[v * 3 + 2] - z)]); if (c.length > 5) return c.sort((a, b) => a[1] - b[1]).slice(0, 6); } return [[0, 1]]; }; }

if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main(process.argv[2]);
