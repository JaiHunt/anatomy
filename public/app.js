import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- data ---------- */
let M, S, byId, kids = new Map(), layerIdx = {};
const TW = 128, TH = 32;                                   // one texel per structure
const colData = new Uint8Array(TW * TH * 4), offData = new Float32Array(TW * TH * 4);
const tCol = new THREE.DataTexture(colData, TW, TH); tCol.colorSpace = THREE.SRGBColorSpace;
const tOff = new THREE.DataTexture(offData, TW, TH, THREE.RGBAFormat, THREE.FloatType);
const layers = [];                                         // { solid, ghost, geo, pos, nor, alt }
const TYPES = ['', 'lean', 'obese', 'female', 'female_lean', 'female_obese'];
const ATTR = TYPES.map((_, i) => 'offset' + i), morphAttrs = ATTR.slice(1);
const shape = new Float32Array(morphAttrs.length);
let shown = 0;                                             // whose parts are on screen: 0 male, 1 female

/* ---------- scene ---------- */
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, .01, 30);
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .42;
const key = new THREE.DirectionalLight(0xfff4e6, 2.1), rim = new THREE.DirectionalLight(0xcfe9ff, .9);
key.position.set(-.7, .9, 1); rim.position.set(1, .3, -.6); camera.add(key, rim, key.target, rim.target);
key.target.position.set(0, 0, -1); rim.target.position.set(0, 0, -1); scene.add(camera);
const body = new THREE.Group(); body.rotation.x = -Math.PI / 2; scene.add(body);  // source data is Z-up
const ctl = new OrbitControls(camera, canvas);
ctl.enableDamping = !calm.matches; ctl.dampingFactor = .12; ctl.zoomToCursor = true; ctl.maxDistance = 9; ctl.minDistance = .006;
let dirty = true; const redraw = () => { dirty = true; }; ctl.addEventListener('change', redraw);

const VERT = `attribute float aid; attribute vec4 ${morphAttrs.join(', ')}; uniform float uB[${shape.length}]; uniform float uS, uPush; uniform sampler2D tCol, tOff; uniform float uMode; varying vec3 vC; varying float vHi; varying float vId;\n`;
const FETCH = `int i_ = int(aid + .5); ivec2 t_ = ivec2(i_ % ${TW}, i_ / ${TW}); vec4 c_ = texelFetch(tCol, t_, 0), o_ = texelFetch(tOff, t_, 0);\n`;
const CULL = `if (abs(c_.a - uMode) > .2) gl_Position = vec4(2., 2., 2., 1.);\n`;
const blend = term => morphAttrs.map((a, i) => term(a) + ' * uB[' + i + ']').join(' + ');
const SHAPE = `(${blend(a => a + '.xyz')}) * uS`, uS = { value: 0 };
const OCT = `vec3 oct_(float w) { w += 32768.; vec2 e = vec2(floor(w / 256.), mod(w, 256.)) / 127. - 1.; vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y)); if (n.z < 0.) n.xy = (1. - abs(n.yx)) * vec2(n.x < 0. ? -1. : 1., n.y < 0. ? -1. : 1.); return normalize(n); }\n`;
// While the skin is on, everything under it is drawn slightly deeper, so nothing grazes through.
const PUSH = `if (uPush > 0.) { vec4 v_ = mvPosition; v_.xyz += normalize(v_.xyz) * uPush; v_ = projectionMatrix * v_; gl_Position.z = v_.z / v_.w * gl_Position.w; }\n`, push8 = { value: 0 }, push0 = { value: 0 };
function material(rough, ghost, push) {
  const m = new THREE.MeshStandardMaterial({ roughness: rough, side: ghost ? THREE.FrontSide : THREE.DoubleSide, transparent: ghost, depthWrite: !ghost });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { tCol: { value: tCol }, tOff: { value: tOff }, uB: { value: shape }, uS, uPush: push, uMode: { value: ghost ? .5 : 1 } });
    s.vertexShader = VERT + OCT + s.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      float b_ = ${blend(() => '1.')};
      if (b_ > 0.) objectNormal = normalize(objectNormal * (1.0001 - b_) + ${blend(a => 'oct_(' + a + '.w)')});`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FETCH} transformed += o_.xyz + ${SHAPE}; vC = c_.rgb; vHi = o_.w;`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + PUSH + CULL);
    s.fragmentShader = 'varying vec3 vC; varying float vHi;\n' + s.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vC;')
      .replace('#include <emissivemap_fragment>', `float f_ = 1. - abs(dot(normalize(normal), normalize(vViewPosition)));
        totalEmissiveRadiance += vHi * (vec3(1., .72, .2) * (.10 + .75 * f_ * f_));
        ${ghost ? 'diffuseColor.a = .045 + .40 * f_ * f_;' : 'diffuseColor.rgb *= 1. - .35 * f_ * f_;'}`);
  };
  m.customProgramCacheKey = () => ghost ? 'g' : 's'; return m;
}
const pickMat = new THREE.ShaderMaterial({
  uniforms: { tCol: { value: tCol }, tOff: { value: tOff }, uB: { value: shape }, uS, uPush: { value: 0 }, uMode: { value: 1 } }, side: THREE.DoubleSide, blending: THREE.NoBlending,
  vertexShader: VERT + `void main(){ ${FETCH} vId = aid + 1.; vec4 mvPosition = modelViewMatrix * vec4(position + o_.xyz + ${SHAPE}, 1.); gl_Position = projectionMatrix * mvPosition; ${PUSH} ${CULL} }`,
  fragmentShader: `varying float vId; void main(){ float v = floor(vId + .5); gl_FragColor = vec4(mod(v, 256.) / 255., floor(v / 256.) / 255., 0., 1.); }`,
});
const pickRT = new THREE.WebGLRenderTarget(1, 1), pickPx = new Uint8Array(4);

/* ---------- state ---------- */
const st = { lay: [], grp: [], hidden: new Set(), shown: new Set(), iso: null, sel: null, ghost: false, pins: true, sex: 0, body: 0 };
const history = [];
const snap = () => ({ lay: [...st.lay], grp: st.grp.map(g => [...g]), hidden: new Set(st.hidden), shown: new Set(st.shown), iso: st.iso, sel: st.sel, ghost: st.ghost, sex: st.sex, body: st.body });
const push = () => { history.push(snap()); if (history.length > 60) history.shift(); $('undo').disabled = false; };
let hover = -1, explode = 0;

