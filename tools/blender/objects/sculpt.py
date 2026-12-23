"""Sculpted parts: generated models reduced to one painted mesh each (sources/<id>.glb, made by prep_sculpt.py).

``add_sculpt`` puts the mesh into a Model like any other part, so it goes through the same canonical order, ambient
occlusion, quantisation and validation as the hand-built models. Its paint travels as ``Model.tint``: one linear
colour per vertex position, which common/ao.py multiplies into the occlusion it writes to COLOR_0.
"""
from __future__ import annotations

from pathlib import Path
from typing import List, Tuple

import bmesh

from common import glb
from common.model import Model

SOURCES = Path(__file__).resolve().parent / 'sources'


def read_source(path: Path) -> Tuple[List[Tuple[float, float, float]], List[Tuple[float, float, float]], List[Tuple[int, int, int]]]:
    """(positions in Blender axes, linear colours, triangles) of a one-mesh source GLB."""
    js, binc = glb.read_chunks(Path(path).read_bytes())
    prims = [p for me in js['meshes'] for p in me['primitives']]
    if len(prims) != 1 or 'COLOR_0' not in prims[0]['attributes'] or js.get('images'):
        raise ValueError(f'{Path(path).name}: a source is one vertex-coloured mesh without textures')
    p = prims[0]
    pos = glb._accessor_array(js, binc, p['attributes']['POSITION'])
    col = glb._accessor_array(js, binc, p['attributes']['COLOR_0'])
    idx = glb._accessor_array(js, binc, p['indices']).reshape(-1, 3)
    return ([(float(x), float(-z), float(y)) for x, y, z in pos], [tuple(float(c) for c in v[:3]) for v in col],
            [tuple(int(i) for i in t) for t in idx])


def add_sculpt(m: Model, source: str, mat: str = 'Sculpt', smooth: float = 180.0) -> None:
    pos, col, tris = read_source(SOURCES / f'{source}.glb')
    bm = bmesh.new()
    index = {}
    for p, c in zip(pos, col):
        if p not in index:
            index[p] = bm.verts.new(p)
            m.tint[m.tint_key(p)] = c
    seen = set()
    for t in tris:
        vs = [index[pos[i]] for i in t]
        key = frozenset(vs)
        if len(key) == 3 and key not in seen:  # skip slivers and doubled faces
            seen.add(key)
            bm.faces.new(vs)
    m.nodes[m.body].smooth_angle = smooth
    m.nodes[m.body].weighted = smooth < 180.0
    m.add(bm, mat)
