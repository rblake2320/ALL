"""Sculpted meshes (sources/<name>.glb, written by prep_sculpt.py) placed into a Part.

Each source is one closed mesh in metres, centred on its bounding box, with a grey paint multiplier per vertex.
"""
from __future__ import annotations

import sys
from functools import lru_cache
from pathlib import Path
from typing import Callable

from mathutils import Vector

from .meshkit import Part

SOURCES = Path(__file__).resolve().parents[1] / 'sources'
_KIT = str(Path(__file__).resolve().parents[2])
if _KIT not in sys.path:
    sys.path.insert(0, _KIT)


@lru_cache(maxsize=None)
def read(name: str) -> tuple[tuple, tuple, tuple]:
    """(positions, grey multipliers, triangles) in Blender axes, vertices welded by position."""
    from objects.sculpt import read_source
    pos, col, tris = read_source(SOURCES / f'{name}.glb')
    index: dict[tuple, int] = {}
    co, grey, remap = [], [], []
    for p, c in zip(pos, col):
        if p not in index:
            index[p] = len(co)
            co.append(p)
            grey.append(c[0])
        remap.append(index[p])
    faces, seen = [], set()
    for t in tris:
        f = tuple(remap[i] for i in t)
        if len(set(f)) == 3 and frozenset(f) not in seen:
            seen.add(frozenset(f))
            faces.append(f)
    return tuple(co), tuple(grey), tuple(faces)


def add(p: Part, name: str, mat: str, place: Callable[[Vector], Vector], tag: str, mirrored: bool = False,
        colfn: Callable[[Vector, float], tuple] | None = None) -> range:
    """Append source ``name``; ``place`` maps source space to the rest pose (``mirrored``: it flips handedness)."""
    co, grey, faces = read(name)
    start = len(p.co)
    for q, g in zip(co, grey):
        v = Vector(q)
        p.v(place(v), colfn(v, g) if colfn else (g, g, g), 0.0, tag)
    for f in faces:
        f = tuple(start + i for i in f)
        p.f(f[::-1] if mirrored else f, mat)
    return range(start, len(p.co))
