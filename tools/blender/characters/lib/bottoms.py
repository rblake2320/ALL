"""Bottoms (Bottom_<style>_Waist / _LegL / _LegR) and shoes (Shoe_L / Shoe_R)."""
from __future__ import annotations

import math

from mathutils import Vector

from .clothing import (BodySpec, FRONT, TWO_PI, cross_stitch, skirt_flare, garment_body, garment_point, on_garment, panel, skirt_weights, stdcol,
                       stitched, _frayed)
from . import sculpt
from .meshkit import Part, add_ring, fan, grid, mul_col, orthonormal
from .noise import rng, smoothstep
from .skeleton import Skeleton
from .weights import torso_weights

V = Vector


def waist_weights(co: Vector, tag: str) -> dict:
    w = torso_weights(co, tag)
    t = smoothstep(0.74, 0.64, co.z) * smoothstep(0.02, 0.09, abs(co.x)) * 0.55
    if t > 0:
        w = {k: v * (1 - t) for k, v in w.items()}
        side = 'thigh_L' if co.x > 0 else 'thigh_R'
        w[side] = w.get(side, 0.0) + t
    return w


def leg_chain_point(sk: Skeleton, side: str, u: float) -> Vector:
    th, sh = 'thigh_' + side, 'shin_' + side
    if u <= 1.0:
        return sk.head[th] + (sk.tail[th] - sk.head[th]) * u
    return sk.head[sh] + (sk.tail[sh] - sk.head[sh]) * min(1.0, u - 1.0)


def leg_radius(u: float) -> float:
    if u <= 1.0:
        return 0.074 - 0.018 * u + 0.004 * math.sin(u * math.pi)
    v = u - 1.0
    return 0.054 - 0.016 * v + 0.008 * math.exp(-((v - 0.3) / 0.2) ** 2)


def leg_weights(sk: Skeleton, side: str, pelvis_blend: bool = True):
    th, sh = 'thigh_' + side, 'shin_' + side
    knee = sk.head[sh]
    axis = sk.rest_dir[th]

    def fn(co: Vector, tag: str) -> dict:
        t = smoothstep(-0.04, 0.04, (co - knee).dot(axis))
        w = {th: 1.0 - t, sh: t}
        if pelvis_blend:
            pb = smoothstep(0.66, 0.80, co.z) * 0.6
            if pb > 0:
                w = {k: v * (1 - pb) for k, v in w.items()}
                w['pelvis'] = pb
        return w
    return fn


SEAT_OFF = 0.0081      # the seat of trousers and shorts over the skin (m)
HIP_FULL = 0.024      # extra radius of a trouser leg at the front of the hip


