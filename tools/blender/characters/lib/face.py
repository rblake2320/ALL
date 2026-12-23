"""Head, neck, ears, mouth decal, teeth, brows (all in mesh 'Head') and the per-style eye meshes.

The head surface is an analytic radial function so decals (mouth, brows, stitches) and hair shells can be
projected onto it exactly. Expressions are authored as parameter changes of the decal/lid generators, so every
shape key is the exact target geometry (same topology) rather than hand-sculpted deltas.
"""
from __future__ import annotations

import math
from functools import lru_cache

from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from . import sculpt
from .headmap import HeadMap
from .meshkit import Part, add_ring, ellipsoid, fan, grid, mul_col, tube
from .noise import clamp, smoothstep

V = Vector

HEAD_TOP = 1.62
SKULL = HeadMap()
_HALF = SKULL.radius(0.0, math.pi / 2)                    # crown distance from the head centre
HR = (SKULL.radius(math.pi / 2, 0.0), SKULL.radius(0.0, 0.0), _HALF)   # head radii x, y(depth), z
# head centre: placed so the crown is exactly at HEAD_TOP = 1.62 m, as the contract says
HC = V((0.0, -0.012, HEAD_TOP - _HALF))

EYE_AZ = 0.545
EYE_EL = 0.02
EYE_R = 0.050              # the sculpt's closed eyes; the skull opens into sockets behind them
SOCKET_DEPTH = 0.030
NOSTRIL_AZ = 0.105
NOSTRIL_EL = -0.27
MOUTH_EL = -0.60
MOUTH_HALF = 0.62


# ------------------------------------------------------------------------------------------------ surface

def _gauss(x: float, s: float) -> float:
    return math.exp(-(x / s) ** 2)


def _ang(a: Vector, b: Vector) -> float:
    return math.acos(clamp(a.dot(b), -1.0, 1.0))


def _angles(d: Vector) -> tuple[float, float]:
    return math.atan2(d.x, -d.y), math.asin(clamp(d.z, -1.0, 1.0))


def _socket(az: float, el: float) -> float:
    """0..1: how far this direction lies inside an eye socket."""
    q = V((math.sin(abs(az)) * math.cos(el), -math.cos(abs(az)) * math.cos(el), math.sin(el)))
    return smoothstep(0.31, 0.21, _ang(q, dir_from_angles(EYE_AZ, EYE_EL)))


def head_point(d: Vector) -> Vector:
    """Skin point in direction d from the head centre."""
    d = d.normalized()
    az, el = _angles(d)
    return HC + d * (SKULL.radius(az, el) - SOCKET_DEPTH * _socket(az, el))


def dir_from_angles(az: float, el: float) -> Vector:
    """az: radians from the front (-Y) toward the character's left (+X); el: elevation (+ up)."""
    return V((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))


HEAD_COLS = 36
HEAD_ROWS = 26


def _spread(t: float, k: float) -> float:
    """-1..1 -> -1..1, packed toward 0 (k > 0): more vertices where the face is."""
    return t * (1.0 - k) + k * t * abs(t)


# grid lines of the drawn skull: azimuth packed toward the face (front = -Y), elevation toward the eyes and mouth
_HEAD_AZ = [math.pi * _spread(-1.0 + 2.0 * j / HEAD_COLS, 0.35) for j in range(HEAD_COLS)]
_HEAD_EL = [math.pi / 2 * _spread(-1.0 + 2.0 * i / HEAD_ROWS, 0.18) for i in range(1, HEAD_ROWS)]


@lru_cache(maxsize=1)
def _drawn_grid() -> tuple[list, list]:
    """The skull as it is drawn: flat facets, which stand proud of the smooth sculpt wherever it is hollow. Both
    ways to split each quad are in, so the answer holds however the exporter triangulates."""
    pts = [head_point(dir_from_angles(a, el)) for el in _HEAD_EL for a in _HEAD_AZ]
    tris = []
    for i in range(len(_HEAD_EL) - 1):
        for j in range(HEAD_COLS):
            k = (j + 1) % HEAD_COLS
            q = (i * HEAD_COLS + j, i * HEAD_COLS + k, (i + 1) * HEAD_COLS + k, (i + 1) * HEAD_COLS + j)
            tris += [(q[0], q[1], q[2]), (q[0], q[2], q[3]), (q[0], q[1], q[3]), (q[1], q[2], q[3])]
    return pts, tris


