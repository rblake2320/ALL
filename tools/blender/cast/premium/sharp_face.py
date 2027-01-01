"""Put a sharp portrait on the face of a prepared body (between prep_source.py and build_premium.py).

    python tools/blender/cast/premium/sharp_face.py --id starter --portrait <picture.png> <prepared.glb> [...]      (numpy and Pillow)

A generator paints a whole body on one picture, so an eye gets a few dozen pixels. The portrait shows the same face straight from the front.
`portraits/<id>.json` names the same places on both: `face` in metres on the prepared body (x to his left, y up), `portrait` in thousandths
of the picture. The portrait is bent onto the face through these places. Skin takes only its fine detail, the large-scale colour stays as it
was, so that the face goes on matching the neck and can still be recoloured; eyes, brows and the mouth (`direct`) take its colour as well.
`skip` leaves places out that only the portrait has. Nothing here is random.
"""
from __future__ import annotations

import argparse
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
TYPES = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: 'u1'}


def read(path: str):
    b = Path(path).read_bytes()
    n = struct.unpack('<I', b[12:16])[0]
    return json.loads(b[20:20 + n]), bytearray(b[28 + n:])


def write(path: str, j: dict, d: bytes) -> None:
    j['buffers'] = [{'byteLength': len(d)}]
    t = json.dumps(j, separators=(',', ':')).encode()
    t += b' ' * (-len(t) % 4)
    d = bytes(d) + b'\0' * (-len(d) % 4)
    Path(path).write_bytes(struct.pack('<III', 0x46546C67, 2, 28 + len(t) + len(d)) + struct.pack('<II', len(t), 0x4E4F534A) + t
                           + struct.pack('<II', len(d), 0x004E4942) + d)


def array(j: dict, d: bytes, i: int) -> np.ndarray:
    a = j['accessors'][i]
    v = j['bufferViews'][a['bufferView']]
    k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    t = np.dtype(TYPES[a['componentType']])
    at, step = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride') or t.itemsize * k
    return np.stack([np.frombuffer(d, t, k, at + step * q) for q in range(a['count'])]).astype(float)


def spline(src: np.ndarray, dst: np.ndarray):
    """A smooth bend that takes every `src` place to its `dst` place (thin plate spline)."""
    def u(r2):
        return r2 * np.log(np.maximum(r2, 1e-12))
    n = len(src)
    k = u(((src[:, None] - src[None]) ** 2).sum(-1)) + np.eye(n) * 1e-7
    p = np.c_[np.ones(n), src]
    w = np.linalg.solve(np.block([[k, p], [p.T, np.zeros((3, 3))]]), np.r_[dst, np.zeros((3, 2))])
    return lambda q: u(((q[:, None] - src[None]) ** 2).sum(-1)) @ w[:n] + np.c_[np.ones(len(q)), q] @ w[n:]


def blurred(img: np.ndarray, radius: float) -> np.ndarray:
    return np.asarray(Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(float(radius)))).astype(np.float32)


