// The female body, from the fascia down: how each bone of the atlas (one adult male) is reshaped, and the internal organs only she has.
// Pelvis and pelvic organs come from the Visible Human female; other proportions are average adult ratios.
import fs from 'node:fs';
import path from 'node:path';

/* ---------- reference scan ---------- */
export function reference(raw) {
  const list = JSON.parse(fs.readFileSync(path.join(raw, 'female.json'), 'utf8')), b = fs.readFileSync(path.join(raw, 'female.bin')), a = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const by = new Map(list.map(l => [l.name, { p: new Float32Array(a, ...l.p), t: new Uint32Array(a, ...l.t) }]));
  return (...names) => { const P = [], T = []; for (const n of names) { const { p, t } = by.get(n), o = P.length / 3; for (const v of p) P.push(v); for (const v of t) T.push(v + o); } return { p: Float32Array.from(P), t: Uint32Array.from(T) }; };
}
const vnormals = (p, t) => { const n = new Float32Array(p.length); for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3, u = [0, 1, 2].map(k => p[b + k] - p[a + k]), v = [0, 1, 2].map(k => p[c + k] - p[a + k]), x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; for (const q of [a, b, c]) for (let k = 0; k < 3; k++) n[q + k] += x[k]; } for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } return n; };
/** Middle of a ball-shaped joint head: least-squares sphere through the given points. */
function ball(p, use) {
  const A = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0]);
  for (let i = 0; i < p.length; i += 3) { if (!use(p[i], p[i + 1], p[i + 2])) continue; const r = [p[i], p[i + 1], p[i + 2], 1], d = r[0] ** 2 + r[1] ** 2 + r[2] ** 2; for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) A[a][b] += r[a] * r[b]; A[a][4] += r[a] * d; } }
  const s = solve(A), c = [s[0] / 2, s[1] / 2, s[2] / 2]; return { c, r: Math.sqrt(s[3] + c[0] ** 2 + c[1] ** 2 + c[2] ** 2) };
}
function solve(A) { const n = A.length; for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < A[r].length; k++) A[r][k] -= f * A[c][k]; } } return A.map((r, i) => r[n] / r[i]); }
/** Femoral head: grow a sphere from the top inner end of the bone. */
export function femurHead({ p }, side) {
  let top = -9; for (let i = 0; i < p.length; i += 3) top = Math.max(top, p[i + 2]);
  let m = [0, 0, 0], n = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 2] > top - .012) { m[0] += p[i]; m[1] += p[i + 1]; m[2] += p[i + 2]; n++; } m = m.map(x => x / n);
  let c = [m[0], m[1], m[2] - .018], r = .024, s; // the head is the highest point, at the inner side
  for (let it = 0; it < 12; it++) { s = ball(p, (x, y, z) => { const d = Math.hypot(x - c[0], y - c[1], z - c[2]); return Math.abs(d - r) < .004 && (x - c[0]) * side < r * .35 && z > c[2] - r * .8; }); if (!(s.r > .015 && s.r < .035)) break; c = s.c; r = s.r; } return { c, r };
}

/* ---------- fitting one bone's shape to another ---------- */
function finder(p, n, h = .008) { const m = new Map(), k = (a, b, c) => (a + 500) * 1e6 + (b + 500) * 1e3 + c + 500, f = v => Math.floor(v / h); for (let i = 0; i < p.length; i += 3) { const q = k(f(p[i]), f(p[i + 1]), f(p[i + 2])); m.has(q) ? m.get(q).push(i) : m.set(q, [i]); }
  return (x, y, z, nx, ny, nz) => { let best = 1e9, hit = -1; for (let r = 0; r < 7; r++) { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) === r) for (const i of m.get(k(f(x) + a, f(y) + b, f(z) + c)) || []) { const g = n[i] * nx + n[i + 1] * ny + n[i + 2] * nz; if (g < .2) continue; const d = Math.hypot(p[i] - x, p[i + 1] - y, p[i + 2] - z) + (1 - g) * .004; if (d < best) { best = d; hit = i; } } if (hit >= 0 && best < r * h) break; } return hit < 0 ? null : [hit, best]; }; }