const typeNow = () => st.sex * 3 + st.body;
const inBody = (s, sex = st.sex) => !s.x || s.x === sex + 1;
const modeOf = s => {
  if (!inBody(s, shown)) return 0;
  if (st.iso) return st.iso.set.has(s.id) ? (st.hidden.has(s.id) ? 0 : (s.gl || s.L === layerIdx.fat) && st.iso.set.size > 1 ? 1 : 2) : st.ghost && !s.alt && s.L !== layerIdx.attach && s.L !== layerIdx.skin && s.L !== layerIdx.fat && s.L !== layerIdx.fascia && s.L !== layerIdx.muscles ? 1 : 0;
  if (st.hidden.has(s.id)) return 0;
  if (st.shown.has(s.id)) return 2;
  if (s.alt || !st.grp[s.L][s.g]) return 0;
  return s.gl ? Math.min(1, st.lay[s.L]) : st.lay[s.L];
};
const mode = new Uint8Array(TW * TH);
const V = new THREE.Vector3(), Q = new THREE.Vector3();
const bounds = s => s['b' + typeNow()] || s.b;
const mid = s => { const b = bounds(s); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; };
function boxOf(ids) {
  const b = [9, 9, 9, -9, -9, -9];
  for (const id of ids) { const t = bounds(byId[id]); for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], t[k]); b[k + 3] = Math.max(b[k + 3], t[k + 3]); } }
  return b;
}
function sync() {
  const sel = st.sel && !(st.iso && st.sel.ids.every(i => st.iso.set.has(i)) && st.sel.ids.length === st.iso.set.size) ? new Set(st.sel.ids) : null;
  const vis = [];
  for (const s of S) { const m = mode[s.id] = modeOf(s); colData[s.id * 4 + 3] = m === 2 ? 255 : m ? 128 : 0; if (m === 2) vis.push(s.id); }
  tCol.needsUpdate = true;
  const span = M.quant.span, k = explode / 100;
  let c = [0, 0, 1]; if (st.iso) { const b = boxOf(st.iso.set); c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; }
  for (const s of S) {
    const o = s.id * 4, m = mid(s), w = st.iso ? [1.4, 1.4, 1.4] : [1.6, 2.6, .35];
    for (let a = 0; a < 3; a++) offData[o + a] = k ? (m[a] - c[a]) * w[a] * k / span : 0;
    offData[o + 3] = sel?.has(s.id) ? 1 : s.id === hover ? .55 : 0;
  }
  tOff.needsUpdate = true; push8.value = !st.iso && !k && st.lay[layerIdx.skin] === 2 ? .008 : 0;
  // draw only the index ranges in use
  layers.forEach((L, i) => {
    if (!L) return;
    for (const [mesh, want] of [[L.solid, 2], [L.ghost, 1]]) {
      const runs = []; let last = null;
      for (const s of L.items) { if (mode[s.id] !== want) continue; if (last && last[0] + last[1] === s.i[0]) last[1] += s.i[1]; else runs.push(last = [s.i[0], s.i[1]]); }
      mesh.visible = runs.length > 0; mesh.geometry.clearGroups();
      if (runs.length > 48) mesh.geometry.addGroup(0, M.layers[i].in, 0); else for (const r of runs) mesh.geometry.addGroup(r[0], r[1], 0);
    }
  });
  redraw();
}

/* ---------- camera ---------- */
let fly = null;
const DIR = { front: [0, 0, 1], back: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0], top: [0, 1, .001] };
function pads() { // room taken by the panels, so the subject sits in the clear area
  if (innerWidth <= 800) return { l: 0, r: 0, t: 140, b: st.sel ? innerHeight * .46 + 48 : $('bar').offsetHeight + 70 };
  return { l: 332, r: st.sel ? (innerWidth <= 1100 ? 336 : 388) : 0, t: 64, b: $('bar').offsetHeight + 32 };
}
function frame(ids, dir, instant) {
  const b = boxOf(ids);
  if (st.iso && explode) for (let k = 0; k < 3; k++) { const m = (b[k] + b[k + 3]) / 2, h = (b[k + 3] - b[k]) / 2 * (1 + 1.1 * explode / 100); b[k] = m - h; b[k + 3] = m + h; }
  const c = new THREE.Vector3((b[0] + b[3]) / 2, (b[2] + b[5]) / 2, -(b[1] + b[4]) / 2);
  const d = dir ? new THREE.Vector3(...dir).normalize() : camera.position.clone().sub(ctl.target).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), d).normalize(), up = new THREE.Vector3().crossVectors(d, right);
  let w = 0, h = 0, z = 0;
  for (let i = 0; i < 8; i++) {
    V.set(b[i & 1 ? 3 : 0], b[i & 2 ? 5 : 2], -b[i & 4 ? 4 : 1]).sub(c);
    w = Math.max(w, Math.abs(V.dot(right))); h = Math.max(h, Math.abs(V.dot(up))); z = Math.max(z, Math.abs(V.dot(d)));
  }
  const p = pads(), pw = Math.max(200, innerWidth - p.l - p.r), ph = Math.max(200, innerHeight - p.t - p.b), t = Math.tan(camera.fov * Math.PI / 360);
  const small = innerWidth <= 800, room = st.iso && st.pins && labelled() ? (small ? .4 : .55) : .9;       // leave a margin for landmark labels
  const dist = Math.max(h / t * innerHeight / (ph * (st.iso ? .84 : .97)), w / t * innerHeight / (pw * room)) + z * (st.iso ? 1 : .3);
  const to = c.clone().addScaledVector(d, Math.max(dist, .012));
  if (instant || calm.matches) { camera.position.copy(to); ctl.target.copy(c); fly = null; ctl.update(); redraw(); }
  else fly = { t: 0, p0: camera.position.clone(), q0: ctl.target.clone(), p1: to, q1: c };
}
function resize() {
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; shift(); redraw();
}
let sx = 0, sy = 0;
function shift(ease) {
  const p = pads(), tx = (p.r - p.l) / 2, ty = (p.b - p.t) / 2; if (ease && !calm.matches) { sx += (tx - sx) * .15; sy += (ty - sy) * .15; if (Math.abs(tx - sx) + Math.abs(ty - sy) > .5) dirty = true; else { sx = tx; sy = ty; } } else { sx = tx; sy = ty; }
  camera.setViewOffset(innerWidth, innerHeight, sx, sy, innerWidth, innerHeight);
}

