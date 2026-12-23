"""Turn generated models (kept off the repository) into the small sources the classic zombie is built from.

    python tools/blender/characters/prep_sculpt.py <head|hand|shoe|hair_<style>> <master.glb>

head  -> sources/head.json: how far the skin lies from the head centre per direction, plus a grey paint multiplier
         (lib/headmap.py reads it), and sources/ear.glb, the left ear cut from the same model.
hair  -> sources/hair_<style>.glb: the master is the same head wearing blue hair. The skull is found in it, and the outer
         skin is cut along the colour line.
hand  -> sources/hand.glb, shoe -> sources/shoe.glb: one vertex-coloured mesh (lib/sculpt.py reads them).

No textures and no UVs: skin, shoes and hair are recoloured by the player, so only light-and-dark survives as a grey
multiplier. The master's SHA-256 must match sources/sources.json, so every source can be traced to its exact model.
Run it only when a source changes. Normal builds read the committed sources and never need the masters.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import bpy  # first: mathutils and bmesh come with it
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

HERE = Path(__file__).resolve().parent
SOURCES = HERE / 'sources'
sys.path.insert(0, str(HERE.parent))
from objects.prep_sculpt import _corner_colours  # noqa: E402


def load(master: Path, prep: dict) -> bpy.types.Object:
    """The master as one mesh facing -Y, with a per-vertex grey multiplier in the point attribute 'Col'."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(master))
    obs = [o for o in bpy.data.objects if o.type == 'MESH']
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = ob = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    me = ob.data
    rgb = _corner_colours(me)
    corner = rgb @ np.array([0.2126, 0.7152, 0.0722])
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', vi)
    n = np.maximum(np.bincount(vi, minlength=len(me.vertices)), 1)
    grey = np.bincount(vi, corner, minlength=len(me.vertices)) / n
    blue = None
    if 'hair' in prep:                                   # how much a vertex belongs to the (blue) hair
        blue = np.bincount(vi, ((rgb[:, 2] - rgb[:, 0]) / np.maximum(rgb.max(1), 1e-3) > 0.2).astype(float), minlength=len(me.vertices)) / n
    white = np.percentile(grey if blue is None else grey[blue > 0.5], prep.get('white', 80))
    grey = np.clip(1.0 + (grey / white - 1.0) * prep.get('contrast', 1.0), prep.get('floor', 0.35), 1.0)
    rot = Matrix.Identity(4)
    for axis in ('X', 'Y', 'Z'):
        rot = Matrix.Rotation(math.radians(prep.get('rot' + axis, 0.0)), 4, axis) @ rot
    me.transform(rot)
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    att = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    paint = np.repeat(grey[:, None], 3, 1)
    if blue is not None:
        paint[:, 1] = blue                               # carried through reskin(), replaced by the grey before writing
    att.data.foreach_set('color', np.c_[paint, np.ones(len(grey))].astype(np.float32).ravel())
    # weld the texture seams: decimation would open them
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-4)
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


def coords(me: bpy.types.Mesh) -> np.ndarray:
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    return co.reshape(-1, 3).astype(np.float64)