@lru_cache(maxsize=1)
def _drawn() -> BVHTree:
    return BVHTree.FromPolygons(*_drawn_grid())


def drawn_point(az: float, el: float, lift: float = 0.0) -> Vector:
    """A point `lift` off the skin as drawn: for lips, teeth, brows and nostrils, which must never sink into it."""
    d = dir_from_angles(az, el)
    hit = _drawn().ray_cast(HC + d, -d)[0]
    r = (head_point(d) - HC).length
    return HC + d * (max(r, (hit - HC).length if hit is not None else 0.0) + lift)


def surface(az: float, el: float, lift: float = 0.0) -> Vector:
    d = dir_from_angles(az, el)
    p = head_point(d)
    if lift:
        p = p + surface_normal(az, el) * lift
    return p


def surface_normal(az: float, el: float) -> Vector:
    e = 0.004
    p0 = head_point(dir_from_angles(az, el))
    pa = head_point(dir_from_angles(az + e, el))
    pe = head_point(dir_from_angles(az, el + e))
    n = (pa - p0).cross(pe - p0)
    if n.dot(p0 - HC) < 0:
        n = -n
    return n.normalized()


# ------------------------------------------------------------------------------------------------ head mesh

def build_head() -> Part:
    p = Part('Head')

    def colour(az: float, el: float) -> tuple:
        g = clamp(SKULL.tone(az, el), 0.0, 1.0)
        # tired eyes: a bruised ring around each socket; soft shade under the jaw
        ring = smoothstep(0.52, 0.27, _ang(dir_from_angles(abs(az), el - 0.03), dir_from_angles(EYE_AZ, EYE_EL)))
        under = smoothstep(-0.75, -1.25, el)
        k, u = ring * 0.44, 1.0 - 0.22 * under
        return (g * u * (1 - k * 0.8), g * u * (1 - k), g * u * (1 - k * 0.6))

    rows = [[p.v(head_point(dir_from_angles(a, el)), colour(a, el), 0.0, 'head') for a in _HEAD_AZ] for el in _HEAD_EL]
    grid(p, rows, 'Skin')
    top = p.v(head_point(V((0, 0, 1))), colour(0.0, math.pi / 2), 0.0, 'head')
    fan(p, rows[-1], top, 'Skin')
    bottom = p.v(head_point(V((0, 0, -1))), colour(0.0, -math.pi / 2), 0.0, 'head')
    fan(p, rows[0], bottom, 'Skin', flip=True)

    # ---- neck (flared into the upper chest so scoop necklines show skin)
    def neck_r(u: float, th: float) -> float:
        base = 0.064 + 0.006 * math.sin(u * math.pi)
        flare = smoothstep(0.55, 1.0, u) * 0.035
        return base + flare

    neck_path = [V((0.0, 0.012, 1.34)), V((0.0, 0.010, 1.28)), V((0.0, 0.008, 1.22)), V((0.0, 0.006, 1.15)),
                 V((0.0, 0.004, 1.11))]
    tube(p, neck_path, neck_r, 10, 'Skin', up=V((0, -1, 0)), squash=(1.0, 0.92), cap0=None, cap1='fan',
         cap_depth1=0.01, colfn=lambda q: (0.92, 0.92, 0.92), tag='neck')

    # ---- ears: cut from the same sculpt as the skull (left one bitten)
    for sx in (1, -1):
        ids = sculpt.add(p, 'ear', 'Skin', lambda q, sx=sx: HC + V((q.x * sx, q.y, q.z)), 'ear', mirrored=sx < 0,
                         colfn=lambda q, g: (g * 0.95, g * 0.88, g * 0.90))
        if sx == 1:  # notch near the top of the rim
            top = max((p.co[i] for i in ids), key=lambda c: c.z)
            bite = top + V((0.010, 0.0, -0.012))
            for i in ids:
                d = (p.co[i] - bite).length
                if d < 0.016:
                    p.co[i] = p.co[i] + V((-0.35, 0, -1)).normalized() * (0.016 - d) * 0.9

    # ---- nostrils: two dark teardrops leaning together at the top
    for sx in (1, -1):
        c = drawn_point(NOSTRIL_AZ * sx, NOSTRIL_EL, 0.0016)
        ring = []
        for k in range(8):
            t = 2 * math.pi * k / 8
            x, y = 0.030 * math.sin(t) * (1.0 - 0.45 * math.cos(t)), 0.050 * math.cos(t)
            ring.append(p.v(drawn_point(NOSTRIL_AZ * sx + x - 0.45 * y * sx, NOSTRIL_EL + y, 0.0016),
                            (0.45, 0.42, 0.45), 0.0, 'head'))
        fan(p, ring, p.v(c, (0.25, 0.22, 0.25), 0.0, 'head'), 'Mouth', flip=True)
    mouth_build(p)
    brows_build(p)
    return p


