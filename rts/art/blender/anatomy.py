"""Organic bodies, faces, hair and weapons for the rigged units (run through units.py / cavalry.py).

Bodies are one continuous mesh: a stick figure of nodes (position, width, bone) swept into a body
with Blender's Skin modifier and smoothed with a Subdivision Surface. Every vertex is weighted to
the bones at the two ends of the nearest limb segment, so shoulders and hips bend smoothly.
Clothing is painted onto that body by region (sleeves, hose, tunic) and layered on top (skirt,
boots, belt, hood). Faces are a sculpted head: brow, eye sockets, nose, cheeks, jaw and chin,
with eyes, brows, lips and ears. Hair comes in several styles, built as noise-combed shells.
"""
import math
import random
import bmesh
import bpy
from mathutils import Vector, Matrix, noise
from kit import box, sphere, cyl, material
from rig import loft, smooth, flat

SUB = 1.12  # subdivision shrinks the skin a little; widths are given as seen


# ---------------------------------------------------------------- skinned body
def skin_figure(r, name, nodes, edges, paint, levels=1):
    """nodes: [(pos, (rx, ry), bone)], edges: [(i, j)], paint(centre, normal) -> material.
    Returns the object, already registered as a rig part with smooth weights."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([n[0] for n in nodes], edges, [])
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    sk = obj.modifiers.new('skin', 'SKIN')
    sk.branch_smoothing = 0.6
    sk.use_smooth_shade = True
    sv = me.skin_vertices[0].data
    for i, n in enumerate(nodes):
        sv[i].radius = (n[1][0] * SUB, n[1][1] * SUB)
    sv[0].use_root = True
    obj.modifiers.new('sub', 'SUBSURF').levels = levels
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier='skin')
    bpy.ops.object.modifier_apply(modifier='sub')
    me = obj.data
    for p in me.polygons:
        p.use_smooth = True
    # weights: nearest segment by distance relative to its width, blended along it
    segs = []
    for i, j in edges:
        a, b = Vector(nodes[i][0]), Vector(nodes[j][0])
        ra, rb = max(nodes[i][1]), max(nodes[j][1])
        segs.append((a, b, ra, rb, nodes[i][2], nodes[j][2]))
    groups = {}
    for v in me.vertices:
        best, bt, bs = 1e9, 0.0, None
        for s in segs:
            a, b, ra, rb = s[0], s[1], s[2], s[3]
            ab = b - a
            t = max(0.0, min(1.0, (v.co - a).dot(ab) / max(ab.length_squared, 1e-9)))
            d = (v.co - (a + ab * t)).length / (ra + (rb - ra) * t)
            if d < best:
                best, bt, bs = d, t, s
        wa, wb = 1 - bt, bt
        # ease the blend so most of a limb is firm and only the joints soften
        wb = wb * wb * (3 - 2 * wb)
        wa = 1 - wb
        for bone, w in ((bs[4], wa), (bs[5], wb)):
            if w < 1e-3:
                continue
            g = groups.get(bone) or obj.vertex_groups.new(name=bone)
            groups[bone] = g
            g.add([v.index], w, 'ADD')
    # materials by region
    slots = {}
    for p in me.polygons:
        m = paint(p.center, p.normal)
        if m.name not in slots:
            slots[m.name] = len(me.materials)
            me.materials.append(m)
        p.material_index = slots[m.name]
    r.parts.append(obj)
    return obj


def person_nodes(seated=False, y=0.0, z=0.0, legs_bone=None, build=1.0, female=False):
    """Stick figure of a person about 0.9 tall (standing) facing -Y; arm bones hang at x=+-0.15."""
    W = build
    hipw = 0.088 if female else 0.08
    chest = (0.08 * W, 0.06 * W) if not female else (0.074, 0.062)
    N = [
        ((0, y, 0.43 + z), (hipw, 0.062), 'hips'),                # 0 pelvis (root)
        ((0, y, 0.5 + z), (0.068 * W, 0.054), 'spine'),           # 1 waist
        ((0, y - 0.004, 0.585 + z), chest, 'spine'),              # 2 chest
        ((0, y, 0.65 + z), (0.072 * W, 0.052), 'spine'),          # 3 upper chest
        ((0, y, 0.695 + z), (0.034, 0.034), 'head'),              # 4 neck base
        ((0, y + 0.004, 0.745 + z), (0.031, 0.031), 'head'),      # 5 neck top
    ]
    E = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5)]
    for s, side in ((1, 'L'), (-1, 'R')):
        arm = f'arm.{side}'
        k = len(N)
        N += [((s * 0.132, y, 0.642 + z), (0.038, 0.038), arm),   # shoulder
              ((s * 0.152, y + 0.004, 0.525 + z), (0.029, 0.029), arm),  # elbow
              ((s * 0.152, y, 0.42 + z), (0.022, 0.02), arm)]     # wrist
        E += [(3, k), (k, k + 1), (k + 1, k + 2)]
        lb = legs_bone or f'leg.{side}'
        k = len(N)
        if seated:  # astride: thigh forward and out along the horse's flank, shin hanging down
            N += [((s * 0.085, y, 0.42 + z), (0.05, 0.05), lb),
                  ((s * 0.15, y - 0.17, 0.39 + z), (0.036, 0.036), lb),
                  ((s * 0.165, y - 0.19, 0.2 + z), (0.026, 0.026), lb)]
        else:
            N += [((s * 0.058, y, 0.405 + z), (0.046, 0.046), lb),    # hip joint
                  ((s * 0.06, y - 0.008, 0.235 + z), (0.033, 0.033), lb),  # knee
                  ((s * 0.06, y, 0.075 + z), (0.025, 0.025), lb)]     # ankle
        E += [(0, k), (k, k + 1), (k + 1, k + 2)]
    return N, E


def body_painter(M, z=0.0, tunic='team', sleeve='team', legs='pants', short_sleeves=False, gloves=None, legs_z=0.36):
    """Material by region on the skinned body: skin on the neck and forearms, sleeves, tunic, hose."""
    def paint(c, n):
        ax = abs(c.x)
        zz = c.z - z
        if zz > 0.69:
            return M['skin']
        if ax > 0.11 and zz > 0.38:  # arm
            if zz < (0.56 if short_sleeves else 0.47):
                return M[gloves] if gloves else M['skin']
            return M[sleeve]
        if zz < legs_z and ax > 0.015:
            return M[legs]
        return M[tunic]
    return paint


# ---------------------------------------------------------------- head and face
def sculpt_head(name, centre, M, female=False, seed=0):
    """A skull with a face: brow ridge, eye sockets, nose, cheekbones, jaw and chin."""
    cx, cy, cz = centre
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=22, v_segments=16, radius=1.0)
    rnd = random.Random(seed)
    jaw = 0.86 if female else 0.94
    nose_len = (0.012 if female else 0.016) * rnd.uniform(0.85, 1.15)
    for v in bm.verts:
        x, y, zz = v.co.x, v.co.y, v.co.z
        # base: a bit taller than wide, fuller at the back
        sx, sy, sz = 0.068, 0.076 + (0.008 if y > 0 else 0.0), 0.083
        if zz < 0:  # lower face narrows into the jaw
            k = 1 + zz * (1 - jaw) * 1.2
            sx *= k
            if y < 0:
                sy *= 1 + zz * 0.12
        p = Vector((x * sx, y * sy, zz * sz))
        front = max(0.0, -y)

        def bump(px, pz, rad, amount, axis=Vector((0, -1, 0))):
            d2 = ((p.x - px) ** 2 + (p.z - pz) ** 2) / (rad * rad)
            return axis * (amount * math.exp(-d2) * front ** 2)
        # brow ridge, eye sockets, nose, cheekbones, chin, mouth groove
        p += bump(0.0, 0.022, 0.05, 0.006)
        for s in (1, -1):
            p += bump(s * 0.026, 0.008, 0.016, -0.009)
            p += bump(s * 0.04, -0.012, 0.022, 0.005)
        p += bump(0.0, -0.006, 0.011, nose_len)
        p += bump(0.0, -0.022, 0.012, nose_len * 0.6)
        p += bump(0.0, -0.062, 0.02, 0.008 if not female else 0.004)
        p += bump(0.0, -0.04, 0.02, -0.003)
        v.co = p + Vector(centre)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(M['skin'])
    return smooth(o)


def face(P, M, centre, female=False, beard=None, seed=0):
    """Head plus the small features that read at game size: eyes, brows, lips, ears."""
    cx, cy, cz = centre
    P(sculpt_head('head', centre, M, female, seed), 'head')
    for s in (1, -1):
        P(sphere('eyewhite', 0.011, (cx + s * 0.026, cy - 0.06, cz + 0.008), M['linen'], seg=8, rings=5, scale=(1.25, 0.6, 0.75)), 'head')
        P(sphere('eye', 0.0072, (cx + s * 0.026, cy - 0.066, cz + 0.008), M['eyes'], seg=8, rings=5, scale=(1, 0.6, 1)), 'head')
        P(box('brow', (0.028, 0.009, 0.007), (cx + s * 0.027, cy - 0.071, cz + 0.026), M['brow'], bevel=0,
              rot=(0, s * -0.2, s * 0.15)), 'head')
        P(sphere('ear', 0.016, (cx + s * 0.068, cy + 0.004, cz - 0.002), M['skin'], seg=8, rings=6, scale=(0.45, 0.9, 1.35)), 'head')
    P(box('lips', (0.022, 0.006, 0.006), (cx, cy - 0.066, cz - 0.04), M['lips'], bevel=0), 'head')
    if beard:
        hair_shell(P, M, beard, centre, 'beard')


def _shell(name, centre, rx, ry, rz, keep, comb, mat, seg=24, rings=16, lift=0.0):
    """Part of an ellipsoid around the head kept where keep(dir) is true, displaced outward by
    comb(dir) (strands, waves). Open edges are thickened inward a little so it reads solid."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    gone = [v for v in bm.verts if not keep(v.co.normalized())]
    bmesh.ops.delete(bm, geom=gone, context='VERTS')
    for v in bm.verts:
        d = v.co.normalized()
        k = 1 + comb(d)
        v.co = Vector((d.x * rx * k, d.y * ry * k, d.z * rz * k + lift)) + Vector(centre)
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=-0.006)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return smooth(o)


