"""Decor & yard: plants, rugs, the ancestor portrait (wall), headstone, gnarled tree."""
from __future__ import annotations

import math
from typing import List, Tuple

import bmesh
from mathutils import Vector

from common import dims
from common import shapes as S
from common.catalog import Spec
from common.model import Model
from common.rng import Jitter

from .registry import builder
from .sculpt import add_sculpt


def _pot(m: Model, r: float, h: float, mat: str = 'Terracotta', soil: str = 'SoilDark') -> None:
    prof = [(r * 0.62, 0.0), (r * 0.66, 0.012), (r * 0.9, h * 0.8), (r * 1.02, h * 0.82), (r * 1.05, h * 0.96),
            (r * 0.95, h), (r * 0.9, h * 0.93), (0.0, h * 0.9)]
    m.add(S.lathe(prof, 16), mat)
    m.add(S.cylinder(r * 0.88, 0.01, 14, 0.0, base=(0, 0, h * 0.9 - 0.004)), soil)


@builder('plant_deadfern')
def plant_deadfern(m: Model, spec: Spec) -> None:
    """Chipped terracotta pot on a saucer with a fern that has given up: long fronds arch up and flop over the rim,
    two crispy fiddleheads still trying, a couple of fronds already on the floor."""
    j = m.rng
    h = 0.38
    _pot(m, 0.2, h)
    m.add(S.lathe([(0.0, 0.0), (0.24, 0.0), (0.255, 0.022), (0.23, 0.03), (0.0, 0.026)], 18), 'Terracotta')
    # chip out of the rim (dark notch) + hairline crack
    m.add(S.box(0.06, 0.03, 0.035, 0.008, 1, loc=(0.09, -0.185, h - 0.01), rot=(0, 20, 25)), 'SoilDark')
    m.add(S.tube([(0.02, -0.2, h - 0.03), (0.035, -0.198, h - 0.1), (0.015, -0.193, h - 0.16), (0.03, -0.188, h - 0.22)],
                 0.0035, 3), 'SoilDark')
    jf = j.fork('fronds')
    n = 10
    for k in range(n):
        yaw = 360 * k / n + jf.sym(12)
        L = jf.uniform(0.6, 0.72)
        pitch = jf.uniform(48, 62)
        droop = jf.uniform(0.42, 0.56)
        mat = ('FernDead', 'FernBrown', 'Straw')[k % 3]
        m.add(S.frond(L, droop, 0.1, 7, base=(0, 0, h * 0.92), yaw=yaw, pitch=pitch, curl=0.035), mat)
    for k in range(3):
        yaw = 120 * k + 40 + jf.sym(10)
        m.add(S.frond(0.64, 0.16, 0.085, 7, base=(0, 0, h * 0.92), yaw=yaw, pitch=84, curl=0.02),
              'FernDead' if k else 'Straw')
    # two fiddleheads: stems rising from the soil ending in tight dry spirals
    for k, (x, y, hh) in enumerate(((0.04, 0.03, 0.42), (-0.05, -0.02, 0.36))):
        stem = S.catmull([(x, y, h * 0.9), (x * 1.5, y * 1.5, h + hh * 0.5), (x * 2.2, y * 2.2, h + hh)], 3)
        m.add(S.tube(stem, 0.007, 4), 'FernDead')
        top = stem[-1]
        sp = S.spiral(0.005, 0.034, 1.4, 12, center=(top.x - 0.034, top.y, top.z), plane='XZ', a0=0)
        coil = S.tube(sp, 0.0075, 4)
        S.rotate(coil, (0, 0, 40 + 110 * k), pivot=(top.x, top.y, top.z))
        m.add(coil, 'FernBrown')
    # fallen fronds + loose leaflets on the floor
    for k, (x, y, yaw) in enumerate(((0.33, -0.25, 200), (-0.3, -0.3, 125), (0.12, 0.36, 300))):
        fr = S.frond(0.36, 0.0, 0.07, 6, base=(0, 0, 0), yaw=0, pitch=0)
        S.rotate(fr, (0, 0, yaw))
        m.add(S.translate(fr, (x, y, 0.012)), 'FernBrown' if k % 2 else 'FernDead')


