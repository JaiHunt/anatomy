// Classifies every structure (layer, group, colour, name), cleans the articles and writes the manifest.
import fs from 'node:fs';
import path from 'node:path';
import facts from './facts.js';
import { FATS } from './body_types.js';
import { PARTS, MALE_ONLY } from './female.js';

export const LAYERS = [
  ['skin', 'Skin', ['Skin', 'Hair and nails']],
  ['fat', 'Body fat', ['Subcutaneous fat']],
  ['fascia', 'Fascia', ['Fascia']],
  ['muscles', 'Muscles', ['Muscles', 'Tendons and sheaths', 'Bursae']],
  ['vessels', 'Heart and vessels', ['Heart', 'Arteries', 'Veins', 'Pulmonary vessels']],
  ['nerves', 'Nervous system', ['Brain', 'Spinal cord', 'Nerves', 'Eyes and ears']],
  ['lymph', 'Lymphatic', ['Lymph nodes', 'Lymphoid organs']],
  ['joints', 'Joints', ['Ligaments', 'Joint capsules', 'Discs and cartilage']],
  ['organs', 'Organs', ['Digestive', 'Respiratory', 'Urinary', 'Reproductive', 'Endocrine', 'Linings']],
  ['skeleton', 'Skeleton', ['Bones', 'Cartilage', 'Teeth']],
  ['attach', 'Muscle attachments', ['Origins', 'Insertions']],
];

// Corrections to the source atlas. Checked against the BodyParts3D meshes it derives from.
const RENAME = {
  'Jejunum': ['Jejunum and ileum', 'The source atlas models the jejunum and ileum as one continuous loop.'],
  'Sigmoid colon': ['Rectum', 'Labelled "Sigmoid colon" in the source atlas, but its position and size match the rectum in the original BodyParts3D scan data.'],
  'Descending colon': ['Descending and sigmoid colon', 'One mesh covers both parts in the source atlas.'],
  'Ascending colon': ['Ascending colon and caecum', 'One mesh covers both parts in the source atlas.'],
  'Lat_Fis-ant-Horizont': ['Lateral sulcus (anterior ramus)'], 'Lat_Fis-ant-Vertical': ['Lateral sulcus (ascending ramus)'], 'Lat_Fis-post': ['Lateral sulcus (posterior ramus)'],
  'Sulcus interm_prim-Jensen': ['Intermediate primary sulcus of Jensen'], "Central canal'": ['Central canal'],
  '????????': ['Unnamed tributary of coronary sinus', 'This vessel has no name in the source atlas.'],
  '?x': ['Unnamed branch of artery of pterygoid canal', 'This vessel has no name in the source atlas.'],
};
const FATNOTE = 'Not in the source atlas. This is the space between its skin and its muscles, filled in for this viewer. Choose a body type to see how it changes.';
const ARTICLE = { 'Sigmoid colon': 'Rectum', 'Hypophysis': 'Pituitary gland' };

const C = { artery: 'c4302b', vein: '3f62ad', bone: 'e4d8bd', cart: 'a9c6cf', nerve: 'e9c03f', node: '4f9a34', lig: 'd9cfb4' };
const ORGAN = {
  Liver: '7f3225', Gallbladder: '66803a', 'Bile duct': '7d9445', Pancreas: 'ddb070', Stomach: 'd58a78', 'Mucosa of stomach': 'c96a62',
  Duodenum: 'd99a7e', Jejunum: 'e0a48f', 'Ascending colon': 'b9705c', 'Transverse colon': 'c17a64', 'Descending colon': 'b9705c', 'Sigmoid colon': 'a95f52',
  'Vermiform appendix': 'cf8a70', Oesophagus: 'c98474', Tongue: 'c4605c', Kidney: '8d3a30', 'Urinary bladder': 'd9a78a', Ureter: 'e0bf8f', Urethra: 'd8a890',
  'Suprarenal gland': 'd89f45', 'Thyroid gland': 'a94a3f', Prostate: 'c08a72', Testis: 'dcc0a4', Epididymis: 'c9a07f', Trachea: 'c9d3cf', Epiglottis: 'cbd6c8',
  Spleen: '6f2b3a', 'Palatine tonsil': 'c4736b', 'Renal pelvis': 'e2c48e', Gingiva: 'cf8078', 'Greater omentum': 'e6c777', 'Lesser omentum': 'e6c777', Mesocolon: 'e3c98d', Pleura: 'c9d6dc',
  'Pineal gland': 'b98a7a', Adenohypophysis: 'c07f6c', Neurohypophysis: 'd9a88c',
};