def strands(d, scale=1.0, depth=0.05):
    """Combed hair: fine ridges running from the crown, with a slight wave."""
    a = math.atan2(d.x, -d.y)
    ridge = abs(math.sin(a * 18 * scale + noise.noise(d * 3) * 2.0))
    return depth * (0.4 + 0.6 * ridge) * 0.5 + 0.015 * noise.noise(d * 6)


def hair_shell(P, M, style, centre, mat_key='hair'):
    cx, cy, cz = centre
    mat = M[mat_key]
    if style == 'short':
        keep = lambda d: d.z > -0.05 - 0.45 * max(0.0, d.y) and not (d.y < -0.35 and d.z < 0.42)  # noqa: E731
        P(_shell('hair', centre, 0.074, 0.084, 0.088, keep, lambda d: strands(d, 1.0, 0.06), mat), 'head')
    elif style == 'tousled':
        keep = lambda d: d.z > -0.12 - 0.5 * max(0.0, d.y) and not (d.y < -0.4 and d.z < 0.38)  # noqa: E731
        comb = lambda d: 0.07 * (0.5 + 0.5 * noise.noise(d * 4.5)) + strands(d, 0.7, 0.04)  # noqa: E731
        P(_shell('hair', centre, 0.074, 0.084, 0.088, keep, comb, mat), 'head')
    elif style == 'long':
        # parted on top, falling behind the ears to the shoulders, with a braid down the back
        keep = lambda d: d.z > -0.2 - 0.9 * max(0.0, d.y) and not (d.y < -0.42 and d.z < 0.45)  # noqa: E731
        P(_shell('hair', centre, 0.075, 0.086, 0.09, keep, lambda d: strands(d, 1.3, 0.045) + 0.012 * max(0.0, -d.z), mat), 'head')
        P(loft('hairfall', [(cz - 0.14, 0.05, 0.03, cy + 0.06), (cz - 0.08, 0.068, 0.04, cy + 0.05), (cz - 0.02, 0.074, 0.05, cy + 0.035)],
               mat, seg=14), 'head')
        for k in range(5):
            P(sphere('braid', 0.018, (cx, cy + 0.075, cz - 0.16 - k * 0.03), mat, seg=8, rings=6, scale=(1, 0.9, 1.25)), 'spine')
    elif style == 'bald':
        # a fringe of short hair round the back of the head, over the ears
        keep = lambda d: -0.3 < d.z < 0.12 and d.y > -0.1  # noqa: E731
        P(_shell('hair', centre, 0.07, 0.08, 0.084, keep, lambda d: 0.012 + 0.01 * noise.noise(d * 8), mat), 'head')
    elif style == 'beard':
        keep = lambda d: d.y < 0.15 and d.z < -0.05 and not (d.y < -0.6 and -0.45 < d.z < -0.2 and abs(d.x) < 0.25)  # noqa: E731
        comb = lambda d: 0.08 * max(0.0, -d.z) + 0.02 * noise.noise(d * 9)  # noqa: E731
        P(_shell('beard', centre, 0.07, 0.078, 0.086, keep, comb, mat), 'head')
        P(box('moustache', (0.04, 0.012, 0.01), (cx, cy - 0.07, cz - 0.03), mat, bevel=0.004), 'head')


