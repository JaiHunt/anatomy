// Schematic additions in atlas coordinates, Z up, anterior towards -Y.
// See README for references and limitations. Dimensions below are in mm.
import { SphereGeometry, TubeGeometry, CatmullRomCurve3, Vector3 } from 'three';

function oval(center, radii, tilt = 0, segments = 24) {
  return new SphereGeometry(1, segments, segments / 2).scale(...radii)
    .rotateX(tilt).translate(...center);
}
function tube(path, radius) {
  return new TubeGeometry(new CatmullRomCurve3(path.map(p => new Vector3(...p))), 16, radius, 8);
}

// Sample the anterior skin by intersecting the actual triangles, including
// across the borders between the mammary, pectoral and inframammary regions.
function chest({ pos, idx }, t) {
  const p = pos[t], triangles = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    if (p[a + 1] > 0 || p[a + 2] < 1.03 || p[a + 2] > 1.33 || Math.abs(p[a]) > .2) continue;
    const u = p[b] - p[a], v = p[b + 2] - p[a + 2], w = p[c] - p[a], h = p[c + 2] - p[a + 2];
    const det = u * h - v * w;
    if (Math.abs(det) > 1e-12) triangles.push({ a, b, c, u, v, w, h, det });
  }
  const bins = new Map();
  for (const tri of triangles) {
    const xs = [tri.a, tri.b, tri.c].map(i => Math.floor(p[i] * 100));
    const zs = [tri.a, tri.b, tri.c].map(i => Math.floor(p[i + 2] * 100));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
      for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
        const key = 256 * x + z;
        if (!bins.has(key)) bins.set(key, []);
        bins.get(key).push(tri);
      }
  }
  return (x, z) => {
    let y = Infinity;
    for (const { a, b, c, u, v, w, h, det } of bins.get(Math.floor(x / 10) * 256 + Math.floor(z / 10)) || []) {
      const dx = x / 1000 - p[a], dz = z / 1000 - p[a + 2];
      const l = (dx * h - dz * w) / det, r = (dz * u - dx * v) / det;
      if (l >= 0 && r >= 0 && l + r <= 1)
        y = Math.min(y, p[a + 1] * (1 - l - r) + p[b + 1] * l + p[c + 1] * r);
    }
    if (!Number.isFinite(y)) throw Error('Missing chest surface at ' + [t, x, z]);
    return y * 1000;
  };
}

function breast(front, side, t) {
  const heavy = t === 5, lean = t === 4;
  const x = side * (heavy ? 107 : 92), z = heavy ? 1149 : 1181, y = front(x, z);
  const areola = oval([x, 0, z], [17, 1.2, 17], 0, 40);
  const a = areola.attributes.position;
  for (let i = 0; i < a.count; i++) a.setY(i, a.getY(i) + front(a.getX(i), a.getZ(i)));
  const nipple = oval([x, y - 1, z], [5, 5, 4.8]);
  // Wrap the breast fat around the lobules. Its front follows the skin,
  // while its posterior face tapers into the underlying chest fat.
  const fat = new SphereGeometry(1, 64, 32);
  const b = fat.attributes.position;
  for (let i = 0; i < b.count; i++) {
    const u = b.getX(i), v = b.getY(i), w = b.getZ(i);
    const X = x - side * 15 + u * (heavy ? 69 : 57);
    const Z = z + 9 + w * (w > 0 ? 86 : 64);
    const depth = 3 + 4 * (1 + v) + (heavy ? 55 : lean ? 29 : 38) * Math.max(0, v) ** 2;
    b.setXYZ(i, X, front(X, Z) + depth, Z);
  }
  const glands = [], ducts = [];
  // Each duct joins a cluster of lobules to the nipple. Slight differences in
  // reach and branching keep the lobes distinct when the gland is isolated.
  for (let j = 0; j < 16; j++) {
    const angle = j * Math.PI / 8 + .09 * Math.sin(2 * j), u = side * Math.cos(angle), v = Math.sin(angle);
    const r = (lean ? 24 : heavy ? 35 : 30) + 8 * Math.sin(j * 7) + v * 5;
    const X = x + u * r - side * 7, Z = z + v * r + 8;
    const Y = front(X, Z) + (lean ? 11 : heavy ? 26 : 16);
    const mid = [x + (X - x) * .55 - 3 * v, y + (Y - y) * .4, z + (Z - z) * .55 + 3 * u];
    ducts.push(tube([[x + 2 * u, y + 1, z + 2 * v], mid, [X, Y, Z]], .65));
    for (let k = -2; k <= 2; k++) {
      const reach = (k % 2 ? 7 : -4) + 4 * Math.cos(k + j);
      const tx = X + reach * u - k * v * 3, tz = Z + reach * v + k * u * 3;
      const ty = front(tx, tz) + (lean ? 9 : heavy ? 24 : 14) + Math.sin(j + k) * 2;
      const tip = [tx, ty, tz];
      ducts.push(tube([[X, Y, Z], [(X + tx) / 2, (Y + ty) / 2, (Z + tz) / 2], tip], .42));
      glands.push(oval(tip, [4.6, lean ? 4 : 6, 4.6], 0, 12));
    }
  }
  // Keep tissue behind the sloping lateral surface, even on the lean model.
  for (const part of [...glands, ...ducts]) {
    const a = part.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const X = a.getX(i), Z = a.getZ(i);
      const inset = Math.min(7, 1 + .35 * Math.hypot(X - x, Z - z));
      a.setY(i, Math.max(a.getY(i), front(X, Z) + inset));
    }
  }
  return { fat: [fat], areola: [areola], nipple: [nipple], glands, ducts };
}