# ------------------------------------------------------------------------------------------------ mouth

MOUTH_COLS = 17


class MouthShape:
    """Parametric mouth: centre line curve + opening height per column (u in [-1,1])."""

    def __init__(self, width=1.0, smile=0.0, open_=0.0, round_=0.0, skew=0.0, sneer=0.0, tilt=0.0,
                 lift=0.0, press=0.0, teeth_show=0.0):
        self.width, self.smile, self.open, self.round = width, smile, open_, round_
        self.skew, self.sneer, self.tilt, self.lift, self.press = skew, sneer, tilt, lift, press
        self.teeth_show = teeth_show

    def rows(self, u: float) -> tuple[float, float]:
        """Return (upper_el, lower_el) elevation offsets (radians) for column u."""
        w = self.width
        uu = u
        # base line, nearly straight; smile bends the corners
        line = -0.012 * uu * uu + 0.01 * uu * 0.4
        line += self.smile * 0.095 * (uu * uu) - self.smile * 0.012
        line += self.tilt * 0.05 * uu
        line += self.lift * 0.03
        prof = max(0.0, 1.0 - uu * uu) ** 0.7
        h = 0.016 * prof + self.open * 0.16 * max(0.0, 1.0 - uu * uu) ** 0.9
        h += self.round * 0.12 * max(0.0, 1.0 - (uu / 0.62) ** 2) ** 0.5 if abs(uu) < 0.62 else 0.0
        h *= (1.0 - 0.75 * self.press)
        up = line + h * 0.30
        lo = line - h * 0.70
        # sneer lifts the upper lip on the left side
        up += self.sneer * 0.045 * smoothstep(-0.1, 0.8, uu) * prof
        return up, lo

    def az(self, u: float) -> float:
        w = self.width * (1.0 - 0.38 * self.round) * (1.0 - 0.2 * self.press)
        return (u * MOUTH_HALF * w) + self.skew * 0.06


MOUTH_SHAPES = {
    'neutral': MouthShape(smile=0.55, tilt=0.18),
    'blink': MouthShape(smile=0.55, tilt=0.18),
    'talk': MouthShape(open_=0.75, width=0.88, smile=0.3),
    'happy': MouthShape(smile=1.35, width=1.12, open_=0.24),
    'sad': MouthShape(smile=-1.2, width=0.84, open_=0.06),
    'angry': MouthShape(smile=-0.62, open_=0.38, width=1.06, teeth_show=1.0, press=0.0),
    'sleepy': MouthShape(open_=0.22, width=0.78, smile=-0.15, skew=-0.25),
    'disgusted': MouthShape(smile=-0.45, sneer=1.0, width=0.95, tilt=0.4, open_=0.12),
    'flirty': MouthShape(smile=0.45, tilt=0.55, width=0.9, skew=0.5),
    'shocked': MouthShape(round_=1.0, open_=0.42, width=0.95),
    'focused': MouthShape(press=1.0, width=0.82, skew=-0.55, smile=-0.25),
}


def _mouth_positions(ms: MouthShape) -> list[Vector]:
    out = []
    for row in range(3):
        for c in range(MOUTH_COLS):
            u = -1.0 + 2.0 * c / (MOUTH_COLS - 1)
            up, lo = ms.rows(u)
            el = MOUTH_EL + (up if row == 0 else (up + lo) * 0.5 if row == 1 else lo)
            out.append(drawn_point(ms.az(u), el, 0.0022))
    return out


# (u, scale, length, tilt, from the lower lip): the stubby one that always pokes up, and a small one above it
TEETH = [(0.50, 1.25, 0.016, 0.06, True), (-0.34, 0.75, 0.009, -0.08, False)]