# ---------------------------------------------------------------- weapons
def blade_mesh(name, base, length, width, mat, fuller_mat=None, forward=Vector((0, -1, 0))):
    """A sword blade with a diamond section, a gentle taper and a point; optional dark fuller."""
    bm = bmesh.new()
    n = 8
    rows = []
    for i in range(n + 1):
        t = i / n
        w = width * (1 - 0.35 * t) if t < 0.86 else width * 0.65 * (1 - (t - 0.86) / 0.14)
        th = 0.006 * (1 - 0.6 * t)
        y = -length * t
        rows.append([bm.verts.new((-w / 2, y, 0)), bm.verts.new((0, y, th)), bm.verts.new((w / 2, y, 0)), bm.verts.new((0, y, -th))])
    for a, b in zip(rows, rows[1:]):
        for k in range(4):
            bm.faces.new([a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]])
    bm.faces.new(list(reversed(rows[0])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.translate(bm, vec=Vector(base), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return o


def sword(P, M, hand, length=0.4, bone='weapon', guard_w=0.12):
    """Arming sword held at `hand`, pointing forward (-Y): blade, fuller, crossguard with
    down-turned quillons, leather-wrapped grip and a wheel pommel."""
    hx, hy, hz = hand
    P(blade_mesh('blade', (hx, hy - 0.05, hz), length, 0.034, M['iron']), bone)
    P(box('fuller', (0.007, length * 0.7, 0.0125), (hx, hy - 0.05 - length * 0.38, hz), M['steeldark'], bevel=0), bone)
    P(box('guard', (guard_w, 0.016, 0.016), (hx, hy - 0.045, hz), M['iron'], bevel=0.004), bone)
    for s in (1, -1):
        P(sphere('quillon', 0.011, (hx + s * guard_w / 2, hy - 0.05, hz - 0.006), M['iron'], seg=6, rings=4), bone)
    P(cyl('grip', 0.011, 0.012, 0.075, (hx, hy, hz), M['dleather'], seg=8, rot=(math.pi / 2, 0, 0)), bone)
    for k in range(3):
        P(cyl('wrap', 0.0125, 0.0125, 0.006, (hx, hy - 0.025 + k * 0.025, hz), M['leather'], seg=8, rot=(math.pi / 2, 0, 0)), bone)
    P(cyl('pommel', 0.02, 0.02, 0.014, (hx, hy + 0.045, hz), M['gold'], seg=12, rot=(0, math.pi / 2, 0)), bone)


def tube_path(name, pts, radii, mat, seg=6):
    """A tube along a polyline with a radius per point (bow limbs, straps, arrows)."""
    bm = bmesh.new()
    rings = []
    for i, (p, rad) in enumerate(zip(pts, radii)):
        p = Vector(p)
        a = Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])
        a.normalize()
        u = a.cross(Vector((1, 0, 0)) if abs(a.x) < 0.9 else Vector((0, 1, 0))).normalized()
        w = a.cross(u)
        rings.append([bm.verts.new(p + (u * math.cos(k / seg * math.tau) + w * math.sin(k / seg * math.tau)) * rad) for k in range(seg)])
    for lo, hi in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new([lo[k], lo[(k + 1) % seg], hi[(k + 1) % seg], hi[k]])
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return smooth(o)


def longbow(P, M, grip, half=0.34, bone='offhand'):
    """A self longbow held upright: curved, tapering limbs, horn nocks, a leather grip and string."""
    gx, gy, gz = grip
    pts, rad = [], []
    n = 12
    for i in range(n + 1):
        t = -1 + 2 * i / n
        pts.append((gx, gy + 0.075 * t * t, gz + half * t))  # tips curve back towards the string
        rad.append(0.0105 * (1 - 0.55 * abs(t)))
    P(tube_path('bow', pts, rad, M['dwood'], seg=6), bone)
    P(cyl('bowgrip', 0.013, 0.013, 0.07, (gx, gy, gz), M['leather'], seg=8), bone)
    for s in (1, -1):
        P(cyl('nock', 0.006, 0.003, 0.025, (gx, gy + 0.075, gz + s * (half + 0.01)), M['linen'], seg=6), bone)
    P(tube_path('string', [(gx, gy + 0.075, gz - half), (gx, gy + 0.075, gz + half)], [0.0025, 0.0025], M['linen'], seg=4), bone)


def arrow(P, M, base, direction, length=0.42, bone='spine', fletch='feather'):
    b = Vector(base)
    d = Vector(direction).normalized()
    P(tube_path('arrow', [b, b + d * length], [0.004, 0.004], M['wood'], seg=4), bone)
    P(cyl('arrowhead', 0.008, 0.0, 0.03, tuple(b + d * (length + 0.012)), M['iron'], seg=4,
          rot=d.to_track_quat('Z', 'Y').to_euler()), bone)
    for k in range(3):
        a = k / 3 * math.tau
        off = Vector((math.cos(a), math.sin(a), 0)) * 0.008
        off.rotate(d.to_track_quat('Z', 'Y'))
        P(box('fletch', (0.003, 0.003, 0.055), tuple(b + d * 0.04 + off), M[fletch], bevel=0,
              rot=d.to_track_quat('Z', 'Y').to_euler()), bone)


def quiver(P, M, top, bone='spine', n=7):
    """A leather quiver slung on the back, tilted, full of fletched arrows."""
    tx, ty, tz = top
    axis = Vector((0.18, 0.12, -1)).normalized()
    bot = Vector(top) + axis * 0.32
    P(tube_path('quiver', [bot, Vector(top)], [0.033, 0.038], M['leather'], seg=10), bone)
    P(tube_path('quiver_rim', [Vector(top) + axis * 0.012, Vector(top) - axis * 0.004], [0.041, 0.041], M['dleather'], seg=10), bone)
    rnd = random.Random(3)
    for k in range(n):
        a = k / n * math.tau
        off = Vector((math.cos(a) * 0.02, math.sin(a) * 0.02, 0))
        base = Vector(top) + off - axis * 0.01
        tip = base - axis * 0.11 + Vector((rnd.uniform(-0.01, 0.01), rnd.uniform(-0.01, 0.01), 0))
        P(tube_path('shaftend', [base + axis * 0.05, tip], [0.004, 0.004], M['wood'], seg=4), bone)
        col = 'feather' if k % 3 else 'fletch_red'
        for j in range(2):
            fa = a + j * math.pi
            fo = Vector((math.cos(fa), math.sin(fa), 0)) * 0.007
            P(box('fletch', (0.004, 0.004, 0.05), tuple(tip + axis * 0.03 + fo), M[col], bevel=0,
                  rot=(-axis).to_track_quat('Z', 'Y').to_euler()), bone)
    # strap across the chest
    P(tube_path('qstrap', [(0.11, 0.07, 0.7), (0.0, -0.075, 0.6), (-0.1, -0.06, 0.48), (-0.1, 0.06, 0.46)],
                [0.007, 0.007, 0.007, 0.007], M['dleather'], seg=4), bone)


def panel(name, width, z_top, z_bottom, r_top, r_bottom, mat, cy=0.0, flare=0.0, rows=6, cols=8, folds=0, fold=0.0):
    """A curved cloth panel hanging in front of the body (apron, tabard, cape back): an arc of a
    cylinder about (0, cy) facing -Y, widening (flare) and rippling (folds) toward the hem."""
    bm = bmesh.new()
    grid = []
    for i in range(rows + 1):
        t = i / rows
        z = z_top + (z_bottom - z_top) * t
        rad = r_top + (r_bottom - r_top) * t
        half = width / 2 * (1 + flare * t)
        row = []
        for j in range(cols + 1):
            u = -1 + 2 * j / cols
            a = u * half / rad
            k = 1 + fold * t * math.sin((u + 1) * math.pi * folds) if folds else 1
            row.append(bm.verts.new((math.sin(a) * rad * k, cy - math.cos(a) * rad * k, z)))
        grid.append(row)
    for lo, hi in zip(grid, grid[1:]):
        for j in range(cols):
            bm.faces.new([hi[j], hi[j + 1], lo[j + 1], lo[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.006)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return smooth(o)


def loft_y(name, rings, mat, seg=16, cap=True, folds=0):
    """A loft running along the body (-Y forward): rings are (y, rx, rz, z_centre[, fold])."""
    import rig
    o = rig.loft(name, [(-r[0], r[1], r[2], r[3]) + tuple(r[4:]) for r in rings], mat, seg=seg,
                 cap_top=cap, cap_bottom=cap, folds=folds)
    o.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    from kit import apply_transform
    apply_transform(o)
    return smooth(o)
