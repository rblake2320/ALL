"""Hair styles (one mesh per style, material 'Hair', rigid to the head).

Seven styles are sculpts (sources/hair_<style>.glb, see prep_sculpt.py). The two that hug the scalp, buzz and the shaved
sides of the mohawk, are shells generated from the head surface: rows run from the hairline up to the crown and an inward
'tuck' row gives the edge visible thickness."""
from __future__ import annotations

import math

from mathutils import Vector

from . import sculpt
from .face import HC, HR, dir_from_angles, head_point, surface, surface_normal
from .meshkit import Part, add_ring, fan, grid, tube
from .noise import fbm3, smoothstep

V = Vector
DRAPE_EL = -0.08
SHELL_TAG = 'shell'   # vertices of hair / cap shells that must stay clear of the scalp (see checks.py)


def _hair_col(k: float, n: float = 1.0) -> tuple:
    v = (0.72 + 0.28 * k) * n
    return (v, v, v)


SHELL_FINE = 2     # shell columns and rows per style unit: the skull is a sculpt, a coarse shell would cut its corners


def hair_point(az: float, el: float, lift: float, flare: float = 0.0) -> Vector:
    """Point on the head surface lifted by `lift`; below DRAPE_EL hair hangs straight down (curtain)."""
    if el >= DRAPE_EL:
        return surface(az, el, lift)
    top = surface(az, DRAPE_EL, lift)
    drop = (DRAPE_EL - el) * HR[2] * 1.05
    out = V((top.x - HC.x, top.y - HC.y, 0.0))
    if out.length > 1e-6:
        out.normalize()
    return top + V((0, 0, -drop)) + out * (flare * min(1.0, (DRAPE_EL - el) / 0.6))


def _clear_scalp(p: Part, first_face: int, gap: float = 0.0025) -> None:
    """Lift shell faces that cut a corner of the skull (brow ridge, temples, nape) until each clears it by `gap`."""
    faces = [f for f in p.faces[first_face:] if all(p.tag[i] == SHELL_TAG for i in f)]
    for _ in range(8):
        moved = False
        for f in faces:
            rel = sum((p.co[i] for i in f), V((0.0, 0.0, 0.0))) / len(f) - HC
            u = rel.normalized()
            short = gap - (rel.length - (head_point(u) - HC).length)
            if short > 1e-5:
                moved = True
                for i in f:
                    p.co[i] = p.co[i] + u * short
        if not moved:
            return