/** Bend `src` on to `dst`, coarse to fine. Returns stages of control points whose offsets blend smoothly. */
export function fit(src, dst, start, aff = 40) {
  const { p, t } = src, look = finder(dst.p, vnormals(dst.p, dst.t)), step = Math.max(1, Math.floor(p.length / 3 / 1500)), id = []; for (let i = 0; i < p.length / 3; i += step) id.push(i);
  let A = start; const apply = (A, x, y, z) => [0, 1, 2].map(k => A[k][0] * x + A[k][1] * y + A[k][2] * z + A[k][3]);
  let q = new Float32Array(p.length); const all = () => { for (let i = 0; i < p.length; i += 3) q.set(apply(A, p[i], p[i + 1], p[i + 2]), i); }; all();
  for (let it = 0; it < aff; it++) { // straight stretch and turn first
    const n = vnormals(q, t), M = [0, 1, 2].map(() => Array.from({ length: 4 }, () => [0, 0, 0, 0, 0])), pairs = []; for (const i of id) { const o = i * 3, h = look(q[o], q[o + 1], q[o + 2], n[o], n[o + 1], n[o + 2]); if (h) pairs.push([o, ...h]); }
    pairs.sort((a, b) => a[2] - b[2]); for (const [o, h] of pairs.slice(0, Math.floor(pairs.length * .8))) { const r = [p[o], p[o + 1], p[o + 2], 1]; for (let k = 0; k < 3; k++) for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) M[k][a][b] += r[a] * r[b]; M[k][a][4] += r[a] * dst.p[h + k]; } }
    A = M.map(solve); all();
  }
  const stages = [];
  for (const s of [.05, .035, .025, .018, .013, .009]) for (let rep = 0; rep < 3; rep++) {
    const n = vnormals(q, t), c = [], d = []; for (const i of id) { const o = i * 3, h = look(q[o], q[o + 1], q[o + 2], n[o], n[o + 1], n[o + 2]); if (!h || h[1] > .04) continue; c.push(q[o], q[o + 1], q[o + 2]); for (let k = 0; k < 3; k++) d.push(dst.p[h[0] + k] - q[o + k]); }
    const st = { s, c: c.map(r6), d: d.map(r6) }; stages.push(st); for (let i = 0; i < p.length; i += 3) q.set(bend(st, q[i], q[i + 1], q[i + 2]), i);
  }
  return { A, stages, out: q };
}
const r6 = x => Math.round(x * 1e6) / 1e6;
function bend({ s, c, d }, x, y, z) { let w = 1e-9, a = 0, b = 0, e = 0; const k = 1 / (2 * s * s); for (let i = 0; i < c.length; i += 3) { const r = (c[i] - x) ** 2 + (c[i + 1] - y) ** 2 + (c[i + 2] - z) ** 2, g = Math.exp(-r * k); w += g; a += g * d[i]; b += g * d[i + 1]; e += g * d[i + 2]; } return [x + a / w, y + b / w, z + e / w]; }
export function bent(f, x, y, z) { let v = [0, 1, 2].map(k => f.A[k][0] * x + f.A[k][1] * y + f.A[k][2] * z + f.A[k][3]); for (const s of f.stages) v = bend(s, ...v); return v; }

/* ---------- proportions, female over male, for average adults of the same population ---------- */
export const RATIO = { pelvis: .93, legs: .93, legBone: .885, foot: .905, trunkTall: .945, trunkWide: .905, trunkDeep: .91, shoulders: .885, skull: .955, jaw: .93, arms: .915, armBone: .87, hand: .895 };

