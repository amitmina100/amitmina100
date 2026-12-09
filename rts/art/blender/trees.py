"""Trees for the forests: pines and broadleaf trees, painted with baked vertex colours.

Run with Blender's Python:  python art/blender/trees.py   (writes public/models/trees.json)

Each variant is one mesh object (trunk + crown) whose colour lives in a vertex colour layer:
base colour x a Cycles-baked ambient occlusion x a light gradient from the bottom of the crown
to its top. Foliage normals are bent outwards from the crown's centre, the usual trick that makes
a lumpy canopy light up softly as one mass of leaves instead of showing its facets.
The game instances these meshes thousands of times, so they stay at a few hundred triangles.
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

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')


def obj_from_bm(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    return o


def tag(o, kind, centre=None):
    """Remember per-object what it is (bark/leaf) and the crown centre for normal bending."""
    o['kind'] = kind
    if centre is not None:
        o['centre'] = list(centre)
    return o


def trunk(name, h, r0, r1, lean=(0, 0), seg=7, rings=4, rnd=None):
    bm = bmesh.new()
    prev = None
    for i in range(rings + 1):
        t = i / rings
        r = r0 + (r1 - r0) * t
        cx = lean[0] * t * t + (rnd.uniform(-0.015, 0.015) if rnd and 0 < i < rings else 0)
        cy = lean[1] * t * t + (rnd.uniform(-0.015, 0.015) if rnd and 0 < i < rings else 0)
        ring = []
        for k in range(seg):
            a = k / seg * math.tau
            rr = r * (1 + (0.12 * noise.noise(Vector((math.cos(a) * 3, math.sin(a) * 3, t * 4))) if i < rings else 0))
            ring.append(bm.verts.new((cx + math.cos(a) * rr, cy + math.sin(a) * rr, t * h)))
        if i == 0:
            # flared root
            for v, k in zip(ring, range(seg)):
                a = k / seg * math.tau
                v.co.x += math.cos(a) * r * 0.45
                v.co.y += math.sin(a) * r * 0.45
        if prev:
            for k in range(seg):
                bm.faces.new([prev[k], prev[(k + 1) % seg], ring[(k + 1) % seg], ring[k]])
        prev = ring
    bm.faces.new(prev)
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    return tag(o, 'bark')


def branch(name, a, b, r0, r1, seg=5):
    """A tapered limb from point a to point b."""
    a, b = Vector(a), Vector(b)
    d = (b - a)
    bm = bmesh.new()
    up = Vector((0, 0, 1)) if abs(d.normalized().z) < 0.9 else Vector((1, 0, 0))
    s1 = d.cross(up).normalized()
    s2 = d.cross(s1).normalized()
    rings = []
    for t, r in ((0.0, r0), (1.0, r1)):
        c = a + d * t
        rings.append([bm.verts.new(c + (s1 * math.cos(k / seg * math.tau) + s2 * math.sin(k / seg * math.tau)) * r) for k in range(seg)])
    for k in range(seg):
        bm.faces.new([rings[0][k], rings[0][(k + 1) % seg], rings[1][(k + 1) % seg], rings[1][k]])
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    return tag(o, 'bark')


def clump(name, centre, r, squash=0.8, seed=0, lumpy=0.28, subdiv=2):
    """A lumpy blob of leaves: an icosphere pushed in and out by noise."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    off = Vector((seed * 7.3, seed * 3.1, seed * 5.7))
    for v in bm.verts:
        n = v.co.normalized()
        d = 1 + lumpy * noise.noise(n * 1.7 + off) + lumpy * 0.5 * noise.noise(n * 3.9 + off * 2)
        v.co = Vector((n.x * r * d, n.y * r * d, n.z * r * d * squash))
        # flatten the underside a little, like a real crown
        if v.co.z < -r * 0.3:
            v.co.z = -r * 0.3 + (v.co.z + r * 0.3) * 0.5
        v.co += Vector(centre)
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def pine_tier(name, z, r, h, seed, spikes=9, droop=0.12):
    """One whorl of a conifer: a star of drooping, jagged branch tips around a cone."""
    rnd = random.Random(seed)
    bm = bmesh.new()
    top = bm.verts.new((0, 0, z + h))
    n = spikes * 2
    outer, inner = [], []
    for k in range(n):
        a = k / n * math.tau + rnd.uniform(-0.08, 0.08)
        tip = k % 2 == 0
        rr = r * (rnd.uniform(0.92, 1.12) if tip else rnd.uniform(0.62, 0.72))
        zz = z - (droop * r if tip else 0) + rnd.uniform(-0.03, 0.03)
        outer.append(bm.verts.new((math.cos(a) * rr, math.sin(a) * rr, zz)))
        # a mid ring gives the tier a convex, needled silhouette
        mr = rr * 0.58
        inner.append(bm.verts.new((math.cos(a) * mr, math.sin(a) * mr, z + h * 0.42 + rnd.uniform(-0.02, 0.02))))
    for k in range(n):
        k2 = (k + 1) % n
        bm.faces.new([outer[k], outer[k2], inner[k2], inner[k]])
        bm.faces.new([inner[k], inner[k2], top])
    under = bm.verts.new((0, 0, z + h * 0.08))
    for k in range(n):
        bm.faces.new([outer[(k + 1) % n], outer[k], under])
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


