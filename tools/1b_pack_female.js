// Packs the female reference parts used by tools/female.js out of two large downloads.
//   node tools/1b_pack_female.js <3d-vh-f-united.glb> <3d-vh-f-pelvis.glb> <raw_dir>     writes <raw_dir>/female.json + .bin
// Source: Human Reference Atlas, made from the Visible Human female (CC BY 4.0).
import fs from 'node:fs';
import path from 'node:path';

function* parts(file) { // every named mesh, in world space, turned to this project's axes (z up, front at -y)
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl)), bin = b.subarray(28 + jl), dv = new DataView(bin.buffer, bin.byteOffset, bin.length);
  const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type], [get, w] = { 5126: ['getFloat32', 4], 5125: ['getUint32', 4], 5123: ['getUint16', 2] }[a.componentType], o = (v.byteOffset || 0) + (a.byteOffset || 0), st = v.byteStride || n * w, r = new Float64Array(a.count * n); for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) r[i * n + k] = dv[get](o + i * st + k * w, true); return r; };
  const mul = (a, b) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const mat = n => { if (n.matrix) return n.matrix; const t = n.translation || [0, 0, 0], [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1]; return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1]; };
  const q = j.scenes[j.scene || 0].nodes.map(i => [i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]]);
  while (q.length) {
    const [i, up] = q.pop(), n = j.nodes[i], m = mul(up, mat(n)); for (const k of n.children || []) q.push([k, m]);
    if (n.mesh !== undefined) yield { name: (n.name || '').replace(/^VH_?F_/, ''), get() { const P = [], T = []; for (const r of j.meshes[n.mesh].primitives) { const p = read(r.attributes.POSITION), t = read(r.indices), o = P.length / 3; for (let i = 0; i < p.length; i += 3) { const [x, y, z] = [p[i], p[i + 1], p[i + 2]]; P.push(m[0] * x + m[4] * y + m[8] * z + m[12], -(m[2] * x + m[6] * y + m[10] * z + m[14]), m[1] * x + m[5] * y + m[9] * z + m[13]); } for (const v of t) T.push(v + o); } return [Float32Array.from(P), Uint32Array.from(T)]; } };
  }
}
const [united, pelvis, raw] = process.argv.slice(2), list = [], out = []; let at = 0;
const add = (file, want) => { for (const s of parts(file)) if (want.test(s.name)) { const [p, t] = s.get(); list.push({ name: s.name, p: [at, p.length], t: [at + p.byteLength, t.length] }); out.push(Buffer.from(p.buffer), Buffer.from(t.buffer)); at += p.byteLength + t.byteLength; } };
add(united, /^(vagina|cervicovaginal_junction|(ampulla|isthmus|fibria|uterine_tube).*_[LR]|(right|left)_(round|uterosacral|cardinal)_ligament_of_uterus|(right|left)_uterosacral_ligament|suspensory_ligament_of_ovary_[LR]|ovarian_ligament_[LR]|broad_ligament|meso(salpinx|varium)_[LR]|(left|right)_ovary|(body|fundus)_of_uterus|cornua|lower_uterine_segment|(posterior|anterior)_wall_of_uterus|cervix|(internal|external)_cervical_os|(left|right)_uterine_(artery|vein)|fundus_of_urinary_bladder_(dome|base)|urinary_bladder_neck_smooth_muscle|ureteral_orifice_[LR]|femur_[LR]|rectum)$/);
add(pelvis, /^((ilium|ischium|pubis)_compact_bone_[LR]|sacrum|coccyx)$/);
fs.writeFileSync(path.join(raw, 'female.bin'), Buffer.concat(out)); fs.writeFileSync(path.join(raw, 'female.json'), JSON.stringify(list));
console.log(list.length, 'parts', (at / 1e6).toFixed(1), 'MB:', list.map(l => l.name).join(' '));