def _teeth_positions(ms: MouthShape) -> list[Vector]:
    """Two crooked teeth on the lip line (8 verts each)."""
    out = []
    for (u, sc, ln, tilt, lower) in TEETH:
        up, lo = ms.rows(u)
        az = ms.az(u)
        el_top = MOUTH_EL + (lo - 0.012 if lower else up + 0.012)
        top = drawn_point(az, el_top, 0.0050)
        nrm = surface_normal(az, el_top)
        way = 0.1 if lower else -0.1
        dn = (surface(az, el_top + way, 0.0) - surface(az, el_top, 0.0)).normalized()
        side = nrm.cross(dn).normalized()
        dn = (dn + side * tilt).normalized()
        length = ln * (1.0 + 0.6 * ms.teeth_show) * sc
        hw = 0.0078 * sc
        corners = []
        for depth in (0.0, -0.0060):
            for (s_, d_) in ((-1, 0), (1, 0), (0.60, 1), (-0.60, 1)):
                corners.append(top + side * (hw * s_) + dn * (length * d_) + nrm * depth)
        out.extend(corners)
    return out


def mouth_build(p: Part) -> None:
    base = MOUTH_SHAPES['neutral']
    pos = _mouth_positions(base)
    start = len(p.co)
    for q in pos:
        p.v(q, (1.0, 1.0, 1.0), 0.0, 'mouth')
    rows = [list(range(start + r * MOUTH_COLS, start + (r + 1) * MOUTH_COLS)) for r in range(3)]
    # rows are top->bottom; the decal must face outward (+normal): connect bottom->top
    for r in range(2):
        a, b = rows[r + 1], rows[r]
        for j in range(MOUTH_COLS - 1):
            p.f((a[j], a[j + 1], b[j + 1], b[j]), 'Mouth')
    tstart = len(p.co)
    for q in _teeth_positions(base):
        p.v(q, (1.0, 1.0, 1.0), 0.0, 'mouth')
    for t in range(len(TEETH)):
        o = tstart + t * 8
        front = [o + 0, o + 1, o + 2, o + 3]
        back = [o + 4, o + 5, o + 6, o + 7]
        p.f((front[0], front[3], front[2], front[1]), 'Teeth')
        for k in range(4):
            k2 = (k + 1) % 4
            p.f((front[k], front[k2], back[k2], back[k]), 'Teeth')
    p._mouth_range = (start, start + 3 * MOUTH_COLS)
    p._teeth_range = (tstart, tstart + 8 * len(TEETH))


# ------------------------------------------------------------------------------------------------ brows

BROW_COLS = 8
BROW_ROWS = ((0.5, 0.001), (0.22, 0.0085), (-0.22, 0.0085), (-0.5, 0.001))   # (across, height off the skin)


class BrowShape:
    def __init__(self, inner=0.0, outer=0.0, raise_=0.0, squeeze=0.0, thick=1.0):
        self.inner, self.outer, self.raise_, self.squeeze, self.thick = inner, outer, raise_, squeeze, thick


BROW_SHAPES = {
    'neutral': ({'L': BrowShape(inner=0.02), 'R': BrowShape(inner=0.0, outer=-0.01)}),
    'blink': ({'L': BrowShape(raise_=-0.03), 'R': BrowShape(raise_=-0.03)}),
    'talk': ({'L': BrowShape(raise_=0.03), 'R': BrowShape(raise_=0.02)}),
    'happy': ({'L': BrowShape(raise_=0.08, inner=0.03, outer=0.0), 'R': BrowShape(raise_=0.08, inner=0.03)}),
    'sad': ({'L': BrowShape(inner=0.19, outer=-0.06, raise_=0.01), 'R': BrowShape(inner=0.19, outer=-0.06)}),
    'angry': ({'L': BrowShape(inner=-0.20, outer=0.06, squeeze=0.05), 'R': BrowShape(inner=-0.20, outer=0.06,
                                                                                    squeeze=0.05)}),
    'sleepy': ({'L': BrowShape(raise_=-0.05, outer=-0.04), 'R': BrowShape(raise_=-0.05, outer=-0.04)}),
    'disgusted': ({'L': BrowShape(inner=-0.10, raise_=-0.03, squeeze=0.02), 'R': BrowShape(raise_=0.05, inner=0.05)}),
    'flirty': ({'L': BrowShape(raise_=0.10, outer=0.03), 'R': BrowShape(raise_=-0.02, inner=-0.03)}),
    'shocked': ({'L': BrowShape(raise_=0.20, inner=0.05), 'R': BrowShape(raise_=0.20, inner=0.05)}),
    'focused': ({'L': BrowShape(inner=-0.07, raise_=-0.03, squeeze=0.03), 'R': BrowShape(inner=-0.06,
                                                                                     raise_=-0.03, squeeze=0.03)}),
}