def shell(p: Part, edge_fn, thick_fn, cols: int, rows: int, el_top: float = 1.40, zig: float = 0.0,
          flare_fn=None, noise_amp: float = 0.0, seed: int = 1, tuck: float = 0.006, tag: str = 'hair',
          az_range: tuple[float, float] | None = None, top_fan: bool = True, mat: str = 'Hair',
          col_fn=None, row_bias: float = 0.85) -> list[list[int]]:
    """Generic hair shell. edge_fn(az) -> edge elevation; thick_fn(az, el) -> lift; col_fn(az, el, t) -> grey
    multiplier (clump grooves / part lines; default: darker toward the hem). row_bias < 1 packs rows toward the
    hem (where silhouettes and clumps live)."""
    closed = az_range is None
    first_face = len(p.faces)
    cols, rows = cols * SHELL_FINE, rows * SHELL_FINE
    a0, a1 = az_range if az_range else (-math.pi, math.pi)
    n_az = cols if closed else cols + 1
    azs = [a0 + (a1 - a0) * j / cols for j in range(n_az)]
    grid_rows: list[list[Vector]] = []
    cols_rows: list[list[tuple]] = []
    for k in range(rows + 1):
        t = k / rows
        row, crow = [], []
        for j, az in enumerate(azs):
            e0 = edge_fn(az) + (zig if (j // SHELL_FINE % 2 == 0 and k == 0) else 0.0)
            el = e0 + (el_top - e0) * (t ** row_bias)
            lift = max(0.0048, thick_fn(az, el) * (0.55 + 0.45 * smoothstep(0.0, 0.25, t)))
            if noise_amp:
                d = dir_from_angles(az, el)
                lift += noise_amp * (fbm3(d.x * 3 + 5, d.y * 3, d.z * 3, seed) - 0.5)
            fl = flare_fn(az, el) if flare_fn else 0.0
            row.append(hair_point(az, el, lift, fl))
            nz = 0.92 + 0.08 * fbm3(az * 4, el * 4, 1.3, seed + 3)
            if col_fn is not None:
                g = col_fn(az, el, t) * nz
                crow.append((g, g, g))
            else:
                crow.append(_hair_col(t, nz))
        grid_rows.append(row)
        cols_rows.append(crow)
    # tuck row: edge pulled toward the head centre axis / into the scalp
    tuck_row = []
    for j, az in enumerate(azs):
        q = grid_rows[0][j]
        inward = V((HC.x - q.x, HC.y - q.y, (HC.z - q.z) * 0.3))
        if inward.length > 1e-6:
            inward.normalize()
        tuck_row.append(q + inward * tuck + V((0, 0, 0.004)))
    # tags: 'tuck' = the inward lip (dips into the scalp by design), SHELL_TAG = the shell proper (clearance-checked)
    idx_rows = [add_ring(p, tuck_row, col=(0.55, 0.55, 0.55), tag='tuck')]
    for k, row in enumerate(grid_rows):
        ids = [p.v(row[j], cols_rows[k][j], 0.0, SHELL_TAG) for j in range(len(row))]
        idx_rows.append(ids)
    # rows ascend from the edge to the crown; ordering azimuth -pi..pi (front=0, +X at +pi/2) is CCW seen from
    # above, so quads (row k -> row k+1) face outward.
    grid(p, idx_rows, mat, close_u=closed, flip=True)
    if top_fan and closed:
        top_lift = thick_fn(0.0, math.pi / 2)
        tp = surface(0.0, math.pi / 2, top_lift)
        ti = p.v(tp, _hair_col(1.0), 0.0, SHELL_TAG)
        fan(p, idx_rows[-1], ti, mat, flip=True)
    _clear_scalp(p, first_face)
    return idx_rows


def sculpted(style: str, gap: float = 0.004, tuck: float = 0.005) -> Part:
    """A sculpted style (sources/hair_<style>.glb, already in head space). Every master is its own reconstruction of the
    head, a few millimetres off ours: what dips into the skull is lifted clear, and the open edge along the hairline is
    tucked under the skin so no gap shows."""
    p = Part('Hair_' + style)
    sculpt.add(p, 'hair_' + style, 'Hair', lambda q: HC + q, SHELL_TAG)
    uses: dict[tuple, int] = {}
    for f in p.faces:
        for a, b in zip(f, f[1:] + f[:1]):
            k = (min(a, b), max(a, b))
            uses[k] = uses.get(k, 0) + 1
    rim = {i for k, n in uses.items() if n == 1 for i in k}
    for i, q in enumerate(p.co):
        rel = q - HC
        u = rel.normalized()
        skull = (head_point(u) - HC).length
        proud = rel.length - skull
        if i in rim and proud < 0.024:
            p.co[i] = HC + u * (skull - tuck)
            p.tag[i] = 'tuck'
        elif proud < gap:
            p.co[i] = HC + u * (skull + gap)
    _clear_scalp(p, 0)
    return p


# ------------------------------------------------------------------------------------------------ styles

def _std_hairline(az: float, front: float = 0.58, side: float = 0.08, back: float = -0.45) -> float:
    a = abs(az)
    if a < 0.9:
        t = smoothstep(0.35, 0.9, a)
        return front + (side - front) * t
    t = smoothstep(1.4, 2.8, a)
    return side + (back - side) * t


def hair_buzz() -> Part:
    p = Part('Hair_buzz')
    # close-cropped: low lift, so rows are packed toward the hem (row_bias > 1) to keep every chord of the
    # shell outside the head mesh (a sparse low shell dips into the scalp and lets skin poke through)
    shell(p, lambda az: _std_hairline(az, 0.80, 0.10, -0.42), lambda az, el: 0.012, 16, 4, tuck=0.003,
          row_bias=1.2)
    return p


def _mohawk_station(s_: float):
    """Point on the mid-line of the scalp: s in [0,1] runs from the forehead hairline over the crown to the nape.
    Returns (base point, outward normal, forward tangent)."""
    ang = 0.62 + (math.pi - 0.62 + 0.42) * s_       # elevation measured over the top (> pi/2 = past the crown)
    if ang <= math.pi / 2:
        az, el = 0.0, ang
    else:
        az, el = math.pi, math.pi - ang
    base = surface(az, el, 0.002)
    n = surface_normal(az, el)
    e = 0.01
    ang2 = ang + e
    az2, el2 = (0.0, ang2) if ang2 <= math.pi / 2 else (math.pi, math.pi - ang2)
    tng = (surface(az2, el2, 0.002) - base).normalized()
    return base, n, tng


def hair_mohawk() -> Part:
    """Shaved sides (dark stubble) and a crest of nine thick swept spikes from forehead to nape, tallest over the crown,
    leaning alternately a little left and right so the crest reads as hair from every side."""
    p = Part('Hair_mohawk')
    shell(p, lambda az: _std_hairline(az, 0.80, 0.10, -0.42), lambda az, el: 0.0085, 18, 4, tuck=0.002,
          row_bias=1.2, col_fn=lambda az, el, t: 0.55 + 0.06 * t)
    count = 9
    for i in range(count):
        s_ = i / (count - 1)
        base, n, tng = _mohawk_station(0.03 + 0.94 * s_)
        side = n.cross(tng).normalized()
        h = 0.085 + 0.080 * math.sin(math.pi * (0.16 + 0.70 * s_))
        r = 0.034 + 0.012 * math.sin(math.pi * s_)
        lean = side * (0.014 if i % 2 else -0.014)
        pts = [base - n * 0.012, base + n * h * 0.32 + lean * 0.4, base + n * h * 0.68 - tng * h * 0.10 + lean,
               base + n * h - tng * h * 0.26 + lean * 1.6]
        tube(p, pts, lambda u, th, r=r: r * (1.0 - u ** 1.9) * (1.0 + 0.10 * math.cos(3 * th)) + 0.0015, 8, 'Hair', up=tng,
             squash=(0.9, 1.25), cap0=None, cap1='fan', cap_depth1=0.002,
             colfn=lambda q, b=base, h=h: _hair_col(min(1.0, (q - b).length / h) * 1.1 - 0.1), tag='hair')
    return p


def long_hair_weights(co: Vector, tag: str) -> dict:
    """Head above the ears, sliding onto the neck/chest down the back so the drape follows the shoulders."""
    t = smoothstep(1.36, 1.20, co.z)
    if t <= 0.0:
        return {'head': 1.0}
    return {'head': 1.0 - t, 'neck': t * 0.65, 'chest': t * 0.35}


SCULPTED = ('messy', 'bob', 'bun', 'long', 'combover', 'pigtails', 'afro')
STYLES = ('buzz', 'messy', 'bob', 'bun', 'mohawk', 'long', 'combover', 'pigtails', 'afro')


def build_hair(style: str) -> Part:
    p = sculpted(style) if style in SCULPTED else hair_buzz() if style == 'buzz' else hair_mohawk()
    p.no_build = True
    p.weight_fn = long_hair_weights if style == 'long' else (lambda co, tag: {'head': 1.0})
    return p