@builder('plant_carnivorous')
def plant_carnivorous(m: Model, spec: Spec) -> None:
    j = m.rng
    h = 0.42
    _pot(m, 0.23, h, 'PotPurple', 'SoilDark')
    # big leaves at the base
    for k in range(6):
        yaw = 60 * k + j.sym(10)
        m.add(S.frond(0.32, 0.2, 0.1, 3, base=(0, 0, h * 0.9), yaw=yaw, pitch=40), 'PlantGreen')
    heads = [((0.0, 0.0), (0.05, -0.12, 1.08), 0), ((0.06, 0.03), (0.3, 0.05, 0.86), 1), ((-0.05, 0.02), (-0.27, -0.02, 0.92), 2)]
    for (bx, by), (hx, hy, hz), idx in heads:
        stalk = S.catmull([(bx, by, h * 0.88), (bx + (hx - bx) * 0.2, by + 0.06, h + 0.2), (hx * 0.7, hy * 0.5 + 0.08, hz - 0.2),
                           (hx, hy + 0.05, hz - 0.06)], 3)
        radii = [0.022 - 0.01 * i / (len(stalk) - 1) for i in range(len(stalk))]
        m.add(S.tube(stalk, radii=radii, segs=6), 'PlantGreen')
        yaw = math.degrees(math.atan2(hx, -hy)) if (hx or hy) else 0
        _flytrap(m, (hx, hy, hz), yaw + j.sym(15), 0.12 if idx == 0 else 0.1, j.fork(f'h{idx}'), idx == 0)


def _flytrap(m: Model, at: Tuple[float, float, float], yaw: float, s: float, j: Jitter, bone: bool) -> None:
    """Two toothy jaws opening toward -Y (before yaw), purple insides."""
    parts_g, parts_p, teeth = [], [], []
    for side, ang in ((1, 32), (-1, -28)):
        jaw = S.sphere(s, 12, 6, scale=(1.0, 0.75, 0.32))
        # keep the half facing the gape
        bm = jaw
        for v in bm.verts:
            if v.co.z * side < 0:
                v.co.z *= 0.15
        S.rotate(bm, (ang, 0, 0))
        parts_g.append(bm)
        inner = S.sphere(s * 0.9, 10, 5, scale=(0.95, 0.7, 0.18))
        S.rotate(inner, (ang, 0, 0))
        S.translate(inner, (0, 0, side * 0.006))
        parts_p.append(inner)
        for k in range(7):
            a = math.pi * (k + 0.5) / 7
            tx = math.cos(a) * s * 0.92
            ty = -math.sin(a) * s * 0.7
            tooth = S.cone(0.008, 0.035, 4, base=(0, 0, 0), rot=(0 if side > 0 else 180, 0, 0))
            S.translate(tooth, (tx, ty, 0.0))
            S.rotate(tooth, (ang, 0, 0))
            teeth.append(tooth)
    g = S.merge(*parts_g)
    p = S.merge(*parts_p)
    t = S.merge(*teeth)
    for bm in (g, p, t):
        S.rotate(bm, (0, 0, yaw))
        S.translate(bm, at)
    m.add(g, 'PlantGreen')
    m.add(p, 'PlantPurple')
    m.add(t, 'Teeth')
    if bone:
        b = S.bone(0.16, 0.012, 1.9, segs=6)
        S.rotate(b, (0, 15, yaw + 90))
        m.add(S.translate(b, at), 'Bone')


def _ring_points(a: float, b: float, n: int, z: float, nexp: float = 2.0) -> List[Tuple[float, float, float]]:
    return [(x, y, z) for x, y in S.superellipse_pts(a, b, nexp, n)]


@builder('rug_rag')
def rug_rag(m: Model, spec: Spec) -> None:
    """Braided oval: flattened twisted coils laid edge to edge, tintable main colour + rag accents."""
    j = m.rng
    A, B = 0.94, 0.72
    rings = 10
    mats = ['Paint', 'RugB', 'Paint', 'RugC', 'Paint', 'RugD', 'Paint', 'RugB', 'Paint', 'RugD']
    r = 0.04
    z = 0.0105
    m.add(S.translate(S.prism(S.superellipse_pts(0.22, 0.04, 2.0, 12), 0.016, 0.004, 1, plane='XY'), (0, 0, 0.0)), 'RugC')
    for k in range(rings):
        da = 0.22 + (A - 0.22 - r) * k / (rings - 1)
        db = 0.04 + (B - 0.04 - r) * k / (rings - 1)
        n = int(26 + 26 * k / (rings - 1))
        pts = _ring_points(da, db, n, z)
        m.add(S.tube(pts, r, 4, closed=True, scale_xy=(1.0, 0.26), twist=0.6), mats[k % len(mats)])