def _brow_positions(shapes: dict) -> list[Vector]:
    out = []
    for side in ('L', 'R'):
        sx = 1 if side == 'L' else -1
        bs: BrowShape = shapes[side]
        for across, lift in BROW_ROWS:
            for c in range(BROW_COLS):
                u = c / (BROW_COLS - 1)  # 0 = inner, 1 = outer
                az = sx * (EYE_AZ - 0.33 + u * 0.62 - bs.squeeze * (1 - u))
                el = 0.50 + bs.raise_ + bs.inner * (1 - u) + bs.outer * u - 0.16 * (u - 0.40) ** 2
                th = 0.105 * bs.thick * (1.0 - 0.75 * abs(2 * u - 0.8) ** 3 / 1.728)
                ends = min(1.0, 4.0 * u + 0.15, 4.0 * (1 - u) + 0.15)
                out.append(drawn_point(az, el + th * across, lift * ends + 0.0004))
    return out


def brows_build(p: Part) -> None:
    pos = _brow_positions(BROW_SHAPES['neutral'])
    start = len(p.co)
    for q in pos:
        p.v(q, (1.0, 1.0, 1.0), 0.0, 'brow')
    n = len(BROW_ROWS)
    for s in range(2):
        o = start + s * n * BROW_COLS
        rows = [list(range(o + k * BROW_COLS, o + (k + 1) * BROW_COLS)) for k in range(n)][::-1]  # bottom to top
        grid(p, rows, 'Hair', close_u=False, flip=s == 1)
    p._brow_range = (start, start + 2 * n * BROW_COLS)


# ------------------------------------------------------------------------------------------------ head keys

def _jaw_zone(q: Vector) -> float:
    """0..1 how much a head vertex belongs to the lower jaw/chin."""
    mouth_z = surface(0.0, MOUTH_EL).z
    below = smoothstep(mouth_z + 0.010, mouth_z - 0.024, q.z)
    frontness = smoothstep(0.03, -0.09, q.y)
    return below * frontness


def _skin_jaw(q: Vector) -> float:
    """Jaw weight of the skin right behind q, blended across its facet exactly as the skin itself is. Lips and teeth use
    it: every clip holds the jaw a little open, and any other weight would drag them through the skin."""
    u = (q - HC).normalized()
    hit, _, tri, _ = _drawn().ray_cast(HC + u, -u)
    if hit is None:
        return 0.0
    pts, tris = _drawn_grid()
    a, b, c = (pts[i] for i in tris[tri])
    n = (b - a).cross(c - a)
    wa, wb = (b - hit).cross(c - hit).dot(n) / n.dot(n), (c - hit).cross(a - hit).dot(n) / n.dot(n)
    return clamp(wa * _jaw_zone(a) + wb * _jaw_zone(b) + (1.0 - wa - wb) * _jaw_zone(c), 0.0, 1.0)


def head_shape_keys(p: Part) -> None:
    """Fill p.keys for every FACE_MORPH (exact decal targets + soft facial deformation)."""
    from .consts import FACE_MORPHS
    ms0, ts0 = p._mouth_range, p._teeth_range
    bs0 = p._brow_range
    base_m = _mouth_positions(MOUTH_SHAPES['neutral'])
    base_t = _teeth_positions(MOUTH_SHAPES['neutral'])
    for name in FACE_MORPHS:
        co = [c.copy() for c in p.co]
        ms = MOUTH_SHAPES.get(name, MOUTH_SHAPES['neutral'])
        mpos = _mouth_positions(ms)
        tpos = _teeth_positions(ms)
        bpos = _brow_positions(BROW_SHAPES.get(name, BROW_SHAPES['neutral']))
        for i, q in enumerate(mpos):
            co[ms0[0] + i] = q
        for i, q in enumerate(tpos):
            co[ts0[0] + i] = q
        for i, q in enumerate(bpos):
            co[bs0[0] + i] = q
        # soft deformation of the skull surface around the mouth: follow mean lower-lip motion in the jaw zone
        dl = V((0, 0, 0))
        for c in range(MOUTH_COLS):
            dl += mpos[2 * MOUTH_COLS + c] - base_m[2 * MOUTH_COLS + c]
        dl /= MOUTH_COLS
        cheek_up = {'happy': 0.009, 'flirty': 0.004, 'disgusted': 0.005, 'angry': 0.002}.get(name, 0.0)
        for i in range(len(p.co)):
            tag = p.tag[i]
            if tag not in ('head',):
                continue
            q = p.co[i]
            jz = _jaw_zone(q)
            if jz > 0 and dl.length > 1e-6:
                co[i] = co[i] + dl * jz * 0.85
            if cheek_up:
                for sx in (1, -1):
                    if name == 'flirty' and sx == -1:
                        continue
                    if name == 'disgusted' and sx == -1:
                        continue
                    ck = surface(0.36 * sx, -0.38)
                    k = smoothstep(0.05, 0.0, (q - ck).length)
                    co[i] = co[i] + V((0, -0.3, 1.0)).normalized() * cheek_up * k
            if name == 'disgusted':
                nz = surface(0.05, -0.12)
                k = smoothstep(0.035, 0.0, (q - nz).length)
                co[i] = co[i] + V((0, 0.1, 1.0)) * 0.004 * k
        p.keys[name] = co