function pelvicSurface(t, side) {
  const lean = t === 4, heavy = t === 5;
  const w = heavy ? 1.12 : lean ? .95 : 1;
  // Follow the perineum from the pubic mound towards the anal region.
  // The inner folds meet anteriorly, then diverge around the vestibule.
  function fold(inner) {
    const g = new SphereGeometry(1, 40, 24), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), u = a.getY(i), z = a.getZ(i);
      const arch = 1 - u * u;
      if (inner) {
        const dx = 3 + 5 * arch + 1.5 * u;
        a.setXYZ(i, side * (dx + 1.1 * Math.sin(8 * u)) + x * 2.6,
          -12 + u * 35 + z * 4, 730 - u * 13 + z * 12 - 7 * arch);
      } else {
        const dx = 10 + 5 * arch - 1.5 * u;
        a.setXYZ(i, side * dx * w + x * (12 - u * 4) * w,
          -15 + u * 46 + z * 7, 737 - u * 25 + z * 17 - 10 * arch);
      }
    }
    return g;
  }
  const mons = oval([0, 0, 0], [43 * w, heavy ? 43 : lean ? 20 : 25, heavy ? 38 : 34], .28, 40);
  const a = mons.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const z = a.getZ(i);
    a.setXYZ(i, a.getX(i) * (1 + z * .012), a.getY(i) - (heavy ? 71 : 44), z + (heavy ? 755 : 769));
  }
  return {
    mons: [mons],
    outer: [fold(false)],
    inner: [fold(true)],
    glans: [oval([0, -41, 738], [3, 4, 3])],
    body: [tube([[0, -41, 738], [0, -46, 750], [0, -44, 760], [0, -33, 765]], 3.2),
      ...[-1, 1].map(s => tube([[0, -33, 765], [s * 11, -24, 761], [s * 24, -2, 751], [s * 32, 23, 744]], 3.6))]
  };
}