@builder('rug_funeral')
def rug_funeral(m: Model, spec: Spec) -> None:
    j = m.rng
    L, W, T = 2.86, 1.86, 0.012
    m.add(S.box(L, W, T, 0.004, 1, base=(0, 0, 0)))
    g = 'RugGold'
    z = T

    def frame(lx: float, wy: float, w: float, mat: str, dz: float = 0.002) -> None:
        for sy in (-1, 1):
            m.add(S.box(lx, w, dz, 0.0, 0, base=(0, sy * (wy / 2 - w / 2), z)), mat)
        for sx in (-1, 1):
            m.add(S.box(w, wy - 2 * w, dz, 0.0, 0, base=(sx * (lx / 2 - w / 2), 0, z)), mat)

    frame(L - 0.12, W - 0.12, 0.05, g)
    frame(L - 0.3, W - 0.3, 0.025, 'RugB')
    frame(L - 0.42, W - 0.42, 0.015, g)
    # central medallion: stacked diamonds and an oval ring
    for k, (s, mat) in enumerate(((0.62, g), (0.48, 'RugB'), (0.34, g), (0.18, 'RugB'))):
        pts = [(s * 1.6, 0.0), (0.0, s), (-s * 1.6, 0.0), (0.0, -s)]
        m.add(S.translate(S.prism(pts, 0.002, 0.0, 0, plane='XY'), (0, 0, z + 0.0005 * k)), mat)
    m.add(S.tube([(x, y, z + 0.004) for x, y in S.superellipse_pts(0.75, 0.46, 2.0, 32)], 0.012, 3, closed=True,
                 scale_xy=(1.0, 0.3)), g)
    # corner fans
    for sx in (-1, 1):
        for sy in (-1, 1):
            pts = [(0.0, 0.0), (0.3, 0.0), (0.0, 0.3)]
            fan = S.prism(pts, 0.002, 0.0, 0, plane='XY')
            for v in fan.verts:
                v.co.x *= -sx
                v.co.y *= -sy
            bmesh.ops.recalc_face_normals(fan, faces=fan.faces)
            m.add(S.translate(fan, (sx * (L / 2 - 0.24), sy * (W / 2 - 0.24), z)), g)
    # fringe on the short ends
    for sx in (-1, 1):
        for k in range(22):
            y = -W / 2 + 0.06 + k * (W - 0.12) / 21
            m.add(S.box(0.07, 0.012, 0.004, 0.0, 0, base=(sx * (L / 2 + 0.03), y, 0.0), rot=(0, 0, j.sym(8))), 'Lace')