# ------------------------------------------------------------------------------------------------ eyes

class EyeStyle:
    def __init__(self, r_l, r_r, up_l, up_r, lo_l=-58.0, lo_r=-58.0, tilt=6.0, iris=0.58, pupil=0.42,
                 drop_r=0.0, gaze_r=(0.0, 0.0), dark_iris=False):
        self.r = {'L': r_l, 'R': r_r}
        self.up = {'L': up_l, 'R': up_r}
        self.lo = {'L': lo_l, 'R': lo_r}
        self.tilt, self.iris, self.pupil = tilt, iris, pupil
        self.drop = {'L': 0.0, 'R': drop_r}
        self.gaze = {'L': (0.0, 0.0), 'R': gaze_r}
        self.dark_iris = dark_iris


EYE_STYLE_DEFS = {
    'droopy': EyeStyle(EYE_R, EYE_R, 14.0, 14.0, tilt=5.0, iris=0.46, pupil=0.45),
    'wide': EyeStyle(0.054, 0.054, 46.0, 46.0, lo_l=-66, lo_r=-66, tilt=0.0, iris=0.42, pupil=0.42),
    'mismatched': EyeStyle(0.055, 0.041, 32.0, 6.0, lo_l=-62, lo_r=-58, tilt=4.0, iris=0.45, drop_r=0.012,
                           gaze_r=(9.0, -4.0)),
    'sleepy': EyeStyle(0.049, 0.049, -4.0, -4.0, lo_l=-58, lo_r=-58, tilt=3.0, iris=0.46, pupil=0.45),
    'beady': EyeStyle(0.040, 0.040, 40.0, 40.0, lo_l=-66, lo_r=-66, tilt=0.0, iris=0.62, pupil=0.62,
                      dark_iris=True),
}

# Expression lid modifiers: (d_upper, d_tilt, d_lower, iris_scale, absolute_close)
LID_EXPR = {
    'blink': None,
    'talk': (3.0, 0.0, 0.0, 1.0),
    'happy': (4.0, -6.0, 30.0, 1.0),
    'sad': (-6.0, 16.0, -2.0, 1.05),
    'angry': (-10.0, -22.0, 12.0, 0.95),
    'sleepy': (-24.0, 2.0, 8.0, 1.0),
    'disgusted': (-14.0, -8.0, 22.0, 0.95),
    'flirty': (-6.0, -4.0, 6.0, 1.0),
    'shocked': (30.0, 0.0, -12.0, 0.72),
    'focused': (-10.0, -9.0, 14.0, 0.9),
}
# how much each expression already closes the lids (runtime scales blink by 1 - closure)
LID_CLOSURE = {'sleepy': 0.5, 'focused': 0.25, 'disgusted': 0.3, 'angry': 0.2, 'happy': 0.3, 'flirty': 0.2}

LID_SEGS = 12
EYE_SEGS = 14
IRIS_SEGS = 14