def reskin(ob: bpy.types.Object, voxel: float, fill: bool = False, seal: int = 1) -> None:
    """Rebuild the mesh as one watertight outer skin on a `voxel` metre grid. Generated meshes come with inner walls,
    pinholes and tunnels: they decimate badly and let rays through. `fill` also closes a hollow open at the top;
    `seal` is how many cells of a gap are closed from each side."""
    me = ob.data
    co = coords(me)
    grey = np.empty(len(me.vertices) * 4, np.float32)
    me.color_attributes['Col'].data.foreach_get('color', grey)
    grey = grey.reshape(-1, 4)
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', tri)
    tri = tri.reshape(-1, 3)
    # sample every triangle finer than the grid
    n = int(min(24, max(2, math.ceil(2 * np.linalg.norm(co[tri] - co[np.roll(tri, 1, 1)], axis=2).max() / voxel))))
    lo = co.min(0) - (seal + 3) * voxel
    dims = np.ceil((co.max(0) - lo) / voxel).astype(int) + seal + 4
    wall = np.zeros(dims, bool)
    for i in range(n + 1):
        for j in range(n + 1 - i):
            q = (co[tri[:, 0]] * i + co[tri[:, 1]] * j + co[tri[:, 2]] * (n - i - j)) / n
            wall[tuple(((q - lo) / voxel).astype(int).T)] = True

    def grow(m: np.ndarray) -> np.ndarray:
        out = m.copy()
        for ax in range(3):
            out |= np.roll(m, 1, ax) | np.roll(m, -1, ax)
        return out

    thick = wall
    for _ in range(seal):                                 # closes pinholes up to 2 x seal cells wide
        thick = grow(thick)
    out = np.zeros(dims, bool)
    out[0], out[-1], out[:, 0], out[:, -1], out[:, :, 0], out[:, :, -1] = True, True, True, True, True, True
    out &= ~thick
    while True:
        nxt = grow(out) & ~thick
        if (nxt == out).all():
            break
        out = nxt
    for _ in range(seal):
        out = grow(out)
    solid = ~out
    if fill:
        side = [np.maximum.accumulate(np.flip(solid, a) if f else solid, a) for a in (0, 1) for f in (0, 1)]
        solid |= side[0] & np.flip(side[1], 0) & side[2] & np.flip(side[3], 1)
    # skin of the solid cells: one quad per exposed cell face
    ids: dict[tuple, int] = {}
    verts, faces = [], []
    for ax in range(3):
        u, v = (ax + 1) % 3, (ax + 2) % 3
        for sgn in (1, -1):
            for c in np.argwhere(solid & ~np.roll(solid, -sgn, ax)):
                quad = []
                for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1)) if sgn > 0 else ((0, 0), (0, 1), (1, 1), (1, 0)):
                    k = list(c)
                    k[ax] += 1 if sgn > 0 else 0
                    k[u] += du
                    k[v] += dv
                    key = tuple(int(x) for x in k)
                    if key not in ids:
                        ids[key] = len(verts)
                        verts.append(lo + np.array(key) * voxel)
                    quad.append(ids[key])
                faces.append(quad)
    vs = np.array(verts)
    e = np.array(faces)
    e = np.unique(np.sort(np.concatenate([e[:, [i, (i + 1) % 4]] for i in range(4)]), axis=1), axis=0)
    deg = np.bincount(e.ravel(), minlength=len(vs))[:, None]

    def relax(p: np.ndarray, k: float) -> np.ndarray:
        s = np.zeros_like(p)
        np.add.at(s, e[:, 0], p[e[:, 1]])
        np.add.at(s, e[:, 1], p[e[:, 0]])
        return p + k * (s / deg - p)

    kd = KDTree(len(co))
    for i, c in enumerate(co):
        kd.insert(c, i)
    kd.balance()
    tree = BVHTree.FromPolygons([Vector(c) for c in co], tri.tolist())
    for _ in range(6):
        vs = relax(vs, 0.6)
    for _ in range(2):                                    # back onto the sculpt, then iron out the grid
        hits = [tree.find_nearest(Vector(c), 2.5 * voxel) for c in vs]
        vs = np.array([h[0] if h[0] is not None else c for h, c in zip(hits, vs)])
        vs = relax(relax(vs, 0.5), -0.52)
    col = np.array([grey[[i for _, i, _ in kd.find_n(Vector(c), 6)]].mean(0) for c in vs], np.float32)
    new = bpy.data.meshes.new('skin')
    new.from_pydata(vs.tolist(), [], faces)
    ob.data = new
    new.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', col.ravel())


def write_mesh(ob: bpy.types.Object, name: str, tris: int) -> None:
    me = ob.data
    have = sum(len(p.vertices) - 2 for p in me.polygons)
    for _ in range(6):                                   # one pass can stop early at open edges
        if have <= tris * 1.02:
            break
        mod = ob.modifiers.new('fit', 'DECIMATE')
        mod.ratio = tris / have
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier='fit')
        have = sum(len(p.vertices) - 2 for p in me.polygons)
    mat = bpy.data.materials.new('Sculpt')
    mat.use_nodes = True
    vc = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Col'
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    mat.node_tree.links.new(vc.outputs[0], bsdf.inputs['Base Color'])
    me.materials.clear()
    me.materials.append(mat)
    ob.name = me.name = name
    for o in list(bpy.data.objects):
        if o is not ob:
            bpy.data.objects.remove(o)
    out = SOURCES / f'{name}.glb'
    bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='MATERIAL',
                              export_normals=False, export_yup=True, export_copyright='Afterlife Lease')
    co = coords(me)
    print(name, 'tris', sum(len(p.vertices) - 2 for p in me.polygons), 'bytes', out.stat().st_size,
          'min', co.min(0).round(3), 'max', co.max(0).round(3))