/* ---------- body types ---------- */
const NOTE = ['', 'Muscles enlarged and nearly all fat removed. Worked out from the scanned body, not a scan of someone else.', 'Fat added under the skin and around the gut. Worked out from the scanned body, not a scan of someone else.',
  'The pelvis and pelvic organs follow a female scan. The rest is reshaped from the male atlas, with estimated skin and fat.',
  'Female model with estimated muscle growth and reduced body fat. The pelvis and pelvic organs follow a female scan.',
  'Female model with extra fat under the skin and around the gut. The pelvis and pelvic organs follow a female scan.'];
const fetched = [Promise.resolve()];
let morph = null;
/** Fetch the offsets that turn the scanned body into another shape, once. */
function loadShape(t) {
  return fetched[t] ??= Promise.all(M.layers.map(async (L, i) => {
    if (!L.extra[t - 1]) return;
    const raw = await bytes(`data/${TYPES[t]}/${L.key}.bin`, () => {}), out = new Int16Array(L.vn * 4); await MeshoptDecoder.ready;
    MeshoptDecoder.decodeVertexBuffer(new Uint8Array(out.buffer), L.vn, 8, raw);
    layers[i].alt[t] = out; const b = new THREE.InterleavedBuffer(out, 4);
    for (const m of [layers[i].solid, layers[i].ghost]) m.geometry.setAttribute(ATTR[t], new THREE.InterleavedBufferAttribute(b, 4, 0, false));
  })).catch(e => { fetched[t] = undefined; throw e; });
}
function showBody(say) {
  document.querySelectorAll('[data-body]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.body === st.body));
  document.querySelectorAll('[data-sex]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.sex === st.sex));
  $('bodyNote').textContent = say || NOTE[typeNow()];
}
/** Blend to the body chosen in st.sex and st.body. */
function toBody() {
  const t = typeNow(), go = t => {
    const to = new Float32Array(shape.length);
    if (t) to[t - 1] = 1;
    // Sex-specific meshes have no counterpart to interpolate from.
    const sexChanged = shown !== st.sex;
    shown = st.sex;
    if (sexChanged || calm.matches || shape.every((v, i) => v === to[i])) { shape.set(to); morph = null; }
    else morph = { t: 0, a: shape.slice(), b: to };
    clearAuto(); sync(); if (st.iso) buildPins();
  };
  showBody(); if (!t) return go(0);
  if (M.layers.some((L, i) => L.extra[t - 1] && !layers[i]?.alt[t])) showBody('Loading this body');
  return loadShape(t).then(() => { if (typeNow() !== t) return; showBody(); go(t); }, () => { if (typeNow() !== t) return; st.body = 0; if (layers.some(L => !L.alt[typeNow()])) st.sex = 0; keepParts(); go(typeNow()); select(st.sel); showBody('This body could not be loaded. Try again.'); });
}
/** Drop anything selected or isolated that the current body doesn't have. */
function keepParts() {
  const f = x => { const ids = x.ids.filter(i => inBody(byId[i])); return ids.length ? { ...x, ids } : null; };
  if (st.sel) st.sel = f(st.sel); if (st.iso) { const x = f(st.iso.x), set = [...st.iso.set].filter(i => inBody(byId[i])); st.iso = x && set.length ? { set: new Set(set), x } : null; }
}
function setBody(sex, t) { push(); const was = st.iso, had = st.sex; st.sex = sex; st.body = t; if (sex !== had) keepParts(); toBody(); select(st.sel); if (st.iso) frame([...st.iso.set]); else if (was || sex !== had) frame(home()); }

/* ---------- picking ---------- */
function idPass(rt, w, h, px) {

  const bg = renderer.getClearAlpha(); scene.overrideMaterial = pickMat; const env = scene.environment; scene.environment = null;
  const g = layers.map(L => L?.ghost.visible); layers.forEach(L => { if (L) L.ghost.visible = false; });
  renderer.setRenderTarget(rt); renderer.setClearAlpha(0); renderer.clear(); renderer.render(scene, camera);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); renderer.setRenderTarget(null); renderer.setClearAlpha(bg);
  layers.forEach((L, i) => { if (L) L.ghost.visible = g[i]; }); scene.overrideMaterial = null; scene.environment = env;
}
// A single depth-tested ID image for labels and whole-body coverage checks.
function idImage(w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h), px = new Uint8Array(w * h * 4);
  shift(); idPass(rt, w, h, px); rt.dispose();
  return (x, y) => {
    const i = 4 * (Math.floor(x) + w * (h - 1 - Math.floor(y)));
    return px[i] + px[i + 1] * 256 - 1;
  };
}
function pick(x, y) {
  camera.setViewOffset(innerWidth, innerHeight, sx + x, sy + y, 1, 1); idPass(pickRT, 1, 1, pickPx); shift();
  return pickPx[0] + pickPx[1] * 256 - 1;
}
const SIDE = ['', 'Left ', 'Right ', '', ''];
const full = s => { const n = s.n, p = SIDE[s.sd || 0]; return p ? p + (/^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n) : n; };
let down = null, hoverT = 0, mouse = null;
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, performance.now()]; fly = null; canvas.classList.add('drag'); setHover(-1); });
addEventListener('pointerup', () => canvas.classList.remove('drag'));
canvas.addEventListener('pointerup', e => {
  if (!down || !M) return; const [x, y, t] = down; down = null;
  if (Math.hypot(e.clientX - x, e.clientY - y) > 5 || performance.now() - t > 600 || e.button) return;
  const id = pick(e.clientX, e.clientY);
  if (id < 0) { if (st.sel && !st.iso) { push(); select(null); } } else { push(); select(partSel(id)); }
});
canvas.addEventListener('dblclick', e => { const id = pick(e.clientX, e.clientY); if (id >= 0) { push(); isolate(partSel(id)); } });
canvas.addEventListener('pointermove', e => { mouse = e.pointerType === 'mouse' && !e.buttons ? [e.clientX, e.clientY] : null; });
canvas.addEventListener('pointerleave', () => { mouse = null; setHover(-1); });
function setHover(id) {
  if (id === hover) return; const old = hover; hover = id;
  if (old >= 0 || id >= 0) { for (const i of [old, id]) if (i >= 0) offData[i * 4 + 3] = st.sel?.ids.includes(i) && !st.iso ? 1 : i === hover ? .55 : 0; tOff.needsUpdate = true; redraw(); }
  canvas.classList.toggle('on', id >= 0); $('tip').style.opacity = id >= 0 ? 1 : 0; if (id >= 0) $('tip').textContent = full(byId[id]);
}