const base = n => n.trim().replace(/\.(l|r|g)$/, '');
const pretty = n => { const v = /^\(.*\)$/.test(n); return [(v ? n.slice(1, -1) : n).replace(/\*/g, '').replace(/\s+/g, ' ').trim(), v]; };
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const tint = (hex, seed, amt = 0.07) => {
  const f = 1 + ((hash(seed) % 1000) / 500 - 1) * amt;
  return [0, 2, 4].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, '0')).join('');
};

function classify(s) {
  const n = base(s.name), m = s.mat || '', all = [...s.chain, ...s.cols].join('|');
  switch (+s.sys[0]) {
    case 9:
      if (/Black/.test(m) || /hair/i.test(n)) return ['skin', 1, '38281f'];
      if (/Nail|Ligament/.test(m)) return ['skin', 1, 'e6c0ae'];
      return ['skin', 0, 'd9a583'];
    case 4:
      if (m === 'Fascia' || n === 'Iliotibial tract' || /fascia|aponeurosis|retinaculum|septum/i.test(n)) return ['fascia', 0, tint('dccfb8', n, .04)];
      if (m === 'Bursa') return ['muscles', 2, '9cc3cf'];
      if (/Articular capsule|Ligament|Tendon|Cartilage/.test(m) || /sheath|tendon/i.test(n)) return ['muscles', 1, tint('e4dac0', n, .04)];
      return ['muscles', 0, tint('a63f35', n, .13)];
    case 5:
      if (s.cols.includes('Heart')) return ['vessels', 0, /leaflet/i.test(n) ? 'e3d2b8' : /atrium/.test(n) ? 'a34a45' : tint('97332f', n)];
      if (m === 'Pulmonary artery') return ['vessels', 3, '5577b8'];
      if (m === 'Pulmonary vein') return ['vessels', 3, 'd0554a'];
      return m === 'Vein' ? ['vessels', 2, tint(C.vein, n, .1)] : ['vessels', 1, tint(C.artery, n, .1)];
    case 6:
      if (/spleen/i.test(n)) return ['lymph', 1, ORGAN.Spleen];
      if (/thymus/i.test(n)) return ['lymph', 1, 'd59c86'];
      if (/tonsil/i.test(n)) return ['lymph', 1, ORGAN['Palatine tonsil']];
      return ['lymph', 0, tint(C.node, n, .12)];
    case 3:
      if (m === 'Cartilage') return ['joints', 2, C.cart];
      return m === 'Articular capsule' ? ['joints', 1, 'cfc6b0'] : ['joints', 0, m === 'Fat' ? 'e8cf7a' : tint(C.lig, n, .05)];
    case 1:
      if (m === 'Teeth') return ['skeleton', 2, 'f3eee0'];
      return m === 'Cartilage' || /cartilage/i.test(n) ? ['skeleton', 1, C.cart] : ['skeleton', 0, tint(C.bone, n, .035)];
    case 2:
      return /^Origin|origin/.test(m) ? ['attach', 0, 'cf4a3f'] : ['attach', 1, '3f74c4'];
    case 7: {
      if (/^(Vestibulo|Cochlear|Vestibular).*nerve/.test(n)) return ['nerves', 2, C.nerve];
      if (/Sense organs\.g|Eye|Ear|Orbit|Lacrimal|Visual|auditory/i.test(all.replace(/Nervous system & Sense organs/g, '')) || /Cornea|Eye|Iris|Bone-1/.test(m)) {
        const col = /retina|choroid/i.test(n) ? '5a2823' : /Iris/.test(m) ? '5c86a0' : /Cornea/.test(m) ? 'bcd6df' : /Bone/.test(m) ? 'd8cbb0' : /lens/i.test(n) ? 'd7e6ea' : /Mucosa|Gland/.test(m) ? 'd59b8c' : 'ece6da';
        return ['nerves', 3, col];
      }
      if (/spinal cord|Spinal dura/i.test(all + n) || /funiculus|fasciculus proprius|spino|cuneate fasc|gracile fasc|horn/i.test(n)) return ['nerves', 1, /dura/i.test(n) ? 'd8c7ad' : tint('e6cfa0', n, .08)];
      if (/^Nerve/.test(m) || /nerve|plexus|ganglion|root/i.test(n) || (m === 'Bone-4')) return ['nerves', 2, tint(C.nerve, n, .1)];
      const lobe = { 'Frontal lobe': 'd9a395', 'Parietal lobe': 'cf9c9a', 'Temporal lobe': 'd8ad8c', 'Occipital lobe': 'c48f93', 'Limbic lobe': 'c99a7f', Insula: 'bd8579', Cerebellum: 'b97f74', 'Interlobar sulci': 'b9857c', 'White matter': 'efe6d4', LCR: '8fb9cc', Artery: 'c0574b' }[m];
      return ['nerves', 0, tint(lobe || (/Nucleus/.test(m) ? 'a8767c' : 'd8ad9c'), n, .06)];
    }
    default: {
      const g = /Endocrine|Hypophysis/.test(all) ? 4 : /Urinary/.test(all) ? 2 : /genital/i.test(all) ? 3 : /Respiratory|Lung|Bronch|Thoracic cavity/.test(all) ? 1 : 0;
      if (n === 'Pleura' || /omentum|mesocolon|meso-app/i.test(n)) return ['organs', 5, ORGAN[n] || 'e3c98d'];
      const col = ORGAN[n] || (/lobe of .* lung/.test(n) ? tint('d49392', n, .06) : /bronch/i.test(n) ? tint('c4cfca', n, .05) : /segment of liver/.test(n) ? tint('8a3a2b', n, .22) : /gland/i.test(n) ? 'd9a684' : /duct/i.test(n) ? 'd9bd8c' : 'cf8f80');
      return ['organs', g, col];
    }
  }
}