export function addAnatomy(M, skin) {
  const additions = [], front = [3, 4, 5].map(t => chest(skin, t));
  const node = name => {
    const id = M.nodes.findIndex(n => n.n === name);
    if (id < 0) throw Error('Missing atlas group ' + name);
    return id;
  };
  const group = (n, p) => M.nodes.push({ n, p, a: -1 }) - 1;
  const organs = M.layers.findIndex(l => l.key === 'organs');
  const mammary = M.layers[organs].groups.push('Breasts') - 1;
  let next = Math.max(...M.structs.map(s => s.id)) + 1;
  function add(n, p, sd, c, L, g, meshes) {
    const part = { id: next++, n, L, g, c, p, a: -1, x: 2,
      note: 'Schematic anatomy. Shape and position are estimated and vary between individuals.' };
    if (sd) part.sd = sd;
    const tri = [], shapes = meshes.map((list, i) => {
      const xyz = [];
      for (const geometry of list) {
        if (!i) for (const v of geometry.index.array) tri.push(v + xyz.length / 3);
        for (const v of geometry.attributes.position.array) xyz.push(v / 1000);
      }
      return Float32Array.from(xyz);
    });
    M.structs.push(part);
    additions.push({ part, tri, shapes });
  }
  const breastGroup = group('Breast', node('Anterior region of thorax'));
  const vulva = group('Vulva', node('Female genital system'));
  const clitoris = group('Clitoris', vulva);
  for (const sd of [1, 2]) {
    const side = sd === 1 ? 1 : -1;
    const b = front.map((f, i) => breast(f, side, 3 + i));
    const p = group(sd === 1 ? 'Left breast' : 'Right breast', breastGroup);
    add('Areola', p, sd, 'b77d63', 0, 0, b.map(q => q.areola));
    add('Nipple', p, sd, 'b5725c', 0, 0, b.map(q => q.nipple));
    add('Breast fat', p, sd, 'f0cf6a', 1, 0, b.map(q => q.fat));
    add('Mammary gland', p, sd, 'e79a8c', organs, mammary, b.map(q => q.glands));
    add('Lactiferous ducts', p, sd, 'f8dab2', organs, mammary, b.map(q => q.ducts));
    const v = [3, 4, 5].map(t => pelvicSurface(t, side));
    add('Labium majus', vulva, sd, 'd9a583', 0, 0, v.map(q => q.outer));
    add('Labium minus', vulva, sd, 'ca8979', 0, 0, v.map(q => q.inner));
    if (sd === 1) {
      add('Mons pubis', vulva, 0, 'd9a583', 0, 0, v.map(q => q.mons));
      add('Glans of clitoris', clitoris, 0, 'c67973', 0, 0, v.map(q => q.glans));
      add('Body and crura of clitoris', clitoris, 0, 'b55b63', organs, 3, v.map(q => q.body));
    }
  }
  Object.assign(M.facts, {
    Breast: ['Contains glandular tissue, ducts, fat and supporting connective tissue.', 'On the chest wall in front of the pectoral muscles.'],
    'Breast fat': ['Supports the glandular tissue and contributes to breast shape.', 'Under the skin and around the mammary lobules.'],
    'Mammary gland': ['Produces milk in small clusters of glands called lobules.', 'Within the breast, surrounded by fat and connective tissue.'],
    'Lactiferous ducts': ['Carry milk from glandular lobules to the nipple.', 'These branching passages converge toward the nipple.'],
    Areola: ['Contains small glands that help keep the skin lubricated.', 'The pigmented area surrounding the nipple.'],
    Nipple: ['Milk leaves the breast through small duct openings here.', 'At the centre of the areola.'],
    Vulva: ['Includes protective folds around the urethral and vaginal openings and the external part of the clitoris.', 'Between the thighs, in front of the anus.'],
    'Mons pubis': ['Cushions the pubic joint.', 'A fatty mound over the pubic bones.'],
    'Labium majus': ['Helps protect the more delicate tissues of the vulva.', 'One of the two outer folds extending back from the mons pubis.'],
    'Labium minus': ['Helps protect the openings of the urethra and vagina.', 'One of the two inner folds of the vulva.'],
    Clitoris: ['A sensory organ containing erectile tissue.', 'Most of the organ lies beneath the surface of the vulva.'],
    'Glans of clitoris': ['The sensitive external end of the clitoris.', 'Where the inner labia meet, in front of the urethral opening.'],
    'Body and crura of clitoris': ['Contain paired columns of erectile tissue.', 'Beneath the glans, the body divides into two roots along the pubic arch.']
  });
  M.facts['Left breast'] = M.facts['Right breast'] = M.facts.Breast;
  return additions;
}
