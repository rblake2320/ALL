"""Turn a rigged master character (Mixamo-named skeleton, e.g. a Tripo `anim rig --spec mixamo` GLB, or Meshy's own rig) into
  1. a cast SOURCE for build_cast.py: `<out>/<id>_rigged.glb` in the Zombie Smash 2 rig convention that
     lib/body.load_source expects (root, hips, spine, chest, neck, head, shoulder/upperarm/forearm/hand_L/R,
     thigh/shin/foot_L/R; empties eye_L, eye_R, skull_top; toes toward -Y; identity object transforms), and
  2. a reusable LOD0 for other engines: `<bank>/<id>_lod0.glb` (+ .fbx), same mesh on the untouched Mixamo skeleton.

    blender -b --factory-startup --python-exit-code 1 --python tools/blender/cast/premium/prep_source.py -- \
        --id undertaker --master <master.glb> --out <source dir> [--bank <dir>] [--tris 40000] [--tex 2048]

Nothing here is random or clock dependent. The master is never modified. Fails loudly (non-zero exit) when the
skeleton is not the expected one, when the front axis cannot be established, or when a vertex is left unweighted.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
from collections import Counter, deque

import bpy
import bmesh  # only exists once bpy is loaded
import numpy as np
from mathutils import Matrix, Vector

PFX = 'mixamorig:'
#: ours -> the Mixamo bone that becomes it
RENAME = {
    'hips': 'Hips', 'spine': 'Spine', 'chest': 'Spine1', 'neck': 'Neck', 'head': 'Head',
    'shoulder_L': 'LeftShoulder', 'upperarm_L': 'LeftArm', 'forearm_L': 'LeftForeArm', 'hand_L': 'LeftHand',
    'shoulder_R': 'RightShoulder', 'upperarm_R': 'RightArm', 'forearm_R': 'RightForeArm', 'hand_R': 'RightHand',
    'thigh_L': 'LeftUpLeg', 'shin_L': 'LeftLeg', 'foot_L': 'LeftFoot',
    'thigh_R': 'RightUpLeg', 'shin_R': 'RightLeg', 'foot_R': 'RightFoot',
}
#: where each of our bones points (tail) = the head of this Mixamo bone
TAIL_AT = {
    'hips': 'Spine', 'spine': 'Spine1', 'chest': 'Neck', 'neck': 'Head', 'head': 'HeadTop_End',
    'shoulder_L': 'LeftArm', 'upperarm_L': 'LeftForeArm', 'forearm_L': 'LeftHand', 'hand_L': 'LeftHandMiddle4',
    'shoulder_R': 'RightArm', 'upperarm_R': 'RightForeArm', 'forearm_R': 'RightHand', 'hand_R': 'RightHandMiddle4',
    'thigh_L': 'LeftLeg', 'shin_L': 'LeftFoot', 'foot_L': 'LeftToe_End',
    'thigh_R': 'RightLeg', 'shin_R': 'RightFoot', 'foot_R': 'RightToe_End',
}
PARENT = {
    'hips': 'root', 'spine': 'hips', 'chest': 'spine', 'neck': 'chest', 'head': 'neck',
    'shoulder_L': 'chest', 'upperarm_L': 'shoulder_L', 'forearm_L': 'upperarm_L', 'hand_L': 'forearm_L',
    'shoulder_R': 'chest', 'upperarm_R': 'shoulder_R', 'forearm_R': 'upperarm_R', 'hand_R': 'forearm_R',
    'thigh_L': 'hips', 'shin_L': 'thigh_L', 'foot_L': 'shin_L',
    'thigh_R': 'hips', 'shin_R': 'thigh_R', 'foot_R': 'shin_R',
}


def die(msg: str) -> None:
    print('PREP-ERROR:', msg, flush=True)
    sys.exit(2)


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def select_only(*obs) -> None:
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def merge_target(name: str) -> str | None:
    """Which of OUR bones takes the weights of a Mixamo bone that has no bone of its own."""
    n = name[len(PFX):] if name.startswith(PFX) else name
    if n == 'Spine2':
        return 'chest'
    if n == 'HeadTop_End':
        return 'head'
    for side, s in (('Left', 'L'), ('Right', 'R')):
        if n.startswith(side + 'Hand') and n != side + 'Hand':
            return f'hand_{s}'
        if n.startswith(side + 'Toe'):
            return f'foot_{s}'
    return None


#: Meshy's own rig (no prefix, spine numbered from the top) -> the Mixamo name of the same bone
MESHY = {
    'Hips': 'Hips', 'Spine02': 'Spine', 'Spine01': 'Spine1', 'Spine': 'Spine2', 'neck': 'Neck', 'Head': 'Head',
    'head_end': 'HeadTop_End',
    **{f'{s}{b}': f'{s}{b}' for s in ('Left', 'Right') for b in ('Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase')},
}


def adopt_meshy(arm, ob) -> bool:
    """Give a Meshy rig the Mixamo names, and the fingertip and toe-tip bones it lacks (placed at the farthest skin of
    the hand and toe). False when it is not a Meshy rig: nothing is changed."""
    names = {b.name for b in arm.data.bones}
    if not set(MESHY) <= names or any(n.startswith(PFX) for n in names):
        return False
    group = {g.name: g.index for g in ob.vertex_groups}
    to_arm = arm.matrix_world.inverted() @ ob.matrix_world
    tips = {}
    for s in ('Left', 'Right'):
        for bone, parent, tip in (('Hand', 'ForeArm', 'HandMiddle4'), ('ToeBase', 'Foot', 'Toe_End')):
            b = arm.data.bones[s + bone]
            d = b.head_local - arm.data.bones[s + parent].head_local
            d.normalize()
            gi = group.get(s + bone)
            far = [(to_arm @ v.co - b.head_local).dot(d) for v in ob.data.vertices if any(g.group == gi and g.weight > 0.5 for g in v.groups)]
            if not far or max(far) <= 0:
                die(f'no skin found beyond {s}{bone}')
            tips[PFX + s + tip] = (s + bone, b.head_local + d * max(far))
    select_only(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.data.edit_bones
    for name, (parent, at) in tips.items():
        e = eb.new(name)
        e.head = at
        e.tail = at + (at - eb[parent].head) * 0.2
        e.parent = eb[parent]
    # two passes: 'Spine' is both an old and a new name
    for old in MESHY:
        eb[old].name = '~' + old
    for old, new in MESHY.items():
        eb['~' + old].name = PFX + new
    bpy.ops.object.mode_set(mode='OBJECT')
    return True


def resize_images(max_px: int) -> list:
    out = []
    for im in bpy.data.images:
        if not im.size[0]:
            continue
        w, h = im.size
        if max(w, h) > max_px:
            k = max_px / max(w, h)
            im.scale(max(1, round(w * k)), max(1, round(h * k)))
        out.append({'name': im.name, 'size': list(im.size)})
    return out


def drop_inner_wall(bm, rays: int = 20, least: int = 1500) -> int:
    """Some sculpts arrive as a hollow shell: a second wall a few millimetres inside the skin, which nobody can see and
    which takes half of every triangle budget. Removes large connected areas from which no ray gets out. Small hidden
    places stay: an armpit opens when the arm lifts."""
    from mathutils.bvhtree import BVHTree
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    golden = math.pi * (3 - math.sqrt(5))
    ball = []
    for i in range(rays * 2):
        z = 1 - (i + 0.5) / rays
        r = math.sqrt(1 - z * z)
        ball.append(Vector((math.cos(golden * i) * r, math.sin(golden * i) * r, z)))
    size = max(v.co.z for v in bm.verts) - min(v.co.z for v in bm.verts)
    hidden = set()
    for f in bm.faces:
        at = f.calc_center_median() + f.normal * size * 1e-4
        if all(tree.ray_cast(at, d)[0] is not None for d in ball if d.dot(f.normal) > 0.1):
            hidden.add(f)
    gone, seen = [], set()
    for f in hidden:
        if f in seen:
            continue
        area, todo = [], [f]
        seen.add(f)
        while todo:
            x = todo.pop()
            area.append(x)
            for e in x.edges:
                for g in e.link_faces:
                    if g in hidden and g not in seen:
                        seen.add(g)
                        todo.append(g)
        if len(area) >= least:
            gone += area
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    if gone:
        close_up(bm)
    return len(gone)


def solid_skin(me, fine: float):
    """A new skin round the body in `me`, closed by construction, whatever openings and scraps `me` has: the zero surface
    of a signed distance on a grid of `fine` times the height. Inside or out is told by the winding number (how often the
    skin goes round a point), which openings and doubled cloth do not confuse."""
    import numpy as np
    from mathutils.bvhtree import BVHTree
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', tri)
    a, b, c = np.moveaxis(co[tri.reshape(-1, 3)], 1, 0)

    mid = (a + b + c) / 3
    area = np.cross(b - a, c - a) / 2
    wide = np.maximum.reduce([np.linalg.norm(x - mid, axis=1) for x in (a, b, c)])
    mid2, lift = (mid * mid).sum(1), (area * mid).sum(1)

    def inside(at):
        out = np.zeros(len(at), bool)
        for i in range(0, len(at), 500):
            p = at[i:i + 500]
            # seen from afar a triangle is a point with a direction; the near ones are worked out in full
            r2 = np.maximum((p * p).sum(1)[:, None] + mid2 - 2 * p @ mid.T, 1e-12)
            turn = (lift - p @ area.T) / (r2 * np.sqrt(r2))
            y, x = np.nonzero(r2 < (6 * wide) ** 2)
            u, v, w = a[x] - p[y], b[x] - p[y], c[x] - p[y]
            dot = lambda m, n: (m * n).sum(1)
            lu, lv, lw = (np.sqrt(dot(k, k)) for k in (u, v, w))
            turn[y, x] = 2 * np.arctan2(dot(u, np.cross(v, w)), lu * lv * lw + dot(u, v) * lw + dot(v, w) * lu + dot(w, u) * lv)
            out[i:i + 500] = turn.sum(1) > 2 * math.pi
        return out

    h = float(np.ptp(co[:, 2])) * fine
    band = 2.6 * h
    lo = co.min(0) - 5 * h
    n = np.ceil((co.max(0) + 5 * h - lo) / h).astype(int) + 1
    # away from the surface one sample stands for a block of 3: nothing changes sides there
    m = (n + 2) // 3
    rough = np.stack(np.meshgrid(*(np.arange(k) * 3 + 1 for k in m), indexing='ij'), -1).reshape(-1, 3)
    side = np.where(inside((lo + rough * h).astype(np.float32)), -band, band).reshape(m)
    field = side.repeat(3, 0).repeat(3, 1).repeat(3, 2)[:n[0], :n[1], :n[2]].astype(np.float32)
    tree = BVHTree.FromPolygons([Vector(x) for x in co.tolist()], tri.reshape(-1, 3).tolist())
    near = np.zeros(n, bool)
    cell = np.round((np.concatenate([a, b, c, (a + b + c) / 3]) - lo) / h).astype(int)
    for x in range(-3, 4):
        for y in range(-3, 4):
            for z in range(-3, 4):
                near[cell[:, 0] + x, cell[:, 1] + y, cell[:, 2] + z] = True
    at = np.argwhere(near)
    pos = (lo + at * h).astype(np.float32)
    far = np.array([tree.find_nearest(Vector(p))[3] for p in pos.tolist()], np.float32)
    keep = far < band
    at, pos, far = at[keep], pos[keep], far[keep]
    field[tuple(at.T)] = np.where(inside(pos), -far, far)

    # surface nets: one vertex per grid cell the surface passes, one quad per grid edge it cuts
    neg = field < 0
    corner = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)])
    val = np.stack([field[x:n[0] - 1 + x, y:n[1] - 1 + y, z:n[2] - 1 + z] for x, y, z in corner], -1)
    cut = (val < 0).any(-1) & (val >= 0).any(-1)
    cells, v = np.argwhere(cut), val[cut]
    total, count = np.zeros((len(cells), 3)), np.zeros(len(cells))
    for i in range(8):
        for k in range(3):
            if corner[i][k]:
                continue
            j = i + (4, 2, 1)[k]
            hit = (v[:, i] < 0) != (v[:, j] < 0)
            t = np.where(hit, v[:, i] / np.where(hit, v[:, i] - v[:, j], 1), 0)
            step = np.zeros((len(cells), 3))
            step[:, k] = t
            total += (corner[i] + step) * hit[:, None]
            count += hit
    index = np.full(cut.shape, -1)
    index[cut] = np.arange(len(cells))
    verts = lo + (cells + total / count[:, None]) * h
    faces = []
    for k in range(3):
        u, w = (k + 1) % 3, (k + 2) % 3
        head = [slice(None)] * 3
        head[k] = slice(0, -1)
        tail = [slice(None)] * 3
        tail[k] = slice(1, None)
        e = np.argwhere(neg[tuple(head)] != neg[tuple(tail)])
        du, dw = np.eye(3, dtype=int)[u], np.eye(3, dtype=int)[w]
        q = np.stack([index[tuple((e - x).T)] for x in (du + dw, dw, 0 * du, du)], -1)
        out = neg[tuple(e.T)]
        faces.append(np.where(out[:, None], q, q[:, ::-1]))
    new = bpy.data.meshes.new('solid')
    new.from_pydata(verts.tolist(), [], np.concatenate(faces).tolist())
    # one body: bubbles and scraps go
    bm = bmesh.new()
    bm.from_mesh(new)
    close_up(bm)
    bm.to_mesh(new)
    bm.free()
    return new


def close_up(bm) -> None:
    """After the inner wall is gone: scraps of it that hang loose go too, and the rims it left are closed, so the body is
    one solid skin again (tests/unit/premium-assets/bodyStandard.test.ts)."""
    bm.faces.ensure_lookup_table()
    seen, islands = set(), []
    for f in bm.faces:
        if f in seen:
            continue
        area, todo = [], [f]
        seen.add(f)
        while todo:
            x = todo.pop()
            area.append(x)
            for e in x.edges:
                for g in e.link_faces:
                    if g not in seen:
                        seen.add(g)
                        todo.append(g)
        islands.append(area)
    islands.sort(key=len, reverse=True)
    scraps = [f for area in islands[1:] if len(area) < len(islands[0]) * 0.02 for f in area]
    bmesh.ops.delete(bm, geom=scraps, context='FACES')
    before = sum(e.is_boundary for e in bm.edges)
    for _ in range(3):
        rims = [e for e in bm.edges if e.is_boundary]
        if not rims:
            break
        made = bmesh.ops.holes_fill(bm, edges=rims, sides=0)['faces']
        bmesh.ops.triangulate(bm, faces=made)
    loose = [e for e in bm.edges if not e.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='EDGES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    print(f'[prep] {len(islands)} pieces, {len(scraps)} loose faces removed, {before} rim edges -> {sum(e.is_boundary for e in bm.edges)}')


def cut_charts(me, limits: np.ndarray, needles: set = frozenset(), least: int = 60) -> np.ndarray:
    """Mark UV seams that split the body into few, large, gently curved pieces. Every seam doubles its vertices in the
    file, so a projection per facing (hundreds of scraps) would cost more bytes than the pictures. `limits`: how far a face
    may turn from its piece (degrees), per face; where that is less than usual the pieces may be smaller than `least` faces,
    too. `needles` are pieces of their own. Returns the piece of every face."""
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    near = [[o.index for e in f.edges for o in e.link_faces if o is not f] for f in bm.faces]
    nor = [f.normal.copy() for f in bm.faces]
    for _ in range(6):                               # follow the limb, not every fold of cloth
        nor = [(nor[i] * 2 + sum((nor[j] for j in near[i]), Vector())).normalized() for i in range(len(nor))]
    chart = [-1] * len(nor)
    coss = np.cos(np.radians(limits))
    enough = np.maximum(1, least * (limits / limits.max()) ** 3.2)
    count = 0
    for f in sorted(needles):
        chart[f] = count
        count += 1
    for seed in sorted(range(len(nor)), key=lambda i: -bm.faces[i].calc_area()):
        if chart[seed] >= 0:
            continue
        total, queue = nor[seed].copy(), deque([seed])
        cos = float(coss[seed])
        chart[seed] = count
        while queue:
            for j in near[queue.popleft()]:
                if chart[j] < 0 and nor[j].dot(total.normalized()) > cos:
                    chart[j] = count
                    total += nor[j]
                    queue.append(j)
        count += 1
    while True:                                      # scraps join the neighbour they share most edges with
        size = Counter(chart)
        links: dict[int, Counter] = {}
        for i, c in enumerate(chart):
            if size[c] < enough[i] and i not in needles:
                for j in near[i]:
                    if chart[j] != c and j not in needles:
                        links.setdefault(c, Counter())[chart[j]] += 1
        if not links:
            break
        c = min(links, key=lambda k: (size[k], k))
        into = min(links[c], key=lambda k: (-links[c][k], k))
        chart = [into if x == c else x for x in chart]
    for e in bm.edges:
        e.seam = len(e.link_faces) != 2 or chart[e.link_faces[0].index] != chart[e.link_faces[1].index]
    bm.to_mesh(me)
    bm.free()
    return np.array(chart)


def folded(me, chart: np.ndarray, grid: int = 1024) -> set:
    """The pieces that fold over themselves in the layout: two places of the body would share their pixels there."""
    me.calc_loop_triangles()
    uv = np.empty(len(me.loops) * 2, np.float64)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2) * grid
    owner = np.full((grid + 2, grid + 2), -1, np.int64)
    bad = Counter()
    for t in me.loop_triangles:
        a, b, c = (uv[l] for l in t.loops)
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int).clip(0, grid)
        x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int).clip(0, grid)
        ys, xs = np.mgrid[y0:y1 + 1, x0:x1 + 1]
        px, py = xs + 0.5, ys + 0.5
        w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area
        w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area
        w2 = 1 - w0 - w1
        inside = (w0 > 0.02) & (w1 > 0.02) & (w2 > 0.02)      # not on a shared edge
        if not inside.any():
            continue
        yy, xx = ys[inside], xs[inside]
        there = owner[yy, xx]
        piece = int(chart[t.polygon_index])
        bad[piece] += int((there >= 0).sum())
        owner[yy, xx] = piece
    return {k for k, n in bad.items() if n > 6}


def uneven(me, chart: np.ndarray, least: float = 0.25, share: float = 0.0015, most: float = 5.0, spike: float = 0.02) -> tuple:
    """The pieces whose skin is badly shared out. Squeezed: flattening a cap or half a face can press a part of it into a few
    pixels, and it comes out smeared (`least`: share of the usual texture per metre; `share`: how much of the body's skin may
    have less). Stretched: one corner drawn out into a long spike takes the room of everything else, and the whole body comes
    out blurred (`most`: times the usual length per metre; `spike`: how long, in pictures).
    Returns the squeezed pieces, and the faces that are drawn out."""
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    uv = np.empty(len(me.loops) * 2)
    me.uv_layers[0].data.foreach_get('uv', uv)
    n = len(me.loop_triangles)
    verts, loops, poly = np.empty(n * 3, np.int64), np.empty(n * 3, np.int64), np.empty(n, np.int64)
    me.loop_triangles.foreach_get('vertices', verts)
    me.loop_triangles.foreach_get('loops', loops)
    me.loop_triangles.foreach_get('polygon_index', poly)
    p, t = co.reshape(-1, 3)[verts.reshape(-1, 3)], uv.reshape(-1, 2)[loops.reshape(-1, 3)]
    skin = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
    a, b = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    scale = np.sqrt(np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / np.maximum(skin, 1e-12))
    order = np.argsort(scale)
    usual = scale[order][np.searchsorted(np.cumsum(skin[order]), skin.sum() / 2)]
    lost = np.bincount(chart[poly], weights=skin * (scale < least * usual))
    long = np.linalg.norm(t - np.roll(t, 1, 1), axis=2)
    drawn = (long > spike) & (long > most * usual * np.linalg.norm(p - np.roll(p, 1, 1), axis=2))
    return {int(k) for k in np.where(lost > share * skin.sum())[0]}, {int(k) for k in np.unique(poly[drawn.any(1)])}


def lay_flat(me, faces: set) -> None:
    """Give single faces their true shape and size in the layout. Blender blows a needle with next to no surface up to a full triangle."""
    if not faces:
        return
    data = me.uv_layers[0].data
    flat = lambda q: sum(q[i - 1].cross(q[i]) for i in range(len(q))) / 2  # noqa: E731
    skin = room = 0.0
    for p in me.polygons:
        if p.index not in faces:
            skin += p.area
            room += abs(flat([data[k].uv for k in p.loop_indices]))
    scale = (room / skin) ** 0.5
    for f in faces:
        p = me.polygons[f]
        co = [me.vertices[v].co for v in p.vertices]
        n = len(co)
        k = max(range(n), key=lambda i: (co[(i + 1) % n] - co[i]).length)
        x = (co[(k + 1) % n] - co[k]).normalized()
        for i, li in enumerate(p.loop_indices):
            d = co[i] - co[k]
            along = d.dot(x)
            data[li].uv = (along * scale, (d - x * along).length * scale)


def lay_out(me) -> int:
    """A layout of its own for the mesh: few pieces, none of which folds over itself, is squeezed to nothing or drawn out."""
    limits = np.full(len(me.polygons), 62.0)
    needles: set = set()
    for n in range(14):
        while me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])
        me.uv_layers.new(name='UVMap')
        chart = cut_charts(me, limits, needles)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.004)
        bpy.ops.uv.average_islands_scale()
        bpy.ops.object.mode_set(mode='OBJECT')
        lay_flat(me, needles)
        if HEAD_ROOM:
            give_room(me, chart, *HEAD_ROOM)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
        bpy.ops.object.mode_set(mode='OBJECT')
        folds, (tight, drawn) = folded(me, chart), uneven(me, chart)
        bad, drawn = folds | tight, drawn - needles
        if not bad and not drawn:
            pieces = len(set(chart.tolist()))
            if pieces > 400:    # single strands of hair: a wide gap round each would leave no room for the skin
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.uv.select_all(action='SELECT')
                bpy.ops.uv.pack_islands(margin=0.001, rotate=True)
                bpy.ops.object.mode_set(mode='OBJECT')
            return pieces
        print(f'[prep] UV pieces: {len(folds)} fold over themselves, {len(tight)} squeezed, {len(drawn)} needles: cut smaller')
        # what is still folded after many cuts, a fringe or a knot of folds, is laid out face by face
        needles |= drawn
        limits[np.isin(chart, list(bad))] *= 0.72 if n < 8 else 0.05
    return die(f'UV pieces {sorted(bad)} still fold over themselves or are badly spread')


#: (height in metres, factor): pieces that lie above this height get this many times the usual room (--head-room)
HEAD_ROOM: tuple | None = None


def give_room(me, chart: np.ndarray, above: float, k: float) -> None:
    """People look at faces: whole pieces of the layout that lie above this height are drawn k times larger before packing."""
    n = len(me.polygons)
    z = np.empty(n * 3)
    me.polygons.foreach_get('center', z)
    z = z.reshape(-1, 3)[:, 2]
    mean = np.bincount(chart, weights=z) / np.maximum(np.bincount(chart), 1)
    data = me.uv_layers.active.data
    for p in me.polygons:
        if mean[chart[p.index]] > above:
            for li in p.loop_indices:
                data[li].uv = data[li].uv * k


def keep_copy(ob, name: str):
    """A copy of `ob` that stays as it is now, to bake from later."""
    c = ob.copy()
    c.data = ob.data.copy()
    c.name = name
    c.modifiers.clear()
    bpy.context.scene.collection.objects.link(c)
    return c


def extend(px: np.ndarray, steps: int) -> np.ndarray:
    """Fill the pixels nothing was found for (alpha 0) from their neighbours, `steps` pixels far: round every island, and in
    the few holes inside one. Farther ones get the average colour, so that a small version of the picture stays clean."""
    rgb, have = px[..., :3].copy(), px[..., 3] > 0.5
    mean = rgb[have].mean(axis=0) if have.any() else np.full(3, 0.5, np.float32)
    rgb[~have] = 0
    for _ in range(steps):
        total, count = np.zeros_like(rgb), np.zeros(have.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            near = np.roll(have, (dy, dx), (0, 1))
            total += np.roll(rgb, (dy, dx), (0, 1)) * near[..., None]
            count += near
        new = ~have & (count > 0)
        rgb[new] = total[new] / count[new][:, None]
        have = have | new
    rgb[~have] = mean
    return np.concatenate([rgb, np.ones(have.shape + (1,), np.float32)], axis=-1)


def bake_own(ob, high, tris: int, size: int) -> None:
    """Give `ob` a new roomy UV layout, and base colour, ORM and normal map baked from `high`; with fewer triangles first when
    `tris` says so. The generator packs its layout tightly: once triangles are merged, some of them read the picture just
    outside their island, and white slivers show on dark cloth. Shrinking its maps bleeds colour across those seams as well,
    and its normal map belongs to a surface the lighter mesh no longer has."""
    select_only(ob)
    def thin() -> int:
        now = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if now <= tris:
            return now
        m = ob.modifiers.new('low', 'DECIMATE')
        m.ratio = tris / now
        m.use_collapse_triangulate = True
        while ob.modifiers[0].name != m.name:
            bpy.ops.object.modifier_move_up(modifier=m.name)
        bpy.ops.object.modifier_apply(modifier=m.name)
        return sum(len(p.vertices) - 2 for p in ob.data.polygons)

    def torn() -> bool:
        uses = {}
        for p in ob.data.polygons:
            for k in p.edge_keys:
                uses[k] = uses.get(k, 0) + 1
        return sum(n == 1 for n in uses.values()) > 0.02 * len(uses)

    before = ob.data.copy()
    thinner = tris < sum(len(p.vertices) - 2 for p in ob.data.polygons)
    # `or` in this order: both look at the thinned mesh
    if thinner and (thin() > tris * 1.02 or torn()):
        # the decimator never closes a hole, so a sculpt full of tiny tunnels (a mane) stops short. Wrap the detailed
        # shape in a new closed skin, thin that, and take the bone weights from the original.
        # A coarser skin closes what a finer one still leaves open (ragged cloth), at the cost of detail: finest first.
        for fine in (0.0045, 0.006, 0.0075, 0.009):
            ob.data = solid_skin(before, fine)
            got = thin()
            if got <= tris * 1.02 and not torn():
                break
        else:
            die(f'no closed light version of {tris} tris: {got}, torn {torn()}')
        ob.data.materials.append(high.data.materials[0])
        weights = ob.copy()
        weights.data = before
        bpy.context.scene.collection.objects.link(weights)
        names = [g.name for g in weights.vertex_groups]
        ob.vertex_groups.clear()
        for n in names:
            ob.vertex_groups.new(name=n)
        dt = ob.modifiers.new('weights', 'DATA_TRANSFER')
        dt.object = weights
        dt.use_vert_data = True
        dt.data_types_verts = {'VGROUP_WEIGHTS'}
        dt.vert_mapping = 'POLYINTERP_NEAREST'
        while ob.modifiers[0].name != dt.name:
            bpy.ops.object.modifier_move_up(modifier=dt.name)
        bpy.ops.object.modifier_apply(modifier=dt.name)
        bpy.data.objects.remove(weights, do_unlink=True)
        print(f'[prep] tunnels or open rims: re-skinned to {got} tris (skin {fine})')
    me = ob.data
    if me.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    me.shade_smooth()
    pieces = lay_out(me)
    print(f'[prep] own layout: {len(me.polygons)} tris in {pieces} UV pieces')

    src = high.data.materials[0]
    nt = src.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')

    def image_of(sock):
        todo = [sock.links[0].from_node] if sock.is_linked else []
        while todo:
            n = todo.pop()
            if n.type == 'TEX_IMAGE':
                return n
            todo += [i.links[0].from_node for i in n.inputs if i.is_linked]
        return die(f'{src.name}: no picture behind {sock.name}')

    base, orm = image_of(bsdf.inputs['Base Color']), image_of(bsdf.inputs['Roughness'])
    glow = nt.nodes.new('ShaderNodeEmission')
    mat = bpy.data.materials.new(src.name + '_own')
    mat.use_nodes = True
    lt = mat.node_tree
    lb = next(n for n in lt.nodes if n.type == 'BSDF_PRINCIPLED')
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 4
    sc.cycles.use_denoising = False
    height = max(v.co.z for v in me.vertices) - min(v.co.z for v in me.vertices)
    nodes = {}
    # Rays go from just outside the skin inward. From far outside they meet the next layer first, a shirt's hem over the
    # shorts, and paint one with the other: so look closely first, and further only where nothing was found.
    looks = [(height * a, height * b) for a, b in ((0.0015, 0.0035), (0.004, 0.009), (0.012, 0.03))]
    def look(node, kind: str, colour: bool, far: float, deep: float) -> np.ndarray:
        img = bpy.data.images.new('look', size, size, alpha=False)
        img.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
        node.image = img
        lt.nodes.active = node
        select_only(high, ob)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=far, max_ray_distance=deep, margin=0)
        px = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        return px.reshape(size, size, 4)

    # where each look finds the body at all: a ray that finds nothing leaves black, which could as well be a colour
    glow.inputs['Color'].default_value = (1, 1, 1, 1)
    nt.links.new(glow.outputs['Emission'], out.inputs['Surface'])
    probe = lt.nodes.new('ShaderNodeTexImage')
    found, left = [], np.ones((size, size), bool)
    for far, deep in looks:
        hit = (look(probe, 'EMIT', False, far, deep)[..., 0] > 0.99) & left
        found.append(hit)
        left &= ~hit
    lt.nodes.remove(probe)
    print(f'[prep] pixels found close by, further off, far off: {[int(h.sum()) for h in found]}')
    for name, kind, tex in (('base', 'EMIT', base), ('orm', 'EMIT', orm), ('normal', 'NORMAL', None)):
        if tex is not None:
            nt.links.new(tex.outputs['Color'], glow.inputs['Color'])
            nt.links.new(glow.outputs['Emission'], out.inputs['Surface'])
        else:
            nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
        node = nodes[name] = lt.nodes.new('ShaderNodeTexImage')
        got = np.zeros((size, size, 4), np.float32)
        for (far, deep), hit in zip(looks, found):
            if hit.any():
                got[hit] = look(node, kind, name == 'base', far, deep)[hit]
                got[hit, 3] = 1
        fill = extend(got, 14)
        img = bpy.data.images.new(f'own_{name}_{size}', size, size, alpha=False)
        img.colorspace_settings.name = 'sRGB' if name == 'base' else 'Non-Color'
        img.pixels.foreach_set(fill.reshape(-1))
        img.pack()
        node.image = img
    lt.links.new(nodes['base'].outputs['Color'], lb.inputs['Base Color'])
    split = lt.nodes.new('ShaderNodeSeparateColor')
    lt.links.new(nodes['orm'].outputs['Color'], split.inputs['Color'])
    lt.links.new(split.outputs['Green'], lb.inputs['Roughness'])
    lt.links.new(split.outputs['Blue'], lb.inputs['Metallic'])
    bump = lt.nodes.new('ShaderNodeNormalMap')
    lt.links.new(nodes['normal'].outputs['Color'], bump.inputs['Color'])
    lt.links.new(bump.outputs['Normal'], lb.inputs['Normal'])


def rehome_strays(ob, reach: float = 0.08) -> dict:
    """Skin that a forearm or hand moves though it is not on that arm. An automatic skeleton now and then gives a few places
    on a coat's hem to the forearm that hung beside it, and every movement of the arm drags them out as a spike. The skin of
    an arm is one piece; what follows it further than `reach` (m along the surface) from that piece loses that weight, and a
    place that has nothing left takes the weights of the skin round it. Returns the number of places changed per side."""
    import heapq
    me = ob.data
    names = [g.name for g in ob.vertex_groups]
    W = [{g.group: g.weight for g in v.groups if g.weight > 0} for v in me.vertices]
    near = [[] for _ in me.vertices]
    for e in me.edges:
        a, b = e.vertices
        d = (me.vertices[a].co - me.vertices[b].co).length
        near[a].append((b, d))
        near[b].append((a, d))
    changed = {}
    for s in ('L', 'R'):
        lower = {names.index(f'{n}_{s}') for n in ('forearm', 'hand')}
        own = {i for i, w in enumerate(W) if w and max(w, key=lambda g: (w[g], -g)) in lower}
        pieces, seen = [], set()
        for i in sorted(own):
            if i in seen:
                continue
            seen.add(i)
            piece, stack = [], [i]
            while stack:
                a = stack.pop()
                piece.append(a)
                for b, _ in near[a]:
                    if b in own and b not in seen:
                        seen.add(b)
                        stack.append(b)
            pieces.append(piece)
        if not pieces:
            continue
        far = {i: 0.0 for i in max(pieces, key=lambda p: (len(p), -min(p)))}
        heap = [(0.0, i) for i in sorted(far)]
        while heap:
            d, a = heapq.heappop(heap)
            if d > far[a]:
                continue
            for b, l in near[a]:
                if d + l <= reach and d + l < far.get(b, reach + 1):
                    far[b] = d + l
                    heapq.heappush(heap, (d + l, b))
        hit = [i for i, w in enumerate(W) if i not in far and any(g in lower for g in w)]
        empty = set()
        for i in hit:
            left = {g: x for g, x in W[i].items() if g not in lower}
            tot = sum(left.values())
            if tot > 0.05:
                W[i] = {g: x / tot for g, x in left.items()}
            else:
                empty.add(i)
        while empty:                                  # from the rim inwards
            ready = {i: [W[b] for b, _ in near[i] if b not in empty] for i in sorted(empty)}
            ready = {i: r for i, r in ready.items() if r}
            if not ready:
                die(f'skin that follows arm {s} has no neighbour to take its weights from')
            for i, r in ready.items():
                mix = {}
                for w in r:
                    for g, x in w.items():
                        if g not in lower:
                            mix[g] = mix.get(g, 0.0) + x
                tot = sum(mix.values()) or 1.0
                W[i] = {g: x / tot for g, x in mix.items()}
            empty -= set(ready)
        for i in hit:
            for g in [g.group for g in me.vertices[i].groups]:
                ob.vertex_groups[g].remove([i])
            for g, x in sorted(W[i].items()):
                ob.vertex_groups[g].add([i], x, 'REPLACE')
        changed[s] = len(hit)
    return changed


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--id', required=True)
    ap.add_argument('--master', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--bank')
    ap.add_argument('--tris', type=int, default=40000)
    ap.add_argument('--tex', type=int, default=2048)
    ap.add_argument('--head-room', type=float, nargs=2, metavar=('METRES', 'FACTOR'), help='pieces above this height get this many times the usual room in the picture')
    ap.add_argument('--touch', help='JSON list of paint repairs (touch.py)')
    ap.add_argument('--low-tris', type=int, default=0, help='also write <id>_low_rigged.glb with this many triangles; both versions then get their own UVs and maps baked from the master')
    a = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])
    global HEAD_ROOM
    HEAD_ROOM = tuple(a.head_room) if a.head_room else None
    master = os.path.abspath(a.master)
    if not os.path.isfile(master):
        die(f'master not found: {master}')
    out_dir = os.path.abspath(a.out)
    os.makedirs(out_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=master)
    arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    if len(arms) != 1:
        die(f'expected one armature, found {len(arms)}')
    arm = arms[0]
    # the skinned body is the mesh with an armature modifier; Tripo also ships a bone-display helper (an icosphere)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    skinned = [o for o in meshes if any(m.type == 'ARMATURE' for m in o.modifiers)]
    if len(skinned) != 1:
        die(f'expected one skinned mesh, found {[o.name for o in skinned]} of {[o.name for o in meshes]}')
    ob = skinned[0]
    for o in meshes:
        if o is not ob:
            if len(o.data.polygons) > 2000:
                die(f'unexpected second mesh {o.name} with {len(o.data.polygons)} faces')
            bpy.data.objects.remove(o, do_unlink=True)
    # facial or corrective shape keys (e.g. jaw drop, snarl): the cast rig drives bones only, and the cast pipeline
    # decimates and re-poses the mesh, which Blender refuses on a mesh with shape keys. Keep the rest shape (Basis)
    # and record what was set aside; the untouched master keeps them for other engines (the bank LOD0 does not).
    shape_keys = [k.name for k in ob.data.shape_keys.key_blocks][1:] if ob.data.shape_keys else []
    if shape_keys:
        bpy.context.view_layer.objects.active = ob
        ob.shape_key_clear()
    meshy = adopt_meshy(arm, ob)
    have = {b.name for b in arm.data.bones}
    need = {PFX + v for v in RENAME.values()} | {PFX + v for v in TAIL_AT.values()}
    if need - have:
        die(f'skeleton is missing {sorted(need - have)}')

    # ---- one object space: bake every object transform into the data
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']:
        for c in list(o.children):
            mw = c.matrix_world.copy()
            c.parent = None
            c.matrix_world = mw
        bpy.data.objects.remove(o, do_unlink=True)
    if ob.parent is not arm:
        mw = ob.matrix_world.copy()
        ob.parent = arm
        ob.matrix_world = mw
    select_only(arm, ob)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    def head(n: str) -> Vector:
        return arm.matrix_world @ arm.data.bones[PFX + n].head_local

    # ---- front axis from the feet (ankle -> toe end), then turn the toes to -Y and the left hand to +X
    fwd = Vector((0, 0, 0))
    for s in ('Left', 'Right'):
        d = head(s + 'Toe_End') - head(s + 'Foot')
        d.z = 0
        fwd += d
    if fwd.length < 1e-4:
        die('cannot establish the front axis from the feet')
    fwd.normalize()
    yaw = math.atan2(fwd.x, -fwd.y)                 # rotate by -yaw... solve R(yaw) * fwd = (0,-1,0)
    R = Matrix.Rotation(yaw, 4, 'Z')
    if ((R @ fwd) - Vector((0, -1, 0))).length > 1e-3:
        R = Matrix.Rotation(-yaw, 4, 'Z')
    if ((R @ fwd) - Vector((0, -1, 0))).length > 1e-3:
        die(f'front axis solve failed for {tuple(fwd)}')
    arm.matrix_world = R @ arm.matrix_world
    select_only(arm, ob)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if head('LeftHand').x <= head('RightHand').x:
        die('after facing -Y the left hand is not on +X: the rig is mirrored')

    tris0 = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    # ---- a glTF mesh arrives cut open along every UV seam. Join it first, or the decimator pulls the two sides of each
    # seam apart and the body shows cracks (seen on the first beasts; the premium five were built before this step).
    if meshy:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        n0 = len(bm.verts)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        inner = drop_inner_wall(bm)
        n1, open_edges = len(bm.verts), sum(1 for e in bm.edges if e.is_boundary)
        bm.to_mesh(ob.data)
        bm.free()
        print(f'[prep] joined {n0} -> {n1} vertices, {open_edges} open edges left, {inner} hidden inner faces removed')

    # ---- the sculpt as it came, to bake from (only the versions with their own layout need it)
    full = keep_copy(ob, 'master') if a.low_tris else None

    # ---- decimate (UVs and vertex groups are interpolated by the collapse decimator)
    select_only(ob)
    have = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if have > a.tris:
        m = ob.modifiers.new('dec', 'DECIMATE')
        m.ratio = a.tris / have
        m.use_collapse_triangulate = True
        # the armature modifier must stay last
        while ob.modifiers[0].name != m.name:
            bpy.ops.object.modifier_move_up(modifier=m.name)
        bpy.ops.object.modifier_apply(modifier=m.name)
    tris1 = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    ob.data.shade_smooth()

    textures = resize_images(a.tex if full is None else 4096)

    # ---- size: feet on the floor, pelvis over the origin (build_cast normalises again; this keeps the LOD0 sane)
    zs = [v.co.z for v in ob.data.vertices]
    lo, hi = min(zs), max(zs)
    hp = head('Hips')
    arm.matrix_world = Matrix.Translation((-hp.x, -hp.y, -lo)) @ arm.matrix_world
    select_only(arm, ob, *([full] if full else []))
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    height = hi - lo

    # ---- paint flaws of the generator, listed per body (touch.py)
    touched = []
    if a.touch:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import touch
        nt = ob.data.materials[0].node_tree
        paint = [n.image for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name == 'sRGB']
        if len({i.name for i in paint}) != 1:
            die(f'expected one colour picture, found {[i.name for i in paint]}')
        touched = touch.touch_up(ob, paint[0], a.touch)
        print(f'[prep] paint repaired: {touched}')

    stats = {'id': a.id, 'master': os.path.basename(master), 'masterSha256': sha256(master), 'masterTriangles': tris0,
             'triangles': tris1, 'textures': textures, 'height': round(height, 5), 'bones': len(arm.data.bones),
             'rig': 'meshy' if meshy else 'mixamo', **({'paintRepaired': touched} if touched else {})}

    # ---- LOD0 for other engines: the untouched Mixamo skeleton
    if a.bank:
        bank = os.path.abspath(a.bank)
        os.makedirs(bank, exist_ok=True)
        select_only(arm, ob)
        glb = os.path.join(bank, f'{a.id}_lod0.glb')
        bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', use_selection=True, export_animations=False,
                                  export_image_format='JPEG', export_image_quality=90, export_yup=True)
        fbx = os.path.join(bank, f'{a.id}_lod0.fbx')
        bpy.ops.export_scene.fbx(filepath=fbx, use_selection=True, add_leaf_bones=False, bake_anim=False,
                                 path_mode='COPY', embed_textures=True, object_types={'ARMATURE', 'MESH'})
        stats['bank'] = {os.path.basename(p): {'bytes': os.path.getsize(p), 'sha256': sha256(p)} for p in (glb, fbx)}

    # ---- cast source: merge the extra bones' weights, rename, lay the bones out, add root + landmarks
    vg = ob.vertex_groups
    merge = {}                                       # group index -> name of the Mixamo group that takes its weights
    kept = {PFX + v for v in RENAME.values()}

    def target_of(bone):
        """Our bone for a Mixamo bone without one; for any other extra bone (a crest, tail, cape, accessory) the
        nearest ancestor we keep, so it moves with the part it hangs from. None = a bone we keep, or nothing above."""
        if bone.name in kept:
            return None
        t = merge_target(bone.name)
        if t is not None or bone.name.startswith(PFX):
            return t
        p = bone.parent
        while p is not None:
            if p.name in kept:
                return next(o for o, th in RENAME.items() if PFX + th == p.name)
            t = merge_target(p.name)
            if t is not None:
                return t
            p = p.parent
        return None

    extra = {}
    for bone in arm.data.bones:
        b = bone.name
        tgt = target_of(bone)
        if tgt is not None and not b.startswith(PFX):
            extra[b] = tgt
        if tgt is not None and vg.get(b) is not None:
            keep = PFX + RENAME[tgt]
            if vg.get(keep) is None:
                vg.new(name=keep)
            merge[vg[b].index] = keep
    moved = 0
    for v in ob.data.vertices:
        add = {}
        for g in v.groups:
            if g.group in merge and g.weight > 0:
                add[merge[g.group]] = add.get(merge[g.group], 0.0) + g.weight
        for keep, w in add.items():
            vg[keep].add([v.index], w, 'ADD')
            moved += 1
    for name in [g.name for g in vg if g.index in merge]:
        vg.remove(vg[name])
    stats['mergedWeights'] = moved
    stats['shapeKeysSetAside'] = shape_keys
    stats['extraBonesFolded'] = dict(sorted(extra.items()))
    for ours, theirs in RENAME.items():
        g = vg.get(PFX + theirs)
        if g is None:
            die(f'no vertex group for {theirs}')
        g.name = ours
    strays = rehome_strays(ob)
    if any(strays.values()):
        stats['straySkin'] = strays
        print(f'[prep] skin that followed an arm it is not on: {strays}')

    select_only(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.data.edit_bones
    tails = {ours: eb[PFX + t].head.copy() for ours, t in TAIL_AT.items()}
    for ours, theirs in RENAME.items():
        eb[PFX + theirs].name = ours
    for b in [b for b in eb if b.name not in RENAME]:
        eb.remove(b)
    root = eb.new('root')
    root.head = (0, 0, 0)
    root.tail = (0, 0, 0.1)
    for ours in RENAME:
        b = eb[ours]
        b.use_connect = False
        b.tail = tails[ours]
        if b.length < 1e-4:
            die(f'bone {ours} has no length')
        b.parent = eb[PARENT[ours]]
    bpy.ops.object.mode_set(mode='OBJECT')
    arm.data.bones['root'].use_deform = False

    unweighted = sum(1 for v in ob.data.vertices if not any(g.weight > 0 for g in v.groups))
    if unweighted:
        die(f'{unweighted} vertices have no weight after the merge')
    for s in ('L', 'R'):
        b = arm.data.bones[f'foot_{s}']
        if (b.tail_local - b.head_local).y > -0.05 * b.length:
            die(f'foot_{s} does not point to -Y')

    # landmarks: skull top = highest head-owned vertex; eyes = on the face surface at eye height, +-interocular/2
    hb = arm.data.bones['head']
    gi = vg['head'].index
    head_v = [v for v in ob.data.vertices if any(g.group == gi and g.weight > 0.5 for g in v.groups)]
    if len(head_v) < 50:
        die('too few head vertices to place the landmarks')
    top = max(head_v, key=lambda v: v.co.z).co.copy()
    hz = hb.head_local.z
    eye_z = hz + 0.56 * (top.z - hz)
    half = 0.185 * (top.z - hz)                       # half the interocular distance from the head height
    marks = {'skull_top': top}
    for s, sx in (('L', 1.0), ('R', -1.0)):
        near = [v.co for v in head_v if abs(v.co.z - eye_z) < 0.012 and abs(v.co.x - sx * half) < 0.012]
        if not near:
            die(f'no face surface found for eye_{s}')
        marks[f'eye_{s}'] = Vector((sx * half, min(c.y for c in near), eye_z))
    for n, p in marks.items():
        e = bpy.data.objects.new(n, None)
        e.empty_display_size = 0.02
        e.location = p
        bpy.context.scene.collection.objects.link(e)
    stats['marks'] = {n: [round(c, 5) for c in p] for n, p in marks.items()}

    arm.name = f'{a.id}_rig'
    ob.name = f'{a.id}_mesh'
    if full:
        full.parent = None
        bake_own(ob, full, tris1, a.tex)
    bpy.ops.object.select_all(action='SELECT')
    if full:
        full.select_set(False)
    dst = os.path.join(out_dir, f'{a.id}_rigged.glb')
    bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', use_selection=True, export_animations=False,
                              export_image_format='JPEG', export_image_quality=92, export_yup=True)
    stats['source'] = {'file': os.path.basename(dst), 'bytes': os.path.getsize(dst), 'sha256': sha256(dst)}
    if a.low_tris:
        bake_own(ob, full, a.low_tris, 1024)
        bpy.data.objects.remove(full, do_unlink=True)
        bpy.ops.object.select_all(action='SELECT')
        dst = os.path.join(out_dir, f'{a.id}_low_rigged.glb')
        bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', use_selection=True, export_animations=False,
                                  export_image_format='JPEG', export_image_quality=95, export_yup=True)
        stats['low'] = {'file': os.path.basename(dst), 'bytes': os.path.getsize(dst), 'sha256': sha256(dst)}
    with open(os.path.join(out_dir, f'{a.id}_prep.json'), 'w', encoding='utf-8') as fh:
        json.dump(stats, fh, indent=1, sort_keys=True)
    print('PREP-OK', json.dumps(stats), flush=True)


main()
