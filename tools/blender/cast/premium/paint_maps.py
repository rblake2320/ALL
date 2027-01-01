"""Colour areas and "how rotten" layers of a body that the player can recolour (after build_premium.py; needs numpy and Pillow).

    python tools/blender/cast/premium/paint_maps.py --id starter [--rotten] [--dry-wounds] --assets public/assets

Writes next to the body's files, for its detailed and its light version:
  paint/<id>_<detail>_areas.webp   red skin, green hair, blue top          paint/<id>_<detail>_areas2.webp   red bottom, green shoes, blue: take the top's plain colour
  paint/<id>_<detail>_rot<1..3>.webp   stitched, bitten, rotten: what is drawn over the skin
and enters them as `paint` in manifest.cast.json with each area's usual colour (linear), from which the game works out a new one
(src/render/characters/paint.ts). A pixel's area follows from where it lies on the body and what colour it has. Nothing is random.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

AREAS = ('skin', 'hair', 'top', 'bottom', 'shoes')
SIZE = {'high': 1024, 'low': 512}


def read_areas(f: str, dry: bool) -> dict:
    """Places, colours and areas of every pixel of the body's picture."""
    b = open(f, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); d = b[28 + n:]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
        t = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: 'u1', 5122: '<i2', 5120: 'i1'}[a['componentType']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); s = v.get('byteStride') or np.dtype(t).itemsize * k
        r = np.stack([np.frombuffer(d, t, k, o + s * q) for q in range(a['count'])]).astype(float)
        if a.get('normalized'): r /= {5123: 65535, 5121: 255, 5122: 32767, 5120: 127}[a['componentType']]
        return r
    p = j['meshes'][0]['primitives'][0]; P = acc(p['attributes']['POSITION']); UV = acc(p['attributes']['TEXCOORD_0']); T = acc(p['indices']).astype(int).reshape(-1, 3)
    m = j['materials'][p['material']]; bi = m['pbrMetallicRoughness']['baseColorTexture']['index']; im = j['images'][j['textures'][bi]['source']]; v = j['bufferViews'][im['bufferView']]
    img = Image.open(io.BytesIO(d[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])).convert('RGB'); W, H = img.size
    C = np.asarray(img).astype(float) / 255
    X = np.full((H, W, 3), np.nan)
    for t in T:  # where on the body every pixel lies
        q = UV[t] * [W, H]; x0, y0 = np.floor(q.min(0) - 1).astype(int); x1, y1 = np.ceil(q.max(0) + 1).astype(int)
        xs, ys = np.meshgrid(np.arange(max(x0, 0), min(x1, W)), np.arange(max(y0, 0), min(y1, H)))
        if xs.size == 0: continue
        a, e1, e2 = q[0], q[1] - q[0], q[2] - q[0]; det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9: continue
        dx, dy = xs + .5 - a[0], ys + .5 - a[1]; u = (dx * e2[1] - dy * e2[0]) / det; w = (e1[0] * dy - e1[1] * dx) / det
        ok = (u > -.3) & (w > -.3) & (u + w < 1.3)
        X[ys[ok], xs[ok]] = P[t[0]] + u[ok, None] * (P[t[1]] - P[t[0]]) + w[ok, None] * (P[t[2]] - P[t[0]])
    on = ~np.isnan(X[..., 0]); y = np.nan_to_num(X[..., 1]); z = np.nan_to_num(X[..., 2]); ax = np.abs(np.nan_to_num(X[..., 0]))
    mx, mn = C.max(-1), C.min(-1); sat = (mx - mn) / np.maximum(mx, 1e-3); r, g, bl = C[..., 0], C[..., 1], C[..., 2]
    top = P[:, 1].max()
    head = y > top - .31
    purple = (bl > g * 1.12) & (r > g * 1.05)
    R = np.zeros((H, W), np.uint8)  # 0 leave, 1 skin, 2 hair, 3 shirt, 4 trousers, 5 shoes
    R[on] = 1
    light = (mx > .46) & (g > bl * 1.03)
    body = on & ~head
    R[body & ~light & (bl > r)] = 4
    R[body & ~light & (y < .30)] = np.where(bl >= r * 1.02, 4, 5)[body & ~light & (y < .30)]
    R[body & (y < .115)] = 5
    R[body & purple & (y > .6)] = 3
    dark = mx < .30
    R[on & head & dark] = 2
    eyes = on & head & (z > .05) & (np.abs(y - (top - .185)) < .03) & (ax < .065)
    R[eyes & (R == 2)] = 0
    ball = on & head & (z > .04) & (np.abs(y - (top - .185)) < .022) & (ax > .012) & (ax < .062) & (((r > g * 1.07) & (mx > .42)) | (mn > .74))
    ball = np.asarray(Image.fromarray((ball * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0
    S = Image.fromarray(R).filter(ImageFilter.ModeFilter(11)); R = np.asarray(S).copy()
    ring = on & head & (z > .03) & (y < top - .158) & (ax < .075)
    R[ring & (R == 2)] = 1
    grow = np.asarray(Image.fromarray(((R == 2) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(15 if W > 1500 else 9))) > 0
    R[grow & head & on & ~ring & (mx < .5) & (R != 2)] = 2
    R[ball] = 0
    # the rim of the collar that the sculpt left in the colour of skin: a thin strip with cloth on both sides of it
    def wider(a, n): return np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(n))) > 0
    near = 17 if W > 1500 else 9
    pale = on & (R == 1) & (y > top - .47) & (y < top - .31) & ~wider(~(wider(R == 3, near) | ~on), near)
    R[pale] = 3

    if dry:  # dried wounds and the cloth's torn edges keep their own colour
        wound = on & (R == 1) & ~head & (r > g * 1.02)
        wound = np.asarray(Image.fromarray((wound * 255).astype(np.uint8)).filter(ImageFilter.ModeFilter(9))) > 0
        R[wound] = 0
    lin = np.where(C <= .04045, C / 12.92, ((C + .055) / 1.055) ** 2.4)
    return dict(locals())


def rotten_layers(g: dict) -> list:
    """What is drawn over the skin, stage by stage: each holds the one before."""
    X, R, P, UV, T, W, H = [g[k] for k in ('X', 'R', 'P', 'UV', 'T', 'W', 'H')]
    VN = g['acc'](g['p']['attributes']['NORMAL'])
    N = np.zeros((H, W, 3))
    for t in T:
        q = UV[t] * [W, H]; x0, y0 = np.floor(q.min(0) - 2).astype(int); x1, y1 = np.ceil(q.max(0) + 2).astype(int)
        N[max(y0, 0):y1, max(x0, 0):x1][np.isnan(X[max(y0, 0):y1, max(x0, 0):x1, 0]) == False] += 0
        c = q.mean(0).astype(int)
    # a normal per pixel from the places themselves would be noisy: take the nearest triangle's
    xs, ys = np.meshgrid(np.arange(W), np.arange(H))
    for t in T:
        q = UV[t] * [W, H]; x0, y0 = np.floor(q.min(0) - 1).astype(int); x1, y1 = np.ceil(q.max(0) + 1).astype(int)
        a, e1, e2 = q[0], q[1] - q[0], q[2] - q[0]; det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9: continue
        sx, sy = xs[max(y0, 0):y1, max(x0, 0):x1], ys[max(y0, 0):y1, max(x0, 0):x1]
        dx, dy = sx + .5 - a[0], sy + .5 - a[1]; u = (dx * e2[1] - dy * e2[0]) / det; w = (e1[0] * dy - e1[1] * dx) / det
        ok = (u > -.3) & (w > -.3) & (u + w < 1.3)
        N[sy[ok], sx[ok]] = VN[t].mean(0)
    N /= np.maximum(np.linalg.norm(N, axis=-1, keepdims=True), 1e-6)
    skin = (R == 1)
    rng = np.random.default_rng(7)
    def noise(scale, seed):
        """Smooth noise in body space, so that it does not break at a seam."""
        r = np.random.default_rng(seed); v = np.zeros((H, W)); Y = np.nan_to_num(X)
        for k in range(4):
            for _ in range(5):
                d = r.normal(size=3); d /= np.linalg.norm(d); v += np.sin((Y @ d) * 2 * np.pi * (2 ** k) / scale + r.uniform(0, 7)) / (2 ** k)
        return v / 6
    def spot(side, y, n, lo=0.0, hi=9, back=False):
        """The pixel of skin at this height that faces n the most."""
        n = np.array(n, float) / np.linalg.norm(n); k = skin & (np.abs(X[..., 1] - y) < .012) & (X[..., 0] * side > lo) & (X[..., 0] * side < hi)
        s = np.where(k, N @ n, -9); i = np.unravel_index(s.argmax(), s.shape); assert s[i] > -9, (side, y, n)
        return X[i], N[i]
    def frame(c, n, turn=0.0, where=None, far=.14):
        up = np.array([0, 1, 0]) if abs(n[1]) < .9 else np.array([0, 0, 1]); a = np.cross(up, n); a /= np.linalg.norm(a); b = np.cross(n, a)
        ca, sa = np.cos(turn), np.sin(turn); a, b = ca * a + sa * b, -sa * a + ca * b
        d = np.nan_to_num(X - c, nan=9.); near = (np.linalg.norm(d, axis=-1) < far) & (N @ n > .05) & (skin if where is None else where)
        return d @ a, d @ b, near
    class Layer:
        def __init__(s): s.c = np.zeros((H, W, 3)); s.a = np.zeros((H, W))
        def put(s, col, al):
            al = np.clip(al, 0, 1); na = al + s.a * (1 - al); s.c = np.where(na[..., None] > 1e-4, (np.array(col) * al[..., None] + s.c * (s.a * (1 - al))[..., None]) / np.maximum(na, 1e-4)[..., None], s.c); s.a = na
        def copy(s): r = Layer(); r.c, r.a = s.c.copy(), s.a.copy(); return r
    soft = lambda d, r, e: np.clip((r - d) / e, 0, 1)
    def stitches(L, c, n, turn, length, k=7):
        u, v, near = frame(c, n, turn); v = v + .004 * np.sin(u * 90)
        L.put([.30, .17, .19], near * soft(np.abs(v), .0045, .004) * (np.abs(u) < length / 2) * .55)
        L.put([.10, .06, .07], near * soft(np.abs(v), .0014, .0012) * (np.abs(u) < length / 2))
        for i in range(k):
            x = (i + .5) / k * length - length / 2; L.put([.07, .05, .05], near * soft(np.abs(u - x + v * .25), .0013, .0011) * (np.abs(v) < .010))
            L.put([.82, .80, .70], near * soft(np.abs(u - x + v * .25 - .0011), .0005, .0009) * (np.abs(v) < .009) * .35)
    def bite(L, c, n, turn, r=.034, deep=False):
        """Two jaws: an upper and a lower row of teeth with a gap at the corners of the mouth, on a bruise."""
        u, v, near = frame(c, n, turn); nz = noise(.03, 3); q = np.hypot(u, v * 1.3) + nz * .006
        L.put([.34, .17, .36], near * soft(q, r * 1.7, r * .9) * .62)
        L.put([.45, .47, .16], near * soft(np.abs(q - r * 1.65), .007, .007) * .35)
        if deep:
            L.put([.42, .13, .13], near * soft(q, r * .95, .007) * .85); L.put([.20, .05, .07], near * soft(q + noise(.014, 5) * .008, r * .62, .010) * .9)
        for half in (0, 1):
            for k in range(8):
                t = half * np.pi + np.pi * (.15 + .7 * k / 7); cx, cy = np.cos(t) * r, np.sin(t) * r / 1.3 * 1.05
                ca, sa = np.cos(t), np.sin(t); du, dv = (u - cx), (v - cy); along, out = -du * sa + dv * ca, du * ca + dv * sa
                big = 1.35 if k in (1, 6) else 1.0
                d = np.hypot(along / (.0036 * big), out / (.0058 * big))
                L.put([.50, .18, .18], near * soft(d, 1.75, .7) * .7); L.put([.15, .05, .07], near * soft(d, 1.0, .35))
                L.put([.86, .62, .55], near * soft(np.hypot(along / .002, (out - .0062 * big) / .0012), 1, .8) * .4)
    def torn(L, c, n, turn, a, b, seed, cloth=False):
        """Skin (or a shirt) ripped open over raw muscle: a ragged curled edge, strands that run along the wound, deep between them."""
        region = (R == 3) if cloth else skin
        u, v, near = frame(c, n, turn, region, max(a, b) * 2.2)
        edge = np.hypot(u / a, v / b) + noise(.045, seed) * .55 + noise(.016, seed + 1) * .22
        hole = near * soft(edge, 1.0, .05)
        if cloth:
            L.put([.10, .07, .12], near * soft(edge, 1.16, .10) * .75)
            for k in range(26):
                r = np.random.default_rng(seed * 97 + k); t = r.uniform(0, 7); x0, y0 = np.cos(t) * a, np.sin(t) * b; q = np.hypot(u - x0, (v - y0)); w = np.abs((u - x0) * np.sin(t) - (v - y0) * np.cos(t))
                L.put([.55, .48, .58], near * soft(w, .0007, .0007) * soft(q, .012, .004) * .6)
        else:
            L.put([.40, .22, .34], near * soft(edge, 1.75, .6) * .6); L.put([.30, .33, .14], near * soft(np.abs(edge - 1.6), .12, .12) * .4)
            L.put([.78, .66, .52], near * soft(np.abs(edge - 1.06), .055, .04) * .95)   # the curled lip of skin
        fib = np.sin(v * 2 * np.pi / .0062 + noise(.05, seed + 2) * 5.0 + np.sin(u * 60) * .5); fine = np.sin(v * 2 * np.pi / .0023 + noise(.03, seed + 3) * 6)
        tone = np.clip(.5 + .38 * fib + .14 * fine, 0, 1)[..., None]
        col = np.array([.26, .035, .045]) * (1 - tone) + np.array([.68, .17, .15]) * tone
        fat = np.clip(noise(.022, seed + 4) * 2.6 - 1.1, 0, 1)[..., None]; col = col * (1 - fat * .75) + np.array([.86, .62, .42]) * fat * .75
        L.put(col, hole); L.put([.10, .015, .03], hole * soft(np.abs(edge - .93), .07, .06) * .8)      # shadow under the lip
        L.put([.95, .62, .58], hole * np.clip(fib * 1.6 - 1.15, 0, 1) * np.clip(noise(.02, seed + 5) + .3, 0, 1) * .55)   # wet light on the strands
    def scratches(L, c, n, turn, length=.06, k=3):
        u, v, near = frame(c, n, turn)
        for i in range(k):
            w = v - (i - (k - 1) / 2) * .0085 - .02 * (u * 8) ** 2 * .1; f = near * (np.abs(u - .004 * i) < length / 2 * (1 - .12 * abs(i - 1)))
            taper = np.clip(1 - np.abs(u) / (length / 2), 0, 1) ** .5
            L.put([.45, .19, .18], f * soft(np.abs(w), .0032 * taper, .002) * .7); L.put([.20, .07, .08], f * soft(np.abs(w), .0013 * taper, .001))
    def rot(L, c, n, r, seed):
        u, v, near = frame(c, n); d = np.hypot(u, v) + noise(.05, seed) * .016
        L.put([.33, .36, .16], near * soft(d, r * 1.35, r * .6) * .6); L.put([.24, .17, .14], near * soft(d, r, r * .35) * .8)
        L.put([.11, .07, .08], near * soft(d + noise(.018, seed + 1) * .012, r * .55, r * .2) * .9)
        L.put([.55, .33, .28], near * soft(np.abs(d - r * .62), .0022, .002) * .5)
    top = P[:, 1].max()
    S1 = Layer()
    stitches(S1, *spot(1, 1.02, [1, 0, .6], .2), 1.35, .075); stitches(S1, *spot(-1, 1.12, [-1, 0, .5], .2), .2, .06, 6)
    stitches(S1, *spot(-1, top - .225, [-.55, 0, 1], .02, .09), .9, .05, 6); stitches(S1, *spot(1, top - .335, [.4, 0, 1], 0, .1), .1, .07, 7)
    S2 = S1.copy()
    bite(S2, *spot(-1, .98, [-1, 0, .7], .2), .5, .036); bite(S2, *spot(1, 1.15, [1, 0, .6], .2), 1.1, .038); bite(S2, *spot(-1, top - .335, [-.8, 0, .7], .02, .12), .3, .030)
    scratches(S2, *spot(1, top - .215, [.7, 0, 1], .02, .09), .9, .05)
    S3 = S2.copy()
    _all = skin * 1.0
    S3.put([.34, .40, .20], _all * np.clip(noise(.20, 51) * 1.5 + .12, 0, 1) * .62); S3.put([.33, .20, .34], _all * np.clip(noise(.13, 61) * 1.8 - .28, 0, 1) * .6); S3.put([.20, .15, .12], _all * np.clip(noise(.07, 71) * 2.4 - .8, 0, 1) * .75)
    rot(S3, *spot(1, top - .245, [.9, 0, .6], .03, .1), .030, 11); rot(S3, *spot(-1, 1.16, [-.6, 0, 1], .2), .040, 21); rot(S3, *spot(1, .93, [1, 0, .5], .2), .040, 31); rot(S3, *spot(-1, top - .10, [-.5, 0, 1], .01, .09), .024, 41); rot(S3, *spot(-1, .80, [-1, 0, .3], .2), .030, 81)
    bite(S3, *spot(-1, .98, [-1, 0, .7], .2), .5, .036, True); bite(S3, *spot(1, 1.15, [1, 0, .6], .2), 1.1, .038, True); bite(S3, *spot(-1, top - .335, [-.8, 0, .7], .02, .12), .3, .030, True)
    stitches(S3, *spot(1, 1.02, [1, 0, .6], .2), 1.35, .075); stitches(S3, *spot(-1, top - .225, [-.55, 0, 1], .02, .09), .9, .05, 6)

    return [S1, S2, S3]


def save(px: np.ndarray, size: int, path: Path) -> dict:
    im = Image.fromarray((np.clip(px, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA' if px.shape[2] == 4 else 'RGB').resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=88, method=6, exact=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(buf.getvalue())
    return {'bytes': len(buf.getvalue()), 'sha256': hashlib.sha256(buf.getvalue()).hexdigest()}


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--id', required=True)
    ap.add_argument('--assets', default='public/assets')
    ap.add_argument('--rotten', action='store_true')
    ap.add_argument('--dry-wounds', action='store_true')
    a = ap.parse_args(argv)
    root = Path(a.assets)
    man = json.loads((root / 'manifest.cast.json').read_text('utf-8'))
    entry = next(b for b in man['bodies'] if b['id'] == a.id)
    for detail, e in (('low', entry), ('high', entry['high'])):
        g = read_areas(str(root / e['file']), a.dry_wounds)
        R, lin, pale, size = g['R'], g['lin'], g['pale'], SIZE[detail]
        soft = lambda m: np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))) / 255
        w = [soft(R == k) for k in range(1, 6)]
        files = {'areas': np.dstack(w[:3]), 'areas2': np.dstack([w[3], w[4], soft(pale)])}
        if a.rotten:
            for i, s in enumerate(rotten_layers(g), 1):
                col = np.where(s.a[..., None] > .003, s.c, np.array([.3, .2, .2]))
                files[f'rot{i}'] = np.dstack([col, s.a])
        paint = {'usual': [[round(float(x), 5) for x in np.median(lin[R == k], 0)] for k in range(1, 6)], 'files': {}}
        for name, px in files.items():
            rel = f'models/characters/cast/paint/{a.id}_{detail}_{name}.webp'
            paint['files'][name] = {'file': rel, **save(px, size, root / rel)}
        e['paint'] = paint
        print(json.dumps({'id': a.id, 'detail': detail, 'bytes': sum(f['bytes'] for f in paint['files'].values()), 'share': [round(float((R == k).mean()), 3) for k in range(6)]}))
    (root / 'manifest.cast.json').write_text(json.dumps(man, indent=2, ensure_ascii=False) + '\n', 'utf-8', newline='\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
