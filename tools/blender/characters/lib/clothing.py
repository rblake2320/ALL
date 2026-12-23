"""Tops: Top_<style>_Body / _SleeveL / _SleeveR. Garments are offset shells of the analytic torso / limb
surfaces; every open edge gets an inward lip so no camera angle sees through to back faces."""
from __future__ import annotations

import math

from mathutils import Vector

from .body import torso_normal, torso_point
from .meshkit import Part, add_ring, delete_faces, ellipsoid, fan, grid, mul_col, orthonormal, tube
from .noise import fbm3, rng, smoothstep
from .skeleton import Skeleton
from .weights import torso_weights

V = Vector
TWO_PI = 2 * math.pi
FRONT = -math.pi / 2  # theta of the front (-Y)


def ang_dist(a: float, b: float) -> float:
    d = (a - b + math.pi) % TWO_PI - math.pi
    return abs(d)


def front_amount(theta: float, width: float) -> float:
    """1 at the front centre, falling to 0 at +-width radians."""
    return smoothstep(width, 0.0, ang_dist(theta, FRONT))


def garment_point(theta: float, z: float, off: float) -> Vector:
    zc = max(z, 0.632)
    p = torso_point(theta, zc) + torso_normal(theta, zc) * off
    if z < zc:
        p = p + V((0, 0, z - zc))
    return p


COVER_TAG = 'cover'   # the outer rows of a garment trunk: must stay outside the skin (see checks.py)


class BodySpec:
    """Garment trunk. `band` is the height of a ribbed hem the cloth blouses over (0 = a plain turned hem)."""

    def __init__(self, hem, neck, off, cols=22, rows=9, colfn=None, theta_range=None, collar=0.008,
                 neck_inner=0.004, hem_lip=0.010, seed=1, band=0.0, blouse=0.010):
        self.hem, self.neck, self.off = hem, neck, off
        self.cols, self.rows, self.colfn = cols, rows, colfn
        self.theta_range = theta_range
        self.collar, self.neck_inner, self.hem_lip, self.seed = collar, neck_inner, hem_lip, seed
        self.band, self.blouse = band, blouse


def garment_body(p: Part, spec: BodySpec, mat: str = 'Top', tag: str = 'body') -> list[list[int]]:
    closed = spec.theta_range is None
    if closed:
        thetas = [TWO_PI * j / spec.cols for j in range(spec.cols)]
    else:
        a0, a1 = spec.theta_range
        thetas = [a0 + (a1 - a0) * j / spec.cols for j in range(spec.cols + 1)]
    # (height above the hem as a function of theta, extra offset, tone) per row
    plan: list[tuple] = [(lambda th: 0.012, -spec.hem_lip, 0.6)]
    if spec.band > 0:
        bh = spec.band
        plan += [(lambda th: 0.0, -0.003, 0.80), (lambda th: 0.004, 0.003, 0.90), (lambda th: bh * 0.92, 0.002, 0.90),
                 (lambda th: bh, -0.004, 0.66), (lambda th: bh + 0.012, spec.blouse * 0.8, 0.90)]
        first = bh + 0.030
    else:
        plan += [(lambda th: 0.0, 0.0, 0.80), (lambda th: 0.007, 0.004, 0.94)]
        first = 0.024
    for k in range(spec.rows):
        t = k / (spec.rows - 1)
        ease = spec.blouse * (1.0 - smoothstep(0.0, 0.35, t)) if spec.band > 0 else 0.0
        plan.append((lambda th, t=t: first + (spec.neck(th) - spec.hem(th) - first) * t, ease, 1.0))
    idx_rows = []
    n = len(plan) + 2
    for ri, (rise, extra, tone) in enumerate(plan):
        ids = []
        for j, th in enumerate(thetas):
            z = spec.hem(th) + rise(th)
            q = garment_point(th, z, spec.off(th, z) + extra)
            c = spec.colfn(q, ri, n) if spec.colfn else (1.0, 1.0, 1.0)
            rib = 0.80 if spec.band > 0 and 1 <= ri <= 4 and j % 2 else 1.0
            ids.append(p.v(q, mul_col(c, tone * rib), 0.0, COVER_TAG if ri else tag))
        idx_rows.append(ids)
    # collar roll + inner lip toward the neck / body
    roll, inner = [], []
    for th in thetas:
        z1 = spec.neck(th)
        q = garment_point(th, z1, spec.off(th, z1))
        roll.append(q + V((0, 0, spec.collar * 0.6)) + V((q.x, q.y - 0.006, 0)).normalized() * (spec.collar * 0.3))
        inner.append(garment_point(th, z1 - 0.012, -spec.neck_inner))
    for k, row in enumerate((roll, inner)):
        ids = [p.v(q, mul_col(spec.colfn(q, n - 2 + k, n) if spec.colfn else (1.0, 1.0, 1.0), 0.9 - 0.3 * k), 0.0, tag)
               for q in row]
        idx_rows.append(ids)
    grid(p, idx_rows, mat, close_u=closed)
    return idx_rows


