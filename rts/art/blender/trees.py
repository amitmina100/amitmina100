"""Trees for the forests: conifers and broadleaf trees built from bark tubes and leaf cards.

    python3 art/foliage.py               (the texture atlas: public/textures/foliage.webp)
    python art/blender/trees.py          (with Blender's Python: public/models/trees.json)

Each tree is a trunk that forks into limbs and twigs (tapered tubes mapped to the atlas's bark),
carrying leaf cards: quads mapped to a painted cluster of leaves (broadleaf) or a needle spray
(conifers), cut out by the texture's alpha in the game. A vertex colour layer multiplies the
texture: Cycles-baked ambient occlusion and a light-from-above gradient. Leaf normals are bent
outwards from the crown's centre, so the canopy lights up softly as one mass. The game instances
these thousands of times, so each stays at a few hundred triangles.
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


# ---------------- textured trees: tubes and leaf cards ----------------
# UV regions in the foliage atlas (art/foliage.py): (u0, v0, u1, v1), Blender's v up.
REGION = {
    'oak': (0.0, 0.5, 0.5, 1.0), 'birchleaf': (0.5, 0.5, 1.0, 1.0),
    'pine': (0.0, 0.25, 0.5, 0.5), 'spruce': (0.5, 0.25, 1.0, 0.5),
    'bark': (0.0, 0.0, 0.5, 0.25), 'birch': (0.5, 0.0, 1.0, 0.25),
}


def _uv(bm):
    return bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')


def tube(name, pts, radii, kind='bark', seg=6):
    """A tapered limb through pts (radius per point), bark-mapped: u round it, v along it."""
    bm = bmesh.new()
    uvl = _uv(bm)
    u0, v0, u1, v1 = REGION[kind]
    pts = [Vector(p) for p in pts]
    rings = []
    for i, (c, r) in enumerate(zip(pts, radii)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))).normalized()
        up = d.cross(side).normalized()
        rings.append([bm.verts.new(c + (side * math.cos(k / seg * math.tau) + up * math.sin(k / seg * math.tau)) * r) for k in range(seg)])
    length = 0.0
    vs = [0.0]
    for i in range(1, len(pts)):
        length += (pts[i] - pts[i - 1]).length
        vs.append(length)
    for i in range(len(rings) - 1):
        for k in range(seg):
            f = bm.faces.new([rings[i][k], rings[i][(k + 1) % seg], rings[i + 1][(k + 1) % seg], rings[i + 1][k]])
            for loop, (kk, ii) in zip(f.loops, ((k, i), (k + 1, i), (k + 1, i + 1), (k, i + 1))):
                loop[uvl].uv = (u0 + (u1 - u0) * kk / seg, v0 + (v1 - v0) * min(1.0, vs[ii] / 1.6))
    o = obj_from_bm(name, bm)
    for p in o.data.polygons:
        p.use_smooth = True
    return tag(o, kind)


def card(name, at, normal, along, w, h, kind, centre, flip=False, rot=0.0):
    """A leaf card: a quad at `at`, facing `normal`, its length along `along` (the twig), mapped
    to a region of the atlas. Sprays start at their twig's base; clusters are centred on `at`."""
    bm = bmesh.new()
    uvl = _uv(bm)
    n = Vector(normal).normalized()
    a = Vector(along)
    a = (a - n * a.dot(n)).normalized()
    b = n.cross(a).normalized()
    if rot:
        ca, sa = math.cos(rot), math.sin(rot)
        a, b = a * ca + b * sa, b * ca - a * sa
    c = Vector(at)
    spray = kind in ('pine', 'spruce')
    if spray:   # from the twig's base out to its tip
        corners = [c - b * h / 2, c + a * w - b * h / 2, c + a * w + b * h / 2, c + b * h / 2]
    else:
        corners = [c - a * w / 2 - b * h / 2, c + a * w / 2 - b * h / 2, c + a * w / 2 + b * h / 2, c - a * w / 2 + b * h / 2]
    vs = [bm.verts.new(p) for p in corners]
    f = bm.faces.new(vs)
    u0, v0, u1, v1 = REGION[kind]
    uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    if flip:
        uvs = [(u1, v0), (u0, v0), (u0, v1), (u1, v1)]
    for loop, uv in zip(f.loops, uvs):
        loop[uvl].uv = uv
    o = obj_from_bm(name, bm)
    return tag(o, 'leaf', centre)