def fit_box(me: bpy.types.Mesh, axis: int, size: float) -> None:
    """Centre on the bounding box and scale evenly so the extent along ``axis`` is ``size``."""
    co = coords(me)
    lo, hi = co.min(0), co.max(0)
    k = size / (hi[axis] - lo[axis])
    c = (lo + hi) / 2
    me.transform(Matrix.Scale(k, 4) @ Matrix.Translation(Vector(-c)))


def prep_head(ob: bpy.types.Object, prep: dict) -> None:
    me = ob.data
    co = coords(me)
    top = co[:, 2].max()
    # `chin` = where the chin ends, as a fraction of the model's height below the crown (the rest is neck stub)
    height = (top - co[:, 2].min()) * prep['chin']
    k = prep['height'] / height
    band = co[co[:, 2] > top - height * 0.35]          # the cranium: no ears, no nose
    cx = (band[:, 0].min() + band[:, 0].max()) / 2
    # `width` and `depth` squash it, and `front` places the foremost skin, so hands still meet the face in every clip
    ky = k * prep['depth']
    cy = co[:, 1].min() - prep['front'] / ky
    centre = Vector((cx, cy, top - height * 0.5))
    me.transform(Matrix.Diagonal((k * prep['width'], ky, k, 1.0)) @ Matrix.Translation(-centre))
    reskin(ob, prep['voxel'])
    me = ob.data
    co = coords(me)
    grey = np.empty(len(me.vertices) * 4, np.float32)
    me.color_attributes['Col'].data.foreach_get('color', grey)
    grey = grey.reshape(-1, 4)[:, 0]
    polys = [tuple(p.vertices) for p in me.polygons]
    tree = BVHTree.FromPolygons([Vector(c) for c in co], polys)
    n_az, n_el = 96, 65
    rad, tone = np.zeros((n_el, n_az)), np.ones((n_el, n_az))
    for i in range(n_el):
        el = -math.pi / 2 + math.pi * i / (n_el - 1)
        for j in range(n_az):
            az = -math.pi + 2 * math.pi * j / n_az
            d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit = tree.ray_cast(d * 2.0, -d)            # from outside: the outermost skin
            if hit[0] is None or hit[0].dot(d) <= 0:    # through a pinhole: filled from its neighbours below
                rad[i, j] = np.nan
                continue
            rad[i, j] = hit[0].length
            f = polys[hit[2]]
            w = np.array([1.0 / max(1e-6, (Vector(co[v]) - hit[0]).length) for v in f])
            tone[i, j] = float((grey[list(f)] * w).sum() / w.sum())
    for _ in range(12):
        gap = np.argwhere(np.isnan(rad))
        if not len(gap):
            break
        src = rad.copy()
        for i, j in gap:
            near = [(a, b % n_az) for a in range(max(0, i - 1), min(n_el, i + 2)) for b in (j - 1, j, j + 1)]
            ok = [(a, b) for a, b in near if not np.isnan(src[a, b])]
            if len(ok) >= 3:
                rad[i, j], tone[i, j] = np.mean([src[q] for q in ok]), np.mean([tone[q] for q in ok])
    # the ears become their own part: bridge the skull across them
    raw = rad.copy()
    azs = -np.pi + 2 * np.pi * np.arange(n_az) / n_az
    els = -np.pi / 2 + np.pi * np.arange(n_el) / (n_el - 1)
    e = prep['ear']                                      # az0..az1 (from the front), el0..el1 in radians
    for i in range(n_el):
        if not e['el0'] <= els[i] <= e['el1']:
            continue
        for s in (1, -1):
            a0, a1 = sorted((s * e['az0'], s * e['az1']))
            m = (azs >= a0) & (azs <= a1)
            js = np.where(m)[0]
            l, r = js[0] - 1, (js[-1] + 1) % n_az
            t = np.linspace(0, 1, len(js) + 2)[1:-1]
            t = t * t * (3 - 2 * t)
            rad[i, js] = rad[i, l] * (1 - t) + rad[i, r] * t
            tone[i, js] = tone[i, l] * (1 - t) + tone[i, r] * t
    # below the chin the neck stub gives way to a rounded underside
    floor = prep['height'] / 2
    for i in range(n_el):
        if els[i] < 0:
            lim = floor / max(0.05, -math.sin(els[i]))
            rad[i] = np.minimum(np.where(np.isnan(rad[i]), lim, rad[i]), lim)
    if np.isnan(rad).any():
        raise SystemExit('holes in the head: a direction misses the model')
    # mirror: the clips, eyes and hair all assume a symmetric skull
    mir = (-np.arange(n_az)) % n_az
    rad, tone = (rad + rad[:, mir]) / 2, (tone + tone[:, mir]) / 2
    rad[0], rad[-1], tone[0], tone[-1] = rad[0].mean(), rad[-1].mean(), tone[0].mean(), tone[-1].mean()
    out = {'azimuths': n_az, 'elevations': n_el, 'radiusMm10': np.rint(rad * 1e4).astype(int).tolist(),
           'tonePercent': np.rint(tone * 100).astype(int).tolist()}
    (SOURCES / 'head.json').write_text(json.dumps(out, separators=(',', ':')) + '\n', newline='\n')
    print('head radius mm', (rad.min() * 1000).round(), (rad.max() * 1000).round(), 'width', round(2000 * rad[n_el // 2, n_az * 3 // 4]))

    # left ear (+X): everything standing proud of the bridged skull in the ear window
    d = co / np.linalg.norm(co, axis=1)[:, None]
    az, el = np.arctan2(d[:, 0], -d[:, 1]), np.arcsin(np.clip(d[:, 2], -1, 1))
    fi = np.clip((el + np.pi / 2) / np.pi * (n_el - 1), 0, n_el - 1).astype(int)
    fj = np.rint((az + np.pi) / (2 * np.pi) * n_az).astype(int) % n_az
    proud = np.linalg.norm(co, axis=1) - rad[fi, fj]
    pad = 0.12
    keep = (proud > prep.get('earProud', 0.004)) & (az > e['az0'] - pad) & (az < e['az1'] + pad) & (el > e['el0'] - pad) & (el < e['el1'] + pad)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    start = max((v for v in bm.verts if keep[v.index]), key=lambda v: proud[v.index])
    ear, todo = {start}, [start]
    while todo:
        for ed in todo.pop().link_edges:
            for v in ed.verts:
                if keep[v.index] and v not in ear:
                    ear.add(v)
                    todo.append(v)
    rim = {v for q in ear for ed in q.link_edges for v in ed.verts} - ear
    for _ in range(12):                                  # iron the grid steps out of the cut edge
        mean = {v: [q.co for ed in v.link_edges for q in ed.verts if q is not v and q in rim] for v in rim}
        for v, near in {v: [c.copy() for c in m] for v, m in mean.items()}.items():
            if near:
                v.co = v.co.lerp(sum(near, Vector()) / len(near), 0.6)
    for v in rim:
        v.co *= 1.0 - 0.012 / v.co.length                # the cut edge sits inside the skull
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in ear and v not in rim], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    write_mesh(ob, 'ear', prep['earTris'])


def visible_skin(me: bpy.types.Mesh, skin: np.ndarray, count: int = 5000) -> np.ndarray:
    """Vertices of `skin` that can be seen from outside, without the neck: the sculpts carry hidden inner walls."""
    co = coords(me)
    tree = BVHTree.FromPolygons([Vector(c) for c in co], [tuple(p.vertices) for p in me.polygons])
    size = float((co.max(0) - co.min(0)).max())
    mid = Vector((co.min(0) + co.max(0)) / 2)
    ids = np.where(skin)[0]
    out = []
    for i in ids[np.linspace(0, len(ids) - 1, count).astype(int)]:
        q = Vector(co[i])
        d = (q - mid).normalized()
        start = q + d * size
        hit = tree.ray_cast(start, -d)
        if hit[0] is not None and (hit[0] - q).length < size * 0.004:
            out.append(co[i])
    pts = np.array(out)
    lo, hi = pts[:, 2].min(), pts[:, 2].max()
    return pts[pts[:, 2] > lo + 0.16 * (hi - lo)]


def head_field(cell: float = 0.008) -> tuple[np.ndarray, float, float, KDTree]:
    """Distance to the finished head (skull and both ears) on a cube grid around the head centre: (field, half, cell,
    exact lookup)."""
    sys.path[:0] = [str(SOURCES.parent), str(SOURCES.parents[1])]
    from lib.headmap import HeadMap
    from objects.sculpt import read_source
    head = HeadMap()
    target = []
    n_el = 150
    for i in range(n_el + 1):                            # about one point every 4 mm
        el = -math.pi / 2 + math.pi * i / n_el
        n_az = max(1, int(300 * math.cos(el)))
        for j in range(n_az):
            az = -math.pi + 2 * math.pi * j / n_az
            r = head.radius(az, el)
            target.append((r * math.sin(az) * math.cos(el), -r * math.cos(az) * math.cos(el), r * math.sin(el)))
    pos, _, tris = read_source(SOURCES / 'ear.glb')
    for t in tris:
        a, b, c = (np.array(pos[i]) for i in t)
        for u, v in ((0, 0), (0.33, 0.33), (0.5, 0), (0, 0.5), (0.5, 0.5), (0.15, 0.7), (0.7, 0.15), (0.15, 0.15)):
            q = a + (b - a) * u + (c - a) * v
            target += [tuple(q), (-q[0], q[1], q[2])]
    kd = KDTree(len(target))
    for i, c in enumerate(target):
        kd.insert(c, i)
    kd.balance()
    half = 0.32
    n = int(round(2 * half / cell)) + 1
    ax = np.linspace(-half, half, n)
    field = np.empty((n, n, n), np.float32)
    for i, x in enumerate(ax):
        for j, y in enumerate(ax):
            for k, z in enumerate(ax):
                field[i, j, k] = kd.find((x, y, z))[2]
    return field, half, cell, kd


def fit_skull(pts: np.ndarray, squash: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(scale per axis, centre) that lay the bare skin of a master (face and ears) onto the finished head. Width, depth
    and height may differ by a few percent: every master is its own reconstruction of the same head."""
    field, half, cell, kd = head_field()

    def cost(q: np.ndarray) -> float:
        g = ((pts - q[3:]) * q[:3] + half) / cell
        g = np.clip(g, 0, field.shape[0] - 1.001)
        i = g.astype(int)
        f = g - i
        d = np.zeros(len(pts))
        for c in range(8):
            o = np.array([c & 1, c >> 1 & 1, c >> 2])
            d += np.prod(np.where(o, f, 1 - f), axis=1) * field[tuple((i + o).T)]
        even = q[:3] / squash
        odd = np.abs(even / even.mean() - 1).max()
        return float(np.sort(d)[:int(len(d) * 0.85)].mean()) + max(0.0, odd - 0.05) * 1.0

    lo, hi = pts.min(0), pts.max(0)
    best = None
    for wide in (0.40, 0.46, 0.52, 0.58):                # how wide the visible skin may be on the finished head (ears in or out)
        for up in (0.35, 0.5, 0.65):
            k = squash / squash[0] * wide / (hi[0] - lo[0])
            q = np.array([*k, (lo[0] + hi[0]) / 2, lo[1] + 0.20 / k[1], lo[2] + (hi[2] - lo[2]) * up])
            step = np.array([*(k * 0.06), 0.01 / k[0], 0.03 / k[1], 0.03 / k[2]])
            c = cost(q)
            while step[3] > 0.0002 / k[0]:
                moved = False
                moves = [np.eye(6)[i] * step[i] for i in range(6)] + [np.array([*step[:3], 0, 0, 0])]
                for m in moves:
                    for sgn in (1, -1):
                        t = q + sgn * m
                        ct = cost(t)
                        if ct < c:
                            q, c, moved = t, ct, True
                if not moved:
                    step = step * 0.5
            if best is None or c < best[0]:
                best = (c, q)
    q = best[1]                                          # the grid cannot tell less than about 4 mm: judge by the exact distance
    d = np.sort([kd.find(p)[2] for p in (pts - q[3:]) * q[:3]])
    c = float(d[:int(len(d) * 0.85)].mean())
    print('skull fit: mean error', round(c * 1000, 2), 'mm, scale', q[:3].round(3), 'against', (squash / squash[0] * q[0]).round(3))
    if c > 0.007:                                        # 1.7 % of the head: hair.py lifts the hair clear and tucks its edge in
        raise SystemExit('the head in this master does not match sources/head.json')
    return q[:3], q[3:]


def prep_hair(ob: bpy.types.Object, prep: dict, name: str, head: dict) -> None:
    me = ob.data
    paint = np.empty(len(me.vertices) * 4, np.float32)
    me.color_attributes['Col'].data.foreach_get('color', paint)
    skin = visible_skin(me, paint.reshape(-1, 4)[:, 1] < 0.1)
    squash = np.array([head['width'], head['depth'], 1.0])
    k, centre = fit_skull(skin, squash)
    me.transform(Matrix.Diagonal((*k, 1.0)) @ Matrix.Translation(Vector(-centre)))
    reskin(ob, prep['voxel'], seal=prep.get('seal', 1))
    me = ob.data
    paint = np.empty(len(me.vertices) * 4, np.float32)
    me.color_attributes['Col'].data.foreach_get('color', paint)
    paint = paint.reshape(-1, 4)
    hair = paint[:, 1] > 0.5
    paint[:, 1] = paint[:, 0]
    me.color_attributes['Col'].data.foreach_set('color', paint.ravel())
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not hair[v.index]], context='VERTS')
    # drop the crumbs (a blue reflection on the skin), keep every real lock
    left, parts = set(bm.verts), []
    while left:
        todo = [left.pop()]
        part = set(todo)
        while todo:
            for ed in todo.pop().link_edges:
                for v in ed.verts:
                    if v in left:
                        left.discard(v)
                        part.add(v)
                        todo.append(v)
        parts.append(part)
    big = max(len(q) for q in parts)
    bmesh.ops.delete(bm, geom=[v for q in parts if len(q) < big * 0.02 for v in q], context='VERTS')
    # edges shared by three faces or more, and loose ones, stop the reduction: open them
    bmesh.ops.split_edges(bm, edges=[ed for ed in bm.edges if len(ed.link_faces) > 2])
    bmesh.ops.delete(bm, geom=[ed for ed in bm.edges if not ed.link_faces], context='EDGES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    for _ in range(10):                                  # iron the grid steps out of the cut edge
        rim = {v: [o.co.copy() for ed in v.link_edges if ed.is_boundary for o in ed.verts if o is not v] for v in bm.verts if v.is_boundary}
        for v, near in rim.items():
            if near:
                v.co = v.co.lerp(sum(near, Vector()) / len(near), 0.5)
    bm.to_mesh(me)
    bm.free()
    write_mesh(ob, name, prep['tris'])


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    sid, master = sys.argv[-2], Path(sys.argv[-1])
    entry = json.loads((SOURCES / 'sources.json').read_text())['sources'][sid]
    digest = hashlib.sha256(master.read_bytes()).hexdigest()
    if digest != entry['masterSha256']:
        print(f'{master.name} is not the recorded master of {sid}: {digest}', file=sys.stderr)
        return 1
    prep = entry['prep']
    ob = load(master, prep)
    if sid == 'head':
        prep_head(ob, prep)
    elif 'hair' in prep:
        prep_hair(ob, prep, sid, json.loads((SOURCES / 'sources.json').read_text())['sources']['head']['prep'])
    else:
        fit_box(ob.data, prep['axis'], prep['size'])
        if 'voxel' in prep:
            reskin(ob, prep['voxel'], prep.get('fill', False))
        write_mesh(ob, sid, prep['tris'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