/* ---------- selection ---------- */
const under = n => { const out = [], q = [n]; while (q.length) { const k = q.pop(); for (const c of kids.get(k) || []) if (c.s !== undefined && c.node === undefined) out.push(c.s); else { q.push(c.node); if (c.s !== undefined) out.push(c.s); } } return [...new Set(out)]; };
const inBrain = n => { for (let p = n; p >= 0; p = M.nodes[p].p) if (M.nodes[p].n === 'Brain') return true; return false; };
// A part plus whatever is modelled inside it (the stomach's lining, the pancreatic duct).
const partSel = id => { const s = byId[id], ids = [id]; if (s.L === layerIdx.organs && !/bronch/i.test(s.n)) { const n = M.nodes.findIndex(k => k.s === id); if (n >= 0) for (const i of under(n)) if (i !== id && !byId[i].alt && byId[i].L === s.L) ids.push(i); } return { ids, s: id }; };
const groupSel = n => { const N = M.nodes[n]; const ids = under(n).filter(i => byId[i].L !== layerIdx.attach && !(byId[i].L === layerIdx.nerves && byId[i].g === 1 && inBrain(n))), here = ids.filter(i => inBody(byId[i])); return { ids: here.length ? here : ids, node: n, s: N.s }; };
/** Go to the body that has a part, if this one doesn't, and give the part back. */
const meet = go => { let x = go(); if (!x.ids.some(i => inBody(byId[i]))) { st.sex = 1 - st.sex; toBody(); x = go(); } return x; };
const slug = t => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const titleOf = x => x.node !== undefined ? M.nodes[x.node].n : full(byId[x.s]);
function select(x) {
  st.sel = x; mouse = null; if (hover >= 0) setHover(-1); document.body.classList.toggle('sel', !!x); sync(); info(); refresh();
  if (!x && !st.iso) try { window.history.replaceState(null, '', '#'); } catch {}
}
function isolate(x) {
  st.iso = { set: new Set(x.ids), x }; for (const i of x.ids) st.hidden.delete(i);
  $('explode').value = explode = 0; setHover(-1); select(x); frame(x.ids);
  try { window.history.replaceState(null, '', '#' + slug(titleOf(x))); } catch {}
}
function leave() { st.iso = null; $('explode').value = explode = 0; select(st.sel); frame(home()); try { window.history.replaceState(null, '', '#'); } catch {} }
const home = () => S.filter(s => s.L === layerIdx.skeleton).map(s => s.id);
function undo() {
  const h = history.pop(); if (!h) return; const was = st.iso; const old = typeNow(); Object.assign(st, h); $('undo').disabled = !history.length; if (typeNow() !== old) toBody(); select(st.sel);
  if (was !== st.iso) frame(st.iso ? [...st.iso.set] : home());
}

/* ---------- info panel ---------- */
const shards = new Map();
const article = async i => { if (i < 0) return null; const k = Math.floor(i / M.shard); if (!shards.has(k)) shards.set(k, fetch(`data/info/${k}.json`).then(r => { if (!r.ok) throw r.status; return r.json(); }).catch(e => { shards.delete(k); throw e; })); return (await shards.get(k))[i % M.shard]; };
const size = ids => { const b = boxOf(ids), d = [b[3] - b[0], b[5] - b[2], b[4] - b[1]].map(x => x * 100), f = x => x < 1 ? (x * 10).toFixed(1) + ' mm' : x.toFixed(1) + ' cm'; return `${f(d[0])} wide, ${f(d[1])} tall, ${f(d[2])} deep`; };
let token = 0;
async function info(pin) {
  const box = $('info'), x = st.sel, my = ++token; box.hidden = !x; if (!x) return;
  const N = x.node !== undefined ? M.nodes[x.node] : null, s = N ? null : byId[x.s], any = byId[x.ids[0]];
  const isolated = st.iso && st.iso.set.size === x.ids.length && x.ids.every(i => st.iso.set.has(i));
  const trail = []; for (let p = N ? N.p : s.p; p >= 0; p = M.nodes[p].p) trail.push(p);
  const out = [];
  out.push(el('button', { className: 'x', textContent: '×', ariaLabel: 'Close', onclick: () => { push(); if (st.iso) { st.sel = null; leave(); } else select(null); } }));
  out.push(el('h2', { textContent: titleOf(x) })); const la = N ? N.l : s.l; if (la) out.push(el('p', { className: 'la', lang: 'la', textContent: la }));
  if (trail.length) { const p = el('p', { className: 'in' }, 'Part of '); trail.forEach((t, i) => p.append(i ? ' in ' : '', el('button', { textContent: M.nodes[t].n, onclick: () => { push(); const g = groupSel(t); if (st.iso) isolate(g); else select(g); } }))); out.push(p); }
  out.push(el('div', { className: 'act' },
    isolated ? null : el('button', { className: 'go', textContent: 'Isolate', onclick: () => { push(); isolate(x); } }),
    isolated ? null : el('button', { textContent: 'Hide', onclick: () => { push(); x.ids.forEach(i => { st.hidden.add(i); st.shown.delete(i); }); select(null); } }),
    el('button', { textContent: 'Zoom to', onclick: () => frame(x.ids) })));
  const f = M.facts[N ? N.n : s.n], dl = el('dl'), row = (k, v) => v && dl.append(el('div', {}, el('dt', { textContent: k }), el('dd', {}, v)));
  if (f) { row('What it does', f[0]); row('Where it is', f[1]); }
  if (s?.act && !f) row('Action', s.act);
  if (s?.at) { row('Origin', s.at[0].join(', ')); row('Insertion', s.at[1].join(', ')); }
  if (f) { row('Blood supply', f[2]); row('Nerve supply', f[3]); row('Typical size', f[4]); row('Worth knowing', f[5]); }
  const up = M.nodes[N ? N.p : s.p];
  if (up?.s !== undefined && (any.L === layerIdx.vessels || any.L === layerIdx.nerves)) row('Branch of', el('button', { className: 'lk', textContent: full(byId[up.s]), onclick: () => { push(); const y = partSel(up.s); st.iso ? isolate(y) : select(y); } }));
  { const l = M.layers[any.L].label, g = M.layers[any.L].groups[any.g]; row('System', l === g ? l : l + ', ' + g.toLowerCase()); } row('In this model', size(x.ids)); if (N) row('Contains', x.ids.length + ' separate parts');
  out.push(dl);
  if (s?.v) out.push(el('p', { className: 'note', textContent: 'A variation: this part is not present in everyone.' }));
  if (s?.note) out.push(el('p', { className: 'note', textContent: s.note }));
  const text = el('div', {}); out.push(text); box.replaceChildren(...out); if (!pin) box.scrollTop = 0;
  // article: a landmark's, this part's own, or the nearest group that has one
  let a = pin ? pin[1] : N ? N.a : s.a, from = pin ? pin[0] : null;
  if (pin && a < 0) { text.append(el('h3', { textContent: pin[0] }), el('p', { textContent: 'No article for this landmark in the atlas.' })); return; }
  if (a < 0) for (const t of trail) if (M.nodes[t].a >= 0) { a = M.nodes[t].a; from = M.nodes[t].n; break; }
  if (a < 0) { text.append(el('p', { className: 'src', textContent: 'The atlas has no article for this part.' })); return; }
  let art; try { art = await article(a); } catch { if (my === token) text.append(el('p', { className: 'src', textContent: 'The article could not be loaded. Select the part again to retry.' })); return; }
  if (my !== token) return;
  if (pin) text.append(el('h3', { textContent: pin[0] })); else if (from) text.append(el('p', { className: 'src', textContent: `No separate article for this part. This describes the wider structure: ${from}.` }));
  let cur = text, first = true;
  for (const [h, d, ...ps] of art.s) {
    if (h && d === 0) { cur = el('details', {}, el('summary', { textContent: h })); text.append(cur); }
    else if (h) cur.append(el('h4', { textContent: h }));
    ps.forEach((p, i) => { if (first && i === 2 && ps.length > 3) { cur = el('details', {}, el('summary', { textContent: 'More overview' })); text.append(cur); } cur.append(el('p', { textContent: p })); }); first = false;
  }
  const src = el('p', { className: 'src' }, 'Article text: ');
  if (art.u && /^https?:/.test(art.u)) src.append(el('a', { href: art.u, target: '_blank', rel: 'noopener', textContent: /wikipedia/.test(art.u) ? 'Wikipedia' : 'source' }), ', via Z-Anatomy'); else src.append('Z-Anatomy');
  text.append(src, el('p', { className: 'src', textContent: 'For learning, not medical advice. Models: BodyParts3D (DBCLS, CC BY-SA 2.1 JP) and Z-Anatomy (CC BY-SA 4.0), including University of Dundee and L. Cowley models under CC BY-NC.' + (st.sex ? ' Female pelvis and pelvic organs: Human Reference Atlas (CC BY 4.0).' : '') }));
  if (pin) text.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
}

