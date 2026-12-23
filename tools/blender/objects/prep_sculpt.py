"""Turn a generated, textured model (kept off the repository) into the small vertex-coloured source this kit builds from.

    python tools/blender/objects/prep_sculpt.py <id> <master.glb>

Reads the entry for <id> in sources/sources.json (height, yaw, cut, tris, lite, saturation, tone) and writes
sources/<id>.glb (and <id>_lite.glb, the phone profile's version, when the entry has `lite`): one mesh,
one colour per vertex, no texture and no UVs (docs/ART_DIRECTION.md: no image textures in object GLBs), standing on
z = 0. The master's SHA-256 must match the entry, so a source can always be traced to the exact model it came from.
Run it only when a source changes. Normal builds read the committed source (objects/sculpt.py) and never need the master.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import bpy  # first: bmesh and mathutils come with it
import bmesh
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
SOURCES = HERE / 'sources'


def _base_image(mat: bpy.types.Material) -> bpy.types.Image:
    for n in mat.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            links = n.inputs['Base Color'].links
            node = links[0].from_node if links else None
            while node is not None and node.type != 'TEX_IMAGE':
                node = next((i.links[0].from_node for i in node.inputs if i.links), None)
            if node is not None:
                return node.image
    raise SystemExit('the model has no base colour texture')


def _corner_colours(me: bpy.types.Mesh) -> np.ndarray:
    """Linear texture colour per corner, averaged over a small box so a vertex carries the colour of its surroundings."""
    img = _base_image(me.materials[0])
    w, h = img.size
    px = np.empty(w * h * img.channels, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, img.channels)[..., :3].astype(np.float64)
    lin = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
    r = max(2, w // 256)
    acc = np.pad(lin.cumsum(0).cumsum(1), ((1, 0), (1, 0), (0, 0)))
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    x = (np.clip(uv[:, 0], 0, 1) * (w - 1)).astype(int)
    y = (np.clip(uv[:, 1], 0, 1) * (h - 1)).astype(int)
    x0, x1 = np.clip(x - r, 0, w - 1), np.clip(x + r + 1, 1, w)
    y0, y1 = np.clip(y - r, 0, h - 1), np.clip(y + r + 1, 1, h)
    return (acc[y1, x1] - acc[y0, x1] - acc[y1, x0] + acc[y0, x0]) / ((x1 - x0) * (y1 - y0))[:, None]


def _drop_crumbs(bm: bmesh.types.BMesh, height: float = 0.2) -> None:
    """Delete loose pebbles left of the generated ground: separate pieces that reach no higher than ``height``."""
    seen = set()
    for start in list(bm.verts):
        if start in seen:
            continue
        piece, todo = [], [start]
        seen.add(start)
        while todo:
            v = todo.pop()
            piece.append(v)
            for e in v.link_edges:
                o = e.other_vert(v)
                if o not in seen:
                    seen.add(o)
                    todo.append(o)
        if max(v.co.z for v in piece) < height:
            bmesh.ops.delete(bm, geom=piece, context='VERTS')


def _write(ob: bpy.types.Object, name: str, target: int) -> None:
    """Reduce ``ob`` to at most ``target`` triangles, keep it on the ground and write sources/<name>.glb."""
    me = ob.data
    tris = sum(len(p.vertices) - 2 for p in me.polygons)
    if tris > target:
        mod = ob.modifiers.new('fit', 'DECIMATE')
        mod.ratio = target / tris
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='fit')
    for v in me.vertices:  # decimation may pull a vertex a hair below the ground
        v.co.z = max(0.0, v.co.z)
    for p in me.polygons:
        p.use_smooth = True
    ob.name = me.name = name
    out = SOURCES / f'{name}.glb'
    bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='MATERIAL', export_normals=False,
                              export_yup=True, export_copyright='Afterlife Lease')
    size = np.array([v.co for v in me.vertices])
    print(name, 'tris', sum(len(p.vertices) - 2 for p in me.polygons), 'bytes', out.stat().st_size,
          'min', size.min(0).round(3), 'max', size.max(0).round(3))


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    sid, master = sys.argv[-2], Path(sys.argv[-1])
    entry = json.loads((SOURCES / 'sources.json').read_text())['sources'][sid]
    digest = hashlib.sha256(master.read_bytes()).hexdigest()
    if digest != entry['masterSha256']:
        print(f'{master.name} is not the recorded master of {sid}: {digest}', file=sys.stderr)
        return 1
    prep = entry['prep']
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(master))
    obs = [o for o in bpy.data.objects if o.type == 'MESH']
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = ob = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    me = ob.data
    col = _corner_colours(me)
    grey = (col @ np.array([0.2126, 0.7152, 0.0722]))[:, None]
    col = (grey + (col - grey) * prep.get('saturation', 1.0)) * np.array(prep.get('tone', [1, 1, 1]))
    att = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    att.data.foreach_set('color', np.c_[np.clip(col, 0, 1), np.ones(len(col))].astype(np.float32).ravel())
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])

    # turn to face the front (-Y), centre, scale to height, then cut the generated ground disc away below `cut`
    me.transform(Matrix.Rotation(math.radians(prep.get('yaw', 0)), 4, 'Z'))
    co = np.array([v.co for v in me.vertices])
    lo, hi = co.min(0), co.max(0)
    cut = prep.get('cut', 0.0)
    k = (prep['height'] + cut) / (hi[2] - lo[2])
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    if prep.get('centre') == 'base':  # stand on the trunk, not on the middle of the crown
        foot = co[co[:, 2] < lo[2] + 0.2 * (hi[2] - lo[2])]
        cx, cy = (foot[:, 0].min() + foot[:, 0].max()) / 2, (foot[:, 1].min() + foot[:, 1].max()) / 2
    for v in me.vertices:
        v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, (v.co.z - lo[2]) * k - cut))
    bm = bmesh.new()
    bm.from_mesh(me)
    # one colour per position, averaged over the texture islands that meet there
    layer = bm.loops.layers.float_color['Col']
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    if cut > 0:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 0, 1),
                               clear_inner=True)
    _drop_crumbs(bm)
    if 'foot' in prep:  # draw the lower trunk in so its roots fit the object's tile
        f = prep['foot']
        for v in bm.verts:
            t = min(1.0, max(0.0, (v.co.z - f['from']) / (f['to'] - f['from'])))
            t = f['scale'] + (1.0 - f['scale']) * t * t * (3 - 2 * t)
            v.co.x *= t
            v.co.y *= t
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-4)
    for v in bm.verts:
        if v.link_loops:
            mean = sum((lp[layer] for lp in v.link_loops), Vector((0, 0, 0, 0))) / len(v.link_loops)
            for lp in v.link_loops:
                lp[layer] = mean
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new('Sculpt')
    mat.use_nodes = True
    vc = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Col'
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    mat.node_tree.links.new(vc.outputs[0], bsdf.inputs['Base Color'])
    me.materials.clear()
    me.materials.append(mat)
    _write(ob, sid, prep['tris'])
    if 'lite' in prep:  # the phone profile's version, reduced further from the same mesh
        _write(ob, f'{sid}_lite', prep['lite'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