# ------------------------------------------------------------------------------------------------ sewn-on pieces

def panel(p: Part, at, nu: int, nv: int, mat: str, col=(1.0, 1.0, 1.0), lift: float = 0.006, edge: float = 0.70,
          tag: str = 'body', flip: bool = False, inset: float = 0.0) -> None:
    """A raised piece of cloth (pocket, lapel, patch). `at(u, v, lift)` maps the unit square onto the garment; the rim
    drops back into the cloth so the piece has a thick sewn edge. `inset` adds a line that far inside the edge, which keeps the middle flat in the light."""
    def steps(n: int) -> list[float]:
        t = [k / n for k in range(n + 1)]
        return [0.0, *([0.0, inset, *t[1:-1], 1.0 - inset, 1.0] if inset else t), 1.0]

    us, vs, rows = steps(nu), steps(nv), []
    for i, v in enumerate(vs):
        row = []
        for j, u in enumerate(us):
            rim = i in (0, len(vs) - 1) or j in (0, len(us) - 1)
            side = i in (1, len(vs) - 2) or j in (1, len(us) - 2)
            q = at(u, v, -0.004 if rim else lift * (0.85 if side else 1.0))
            c = col(u, v) if callable(col) else col
            row.append(p.v(q, mul_col(c, edge if rim else 0.93 if side else 1.0), 0.0, tag))
        rows.append(row)
    grid(p, rows, mat, close_u=False, flip=flip)


def on_garment(off, th0: float, th1: float, z0: float, z1: float):
    """`at` for panel(): a rectangle of the garment surface."""
    def at(u: float, v: float, lift: float) -> Vector:
        th, z = th0 + (th1 - th0) * u, z0 + (z1 - z0) * v
        return garment_point(th, z, off(th, z) + lift)
    return at


def button(p: Part, centre: Vector, normal: Vector, r: float = 0.0085, mat: str = 'Accessory', col=(0.34, 0.25, 0.20),
           tag: str = 'body') -> None:
    normal = normal.normalized()
    tube(p, [centre - normal * 0.003, centre + normal * 0.004], lambda u, th: r * (1.0 - 0.12 * u), 7, mat,
         up=V((0, 0, 1)), cap0=None, cap1='fan', cap_depth1=-0.0012, colfn=lambda q: col, tag=tag)


def buttons(p: Part, off, th: float, zs, **kw) -> None:
    for z in zs:
        button(p, garment_point(th, z, off(th, z) + 0.004), torso_normal(th, max(z, 0.64)), **kw)


def cross_stitch(p: Part, at, size: float, mat: str, tag: str = 'body', count: int = 3, col=(0.20, 0.17, 0.18)) -> None:
    """A mended tear: one long thread and `count` short ones across it. `at(a, b)` maps millimetre-scale offsets."""
    def thread(a0, b0, a1, b1):
        pts = [at(a0 + (a1 - a0) * t, b0 + (b1 - b0) * t) for t in (0.0, 0.5, 1.0)]
        tube(p, pts, 0.0022, 3, mat, cap0=None, cap1=None, colfn=lambda q: col, tag=tag)
    thread(-size, -size * 0.6, size, size * 0.6)
    for k in range(count):
        t = -0.6 + 1.2 * k / max(1, count - 1)
        thread(size * t - size * 0.22, size * 0.6 * t + size * 0.36, size * t + size * 0.22, size * 0.6 * t - size * 0.36)


def stitched(p: Part, off, th: float, z: float, size: float = 0.022, mat: str = 'Top', tag: str = 'body') -> None:
    r = max(0.05, (torso_point(th, max(z, 0.64)) - V((0, 0, max(z, 0.64)))).length)
    cross_stitch(p, lambda a, b: garment_point(th + a / r, z + b, off(th + a / r, z + b) + 0.003), size, mat, tag)


