"""Repair paint flaws of a generated body: a spot that has the wrong colour takes the colour of another spot of the same body.

A generator often paints one panel of a cap in another cloth, or leaves pink ears on grey-green skin. Each repair is one
entry of a JSON list (prep_source.py --touch <file>), places in metres on the prepared body (feet on z = 0, front -Y, his
left +X), so it stays readable and can be redone from the untouched master:

    {"at": [x, y, z], "size": [rx, ry, rz], "like": [x, y, z], "like_size": [rx, ry, rz], "keep": "grain" | "shade", "mirror": true}

`keep: grain` takes the other spot's colour and leaves only the fine structure of the cloth; `keep: shade` changes the hue
and leaves light and dark as painted. `mirror` repeats the entry on the other side. Nothing outside the spots changes.
"""
from __future__ import annotations

import json

import numpy as np

SOFT = 0.75          # inside this share of the spot the repair is full; it fades out towards the edge
GRAIN = 9            # texels: structure finer than this is grain, everything wider is colour


def _texels(me, uv, size, centre, radii):
    """Texture cells of the skin inside a box with round corners -> (rows, cols, weight). Two cells beyond each triangle
    belong to it: they are what a smaller mip level mixes in at a seam."""
    w, h = size
    c, r = np.array(centre, float), np.array(radii, float)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    tri = np.empty(len(me.loop_triangles) * 3, np.int64)
    loops = np.empty_like(tri)
    me.loop_triangles.foreach_get('vertices', tri)
    me.loop_triangles.foreach_get('loops', loops)
    p = co.reshape(-1, 3)[tri.reshape(-1, 3)]
    t = uv[loops.reshape(-1, 3)] * (w, h) - 0.5
    near = (((p - c) / r) ** 4).sum(-1).min(1) < 1.7
    best = {}
    for q, a in zip(p[near], t[near]):
        lo, hi = np.floor(a.min(0)).astype(int) - 2, np.ceil(a.max(0)).astype(int) + 2
        x, y = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], w - 1) + 1), np.arange(max(lo[1], 0), min(hi[1], h - 1) + 1))
        if not x.size:
            continue
        e1, e2 = a[1] - a[0], a[2] - a[0]
        det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9:
            continue
        dx, dy = x - a[0][0], y - a[0][1]
        u, v = (dx * e2[1] - dy * e2[0]) / det, (dy * e1[0] - dx * e1[1]) / det
        slack = 2 * max(np.linalg.norm(e1), np.linalg.norm(e2), np.linalg.norm(e2 - e1)) / abs(det)
        out = np.maximum.reduce([-u, -v, u + v - 1])
        ok = out < slack
        at = q[0] + u[ok][:, None] * (q[1] - q[0]) + v[ok][:, None] * (q[2] - q[0])
        d = (((at - c) / r) ** 4).sum(1) ** 0.25
        k = np.clip((1 - d) / (1 - SOFT), 0, 1)
        k = k * k * (3 - 2 * k)
        for i, j, f, o in zip(y[ok], x[ok], k, out[ok]):
            if f > 0 and (o <= 0 or (i, j) not in best):
                best[(i, j)] = f
    if not best:
        raise SystemExit(f'PREP-ERROR: no skin at {list(centre)} (size {list(radii)})')
    ij = np.array(list(best))
    return ij[:, 0], ij[:, 1], np.array(list(best.values()))


def _blur(a, mask, n):
    """Mean of the masked cells within n cells, by running sums."""
    def box(x):
        x = np.pad(x, ((n + 1, n), (n + 1, n)) + ((0, 0),) * (x.ndim - 2)).cumsum(0).cumsum(1)
        s = 2 * n + 1
        return x[s:, s:] - x[:-s, s:] - x[s:, :-s] + x[:-s, :-s]
    return box(a * mask[..., None]) / np.maximum(box(mask), 1e-6)[..., None]


def touch_up(ob, image, path: str) -> list:
    with open(path, 'r', encoding='utf-8') as fh:
        spots = json.load(fh)
    me = ob.data
    me.calc_loop_triangles()
    uv = np.empty(len(me.loops) * 2)
    me.uv_layers.active.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    w, h = image.size
    px = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    was = px[..., :3].copy()
    done = []
    flip = lambda v: [-v[0], v[1], v[2]]
    for s in spots:
        for side in ((lambda v: v), flip)[:2 if s.get('mirror') else 1]:
            y, x, k = _texels(me, uv, (w, h), side(s['at']), s['size'])
            ly, lx, _ = _texels(me, uv, (w, h), side(s['like']), s['like_size'])
            like = was[ly, lx].mean(0)
            y0, x0 = max(y.min() - GRAIN, 0), max(x.min() - GRAIN, 0)
            part = np.zeros((y.max() + GRAIN + 1 - y0, x.max() + GRAIN + 1 - x0, 3))
            mask = np.zeros(part.shape[:2])
            part[y - y0, x - x0] = was[y, x]
            mask[y - y0, x - x0] = 1
            wide = _blur(part, mask, GRAIN)[y - y0, x - x0]
            old = was[y, x]
            if s.get('keep') == 'shade':
                light = old @ (0.299, 0.587, 0.114) / max(float(like @ (0.299, 0.587, 0.114)), 1e-3)
                new = like * light[:, None]
            else:
                new = like + (old - wide) * 0.5
            px[y, x, :3] = np.clip(px[y, x, :3] * (1 - k[:, None]) + new * k[:, None], 0, 1)
            done.append({'at': [round(c, 3) for c in side(s['at'])], 'texels': int(len(y)),
                         'from': [round(float(c) * 255) for c in old.mean(0)], 'to': [round(float(c) * 255) for c in like]})
    image.pixels.foreach_set(px.ravel())
    image.update()
    image.pack()
    return done
