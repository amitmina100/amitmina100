"""Rigged machines: mangonel, battering ram and fishing ship.
Each faces Blender -Y (game +Z). Material 'team_cloth' is tinted in game.
Run: python art/blender/siege.py [mangonel|ram|fishing_ship ...]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
import bmesh
from rig import Rig, flat, loft
import anatomy as A
from units import mats, OUT, FPS

S = math.sin
TAU = 2 * math.pi
PI = math.pi


def wheel(P, M, name, x, y, r, bone, spokes=6):
    """A spoked cart wheel in the YZ plane at x, iron tyre and hub."""
    w = 0.05
    P(cyl(name + '_tyre', r, r, w, (x, y, r), M['iron'], seg=18, rot=(0, PI / 2, 0)), bone)
    P(cyl(name + '_felloe', r * 0.9, r * 0.9, w * 1.05, (x, y, r), M['dwood'], seg=18, rot=(0, PI / 2, 0)), bone)
    P(cyl(name + '_hole', r * 0.72, r * 0.72, w * 1.1, (x, y, r), M['wood'], seg=18, rot=(0, PI / 2, 0)), bone)
    P(cyl(name + '_hub', r * 0.22, r * 0.2, w * 1.9, (x, y, r), M['dwood'], seg=10, rot=(0, PI / 2, 0)), bone)
    for i in range(spokes):
        a = i / spokes * PI
        P(box(name + '_spoke', (w * 0.7, 0.024, r * 1.55), (x, y, r), M['wood'], bevel=0, rot=(a, 0, 0)), bone)


def beam(P, M, name, a, b, t, mat, bone):
    """A square timber from point a to point b."""
    from mathutils import Vector
    a, b = Vector(a), Vector(b)
    d = b - a
    o = box(name, (t, t, d.length), ((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), mat, bevel=0.006)
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    bpy.context.view_layer.update()
    apply_transform(o)
    P(o, bone)


def chassis(r, P, M, L=1.0, W=0.5, z=0.3, wr=0.17, wy=0.34):
    """Two long rails and cross timbers on four wheels; wheel bones roll."""
    for s in (-1, 1):
        P(box('rail', (0.07, L, 0.08), (s * W / 2, 0, z), M['wood'], bevel=0.008), 'body')
    for y in (-L / 2 + 0.06, -0.12, 0.2, L / 2 - 0.06):
        P(box('cross', (W + 0.06, 0.07, 0.06), (0, y, z + 0.02), M['wood'], bevel=0.006), 'body')
    for sy, axle in ((-1, 'axle.F'), (1, 'axle.B')):
        y = sy * wy
        P(cyl('axle', 0.025, 0.025, W + 0.28, (0, y, wr), M['dwood'], seg=6, rot=(0, PI / 2, 0)), 'body')
        for sx in (-1, 1):
            wheel(P, M, 'wheel', sx * (W / 2 + 0.1), y, wr, axle)


def machine_skeleton(r, extra):
    r.bone('body', (0, 0, 0.0), (0, 0, 0.3))
    for name, y, z in (('axle.F', -0.34, 0.17), ('axle.B', 0.34, 0.17)):
        r.bone(name, (-0.3, y, z), (0.3, y, z), 'body')
    for name, head, tail in extra:
        r.bone(name, head, tail, 'body')
    r.done_bones()


def roll(k, turns=1.0):
    return {'axle.F': (0, 360 * turns * k, 0), 'axle.B': (0, 360 * turns * k, 0)}


# ------------------------------------------------------------------ mangonel
def mangonel(r, M):
    PIV = (0, 0.06, 0.4)
    machine_skeleton(r, [('arm', PIV, (0, 0.8, 0.5))])
    P = r.part
    chassis(r, P, M, L=1.1, W=0.5, z=0.3)
    # torsion skein: twisted rope between two side posts
    for s in (-1, 1):
        P(box('skein_post', (0.08, 0.12, 0.3), (s * 0.25, PIV[1], 0.45), M['wood'], bevel=0.01), 'body')
        P(cyl('skein_cap', 0.07, 0.07, 0.04, (s * 0.3, PIV[1], PIV[2]), M['iron'], seg=10, rot=(0, PI / 2, 0)), 'body')
    P(cyl('skein', 0.06, 0.06, 0.44, PIV, M['rope'], seg=12, rot=(0, PI / 2, 0)), 'body')
    # A-frame uprights and the padded crossbar the arm strikes
    for s in (-1, 1):
        beam(P, M, 'upright', (s * 0.25, -0.3, 0.33), (s * 0.2, -0.16, 0.86), 0.07, M['wood'], 'body')
        beam(P, M, 'strut', (s * 0.25, 0.1, 0.33), (s * 0.2, -0.14, 0.84), 0.055, M['wood'], 'body')
    P(box('crossbar', (0.5, 0.09, 0.09), (0, -0.16, 0.86), M['wood'], bevel=0.01), 'body')
    P(box('pad', (0.18, 0.1, 0.1), (0, -0.15, 0.86), M['straw'], bevel=0.02), 'body')
    # throwing arm with a cup and a stone, lying back at rest
    from mathutils import Vector
    a, b = Vector(PIV), Vector((0, 0.78, 0.5))
    d = (b - a).normalized()
    arm = box('arm', (0.06, (b - a).length + 0.06, 0.07), ((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), M['wood'], bevel=0.008)
    arm.rotation_euler = (math.atan2(d.z, d.y), 0, 0)
    bpy.context.view_layer.update()
    apply_transform(arm)
    P(arm, 'arm')
    for t in (0.35, 0.65):
        p = a + (b - a) * t
        P(cyl('band', 0.05, 0.05, 0.03, tuple(p), M['iron'], seg=8, rot=(math.atan2(d.z, d.y) - PI / 2, 0, 0)), 'arm')
    cup = b + Vector((0, 0.02, 0.05))
    P(sphere('cup', 0.09, tuple(cup), M['dwood'], seg=12, rings=8, scale=(1, 1, 0.55)), 'arm')
    P(sphere('stone', 0.07, tuple(cup + Vector((0, 0, 0.04))), M['shot'], seg=8, rings=6), 'arm')
    # winch at the back
    P(cyl('winch', 0.045, 0.045, 0.5, (0, 0.5, 0.42), M['dwood'], seg=8, rot=(0, PI / 2, 0)), 'body')
    for s in (-1, 1):
        P(box('winch_handle', (0.03, 0.03, 0.18), (s * 0.27, 0.5, 0.48), M['wood'], bevel=0), 'body')
    # team pavise across the front and a pennant
    P(box('pavise', (0.62, 0.03, 0.22), (0, -0.58, 0.42), M['team'], bevel=0.006), 'body')
    P(box('pavise_rim', (0.64, 0.02, 0.03), (0, -0.575, 0.535), M['dwood'], bevel=0), 'body')
    P(cyl('pole', 0.012, 0.012, 0.55, (0.27, 0.52, 0.62), M['wood'], seg=5), 'body')
    P(box('pennant', (0.012, 0.2, 0.12), (0.27, 0.62, 0.82), M['team'], bevel=0), 'body')
    for i in range(2):
        P(sphere('spare_stone', 0.065, (-0.12 + i * 0.13, 0.42, 0.4), M['shot'], seg=8, rings=6), 'body')

    def walk(k):
        return merge(roll(k), {'lift': (0, 0, abs(S(k * TAU * 2)) * 0.008)})

    def attack(k):
        # release: the arm whips up against the crossbar, then is winched back down
        if k < 0.12:
            a_ = 98 * (k / 0.12) ** 0.6
        elif k < 0.25:
            a_ = 98 - 8 * S((k - 0.12) / 0.13 * PI)
        else:
            a_ = 98 * (1 - (k - 0.25) / 0.75)
        return {'arm': (a_, 0, 0), 'lift': (0, 0, 0.02 * max(0.0, 1 - abs(k - 0.13) / 0.08))}

    def idle(k):
        return {'arm': (0, 0, 0)}
    return {'walk': (24, 12, walk), 'attack': (48, 24, attack), 'idle': (24, 2, idle)}


# ------------------------------------------------------------------ battering ram
def ram(r, M):
    machine_skeleton(r, [('log', (0, -0.05, 0.8), (0, -0.05, 0.44))])
    P = r.part
    chassis(r, P, M, L=1.2, W=0.56, z=0.3)
    # four posts and a ridge beam: a pitched shed covered in hides and a team drape
    for sx in (-1, 1):
        for sy in (-1, 1):
            P(box('post', (0.07, 0.07, 0.55), (sx * 0.28, sy * 0.52, 0.6), M['wood'], bevel=0.006), 'body')
        P(box('eave', (0.07, 1.2, 0.07), (sx * 0.28, 0, 0.86), M['wood'], bevel=0.006), 'body')
    P(box('ridge', (0.07, 1.26, 0.07), (0, 0, 1.06), M['wood'], bevel=0.006), 'body')
    for sx in (-1, 1):
        roof = box('hides', (0.4, 1.3, 0.035), (sx * 0.15, 0, 0.975), M['leather'], bevel=0.01, rot=(0, sx * 0.62, 0))
        P(roof, 'body')
        P(box('drape', (0.03, 1.0, 0.24), (sx * 0.33, 0, 0.75), M['team'], bevel=0.005), 'body')
        for y in (-0.42, -0.14, 0.14, 0.42):
            P(box('hide_seam', (0.36, 0.03, 0.045), (sx * 0.15, y, 0.99), M['dleather'], bevel=0.005, rot=(0, sx * 0.62, 0)), 'body')
    # the ram: a log with an iron head, slung from the ridge on ropes
    P(cyl('log', 0.075, 0.07, 1.3, (0, -0.05, 0.44), M['wood'], seg=10, rot=(PI / 2, 0, 0)), 'log')
    P(cyl('ram_head', 0.1, 0.05, 0.18, (0, -0.78, 0.44), M['iron'], seg=10, rot=(PI / 2, 0, 0)), 'log')
    P(cyl('ram_collar', 0.085, 0.085, 0.06, (0, -0.66, 0.44), M['iron'], seg=10, rot=(PI / 2, 0, 0)), 'log')
    for y in (-0.35, 0.25):
        P(cyl('band', 0.08, 0.08, 0.04, (0, y, 0.44), M['iron'], seg=10, rot=(PI / 2, 0, 0)), 'log')
        P(A.tube_path('sling', [(0, y, 0.52), (0, y, 1.04)], [0.009, 0.009], M['rope'], seg=5), 'log')

    def walk(k):
        return merge(roll(k, 0.8), {'log': (4 * S(k * TAU), 0, 0)})

    def attack(k):
        # haul back, then swing into the wall
        if k < 0.55:
            a_ = -24 * S(k / 0.55 * PI / 2)
        elif k < 0.7:
            a_ = -24 + 46 * (k - 0.55) / 0.15
        else:
            a_ = 22 * (1 - (k - 0.7) / 0.3)
        return {'log': (a_, 0, 0)}

    def idle(k):
        return {'log': (2 * S(k * TAU), 0, 0)}
    return {'walk': (24, 12, walk), 'attack': (40, 20, attack), 'idle': (48, 4, idle)}


# ------------------------------------------------------------------ fishing ship
def hull_mesh(name, L, B, D, mat, n=14, m=8):
    """A clinker-ish boat hull along Y: U sections, fine at the bow (-Y), fuller at the stern."""
    bm = bmesh.new()
    rings = []
    for i in range(n + 1):
        t = i / n                       # 0 bow .. 1 stern
        y = -L / 2 + t * L
        w = B / 2 * (math.sin(min(1.0, t * 1.15) * PI) ** 0.55 if t < 0.87 else 0.82 + 0.18 * (1 - (t - 0.87) / 0.13))
        w = max(w, 0.012)
        sheer = 0.06 * ((2 * t - 1) ** 2)  # deck line rises at both ends
        ring = []
        for j in range(m + 1):
            a = PI * j / m                   # 0 .. pi: port gunwale, keel, starboard gunwale
            x = -w * math.cos(a)
            z = -D * math.sin(a) ** 1.4 * (0.35 + 0.65 * math.sin(max(0.0, min(1.0, t * 1.1)) * PI) ** 0.5)
            ring.append(bm.verts.new((x, y, z + D * 0.55 + sheer)))
        rings.append(ring)
    for i in range(n):
        for j in range(m):
            bm.faces.new([rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = False
    return o


def fishing_ship(r, M):
    r.bone('body', (0, 0, 0.0), (0, 0, 0.3))
    r.bone('sail', (0, -0.05, 0.4), (0, -0.05, 1.3), 'body')
    r.bone('net', (0.3, 0.2, 0.3), (0.55, 0.2, 0.1), 'body')
    r.done_bones()
    P = r.part
    L, B, D = 1.45, 0.56, 0.26
    P(hull_mesh('hull', L, B, D, M['wood']), 'body')
    # gunwales, and a team stripe along each side
    for s in (-1, 1):
        P(box('gunwale', (0.04, L * 0.8, 0.035), (s * B * 0.47, 0.02, 0.19), M['dwood'], bevel=0.005), 'body')
        P(box('stripe', (0.02, L * 0.62, 0.05), (s * B * 0.49, 0.02, 0.12), M['team'], bevel=0), 'body')
    P(box('deck', (B * 0.82, L * 0.72, 0.03), (0, 0.04, 0.12), M['wood'], bevel=0.004), 'body')
    for y in (-0.22, 0.12, 0.42):
        P(box('thwart', (B * 0.86, 0.07, 0.03), (0, y, 0.17), M['wood'], bevel=0.004), 'body')
    P(A.tube_path('stem', [(0, -L / 2 + 0.02, 0.18), (0, -L / 2 - 0.04, 0.3), (0, -L / 2 - 0.02, 0.36)], [0.025, 0.022, 0.018], M['dwood'], seg=6), 'body')
    P(box('rudder', (0.03, 0.14, 0.3), (0, L / 2 + 0.03, 0.1), M['dwood'], bevel=0.005), 'body')
    P(box('tiller', (0.025, 0.3, 0.025), (0, L / 2 - 0.12, 0.27), M['wood'], bevel=0), 'body')
    # mast, yard and a square team sail, bellied forward
    P(cyl('mast', 0.022, 0.016, 1.25, (0, -0.05, 0.72), M['wood'], seg=8), 'body')
    P(cyl('yard', 0.014, 0.014, 0.7, (0, -0.07, 1.24), M['wood'], seg=6, rot=(0, PI / 2, 0)), 'sail')
    sail = A.panel('sail_cloth', 0.66, 1.22, 0.62, 0.36, 0.34, M['team'], cy=0.24, flare=0.05, rows=5, cols=7)
    P(sail, 'sail')
    P(A.tube_path('stay', [(0, -0.05, 1.32), (0, -L / 2 - 0.02, 0.34)], [0.004, 0.004], M['rope'], seg=4), 'body')
    for s in (-1, 1):
        P(A.tube_path('shroud', [(0, -0.05, 1.2), (s * B * 0.46, 0.05, 0.2)], [0.004, 0.004], M['rope'], seg=4), 'body')
    # fishing gear: a net over the side on a boom, a basket of catch, a coil of rope
    P(A.tube_path('boom', [(0.18, 0.2, 0.25), (0.62, 0.2, 0.42)], [0.012, 0.01], M['wood'], seg=5), 'net')
    for i in range(5):
        P(A.tube_path('net_line', [(0.62, 0.2, 0.42), (0.52 + i * 0.05, 0.1 + i * 0.05, 0.02)], [0.004, 0.003], M['rope'], seg=3), 'net')
    P(sphere('net_bag', 0.11, (0.6, 0.2, 0.04), M['rope'], seg=8, rings=5, scale=(1, 1.3, 0.6)), 'net')
    P(cyl('basket', 0.08, 0.065, 0.1, (-0.12, 0.3, 0.19), M['straw'], seg=10), 'body')
    for i in range(3):
        P(sphere('fish', 0.028, (-0.12 + (i - 1) * 0.035, 0.3, 0.25), M['iron'], seg=6, rings=4, scale=(0.6, 1.8, 0.6)), 'body')
    P(cyl('coil', 0.06, 0.06, 0.03, (0.1, -0.35, 0.15), M['rope'], seg=10), 'body')

    def walk(k):
        return {'sail': (4 + 3 * S(k * TAU), 0, 0), 'net': (0, 0, 0)}

    def work(k):
        # haul the net up and let it down again
        u = 0.5 - 0.5 * math.cos(k * TAU)
        return {'net': (-38 * u, 0, 0), 'sail': (2 * S(k * TAU), 0, 0)}

    def idle(k):
        return {'sail': (2 * S(k * TAU), 0, 0)}
    return {'walk': (36, 6, walk), 'work': (60, 12, work), 'idle': (60, 6, idle)}

# ------------------------------------------------------------------ scorpion
def rod(P, name, a, b, t, mat, bone):
    """A square timber from a to b, rotated about its own centre (beam() suits near-vertical posts)."""
    from mathutils import Vector
    a, b = Vector(a), Vector(b)
    d = b - a
    o = box(name, (t, t, d.length), (0, 0, 0), mat, bevel=0.006)
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    o.location = (a + b) / 2
    bpy.context.view_layer.update()
    apply_transform(o)
    P(o, bone)


def scorpion(r, M):
    """A great crossbow on a light wheeled cart: torsion skeins at the front drive two arms."""
    AL, AR = (-0.13, -0.36, 0.64), (0.13, -0.36, 0.64)
    TL, TR = (-0.5, -0.2, 0.64), (0.5, -0.2, 0.64)
    machine_skeleton(r, [('arm.L', AL, TL), ('arm.R', AR, TR)])
    P = r.part
    chassis(r, P, M, L=0.95, W=0.44, z=0.28, wr=0.15)
    # a short post and yoke carry the tiller, tilted a little up at the front
    P(cyl('mount', 0.06, 0.07, 0.26, (0, 0.02, 0.44), M['dwood'], seg=8), 'body')
    for s in (-1, 1):
        rod(P, 'brace', (s * 0.2, 0.25, 0.31), (s * 0.05, 0.05, 0.56), 0.045, M['wood'], 'body')
    P(box('tiller', (0.09, 1.05, 0.08), (0, 0.0, 0.6), M['wood'], bevel=0.008, rot=(-0.06, 0, 0)), 'body')
    P(box('groove', (0.03, 0.9, 0.02), (0, -0.02, 0.645), M['dwood'], bevel=0, rot=(-0.06, 0, 0)), 'body')
    # the torsion frame: two iron-capped rope skeins in an oak box
    P(box('frame_top', (0.42, 0.11, 0.06), (0, -0.36, 0.78), M['wood'], bevel=0.008), 'body')
    P(box('frame_bot', (0.42, 0.11, 0.06), (0, -0.36, 0.5), M['wood'], bevel=0.008), 'body')
    for s in (-1, 1):
        P(box('frame_side', (0.05, 0.11, 0.3), (s * 0.2, -0.36, 0.64), M['wood'], bevel=0.006), 'body')
        P(cyl('skein', 0.045, 0.045, 0.3, (s * 0.13, -0.36, 0.64), M['rope'], seg=10), 'body')
        for z in (0.815, 0.465):
            P(cyl('skein_cap', 0.06, 0.06, 0.025, (s * 0.13, -0.36, z), M['iron'], seg=10), 'body')
    P(box('frame_plate', (0.1, 0.12, 0.31), (0, -0.36, 0.64), M['iron'], bevel=0.004), 'body')
    # the arms, iron-tipped, and the drawn bowstring (each half rides its arm)
    for (a, t, bone) in ((AL, TL, 'arm.L'), (AR, TR, 'arm.R')):
        rod(P, 'arm', a, t, 0.05, M['dwood'], bone)
        P(sphere('tip', 0.03, t, M['iron'], seg=8, rings=6), bone)
        rod(P, 'string', t, (0, 0.16, 0.66), 0.012, M['rope'], bone)
    # the loaded bolt: shaft, iron head, team-coloured vanes
    P(cyl('bolt', 0.018, 0.018, 0.78, (0, -0.24, 0.675), M['wood'], seg=6, rot=(PI / 2, 0, 0)), 'body')
    P(cyl('bolt_head', 0.0, 0.04, 0.12, (0, -0.68, 0.675), M['iron'], seg=6, rot=(PI / 2, 0, 0)), 'body')
    for a in (0, PI / 2):
        P(box('vane', (0.08, 0.12, 0.008), (0, 0.1, 0.675), M['team'], bevel=0, rot=(0, a, 0)), 'body')
    # trigger block, winch with spokes at the back
    P(box('trigger', (0.12, 0.08, 0.07), (0, 0.18, 0.67), M['iron'], bevel=0.006), 'body')
    P(cyl('winch', 0.04, 0.04, 0.36, (0, 0.44, 0.6), M['dwood'], seg=8, rot=(0, PI / 2, 0)), 'body')
    for s in (-1, 1):
        for a in (0, PI / 2):
            P(box('winch_spoke', (0.025, 0.025, 0.2), (s * 0.2, 0.44, 0.6), M['wood'], bevel=0, rot=(a, 0, 0)), 'body')
    # a spare bolt rack, a team pavise and pennant
    for i in range(3):
        P(cyl('spare_bolt', 0.014, 0.014, 0.6, (-0.12 + i * 0.03, 0.12, 0.35), M['wood'], seg=5, rot=(PI / 2, 0, 0)), 'body')
    P(box('pavise', (0.52, 0.03, 0.2), (0, -0.56, 0.38), M['team'], bevel=0.006), 'body')
    P(box('pavise_rim', (0.54, 0.02, 0.03), (0, -0.555, 0.485), M['dwood'], bevel=0), 'body')
    P(cyl('pole', 0.012, 0.012, 0.5, (-0.24, 0.42, 0.55), M['wood'], seg=5), 'body')
    P(box('pennant', (0.012, 0.18, 0.1), (-0.24, 0.51, 0.74), M['team'], bevel=0), 'body')

    def walk(k):
        return merge(roll(k), {'lift': (0, 0, abs(S(k * TAU * 2)) * 0.006)})

    def attack(k):
        # the arms snap forward as the string is loosed, then are winched slowly back
        if k < 0.08:
            a_ = 34 * (k / 0.08)
        elif k < 0.2:
            a_ = 34 - 6 * S((k - 0.08) / 0.12 * PI)
        else:
            a_ = 34 * (1 - (k - 0.2) / 0.8)
        return {'arm.L': (0, 0, ARM * a_), 'arm.R': (0, 0, ARM * a_),
                'lift': (0, 0.015 * max(0.0, 1 - abs(k - 0.06) / 0.08), 0)}

    def idle(k):
        return {'arm.L': (0, 0, 0)}
    return {'walk': (24, 12, walk), 'attack': (36, 18, attack), 'idle': (24, 2, idle)}


ARM = float(os.environ.get('SCORPION_ARM', '1'))  # direction that swings the arm tips forward (-Y)


def merge(*ds):
    out = {}
    for d in ds:
        out.update(d)
    return out


BUILDERS = {'mangonel': mangonel, 'ram': ram, 'scorpion': scorpion, 'fishing_ship': fishing_ship}


def build(name):
    reset()
    M = mats()
    M['shot'] = flat('shot', (0.42, 0.4, 0.37))
    r = Rig(name)
    spec = BUILDERS[name](r, M)
    r.measure()
    r.bake(name)
    r.actions(FPS, spec)
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        build(n)