@builder('painting_greatgrand')
def painting_greatgrand(m: Model, spec: Spec) -> None:
    """Wall item: back flat at y=0 (wall surface), projecting toward -Y (front); centred at z=1.6."""
    j = m.rng
    cz = 1.6
    W, H, D = 0.7, 0.9, 0.06
    fw = 0.075
    # gilded frame: four bevelled bars + inner lip + corner rosettes + crest
    for sz in (-1, 1):
        m.add(S.box(W, D, fw, 0.02, 2, base=(0, -D / 2, cz + sz * (H / 2 - fw / 2) - fw / 2)), 'Gold')
    for sx in (-1, 1):
        m.add(S.box(fw, D, H - 2 * fw, 0.02, 2, base=(sx * (W / 2 - fw / 2), -D / 2, cz - (H - 2 * fw) / 2)), 'Gold')
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.add(S.sphere(0.03, 8, 6, loc=(sx * (W / 2 - fw / 2), -D - 0.004, cz + sz * (H / 2 - fw / 2)), scale=(1, 0.5, 1)),
                  'Gold')
    crest = S.prism([(-0.14, 0.0), (0.14, 0.0), (0.08, 0.05), (0.0, 0.09), (-0.08, 0.05)], 0.04, 0.01, 1, plane='XZ')
    m.add(S.translate(crest, (0, -0.025, cz + H / 2 - 0.01)), 'Gold')
    # canvas + the stern ancestor in low relief
    cw, ch = W - 2 * fw + 0.01, H - 2 * fw + 0.01
    m.add(S.box(cw, 0.01, ch, 0.0, 0, base=(0, -0.012, cz - ch / 2)), 'Plum')
    yb = -0.017
    shoulders = S.superellipsoid(0.2, 0.02, 0.12, 0.6, 0.6, 12, 6, loc=(0, yb, cz - 0.27))
    m.add(shoulders, 'Black')
    m.add(S.prism([(-0.04, 0.0), (0.04, 0.0), (0.0, -0.09)], 0.01, 0.0, 0, plane='XZ', loc=(0, yb - 0.022, cz - 0.15)), 'Lace')
    m.add(S.superellipsoid(0.11, 0.025, 0.14, 0.8, 0.8, 12, 8, loc=(0, yb - 0.005, cz - 0.02)), 'Skin')
    # top hat
    m.add(S.box(0.2, 0.02, 0.025, 0.004, 1, base=(0, yb - 0.01, cz + 0.11)), 'Black')
    m.add(S.box(0.14, 0.02, 0.15, 0.006, 1, base=(0, yb - 0.01, cz + 0.13)), 'Black')
    m.add(S.box(0.142, 0.022, 0.02, 0.002, 1, base=(0, yb - 0.01, cz + 0.14)), 'BloodWine')
    # droopy left eye; empty right socket with a monocle; mustache; stitched brow
    m.add(S.sphere(0.022, 8, 6, loc=(-0.045, yb - 0.028, cz + 0.01), scale=(1, 0.4, 0.7)), 'Porcelain')
    m.add(S.sphere(0.009, 6, 4, loc=(-0.045, yb - 0.036, cz + 0.006), scale=(1, 0.4, 1)), 'Black')
    m.add(S.box(0.05, 0.01, 0.012, 0.003, 1, loc=(-0.045, yb - 0.034, cz + 0.026), rot=(0, -8, 0)), 'SkinDark')
    m.add(S.sphere(0.022, 8, 6, loc=(0.045, yb - 0.026, cz + 0.01), scale=(1, 0.3, 0.8)), 'Black')
    m.add(S.torus(0.028, 0.004, 12, 3, loc=(0.045, yb - 0.034, cz + 0.01), rot=(90, 0, 0)), 'Gold')
    m.add(S.tube([(0.07, yb - 0.034, cz - 0.015), (0.08, yb - 0.03, cz - 0.08), (0.06, yb - 0.025, cz - 0.15)], 0.0015, 3), 'Gold')
    must = S.tube([(-0.07, yb - 0.03, cz - 0.07), (-0.03, yb - 0.034, cz - 0.05), (0.0, yb - 0.034, cz - 0.06),
                   (0.03, yb - 0.034, cz - 0.05), (0.07, yb - 0.03, cz - 0.07)], 0.011, 5, scale_xy=(1, 0.5))
    m.add(must, 'Charcoal')
    m.add(S.stitches((-0.06, yb - 0.03, cz + 0.075), (0.05, yb - 0.03, cz + 0.08), 4, 0.008, (0, -1, 0), 0.002), 'Ink')
    # the eye that fell out, dangling over the frame on its nerve
    ex, ez = 0.12, cz - H / 2 - 0.05
    m.add(S.tube(S.catmull([(0.045, yb - 0.03, cz + 0.0), (0.1, yb - 0.04, cz - 0.2), (0.13, -D - 0.01, cz - H / 2 + 0.02),
                            (ex, -D - 0.012, ez + 0.02)], 3), 0.003, 4), 'BloodWine')
    m.add(S.sphere(0.02, 10, 6, loc=(ex, -D - 0.012, ez)), 'Porcelain')
    m.add(S.sphere(0.01, 8, 4, loc=(ex, -D - 0.03, ez), scale=(1, 0.4, 1)), 'Book2')
    m.add(S.sphere(0.005, 6, 3, loc=(ex, -D - 0.034, ez), scale=(1, 0.4, 1)), 'Black')
    # hanging wire peeking above the frame
    m.add(S.tube([(-0.12, -0.005, cz + H / 2 - 0.02), (0.0, -0.004, cz + H / 2 + 0.06), (0.12, -0.005, cz + H / 2 - 0.02)],
                 0.0025, 3), 'Iron')


def _flat(poly, y: float, t: float = 0.006) -> bmesh.types.BMesh:
    """A layer of a picture in low relief: silhouette ``poly`` (x, z) whose front face is at ``-y``."""
    return S.translate(S.prism(poly, t, 0.0, 0, plane='XZ'), (0, -y + t / 2, 0))