def trouser_leg(sk: Skeleton, side: str, name: str, u1: float, off: float, cuff: float = 0.0, ragged: float = 0.0,
                colfn=None, seed: int = 1, segs: int = 12, start_up: float = 0.06, roll: float = 0.0, folds: float = 0.0,
                hip: float = HIP_FULL) -> Part:
    """`cuff` opens the leg toward the hem, `roll` turns the hem up into a thick cuff, `folds` bunches the cloth at the
    knee and above the shoe."""
    p = Part(name)
    us = [u for u in (-start_up / 0.33, 0.0, 0.25, 0.5, 0.75, 0.92, 1.08, 1.25, 1.45, 1.62, 1.78, 1.88) if u < u1 - 0.06] + [u1]

    def fold(u):
        return folds * (math.exp(-((u - 1.0) / 0.2) ** 2) + math.exp(-((u - u1) / 0.25) ** 2)) * math.sin(u * 38.0)

    radii = [leg_radius(max(0.0, min(2.0, u))) + off + cuff * smoothstep(u1 - 0.7, u1, u) + fold(u) for u in us]
    tones = [1.0 - max(0.0, -fold(u)) * 45 for u in us]
    if roll:
        r1 = radii[-1]
        us += [u1 + 0.03, u1, u1 - 0.13, u1 - 0.14]
        radii += [r1 + roll * 0.5, r1 + roll, r1 + roll, r1 + roll * 0.2]
        tones += [0.80, 0.95, 1.0, 0.6]
    r = rng(seed)
    path = [leg_chain_point(sk, side, max(0.0, u)) + V((0, 0, start_up if u < 0 else 0.0)) for u in us]
    th, sh = sk.rest_dir['thigh_' + side], sk.rest_dir['shin_' + side]
    inward = -1.0 if side == 'L' else 1.0
    rows = []
    for i, (u, rr) in enumerate(zip(us, radii)):
        t = th.lerp(sh, smoothstep(0.85, 1.15, u)).normalized()
        n, bn = orthonormal(t, V((0, -1, 0)))
        ring = []
        for j in range(segs):
            w = TWO_PI * j / segs
            # the calf is flat behind: it hangs against the front of every chair
            d = n * (math.cos(w) * rr * (0.86 if math.cos(w) < 0 and u > 1.0 and u < u1 - 0.3 else 1.0)) + bn * (math.sin(w) * rr)
            # full in front along the edge of the seat; none above it or outside, where the forearm lies when sitting
            full = hip * smoothstep(0.55, 0.25, u) * smoothstep(-0.02, 0.22, u) * smoothstep(0.75, 0.15, -d.x * inward / rr)
            d *= 1.0 + full / rr
            if d.x * inward > 0:                         # knees touch in a squat: flat where they meet
                d.x *= 1.0 - 0.30 * math.exp(-((u - 1.0) / 0.28) ** 2)
            q = path[i] + d
            if ragged and i == len(us) - 1:
                q = q + t * r.uniform(-ragged, ragged * 0.6)
            ring.append(p.v(q, mul_col(colfn(q) if colfn else (1.0, 1.0, 1.0), tones[i]), 0.0, 'leg'))
        rows.append(ring)
    grid(p, rows, 'Bottom')
    prev = rows[0]
    for ang in (0.5, 1.0):
        row = add_ring(p, [path[0] + (p.co[i] - path[0]) * math.cos(ang) - th * 0.05 * math.sin(ang) for i in rows[0]], colfn=colfn, tag='leg')
        grid(p, [row, prev], 'Bottom')
        prev = row
    fan(p, prev, p.v(path[0] - th * 0.05, (1.0, 1.0, 1.0), 0.0, 'leg'), 'Bottom', flip=True)
    if not roll:
        lip = []
        for i in rows[-1]:
            radial = (p.co[i] - path[-1]) - sh * (p.co[i] - path[-1]).dot(sh)
            lip.append(p.co[i] - radial.normalized() * (off + 0.006) - sh * 0.012)
        grid(p, [rows[-1], add_ring(p, lip, col=(0.5, 0.5, 0.5), tag='leg')], 'Bottom')
    p.weight_fn = leg_weights(sk, side)
    return p


def on_leg(sk: Skeleton, side: str, u: float, radius: float):
    """`at(a, b)` on the front of a trouser leg: metres around and along it from chain position u."""
    t = sk.rest_dir[('thigh_' if u <= 1 else 'shin_') + side]
    n, bn = orthonormal(t, V((0, -1, 0)))
    c = leg_chain_point(sk, side, u)

    def at(a: float, b: float, lift: float = 0.003) -> Vector:
        w = a / radius
        return c + t * b + (n * math.cos(w) + bn * math.sin(w)) * (radius + lift)
    return at


def _seat(z: float, off: float) -> float:
    """The seat lies close to the body below the hip, so the fuller trouser legs run up to the waist in one line. It never
    goes under the skin: checks.py garment_cover fails the build."""
    return off - (off - SEAT_OFF) * smoothstep(0.84, 0.77, z)


def _waist_piece(name: str, z_top: float, z_bot: float, off_fn, colfn, cols: int = 20) -> Part:
    p = Part(name)
    spec = BodySpec(lambda th: z_bot, lambda th: z_top, off_fn, cols=cols, rows=5, colfn=colfn, collar=0.004,
                    neck_inner=0.006, hem_lip=0.006)
    garment_body(p, spec, mat='Bottom', tag='waist')
    p.weight_fn = waist_weights
    return p


def _waistband(p: Part, off: float, col, z0: float = 0.868, z1: float = 0.902, cols: int = 20, bump: float = 0.004) -> None:
    rows = []
    for z, o, t in ((z0 - 0.002, -0.004, 0.6), (z0 + 0.003, bump, 0.9), (z1 - 0.003, bump, 1.0), (z1 + 0.002, -0.004, 0.6)):
        rows.append([p.v(garment_point(TWO_PI * j / cols, z, off + o), mul_col(col, t), 0.0, 'waist') for j in range(cols)])
    grid(p, rows, 'Bottom')