const ACTION = [[/^Abductor/, 'Abduction (moves away from the midline)'], [/^Adductor/, 'Adduction (moves towards the midline)'], [/Biarticular/, 'Acts across two joints'], [/Depressor/, 'Depression (pulls downwards)'], [/^Extension hand|^Extensor ext|^Extension/, 'Extension (straightens)'], [/External rot/, 'External rotation'], [/^Flexion/, 'Flexion (bends)'], [/Internal rot/, 'Internal rotation'], [/Levator/, 'Elevation (lifts)'], [/Mastic/, 'Chewing'], [/Ingestion/, 'Swallowing'], [/Orbic/, 'Closes or constricts an opening'], [/Phonation/, 'Voice production']];

// Sections that aren't about human anatomy as such.
const DROP = /^(references?|external links?|see also|gallery|notes?|citations?|bibliography|further reading|sources|additional images|images|other animals|animals|in animals|other species|horses|dogs|cats|birds|insects|history|.*animal|society and culture|etymology|evolution|in popular culture|culture|use in|gene and protein expression|in other animals|comparative anatomy|zoology)\b/i;
function clean(t) {
  const urls = [...t.matchAll(/https?:\/\/[^\n]+/g)].map(m => m[0].trim());
  const url = urls.length ? urls[urls.length - 1] : null;
  t = t.replace(/\r/g, '').replace(/https?:\/\/[^\n]+/g, '');
  const L = t.split('\n'); let i = 0; while (i < L.length && !L[i].trim()) i++;
  while (i < L.length && (!L[i].trim() || L[i].trim()[0] === '!' || (L[i] === L[i].toUpperCase() && !/^\s*=/.test(L[i])))) i++;
  const secs = [{ h: '', d: 2, p: [] }]; let skip = 0, buf = [], blank = 0;
  const flush = () => { const s = buf.join(' ').replace(/\s+/g, ' ').replace(/([a-z)\]])\.([A-Z][a-z])/g, '$1. $2').trim(); if (s && !skip) secs[secs.length - 1].p.push(s); buf = []; };
  for (; i < L.length; i++) {
    const h = L[i].match(/^\s*(={2,})\s*(.*?)\s*=+\s*$/);
    if (h) {
      flush(); const d = h[1].length;
      if (skip && d > skip) continue;
      skip = DROP.test(h[2]) ? d : 0;
      if (!skip) secs.push({ h: h[2], d, p: [] });
      blank = 0; continue;
    }
    if (!L[i].trim()) { blank++; if (blank > 1) flush(); continue; }
    // Source puts each sentence on its own line; group them into readable paragraphs.
    if (buf.join(' ').length > 420) flush();
    buf.push(L[i].trim()); blank = 0;
  }
  flush();
  return { u: url, s: secs.filter((s, k) => s.p.length || (secs[k + 1] && secs[k + 1].d > s.d)).map(s => [s.h, s.d - 2, ...s.p]).filter(s => s.length > 2) };
}