/* ---------- landmarks ---------- */
let pins = [], auto = false, still = 0;
const fine = () => { const a = st.iso ? [...st.iso.set] : []; return a.length <= 4 ? a.flatMap(i => (M.pins[i] || []).map(p => [i, p])) : []; };
const labelled = () => st.iso && (st.iso.set.size > 1 || fine().length > 0);
const NS = 'http://www.w3.org/2000/svg';
function addPin(text, go, o) { const b = el('button', { textContent: text, title: text, onclick: go }); $('labels').append(b); const line = document.createElementNS(NS, 'line'), dot = document.createElementNS(NS, 'circle'); dot.setAttribute('r', 2.5); $('pins').append(line, dot); pins.push({ b, line, dot, ...o }); }
/** Label a group by looking at which parts are really visible from here. */
function autoPins() {
  const w = Math.round(innerWidth / 3), h = Math.round(innerHeight / 3), at = idImage(w, h), a = new Map();
  const each = f => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const id = at(x, h - 1 - y); if (id >= 0) f(id, x, y); } };
  each((id, x, y) => { let q = a.get(id); if (!q) a.set(id, q = { n: 0, x: 0, y: 0, d: 1e9 }); q.n++; q.x += x; q.y += y; });
  each((id, x, y) => { const q = a.get(id), d = (x - q.x / q.n) ** 2 + (y - q.y / q.n) ** 2; if (d < q.d) { q.d = d; q.px = x; q.py = y; } });
  pins = []; $('labels').replaceChildren(); $('pins').replaceChildren();
  [...a].filter(([, q]) => q.n > 14).sort((p, q) => q[1].n - p[1].n).slice(0, innerWidth <= 800 ? 10 : 30).forEach(([id, q]) => addPin(full(byId[id]), () => { push(); isolate(partSel(id)); }, { id, sx: (q.px + .5) * 3, sy: innerHeight - (q.py + .5) * 3 }));
}
function buildPins() {
  pins = []; $('labels').replaceChildren(); $('pins').replaceChildren();
  const has = fine(); auto = !has.length && !!st.iso && st.iso.set.size > 1; still = 0;
  $('isoPinsL').hidden = !labelled(); if (!st.pins) { auto = false; return; }
  for (const [id, p] of has) {
    // surface normal at the landmark tells us whether it faces the viewer
    const s = byId[id], L = layers[s.L]; if (!L) continue; const { span, origin } = M.quant; let best = 1e9, bi = 0;
    for (let k = s.i[0]; k < s.i[0] + s.i[1]; k++) { const v = L.idx[k] * 4; const d = (L.pos[v] / 65535 * span + origin[0] - p[2]) ** 2 + (L.pos[v + 1] / 65535 * span + origin[1] - p[3]) ** 2 + (L.pos[v + 2] / 65535 * span + origin[2] - p[4]) ** 2; if (d < best) { best = d; bi = v; } }
    const off = t => { const a = L.alt[t], m = M.quant.morph; return a ? new THREE.Vector3(a[bi] * m, a[bi + 2] * m, -a[bi + 1] * m) : new THREE.Vector3(); };
    addPin(p[0], () => info(p), { id, d: morphAttrs.map((_, i) => off(i + 1)), p: new THREE.Vector3(p[2], p[4], -p[3]), n: new THREE.Vector3(L.nor[bi], L.nor[bi + 2], -L.nor[bi + 1]).normalize() });
  }
}
function drawPins() {
  if (!pins.length) return; const pd = pads(), W = innerWidth, H = innerHeight, tag = W <= 800 ? 112 : 190, vis = [[], []];
  let lo = 1e9, hi = -1e9;
  const bb = boxOf(st.iso ? st.iso.set : [pins[0].id]);
  for (let i = 0; i < 8; i++) { V.set(bb[i & 1 ? 3 : 0], bb[i & 2 ? 5 : 2], -bb[i & 4 ? 4 : 1]).project(camera); const x = (V.x + 1) / 2 * W; lo = Math.min(lo, x); hi = Math.max(hi, x); }
  for (const q of pins) {
    if (q.sx !== undefined) { q.x = q.sx; q.y = q.sy; q.on = q.x > pd.l && q.x < W - pd.r && q.y > pd.t - 20 && q.y < H - pd.b + 20; if (q.on) vis[q.x < (lo + hi) / 2 ? 0 : 1].push(q); continue; }
    Q.copy(camera.position).sub(q.p).normalize(); const face = q.n.dot(Q) > .12;
    V.copy(q.p); const o = q.id * 4, sp = M.quant.span; q.d?.forEach((v, k) => V.addScaledVector(v, shape[k])); V.x += offData[o] * sp; V.y += offData[o + 2] * sp; V.z -= offData[o + 1] * sp; V.project(camera);
    q.x = (V.x + 1) / 2 * W; q.y = (1 - V.y) / 2 * H; q.on = face && V.z < 1 && q.x > pd.l && q.x < W - pd.r && q.y > pd.t && q.y < H - pd.b;
    if (q.on) vis[q.x < (lo + hi) / 2 ? 0 : 1].push(q);
  }
  const top = pd.t + 12, bot = H - pd.b - 12, gap = 25, cap = Math.floor((bot - top) / gap), shown = new Set();
  vis.forEach((a, side) => {
    a.sort((p, q) => p.y - q.y); if (a.length > cap) { const step = a.length / cap; a = Array.from({ length: cap }, (_, i) => a[Math.floor(i * step)]); }
    let y = top; const ys = a.map(q => y = Math.max(q.y, y + gap)); let lim = bot;
    for (let i = a.length - 1; i >= 0; i--) { ys[i] = Math.min(ys[i], lim); lim = ys[i] - gap; }
    const x = side ? Math.min(W - pd.r - tag, hi + 24) : Math.max(pd.l + tag, lo - 24);
    a.forEach((q, i) => {
      shown.add(q); q.b.className = side ? 'r' : 'l'; q.b.style.left = x + 'px'; q.b.style.maxWidth = Math.min(210, (side ? W - pd.r - x : x - pd.l) - 4) + 'px'; q.b.style.top = ys[i] - 12 + 'px';
      for (const [k, v] of [['x1', q.x], ['y1', q.y], ['x2', x], ['y2', ys[i]]]) q.line.setAttribute(k, v); q.dot.setAttribute('cx', q.x); q.dot.setAttribute('cy', q.y);
    });
  });
  for (const q of pins) { const d = shown.has(q) ? '' : 'none'; q.b.style.display = q.line.style.display = q.dot.style.display = d; }
}