def shirt_collar(p: Part, neck, off, mat: str, col=(1.0, 1.0, 1.0), gap: float = 0.10, fall: float = 0.030,
                 point: float = 0.026, cols: int = 16) -> None:
    """A turned-down collar: stands up the neck, folds, and falls to two points at the front."""
    rows: list[list[int]] = [[], [], [], [], []]
    for j in range(cols + 1):
        th = FRONT + gap + (TWO_PI - 2 * gap) * j / cols
        tip = point * smoothstep(0.55, 0.0, min(ang_dist(th, FRONT + gap), ang_dist(th, FRONT - gap)))
        z = neck(th)
        o = off(th, z)
        out = V((math.cos(th), math.sin(th), 0.0))
        base = garment_point(th, z, o)
        pts = [base + V((0, 0, -0.004)) - out * 0.006, base + V((0, 0, 0.020)) - out * 0.004,
               base + V((0, 0, 0.022)) + out * 0.006, base + V((0, 0, 0.022 - fall - tip)) + out * (0.021 + tip * 0.45),
               base + V((0, 0, 0.026 - fall - tip)) + out * (0.010 + tip * 0.2)]
        for k, (q, tone) in enumerate(zip(pts, (0.7, 0.9, 1.0, 0.92, 0.55))):
            rows[k].append(p.v(q, mul_col(col, tone), 0.0, 'body'))
    grid(p, rows, mat, close_u=False, flip=True)


# ------------------------------------------------------------------------------------------------ sleeves

def arm_chain_point(sk: Skeleton, side: str, u: float) -> Vector:
    """u in [0,2]: 0 shoulder joint, 1 elbow, 2 wrist."""
    ua, fa = 'upperarm_' + side, 'forearm_' + side
    if u <= 1.0:
        return sk.head[ua] + (sk.tail[ua] - sk.head[ua]) * u
    return sk.head[fa] + (sk.tail[fa] - sk.head[fa]) * min(1.0, u - 1.0)


def arm_radius(u: float) -> float:
    if u <= 1.0:
        return 0.047 - 0.008 * u + 0.006 * math.exp(-((u - 0.35) / 0.2) ** 2)
    v = u - 1.0
    return 0.040 - 0.009 * v + 0.006 * math.exp(-((v - 0.22) / 0.18) ** 2)


def sleeve(sk: Skeleton, side: str, name: str, u1: float, off: float, cuff_flare: float = 0.0, puff: float = 0.0,
           segs: int = 12, colfn=None, ragged: float = 0.0, seed: int = 3, mat: str = 'Top', bag: float = 0.0,
           cuff: float = 0.0, folds: float = 0.0035, roll: float = 0.0) -> Part:
    """`bag` widens the sleeve toward the wrist, `cuff` gathers it into a ribbed band of that length (in u), `roll` ends
    it in a thick turned-up roll."""
    p = Part(name)
    end = u1 - cuff
    us = [u for u in (0.0, 0.16, 0.34, 0.54, 0.74, 0.90, 1.0, 1.10, 1.28, 1.46, 1.64, 1.80) if u < end - 0.07] + [end]

    def fold(u):  # cloth bunches either side of the elbow and above the cuff
        k = math.exp(-((u - 1.0) / 0.22) ** 2) + (math.exp(-((u - end) / 0.22) ** 2) if cuff else 0.0)
        return folds * k * math.sin(u * 34.0)

    def rad_at(u):
        return (arm_radius(min(u, 2.0)) + off + puff * math.exp(-((u - 0.20) / 0.15) ** 2) + fold(u)
                + bag * smoothstep(0.7, max(0.9, end), u) + cuff_flare * smoothstep(end - 0.3, end, u))

    radii = [rad_at(u) for u in us]
    tones = [1.0 - max(0.0, -fold(u)) * 45 for u in us]
    if cuff:
        band = arm_radius(min(2.0, u1)) + 0.013
        us += [end + 0.02, end + 0.035, u1 - 0.01, u1]
        radii += [band + 0.003, band + 0.004, band + 0.004, band]
        tones += [0.62, 0.90, 0.90, 0.80]
    if roll:
        us += [u1 + 0.02, u1 - 0.02, u1 - 0.10]
        r1 = radii[-1]
        radii += [r1 + roll * 0.6, r1 + roll, r1 + roll * 0.7]
        tones += [0.85, 1.0, 0.8]
    r = rng(seed)
    rag = [r.uniform(-ragged, ragged) for _ in range(segs)]
    ua, fa = sk.rest_dir['upperarm_' + side], sk.rest_dir['forearm_' + side]
    rows = []
    for i, (u, rr) in enumerate(zip(us, radii)):
        t = ua.lerp(fa, smoothstep(0.85, 1.15, u)).normalized()
        n, bn = orthonormal(t, V((0, -1, 0)))
        c = arm_chain_point(sk, side, u)
        ring = []
        for j in range(segs):
            th = TWO_PI * j / segs
            q = c + (n * math.cos(th) + bn * math.sin(th)) * rr
            if ragged and i == len(us) - 1:
                q = q + t * rag[j]
            tone = tones[i] * (0.80 if cuff and i >= len(us) - 4 and j % 2 else 1.0)
            ring.append(p.v(q, mul_col(colfn(q) if colfn else (1.0, 1.0, 1.0), tone), 0.0, 'sleeve'))
        rows.append(ring)
    grid(p, rows, mat)
    # rounded shoulder
    c0, prev = arm_chain_point(sk, side, 0.0), rows[0]
    for ang in (0.5, 1.0):
        row = add_ring(p, [c0 + (p.co[i] - c0) * math.cos(ang) - ua * (0.058 + off * 0.4) * math.sin(ang) for i in rows[0]],
                       colfn=colfn, tag='sleeve')
        grid(p, [row, prev], mat)
        prev = row
    fan(p, prev, p.v(c0 - ua * (0.058 + off * 0.4), (1.0, 1.0, 1.0), 0.0, 'sleeve'), mat, flip=True)
    # lip inside the opening
    c1 = arm_chain_point(sk, side, us[-1])
    lip = []
    for i in rows[-1]:
        radial = (p.co[i] - c1) - fa * (p.co[i] - c1).dot(fa)
        lip.append(p.co[i] - radial.normalized() * min(off + 0.004, radial.length * 0.4) - fa * (0.012 if not roll else -0.004))
    grid(p, [rows[-1], add_ring(p, lip, col=(0.5, 0.5, 0.5), tag='sleeve')], mat)
    p.weight_fn = sleeve_weights(sk, side)
    return p