def bottom_pants(sk):
    waist = _waist_piece('Bottom_pants_Waist', 0.900, 0.635, lambda th, z: _seat(z, 0.009), lambda q, ri, n: stdcol(q, ri, n, dirt=0.2, seed=4))
    _waistband(waist, 0.010, (0.40, 0.36, 0.34))
    buckle = on_garment(lambda th, z: 0.0145, FRONT - 0.17, FRONT + 0.17, 0.866, 0.904)
    panel(waist, buckle, 2, 2, 'Bottom', lambda u, v: (0.35, 0.3, 0.2) if u == 0.5 and v == 0.5 else (0.95, 0.80, 0.42), lift=0.003, tag='waist')
    legs = {
        'L': trouser_leg(sk, 'L', 'Bottom_pants_LegL', 1.90, 0.017, cuff=0.016, roll=0.011, folds=0.003),
        'R': trouser_leg(sk, 'R', 'Bottom_pants_LegR', 1.92, 0.017, cuff=0.018, ragged=0.022, seed=7, folds=0.003),
    }
    at = on_leg(sk, 'L', 0.90, 0.076)
    panel(legs['L'], lambda u, v, lift: at((u - 0.5) * 0.07, (0.5 - v) * 0.075, lift), 2, 2, 'Bottom', (0.76, 0.72, 0.66), edge=0.70, inset=0.10, tag='leg')
    at_r = on_leg(sk, 'R', 0.62, 0.082)
    cross_stitch(legs['R'], lambda a, b: at_r(a, b), 0.022, 'Bottom', 'leg')
    return waist, legs


def bottom_shorts(sk):
    waist = _waist_piece('Bottom_shorts_Waist', 0.9, 0.635, lambda th, z: _seat(z, 0.014), lambda q, ri, n: stdcol(q, ri, n, dirt=0.2, seed=4))
    _waistband(waist, 0.014, (0.80, 0.80, 0.80))
    legs = {s: trouser_leg(sk, s, 'Bottom_shorts_Leg' + s, 0.86, 0.022, cuff=0.018, ragged=0.022, seed=51 + k)
            for k, s in enumerate(('L', 'R'))}
    at = on_leg(sk, 'L', 0.55, 0.088)
    cross_stitch(legs['L'], lambda a, b: at(a, b), 0.022, 'Bottom', 'leg')
    return waist, legs


def bottom_skirt(sk):
    fr = _frayed(21, 0.022, 26)

    def off(th, z):
        k = max(0.0, 0.86 - z)
        return 0.014 + skirt_flare(k) + min(0.014, k * 0.09) * math.sin(11 * th)

    p = Part('Bottom_skirt_Waist')
    garment_body(p, BodySpec(lambda th: 0.40 + fr(th), lambda th: 0.895, off, cols=26, rows=8, collar=0.004, neck_inner=0.006,
                             hem_lip=0.012, colfn=lambda q, ri, n: stdcol(q, ri, n, dirt=0.2, seed=6)), mat='Bottom', tag='waist')
    _waistband(p, 0.014, (0.78, 0.78, 0.78), z0=0.862)
    stitched(p, off, FRONT + 0.6, 0.50, 0.026, mat='Bottom', tag='waist')
    p.weight_fn = skirt_weights(top=0.80, bottom=0.52)
    # tights (darker) on each leg
    legs = {s: trouser_leg(sk, s, 'Bottom_skirt_Leg' + s, 1.97, 0.004, colfn=lambda q: (0.5, 0.48, 0.5), segs=9,
                           start_up=0.04, hip=0.0) for s in ('L', 'R')}
    return p, legs


BOTTOM_BUILDERS = {'pants': bottom_pants, 'shorts': bottom_shorts, 'skirt': bottom_skirt}
# Skin parts hidden under each bottom (legs): thigh / shin
BOTTOM_COVERS = {
    'pants': {'legUpper': True, 'legLower': True},
    'shorts': {'legUpper': False, 'legLower': False},
    'skirt': {'legUpper': True, 'legLower': True},
}


def build_bottom(sk: Skeleton, style: str) -> list[Part]:
    waist, legs = BOTTOM_BUILDERS[style](sk)
    return [waist, legs['L'], legs['R']]


# ------------------------------------------------------------------------------------------------ shoes

SHOE_LEN = 0.292
SHOE_HEEL = 0.086     # heel behind the ankle joint


def build_shoe(sk: Skeleton, side: str) -> Part:
    """The sculpted shoe under the ankle. Source axes: toe -Y, up +Z (a right shoe mirrors to a left one)."""
    p = Part('Shoe_' + side)
    ank = sk.head['foot_' + side]
    sx = 1.0 if side == 'L' else -1.0
    low = min(q[2] for q in sculpt.read('shoe')[0])

    def place(q: Vector) -> Vector:
        return V((ank.x + 0.006 * sx + q.x * sx, ank.y + SHOE_HEEL - SHOE_LEN / 2 + q.y, q.z - low))

    sculpt.add(p, 'shoe', 'Shoes', place, 'shoe', mirrored=sx < 0)
    p.weight_fn = lambda co, tag: {'foot_' + side: 1.0}
    p.no_build = True
    return p