/* ---------- controls ---------- */
function buildLayers() {
  M.layers.forEach((L, i) => {
    const seg = el('span', { className: 'seg', role: 'group', ariaLabel: L.label }), li = el('li');
    [['On', 2], ['Ghost', 1], ['Off', 0]].forEach(([t, v]) => seg.append(el('button', { textContent: t, onclick: () => { push(); if (st.iso) st.iso = null; st.lay[i] = v; S.forEach(s => { if (s.L === i) { st.hidden.delete(s.id); st.shown.delete(s.id); } }); select(st.sel); } })));
    const sub = el('ul', { hidden: true }), tw = el('button', { className: 'tw', textContent: '▸', ariaLabel: 'Show groups in ' + L.label, ariaExpanded: 'false', onclick: () => { sub.hidden = !sub.hidden; tw.textContent = sub.hidden ? '▸' : '▾'; tw.ariaExpanded = String(!sub.hidden); } });
    L.groups.forEach((g, j) => { const c = el('input', { type: 'checkbox', checked: true, id: `g-${L.key}-${j}`, onchange: () => { push(); st.grp[i][j] = c.checked; if (st.iso) st.iso = null; select(st.sel); } }); sub.append(el('li', {}, el('label', {}, c, g))); });
    if (L.key === 'lymph') sub.append(el('li', { className: 'hint', textContent: 'The source atlas has no lymph vessels, only nodes and organs.' }));
    const only = el('button', { className: 'nm', textContent: L.label, title: 'Show only this layer, with a ghosted skeleton', onclick: () => { push(); st.iso = null; const solo = st.lay.every((v, k) => k === i ? v === 2 : k === layerIdx.skeleton ? v < 2 : !v); st.lay = st.lay.map((_, k) => solo ? (k === layerIdx.attach ? 0 : 2) : k === i ? 2 : k === layerIdx.skeleton ? 1 : 0); select(null); } });
    const available = [0, 1].map(sex => L.groups.map((_, j) => S.some(s => s.L === i && s.g === j && inBody(s, sex))));
    const row = el('div', { className: 'row' }, tw, only, seg);
    li.append(row, sub); $('layerList').append(li); L.ui = { row, seg, sub, available };
  });
}
function refresh() {
  const order = layerIdx.attach;
  let n = 0; while (n < order && st.lay[n] === 0) n++;
  $('peel').value = Math.min(n, order - 1);
  $('peelOut').textContent = n === 0 ? 'Whole body' : n >= order ? 'Nothing left' : 'Down to ' + M.layers[n].label.toLowerCase();
  M.layers.forEach(({ ui }, i) => {
    ui.row.classList.toggle('off', !st.lay[i]);
    [2, 1, 0].forEach((v, k) => ui.seg.children[k].setAttribute('aria-pressed', st.lay[i] === v));
    ui.sub.querySelectorAll('input').forEach((c, j) => {
      c.checked = st.grp[i][j];
      c.closest('li').hidden = !ui.available[st.sex][j];
    });
  });
  $('iso').hidden = !st.iso; $('isoGhost').checked = st.ghost; $('isoPins').checked = st.pins; buildPins(); redraw();
}
$('peel').addEventListener('input', e => { const n = +e.target.value; push(); st.iso = null; st.hidden.clear(); st.shown.clear(); st.lay = st.lay.map((v, i) => i === layerIdx.attach ? v : i < n ? 0 : 2); select(null); });
$('explode').addEventListener('input', e => { explode = +e.target.value; clearAuto(); sync(); });
$('explode').addEventListener('change', () => { if (st.iso) frame([...st.iso.set]); });
function clearAuto() { still = 0; if (auto && pins.length) { pins = []; $('labels').replaceChildren(); $('pins').replaceChildren(); } }
ctl.addEventListener('change', clearAuto);
$('undo').onclick = undo;
$('reset').onclick = () => { push(); Object.assign(st, start()); toBody(); $('explode').value = explode = 0; select(null); frame(home(), DIR.front); };
$('isoBack').onclick = () => { push(); leave(); };
$('isoGhost').onchange = e => { st.ghost = e.target.checked; sync(); }; $('isoPins').onchange = e => { st.pins = e.target.checked; refresh(); };
$('layersToggle').onclick = () => $('layersToggle').ariaExpanded = String($('layers').classList.toggle('open'));
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => frame(st.iso ? [...st.iso.set] : home(), DIR[b.dataset.view]));
addEventListener('keydown', e => {
  if (e.target.matches('input[type=search]') || !M) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); } else if (e.ctrlKey || e.metaKey || e.altKey) return;
  else if (e.key === '/') { e.preventDefault(); $('search').focus(); } else if (e.key === 'Escape') { if (st.iso) { push(); leave(); } else if (st.sel) { push(); select(null); } }
  else if (e.key === 'i' && st.sel) { push(); isolate(st.sel); } else if (e.key === 'h' && st.sel) { push(); st.sel.ids.forEach(i => st.hidden.add(i)); select(null); } else if (e.key === 'f' && st.sel) frame(st.sel.ids);
});
const start = () => ({ lay: M.layers.map(L => L.key === 'attach' ? 0 : 2), grp: M.layers.map(L => L.groups.map(() => true)), hidden: new Set(), shown: new Set(), iso: null, sel: null, ghost: false, pins: true, sex: 0, body: 0 });
document.querySelectorAll('[data-body]').forEach(b => b.onclick = () => { if (M && document.body.dataset.ready) setBody(st.sex, st.body === +b.dataset.body ? 0 : +b.dataset.body); });
document.querySelectorAll('[data-sex]').forEach(b => b.onclick = () => { if (M && document.body.dataset.ready && st.sex !== +b.dataset.sex) setBody(+b.dataset.sex, st.body); });