@builder('painting_homestead')
def painting_homestead(m: Model, spec: Spec) -> None:
    """Wall item, a landscape in low relief in a wide carved frame; back flat at y = 0, centred at z = 1.6."""
    j = m.rng
    cz = 1.6
    W, H, fw = 0.86, 0.70, 0.105
    iw, ih = W / 2 - fw, H / 2 - fw          # half size of the picture opening
    # carved frame: three stepped mouldings, leaf corners, a shell on top
    for (o, d, w) in ((0.0, 0.05, 0.05), (0.035, 0.075, 0.045), (0.07, 0.05, 0.035)):
        a, b = W / 2 - o, H / 2 - o
        for sz in (-1, 1):
            m.add(S.box(2 * a, d, w, 0.012, 1, loc=(0, -d / 2, cz + sz * (b - w / 2))))
        for sx in (-1, 1):
            m.add(S.box(w, d, 2 * (b - w) + 0.004, 0.012, 1, loc=(sx * (a - w / 2), -d / 2, cz)))
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (W / 2 - 0.045), cz + sz * (H / 2 - 0.045)
            for a in (-38, 0, 38):
                r = math.radians(a) + math.atan2(-sz, -sx)
                leaf = S.superellipsoid(0.062, 0.016, 0.022, 0.9, 1.3, 8, 4, rot=(0, -math.degrees(r), 0))
                m.add(S.translate(leaf, (x + 0.045 * math.cos(r), -0.074, z + 0.045 * math.sin(r))))
            m.add(S.sphere(0.024, 10, 6, loc=(x, -0.082, z), scale=(1, 0.7, 1)))
    for k in range(5):
        a = math.radians(90 + (k - 2) * 30)
        lobe = S.superellipsoid(0.05, 0.02, 0.019, 0.9, 1.2, 8, 5, rot=(0, -math.degrees(a), 0))
        m.add(S.translate(lobe, (0.05 * math.cos(a), -0.045, cz + H / 2 - 0.01 + 0.05 * math.sin(a))))
    m.add(S.sphere(0.024, 10, 6, loc=(0, -0.062, cz + H / 2 - 0.004), scale=(1, 0.7, 1)))
    # night sky, a lighter band over the horizon, the moon with its halo
    w, h = iw + 0.006, ih + 0.006
    P = lambda pts: [(x, cz + z) for x, z in pts]
    m.add(_flat(P([(-w, -h), (w, -h), (w, h), (-w, h)]), 0.016, 0.012), 'Plum')
    m.add(_flat(P([(-w, -h), (w, -h), (w, 0.05), (0.18, 0.085), (0.02, 0.05), (-0.16, 0.08), (-w, 0.04)]), 0.019), 'Velvet')
    moon = (0.17, 0.125)
    m.add(_flat(P([(moon[0] + 0.078 * math.cos(math.tau * k / 20), moon[1] + 0.078 * math.sin(math.tau * k / 20)) for k in range(20)]), 0.021), 'SidingC')
    m.add(_flat(P([(moon[0] + 0.056 * math.cos(math.tau * k / 20), moon[1] + 0.056 * math.sin(math.tau * k / 20)) for k in range(20)]), 0.024), 'PaintMoon')
    # far hills, the hill with the house, the near bank
    def hill(y0, amp, ph, f):
        xs = [w - 2 * w * k / 16 for k in range(17)]
        return P([(-w, -h), (w, -h)] + [(x, y0 + amp * math.sin(x * f + ph)) for x in xs])
    m.add(_flat(hill(-0.02, 0.028, 0.6, 11), 0.022), 'Slate')
    m.add(_flat(hill(-0.055, 0.05, 2.35, 6.2), 0.027), 'MoldDark')
    # crooked house: walls, steep roof, tower, chimney, lit windows
    hx, hz = -0.12, -0.03
    m.add(_flat(P([(hx - 0.065, hz - 0.03), (hx + 0.06, hz - 0.03), (hx + 0.066, hz + 0.065), (hx - 0.06, hz + 0.068)]), 0.033), 'Black')
    m.add(_flat(P([(hx - 0.08, hz + 0.06), (hx + 0.085, hz + 0.056), (hx + 0.012, hz + 0.125)]), 0.036), 'Shingle')
    m.add(_flat(P([(hx + 0.035, hz - 0.03), (hx + 0.085, hz - 0.03), (hx + 0.092, hz + 0.115), (hx + 0.042, hz + 0.115)]), 0.038), 'Black')
    m.add(_flat(P([(hx + 0.03, hz + 0.11), (hx + 0.104, hz + 0.11), (hx + 0.074, hz + 0.20)]), 0.041), 'Shingle')
    m.add(_flat(P([(hx - 0.045, hz + 0.08), (hx - 0.024, hz + 0.08), (hx - 0.026, hz + 0.135), (hx - 0.047, hz + 0.135)]), 0.034), 'Black')
    for x, z in ((hx - 0.03, hz + 0.02), (hx + 0.065, hz + 0.075)):
        m.add(_flat(P([(x - 0.011, z - 0.014), (x + 0.011, z - 0.014), (x + 0.011, z + 0.008), (x, z + 0.02), (x - 0.011, z + 0.008)]), 0.043), 'PaintMoon')
    # pale path from the door to the front, then the near bank with gravestones
    m.add(_flat(P([(-0.02, -h), (0.09, -h), (0.0, -0.13), (0.01, -0.09), (hx + 0.005, hz - 0.032), (hx - 0.018, hz - 0.032), (-0.03, -0.095), (-0.045, -0.135)]), 0.030), 'Parchment')
    m.add(_flat(hill(-0.185, 0.022, 0.2, 8), 0.034), 'Moss')
    for x, z, s, a in ((-0.24, -0.165, 1.0, 5), (-0.155, -0.185, 0.8, -7), (0.235, -0.175, 0.95, -4)):
        pts = [(-0.026, -0.03), (0.026, -0.03)] + [(0.026 * math.cos(math.radians(t)), 0.022 + 0.024 * math.sin(math.radians(t))) for t in range(0, 181, 30)]
        c, si = math.cos(math.radians(a)), math.sin(math.radians(a))
        m.add(_flat(P([(x + s * (u * c - v * si), z + s * (u * si + v * c)) for u, v in pts]), 0.040), 'StoneLight')
    # someone on the way home, one hand up to wave
    fx, fz = 0.075, -0.135
    m.add(_flat(P([(fx - 0.018, fz - 0.03), (fx + 0.018, fz - 0.03), (fx + 0.013, fz + 0.03), (fx - 0.013, fz + 0.03)]), 0.040), 'BloodWine')
    m.add(S.sphere(0.016, 10, 6, loc=(fx + 0.002, -0.038, cz + fz + 0.043), scale=(1, 0.35, 1.05)), 'Skin')
    m.add(S.tube([(fx - 0.011, -0.041, cz + fz + 0.018), (fx - 0.032, -0.041, cz + fz + 0.03), (fx - 0.037, -0.041, cz + fz + 0.056)], 0.0055, 5), 'Skin')
    # bare tree against the moon
    tb = Vector((0.255, -0.036, cz - 0.12))
    branches = [([(0, 0), (-0.012, 0.07), (0.004, 0.14), (-0.018, 0.21)], 0.013), ([(-0.004, 0.10), (-0.06, 0.15), (-0.105, 0.155)], 0.008),
                ([(0.0, 0.13), (0.03, 0.18), (0.028, 0.23)], 0.007), ([(-0.045, 0.14), (-0.066, 0.185)], 0.005), ([(-0.012, 0.18), (-0.05, 0.225)], 0.005)]
    for pts, r in branches:
        n = len(pts)
        m.add(S.tube([tb + Vector((x, 0, z)) for x, z in pts], radii=[r * (1 - 0.6 * k / (n - 1)) for k in range(n)], segs=5), 'Bark')