def _eye_frame(side: str, st: EyeStyle):
    sx = 1 if side == 'L' else -1
    az = EYE_AZ * sx
    el = EYE_EL - st.drop[side] * 2.0
    d = dir_from_angles(az, el)
    r = st.r[side]
    # the front of the lid shell sits where the sculpt's closed eye bulges to
    center = HC + d * (SKULL.radius(az, el) - r * 1.06)
    f = (d * 0.40 + V((0, -1, 0)) * 0.60).normalized()
    up = V((0, 0, 1))
    side_v = up.cross(f).normalized()  # points to the character's right when f = -Y?  (0,0,1)x(0,-1,0)=(1,0,0)
    up = f.cross(side_v).normalized()
    return center, f, up, side_v, r, sx


def _sph(center, f, up, sv, rad, lon_deg, lat_deg):
    lo, la = math.radians(lon_deg), math.radians(lat_deg)
    return center + (f * (math.cos(la) * math.cos(lo)) + sv * (math.cos(la) * math.sin(lo)) + up * math.sin(la)) * rad


def _lid_positions(side, st: EyeStyle, upper_deg, lower_deg, tilt_deg):
    """Upper + lower lid shell vertices: rows from the edge (lash line) back into the head."""
    center, f, up, sv, r, sx = _eye_frame(side, st)
    tilt = math.radians(tilt_deg * sx)  # positive tilt = inner corner up (towards the nose)
    rot = Matrix.Rotation(-tilt, 3, f)
    u2, sv2 = rot @ up, rot @ sv
    out = []
    for lid, edge, top in (('U', upper_deg, 88.0), ('L', lower_deg, -88.0)):
        rad = r * (1.13 if lid == 'U' else 1.09)
        lats = [edge + (top - edge) * t for t in ((0.0, 0.4, 1.0) if lid == 'U' else (0.0, 1.0))]
        for ri, la in enumerate(lats):
            for j in range(LID_SEGS + 1):
                lo = -100.0 + 200.0 * j / LID_SEGS
                bend = 6.0 * (1.0 - (lo / 100.0) ** 2) if lid == 'U' else -4.0 * (1.0 - (lo / 100.0) ** 2)
                out.append(_sph(center, f, u2, sv2, rad * (0.985 if ri == 0 else 1.0), lo, la + (bend if ri == 0 else 0)))
        # inner rim row (lid thickness, tucked toward the eyeball)
        for j in range(LID_SEGS + 1):
            lo = -100.0 + 200.0 * j / LID_SEGS
            bend = 6.0 * (1.0 - (lo / 100.0) ** 2) if lid == 'U' else -4.0 * (1.0 - (lo / 100.0) ** 2)
            out.append(_sph(center, f, u2, sv2, r * 1.015, lo, edge + bend + (-3.0 if lid == 'U' else 3.0)))
    return out


def _iris_positions(side, st: EyeStyle, scale=1.0):
    center, f, up, sv, r, sx = _eye_frame(side, st)
    gx, gy = st.gaze[side]
    # aim irises straight ahead (-Y) with optional lazy-eye offset
    g = V((0, -1, 0))
    g = (Matrix.Rotation(math.radians(gx * sx), 3, 'Z') @ Matrix.Rotation(math.radians(gy), 3, 'X') @ g).normalized()
    up2 = (V((0, 0, 1)) - g * g.z).normalized()
    sv2 = up2.cross(g).normalized()
    ir = st.iris * scale
    out = [center + g * (r * 1.004)]
    for k, frac in enumerate((st.pupil, 1.0)):
        ang = math.asin(min(0.95, ir * frac))
        for j in range(IRIS_SEGS):
            th = 2 * math.pi * j / IRIS_SEGS
            d = (g * math.cos(ang) + (up2 * math.cos(th) + sv2 * math.sin(th)) * math.sin(ang))
            out.append(center + d * (r * 1.004))
    return out