def make_broadleaf(name, seed, height=1.9, width=0.7, kind='oak', cards=58, birch=False):
    """A broadleaf tree: a leaning trunk that forks into limbs and twigs, carrying clusters of
    leaves round an egg-shaped crown, thickest on the sunny top and outside."""
    rnd = random.Random(seed)
    bark = 'birch' if birch else 'bark'
    th = height * (0.52 if birch else 0.42)
    lean = Vector((rnd.uniform(-0.07, 0.07), rnd.uniform(-0.07, 0.07), 0))
    top = Vector((0, 0, th)) + lean
    parts = [tube(name + '_trunk', [(0, 0, 0), Vector((0, 0, th * 0.5)) + lean * 0.3, top, top + Vector((0, 0, height * 0.18))],
                  [0.075 if not birch else 0.055, 0.06 if not birch else 0.045, 0.045, 0.025], bark, seg=7)]
    centre = top + Vector((0, 0, (height - th) * 0.42))
    rx, rz = width, (height - th) * 0.62
    shell = lambda a, e: centre + Vector((math.cos(a) * math.cos(e) * rx, math.sin(a) * math.cos(e) * rx, math.sin(e) * rz))  # noqa: E731
    ends = []
    limbs = 5 if not birch else 4
    for k in range(limbs):
        a = k / limbs * math.tau + rnd.uniform(-0.4, 0.4)
        e = rnd.uniform(0.0, 0.7)
        end = shell(a, e) * 0.85 + centre * 0.15
        start = top - Vector((0, 0, rnd.uniform(0.0, th * 0.25)))
        mid = start * 0.5 + end * 0.5 + Vector((0, 0, rnd.uniform(0.05, 0.15)))
        parts.append(tube(f'{name}_limb{k}', [start, mid, end], [0.035, 0.022, 0.012], bark, seg=5))
        ends.append(end)
        # two twigs off each limb
        for j in range(2):
            a2 = a + rnd.uniform(-0.9, 0.9)
            e2 = rnd.uniform(-0.2, 0.8)
            tip = shell(a2, e2) * 0.9 + centre * 0.1
            parts.append(tube(f'{name}_twig{k}_{j}', [mid, tip], [0.014, 0.007], bark, seg=4))
            ends.append(tip)
    # leaf clusters: at the twig ends, then spread over the crown's shell, more on top
    spots = [(p, (p - centre)) for p in ends]
    while len(spots) < cards:
        a = rnd.uniform(0, math.tau)
        e = math.asin(rnd.uniform(-0.55, 1.0))   # fewer underneath
        depth = rnd.uniform(0.62, 1.0)
        p = centre + (shell(a, e) - centre) * depth
        spots.append((p, p - centre))
    for i, (p, out) in enumerate(spots):
        n = (out.normalized() + Vector((rnd.uniform(-0.6, 0.6), rnd.uniform(-0.6, 0.6), rnd.uniform(-0.2, 0.6)))).normalized()
        sz = width * rnd.uniform(0.62, 0.85) * (0.85 if birch else 1.0)
        parts.append(card(f'{name}_leaf{i}', p, n, Vector((0, 0, 1)), sz, sz, kind, centre,
                          flip=rnd.random() < 0.5, rot=rnd.uniform(-0.7, 0.7)))
    return parts