/* ---------- search ---------- */
let entries = [], hits = [], at = 0;
const norm = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/oesoph/g, 'esoph').replace(/caec/g, 'cec').replace(/aem/g, 'em').replace(/coeli/g, 'celi').replace(/[^a-z0-9 ]/g, ' ');
const ALSO = { 'Calcaneal tendon': 'achilles', Hypophysis: 'pituitary', 'Suprarenal gland': 'adrenal', Clavicle: 'collarbone', Scapula: 'shoulder blade', Patella: 'kneecap', Mandible: 'jaw', Tibia: 'shin', Trachea: 'windpipe', Oesophagus: 'food pipe,gullet', 'Jejunum and ileum': 'small bowel,small intestine', 'Urinary bladder': 'bladder', 'Vermiform appendix': 'appendix', Femur: 'thigh bone', Humerus: 'upper arm bone', 'Ductus deferens': 'vas deferens', Eyeball: 'eye', 'Palatine tonsil': 'tonsils', 'Bones of cranium': 'skull,cranium', 'Vertebral column': 'spine,backbone', 'Rectus abdominis muscle': 'abs,six pack', 'Descending and sigmoid colon': 'large bowel', 'Bronchial tree': 'airways', 'Pubis': 'pubic bone', 'Skeletal system': 'skeleton,bones', Sternum: 'breastbone', 'Subcutaneous fat of abdomen': 'belly fat,fat,body fat', 'Greater omentum': 'visceral fat', 'Muscular system': 'muscles', Uterus: 'womb', 'Fallopian tube': 'oviduct,uterine tube', Ovary: 'ovaries', Breast: 'breasts', 'Mammary gland': 'breast gland', 'Lactiferous ducts': 'milk ducts', Vulva: 'female external genitalia,external female genitalia', 'Labium majus': 'labia majora,outer labia', 'Labium minus': 'labia minora,inner labia', Cervix: 'neck of womb', 'Female genital system': 'female reproductive system', 'Male genital system': 'male reproductive system' };
const alias = n => (ALSO[n] || '').split(',').map(a => norm(a).trim()).filter(Boolean);
function buildSearch() {
  const whose = ids => { const has = k => ids.some(i => inBody(byId[i], k)); return has(0) ? has(1) ? 0 : 1 : 2; };
  M.nodes.forEach((n, i) => { if (n.s === undefined && (kids.get(i) || []).length) entries.push({ x: whose(under(i)), t: n.n + (n.sd ? (n.sd === 1 ? ' (left)' : ' (right)') : ''), k: norm(n.n + ' ' + (ALSO[n.n] || '')), al: alias(n.n), la: norm(n.l || ''), g: 1, sub: n.p >= 0 ? 'Group in ' + M.nodes[n.p].n : 'Whole system', go: () => groupSel(i) }); });
  S.forEach(s => { if (s.L !== layerIdx.attach) entries.push({ x: whose([s.id]), t: full(s), k: norm(full(s) + ' ' + (ALSO[s.n] || '')), n: norm(s.n), al: alias(s.n), la: norm(s.l || ''), sub: M.layers[s.L].label, go: () => partSel(s.id) }); });
  for (const id in M.pins) for (const p of M.pins[id]) entries.push({ t: p[0], k: norm(p[0]), la: '', pin: p, sub: 'Landmark on ' + full(byId[id]), go: () => partSel(+id) });
}
function find(q) {
  q = norm(q).trim(); if (!q) return []; const w = q.split(/\s+/);
  return entries.map(e => { if (!w.every(x => e.k.includes(x) || e.la.includes(x))) return null; const k = e.n || e.k; return [e, (k.trim() === q || e.al?.includes(q) ? 0 : k.startsWith(q) ? 10 : (' ' + e.k).includes(' ' + q) ? 20 : 40) + (e.pin ? 6 : 0) + (e.x && e.x !== st.sex + 1 ? 5 : 0) - (e.g ? 1 : 0) + e.k.length / 20]; }).filter(Boolean).sort((a, b) => a[1] - b[1]).slice(0, 40).map(x => x[0]);
}
function showHits() {
  const u = $('results'); u.hidden = !$('search').value.trim(); $('search').ariaExpanded = String(!u.hidden);
  u.replaceChildren(...(hits.length ? hits.map((h, i) => { const li = el('li', { role: 'option', id: 'hit' + i, onmousedown: e => { e.preventDefault(); choose(h); } }, h.t, el('small', { textContent: h.sub + (h.x && h.x !== st.sex + 1 ? ', in the ' + (h.x === 2 ? 'female' : 'male') + ' body' : '') })); li.setAttribute('aria-selected', i === at); return li; }) : [el('li', { textContent: 'No part with that name' })]));
  u.children[at]?.scrollIntoView({ block: 'nearest' });
}
function choose(h) { push(); isolate(meet(h.go)); if (h.pin) info(h.pin); $('results').hidden = true; $('search').value = ''; $('search').blur(); $('layers').classList.remove('open'); }
$('search').addEventListener('input', e => { hits = M ? find(e.target.value) : []; at = 0; showHits(); });
$('search').addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, Math.min(hits.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); showHits(); } else if (e.key === 'Enter' && hits[at]) choose(hits[at]); else if (e.key === 'Escape') { e.target.value = ''; $('results').hidden = true; e.target.blur(); } });
$('search').addEventListener('blur', () => { $('results').hidden = true; });