@builder('clock_grandfather')
def clock_grandfather(m: Model, spec: Spec) -> None:
    """Longcase clock standing against the wall (back at y = +0.44), leaning a little to one side."""
    back = 0.44
    parts: List[Tuple[bmesh.types.BMesh, str]] = []
    add = lambda bm, mat='Paint': parts.append((bm, mat))
    def block(w, d, z0, z1, bev=0.014, mat='Paint'):
        add(S.box(w, d, z1 - z0, bev, 1, base=(0, back - d / 2, z0)), mat)
    # stepped plinth and base with a raised panel
    block(0.60, 0.38, 0.0, 0.07)
    block(0.56, 0.355, 0.06, 0.12)
    block(0.50, 0.32, 0.11, 0.50)
    add(S.box(0.34, 0.03, 0.25, 0.012, 1, loc=(0, back - 0.325, 0.305)), 'WoodDark')
    add(S.box(0.27, 0.03, 0.18, 0.012, 1, loc=(0, back - 0.335, 0.305)))
    for w, d, z in ((0.54, 0.345, 0.49), (0.47, 0.31, 0.525)):
        block(w, d, z, z + 0.045)
    # trunk: a box open at the front, closed by a coffin-shaped door with glass
    tw, td, z0, z1 = 0.40, 0.27, 0.56, 1.34
    tf = back - td
    for sx in (-1, 1):
        add(S.box(0.045, td, z1 - z0, 0.01, 1, base=(sx * (tw / 2 - 0.0225), back - td / 2, z0)))
    add(S.box(tw - 0.06, 0.02, z1 - z0, 0.0, 0, base=(0, back - 0.02, z0)), 'Black')
    zc = (z0 + z1) / 2
    def coffin(k):
        return [(-0.085 + k * 0.6, -0.375 + k), (0.085 - k * 0.6, -0.375 + k), (0.155 - k, 0.17), (0.095 - k * 0.7, 0.375 - k),
                (-0.095 + k * 0.7, 0.375 - k), (-0.155 + k, 0.17)]
    face = [(-tw / 2 + 0.03, -0.39), (tw / 2 - 0.03, -0.39), (tw / 2 - 0.03, 0.17), (tw / 2 - 0.03, 0.39), (-tw / 2 + 0.03, 0.39), (-tw / 2 + 0.03, 0.17)]
    stand = lambda bm, y: S.translate(S.rotate(bm, (90, 0, 0)), (0, y, zc))
    add(stand(S.outline_ring(face, coffin(0.012), 0.0, 0.02), tf + 0.02))
    add(stand(S.outline_ring(coffin(0.0), coffin(0.032), 0.0, 0.03), tf), 'WoodDark')
    glass = S.translate(S.prism(coffin(0.028), 0.006, 0.0, 0, plane='XZ'), (0, tf - 0.012, zc))
    add(glass, 'Glass')
    add(S.sphere(0.014, 8, 6, loc=(0.137, tf - 0.036, zc + 0.10)), 'Gold')
    # pendulum: a brass rod with a skull for a bob, stopped off centre
    pend = [(S.cylinder(0.008, 0.5, 6, 0.0, base=(0, 0, -0.5)), 'Brass'), (S.torus(0.084, 0.01, 12, 4, loc=(0, 0, -0.52), rot=(90, 0, 0)), 'Gold')]
    sk, so = S.skull(0.066, loc=(0, -0.012, -0.50), segs=8)
    pend += [(sk, 'Bone'), (so, 'Black')]
    for bm, mat in pend:
        add(S.translate(S.rotate(bm, (0, 5, 0)), (0, tf + 0.085, z1 - 0.06)), mat)
    # hood: stepped shelf, arched case, moulded arch, columns
    block(0.46, 0.31, 1.325, 1.365)
    block(0.54, 0.35, 1.355, 1.40)
    hw, zs, hd = 0.235, 1.755, 0.30
    arch = lambda r, k=12: [(r * math.cos(math.pi * t / k), zs + r * 0.92 * math.sin(math.pi * t / k)) for t in range(k + 1)]
    add(S.translate(S.prism([(-hw, 1.39), (hw, 1.39)] + arch(hw), hd, 0.01, 1, plane='XZ'), (0, back - hd / 2, 0)))
    for r0, r1, d, y in ((hw - 0.005, hw + 0.05, 0.05, back - hd + 0.0), (hw - 0.005, hw + 0.028, hd, back - hd / 2)):
        add(S.translate(S.prism(arch(r1) + arch(r0)[::-1], d, 0.008, 1, plane='XZ'), (0, y, 0)))
    for sx in (-1, 1):
        add(S.box(0.06, hd + 0.03, 0.04, 0.01, 1, loc=(sx * (hw + 0.018), back - hd / 2 - 0.015, zs - 0.012)))
        add(S.lathe([(0.026, 0.0), (0.03, 0.02), (0.017, 0.045), (0.02, 0.17), (0.017, 0.30), (0.03, 0.325), (0.026, 0.345)], 8,
                    base=(sx * (hw + 0.012), back - hd - 0.008, 1.395)))
        add(S.lathe([(0.0, 0.0), (0.02, 0.0), (0.024, 0.02), (0.01, 0.035), (0.022, 0.06), (0.0, 0.10)], 6,
                    base=(sx * (hw + 0.018), back - hd + 0.03, zs + 0.004)), 'Gold')
    # finial on a small block
    top = zs + (hw + 0.05) * 0.92
    add(S.box(0.13, 0.06, 0.05, 0.01, 1, loc=(0, back - hd + 0.01, top + 0.005)))
    add(S.lathe([(0.018, 0.0), (0.024, 0.01), (0.01, 0.026), (0.026, 0.052), (0.022, 0.07), (0.006, 0.088), (0.0, 0.12)], 8,
                base=(0, back - hd + 0.01, top + 0.028)), 'Gold')
    # dial: parchment face, gold bezel, twelve marks, hands at one minute to midnight, a moon in the arch
    fy, dz, R = back - hd, 1.64, 0.168
    front = lambda bm, x, y, z: S.translate(S.rotate(bm, (90, 0, 0)), (x, y, z))
    add(front(S.cylinder(R, 0.02, 24, 0.0), 0, fy + 0.004, dz), 'Parchment')
    add(S.torus(R, 0.014, 20, 5, loc=(0, fy - 0.016, dz), rot=(90, 0, 0)), 'Gold')
    for k in range(12):
        a = math.tau * k / 12
        L = 0.04 if k % 3 == 0 else 0.024
        mark = S.rotate(S.box(0.013 if k % 3 == 0 else 0.008, 0.006, L, 0.0, 0), (0, math.degrees(a), 0))
        add(S.translate(mark, ((R - 0.036) * math.sin(a), fy - 0.018, dz + (R - 0.036) * math.cos(a))), 'Ink')
    for L, w, a, y in ((0.088, 0.017, -0.5, 0.023), (0.132, 0.011, -6.0, 0.029)):
        hand = S.prism([(-w * 0.35, -0.025), (w * 0.35, -0.025), (w * 0.5, L * 0.6), (w * 1.05, L * 0.72), (0.0, L), (-w * 1.05, L * 0.72), (-w * 0.5, L * 0.6)],
                       0.005, 0.0, 0, plane='XZ')
        add(S.translate(S.rotate(hand, (0, a, 0)), (0, fy - y, dz)), 'Black')
    add(S.sphere(0.013, 8, 6, loc=(0, fy - 0.031, dz), scale=(1, 0.6, 1)), 'Gold')
    add(S.sphere(0.036, 12, 5, loc=(0, fy - 0.004, 1.872), scale=(1, 0.35, 1)), 'PaintMoon')
    for bm, mat in parts:  # the whole case leans: one plinth corner has rotted lower
        m.add(S.rotate(bm, (0, -1.3, 0), pivot=(0, 0, 0)), mat)


