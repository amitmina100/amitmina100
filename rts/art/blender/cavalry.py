"""Rigged mounted units: scout (light rider) and knight (armoured, caparisoned horse).
Faces Blender -Y (game +Z). Run: python art/blender/cavalry.py [scout|knight]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, smooth, flat
from units import mats, merge, OUT, FPS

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
    P = r.part
    hc = flat('coat_' + ('k' if armoured else 's'), coat, 0.75)
    mane = flat('mane', (0.08, 0.06, 0.05))
    hoof = flat('hoof', (0.12, 0.1, 0.08))
    # barrel, chest and rump
    P(sphere('barrel', 0.15, (0, 0.0, 0.62), hc, seg=14, rings=10, scale=(0.95, 2.3, 1.0)), 'body')
    P(sphere('chest', 0.15, (0, -0.25, 0.65), hc, seg=12, rings=8, scale=(0.95, 1.0, 1.08)), 'body')
    P(sphere('rump', 0.155, (0, 0.27, 0.66), hc, seg=12, rings=8, scale=(1.0, 1.0, 1.0)), 'body')
    # neck and head (rigid to the neck bone)
    ang = math.atan2(0.24, 0.2)
    P(smooth(cyl('neckm', 0.1, 0.075, 0.34, (0, -0.39, 0.85), hc, seg=10, rot=(ang, 0, 0))), 'neck')
    P(smooth(cyl('head', 0.065, 0.045, 0.27, (0, -0.55, 0.92), hc, seg=8, rot=(math.radians(-60) + math.pi, 0, 0))), 'neck')
    P(sphere('jaw', 0.06, (0, -0.5, 0.96), hc, seg=8, rings=6), 'neck')
    P(sphere('muzzle', 0.048, (0, -0.65, 0.85), flat('muzzle', (0.15, 0.1, 0.08)), seg=8, rings=6), 'neck')
    for s in (1, -1):
        P(cyl('ear', 0.02, 0.0, 0.07, (s * 0.035, -0.47, 1.05), hc, seg=5, rot=(0.3, 0, 0)), 'neck')
        P(sphere('eye', 0.012, (s * 0.05, -0.56, 0.96), M['eyes'], seg=6, rings=4), 'neck')
    P(box('mane', (0.03, 0.06, 0.34), (0, -0.33, 0.9), mane, bevel=0.01, rot=(ang, 0, 0)), 'neck')
    # bridle
    P(box('bridle', (0.13, 0.015, 0.015), (0, -0.6, 0.9), M['dleather'], bevel=0), 'neck')
    P(smooth(cyl('tailm', 0.035, 0.015, 0.32, (0, 0.44, 0.6), mane, seg=6, rot=(-0.35, 0, 0))), 'tail')
    # legs: upper (thigh/forearm) and lower (cannon + hoof)
    for n, x, y in (('fl', 0.085, -0.24), ('fr', -0.085, -0.24), ('bl', 0.085, 0.26), ('br', -0.085, 0.26)):
        hind = n[0] == 'b'
        P(smooth(cyl('upper', 0.055 if hind else 0.045, 0.035, 0.3, (x, y + (0.02 if hind else 0), 0.47), hc, seg=8)), n)
        P(smooth(cyl('lower', 0.026, 0.024, 0.27, (x, y, 0.18), hc, seg=6)), n + '2')
        P(cyl('hoof', 0.034, 0.038, 0.05, (x, y, 0.035), hoof, seg=8), n + '2')
        if not armoured:
            P(cyl('feather', 0.035, 0.03, 0.04, (x, y, 0.08), flat('sock', (0.85, 0.82, 0.76)), seg=8), n + '2')
    # saddle and stirrups
    P(box('saddle', (0.25, 0.24, 0.05), (0, 0.02, 0.78), M['dleather'], bevel=0.02), 'body')
    P(box('cantle', (0.18, 0.04, 0.08), (0, 0.14, 0.81), M['dleather'], bevel=0.015), 'body')
    P(box('pommel', (0.12, 0.04, 0.06), (0, -0.1, 0.8), M['dleather'], bevel=0.015), 'body')
    for s in (1, -1):
        P(box('strap', (0.01, 0.02, 0.22), (s * 0.15, -0.04, 0.6), M['dleather'], bevel=0), 'body')
        P(box('stirrup', (0.04, 0.05, 0.02), (s * 0.155, -0.04, 0.48), M['iron'], bevel=0.005), 'body')
    if armoured:
        # caparison: team cloth falling over the horse, trimmed, plus a steel chanfron
        P(sphere('capar', 0.175, (0, 0.02, 0.6), M['team'], seg=14, rings=10, scale=(0.95, 2.45, 0.9)), 'body')
        P(smooth(cyl('skirt', 0.185, 0.17, 0.22, (0, 0.02, 0.52), M['team'], seg=16)), 'body')
        r.parts[-1].scale = (1, 2.3, 1)
        bpy.context.view_layer.update()
        apply_transform(r.parts[-1])
        P(smooth(cyl('trim', 0.19, 0.19, 0.025, (0, 0.02, 0.41), M['gold'], seg=16)), 'body')
        r.parts[-1].scale = (1, 2.3, 1)
        bpy.context.view_layer.update()
        apply_transform(r.parts[-1])
        P(box('chanfron', (0.08, 0.2, 0.03), (0, -0.56, 0.95), M['iron'], bevel=0.01, rot=(math.radians(30), 0, 0)), 'neck')
        P(smooth(cyl('crinet', 0.095, 0.075, 0.3, (0, -0.4, 0.87), M['team'], seg=10, rot=(ang, 0, 0))), 'neck')
    else:
        P(box('blanket', (0.3, 0.3, 0.16), (0, 0.02, 0.7), M['team'], bevel=0.02), 'body')
        P(box('blanket_trim', (0.31, 0.31, 0.02), (0, 0.02, 0.62), M['linen'], bevel=0.005), 'body')
        P(box('bedroll', (0.26, 0.06, 0.06), (0, 0.19, 0.8), M['linen'], bevel=0.02), 'body')


def rider(r, M, armoured):
    """Seated figure: torso, head and arms on the rider bones; legs fixed to the horse."""
    P = r.part
    z, y = RZ, RY
    sleeve = M['mail'] if armoured else M['leather']
    for s, side in ((1, 'L'), (-1, 'R')):
        P(smooth(cyl('sleeve', 0.044, 0.038, 0.14, (s * 0.15, y, 0.58 + z), sleeve, seg=8)), f'arm.{side}')
        P(smooth(cyl('forearm', 0.034, 0.03, 0.11, (s * 0.15, y, 0.46 + z), M['mail'] if armoured else M['skin'], seg=8)), f'arm.{side}')
        P(sphere('hand', 0.036, (s * 0.15, y, 0.385 + z), M['dleather'] if armoured else M['skin'], seg=8, rings=6), f'arm.{side}')
        # seated legs: thigh forward along the horse's side, shin down
        P(smooth(cyl('thigh', 0.05, 0.045, 0.24, (s * 0.12, y - 0.08, 0.83), M['hose'], seg=8, rot=(math.radians(70), 0, 0))), 'body')
        P(smooth(cyl('shin', 0.042, 0.038, 0.25, (s * 0.15, y - 0.17, 0.66), M['mail'] if armoured else M['hose'], seg=8, rot=(math.radians(-12), 0, 0))), 'body')
        P(box('boot', (0.08, 0.13, 0.09), (s * 0.155, y - 0.2, 0.51), M['dleather'], bevel=0.02), 'body')
    P(smooth(cyl('torso', 0.14, 0.115, 0.24, (0, y, 0.55 + z), M['team'], seg=12)), 'spine')
    P(smooth(cyl('chest', 0.118, 0.1, 0.1, (0, y, 0.66 + z), M['team'], seg=12)), 'spine')
    P(smooth(cyl('belt', 0.137, 0.137, 0.035, (0, y, 0.45 + z), M['leather'], seg=12)), 'hips')
    P(smooth(cyl('neck', 0.035, 0.035, 0.05, (0, y, 0.72 + z), M['skin'], seg=8)), 'head')
    P(sphere('skull', 0.082, (0, y, 0.8 + z), M['skin'], scale=(1, 0.95, 1.08)), 'head')
    if armoured:
        P(smooth(cyl('surcoat_tail', 0.17, 0.15, 0.1, (0, y + 0.02, 0.42 + z), M['team'], seg=12)), 'hips')
        # great helm with eye slit and a team-coloured crest
        P(smooth(cyl('greathelm', 0.098, 0.092, 0.2, (0, y, 0.81 + z), M['iron'], seg=14)), 'head')
        P(smooth(cyl('helmtop', 0.098, 0.06, 0.03, (0, y, 0.925 + z), M['iron'], seg=14)), 'head')
        P(box('slit', (0.14, 0.02, 0.016), (0, y - 0.094, 0.84 + z), M['eyes'], bevel=0), 'head')
        P(box('cross_v', (0.02, 0.02, 0.12), (0, y - 0.096, 0.78 + z), M['gold'], bevel=0.003), 'head')
        P(box('crest', (0.03, 0.16, 0.08), (0, y, 0.97 + z), M['team'], bevel=0.01), 'head')
        for s in (1, -1):
            P(sphere('pauldron', 0.06, (s * 0.15, y, 0.65 + z), M['iron'], seg=10, rings=6, scale=(1, 1, 0.7)), f'arm.{"L" if s > 0 else "R"}')
        # sword
        P(box('grip', (0.022, 0.08, 0.022), (-0.15, y, 0.385 + z), M['dleather'], bevel=0.004), 'weapon')
        P(box('guard', (0.13, 0.02, 0.02), (-0.15, y - 0.045, 0.385 + z), M['gold'], bevel=0.004), 'weapon')
        P(box('blade', (0.032, 0.44, 0.008), (-0.15, y - 0.27, 0.385 + z), M['iron'], bevel=0.003), 'weapon')
        # heater shield
        P(box('shield', (0.025, 0.24, 0.26), (0.2, y - 0.03, 0.47 + z), M['team'], bevel=0.01), 'arm.L')
        P(box('shield_tip', (0.025, 0.17, 0.17), (0.2, y - 0.03, 0.34 + z), M['team'], bevel=0.005, rot=(math.pi / 4, 0, 0)), 'arm.L')
        P(box('shield_band', (0.03, 0.24, 0.05), (0.205, y - 0.03, 0.52 + z), M['gold'], bevel=0.004), 'arm.L')
    else:
        P(sphere('hood', 0.096, (0, y + 0.012, 0.82 + z), M['team'], scale=(1, 1.05, 1.1)), 'head')
        P(cyl('hoodtip', 0.05, 0.0, 0.12, (0, y + 0.07, 0.9 + z), M['team'], seg=8, rot=(-0.7, 0, 0)), 'head')
        P(sphere('nose', 0.017, (0, y - 0.08, 0.79 + z), M['skin'], seg=6, rings=4), 'head')
        for s in (1, -1):
            P(sphere('eye', 0.011, (s * 0.03, y - 0.074, 0.81 + z), M['eyes'], seg=6, rings=4), 'head')
        P(smooth(cyl('cape', 0.17, 0.12, 0.24, (0, y + 0.03, 0.56 + z), M['team'], seg=12)), 'spine')
        P(smooth(cyl('jerkin', 0.145, 0.145, 0.12, (0, y - 0.005, 0.52 + z), M['leather'], seg=12)), 'spine')
        # light lance
        P(cyl('shaft', 0.012, 0.012, 0.9, (-0.15, y - 0.25, 0.385 + z), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
        P(cyl('tip', 0.025, 0.0, 0.1, (-0.15, y - 0.75, 0.385 + z), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
        P(box('pennant', (0.005, 0.12, 0.06), (-0.15, y - 0.62, 0.42 + z), M['team'], bevel=0), 'weapon')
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
    horse(r, M, (0.3, 0.18, 0.1) if armoured else (0.55, 0.36, 0.2), armoured)
    rider(r, M, armoured)
    r.measure(up_bones=('weapon', 'offhand'))
    r.bake(name)
    r.actions(FPS, anims(armoured))
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or ['scout', 'knight']):
        build(n)
