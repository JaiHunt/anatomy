"""Export every anatomical structure in the Z-Anatomy .blend to raw arrays.

blender -b --factory-startup -Y Startup.blend --python 1_export_blend.py -- <raw_dir>
Writes raw/pos.f32, raw/idx.u32, raw/index.json, raw/texts.json
"""
import bpy, sys, json, os, re
import numpy as np
from mathutils.kdtree import KDTree

out = sys.argv[-1]
D = bpy.data
SYS = re.compile(r'^\d: ')
LINE = re.compile(r'\.(j|i)$')

# Everything must be visible, or the depsgraph skips its modifiers.
def show(lc):
    lc.exclude = False
    lc.hide_viewport = False
    for c in lc.children: show(c)
for c in D.collections: c.hide_viewport = False
show(bpy.context.view_layer.layer_collection)
for o in D.objects:
    o.hide_viewport = False
    try: o.hide_set(False)
    except RuntimeError: pass
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()

def system(o):
    return next((c.name for c in o.users_collection if SYS.match(c.name)), None)

def arrays(o):
    e = o.evaluated_get(dg)
    try: m = e.to_mesh()
    except RuntimeError: return None
    if not m or not len(m.vertices): return None
    m.calc_loop_triangles()
    v = np.empty(len(m.vertices) * 3, 'f4'); m.vertices.foreach_get('co', v)
    t = np.empty(len(m.loop_triangles) * 3, 'i4'); m.loop_triangles.foreach_get('vertices', t)
    M = np.array(e.matrix_world, 'f8')
    v = (v.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]).astype('f4')
    if np.linalg.det(M[:3, :3]) < 0: t = t.reshape(-1, 3)[:, ::-1].reshape(-1)
    e.to_mesh_clear()
    return v, t

index, trees, vo, io = [], {}, 0, 0
fp, fi = open(os.path.join(out, 'pos.f32'), 'wb'), open(os.path.join(out, 'idx.u32'), 'wb')
for o in D.objects:
    s = system(o)
    if not s or o.type not in ('MESH', 'CURVE') or LINE.search(o.name): continue
    a = arrays(o)
    if a is None or not len(a[1]):
        print('EMPTY', s, o.name); continue
    v, t = a
    chain, p = [], o.parent
    while p: chain.append(p.name); p = p.parent
    mats = [m.material for m in o.material_slots if m.material]
    index.append(dict(name=o.name, sys=s, chain=chain, cols=[c.name for c in o.users_collection],
        mat=mats[0].name if mats else None, color=list(mats[0].diffuse_color) if mats else None,
        curve=o.type == 'CURVE', vo=vo, vn=len(v), io=io, im=len(t)))
    v.tofile(fp); t.astype('u4').tofile(fi); vo += len(v); io += len(t)
    k = KDTree(len(v))
    for i, c in enumerate(v): k.insert(c, i)
    k.balance(); trees[o.name] = k

# Leader lines: one end is the label, the other touches the landmark.
marks = []
for o in D.objects:
    if o.type != 'MESH' or not LINE.search(o.name): continue
    p = o.parent
    while p and p.name not in trees: p = p.parent
    if not p: continue
    e = o.evaluated_get(dg); m = e.to_mesh()
    pts = [e.matrix_world @ v.co for v in m.vertices]; e.to_mesh_clear()
    if not pts: continue
    co, _, d = min((trees[p.name].find(q) for q in pts), key=lambda r: r[2])
    marks.append(dict(name=LINE.sub('', o.name), on=p.name, at=[round(x, 5) for x in co], d=round(d, 5)))

json.dump(dict(structures=index, marks=marks), open(os.path.join(out, 'index.json'), 'w', encoding='utf8'), ensure_ascii=False)
json.dump({t.name: t.as_string() for t in D.texts}, open(os.path.join(out, 'texts.json'), 'w', encoding='utf8'), ensure_ascii=False)
print('DONE', len(index), 'structures', io // 3, 'tris', len(marks), 'marks')