# ---------------- variants ----------------

def make_pine(name, seed, height=1.9, width=0.62, tiers=5):
    rnd = random.Random(seed)
    parts = [trunk(name + '_trunk', height * 0.5, 0.075, 0.035, lean=(rnd.uniform(-0.04, 0.04), rnd.uniform(-0.04, 0.04)), rnd=rnd)]
    base = height * 0.2
    for i in range(tiers):
        t = i / (tiers - 1)
        r = width * (1 - t * 0.78) * rnd.uniform(0.92, 1.06)
        z = base + (height - base) * t * 0.82
        o = pine_tier(f'{name}_tier{i}', z, r, (height - base) * 0.34 * (1 - t * 0.35), seed * 10 + i, spikes=7 + (tiers - i) // 2)
        parts.append(tag(o, 'leaf', (0, 0, base + (height - base) * 0.45)))
    return parts


def make_broadleaf(name, seed, height=1.55, width=0.62, clumps=7, birch=False):
    rnd = random.Random(seed)
    th = height * (0.6 if birch else 0.5)
    lean = (rnd.uniform(-0.06, 0.06), rnd.uniform(-0.06, 0.06))
    parts = [trunk(name + '_trunk', th, 0.06 if birch else 0.085, 0.035, lean=lean, rnd=rnd)]
    if birch:
        parts[0]['kind'] = 'birch'
    centre = Vector((lean[0], lean[1], th + width * 0.55))
    # a few limbs reaching into the crown
    for k in range(3):
        a = k / 3 * math.tau + rnd.uniform(0, 1)
        end = centre + Vector((math.cos(a) * width * 0.55, math.sin(a) * width * 0.55, rnd.uniform(-0.05, 0.25)))
        b = branch(f'{name}_limb{k}', (lean[0] * 0.8, lean[1] * 0.8, th * 0.85), end, 0.035, 0.015)
        if birch:
            b['kind'] = 'birch'
        parts.append(b)
    # crown: one big core clump and smaller ones around and above it
    core = clump(f'{name}_core', centre, width * 0.62, squash=0.85, seed=seed)
    parts.append(tag(core, 'leaf', centre))
    for k in range(clumps):
        a = k / clumps * math.tau + rnd.uniform(-0.3, 0.3)
        up = rnd.uniform(-0.15, 0.55)
        d = width * rnd.uniform(0.45, 0.7) * (1 - max(0, up) * 0.5)
        c = centre + Vector((math.cos(a) * d, math.sin(a) * d, up * width))
        o = clump(f'{name}_c{k}', c, width * rnd.uniform(0.36, 0.5), squash=0.8, seed=seed * 13 + k)
        parts.append(tag(o, 'leaf', centre))
    return parts


# ---------------- colour, AO, normals ----------------
COLOURS = {
    'bark': (0.09, 0.06, 0.035),
    'birch': (0.55, 0.53, 0.47),
    'pine': ((0.025, 0.07, 0.03), (0.07, 0.15, 0.05)),       # (inside/bottom, tips/top)
    'oak': ((0.018, 0.045, 0.014), (0.075, 0.13, 0.035)),
    'birchleaf': ((0.03, 0.065, 0.016), (0.13, 0.19, 0.045)),
}


def bake_ao(obj):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 64
    sc.cycles.device = 'CPU'
    sc.render.bake.target = 'VERTEX_COLORS'
    me = obj.data
    ao = me.color_attributes.new('ao', 'FLOAT_COLOR', 'CORNER')
    me.color_attributes.active_color = ao
    mat = bpy.data.materials.new('aobake')
    me.materials.clear()
    me.materials.append(mat)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    # a ground plane so the bottom of the crown and the trunk foot get occluded too
    bpy.ops.mesh.primitive_plane_add(size=6)
    ground = bpy.context.active_object
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    sc.world = sc.world or bpy.data.worlds.new('w')
    sc.world.light_settings.distance = 0.6
    bpy.ops.object.bake(type='AO')
    bpy.data.objects.remove(ground)
    return ao


def paint(obj, leaf_kind, height):
    """Combine base colour, AO and a height gradient into the exported 'Col' layer."""
    me = obj.data
    ao = bake_ao(obj)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    kinds = obj['vkind']
    rnd = random.Random(len(me.vertices))
    for poly in me.polygons:
        kind = kinds[poly.index]
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            a = ao.data[li].color[0]
            a = 0.25 + 0.75 * min(1.0, a * 1.15)
            if kind in ('bark', 'birch'):
                base = COLOURS[kind]
                k = 0.6 + 0.4 * min(1.0, v.z / 0.4)  # darker at the foot
                c = [x * k * a for x in base]
                if kind == 'birch' and noise.noise(v * 14) > 0.35:
                    c = [x * 0.15 for x in c]  # black birch marks
            else:
                lo, hi = COLOURS[leaf_kind]
                t = max(0.0, min(1.0, v.z / height))
                t = t ** 0.8
                n = noise.noise(v * 5.0) * 0.5 + 0.5
                t = min(1.0, t * 0.8 + n * 0.3)
                c = [(lo[i] + (hi[i] - lo[i]) * t) * a for i in range(3)]
            col.data[li].color = (*c, 1.0)
    me.color_attributes.remove(me.color_attributes['ao'])
    me.color_attributes.active_color = me.color_attributes['Col']
    me.color_attributes.render_color_index = me.color_attributes.find('Col')


def bend_normals(obj):
    """Leaf normals point mostly away from the crown centre: soft, rounded canopy lighting."""
    me = obj.data
    kinds = obj['vkind']
    centres = obj['vcentre']
    normals = []
    for poly in me.polygons:
        kind = kinds[poly.index]
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            if kind == 'leaf':
                c = Vector(centres[poly.index])
                out = (v.co - c)
                out.z *= 0.7
                out = out.normalized()
                n = (out * 0.8 + v.normal * 0.2).normalized()
                normals.append(n)
            else:
                normals.append(v.normal.copy())
    me.normals_split_custom_set(normals)


def build(name, parts, leaf_kind, height):
    # record per-face kind and crown centre before joining (custom props are lost on join)
    kinds, centres = [], []
    for o in parts:
        for _ in o.data.polygons:
            kinds.append(o.get('kind', 'leaf'))
            centres.append(tuple(o.get('centre', (0, 0, height * 0.6))))
    obj = join(name, parts)
    obj['vkind'] = kinds
    obj['vcentre'] = [list(c) for c in centres]
    paint(obj, leaf_kind, height)
    bend_normals(obj)
    me = obj.data
    me.materials.clear()
    m = bpy.data.materials.get('tree') or bpy.data.materials.new('tree')
    me.materials.append(m)
    del obj['vkind']
    del obj['vcentre']
    print(name, len(me.polygons), 'faces')
    return obj


def main():
    reset()
    objs = []
    objs.append(build('pine_a', make_pine('pine_a', 1), 'pine', 2.0))
    objs.append(build('pine_b', make_pine('pine_b', 2, height=2.3, width=0.55, tiers=6), 'pine', 2.3))
    objs.append(build('pine_c', make_pine('pine_c', 3, height=1.7, width=0.66, tiers=5), 'pine', 1.7))
    objs.append(build('oak_a', make_broadleaf('oak_a', 4), 'oak', 1.9))
    objs.append(build('oak_b', make_broadleaf('oak_b', 5, height=1.7, width=0.7, clumps=8), 'oak', 1.9))
    objs.append(build('birch_a', make_broadleaf('birch_a', 6, height=1.8, width=0.48, clumps=6, birch=True), 'birchleaf', 2.0))
    # spread them out so the exported scene is easy to inspect
    for i, o in enumerate(objs):
        o.location.x = i * 2.0
    bpy.context.view_layer.update()
    export(os.path.join(OUT, 'trees.glb'), objs, export_vertex_color='ACTIVE', export_normals=True)


if __name__ == '__main__':
    main()