def make_conifer(name, seed, height=2.0, width=0.62, kind='pine', whorls=8, per=6, bare=0.22):
    """A conifer: a straight trunk to the tip, with whorls of drooping needle sprays that shorten
    towards the top, and a spire of upright sprays."""
    rnd = random.Random(seed)
    lean = Vector((rnd.uniform(-0.03, 0.03), rnd.uniform(-0.03, 0.03), 0))
    tipz = height
    parts = [tube(name + '_trunk', [(0, 0, 0), Vector((0, 0, tipz * 0.5)) + lean * 0.5, Vector((0, 0, tipz * 0.92)) + lean],
                  [0.07, 0.045, 0.012], 'bark', seg=7)]
    centre = Vector((0, 0, height * 0.5)) + lean * 0.5
    for i in range(whorls):
        t = i / (whorls - 1)
        z = height * (bare + (0.9 - bare) * t)
        r = width * (1 - t) ** 0.85 * rnd.uniform(0.9, 1.08) + 0.08
        base = Vector((0, 0, z)) + lean * (z / height)
        off = rnd.uniform(0, math.tau)
        n = max(3, per - i // 3)
        for k in range(n):
            a = off + k / n * math.tau + rnd.uniform(-0.25, 0.25)
            out = Vector((math.cos(a), math.sin(a), 0))
            droop = rnd.uniform(0.18, 0.38) + 0.2 * (1 - t)
            along = (out - Vector((0, 0, droop))).normalized()
            side = Vector((0, 0, 1)).cross(out)
            normal = along.cross(side).normalized()
            if normal.z < 0:
                normal = -normal
            parts.append(card(f'{name}_w{i}_{k}', base, normal, along, r * 1.15, r * 0.85, kind, centre,
                              flip=rnd.random() < 0.5))
        # crossed upright sprays round the trunk fill the cone between the whorls
        step = height * (0.9 - bare) / (whorls - 1)
        for k in range(2):
            a = off + k * math.pi / 2 + 0.4
            out = Vector((math.cos(a), math.sin(a), 0))
            normal = Vector((0, 0, 1)).cross(out)
            parts.append(card(f'{name}_x{i}_{k}', base + Vector((0, 0, step * 0.55)) - out * r * 0.95, normal, out,
                              r * 1.9, step * 1.6, kind, centre, flip=k == 1))
    # the spire: two crossed upright sprays
    for k in range(2):
        a = k * math.pi / 2
        out = Vector((math.cos(a), math.sin(a), 0))
        parts.append(card(f'{name}_spire{k}', Vector((0, 0, height * 0.84)) + lean, out, Vector((0, 0, 1)), height * 0.2, height * 0.1, kind, centre))
    return parts


# ---------------- colour, AO, normals ----------------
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
    """The exported 'Col' layer multiplies the atlas texture: baked AO, darker at the trunk's foot,
    a light-from-above gradient through the crown and a little colour variation per leaf card."""
    me = obj.data
    ao = bake_ao(obj)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    kinds = obj['vkind']
    for poly in me.polygons:
        kind = kinds[poly.index]
        tint = random.Random(poly.index * 7919 + len(me.polygons))
        warm = tint.uniform(-0.06, 0.06)
        bright = tint.uniform(0.88, 1.1)
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            a = ao.data[li].color[0]
            a = 0.3 + 0.7 * min(1.0, a * 1.15)
            if kind in ('bark', 'birch'):
                k = 0.65 + 0.35 * min(1.0, v.z / 0.4)  # darker at the foot
                c = [k * a] * 3
            else:
                t = max(0.0, min(1.0, v.z / height)) ** 0.8
                g = (0.6 + 0.4 * t) * a * bright
                c = [g * (1 + warm), g, g * (1 - warm)]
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
    # names kept from the first trees: pine_* are the conifers, oak_a/oak_b/birch_a the broadleaves
    objs.append(build('pine_a', make_conifer('pine_a', 1, height=2.1, width=0.6, kind='pine', whorls=8), 'pine', 2.1))
    objs.append(build('pine_b', make_conifer('pine_b', 2, height=2.4, width=0.52, kind='spruce', whorls=10, per=7, bare=0.12), 'spruce', 2.4))
    objs.append(build('pine_c', make_conifer('pine_c', 3, height=1.8, width=0.7, kind='spruce', whorls=7, per=7, bare=0.15), 'spruce', 1.8))
    objs.append(build('oak_a', make_broadleaf('oak_a', 4, height=1.95, width=0.72, kind='oak', cards=60), 'oak', 1.95))
    objs.append(build('oak_b', make_broadleaf('oak_b', 5, height=1.8, width=0.8, kind='oak', cards=64), 'oak', 1.8))
    objs.append(build('birch_a', make_broadleaf('birch_a', 6, height=2.1, width=0.5, kind='birchleaf', cards=44, birch=True), 'birchleaf', 2.1))
    # spread them out so the exported scene is easy to inspect
    for i, o in enumerate(objs):
        o.location.x = i * 2.0
    bpy.context.view_layer.update()
    export(os.path.join(OUT, 'trees.glb'), objs, export_vertex_color='ACTIVE', export_normals=True, export_texcoords=True)


if __name__ == '__main__':
    main()
