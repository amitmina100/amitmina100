"""Stone and gold mines and berry bushes, painted with baked vertex colours like the trees.

Run with Blender's Python:  python art/blender/resources.py   (writes public/models/resources.json)

Boulders are noise-displaced spheres sliced by a few random planes, which gives the chiselled
look of broken rock. Gold nuggets use a second, metallic material ('gold') so they glint.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Vector, noise  # noqa: E402
from kit import reset, export, join  # noqa: E402
from trees import obj_from_bm, clump, bake_ao  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')


def boulder(name, centre, r, seed, squash=0.75, cuts=4, kind='rock', subdiv=3):
    rnd = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    off = Vector((seed * 1.7, seed * 2.3, seed * 0.9))
    for v in bm.verts:
        n = v.co.normalized()
        d = 1 + 0.22 * noise.noise(n * 1.4 + off) + 0.07 * noise.noise(n * 4.5 + off)
        v.co = Vector((n.x * d, n.y * d, n.z * d * squash))
    # slice with random planes: flat broken faces
    for _ in range(cuts):
        pn = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.2, 1))).normalized()
        dist = rnd.uniform(0.55, 0.8)
        for v in bm.verts:
            over = v.co.dot(pn) - dist
            if over > 0:
                v.co -= pn * over
    for v in bm.verts:
        v.co.z = max(v.co.z, -0.25)  # sits on the ground
        v.co = v.co * r + Vector(centre)
    o = obj_from_bm(name, bm)
    o.data.set_sharp_from_angle(angle=math.radians(38))
    for p in o.data.polygons:
        p.use_smooth = True
    o['kind'] = kind
    return o


def nugget(name, centre, r, seed):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
    for v in bm.verts:
        v.co *= 1 + 0.35 * noise.noise(v.co * 9 + Vector((seed, 0, 0)))
        v.co += Vector(centre)
    o = obj_from_bm(name, bm)
    o['kind'] = 'gold'
    return o


def berry(name, centre, r):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
    for v in bm.verts:
        v.co += Vector(centre)
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    o['kind'] = 'berry'
    return o


def paint(obj, kinds, palette):
    me = obj.data
    ao = bake_ao(obj)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    for poly in me.polygons:
        kind = kinds[poly.index]
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            a = 0.3 + 0.7 * min(1.0, ao.data[li].color[0] * 1.1)
            n1 = noise.noise(v * 6.0) * 0.5 + 0.5
            n2 = noise.noise(v * 19.0 + Vector((3, 1, 2))) * 0.5 + 0.5
            if kind == 'rock':
                lo, hi = palette['rock']
                t = min(1.0, max(0.0, n1 * 0.7 + n2 * 0.3))
                c = [lo[i] + (hi[i] - lo[i]) * t for i in range(3)]
                # lichen on the tops of the stones
                up = me.vertices[me.loops[li].vertex_index].normal.z
                if up > 0.55 and n2 > 0.62:
                    c = [c[0] * 0.75, c[1] * 0.85, c[2] * 0.5]
                if palette.get('vein') and noise.noise(v * 9.0 + Vector((7, 7, 7))) > 0.3:
                    c = list(palette['vein'])
            elif kind == 'gold':
                c = [0.95, 0.62, 0.16] if n2 > 0.35 else [0.7, 0.42, 0.08]
                a = 0.6 + 0.4 * a
            elif kind == 'leaf':
                lo, hi = palette['leaf']
                t = min(1.0, max(0.0, v.z / 0.5 * 0.7 + n1 * 0.35))
                c = [lo[i] + (hi[i] - lo[i]) * t for i in range(3)]
            elif kind == 'berry':
                c = list(palette['berry'][int(n2 * 7) % len(palette['berry'])])
                a = 0.7 + 0.3 * a
            else:
                c = [0.1, 0.07, 0.04]
            col.data[li].color = (*[x * a for x in c], 1.0)
    me.color_attributes.remove(me.color_attributes['ao'])
    me.color_attributes.active_color = me.color_attributes['Col']
    me.color_attributes.render_color_index = me.color_attributes.find('Col')


def build(name, parts, palette):
    kinds = []
    for o in parts:
        kinds += [o.get('kind', 'rock')] * len(o.data.polygons)
    obj = join(name, parts)
    paint(obj, kinds, palette)
    me = obj.data
    me.materials.clear()
    rock = bpy.data.materials.get('res') or bpy.data.materials.new('res')
    gold = bpy.data.materials.get('gold') or bpy.data.materials.new('gold')
    me.materials.append(rock)
    me.materials.append(gold)
    for p in me.polygons:
        p.material_index = 1 if kinds[p.index] == 'gold' else 0
    print(name, len(me.polygons), 'faces')
    return obj


STONE = {'rock': ((0.28, 0.27, 0.25), (0.55, 0.53, 0.49))}
GOLD = {'rock': ((0.2, 0.16, 0.11), (0.42, 0.34, 0.22)), 'vein': (0.75, 0.52, 0.14)}
BERRY = {'leaf': ((0.02, 0.05, 0.015), (0.08, 0.15, 0.04)),
         'berry': ((0.5, 0.03, 0.06), (0.35, 0.02, 0.12), (0.6, 0.08, 0.05), (0.22, 0.03, 0.18))}


def stone_mine(name, seed):
    rnd = random.Random(seed)
    parts = []
    n = rnd.randint(3, 4)
    for k in range(n):
        a = k / n * math.tau + rnd.uniform(-0.4, 0.4)
        d = 0.16 if k else 0.0
        parts.append(boulder(f'{name}_b{k}', (math.cos(a) * d * 1.6, math.sin(a) * d * 1.6, 0.04),
                             rnd.uniform(0.2, 0.28) if k else 0.3, seed * 10 + k))
    # loose chunks
    for k in range(4):
        a = rnd.uniform(0, math.tau)
        parts.append(boulder(f'{name}_s{k}', (math.cos(a) * 0.4, math.sin(a) * 0.4, 0.0), rnd.uniform(0.06, 0.1), seed * 20 + k, cuts=3))
    return parts


def gold_mine(name, seed):
    rnd = random.Random(seed)
    parts = []
    for k in range(3):
        a = k / 3 * math.tau + rnd.uniform(-0.4, 0.4)
        d = 0.18 if k else 0.0
        parts.append(boulder(f'{name}_b{k}', (math.cos(a) * d * 1.5, math.sin(a) * d * 1.5, 0.03),
                             rnd.uniform(0.2, 0.26) if k else 0.29, seed * 10 + k))
    for k in range(14):
        a = rnd.uniform(0, math.tau)
        d = rnd.uniform(0.08, 0.42)
        z = 0.26 - d * 0.35 + rnd.uniform(-0.03, 0.05)
        parts.append(nugget(f'{name}_n{k}', (math.cos(a) * d, math.sin(a) * d, max(0.03, z)), rnd.uniform(0.045, 0.08), seed * 30 + k))
    return parts


def berry_bush(name, seed):
    rnd = random.Random(seed)
    parts = []
    centres = [(0, 0, 0.2)] + [(math.cos(a) * 0.18, math.sin(a) * 0.18, 0.15) for a in (0.3, 2.4, 4.4)]
    for k, c in enumerate(centres):
        o = clump(f'{name}_l{k}', c, 0.24 if k == 0 else 0.17, squash=0.8, seed=seed * 5 + k, lumpy=0.3)
        o['kind'] = 'leaf'
        parts.append(o)
    for k in range(26):
        a = rnd.uniform(0, math.tau)
        z = rnd.uniform(0.08, 0.38)
        d = (0.3 - abs(z - 0.2) * 0.6) * rnd.uniform(0.85, 1.05)
        parts.append(berry(f'{name}_be{k}', (math.cos(a) * d, math.sin(a) * d, z), rnd.uniform(0.022, 0.03)))
    return parts


def main():
    reset()
    objs = []
    for i in range(3):
        objs.append(build(f'stone_{i}', stone_mine(f'stone_{i}', 11 + i), STONE))
    for i in range(3):
        objs.append(build(f'gold_{i}', gold_mine(f'gold_{i}', 21 + i), GOLD))
    for i in range(2):
        objs.append(build(f'berry_{i}', berry_bush(f'berry_{i}', 31 + i), BERRY))
    for i, o in enumerate(objs):
        o.location.x = i * 1.5
    bpy.context.view_layer.update()
    export(os.path.join(OUT, 'resources.glb'), objs, export_vertex_color='ACTIVE', export_normals=True)


if __name__ == '__main__':
    main()