/* ---------- loading ---------- */
async function bytes(url, on) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const rd = r.body.getReader(), parts = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; on(value.length); } const u = new Uint8Array(n); n = 0; for (const p of parts) { u.set(p, n); n += p.length; } return u; }
const ROUGH = { skin: .72, fat: .5, fascia: .6, muscles: .55, vessels: .42, nerves: .55, lymph: .45, joints: .6, organs: .4, skeleton: .72, attach: .7 };
async function loadLayer(L, i, on) {
  const raw = await bytes(`data/${L.key}.bin`, on); await MeshoptDecoder.ready;
  const vb = new Uint8Array(L.vn * 12), idx = new Uint32Array(L.in);
  MeshoptDecoder.decodeVertexBuffer(vb, L.vn, 12, raw.subarray(0, L.vb)); MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), L.in, 4, raw.subarray(L.vb));
  const src = new Uint16Array(vb.buffer), pos = new Uint16Array(L.vn * 4), nor = new Int8Array(L.vn * 4), sb = new Int8Array(vb.buffer);
  for (let v = 0; v < L.vn; v++) { for (let k = 0; k < 4; k++) { pos[v * 4 + k] = src[v * 6 + k]; nor[v * 4 + k] = sb[v * 12 + 8 + k]; } }
  const ib = new THREE.InterleavedBuffer(pos, 4), nb = new THREE.InterleavedBuffer(nor, 4), index = new THREE.BufferAttribute(idx, 1);
  const geo = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0, true)); g.setAttribute('aid', new THREE.InterleavedBufferAttribute(ib, 1, 3, false)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(nb, 3, 0, true)); g.setIndex(index); return g; };
  const make = ghost => { const m = new THREE.Mesh(geo(), [material(ROUGH[L.key], ghost, L.key === 'skin' ? push0 : push8)]); m.frustumCulled = false; m.onBeforeRender = (r, s, c, g, mat) => { if (mat === pickMat) { mat.uniforms.uPush.value = L.key === 'skin' ? 0 : push8.value; mat.uniformsNeedUpdate = true; } }; m.scale.setScalar(M.quant.span); m.position.set(...M.quant.origin); m.renderOrder = ghost ? 1 : 0; body.add(m); return m; };
  layers[i] = { solid: make(false), ghost: make(true), pos, nor, idx, alt: [], items: S.filter(s => s.L === i).sort((a, b) => a.i[0] - b.i[0]) }; sync(); if (st.iso) refresh();
}
function fromHash() { const h = decodeURIComponent(location.hash.slice(1)); if (!h) return false; const e = entries.find(e => !e.pin && slug(e.t) === h); if (e) isolate(meet(e.go)); return !!e; }
async function boot() {
  const r = await fetch('data/manifest.json'); if (!r.ok) throw new Error('manifest ' + r.status); M = await r.json(); S = M.structs; byId = []; M.layers.forEach((L, i) => layerIdx[L.key] = i);
  const add = (p, x) => { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(x); };
  M.nodes.forEach((n, i) => add(n.p, { node: i, s: n.s }));
  uS.value = M.quant.morph / M.quant.span; $('peel').max = layerIdx.attach - 1;
  const own = new Set(M.nodes.map(n => n.s));
  for (const s of S) { byId[s.id] = s; const c = parseInt(s.c, 16), o = s.id * 4; colData[o] = c >> 16; colData[o + 1] = c >> 8 & 255; colData[o + 2] = c & 255; if (!own.has(s.id)) add(s.p, { s: s.id }); }
  Object.assign(st, start()); buildLayers(); buildSearch(); resize(); refresh(); frame(home(), [.32, .06, 1], true); loop();
  const total = M.layers.reduce((a, L) => a + L.bytes, 0); let got = 0; const on = n => { got += n; $('loadBar').value = got / total; $('loadText').textContent = `Loading the body, ${(got / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB`; };
  await Promise.all(M.layers.map((L, i) => loadLayer(L, i, on))); $('load').hidden = true; if (!fromHash()) refresh();
  addEventListener('hashchange', fromHash); document.body.dataset.ready = '1';
}
let prev = 0;
function loop(t = 0) {
  requestAnimationFrame(loop); const dt = Math.min(50, t - prev); prev = t;
  if (fly) { fly.t = Math.min(1, fly.t + dt / 650); const k = 1 - (1 - fly.t) ** 3; camera.position.lerpVectors(fly.p0, fly.p1, k); ctl.target.lerpVectors(fly.q0, fly.q1, k); if (fly.t === 1) fly = null; dirty = true; }
  if (morph) { morph.t = Math.min(1, morph.t + dt / 900); const k = morph.t * morph.t * (3 - 2 * morph.t); for (let i = 0; i < shape.length; i++) shape[i] = morph.a[i] * (1 - k) + morph.b[i] * k;
    if (morph.t === 1) morph = null; dirty = true; }
  ctl.update();
  if (mouse && t - hoverT > 70 && M && !fly) { hoverT = t; const [x, y] = mouse; $('tip').style.left = Math.min(x + 14, innerWidth - 290) + 'px'; $('tip').style.top = y + 16 + 'px'; setHover(pick(x, y)); mouse = null; }
  if (auto && !fly && !dirty && still >= 0 && (still += dt) > 180) { still = -1; autoPins(); drawPins(); }
  if (!dirty) return; dirty = false; shift(true);
  const d = camera.position.distanceTo(ctl.target); camera.near = Math.max(d / 60, .0004); camera.far = d + 6; camera.updateProjectionMatrix();
  renderer.render(scene, camera); drawPins();
}
addEventListener('resize', resize);
boot().catch(e => { console.error(e); $('load').hidden = false; $('loadText').textContent = 'The model could not be loaded. Reload the page to try again.'; $('loadBar').hidden = true; });
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.atlas = { st, shape, camera, ctl, pick, idImage, frame, get M() { return M; }, get mode() { return mode; } };
