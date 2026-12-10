"""Rigged mounted units: scout (light rider) and knight (armoured, caparisoned horse).
Faces Blender -Y (game +Z). Run: python art/blender/cavalry.py [scout|knight]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, smooth, flat
from rig import loft
from units import mats, merge, OUT, FPS
import units as U
import anatomy as A

TAU = 2 * math.pi
S = math.sin
RZ, RY = 0.42, 0.04  # rider offset from a standing figure


def skeleton(r):
    r.bone('body', (0, 0, 0.62), (0, 0, 0.74))
    r.bone('neck', (0, -0.3, 0.74), (0, -0.48, 0.98), 'body')
    r.bone('tail', (0, 0.4, 0.74), (0, 0.48, 0.48), 'body')
    for name, x, y in (('fl', 0.085, -0.24), ('fr', -0.085, -0.24), ('bl', 0.085, 0.26), ('br', -0.085, 0.26)):
        r.bone(name, (x, y, 0.6), (x, y, 0.33), 'body')
        r.bone(name + '2', (x, y, 0.33), (x, y, 0.03), name)
    z = RZ
    r.bone('hips', (0, RY, 0.42 + z), (0, RY, 0.48 + z), 'body')
    r.bone('spine', (0, RY, 0.48 + z), (0, RY, 0.68 + z), 'hips')
    r.bone('head', (0, RY, 0.68 + z), (0, RY, 0.9 + z), 'spine')
    for s, side in ((1, 'L'), (-1, 'R')):
        r.bone(f'arm.{side}', (s * 0.15, RY, 0.64 + z), (s * 0.15, RY, 0.40 + z), 'spine')
    r.bone('weapon', (-0.15, RY, 0.385 + z), (-0.15, RY - 0.15, 0.385 + z), 'arm.R')
    r.bone('offhand', (0.15, RY, 0.385 + z), (0.15, RY - 0.15, 0.385 + z), 'arm.L')
    r.done_bones()


def horse(r, M, coat, armoured):
    """One continuous horse body (Skin modifier): barrel, deep chest, croup, arched neck, a long
    head with a tapering muzzle, jointed legs with slim cannons. Mane, tail and tack on top."""
    P = r.part
    hc = flat('coat_' + ('k' if armoured else 's'), coat, 0.75)
    mane = flat('mane', (0.06, 0.045, 0.035))
    muzzle = flat('muzzle', (0.12, 0.08, 0.06))
    sock = flat('sock', (0.75, 0.72, 0.66))
    hoof = flat('hoof', (0.1, 0.08, 0.06))
    N = [((0, 0.0, 0.63), (0.15, 0.15), 'body'),        # 0 barrel (root)
         ((0, -0.2, 0.66), (0.14, 0.14), 'body'),       # 1 chest
         ((0, -0.31, 0.75), (0.1, 0.1), 'body'),        # 2 withers / neck base
         ((0, -0.39, 0.86), (0.075, 0.075), 'neck'),    # 3 neck
         ((0, -0.45, 0.96), (0.058, 0.058), 'neck'),    # 4 poll
         ((0, -0.52, 0.94), (0.056, 0.056), 'neck'),    # 5 cheek
         ((0, -0.63, 0.85), (0.036, 0.036), 'neck'),    # 6 muzzle
         ((0, 0.2, 0.65), (0.145, 0.145), 'body'),      # 7 flank
         ((0, 0.33, 0.66), (0.12, 0.12), 'body')]       # 8 croup
    E = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (0, 7), (7, 8)]
    for n, x, y in (('fl', 0.08, -0.22), ('fr', -0.08, -0.22), ('bl', 0.08, 0.27), ('br', -0.08, 0.27)):
        hind = n[0] == 'b'
        k = len(N)
        top = 1 if not hind else 8
        if hind:  # gaskin and hock angle back
            N += [((x, y, 0.56), (0.075, 0.075), n), ((x, y + 0.05, 0.31), (0.034, 0.034), n),
                  ((x, y + 0.04, 0.27), (0.028, 0.028), n + '2'), ((x, y + 0.01, 0.1), (0.03, 0.03), n + '2'),
                  ((x, y + 0.005, 0.045), (0.026, 0.026), n + '2')]
        else:
            N += [((x, y, 0.55), (0.065, 0.065), n), ((x, y - 0.01, 0.33), (0.036, 0.036), n),
                  ((x, y - 0.005, 0.29), (0.027, 0.027), n + '2'), ((x, y, 0.1), (0.029, 0.029), n + '2'),
                  ((x, y - 0.005, 0.045), (0.025, 0.025), n + '2')]
        E += [(top, k), (k, k + 1), (k + 1, k + 2), (k + 2, k + 3), (k + 3, k + 4)]

    def paint(c, nrm):
        if c.y < -0.6 and c.z < 0.92:
            return muzzle
        if not armoured and c.z < 0.15:
            return sock
        return hc
    A.skin_figure(r, 'horse', N, E, paint)
    # ears, eyes, mane, forelock, tail
    for s_ in (1, -1):
        P(loft('ear', [(0.0, 0.016, 0.01), (0.04, 0.012, 0.008), (0.07, 0.002, 0.002)], hc, x=0, seg=6), 'neck')
        r.parts[-1].location = (s_ * 0.032, -0.46, 0.99)
        r.parts[-1].rotation_euler = (0.25, s_ * 0.25, 0)
        bpy.context.view_layer.update()
        apply_transform(r.parts[-1])
        P(sphere('eye', 0.011, (s_ * 0.048, -0.53, 0.955), M['eyes'], seg=6, rings=4), 'neck')
    P(A.tube_path('mane', [(0, -0.29, 0.83), (0, -0.36, 0.92), (0, -0.42, 0.99), (0, -0.47, 1.02)],
                  [0.03, 0.028, 0.022, 0.016], mane, seg=6), 'neck')
    P(A.tube_path('forelock', [(0, -0.47, 1.02), (0, -0.52, 0.99)], [0.014, 0.008], mane, seg=5), 'neck')
    P(A.tube_path('tail', [(0, 0.41, 0.71), (0, 0.46, 0.65), (0, 0.48, 0.53), (0, 0.475, 0.4)],
                  [0.028, 0.036, 0.034, 0.012], mane, seg=8), 'tail')
    for n, x, y in (('fl', 0.08, -0.22), ('fr', -0.08, -0.22), ('bl', 0.08, 0.28), ('br', -0.08, 0.28)):
        P(loft('hoof', [(0.0, 0.034, 0.038, -0.008), (0.045, 0.029, 0.032, -0.004), (0.065, 0.026, 0.028)], hoof, x=x, seg=10), n + '2')
        r.parts[-1].location.y = y + (0.005 if n[0] == 'b' else -0.005)
        bpy.context.view_layer.update()
        apply_transform(r.parts[-1])
    # tack: bridle, reins, saddle with pommel and cantle, girth, stirrups
    P(A.tube_path('noseband', [(0.04, -0.6, 0.87), (0, -0.635, 0.885), (-0.04, -0.6, 0.87)], [0.006] * 3, M['dleather'], seg=4), 'neck')
    for s_ in (1, -1):
        P(A.tube_path('cheekstrap', [(s_ * 0.05, -0.47, 0.98), (s_ * 0.042, -0.6, 0.87)], [0.005, 0.005], M['dleather'], seg=4), 'neck')
        P(A.tube_path('rein', [(s_ * 0.04, -0.61, 0.86), (s_ * 0.07, -0.42, 0.8), (s_ * 0.08, -0.2, 0.83)], [0.004] * 3, M['dleather'], seg=4), 'neck')
    P(A.loft_y('saddle', [(-0.12, 0.08, 0.03, 0.79), (-0.06, 0.13, 0.035, 0.785), (0.08, 0.13, 0.035, 0.785), (0.15, 0.09, 0.04, 0.8)],
               M['dleather'], seg=14), 'body')
    P(A.loft_y('cantle', [(0.12, 0.08, 0.04, 0.82), (0.155, 0.075, 0.045, 0.83)], M['dleather'], seg=12), 'body')
    P(A.loft_y('saddlepommel', [(-0.14, 0.05, 0.03, 0.81), (-0.11, 0.06, 0.04, 0.81)], M['dleather'], seg=12), 'body')
    P(A.loft_y('girth', [(-0.07, 0.158, 0.158, 0.63), (-0.04, 0.158, 0.158, 0.63)], M['dleather'], seg=18, cap=False), 'body')
    for s_ in (1, -1):
        P(A.tube_path('leather', [(s_ * 0.13, -0.02, 0.78), (s_ * 0.165, -0.03, 0.6), (s_ * 0.17, -0.035, 0.52)], [0.006] * 3, M['dleather'], seg=4), 'body')
        P(A.tube_path('stirrup', [(s_ * 0.17, -0.06, 0.52), (s_ * 0.17, -0.06, 0.49), (s_ * 0.17, -0.01, 0.49), (s_ * 0.17, -0.01, 0.52)],
                      [0.006] * 4, M['iron'], seg=4), 'body')
    if armoured:
        # caparison: team cloth over the back, falling in folds to the knees; steel chanfron
        P(A.loft_y('capar', [(-0.3, 0.11, 0.09, 0.7), (-0.22, 0.165, 0.15, 0.645), (0.0, 0.172, 0.155, 0.63),
                             (0.24, 0.168, 0.15, 0.64), (0.4, 0.12, 0.11, 0.65), (0.44, 0.05, 0.05, 0.67)], M['team'], seg=20), 'body')
        P(loft('skirt', [(0.36, 0.19, 0.43, 0.02, 0.05), (0.45, 0.182, 0.42, 0.02, 0.03), (0.6, 0.172, 0.4, 0.02, 0.0)],
               M['team'], seg=40, folds=18, cap_bottom=False, cap_top=False), 'body')
        P(loft('trim', [(0.35, 0.196, 0.44, 0.02), (0.372, 0.194, 0.437, 0.02)], M['gold'], seg=40, cap_bottom=False, cap_top=False), 'body')
        P(A.tube_path('crinet', [(0, -0.28, 0.79), (0, -0.37, 0.88), (0, -0.44, 0.97)], [0.09, 0.078, 0.064], M['team'], seg=12), 'neck')
        P(A.tube_path('chanfron', [(0, -0.47, 0.985), (0, -0.55, 0.93), (0, -0.62, 0.875)], [0.05, 0.048, 0.034], M['iron'], seg=10), 'neck')
    else:
        P(A.loft_y('blanket', [(-0.1, 0.16, 0.16, 0.66), (0.1, 0.16, 0.16, 0.66)], M['team'], seg=20, cap=False), 'body')
        P(A.loft_y('blanket_trim', [(-0.11, 0.164, 0.164, 0.66), (-0.095, 0.164, 0.164, 0.66)], M['linen'], seg=20, cap=False), 'body')
        P(A.loft_y('bedroll', [(0.16, 0.12, 0.03, 0.82), (0.22, 0.12, 0.03, 0.82)], M['linen'], seg=10), 'body')


def rider(r, M, armoured):
    """Seated rider: one skinned body (torso, arms, legs astride the horse), face and kit."""
    P = r.part
    z, y = RZ, RY
    head = (0, y + 0.004, 0.808 + z)
    nodes, edges = A.person_nodes(seated=True, y=y, z=z, legs_bone='body')
    sleeve = 'mail' if armoured else 'leather'

    def paint(c, n):
        zz = c.z - z
        if zz > 0.69:
            return M['skin']
        if abs(c.x) > 0.12 and zz > 0.38 and c.y > y - 0.07:
            if zz < 0.47:
                return M['dleather'] if armoured else M['skin']
            return M[sleeve]
        if zz < 0.44:
            return M['hose']
        return M['team']
    A.skin_figure(r, 'rider', nodes, edges, paint)
    for s_, side in ((1, 'L'), (-1, 'R')):
        ax = s_ * 0.15
        P(sphere('hand', 0.027, (ax, y - 0.004, 0.388 + z), M['dleather'] if armoured else M['skin'], seg=10, rings=7, scale=(0.75, 1, 1.15)), f'arm.{side}')
        P(sphere('fingers', 0.021, (ax, y - 0.012, 0.36 + z), M['dleather'] if armoured else M['skin'], seg=8, rings=6, scale=(0.75, 1, 1.1)), f'arm.{side}')
        P(loft('boot', [(0.47, 0.034, 0.06, y - 0.21), (0.5, 0.036, 0.062, y - 0.215), (0.54, 0.032, 0.04, y - 0.2),
                        (0.64, 0.033, 0.035, y - 0.19), (0.66, 0.039, 0.041, y - 0.19)], M['mail'] if armoured else M['dleather'],
               x=s_ * 0.166, seg=10), 'body')
    P(loft('belt', [(0.438 + z, 0.116, 0.092, y), (0.478 + z, 0.112, 0.088, y)], M['leather'], seg=18), 'hips')
    if armoured:
        # surcoat over mail, falling over the saddle front and back
        P(loft('surcoat', [(0.36 + z, 0.15, 0.17, y, 0.05), (0.44 + z, 0.112, 0.088, y, 0.0), (0.66 + z, 0.085, 0.066, y)],
               M['team'], seg=24, folds=6, cap_bottom=False), 'spine')
        # great helm: flat-topped, eye slits, breaths, a cross and a crest
        P(loft('greathelm', [(0.735 + z, 0.07, 0.076, y + 0.004), (0.76 + z, 0.078, 0.086, y + 0.004), (0.87 + z, 0.078, 0.084, y + 0.004),
                             (0.9 + z, 0.07, 0.076, y + 0.004), (0.912 + z, 0.05, 0.055, y + 0.004)], M['iron'], seg=18), 'head')
        P(box('slit', (0.13, 0.016, 0.012), (0, y - 0.082, 0.83 + z), M['eyes'], bevel=0), 'head')
        P(box('cross_v', (0.018, 0.014, 0.11), (0, y - 0.083, 0.785 + z), M['gold'], bevel=0), 'head')
        P(box('cross_h', (0.1, 0.014, 0.016), (0, y - 0.083, 0.805 + z), M['gold'], bevel=0), 'head')
        P(A.tube_path('crest', [(0, y + 0.06, 0.92 + z), (0, y, 0.955 + z), (0, y - 0.05, 0.93 + z)], [0.012, 0.03, 0.014], M['team'], seg=8), 'head')
        for s_ in (1, -1):
            P(loft('pauldron', [(0.62 + z, 0.05, 0.052, y), (0.66 + z, 0.052, 0.054, y), (0.69 + z, 0.03, 0.03, y)], M['iron'], x=s_ * 0.14, seg=12),
              f'arm.{"L" if s_ > 0 else "R"}')
        A.sword(P, M, (-0.15, y, 0.385 + z), length=0.46)
        # heater shield
        out = [(0.2, y - 0.03 - w / 2, zz + z) for zz, w in ((0.6, 0.22), (0.5, 0.22), (0.4, 0.19), (0.32, 0.13), (0.27, 0.05), (0.25, 0.0))]
        out += [(0.2, 2 * (y - 0.03) - yy, zz) for _, yy, zz in reversed(out)]
        P(U.shield_plate('shield', out, 0.02, M['team']), 'arm.L')
        P(box('shield_band', (0.026, 0.035, 0.3), (0.214, y - 0.03, 0.45 + z), M['gold'], bevel=0), 'arm.L')
    else:
        P(loft('jerkin', [(0.4 + z, 0.13, 0.1, y, 0.04), (0.47 + z, 0.108, 0.084, y), (0.66 + z, 0.084, 0.064, y)],
               M['leather'], seg=22, folds=5, cap_bottom=False), 'spine')
        A.face(P, M, head, seed=7)
        A.hair_shell(P, M, 'short', head)
        keep = lambda d: d.z > -0.55 and not (d.y < -0.3 and -0.7 < d.z < 0.45 and abs(d.x) < 0.75)  # noqa: E731
        P(A._shell('hood', head, 0.088, 0.096, 0.1, keep, lambda d: 0.015 * A.noise.noise(d * 4), M['team']), 'head')
        P(A.tube_path('liripipe', [(0, y + 0.08, 0.86 + z), (0, y + 0.13, 0.8 + z), (0.01, y + 0.15, 0.72 + z)], [0.04, 0.028, 0.01], M['team'], seg=8), 'head')
        P(loft('cape', [(0.56 + z, 0.17, 0.125, y + 0.006, 0.07), (0.62 + z, 0.15, 0.11, y + 0.004, 0.04), (0.69 + z, 0.09, 0.08, y + 0.004)],
               M['team'], seg=24, folds=8, cap_bottom=False), 'spine')
        # light lance with a pennant
        P(A.tube_path('shaft', [(-0.15, y + 0.2, 0.385 + z), (-0.15, y - 0.75, 0.385 + z)], [0.011, 0.011], M['wood'], seg=6), 'weapon')
        P(cyl('tip', 0.022, 0.0, 0.1, (-0.15, y - 0.8, 0.385 + z), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
        P(box('pennant', (0.004, 0.13, 0.06), (-0.15, y - 0.62, 0.42 + z), M['team'], bevel=0), 'weapon')
        P(cyl('horn', 0.03, 0.012, 0.1, (0.13, y + 0.05, 0.45 + z), M['linen'], seg=8, rot=(0, math.pi / 2, 0)), 'hips')


def anims(armoured):
    def gallop(k):
        a = k * TAU
        legs = {}
        for n, ph in (('fl', 0.0), ('fr', 0.12), ('bl', 0.5), ('br', 0.62)):
            p = a + ph * TAU
            hind = n[0] == 'b'
            legs[n] = (34 * S(p), 0, 0)
            fold = max(0.0, math.cos(p))  # knee folds while the leg swings forward
            legs[n + '2'] = ((35 if hind else -55) * fold, 0, 0)
        return merge(legs, {
            'body': (5 * S(a), 0, 0), 'neck': (-10 * S(a + 0.6), 0, 0), 'tail': (-25 + 10 * S(a), 0, 0),
            'lift': (0, 0, 0.035 * abs(S(a))), 'spine': (12 - 6 * S(a), 0, 0), 'hips': (-5 * S(a), 0, 0),
        }, ride(0))

    def ride(k):
        if armoured:
            return {'arm.R': (25, 0, 8), 'weapon': (55, 0, 0), 'arm.L': (35, 0, 10)}
        return {'arm.R': (30, 0, 6), 'weapon': (-10, 0, 0), 'arm.L': (30, 0, 6)}

    def idle(k):
        a = k * TAU
        return merge({'neck': (12 + 8 * S(a), 0, 0), 'tail': (-10, 0, 18 * S(a * 2)), 'head': (0, 10 * S(a), 0),
                      'spine': (2 * S(a), 0, 0), 'bl2': (8, 0, 0)}, ride(0))

    def attack(k):
        a = k * TAU
        horse_ = {'body': (-6 * max(0.0, S(a)), 0, 0), 'fl': (25 * max(0.0, S(a)), 0, 0), 'fl2': (-40 * max(0.0, S(a)), 0, 0),
                  'neck': (-8 * S(a), 0, 0), 'tail': (-15, 0, 0)}
        if armoured:
            if k < 0.45:
                t = k / 0.45
                arm, w, lean = 25 + 125 * t, 55 - 30 * t, -6 * t
            elif k < 0.7:
                t = (k - 0.45) / 0.25
                arm, w, lean = 150 - 110 * t, 25 - 70 * t, -6 + 22 * t
            else:
                t = (k - 0.7) / 0.3
                arm, w, lean = 40 - 15 * t, -45 + 100 * t, 16 - 16 * t
            rider_ = {'arm.R': (arm, 0, 14), 'weapon': (w, 0, 0), 'arm.L': (40, 0, 10), 'spine': (lean, 0, 0)}
        else:
            if k < 0.4:
                t = k / 0.4
                arm, w, lean = 30 + 10 * t, -10 - 30 * t, -4 * t
            elif k < 0.6:
                t = (k - 0.4) / 0.2
                arm, w, lean = 40 + 45 * t, -40 - 45 * t, -4 + 20 * t
            else:
                t = (k - 0.6) / 0.4
                arm, w, lean = 85 - 55 * t, -85 + 75 * t, 16 - 16 * t
            rider_ = {'arm.R': (arm, 0, 6), 'weapon': (w, 0, 0), 'arm.L': (30, 0, 6), 'spine': (lean, 0, 0)}
        return merge(horse_, rider_)
    return {'walk': (14, 14, gallop), 'attack': (22, 11, attack), 'idle': (96, 8, idle)}


def build(name):
    reset()
    M = mats()
    armoured = name == 'knight'
    r = Rig(name)
    skeleton(r)
    horse(r, M, (0.16, 0.1, 0.06) if armoured else (0.34, 0.18, 0.08), armoured)
    rider(r, M, armoured)
    r.measure(up_bones=('weapon', 'offhand'))
    r.bake(name)
    r.actions(FPS, anims(armoured))
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or ['scout', 'knight']):
        build(n)
