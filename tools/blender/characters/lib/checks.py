"""Build-time geometry checks (run before export; any problem fails the build).

hair_clearance: every face of a hair / cap shell (vertices tagged SHELL_TAG) must stay outside the analytic head
surface. The head mesh is a polyhedron whose vertices lie ON that surface, so a face outside the analytic surface
can never be poked through by the scalp - the bug this guards against is a sparse, low shell whose chords dip into
the head and let skin show through in patches.

garment_cover: the trunk of every top, trousers, shorts and skirt must lie outside the bare body wherever it covers it.
"""
from __future__ import annotations

from mathutils import Vector

from .face import HC, head_point
from .body import torso_section
from .clothing import COVER_TAG
from .hair import SHELL_TAG

V = Vector
MIN_CLEARANCE = 0.001    # metres (well above depth-buffer resolution at the farthest game zoom)


def surface_radius(u: Vector) -> float:
    """Distance from the head centre to the head surface along the unit direction u."""
    return (head_point(u) - HC).length


def hair_clearance(parts: dict, min_clearance: float = MIN_CLEARANCE) -> tuple[list[str], dict]:
    problems: list[str] = []
    worst: dict[str, float] = {}
    for name, part in parts.items():
        if not (name.startswith('Hair_') or name == 'Acc_beanie'):
            continue
        lo = 1.0
        bad = 0
        for fc in part.faces:
            if any(part.tag[i] != SHELL_TAG for i in fc):
                continue
            c = sum((part.co[i] for i in fc), V((0.0, 0.0, 0.0))) / len(fc)
            rel = c - HC
            r = rel.length
            if r < 1e-6:
                continue
            clearance = r - surface_radius(rel / r)
            lo = min(lo, clearance)
            if clearance < min_clearance:
                bad += 1
        if lo < 1.0:
            worst[name] = round(lo * 1000.0, 2)
        if bad:
            problems.append(f'{name}: {bad} shell faces within {min_clearance * 1000:.1f} mm of the scalp '
                            f'(worst {lo * 1000:.1f} mm) - skin would poke through')
    return problems, worst


def garment_cover(parts: dict, min_gap: float = MIN_CLEARANCE) -> list[str]:
    """Faces of a garment trunk (tags 'body' / 'waist') that lie under the skin. The hem and neck lips turn inward by
    design and the pieces sewn on root in the cloth: only the outer rows, tagged 'cover', are checked."""
    problems: list[str] = []
    for name, part in parts.items():
        bad, lo = 0, 1.0
        for f in part.faces:
            if any(part.tag[i] != COVER_TAG for i in f):
                continue
            c = sum((part.co[i] for i in f), V((0.0, 0.0, 0.0))) / len(f)
            a, b, n, cy = torso_section(c.z)
            size = (abs(c.x / a) ** n + abs((c.y - cy) / b) ** n) ** (1.0 / n)    # 1 = on the skin
            gap = (size - 1.0) * min(a, b)
            lo = min(lo, gap)
            bad += gap < min_gap
        if bad:
            problems.append(f'{name}: {bad} faces under the skin (worst {lo * 1000:.1f} mm) - the body would show')
    return problems