def on_sleeve(sk: Skeleton, side: str, u: float, th: float, radius: float):
    """`at(a, b)` on a sleeve: metres around and along the arm from (u, th); th 0 = front, +-pi/2 = out / in."""
    t = sk.rest_dir[('upperarm_' if u <= 1 else 'forearm_') + side]
    n, bn = orthonormal(t, V((0, -1, 0)))
    c = arm_chain_point(sk, side, u)

    def at(a: float, b: float, lift: float = 0.003) -> Vector:
        w = th + a / radius
        return c + t * b + (n * math.cos(w) + bn * math.sin(w)) * (radius + lift)
    return at


def outer_side(sk: Skeleton, side: str) -> float:
    """Sleeve angle that faces away from the body."""
    n, bn = orthonormal(sk.rest_dir['upperarm_' + side], V((0, -1, 0)))
    x = V((1.0 if side == 'L' else -1.0, 0, 0))
    return math.atan2(x.dot(bn), x.dot(n))


def sleeve_weights(sk: Skeleton, side: str):
    ua, fa = 'upperarm_' + side, 'forearm_' + side
    elbow = sk.head[fa]
    axis_u = sk.rest_dir[ua]

    def fn(co: Vector, tag: str) -> dict:
        t = smoothstep(-0.035, 0.035, (co - elbow).dot(axis_u))
        return {ua: 1.0 - t, fa: t}
    return fn


# ------------------------------------------------------------------------------------------------ helpers

def _frayed(seed: int, amp: float, cols: int):
    r = rng(seed)
    vals = [r.uniform(-amp, amp) if r.random() < 0.6 else 0.0 for _ in range(cols + 1)]

    def fn(theta: float) -> float:
        j = int(round((theta % TWO_PI) / TWO_PI * cols)) % cols
        return vals[j]
    return fn


def stdcol(q: Vector, ri: int, nrows: int, dirt=0.25, seed=2) -> tuple:
    n = fbm3(q.x * 6, q.y * 6, q.z * 6, seed)
    k = 1.0 - dirt * max(0.0, n - 0.45) * 1.6
    return (k, k, k)


# ------------------------------------------------------------------------------------------------ styles

def _rib_collar(body: Part, neck, off, mat: str = 'Top', r: float = 0.011, col=(0.82, 0.82, 0.82), n: int = 18) -> None:
    """A soft round neckband."""
    pts = [garment_point(TWO_PI * j / n, neck(TWO_PI * j / n), off(TWO_PI * j / n, 1.19) * 0.6) for j in range(n)]
    rows = []
    for j in range(n):
        c, out = pts[j], V((math.cos(TWO_PI * j / n), math.sin(TWO_PI * j / n), 0.0))
        rows.append([body.v(c + out * (r * 0.8 * math.cos(a)) + V((0, 0, r * math.sin(a))), mul_col(col, 1.0 if j % 2 else 0.88), 0.0, 'body')
                     for a in (TWO_PI * k / 6 for k in range(6))])
    grid(body, rows + [rows[0]], mat, close_u=True, flip=True)