/** Work out where every bone goes. Returns plain data, so it can be saved and read by other steps. */
export function plan(raw, bone, J) {
  const ref = reference(raw), R = RATIO, S = {}, hipZ = J.hip[2] * R.legs;
  const hL = femurHead(ref('femur_L'), 1), hR = femurHead(ref('femur_R'), -1), mL = femurHead(bone('Femur.l'), 1), mid = [0, 1, 2].map(k => (hL.c[k] + hR.c[k]) / 2);
  const hipF = [Math.abs(hL.c[0] - hR.c[0]) / 2 * R.pelvis, mL.c[1], hipZ], sc = R.pelvis, toF = v => [(v[0] - mid[0]) * sc, (v[1] - mid[1]) * sc + mL.c[1], (v[2] - mid[2]) * sc + hipZ];
  const put = g => { const p = new Float32Array(g.p.length); for (let i = 0; i < p.length; i += 3) p.set(toF([g.p[i], g.p[i + 1], g.p[i + 2]]), i); return { p, t: g.t }; };
  const flip = g => { const p = Float32Array.from(g.p), t = Uint32Array.from(g.t); for (let i = 0; i < p.length; i += 3) p[i] *= -1; for (let i = 0; i < t.length; i += 3) [t[i], t[i + 1]] = [t[i + 1], t[i]]; return { p, t }; };
  const hip = s => put(ref(`ilium_compact_bone_${s}`, `ischium_compact_bone_${s}`, `pubis_compact_bone_${s}`));
  const at = (from, to, k = 1) => [0, 1, 2].map(a => [0, 1, 2, 3].map(b => b === 3 ? to[a] - k * from[a] : a === b ? k : 0));
  const hb = bone('Hip bone.l'), start = at(mL.c, hipF); S.hip = [fit(hb, hip('L'), start), fit(hb, flip(hip('R')), start)].map(({ A, stages }) => ({ A, stages })); // both sides, averaged
  const sac = put(ref('sacrum')), mean = g => { const m = [0, 0, 0]; for (let i = 0; i < g.p.length; i++) m[i % 3] += g.p[i] * 3 / g.p.length; return m; };
  const both = (g, dst) => { const c = mean(g), e = mean(dst), m = [0, e[1], e[2]]; return [fit(g, dst, at(c, e)), fit(g, flip(dst), at(c, [-e[0], e[1], e[2]]))].map(({ A, stages }) => ({ A, stages })); };
  S.sacrum = both(bone('Sacrum'), sac); S.coccyx = both(bone('Coccyx'), put(ref('coccyx')));
  S.J = { hip: hipF, male: { ...J, hip: mL.c } }; S.head = [mL.r, (hL.r + hR.r) / 2 * sc]; S.place = { mid, sc, y: mL.c[1], z: hipZ };
  // the spine sits on the new sacrum
  const s1 = [0, .017, .962], up = pair(S.sacrum, ...s1); S.s1 = [s1, [0, up[1], up[2]]];
  const T = v => trunk(S, ...v), C1 = [0, .018, 1.543]; S.c1 = [C1, T(C1)];
  // limbs as chains of straight segments
  const sh = J.shoulder, el = [.2085, .026, 1.092], wr = [.2525, -.008, .853], kn = [.083, .021, .432], an = J.ankle, shF = T(sh), go = (a, b, o, k) => [0, 1, 2].map(i => o[i] + (b[i] - a[i]) * k);
  const elF = go(sh, el, shF, R.arms), wrF = go(el, wr, elF, R.arms), knF = [.0865, kn[1] * .95, hipZ - (mL.c[2] - kn[2]) * R.legs], anF = [.073, an[1] + .006, an[2] * R.foot];
  S.seg = { arm: [sh, el, shF, elF, R.armBone], fore: [el, wr, elF, wrF, R.armBone], hand: [wr, null, wrF, null, R.hand], thigh: [mL.c, kn, hipF, knF, R.legBone], shank: [kn, an, knF, anF, R.legBone], foot: [an, null, anF, null, R.foot] };
  Object.assign(S.J, { shoulder: shF, elbow: elF, wrist: wrF, knee: knF, ankle: anF }); return S;
}
const pair = (f, x, y, z) => { const a = bent(f[0], x, y, z), b = bent(f[1], x, y, z); return a.map((v, k) => (v + b[k]) / 2); };
const ease = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
function trunk(S, x, y, z) { const R = RATIO, [a, b] = S.s1, w = R.trunkWide + (R.shoulders - R.trunkWide) * ease((z - 1.28) / .14); return [x * w, b[1] + (y - a[1]) * R.trunkDeep, b[2] + (z - a[2]) * R.trunkTall]; }
/** Straight segment: stretched along its length, slimmed across it. */
function along([a, b, A, B, k], x, y, z) {
  if (!b) return [A[0] + (x - a[0]) * k, A[1] + (y - a[1]) * k, A[2] + (z - a[2]) * k];
  const d = b.map((v, i) => v - a[i]), D = B.map((v, i) => v - A[i]), l = Math.hypot(...d), L = Math.hypot(...D), u = d.map(v => v / l), U = D.map(v => v / L);
  const r = [x - a[0], y - a[1], z - a[2]], s = r[0] * u[0] + r[1] * u[1] + r[2] * u[2], side = r.map((v, i) => v - s * u[i]);
  // turn the sideways part with the smallest rotation taking u to U
  const c = [u[1] * U[2] - u[2] * U[1], u[2] * U[0] - u[0] * U[2], u[0] * U[1] - u[1] * U[0]], g = u[0] * U[0] + u[1] * U[1] + u[2] * U[2], m = (c[0] * side[0] + c[1] * side[1] + c[2] * side[2]) / (1 + g), q = [c[1] * side[2] - c[2] * side[1], c[2] * side[0] - c[0] * side[2], c[0] * side[1] - c[1] * side[0]];
  return side.map((v, i) => A[i] + U[i] * s * L / l + k * (g * v + q[i] + m * c[i]));
}
/** Which rule moves a bone, from its name and middle. */
export function rule(name, c, limb) {
  if (/^Hip bone/.test(name)) return 'hip'; if (/^Sacrum/.test(name)) return 'sacrum'; if (/^Coccyx/.test(name)) return 'coccyx';
  const s = [null, 'arm', 'arm', 'leg', 'leg', 'foot', 'foot'][limb];
  if (s === 'arm') return /humerus/i.test(name) ? 'arm' : c[2] < .855 ? 'hand' : /radius|ulna/i.test(name) ? 'fore' : c[2] < .88 ? 'hand' : 'fore';
  if (s === 'leg') return /femur|patella/i.test(name) ? 'thigh' : 'shank'; if (s === 'foot') return 'foot';
  return c[2] > 1.555 || /mandib|maxill|tooth|teeth|incisor|canine|molar|palat|vomer|nasal|occipital|hyoid/i.test(name) && c[2] > 1.47 ? 'skull' : 'trunk';
}
export function moveBone(S, r, x, y, z) {
  const m = x < 0 ? -1 : 1;
  if (r === 'trunk') return trunk(S, x, y, z);
  if (r === 'skull') { const [a, b] = S.c1, k = RATIO.skull, j = k + (RATIO.jaw - k) * ease((1.575 - z) / .05) * ease((.0 - y) / .03); return [x * j, b[1] + (y - a[1]) * k, b[2] + (z - a[2]) * k]; }
  if (r === 'sacrum' || r === 'coccyx') { const a = pair(S[r], x, y, z), b = pair(S[r], -x, y, z); return [(a[0] - b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }
  const v = r === 'hip' ? pair(S.hip, x * m, y, z) : along(S.seg[r], x * m, y, z); v[0] *= m; return v;
}

/* ---------- soft tissue ---------- */
export const MALE_ONLY = /penis|scrot|^Testis|testicular (artery|vein)|^Prostate|^Seminal gland|^Ductus deferens|^Ejaculatory duct|^Epididymis|^Urethra$|^Urogenital region/i;
/** Bowel loops, and what hangs with them, that sit on top of the womb. */
export const BOWEL = /^(Jejunum|(Descending|Ascending|Transverse) colon|(Free|Mesocolic|Omental) taenia|Vermiform appendix|(Greater|Lesser) omentum|Mesocolon|Meso-appendix|Marginal artery|Superior anorectal artery|Sigmoid (arteries|veins|nodes))(\.[lr])?$|\bcolic|ileocolic|appendicular|mesenteric/i;
/** Muscle thickness across its fibres, female over male, on top of the shorter bones. */
export const SLIM = [[/deltoid|pector|trapez|latissimus|biceps brachii|brachi|carpi|digitorum (superf|prof)|Extensor digitorum(\.|$)|Pronator|pollicis|Anconeus|Supinator|Rhomboid|spinatus|Teres|Subscap|Serratus|Levator scap/i, .80], [/Glute|Rectus femoris|Vastus|Adductor|Pectineus|Gracilis|Sartorius|femoris|Semi(tend|memb)|Tensor|gastroc|Soleus|Tibialis|Fibularis|hallucis/i, .87], [/abdom|Longissimus|Iliocostalis|Multifidus|Spinalis|Psoas|Iliacus|Quadratus lumb/i, .86], [/./, .9]];
/** Place a point of the reference scan in the female body. Pelvic organs keep their full size about the womb. */
export const WOMB = [-.0125, .05, .04];
export const seat = (S, k = S.place.sc) => (x, y, z) => { const { mid, sc, y: Y, z: Z } = S.place, w = WOMB, v = [w[0] + (x - w[0]) * k / sc, w[1] + (y - w[1]) * k / sc, w[2] + (z - w[2]) * k / sc]; return [(v[0] - mid[0]) * sc, (v[1] - mid[1]) * sc + Y, (v[2] - mid[2]) * sc + Z]; };
export const mapped = (g, f) => { const p = new Float32Array(g.p.length); for (let i = 0; i < p.length; i += 3) p.set(f(g.p[i], g.p[i + 1], g.p[i + 2]), i); return { p, t: g.t }; };
/** Stretch a soft pelvic organ of the atlas to the place and size of hers; what hangs off it follows. */
export function organ(S, ref, bone, name, ...names) {
  const g = bone(name), d = mapped(ref(...names), seat(S)), box = p => { const a = [9, 9, 9], b = [-9, -9, -9]; for (let i = 0; i < p.length; i++) { a[i % 3] = Math.min(a[i % 3], p[i]); b[i % 3] = Math.max(b[i % 3], p[i]); } return [a, b]; };
  const [a, b] = box(g.p), [c, e] = box(d.p), m = (c[0] + e[0]) / 2; for (let i = 0; i < d.p.length; i += 3) d.p[i] -= m; c[0] -= m; e[0] -= m; // on the midline, like the atlas
  const k = a.map((v, i) => (e[i] - c[i]) / (b[i] - v)), start = [0, 1, 2].map(i => [0, 1, 2, 3].map(j => j === 3 ? c[i] - k[i] * a[i] : i === j ? k[i] : 0)); return { A: start, stages: [] };
}

/* ---------- organs only she has ---------- */
const V = 'Visceral systems.g', IN = ['Female internal genitalia.g', 'Female genital system.g', 'Genital systems.g', V], UT = ['Uterus.g', ...IN], LG = ['Ligaments of uterus and ovaries.g', ...IN];
const HRA = 'Shaped on a real scan: the Human Reference Atlas model of the Visible Human female.', DRAWN = 'Drawn for this viewer from standard anatomical descriptions, not taken from a scan.';
/** [name, layer, group, colour, parents, reference meshes or null if drawn] */
export const PARTS = [
  ['Fundus of uterus', 'organs', 3, 'c4706a', UT, ['fundus_of_uterus', 'cornua']], ['Body of uterus', 'organs', 3, 'bd6761', UT, ['body_of_uterus']], ['Isthmus of uterus', 'organs', 3, 'b8655f', UT, ['lower_uterine_segment']], ['Cervix', 'organs', 3, 'cf8279', UT, ['cervix']],
  ['Vagina', 'organs', 3, 'd1908a', IN, ['vagina', 'cervicovaginal_junction']], ['Female urethra', 'organs', 2, 'd8a890', ['Urinary system.g', V], null],
  ...['l', 'r'].flatMap(s => { const S = s.toUpperCase(), side = s === 'l' ? 'left' : 'right', wrong = s === 'l' ? 'right' : 'left', FT = [`Fallopian tube.${s}`, ...IN]; return [ // the scan's round ligaments are labelled the wrong way round
    [`Isthmus of uterine tube.${s}`, 'organs', 3, 'd99a6c', FT, [`isthmus_of_fallopian_tube_${S}`]], [`Ampulla of uterine tube.${s}`, 'organs', 3, 'dda577', FT, [`ampulla_of_uterine_tube_${S}`]], [`Infundibulum of uterine tube.${s}`, 'organs', 3, 'd59468', FT, [`uterine_tube_infundibulum_${S}`]], [`Fimbriae of uterine tube.${s}`, 'organs', 3, 'd98d7c', FT, [`fibria_of_uterine_tube_${S}`]],
    [`Ovary.${s}`, 'organs', 3, 'ead9bd', IN, [`${side}_ovary`]],
    [`Suspensory ligament of ovary.${s}`, 'organs', 3, 'd8c9a6', LG, [`suspensory_ligament_of_ovary_${S}`]], [`Ovarian ligament.${s}`, 'organs', 3, 'd8c9a6', LG, [`ovarian_ligament_${S}`]], [`Round ligament of uterus.${s}`, 'organs', 3, 'd3c3a0', LG, [`${wrong}_round_ligament_of_uterus`]], [`Uterosacral ligament.${s}`, 'organs', 3, 'd3c3a0', LG, [`${side}_uterosacral_ligament`]], [`Cardinal ligament.${s}`, 'organs', 3, 'd3c3a0', LG, [`${side}_cardinal_ligament_of_uterus`]],
    [`Mesosalpinx.${s}`, 'organs', 5, 'e3c98d', LG, [`mesosalpinx_${S}`]], [`Mesovarium.${s}`, 'organs', 5, 'e3c98d', LG, [`mesovarium_${S}`]],
    [`Uterine artery.${s}`, 'vessels', 1, 'c4302b', ['Anterior division of internal iliac artery.' + s, 'Internal iliac artery.' + s], [`${side}_uterine_artery`]], [`Uterine veins.${s}`, 'vessels', 2, '3f62ad', ['Internal iliac vein.' + s], [`${side}_uterine_vein`]],
    [`Ovarian artery.${s}`, 'vessels', 1, 'c4302b', ['Abdominal aorta'], null], [`Ovarian vein.${s}`, 'vessels', 2, '3f62ad', [s === 'l' ? 'Left renal vein' : 'Inferior vena cava (abdominal part)'], null],
  ]; }),
  ['Broad ligament of the uterus', 'organs', 5, 'e3c98d', LG, ['broad_ligament']],
].map(([name, layer, group, color, chain, from]) => ({ name, layer, group, color, chain, from, note: from ? HRA : DRAWN }));

/* ---------- drawn tubes ---------- */
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), sub = (a, b) => a.map((v, i) => v - b[i]), len = a => Math.hypot(...a), unit = a => { const l = len(a) || 1; return a.map(v => v / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export function tube(path, r, { n = 14, steps = 60, up = [0, 0, 1] } = {}) {
  const c = spline(path, steps), P = [], T = []; let side = null;
  c.forEach((q, i) => { const d = unit(sub(c[Math.min(steps, i + 1)], c[Math.max(0, i - 1)])); side = unit(side ? sub(side, d.map(v => v * dot(side, d))) : cross(d, Math.abs(dot(d, unit(up))) > .95 ? [1, 0, 0] : up)); const w = cross(d, side), k = typeof r === 'function' ? r(i / steps) : r, [a, b] = Array.isArray(k) ? k : [k, k]; for (let j = 0; j < n; j++) { const g = j / n * 2 * Math.PI; P.push(...add(add(q, side, Math.cos(g) * a), w, Math.sin(g) * b)); } });
  for (let i = 0; i < steps; i++) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + (j + 1) % n; T.push(a, b, a + n, b, b + n, a + n); }
  for (const i of [0, steps]) { const m = P.length / 3; P.push(...c[i]); for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + (j + 1) % n; i ? T.push(a, b, m) : T.push(b, a, m); } }
  return { p: Float32Array.from(P), t: Uint32Array.from(T) };
}
function spline(p, steps) { const out = [], n = p.length - 1; for (let i = 0; i <= steps; i++) { const u = i / steps * n, k = Math.min(n - 1, Math.floor(u)), t = u - k, a = p[Math.max(0, k - 1)], b = p[k], c = p[k + 1], d = p[Math.min(n, k + 2)]; out.push(b.map((_, q) => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3))); } return out; }
/** An ovarian vessel. p: the testicular one at rest, f: carries it into her body, lig/w: ligament and ovary it enters. */
export function ovarian(p, f, lig, w, r) {
  const c = []; for (let z = 1.1; z > .955; z -= .012) { const q = [0, 0, 0]; let n = 0; for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 2] - z) < .003) { n++; for (let k = 0; k < 3; k++) q[k] += p[i + k]; } if (n > 4) c.push(f(...q.map(v => v / n))); }
  const end = c.at(-1), out = [end[0] + (lig[0] - end[0]) * .45, end[1] + (lig[1] - end[1]) * .45, end[2] + (lig[2] - end[2]) * .5]; return tube([...c, out, lig, w], r, { steps: 160, n: 10 });
}
