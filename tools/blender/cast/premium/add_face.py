#!/usr/bin/env python
"""Give a rebuilt body a face that moves: the ten face shapes of the game and a pair of eyelids per eye.

    python tools/blender/cast/premium/add_face.py --gnm gnm_openxr_head.npz <body.glb> [...] [--manifest manifest.cast.json]   (Blender's Python)

The movements are measured ones: Google's GNM head model (Apache 2.0, CREDITS.md), whose blend shapes are named after what a face
does (jaw_drop, brow_lowerer, ...). faces/<id>.json says where the face points of a body are; the model's head is bent onto them, and every
skin vertex takes the movement of the spot it lies on. Nothing of the model's own shape gets into the file. The model is not in this
repository; GNM_URL and GNM_SHA256 below say which file it is.

The sculpts have no eyelids. Each eye gets two shells on the sphere of its eyeball that hide in the head and turn over the eye. A shape moves
vertices in straight lines, so the way round the ball takes two: `blink` (open to shut) and `lidArc` (the bulge half way), which the game
weighs c and 4c(1-c) for a lid that is c shut.

The eyes follow the bones as one piece with their lids. Everything else in the file stays as it is. Running it again replaces the face.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import struct
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
GNM_URL = 'https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_openxr_head.npz'
GNM_SHA256 = '92b12b276fa9612c529ff58ff68847691ba31ec3551f498f8f7e32a5dc544229'
VERSION = 1

#: What each face of the game is made of (weights of the model's movements). `lids` are not in here: the game closes them (face.ts).
SHAPES = {
    'blink': dict(eyes_closed=0.25),
    'talk': dict(jaw_drop=0.6, lip_funneler=0.3),
    'happy': dict(lip_corner_puller=1.6, cheek_raiser=1.3, outer_brow_raiser=0.6),
    'sad': dict(lip_corner_depressor=1.7, inner_brow_raiser=1.9, chin_raiser=0.6),
    'angry': dict(brow_lowerer=2.1, nose_wrinkler=1.3, upper_lip_raiser=0.8, lip_corner_depressor=0.6),
    'sleepy': dict(brow_lowerer=0.4, outer_brow_raiser=-0.5, lip_corner_depressor=0.4),
    'disgusted': dict(nose_wrinkler=1.6, upper_lip_raiser_l=1.6, upper_lip_raiser_r=0.6, brow_lowerer=0.8, lip_corner_depressor=0.6),
    'flirty': dict(lip_corner_puller_l=1.7, lip_corner_puller_r=0.6, cheek_raiser_l=1.0, outer_brow_raiser_l=1.8, inner_brow_raiser_l=0.8),
    'shocked': dict(jaw_drop=0.45, inner_brow_raiser=1.7, outer_brow_raiser=1.9),
    'focused': dict(brow_lowerer=1.3, lip_tightener=0.8, jaw_drop=-0.25),
}
SIDES = ('', '_l', '_r', '_b', '_t', '_lb', '_lt', '_rb', '_rt')
#: Where the lids meet (degrees above straight ahead) and how far under the skin their edges rest when open.
LID_MEET, LID_REST = -12, {'high': 1.5, 'low': 7}
LID_GRID = {'high': (12, 6), 'low': (8, 4)}
#: Radius of the shells over the eyeball's: flat triangles cut inside a ball, the coarse ones deeper. The sides go under its surface.
LID_GAP = {'high': 1.045, 'low': 1.075}
LID_SIDE, LID_PAST = 76, 40  # degrees to either side of straight ahead at most, and past the corner of the eye


def die(msg: str) -> None:
    raise SystemExit(f'add_face: {msg}')


# ───────────────────────────── glTF
def read(path: str):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    return json.loads(b[20:20 + n]), b[28 + n:]


DT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def array(j, blob, i):
    a = j['accessors'][i]
    v = j['bufferViews'][a['bufferView']]
    o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    w = WIDTH[a['type']]
    v = np.frombuffer(blob, DT[a['componentType']], a['count'] * w, o).reshape(-1, w).copy()
    return (v / np.float32(65535)).astype(np.float32) if a.get('normalized') else v


def write(path: str, j, blob: bytes) -> None:
    head = json.dumps(j, separators=(',', ':'), ensure_ascii=False).encode()
    head += b' ' * (-len(head) % 4)
    blob += b'\0' * (-len(blob) % 4)
    tmp = path + '.tmp'
    with open(tmp, 'wb') as fh:
        fh.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(blob)) + struct.pack('<I4s', len(head), b'JSON') + head
                 + struct.pack('<I4s', len(blob), b'BIN\0') + blob)
    os.replace(tmp, path)


# ───────────────────────────── the model's head, bent onto the body's
class Donor:
    def __init__(self, path: str, landmarks: str):
        if hashlib.sha256(open(path, 'rb').read()).hexdigest() != GNM_SHA256:
            die(f'{path} is not the pinned model ({GNM_URL})')
        z = np.load(path, allow_pickle=False)
        self.names = [str(x) for x in z['expression_names']]
        self.basis = z['expression_basis'].astype(float)
        self.rest = z['template_vertex_positions'].astype(float)
        eyes = z['vertex_groups'][[str(x) for x in z['vertex_group_names']].index('eyes')] > 0.5
        self.tris = z['triangles'][~eyes[z['triangles']].any(1)]
        rows = [[float(x) for x in line.split()] for line in open(landmarks) if line.strip()][:60]
        self.marks = [([int(i) for i in r[::2]], r[1::2]) for r in rows]

    def move(self, weights: dict) -> np.ndarray:
        d = np.zeros_like(self.rest)
        for k, a in weights.items():
            hit = [i for i, n in enumerate(self.names) if any(n == k + s for s in SIDES)]
            if not hit:
                die(f'the model has no movement {k!r}')
            for i in hit:
                d += a * self.basis[i]
        return d

    def points(self, v: np.ndarray) -> np.ndarray:
        return np.array([sum(v[i] * w for i, w in zip(ids, ws)) for ids, ws in self.marks])


def warp_fn(a: np.ndarray, b: np.ndarray):
    """Thin-plate map that takes the points a to b."""
    k = np.linalg.norm(a[:, None] - a[None], axis=2) + 1e-5 * np.eye(len(a))
    p = np.c_[np.ones(len(a)), a]
    w = np.linalg.solve(np.block([[k, p], [p.T, np.zeros((4, 4))]]), np.r_[b, np.zeros((4, 3))])

    def warp(q: np.ndarray) -> np.ndarray:
        return np.concatenate([np.c_[np.linalg.norm(s[:, None] - a[None], axis=2), np.ones(len(s)), s] @ w
                               for s in np.array_split(q, len(q) // 4000 + 1)])
    return warp


def ramp(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def fit_sphere(p: np.ndarray):
    s = np.linalg.lstsq(np.c_[2 * p, np.ones(len(p))], (p ** 2).sum(1), rcond=None)[0]
    return s[:3], math.sqrt(s[3] + s[:3] @ s[:3])


# ───────────────────────────── one body
def build(pos: np.ndarray, uv: np.ndarray, tri: np.ndarray, cfg: dict, donor: Donor, kind: str) -> dict:
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    n = len(pos)
    skin = BVHTree.FromPolygons(pos.tolist(), tri.tolist())

    def hit(x: float, y: float):
        h = skin.ray_cast(Vector((x, y, 2)), Vector((0, 0, -1)))
        if h[0] is None:
            die(f'no face at x {x:.3f} y {y:.3f}')
        return np.array(h[0]), h[2]

    # the eyeballs
    eyes, balls, lock = {}, [], np.zeros(n, bool)
    for side, e in cfg['eyes'].items():
        (cx, cy), (hx, hy) = e['at'], e['half']
        ring = np.array([hit(cx + hx * .8 * u * math.cos(a), cy + hy * .8 * u * math.sin(a))[0]
                         for u in (.2, .5, .8, 1) for a in np.linspace(0, math.tau, 16, endpoint=False)])
        if 'ball' in e:  # measured on the detailed version, or under a brow that covers half of it
            c, r = np.array(e['ball'][:3]), e['ball'][3]
            off = float(np.median(np.abs(np.linalg.norm(ring - c, axis=1) - r)))
        else:
            c, r = fit_sphere(ring)
            off = float(np.abs(np.linalg.norm(ring - c, axis=1) - r).max())
        if off > 0.0015:
            die(f'eye {side} is not round: {off * 1000:.1f} mm off a sphere')
        eyes[side] = (c, r)
        on = (((pos[:, 0] - cx) / hx) ** 2 + ((pos[:, 1] - cy) / hy) ** 2 < 1) & (np.abs(np.linalg.norm(pos - c, axis=1) - r) < .006)
        balls.append(np.where((((pos[:, 0] - cx) / hx) ** 2 + ((pos[:, 1] - cy) / hy) ** 2 < 1.35 ** 2) & (np.abs(np.linalg.norm(pos - c, axis=1) - r) < .02))[0])
        lock |= on

    # the model's head in the pose of this face, bent onto it
    base = donor.rest + donor.move(cfg['pose'])
    warp = warp_fn(donor.points(base), np.array([hit(x, y)[0] for x, y in cfg['landmarks']]))
    bent = warp(base)
    head = BVHTree.FromPolygons(bent.tolist(), donor.tris.tolist())
    near = np.where((pos[:, 1] > cfg['below']) & (pos[:, 2] > -.03))[0]
    found = [head.find_nearest(Vector(pos[i])) for i in near]
    q, dist = np.array([f[0] for f in found]), np.array([f[3] for f in found])
    ids = donor.tris[[f[2] for f in found]]
    a, b, c = (bent[ids[:, k]] for k in range(3))
    v0, v1, v2 = b - a, c - a, q - a
    dot = lambda s, t: (s * t).sum(1)  # noqa: E731
    d00, d01, d11, d20, d21 = dot(v0, v0), dot(v0, v1), dot(v1, v1), dot(v2, v0), dot(v2, v1)
    den = d00 * d11 - d01 ** 2 + 1e-18
    bv, bw = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
    bary = np.c_[1 - bv - bw, bv, bw]
    follow = (1 - ramp(.014, .035, dist)) * ramp(-.03, .03, pos[near, 2]) * ~lock[near]

    # vertices split at texture seams move as one
    _, weld = np.unique(np.round(pos, 5), axis=0, return_inverse=True)
    weld = weld.ravel()
    m = weld.max() + 1
    edge = weld[np.r_[tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]]
    count = np.bincount(edge.ravel(), minlength=m)[:, None]
    held = np.zeros(m, bool)
    held[weld] = lock

    def carry(weights: dict) -> np.ndarray:
        g = warp(base + donor.move(weights)) - bent
        d = np.zeros((n, 3))
        d[near] = (g[ids] * bary[:, :, None]).sum(1) * follow[:, None]
        s = np.zeros((m, 3))
        s[weld] = d
        for _ in range(4):
            t = np.zeros((m, 3))
            np.add.at(t, edge[:, 0], s[edge[:, 1]])
            np.add.at(t, edge[:, 1], s[edge[:, 0]])
            s = np.where(held[:, None], s, .5 * s + .5 * t / np.maximum(count, 1))
        return s[weld]

    strength = cfg.get('strength', 1)  # a face much larger than life moves as far as others, not as far for its size
    # a face sculpted with a grin or a scowl shows it in every mood unless a mood takes it back first (`calm`: how much of the pose, by mood)
    # `more`: what a mood needs on top on this face, where the sculpted mouth is too strong for the usual amount
    calm, more = cfg.get('calm', {}), cfg.get('more', {})
    def mix(k: str, w: dict) -> dict:
        out = {n: strength * a for n, a in w.items()}
        for n, a in cfg['pose'].items():
            if calm.get(k):
                out[n] = out.get(n, 0) - calm[k] * a
        for n, a in more.get(k, {}).items():
            out[n] = out.get(n, 0) + a
        return out
    shapes = {k: carry(mix(k, w)) for k, w in SHAPES.items()}

    # the lids: positions open, half way and shut
    nx, ny = LID_GRID[kind]
    px, py, pr = cfg['lidSkin']
    lid = {k: [] for k in ('open', 'half', 'shut', 'uv')}
    faces = []
    for side, (c, r) in eyes.items():
        reach = min(LID_SIDE, math.degrees(math.asin(min(1, cfg['eyes'][side]['half'][0] / r))) + LID_PAST)
        own = cfg.get('lids', {})  # what an eye of another build needs: where the lids meet, how deep they rest, how far both, or the upper one, stand off
        meet = own.get('meet', LID_MEET)
        edge_up = math.degrees(math.asin(min(1, cfg['eyes'][side]['half'][1] / r))) + own.get('rest', LID_REST[kind])
        stand = LID_GAP[kind] + own.get('off', 0)
        for over, lo, hi, turn in ((own.get('over', stand), meet - 2, edge_up + 8, edge_up - meet + 2), (stand, -edge_up - 8, meet + 2, -edge_up - meet - 2)):
            start = len(lid['shut'])
            for i in range(ny):
                el = lo + (hi - lo) * i / (ny - 1)
                for h in range(nx):
                    az = math.radians(reach * (2 * h / (nx - 1) - 1))
                    gap = over - (over - .985) * float(ramp(reach - 28, reach, abs(math.degrees(az))))
                    for key, t in (('shut', 0), ('half', .5), ('open', 1)):
                        e = math.radians(el + turn * t)
                        lid[key].append(c + r * gap * np.array([math.sin(az), math.cos(az) * math.sin(e), math.cos(az) * math.cos(e)]))
                    # a piece of the body's own skin
                    p, f = hit(px + pr * (2 * h / (nx - 1) - 1), py + .55 * pr * (2 * i / (ny - 1) - 1))  # as wide for its height as a lid
                    t3 = pos[tri[f]]
                    w = np.linalg.lstsq(np.r_[t3.T, np.ones((1, 3))], np.r_[p, 1], rcond=None)[0]
                    lid['uv'].append(w @ uv[tri[f]])
            for i in range(ny - 1):
                for h in range(nx - 1):
                    s = start + i * nx + h
                    faces += [(s, s + 1, s + nx + 1), (s, s + nx + 1, s + nx)]
    lid = {k: np.array(v) for k, v in lid.items()}
    if np.ptp(lid['uv'], axis=0).max() > .12:
        die('lidSkin crosses a texture seam; choose another patch')
    centre = np.repeat([eyes[s][0] for s in eyes for _ in range(2)], nx * ny, axis=0)
    return {'shapes': shapes, 'lid': lid, 'faces': np.array(faces), 'normal': (lid['shut'] - centre) / np.linalg.norm(lid['shut'] - centre, axis=1)[:, None],
            'moved': int((follow > .5).sum()), 'balls': balls}


def stiff_eyes(joints: np.ndarray, weights: np.ndarray, balls: list, lids: int, head: int) -> tuple:
    """An eye and its lids follow the same bones in the same shares. Where a head partly follows the neck the ball would else bend and slip out from
    under its lids. Changes the weights of the eyes in place; gives those of the `lids` new points."""
    bone, share = np.zeros((lids, 4), joints.dtype), np.zeros((lids, 4), np.float32)
    each = lids // len(balls)
    for e, own in enumerate(balls):
        full = np.zeros(max(int(joints.max()), head) + 1)
        for k in range(4):
            np.add.at(full, joints[own, k].astype(int), weights[own, k].astype(float))
        top = np.argsort(-full, kind='stable')[:4]
        w = full[top] / max(full.sum(), 1e-9)
        w[w < .01] = 0
        stiff = not len(own) or full[head] / full.sum() > .995
        if stiff:
            top, w = np.array([head, 0, 0, 0]), np.array([1., 0, 0, 0])
        else:
            top, w = np.where(w > 0, top, 0), w / w.sum()
            joints[own], weights[own] = top, w
        bone[e * each:(e + 1) * each], share[e * each:(e + 1) * each] = top, w
    return bone, share


def has_face(body: str) -> bool:
    return os.path.exists(os.path.join(HERE, 'faces', f'{body}.json'))


def load_donor(path: str) -> Donor:
    return Donor(path, os.path.join(HERE, 'faces', 'head_sparse_68.txt'))


def add(path: str, body: str, donor: Donor) -> dict:
    cfg = json.load(open(os.path.join(HERE, 'faces', f'{body}.json'), encoding='utf-8'))
    j, blob = read(path)
    if len(j['meshes']) != 1 or len(j['meshes'][0]['primitives']) != 1:
        die(f'{path}: expected one mesh with one material')
    mesh = j['meshes'][0]
    prim = mesh['primitives'][0]
    had = mesh.get('extras', {}).get('face')
    data = {k: array(j, blob, i) for k, i in prim['attributes'].items()}
    index = array(j, blob, prim['indices'])
    if had:  # take the old face off again
        data = {k: v[:had['vertices']] for k, v in data.items()}
        index = index[:had['indices']]
    n, tri = len(data['POSITION']), index.reshape(-1, 3)
    kind = 'low' if len(tri) < 12000 else 'high'
    f = build(data['POSITION'].astype(float), data['TEXCOORD_0'].astype(float), tri.astype(int), cfg, donor, kind)
    k = len(f['lid']['open'])
    joints = [j['nodes'][i]['name'] for i in j['skins'][0]['joints']]
    bone, full = stiff_eyes(data['JOINTS_0'], data['WEIGHTS_0'], f['balls'], k, joints.index('head'))
    data['POSITION'] = np.r_[data['POSITION'], f['lid']['open'].astype(np.float32)]
    data['NORMAL'] = np.r_[data['NORMAL'], f['normal'].astype(np.float32)]
    data['TEXCOORD_0'] = np.r_[data['TEXCOORD_0'], f['lid']['uv'].astype(np.float32)]
    data['JOINTS_0'], data['WEIGHTS_0'] = np.r_[data['JOINTS_0'], bone], np.r_[data['WEIGHTS_0'], full]
    index = np.r_[index, (f['faces'] + n).reshape(-1, 1).astype(index.dtype)]
    none = np.zeros((k, 3))
    # a point that moves less than nobody can see stays where it is (`still`, mm): loose hair beside a face is most of a file's weight
    still = cfg.get('still', {}).get(kind, 0) / 1000
    for d in f['shapes'].values():
        d[np.linalg.norm(d, axis=1) < still] = 0
    targets = {name: np.r_[d, none] for name, d in f['shapes'].items()}
    targets['blink'][n:] = f['lid']['shut'] - f['lid']['open']
    targets['lidArc'] = np.r_[np.zeros((n, 3)), f['lid']['half'] - (f['lid']['open'] + f['lid']['shut']) / 2]

    # write: images and the rest keep their bytes, the mesh is laid out anew
    own = {*prim['attributes'].values(), prim['indices']}
    drop_views = {j['accessors'][i]['bufferView'] for i in own}
    for t in prim.get('targets', []):
        s = j['accessors'][t['POSITION']]['sparse']
        drop_views |= {s['indices']['bufferView'], s['values']['bufferView']}
        own.add(t['POSITION'])
    out, views, accs, vmap, amap = bytearray(), [], [], {}, {}

    def view(raw: bytes, **extra) -> int:
        out.extend(b'\0' * (-len(out) % 4))
        views.append({'buffer': 0, 'byteLength': len(raw), 'byteOffset': len(out), **extra})
        out.extend(raw)
        return len(views) - 1

    def attr(a: np.ndarray, kind_: str, target: int, bounds: bool = False) -> int:
        comp = {v: k_ for k_, v in DT.items()}[a.dtype.type]
        acc = {'bufferView': view(a.tobytes(), target=target), 'componentType': comp, 'count': len(a), 'type': kind_}
        if bounds:
            acc.update(max=[float(x) for x in a.max(0)], min=[float(x) for x in a.min(0)])
        accs.append(acc)
        return len(accs) - 1

    types = {'POSITION': 'VEC3', 'NORMAL': 'VEC3', 'TEXCOORD_0': 'VEC2', 'JOINTS_0': 'VEC4', 'WEIGHTS_0': 'VEC4'}
    prim['attributes'] = {a: attr(v, types[a], 34962, a == 'POSITION') for a, v in data.items() if a != 'WEIGHTS_0' or kind not in cfg.get('pack', [])}
    if kind in cfg.get('pack', []):  # bone weights in 16 bits: half the bytes, a hundredth of a millimetre at most
        whole = np.round(data['WEIGHTS_0'] * 65535).astype(int)
        whole[np.arange(len(whole)), whole.argmax(1)] += 65535 - whole.sum(1)
        i = prim['attributes']['WEIGHTS_0'] = attr(whole.astype(np.uint16), 'VEC4', 34962)
        accs[i]['normalized'] = True
    prim['indices'] = attr(index, 'SCALAR', 34963)
    prim['targets'] = []
    for d in targets.values():
        d = d.astype(np.float32)
        at = np.where(np.abs(d).max(1) > 5e-5)[0]
        d[np.setdiff1d(np.arange(len(d)), at)] = 0
        accs.append({'componentType': 5126, 'count': len(d), 'type': 'VEC3', 'max': [float(x) for x in d.max(0)], 'min': [float(x) for x in d.min(0)],
                     'sparse': {'count': len(at), 'indices': {'bufferView': view(at.astype(np.uint16).tobytes()), 'componentType': 5123},
                                'values': {'bufferView': view(d[at].tobytes())}}})
        prim['targets'].append({'POSITION': len(accs) - 1})
    mesh['weights'] = [0] * len(targets)
    mesh['extras'] = {'targetNames': list(targets), 'face': {'version': VERSION, 'vertices': n, 'indices': 3 * len(tri), 'source': 'google/gnm-v4 openxr_head'}}
    for i, a in enumerate(j['accessors']):
        if i not in own:
            amap[i] = len(accs)
            accs.append(a)
    for i, v in enumerate(j['bufferViews']):
        if i not in drop_views:
            o = v.get('byteOffset', 0)
            vmap[i] = view(blob[o:o + v['byteLength']], **{x: y for x, y in v.items() if x not in ('buffer', 'byteLength', 'byteOffset')})
    for new in amap.values():
        accs[new]['bufferView'] = vmap[accs[new]['bufferView']]
    for im in j.get('images', []):
        im['bufferView'] = vmap[im['bufferView']]
    for s in j['skins']:
        s['inverseBindMatrices'] = amap[s['inverseBindMatrices']]
    j['accessors'], j['bufferViews'], j['buffers'] = accs, views, [{'byteLength': len(out)}]
    write(path, j, bytes(out))
    return {'file': os.path.basename(path), 'bytes': os.path.getsize(path), 'triangles': len(index) // 3, 'skin vertices that move': f['moved'],
            'deepest move mm': {t: round(float(np.linalg.norm(d[:n], axis=1).max()) * 1000, 1) for t, d in targets.items()}}


def stamp(manifest: str, paths: list) -> None:
    """Bring the size, hash and triangle count of the changed files in a manifest up to date."""
    man = json.load(open(manifest, encoding='utf-8'))
    root = os.path.dirname(os.path.abspath(manifest))
    ours = {os.path.abspath(p) for p in paths}
    for b in man['bodies']:
        for part in (b, b.get('high', {})):
            f = os.path.abspath(os.path.join(root, part.get('file', '?')))
            if f not in ours:
                continue
            raw = open(f, 'rb').read()
            j, _ = read(f)
            part.update(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
                        triangles=j['accessors'][j['meshes'][0]['primitives'][0]['indices']]['count'] // 3)
    man['totalBytes'] = sum(b['bytes'] for b in man['bodies'])
    man['highBytes'] = sum(b['high']['bytes'] for b in man['bodies'] if 'high' in b)
    with open(manifest + '.tmp', 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(man, fh, indent=2)
        fh.write('\n')
    os.replace(manifest + '.tmp', manifest)


def main(argv: list) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--gnm', required=True, help='gnm_openxr_head.npz')
    ap.add_argument('--manifest', help='manifest whose entries for these files are brought up to date')
    ap.add_argument('glb', nargs='+')
    a = ap.parse_args(argv)
    donor = load_donor(a.gnm)
    for p in a.glb:
        body = os.path.splitext(os.path.basename(p))[0].removesuffix('_high').removesuffix('_low')
        print(json.dumps(add(p, body, donor)))
    if a.manifest:
        stamp(a.manifest, a.glb)
    return 0


if __name__ == '__main__':
    args = sys.argv
    sys.exit(main(args[args.index('--') + 1:] if '--' in args else args[1:]))