def top_tee(sk):
    fr = _frayed(5, 0.014, 22)

    def off(th, z):
        return 0.014 + 0.011 * smoothstep(1.02, 0.88, z) + 0.004 * smoothstep(1.12, 1.19, z) + 0.004 * smoothstep(1.0, 0.8, z) * math.sin(5 * th)

    def neck(th):
        return 1.198 - 0.016 * front_amount(th, 0.8)

    body = Part('Top_tee_Body')
    garment_body(body, BodySpec(lambda th: 0.79 + fr(th), neck, off, colfn=lambda q, ri, n: stdcol(q, ri, n), seed=5))
    _rib_collar(body, neck, off)
    panel(body, on_garment(off, FRONT - 0.95, FRONT - 0.55, 0.86, 0.94), 2, 2, 'Top', (0.78, 0.72, 0.64), inset=0.12)
    stitched(body, off, FRONT + 0.55, 1.05)
    sl = {s: sleeve(sk, s, 'Top_tee_Sleeve' + s, 0.60, 0.020, cuff_flare=0.012, ragged=0.006, colfn=lambda q: (0.96, 0.96, 0.96))
          for s in ('L', 'R')}
    return body, sl


def top_hoodie(sk):
    def off(th, z):
        return 0.020 + 0.010 * smoothstep(1.02, 0.84, z)

    def neck(th):
        return 1.202 - 0.045 * front_amount(th, 0.5)

    body = Part('Top_hoodie_Body')
    garment_body(body, BodySpec(lambda th: 0.755, neck, off, colfn=lambda q, ri, n: stdcol(q, ri, n), band=0.045, blouse=0.014))
    # the hood, down: a deep collar round the neck that hangs in a bag behind it
    rows = []
    n = 14
    for k in range(n + 1):
        th = FRONT + 0.16 + (TWO_PI - 0.32) * k / n
        back = smoothstep(1.0, 0.0, abs(k / n - 0.5) * 2)
        out = V((math.cos(th), math.sin(th), 0.0))
        c = garment_point(th, neck(th) + 0.004, off(th, 1.19))
        prof = [(-0.012, -0.006, 0.55), (-0.010, 0.026 + 0.012 * back, 0.75), (0.008, 0.044 + 0.016 * back, 1.0),
                (0.034 + 0.016 * back, 0.036 + 0.008 * back, 1.0), (0.046 + 0.034 * back, 0.004 - 0.020 * back, 0.95),
                (0.030 + 0.034 * back, -0.030 - 0.062 * back, 0.85), (0.004, -0.030 - 0.075 * back, 0.6)]
        rows.append([body.v(c + out * x + V((0, 0, z)), (t, t, t), 0.0, 'body') for x, z, t in prof])
    grid(body, rows, 'Top', close_u=False)
    for row, flip in ((rows[0], False), (rows[-1], True)):
        fan(body, row, body.v(sum((body.co[i] for i in row), V((0, 0, 0))) / len(row), (0.8, 0.8, 0.8), 0.0, 'body'), 'Top', flip=flip)

    # kangaroo pocket with slanted openings
    def pocket(u, v, lift):
        w = 0.86 - 0.34 * smoothstep(0.30, 1.0, v)
        th, z = FRONT + (2 * u - 1) * w, 0.830 + 0.122 * v
        return garment_point(th, z, off(th, z) + 0.014 * (1.0 - smoothstep(0.0, 0.35, (z - 0.785) / 0.40)) + lift)
    panel(body, pocket, 6, 3, 'Top', lift=0.010)
    for sx in (1, -1):
        a = garment_point(FRONT + 0.20 * sx, 1.165, 0.052)
        b = garment_point(FRONT + 0.24 * sx, 1.06, 0.034)
        tube(body, [a, a.lerp(b, 0.5) + V((0, -0.006, 0)), b], 0.0045, 5, 'Accessory', cap0='fan', cap1='fan',
             cap_depth0=0.0, cap_depth1=0.002, colfn=lambda q: (0.90, 0.87, 0.80), tag='body')
        ellipsoid(body, b, (0.008, 0.008, 0.009), 6, 4, 'Accessory', colfn=lambda q: (0.90, 0.87, 0.80), tag='body')
    stitched(body, off, FRONT + 0.62, 1.03, 0.026)
    sl = {}
    for s in ('L', 'R'):
        sl[s] = sleeve(sk, s, 'Top_hoodie_Sleeve' + s, 1.97, 0.020, bag=0.020, cuff=0.17)
        cross_stitch(sl[s], on_sleeve(sk, s, 0.62, outer_side(sk, s) * 0.6, 0.064), 0.018, 'Top', 'sleeve')
    return body, sl


