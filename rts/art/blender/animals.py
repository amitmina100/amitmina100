"""Rigged animals: sheep, wild boar and deer. Face Blender -Y (game +Z).
Sheep wear a 'team_cloth' collar (tinted for the owner).
Run: python art/blender/animals.py [sheep|boar|deer]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, smooth, flat
from units import merge, OUT, FPS

TAU = 2 * math.pi
S = math.sin


def skeleton(r, hip_z, fy, by, neck_from, neck_to, tail_from, tail_to, leg_x):
    """Body, neck, tail and four single-segment legs (front at y=fy, back at y=by)."""
    r.bone('body', (0, 0, hip_z), (0, 0, hip_z + 0.1))
    r.bone('neck', neck_from, neck_to, 'body')
    r.bone('tail', tail_from, tail_to, 'body')
    for n, x, y in (('fl', leg_x, fy), ('fr', -leg_x, fy), ('bl', leg_x, by), ('br', -leg_x, by)):
        r.bone(n, (x, y, hip_z - 0.02), (x, y, 0.02), 'body')
    r.done_bones()


def legs(r, mat, hoof, x, fy, by, top, r1, r2):
    for n, lx, y in (('fl', x, fy), ('fr', -x, fy), ('bl', x, by), ('br', -x, by)):
        r.part(smooth(cyl('leg', r1, r2, top - 0.03, (lx, y, (top + 0.03) / 2), mat, seg=6)), n)
        r.part(cyl('hoof', r2 * 1.15, r2 * 1.25, 0.04, (lx, y, 0.03), hoof, seg=6), n)


def gait(k, amp=28, trot=True):
    a = k * TAU
    out = {}
    # diagonal pairs move together (trot)
    for n, ph in (('fl', 0), ('br', 0), ('fr', 0.5), ('bl', 0.5)) if trot else (('fl', 0), ('fr', 0.12), ('bl', 0.5), ('br', 0.62)):
        out[n] = (amp * S(a + ph * TAU), 0, 0)
    return out


# ------------------------------------------------------------------ sheep
def fleece(name, centre, radii, mat, curl=0.07, seed=0):
    """A woolly coat: an ellipsoid pushed out into lumpy locks and fine curls, tucked in below."""
    import bmesh
    from mathutils import Vector, noise
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=72, v_segments=44, radius=1.0)
    off = Vector((seed * 3.1, seed * 1.7, 0))
    for v in bm.verts:
        d = v.co.normalized()
        locks = noise.noise(d * 4.0 + off) * 0.5 + noise.noise(d * 9.0 + off) * 0.5
        curls = 1 - abs(noise.noise(d * 15 + off))  # rounded tufts
        k = 1 + curl * (0.6 * locks + 0.5 * curls)
        if d.z < -0.2:  # belly: tuck in so the legs show
            k *= 1 + 0.15 * (d.z + 0.2)
        v.co = Vector((d.x * radii[0] * k, d.y * radii[1] * k, d.z * radii[2] * k)) + Vector(centre)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return smooth(o)


def sheep(r):
    """A sheep: a pale-faced skinned body (long head, neck, slim jointed legs) under a thick, curly
    fleece, with a woolly topknot, small ears, dark eyes and a broad team-coloured collar where the
    wool meets the head."""
    import anatomy as A
    from rig import loft
    # a dark-faced breed: cream fleece (shaded into locks and curls in rig.shade), black face and legs
    wool = flat('fleece', (0.8, 0.74, 0.6), 1.0)
    face = flat('face', (0.055, 0.046, 0.04), 0.75)
    hoof = flat('hoof', (0.3, 0.27, 0.25))
    team = material('team_cloth', color=(0.85, 0.85, 0.85), rough=0.7)
    eyes = flat('eyes', (0.02, 0.02, 0.02), 0.3)
    eyewhite = flat('eyewhite', (0.12, 0.09, 0.07), 0.4)
    inner = flat('inner_ear', (0.78, 0.6, 0.56))
    skeleton(r, 0.36, -0.13, 0.14, (0, -0.2, 0.4), (0, -0.3, 0.46), (0, 0.24, 0.38), (0, 0.29, 0.28), 0.075)
    P = r.part
    N = [((0, -0.1, 0.38), (0.09, 0.09), 'body'),     # 0 chest (root)
         ((0, -0.2, 0.43), (0.055, 0.055), 'neck'),   # 1 neck
         ((0, -0.275, 0.485), (0.054, 0.056), 'neck'),  # 2 poll
         ((0, -0.34, 0.47), (0.047, 0.05), 'neck'),     # 3 face
         ((0, -0.4, 0.435), (0.033, 0.035), 'neck'),    # 4 muzzle
         ((0, 0.12, 0.38), (0.09, 0.09), 'body')]     # 5 rump
    E = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5)]
    for n, x, y in (('fl', 0.072, -0.13), ('fr', -0.072, -0.13), ('bl', 0.072, 0.14), ('br', -0.072, 0.14)):
        k = len(N)
        N += [((x, y, 0.3), (0.034, 0.034), n), ((x, y + (0.012 if n[0] == 'b' else -0.004), 0.17), (0.019, 0.019), n),
              ((x, y, 0.05), (0.016, 0.016), n)]
        E += [(0 if n[0] == 'f' else 5, k), (k, k + 1), (k + 1, k + 2)]
        P(loft('hoof', [(0.0, 0.018, 0.021, -0.003), (0.03, 0.015, 0.017)], hoof, x=x, seg=8), n)
        r.parts[-1].location.y = y
        bpy.context.view_layer.update()
        apply_transform(r.parts[-1])
    A.skin_figure(r, 'sheepbody', N, E, lambda c, nrm: face)
    P(fleece('fleece', (0, 0.02, 0.385), (0.172, 0.258, 0.18), wool, curl=0.13, seed=1), 'body')
    P(fleece('topknot', (0, -0.262, 0.528), (0.036, 0.04, 0.024), wool, curl=0.14, seed=2), 'neck')
    P(fleece('tail', (0, 0.27, 0.37), (0.035, 0.04, 0.05), wool, curl=0.15, seed=3), 'tail')
    for s_ in (1, -1):
        # small ear held out and back (pink inside), dark eye
        P(A.tube_path('ear', [(s_ * 0.042, -0.268, 0.498), (s_ * 0.072, -0.258, 0.498), (s_ * 0.096, -0.248, 0.486)],
                      [0.01, 0.012, 0.004], face, seg=6), 'neck')
        P(A.tube_path('earin', [(s_ * 0.055, -0.271, 0.492), (s_ * 0.078, -0.262, 0.49)], [0.0055, 0.0045], inner, seg=5), 'neck')
        P(sphere('eyewhite', 0.011, (s_ * 0.041, -0.34, 0.488), eyewhite, seg=8, rings=5, scale=(0.7, 1, 0.8)), 'neck')
        P(sphere('eye', 0.006, (s_ * 0.046, -0.343, 0.488), eyes, seg=6, rings=4, scale=(0.7, 1.3, 0.7)), 'neck')
    # broad collar band round the neck, tilted with it, just in front of the fleece
    P(cyl('collar', 0.066, 0.06, 0.062, (0, -0.245, 0.455), team, seg=16, rot=(math.radians(54), 0, 0), bevel=0.008), 'neck')

    def walk(k):
        return merge(gait(k, 26), {'neck': (4 * S(k * TAU * 2), 0, 0), 'lift': (0, 0, 0.012 * abs(S(k * TAU * 2)))})

    def idle(k):
        # graze: head down, nibbling, tail flick
        a = k * TAU
        down = 50 * min(1.0, k / 0.1) if k < 0.7 else 50 * max(0.0, 1 - (k - 0.7) / 0.1)
        return {'neck': (down + 4 * S(a * 6), 0, 0), 'tail': (0, 0, 12 * S(a * 3))}
    return {'walk': (16, 8, walk), 'idle': (96, 16, idle)}


# ------------------------------------------------------------------ boar
def boar(r):
    hide = flat('hide', (0.24, 0.16, 0.1), 0.95)
    dark = flat('bristle', (0.1, 0.07, 0.05), 1.0)
    snout = flat('snout', (0.36, 0.24, 0.2))
    tusk = flat('tusk', (0.92, 0.88, 0.76), 0.5)
    hoof = flat('hoof', (0.08, 0.06, 0.05))
    eyes = flat('eyes', (0.6, 0.1, 0.05), 0.3)
    skeleton(r, 0.34, -0.16, 0.17, (0, -0.2, 0.38), (0, -0.3, 0.5), (0, 0.3, 0.42), (0, 0.36, 0.3), 0.085)
    P = r.part
    P(sphere('body', 0.22, (0, 0.02, 0.38), hide, seg=12, rings=8, scale=(0.8, 1.45, 0.85)), 'body')
    P(sphere('shoulders', 0.2, (0, -0.15, 0.42), hide, seg=12, rings=8, scale=(0.85, 0.9, 0.95)), 'body')
    P(box('mane', (0.05, 0.42, 0.08), (0, -0.06, 0.58), dark, bevel=0.02, rot=(0.1, 0, 0)), 'body')
    for i in range(5):
        P(box('bristle', (0.03, 0.04, 0.07), (0, -0.24 + i * 0.09, 0.6 - i * 0.012), dark, bevel=0, rot=(0.3, 0, 0)), 'body')
    P(cyl('head', 0.12, 0.06, 0.26, (0, -0.37, 0.36), hide, seg=8, rot=(math.radians(100), 0, 0)), 'neck')
    P(cyl('snout', 0.055, 0.055, 0.04, (0, -0.5, 0.33), snout, seg=8, rot=(math.radians(100), 0, 0)), 'neck')
    for s in (1, -1):
        P(cyl('tusk', 0.015, 0.0, 0.09, (s * 0.05, -0.46, 0.34), tusk, seg=5, rot=(-0.6, s * 0.4, 0)), 'neck')
        P(box('ear', (0.04, 0.03, 0.07), (s * 0.06, -0.3, 0.47), dark, bevel=0, rot=(0.3, s * 0.3, 0)), 'neck')
        P(sphere('eye', 0.012, (s * 0.06, -0.4, 0.41), eyes, seg=5, rings=3), 'neck')
    P(smooth(cyl('tailm', 0.012, 0.008, 0.14, (0, 0.34, 0.37), dark, seg=5, rot=(-0.4, 0, 0))), 'tail')
    legs(r, hide, hoof, 0.085, -0.16, 0.17, 0.26, 0.035, 0.025)

    def walk(k):
        return merge(gait(k, 30), {'neck': (5 * S(k * TAU * 2), 0, 0), 'lift': (0, 0, 0.015 * abs(S(k * TAU * 2))), 'tail': (0, 0, 15 * S(k * TAU))})

    def attack(k):
        # head down, charge forward and toss the tusks up
        if k < 0.4:
            t = k / 0.4
            nk, bd, lift = 25 * t, 4 * t, 0
        elif k < 0.6:
            t = (k - 0.4) / 0.2
            nk, bd, lift = 25 - 55 * t, 4 - 10 * t, 0.03 * t
        else:
            t = (k - 0.6) / 0.4
            nk, bd, lift = -30 + 30 * t, -6 + 6 * t, 0.03 * (1 - t)
        return {'neck': (nk, 0, 0), 'body': (bd, 0, 0), 'fl': (-15 * (1 - abs(k - 0.5) * 2), 0, 0),
                'fr': (12, 0, 0), 'lift': (0, -0.05 * S(k * math.pi), lift)}

    def idle(k):
        a = k * TAU
        return {'neck': (20 + 10 * S(a * 2), 0, 8 * S(a)), 'tail': (0, 0, 20 * S(a * 4))}
    return {'walk': (14, 8, walk), 'attack': (20, 10, attack), 'idle': (72, 12, idle)}


# ------------------------------------------------------------------ deer
def deer(r):
    coat = flat('coat', (0.55, 0.36, 0.2), 0.85)
    belly = flat('belly', (0.85, 0.78, 0.66))
    dark = flat('dark', (0.12, 0.09, 0.07))
    antler = flat('antler', (0.78, 0.7, 0.55), 0.6)
    eyes = flat('eyes', (0.02, 0.02, 0.02), 0.3)
    skeleton(r, 0.58, -0.17, 0.17, (0, -0.22, 0.66), (0, -0.33, 0.9), (0, 0.27, 0.66), (0, 0.32, 0.6), 0.07)
    P = r.part
    P(sphere('body', 0.16, (0, 0.0, 0.62), coat, seg=12, rings=8, scale=(0.85, 1.6, 0.9)), 'body')
    P(sphere('belly', 0.14, (0, 0.0, 0.57), belly, seg=10, rings=6, scale=(0.8, 1.5, 0.6)), 'body')
    P(smooth(cyl('neckm', 0.06, 0.045, 0.3, (0, -0.28, 0.78), coat, seg=8, rot=(math.radians(32), 0, 0))), 'neck')
    P(cyl('head', 0.055, 0.03, 0.17, (0, -0.4, 0.9), coat, seg=8, rot=(math.radians(110), 0, 0)), 'neck')
    P(sphere('nose', 0.025, (0, -0.48, 0.87), dark, seg=6, rings=4), 'neck')
    for s in (1, -1):
        P(box('ear', (0.08, 0.02, 0.04), (s * 0.06, -0.34, 0.96), coat, bevel=0, rot=(0, s * -0.4, 0)), 'neck')
        P(sphere('eye', 0.012, (s * 0.04, -0.42, 0.93), eyes, seg=5, rings=3), 'neck')
        # antlers: a beam with two tines
        P(cyl('beam', 0.012, 0.008, 0.22, (s * 0.06, -0.34, 1.05), antler, seg=5, rot=(0.25, s * 0.45, 0)), 'neck')
        P(cyl('tine', 0.008, 0.004, 0.1, (s * 0.07, -0.39, 1.06), antler, seg=4, rot=(0.9, s * 0.2, 0)), 'neck')
        P(cyl('tine2', 0.008, 0.004, 0.09, (s * 0.1, -0.32, 1.13), antler, seg=4, rot=(0.2, s * 0.8, 0)), 'neck')
    P(sphere('tail', 0.04, (0, 0.27, 0.66), belly, seg=6, rings=4, scale=(1, 0.7, 1.3)), 'tail')
    legs(r, coat, dark, 0.07, -0.17, 0.17, 0.5, 0.024, 0.016)

    def walk(k):  # bounding run
        a = k * TAU
        return merge(gait(k, 38, trot=False), {'body': (6 * S(a), 0, 0), 'neck': (-8 * S(a + 0.6), 0, 0),
                                               'lift': (0, 0, 0.05 * abs(S(a))), 'tail': (-20, 0, 0)})

    def idle(k):
        a = k * TAU
        graze = 70 if 0.2 < k < 0.7 else 0
        return {'neck': (graze + 3 * S(a * 8), 0, 0), 'tail': (0, 0, 15 * S(a * 5))}
    return {'walk': (14, 14, walk), 'idle': (120, 20, idle)}


BUILDERS = {'sheep': sheep, 'boar': boar, 'deer': deer}


def build(name):
    reset()
    r = Rig(name)
    spec = BUILDERS[name](r)
    r.measure(up_bones=())
    r.bake(name, metal_names=())
    r.actions(FPS, spec)
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        build(n)