export default function catalog(raw) {
  const { structures: src, marks } = JSON.parse(fs.readFileSync(path.join(raw, 'index.json'), 'utf8'));
  const texts = JSON.parse(fs.readFileSync(path.join(raw, 'texts.json'), 'utf8'));
  const latin = {};
  for (const l of fs.readFileSync(path.join(raw, 'TA2.csv'), 'utf8').split(/\r?\n/)) {
    const [id, en, la] = l.replace(/^"|"$/g, '').split(';'); if (+id && la) latin[en.toLowerCase()] ??= [la, +id];
  }
  // articles, de-duplicated
  const arts = [], artOf = new Map();
  const article = n => {
    n = ARTICLE[n] || n;
    if (/phalanx/i.test(n) && !/base|body|head/i.test(n)) n = /hand/.test(n) ? 'Phalanges of hand' : 'Phalanges of foot'; // source has the Greek battle formation here
    const t = [n, `(${n})`, n.replace(/\*/g, ''), n + ' muscle', n.replace(/ muscle$/, ''), n.replace(/^(Left|Right) /, '').replace(/^./, c => c.toUpperCase())].find(k => texts[k]);
    if (!t) return -1;
    if (artOf.has(texts[t])) return artOf.get(texts[t]);
    const a = clean(texts[t]); let id = -1;
    if (a.s.length) { id = arts.length; arts.push(a); }
    artOf.set(texts[t], id); return id;
  };
  const structs = [], byName = new Map(), nodes = [], nodeOf = new Map();
  const items = Object.fromEntries(LAYERS.map(l => [l[0], []]));
  const attach = {};
  // Not in the source: the fat between skin and muscle, built by tools/body_types.js.
  for (const [n] of FATS) for (const e of /limb/.test(n) ? ['.l', '.r'] : ['']) src.push({ name: n + e, sys: 'fat', fat: 1, chain: [], cols: [], mat: 'Fat', obj: 1 });
  // Organs only the female body has, built by tools/body_types.js.
  for (const q of PARTS) src.push({ ...q, hers: 1, sys: 'female', cols: [], mat: '', obj: 1 });
  for (const s of src) {
    if (/\.g$/.test(s.name) || s.mat === 'Text') continue;
    const [layer, group, color] = s.fat ? ['fat', 0, 'f0cf6a'] : s.hers ? [s.layer, s.group, s.color] : classify(s);
    let nm = s.name.trim(), side = 0, m;
    const st = { layer, group, color, src: s.name }; if (s.hers) { st.x = 2; st.note = s.note; } else if (MALE_ONLY.test(s.name)) st.x = 1; // in one body only
    if (layer === 'attach') {
      m = nm.match(/^(.*)\.(o|e)\d*([lr])?$/);
      const b = m ? m[1] : nm; side = m?.[3] === 'l' ? 1 : m?.[3] === 'r' ? 2 : 0;
      const [p] = pretty(b), kind = group === 0 ? 'o' : 'e';
      st.n = (kind === 'o' ? 'Origin of ' : 'Insertion of ') + p.replace(/^./, c => /^[A-Z][a-z]/.test(p) ? c.toLowerCase() : c);
      const bone = s.chain[0] && pretty(base(s.chain[0]))[0]; st.a = -1;
      if (bone) ((attach[p] ??= { o: new Set(), e: new Set() })[kind]).add(bone);
    } else {
      side = /\.l$/.test(nm) || /\bleft\b/i.test(nm) ? 1 : /\.r$/.test(nm) || /\bright\b/i.test(nm) ? 2 : 0;
      if (/^(Left|Right) (atrium|ventricle)|coronary|gastric|gastro|colic/i.test(nm) && !/\.[lr]$/.test(nm)) side = 0;
      const b = base(nm), [p, variant] = pretty(b);
      st.n = p; if (variant) st.v = 1;
      if (RENAME[b]) { st.n = RENAME[b][0]; if (RENAME[b][1]) st.note = RENAME[b][1]; }
      st.a = article(s.fat ? 'Subcutaneous tissue' : b); if (s.fat) st.note = FATNOTE; st.b = p;
      const la = latin[p.toLowerCase()] || latin[p.toLowerCase().replace(/ muscle$/, '')]; if (la && !RENAME[b]) st.l = la[0];
      if (layer === 'muscles' && group === 0) { const a = ACTION.find(([r]) => r.test(s.mat || '')); if (a) st.act = a[1]; }
      // Liver segments duplicate the whole liver; keep them available but off at start.
      if (/segment of liver|segment of eyeball/.test(b)) st.alt = 1;
      // See-through by default, so they don't hide what they cover.
      if ((layer === 'organs' && group === 5) || /^(Cornea|Anterior chamber of eyeball|Vitreous body|Lens|Spinal dura|Falx cerebri|Tentorium cerebelli)/.test(b)) st.gl = 1;
    }
    if (/\.[lr]$/.test(nm) || layer === 'attach') st.sd = side; else if (side) st.sd = side + 2; // 3/4: side already in the name
    st.id = structs.length; structs.push(st); byName.set(s.name, st.id);
    items[layer].push({ ...s, id: st.id }); st.chain = s.chain;
  }
  const node = (chain) => {
    if (!chain.length) return -1;
    const k = chain[0]; if (nodeOf.has(k)) return nodeOf.get(k);
    const id = nodes.length, b = base(k), side = /\.l$/.test(k) ? 1 : /\.r$/.test(k) ? 2 : 0; nodes.push(null); nodeOf.set(k, id);
    const nd = { n: byName.has(k) ? structs[byName.get(k)].n : pretty(b)[0], p: /^(Heart)\.g$/.test(k) ? -1 : node(chain.slice(1)), a: article(b) };
    if (side) nd.sd = side; if (byName.has(k)) nd.s = byName.get(k);
    const la = latin[nd.n.toLowerCase()]; if (la) nd.l = la[0];
    nodes[id] = nd; return id;
  };
  for (const s of structs) { s.p = node(s.chain); delete s.chain; }
  for (const s of structs) {
    const at = attach[s.b]; if (at && s.layer === 'muscles') s.at = [[...at.o], [...at.e]];
  }
  const jobs = Object.entries(items).map(([key, items]) => ({ key, items }));

  function finish(results, out, quant) {
    const box = new Map(); results.forEach(r => r.meta.forEach(m => box.set(m.id, m)));
    // landmarks, mirrored to the unlabelled twin of a paired structure
    const pins = {}, near = new Set();
    for (const m of marks) {
      const id = byName.get(m.on); if (id === undefined || m.d > 0.012 || structs[id].layer === 'attach') continue;
      const [n] = pretty(m.name.trim()); if (n === structs[id].n || /'$/.test(n)) continue; // trailing ' marks a view caption, not a landmark
      (pins[id] ??= []).push([n, article(m.name.trim()), ...m.at.map(x => Math.round(x * 1e4) / 1e4)]); near.add(id);
    }
    for (const [name, id] of byName) {
      if (!near.has(id) || !/\.[lr]$/.test(name)) continue;
      const tw = byName.get(name.replace(/\.([lr])$/, (_, x) => x === 'l' ? '.r' : '.l'));
      if (tw === undefined || near.has(tw)) continue;
      const a = box.get(id), b = box.get(tw); if (!a || !b) continue;
      // only when the twin really is a mirror image
      if (Math.abs(a.lo[0] + b.hi[0]) + Math.abs(a.hi[0] + b.lo[0]) + Math.abs(a.lo[2] - b.lo[2]) + Math.abs(a.hi[1] - b.hi[1]) > 0.004) continue;
      pins[tw] = pins[id].map(([n, art, x, y, z]) => [n, art, -x, y, z]);
    }
    fs.mkdirSync(path.join(out, 'info'), { recursive: true });
    const SH = 40; let bytes = 0;
    for (let i = 0; i < arts.length; i += SH) { const j = JSON.stringify(arts.slice(i, i + SH)); bytes += j.length; fs.writeFileSync(path.join(out, 'info', i / SH + '.json'), j); }
    const S = structs.filter(s => box.has(s.id)).map(s => {
      const m = box.get(s.id), li = LAYERS.findIndex(l => l[0] === s.layer);
      const o = { id: s.id, n: s.n, L: li, g: s.group, c: s.color, p: s.p, a: s.a, i: [m.io, m.in], b: [...m.lo, ...m.hi] };
      m.alt.forEach((x, k) => { if (x.some((v, q) => Math.abs(v - o.b[q]) > .0008)) o['b' + (k + 1)] = x; });
      for (const k of ['sd', 'l', 'v', 'note', 'act', 'at', 'alt', 'gl', 'x']) if (s[k] !== undefined) o[k] = s[k];
      return o;
    });
    const layers = LAYERS.map(([key, label, groups]) => { const r = results.find(r => r.key === key); return { key, label, groups, vn: r.vn, in: r.in, vb: r.vb, ib: r.ib, bytes: r.bytes, extra: r.extra }; });
    fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ quant, shard: SH, layers, nodes, structs: S, pins, facts }));
    const used = new Set(S.map(s => s.n).concat(nodes.map(n => n.n)));
    console.log('structures', S.length, '| distinct', new Set(S.filter(s => s.L < LAYERS.length - 1).map(s => s.n)).size, '| groups', nodes.length, '| articles', arts.length, (bytes / 1e6).toFixed(1) + ' MB | with own article', S.filter(s => s.a >= 0).length, '| latin', S.filter(s => s.l).length, '| landmarks', Object.values(pins).reduce((a, b) => a + b.length, 0));
    console.log('facts with no match:', Object.keys(facts).filter(k => !used.has(k)).join(', ') || 'none');
    console.log('muscles with attachments', S.filter(s => s.at).length);
  }
  return { jobs, finish };
}