def build_eyes(style: str) -> Part:
    st = EYE_STYLE_DEFS[style]
    p = Part('Eyes_' + style)
    p.no_build = True
    p._lid_ranges = {}
    p._iris_ranges = {}
    for side in ('L', 'R'):
        center, f, up, sv, r, sx = _eye_frame(side, st)
        # eyeball: front dome (white), slightly squashed in depth
        fr = Matrix((sv, up, f)).transposed()  # columns: x=sv, y=up, z=f  -> local Z = forward
        ellipsoid(p, center, (r, r * 1.04, r * 0.92), EYE_SEGS, 6, 'EyeWhite', frame=fr,
                  lat_range=(-0.25, math.pi / 2), cap_bottom=False, colfn=lambda q: (0.97, 0.97, 0.92), tag='eyeball')
        # iris + pupil (vertex colour pupil)
        ip = _iris_positions(side, st)
        i0 = len(p.co)
        dark = (0.10, 0.08, 0.08)
        ring_cols = [dark, (1.0, 1.0, 1.0) if not st.dark_iris else (0.35, 0.3, 0.3)]
        p.v(ip[0], dark, 0.0, 'iris')
        rings = []
        for k in range(2):
            row = [p.v(ip[1 + k * IRIS_SEGS + j], ring_cols[k], 0.0, 'iris') for j in range(IRIS_SEGS)]
            rings.append(row)
        fan(p, rings[0], i0, 'Iris')
        grid(p, rings, 'Iris')
        p._iris_ranges[side] = (i0, len(p.co))
        # lids
        lp = _lid_positions(side, st, st.up[side], st.lo[side], st.tilt)
        l0 = len(p.co)
        n = LID_SEGS + 1
        # upper lid rows: 4 shell rows + rim row ; lower likewise
        idx = 0
        for lid in ('U', 'L'):
            shell = []
            for ri in range(3 if lid == 'U' else 2):
                lash = ri == 0
                col = (0.34, 0.27, 0.31) if lash else (0.80, 0.70, 0.76)
                if lid == 'L' and lash:
                    col = (0.62, 0.55, 0.58)
                shell.append([p.v(lp[idx + j], col, 0.0, 'lid' + lid) for j in range(n)])
                idx += n
            rim = [p.v(lp[idx + j], (0.30, 0.26, 0.28) if lid == 'U' else (0.6, 0.52, 0.55), 0.0, 'lid' + lid)
                   for j in range(n)]
            idx += n
            rows = [rim] + shell
            flip = (lid == 'L')
            if side == 'R':
                flip = not flip
            grid(p, rows, 'Skin', close_u=False, flip=not flip)
        p._lid_ranges[side] = (l0, len(p.co))
    return p


def eye_shape_keys(p: Part, style: str) -> None:
    from .consts import FACE_MORPHS
    st = EYE_STYLE_DEFS[style]
    for name in FACE_MORPHS:
        co = [c.copy() for c in p.co]
        for side in ('L', 'R'):
            up, lo, tilt = st.up[side], st.lo[side], st.tilt
            iris_scale = 1.0
            mod = LID_EXPR.get(name)
            if name == 'blink':
                up, lo, tilt = -34.0, -36.0, 0.0
            elif mod is not None:
                du, dt, dl, iris_scale = mod
                if name == 'flirty' and side == 'L':
                    du, dl = -30.0, 20.0  # a lazy half-wink
                if name == 'disgusted' and side == 'R':
                    du, dl = du * 0.4, dl * 0.4
                up = clamp(up + du, -30.0, 70.0)
                lo = clamp(lo + dl, -80.0, -20.0)
                if up - lo < 8:
                    up = lo + 8
                tilt = tilt + dt
            lp = _lid_positions(side, st, up, lo, tilt)
            a, b = p._lid_ranges[side]
            for i in range(a, b):
                co[i] = lp[i - a]
            if iris_scale != 1.0:
                ip = _iris_positions(side, st, iris_scale)
                a, b = p._iris_ranges[side]
                for i in range(a, b):
                    co[i] = ip[i - a]
        p.keys[name] = co


# ------------------------------------------------------------------------------------------------ weights

def head_weights(co: Vector, tag: str) -> dict:
    """Head/jaw/neck/chest weights for every vertex of the Head mesh."""
    if tag == 'neck':
        t1 = smoothstep(1.17, 1.23, co.z)
        t2 = smoothstep(1.29, 1.34, co.z)
        return {'chest': 1.0 - t1, 'neck': t1 * (1.0 - t2), 'head': t1 * t2}
    if tag == 'mouth':          # lips and teeth
        t = _skin_jaw(co)
        return {'head': 1.0 - t, 'jaw': t}
    if tag in ('brow', 'ear'):
        return {'head': 1.0}
    jz = _jaw_zone(co)
    w = {'head': 1.0 - jz, 'jaw': jz}
    # bottom of the skull blends into the neck so nods bend smoothly
    nb = smoothstep(HC.z - 0.10, HC.z - 0.19, co.z) * smoothstep(-0.05, 0.06, co.y)
    if nb > 0:
        w = {k: v * (1 - nb * 0.5) for k, v in w.items()}
        w['neck'] = nb * 0.5
    return w