def _shirt_front(body: Part, z0: float, z1: float, width: float, off: float = 0.006, col=(0.93, 0.91, 0.85),
                 mat: str = 'Accessory', cols: int = 8, rows: int = 6):
    """A garment front seen through the opening of the one above it."""
    idx = []
    for k in range(rows + 1):
        z = z0 + (z1 - z0) * k / rows
        idx.append([body.v(garment_point(FRONT - width + 2 * width * j / cols, z, off), mul_col(col, 0.92 if j == cols // 2 else 1.0), 0.0, 'body')
                    for j in range(cols + 1)])
    grid(body, idx, mat, close_u=False)


def top_suit(sk):
    r = _frayed(31, 0.020, 22)

    def neck(th):
        return 1.205 - 0.235 * front_amount(th, 0.60)

    def off(th, z):
        return 0.020 + 0.012 * smoothstep(0.98, 0.76, z)

    body = Part('Top_suit_Body')
    garment_body(body, BodySpec(lambda th: 0.735 + min(0.0, r(th)) + 0.03 * front_amount(th, 0.25), neck, off,
                                colfn=lambda q, ri, n: stdcol(q, ri, n), collar=0.010, hem_lip=0.014))
    # waistcoat, shirt and tie in the opening
    _shirt_front(body, 0.94, 1.09, 0.50, off=0.010, col=(0.62, 0.62, 0.62), mat='Top', rows=4)
    _shirt_front(body, 1.03, 1.212, 0.62, off=0.012)
    shirt_collar(body, lambda th: 1.198, lambda th, z: 0.008, 'Accessory', (0.95, 0.93, 0.87), gap=0.14, fall=0.024, point=0.016)
    tie = [garment_point(FRONT, z, o) for z, o in ((1.198, 0.022), (1.172, 0.026), (1.11, 0.020), (1.02, 0.018))]
    tube(body, tie, lambda u, th: 0.016 - 0.006 * math.exp(-((u - 0.18) / 0.10) ** 2) + 0.010 * u, 6, 'Accessory', up=V((-1, 0, 0)),
         squash=(1.0, 0.38), cap0='fan', cap1='fan', cap_depth0=0.0, cap_depth1=0.014, colfn=lambda q: (0.34, 0.06, 0.09), tag='body')
    # notched lapels
    for sx in (1, -1):
        def lapel(u, v, lift, sx=sx):
            z = 0.985 + 0.215 * v
            edge = 0.10 + 0.47 * v
            wide = (0.10 + 0.52 * v) * (1.0 - 0.45 * smoothstep(0.70, 0.78, v) + 0.25 * smoothstep(0.80, 0.9, v))
            th = FRONT + sx * (edge + wide * u)
            return garment_point(th, z - 0.012 * u, off(th, z) + lift)
        panel(body, lapel, 2, 7, 'Top', (0.86, 0.86, 0.86), lift=0.009, edge=0.5, flip=sx < 0)
        at = on_garment(off, FRONT + sx * 0.62, FRONT + sx * 1.02, 0.835, 0.862)
        panel(body, at, 2, 1, 'Top', (0.80, 0.80, 0.80), lift=0.006, edge=0.5, flip=sx < 0)
    buttons(body, off, FRONT + 0.05, (0.93, 0.86), mat='Top', col=(0.36, 0.30, 0.28), r=0.010)
    pq = garment_point(FRONT + 0.72, 1.065, off(0, 1.06) + 0.004)
    tube(body, [pq, pq + V((0.002, -0.006, 0.028))], lambda u, th: 0.016 * (1 - u) + 0.003, 4, 'Accessory', squash=(1.0, 0.4),
         cap0='fan', cap1='fan', cap_depth0=0.0, cap_depth1=0.0, colfn=lambda q: (0.55, 0.62, 0.45), tag='body')
    sl = {}
    for k, s in enumerate(('L', 'R')):
        sl[s] = sleeve(sk, s, 'Top_suit_Sleeve' + s, 1.86, 0.021, bag=0.010, ragged=0.012, seed=11 + k)
        # shirt cuff
        c = [arm_chain_point(sk, s, u) for u in (1.78, 1.97)]
        tube(sl[s], c, lambda u, th: 0.046, 10, 'Accessory', cap0=None, cap1='fan', cap_depth1=-0.004,
             colfn=lambda q: (0.93, 0.91, 0.85), tag='sleeve')
    return body, sl


def top_blouse(sk):
    def off(th, z):
        return 0.018 + 0.010 * smoothstep(0.92, 0.80, z) + 0.007 * math.exp(-((z - 1.05) / 0.05) ** 2) * front_amount(th, 1.2)

    def neck(th):
        return 1.208 - 0.022 * front_amount(th, 0.35)

    body = Part('Top_blouse_Body')
    garment_body(body, BodySpec(lambda th: 0.80, neck, off, colfn=lambda q, ri, n: stdcol(q, ri, n, dirt=0.15), band=0.022,
                                blouse=0.012))
    panel(body, on_garment(off, FRONT - 0.10, FRONT + 0.10, 0.83, 1.18), 2, 7, 'Top', lift=0.005, edge=0.78)
    buttons(body, lambda th, z: off(th, z) + 0.003, FRONT, (1.13, 1.06, 0.99, 0.92, 0.86), mat='Top', col=(0.62, 0.58, 0.56), r=0.0075)
    shirt_collar(body, neck, off, 'Top', gap=0.10, fall=0.036, point=0.034)
    sl = {}
    for k, s in enumerate(('L', 'R')):
        sl[s] = sleeve(sk, s, 'Top_blouse_Sleeve' + s, 1.34, 0.019, puff=0.012, bag=0.012, roll=0.012, ragged=0.010, seed=21 + k)
    return body, sl


def skirt_flare(k: float) -> float:
    """How far a skirt stands off the body `k` metres below the waist: slim at the hip, where the hands hang, then full."""
    return k * (0.09 + 0.27 * smoothstep(0.0, 0.40, k))


def top_dress(sk):
    fr = _frayed(9, 0.014, 26)

    def neck(th):
        return 1.185 - 0.070 * front_amount(th, 0.95)

    def off(th, z):
        base = 0.019 + 0.004 * smoothstep(1.0, 0.88, z)
        k = max(0.0, 0.835 - z)
        # gathered at the waist, opening into soft pleats
        return base + skirt_flare(k) + 0.012 * smoothstep(0.0, 0.05, k) + min(0.015, k * 0.10) * math.sin(9 * th)

    body = Part('Top_dress_Body')
    garment_body(body, BodySpec(lambda th: 0.42 + fr(th), neck, off, cols=26, rows=13, hem_lip=0.012,
                                colfn=lambda q, ri, n: mul_col(stdcol(q, ri, n, dirt=0.2), 0.80 if 0.80 < q.z < 0.835 else 1.0)))
    _rib_collar(body, neck, off, r=0.008, col=(0.88, 0.88, 0.88))
    # sash
    rows = []
    for z, o, t in ((0.832, 0.010, 0.6), (0.838, 0.020, 0.82), (0.872, 0.020, 0.88), (0.878, 0.006, 0.6)):
        rows.append([body.v(garment_point(TWO_PI * j / 20, z, off(0, 0.84) + o - 0.006), (t, t, t), 0.0, 'body') for j in range(20)])
    grid(body, rows, 'Top')
    stitched(body, off, FRONT + 0.55, 0.52, 0.028)
    stitched(body, off, FRONT - 0.75, 0.50, 0.022)
    sl = {}
    for k, s in enumerate(('L', 'R')):
        sl[s] = sleeve(sk, s, 'Top_dress_Sleeve' + s, 0.50, 0.012, puff=0.030, cuff_flare=0.012, ragged=0.008, seed=41 + k, folds=0.0)
    body.weight_fn = skirt_weights(top=0.80, bottom=0.52)
    return body, sl


def top_tatters(sk):
    fr = _frayed(13, 0.050, 22)
    fr_n = _frayed(17, 0.018, 22)

    def off(th, z):
        return 0.017 + 0.014 * smoothstep(0.98, 0.82, z) + 0.003 * math.sin(6 * th + 20 * z)

    body = Part('Top_tatters_Body')
    spec = BodySpec(lambda th: 0.83 + fr(th), lambda th: 1.19 + fr_n(th) - 0.03 * front_amount(th, 0.6), off,
                    colfn=lambda q, ri, n: stdcol(q, ri, n, dirt=0.55, seed=7))
    garment_body(body, spec)
    # holes: remove a few quads in the middle rows (Torso stays visible under tatters)
    holes = {(5, 3), (5, 4), (6, 4), (7, 15), (8, 15), (8, 16), (9, 18), (4, 9), (5, 9), (6, 14)}
    keep = [(k, body.faces[r * spec.cols + c]) for k, (r, c) in enumerate(sorted(holes))]
    delete_faces(body, lambda fi: (fi // spec.cols, fi % spec.cols) in holes)
    for k, f in keep:                                    # a torn corner stays in most of them: ragged, not square
        if k % 5 != 4:
            body.f((f[k % 4], f[(k + 1) % 4], f[(k + 2) % 4]), 'Top')
    stitched(body, off, FRONT + 0.15, 1.02, 0.030)
    stitched(body, off, FRONT - 0.70, 0.92, 0.022)
    sl = {
        'L': sleeve(sk, 'L', 'Top_tatters_SleeveL', 1.20, 0.017, ragged=0.032, seed=4, colfn=lambda q: (0.86, 0.86, 0.86)),
        'R': sleeve(sk, 'R', 'Top_tatters_SleeveR', 0.55, 0.017, cuff_flare=0.008, ragged=0.032, seed=6,
                    colfn=lambda q: (0.86, 0.86, 0.86)),
    }
    return body, sl


def top_cardigan(sk):
    gap = 0.10

    def off(th, z):
        return 0.022 + 0.010 * smoothstep(1.0, 0.80, z)

    def neck(th):
        return 1.205 - 0.185 * front_amount(th, 0.62)

    def knit(q, ri, n):
        c = stdcol(q, ri, n, dirt=0.15)
        return mul_col(c, 0.955 if int(math.floor(math.atan2(q.y, q.x) * 22 / TWO_PI)) % 2 else 1.0)

    body = Part('Top_cardigan_Body')
    garment_body(body, BodySpec(lambda th: 0.742, neck, off, colfn=knit, cols=22, theta_range=(FRONT + gap, FRONT + TWO_PI - gap),
                                collar=0.010, band=0.045, blouse=0.014))
    _shirt_front(body, 0.90, 1.205, 0.50, off=0.010, col=(0.82, 0.76, 0.66))
    # shawl collar: one thick ribbed roll down one front edge, round the neck and down the other
    n = 22
    rows = []
    for k in range(n + 1):
        th = FRONT + gap + (TWO_PI - 2 * gap) * k / n
        d = min(ang_dist(th, FRONT + gap), ang_dist(th, FRONT - gap))
        c = garment_point(th, neck(th), off(th, neck(th)) + 0.002)
        out = V((math.cos(th), math.sin(th), 0.0))
        w = 0.015 + 0.012 * smoothstep(0.0, 0.5, d)
        tone = 0.90 if k % 2 else 0.76
        rows.append([body.v(c + out * (w * math.cos(a) * 0.9 + 0.004) + V((0, 0, w * math.sin(a) + 0.004)), (tone, tone, tone), 0.0, 'body')
                     for a in (TWO_PI * i / 6 for i in range(6))])
    grid(body, rows, 'Top', flip=True)
    # button band
    panel(body, on_garment(off, FRONT - gap - 0.03, FRONT + gap + 0.03, 0.748, 1.03), 2, 6, 'Top', (0.86, 0.86, 0.86), lift=0.012, edge=0.6)
    buttons(body, lambda th, z: off(th, z) + 0.010, FRONT, (0.985, 0.91, 0.835, 0.768), r=0.011)
    for sx in (1, -1):
        at = on_garment(off, FRONT + sx * 0.36, FRONT + sx * 0.88, 0.82, 0.905)
        panel(body, at, 3, 3, 'Top', lambda u, v: (0.80, 0.80, 0.80) if v > 0.8 else (0.94, 0.94, 0.94), lift=0.010, edge=0.55, flip=sx < 0)
    sl = {}
    for s in ('L', 'R'):
        sl[s] = sleeve(sk, s, 'Top_cardigan_Sleeve' + s, 1.97, 0.023, bag=0.018, cuff=0.17)
        at = on_sleeve(sk, s, 1.0, outer_side(sk, s) * 1.25, 0.066)
        panel(sl[s], lambda u, v, lift, at=at: at((u - 0.5) * 0.055, (0.5 - v) * 0.062, lift + 0.002), 2, 2, 'Accessory', (0.55, 0.45, 0.33),
              lift=0.005, edge=0.35, tag='sleeve')
    return body, sl


def skirt_weights(top: float, bottom: float):
    """Pelvis at the waist, sliding onto the thighs (split by side) toward the hem so legs move the skirt."""
    def fn(co: Vector, tag: str) -> dict:
        if co.z > top:
            return torso_weights(co, tag)
        t = smoothstep(top, bottom, co.z) * 0.85
        side = smoothstep(-0.05, 0.05, co.x)
        return {'pelvis': 1.0 - t, 'thigh_L': t * side, 'thigh_R': t * (1.0 - side)}
    return fn


TOP_BUILDERS = {
    'tee': top_tee, 'hoodie': top_hoodie, 'suit': top_suit, 'blouse': top_blouse, 'dress': top_dress,
    'tatters': top_tatters, 'cardigan': top_cardigan,
}

# Which body skin parts each top hides (fully covered): upper arms / forearms / torso
TOP_COVERS = {
    'tee': {'armUpper': False, 'armLower': False, 'torso': True},
    'hoodie': {'armUpper': True, 'armLower': True, 'torso': True},
    'suit': {'armUpper': True, 'armLower': True, 'torso': True},
    'blouse': {'armUpper': True, 'armLower': False, 'torso': True},
    'dress': {'armUpper': False, 'armLower': False, 'torso': True},
    'tatters': {'armUpper': False, 'armLower': False, 'torso': False},
    'cardigan': {'armUpper': True, 'armLower': True, 'torso': True},
}


def build_top(sk: Skeleton, style: str) -> list[Part]:
    body, sl = TOP_BUILDERS[style](sk)
    if not hasattr(body, 'weight_fn'):
        body.weight_fn = torso_weights
    return [body, sl['L'], sl['R']]