@builder('headstone_decor')
def headstone_decor(m: Model, spec: Spec) -> None:
    """Ivy-grown headstone on a stepped base (sculpted source) with the lettering set on its recessed face."""
    add_sculpt(m, 'headstone_decor', smooth=50.0)
    face = -0.068  # y of the recessed panel, flat from z = 0.3 to 0.7
    m.add(S.text('R.I.P.', 0.15, 0.01, loc=(0, face, 0.43)), 'Slate')
    m.add(S.merge(S.box(0.035, 0.012, 0.15, 0.004, 1, base=(0, face, 0.6)),
                  S.box(0.1, 0.012, 0.035, 0.004, 1, base=(0, face, 0.69))), 'Slate')


def crow(m: Model, at: Vector, yaw: float, s: float = 1.0, mat: str = 'Crow') -> None:
    body = S.sphere(0.07 * s, 10, 6, scale=(1.4, 0.9, 0.9))
    head = S.sphere(0.045 * s, 8, 6, loc=(0.09 * s, 0, 0.06 * s))
    tail = S.prism([(-0.08 * s, -0.025 * s), (-0.2 * s, -0.05 * s), (-0.2 * s, 0.05 * s), (-0.08 * s, 0.025 * s)],
                   0.012 * s, 0.0, 0, plane='XY')
    beak = S.cone(0.014 * s, 0.05 * s, 5, base=(0.12 * s, 0, 0.055 * s), rot=(0, 90, 0))
    eye = S.sphere(0.009 * s, 5, 3, loc=(0.11 * s, -0.03 * s, 0.075 * s))
    for bm in (body, head, tail, beak, eye):
        S.rotate(bm, (0, -10, yaw))
        S.translate(bm, at + Vector((0, 0, 0.07 * s)))
    m.add(S.merge(body, head, tail), mat)
    m.add(beak, 'Gold')
    m.add(eye, 'Magnet3')
    for sx in (-1, 1):
        leg_ = S.tube([at + Vector((0, sx * 0.02 * s, 0.03 * s)), at + Vector((0.01 * s, sx * 0.02 * s, 0.0))], 0.004, 3)
        m.add(leg_, 'Gold')


@builder('tree_gnarled')
def tree_gnarled(m: Model, spec: Spec) -> None:
    """Leafless twisted tree with a hollow knot (sculpted source), the promised raven on a branch."""
    add_sculpt(m, 'tree_gnarled')
    crow(m, Vector((-1.0, -0.8, 2.22)), -70, 1.9)  # out on the thick front branch, clear of the trunk