def sample(img: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = img.shape[:2]
    x, y = np.clip(x - .5, 0, w - 1.001), np.clip(y - .5, 0, h - 1.001)
    i, k = x.astype(int), y.astype(int)
    fx, fy = (x - i)[:, None], (y - k)[:, None]
    return (img[k, i] * (1 - fx) + img[k, i + 1] * fx) * (1 - fy) + (img[k + 1, i] * (1 - fx) + img[k + 1, i + 1] * fx) * fy


def inside(q: np.ndarray, spots, soft: float = .35) -> np.ndarray:
    """1 inside the ellipses [x, y, rx, ry], fading to 0 past their edge."""
    m = np.zeros(len(q))
    for x, y, rx, ry in spots:
        m = np.maximum(m, np.clip((1 + soft - np.hypot((q[:, 0] - x) / rx, (q[:, 1] - y) / ry)) / soft, 0, 1))
    return m


def sharpen(path: str, cfg: dict, portrait: Image.Image) -> None:
    j, d = read(path)
    prim = j['meshes'][0]['primitives'][0]
    pos, nor, uv = (array(j, d, prim['attributes'][k]) for k in ('POSITION', 'NORMAL', 'TEXCOORD_0'))
    tri = array(j, d, prim['indices']).astype(int).reshape(-1, 3)
    mat = j['materials'][prim['material']]['pbrMetallicRoughness']
    img = j['images'][j['textures'][mat['baseColorTexture']['index']]['source']]
    view = j['bufferViews'][img['bufferView']]
    at = view.get('byteOffset', 0)
    base = Image.open(io.BytesIO(bytes(d[at:at + view['byteLength']]))).convert('RGB')
    w, h = base.size
    px = np.asarray(base).astype(np.float32)
    face, ref = np.array(cfg['face'], float), np.array(cfg['portrait'], float)
    bend = spline(face * 10, ref)                                    # decimetres: numbers near 1 keep the spline well behaved
    pw, ph = portrait.size
    sharp = np.asarray(portrait).astype(np.float32)
    # how many portrait pixels a pixel of the body's picture covers: shrink first, or fine detail turns to noise
    lo, hi = face.min(0) - .012, face.max(0) + .012
    top = cfg.get('top', hi[1])
    near = (pos[tri][..., 0].max(1) > lo[0]) & (pos[tri][..., 0].min(1) < hi[0]) & (pos[tri][..., 1].max(1) > lo[1]) & (pos[tri][..., 1].min(1) < top) & (nor[tri][..., 2].mean(1) > .1)
    t3, t2 = pos[tri[near]], uv[tri[near]] * [w, h]
    area = np.linalg.norm(np.cross(t3[:, 1] - t3[:, 0], t3[:, 2] - t3[:, 0]), axis=1).sum()
    e, f = t2[:, 1] - t2[:, 0], t2[:, 2] - t2[:, 0]
    per_m = np.sqrt(np.abs(e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]).sum() / area)
    a, b = bend(np.array([[0, face[:, 1].mean()], [.02, face[:, 1].mean()]]) * 10) / 1000 * pw
    ratio = np.linalg.norm(b - a) / .02 / per_m
    if ratio > 1.3:
        sharp = blurred(sharp, ratio * .42)
    out, weight = px.copy(), np.zeros((h, w), np.float32)

    def texels():
        """Every pixel of the body's picture on the face: where it is in the picture, and on the face from the front."""
        for n in np.flatnonzero(near):
            q, p, m = uv[tri[n]] * [w, h], pos[tri[n]], nor[tri[n]]
            x0, y0 = np.floor(q.min(0) - 2).astype(int)
            x1, y1 = np.ceil(q.max(0) + 2).astype(int)
            gx, gy = np.meshgrid(np.arange(max(x0, 0), min(x1, w)), np.arange(max(y0, 0), min(y1, h)))
            a, e1, e2 = q[0], q[1] - q[0], q[2] - q[0]
            det = e1[0] * e2[1] - e1[1] * e2[0]
            if gx.size == 0 or abs(det) < 1e-9:
                continue
            dx, dy = gx + .5 - a[0], gy + .5 - a[1]
            u, v = (dx * e2[1] - dy * e2[0]) / det, (e1[0] * dy - e1[1] * dx) / det
            slack = 1.6 / np.sqrt(abs(det))
            ok = (u > -slack) & (v > -slack) & (u + v < 1 + slack)
            if ok.any():
                k = np.c_[1 - u[ok] - v[ok], u[ok], v[ok]]
                yield gx[ok], gy[ok], (k @ p)[:, :2], (k @ m)[:, 2]

    # the large-scale colour of both pictures, seen from the front in millimetres: on the body's own picture neighbours lie far apart
    mm = 1000
    gw, gh = int((hi[0] - lo[0]) * mm) + 1, int((hi[1] - lo[1]) * mm) + 1
    total, count = np.zeros((gh, gw, 3)), np.zeros((gh, gw))

    def cell(place):
        return np.clip(((place[:, 0] - lo[0]) * mm).astype(int), 0, gw - 1), np.clip(((place[:, 1] - lo[1]) * mm).astype(int), 0, gh - 1)

    for gx, gy, place, facing in texels():
        good = (px[gy, gx].max(1) > 62) & (inside(place, cfg['direct']) < .05) & (inside(place, cfg.get('skip', [])) < .05) & (facing > .15)
        cx, cy = cell(place[good])
        np.add.at(total, (cy, cx), px[gy[good], gx[good]])
        np.add.at(count, (cy, cx), 1)
    xs, ys = np.meshgrid(np.arange(gw), np.arange(gh))
    s = bend(np.c_[xs.ravel() / mm + lo[0], ys.ravel() / mm + lo[1]] * 10) / 1000 * [pw, ph]
    seen = sample(sharp, s[:, 0], s[:, 1]).reshape(gh, gw, 3)
    have = (count > 0).astype(float)
    own = total / np.maximum(count, 1)[..., None]

    def spread(a, r):
        """A wide blur that looks only at the cells that count."""
        x = np.arange(-int(3 * r), int(3 * r) + 1)
        g = np.exp(-x ** 2 / (2 * r * r))
        for ax in (0, 1):
            a = np.apply_along_axis(lambda c: np.convolve(c, g, 'same'), ax, a)
        return a

    r = cfg.get('colour', .012) * mm
    below = np.maximum(spread(have, r), 1e-6)[..., None]
    gain = np.dstack([spread(own[..., c] * have, r) for c in range(3)]) / below + 2
    gain = gain / (np.dstack([spread(seen[..., c] * have, r) for c in range(3)]) / below + 2)

    for gx, gy, place, facing in texels():
        direct = inside(place, cfg['direct'])
        edge = inside(place, [cfg['oval']], .22) * np.clip((facing - .42) / .33, 0, 1) * np.clip((top - place[:, 1]) / .012, 0, 1)
        give = np.maximum(edge, direct * np.clip((facing - .3) / .25, 0, 1)) * (1 - inside(place, cfg.get('skip', [])))
        give = np.where((px[gy, gx].max(1) < 62) & (direct < .5), 0, give)   # a strand of hair in front of the face stays as it is
        keep = give > weight[gy, gx]
        if not keep.any():
            continue
        gx, gy, place, direct, give = gx[keep], gy[keep], place[keep], direct[keep], give[keep]
        s = bend(place * 10) / 1000 * [pw, ph]
        new = sample(sharp, s[:, 0], s[:, 1])
        fx, fy = (place[:, 0] - lo[0]) * mm + .5, (place[:, 1] - lo[1]) * mm + .5
        own = np.clip(new * sample(gain, fx, fy), 0, 255)
        new = own * (1 - direct[:, None]) + new * direct[:, None]
        out[gy, gx] = px[gy, gx] * (1 - give[:, None]) + new * give[:, None]
        weight[gy, gx] = give
    buf = io.BytesIO()
    Image.fromarray(np.clip(out + .5, 0, 255).astype(np.uint8)).save(buf, 'PNG')
    data = buf.getvalue()
    img['mimeType'] = 'image/png'
    img['bufferView'] = len(j['bufferViews'])
    d += b'\0' * (-len(d) % 4)
    j['bufferViews'].append({'buffer': 0, 'byteOffset': len(d), 'byteLength': len(data)})
    d += data
    write(path, j, d)
    print(json.dumps({'file': Path(path).name, 'pixelsPerMetre': round(float(per_m)), 'portraitPerPixel': round(float(ratio), 2), 'painted': int((weight > .5).sum())}))


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--id', required=True)
    ap.add_argument('--portrait', required=True)
    ap.add_argument('glb', nargs='+')
    a = ap.parse_args(argv)
    cfg = json.loads((HERE / 'portraits' / f'{a.id}.json').read_text('utf-8'))
    if len(cfg['face']) != len(cfg['portrait']):
        raise SystemExit(f'portraits/{a.id}.json: {len(cfg["face"])} places on the face, {len(cfg["portrait"])} on the portrait')
    for g in a.glb:
        sharpen(g, cfg, Image.open(a.portrait).convert('RGB'))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
