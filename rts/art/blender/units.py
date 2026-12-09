"""Rigged foot units: villager, swordsman, spearman, archer.
Each faces Blender -Y (game +Z). Material 'team_cloth' is tinted in game.
Run: python art/blender/units.py [name ...]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, smooth, flat

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')
FPS = 24
S = math.sin
TAU = 2 * math.pi


def mats():
    return dict(
        skin=flat('skin', (0.86, 0.62, 0.46), 0.7),
        team=material('team_cloth', color=(0.85, 0.85, 0.85), rough=0.9),
        pants=flat('pants', (0.33, 0.25, 0.17)),
        hose=flat('hose', (0.22, 0.2, 0.18)),
        leather=flat('leather', (0.3, 0.18, 0.09)),
        dleather=flat('dleather', (0.18, 0.11, 0.06)),
        hair=flat('hair', (0.25, 0.15, 0.07)),
        beard=flat('beard', (0.32, 0.2, 0.1)),
        straw=flat('straw', (0.78, 0.62, 0.32)),
        wood=flat('wood', (0.42, 0.27, 0.15)),
        dwood=flat('dwood', (0.26, 0.16, 0.08)),
        linen=flat('linen', (0.82, 0.76, 0.62)),
        green=flat('green', (0.22, 0.3, 0.14)),
        mail=flat('steel', (0.5, 0.52, 0.55)),
        iron=flat('iron', (0.62, 0.63, 0.66)),
        gold=flat('gold', (0.85, 0.65, 0.2)),
        eyes=flat('eyes', (0.05, 0.04, 0.03), 0.3),
        feather=flat('feather', (0.9, 0.88, 0.82)),
    )


def skeleton(r):
    r.bone('hips', (0, 0, 0.40), (0, 0, 0.48))
    r.bone('spine', (0, 0, 0.48), (0, 0, 0.68), 'hips')
    r.bone('head', (0, 0, 0.68), (0, 0, 0.9), 'spine')
    for s, side in ((1, 'L'), (-1, 'R')):
        r.bone(f'arm.{side}', (s * 0.15, 0, 0.64), (s * 0.15, 0, 0.40), 'spine')
        r.bone(f'leg.{side}', (s * 0.06, 0, 0.40), (s * 0.06, 0, 0.04), 'hips')
    # held items pivot at the hands, pointing forward
    r.bone('weapon', (-0.15, 0, 0.385), (-0.15, -0.15, 0.385), 'arm.R')
    r.bone('offhand', (0.15, 0, 0.385), (0.15, -0.15, 0.385), 'arm.L')
    r.done_bones()


def body(r, M, tunic='team', sleeve='team', legs='pants', boots='leather', bare_head=True):
    P = r.part
    for s, side in ((1, 'L'), (-1, 'R')):
        P(smooth(cyl('thigh', 0.048, 0.042, 0.3, (s * 0.06, 0, 0.25), M[legs], seg=8)), f'leg.{side}')
        P(box('boot', (0.08, 0.13, 0.1), (s * 0.06, -0.02, 0.06), M[boots], bevel=0.02), f'leg.{side}')
        P(smooth(cyl('sleeve', 0.044, 0.038, 0.14, (s * 0.15, 0, 0.58), M[sleeve], seg=8)), f'arm.{side}')
        P(smooth(cyl('forearm', 0.034, 0.03, 0.11, (s * 0.15, 0, 0.46), M['skin'], seg=8)), f'arm.{side}')
        P(sphere('hand', 0.036, (s * 0.15, 0, 0.385), M['skin'], seg=8, rings=6), f'arm.{side}')
    P(smooth(cyl('tunic', 0.155, 0.115, 0.3, (0, 0, 0.5), M[tunic], seg=12)), 'spine')
    P(smooth(cyl('chest', 0.118, 0.1, 0.1, (0, 0, 0.66), M[tunic], seg=12)), 'spine')
    P(smooth(cyl('belt', 0.137, 0.137, 0.035, (0, 0, 0.45), M['leather'], seg=12)), 'hips')
    P(box('buckle', (0.04, 0.02, 0.03), (0, -0.137, 0.45), M['gold'], bevel=0.005), 'hips')
    P(smooth(cyl('neck', 0.035, 0.035, 0.05, (0, 0, 0.72), M['skin'], seg=8)), 'head')
    P(sphere('skull', 0.082, (0, 0, 0.8), M['skin'], scale=(1, 0.95, 1.08)), 'head')
    P(sphere('nose', 0.017, (0, -0.08, 0.79), M['skin'], seg=6, rings=4), 'head')
    for s in (1, -1):
        P(sphere('eye', 0.011, (s * 0.03, -0.074, 0.81), M['eyes'], seg=6, rings=4), 'head')
    if bare_head:
        P(sphere('hair', 0.086, (0, 0.012, 0.815), M['hair'], scale=(1.02, 1, 0.95)), 'head')


def walk_base(k, arms=22):
    s = S(k * TAU)
    return {'leg.L': (30 * s, 0, 0), 'leg.R': (-30 * s, 0, 0), 'arm.L': (-arms * s, 0, 3), 'arm.R': (arms * s, 0, 3),
            'spine': (4, 0, 0), 'lift': (0, 0, abs(math.cos(k * TAU)) * 0.025)}


def idle_base(k):
    s = S(k * TAU)
    return {'spine': (2 * s, 0, 0), 'head': (0, 8 * S(k * TAU), 0), 'arm.L': (3 * s, 0, 4), 'arm.R': (3 * s, 0, 4)}


def merge(*ds):
    out = {}
    for d in ds:
        out.update(d)
    return out


# ------------------------------------------------------------------ villager
def villager(r, M):
    body(r, M, legs='pants')
    P = r.part
    P(box('apron', (0.2, 0.02, 0.2), (0, -0.135, 0.43), M['linen'], bevel=0.005), 'spine')
    P(box('pouch', (0.06, 0.04, 0.06), (0.12, -0.07, 0.42), M['leather'], bevel=0.01), 'hips')
    P(smooth(cyl('brim', 0.17, 0.17, 0.018, (0, 0, 0.865), M['straw'], seg=16)), 'head')
    P(smooth(cyl('crown', 0.03, 0.09, 0.09, (0, 0, 0.91), M['straw'], seg=12)), 'head')
    # Tools are separate objects on the hand bones so the game can swap them:
    # the axe for chopping/building, the hunting bow for shooting game.
    r.tools = [
        ('tool_axe', 'weapon', [
            cyl('haft', 0.012, 0.012, 0.36, (-0.15, -0.14, 0.385), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)),
            box('axehead', (0.02, 0.07, 0.09), (-0.15, -0.3, 0.41), M['iron'], bevel=0.005)]),
        ('tool_bow', 'offhand', [
            box('limb', (0.016, 0.018, 0.28), (0.15, 0.025, 0.385 + 0.14), M['dwood'], bevel=0, rot=(-0.18, 0, 0)),
            box('limb', (0.016, 0.018, 0.28), (0.15, 0.025, 0.385 - 0.14), M['dwood'], bevel=0, rot=(0.18, 0, 0)),
            box('string', (0.004, 0.004, 0.54), (0.15, 0.05, 0.385), M['linen'], bevel=0)]),
    ]

    def work(k):
        lift = 0.5 - 0.5 * math.cos(k / 0.7 * math.pi) if k < 0.7 else 0
        strike = (k - 0.7) / 0.3 if k >= 0.7 else 0
        a = 150 * lift if k < 0.7 else 150 * (1 - strike) - 25 * strike
        lean = 14 * strike if k >= 0.7 else -6 * lift
        return {'arm.R': (a, 0, 0), 'arm.L': (a * 0.55, 0, -4), 'spine': (lean, 0, 0), 'leg.L': (12, 0, 0), 'leg.R': (-8, 0, 0)}
    def shoot(k):
        # raise the bow (kept upright by the offhand bone), draw, loose
        if k < 0.3:
            t = k / 0.3
            al, ar, ao = 20 + 65 * t, 70 * t, 0
        elif k < 0.7:
            t = (k - 0.3) / 0.4
            al, ar, ao = 85, 70 + 10 * t, -12 * t
        elif k < 0.8:
            t = (k - 0.7) / 0.1
            al, ar, ao = 85, 80 - 15 * t, -12 + 35 * t
        else:
            t = (k - 0.8) / 0.2
            al, ar, ao = 85 - 65 * t, 65 - 65 * t, 23 - 23 * t
        return {'arm.L': (al, 0, 6), 'offhand': (-al, 0, 0), 'arm.R': (ar, 0, ao), 'spine': (0, -12, 0), 'head': (0, 10, 0),
                'leg.L': (14, 0, 0), 'leg.R': (-12, 0, 0)}
    return {'walk': (18, 8, walk_base), 'work': (22, 11, work), 'attack': (16, 8, work), 'shoot': (24, 12, shoot),
            'idle': (72, 4, idle_base)}


# ------------------------------------------------------------------ swordsman
def swordsman(r, M):
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', bare_head=False)
    P = r.part
    # mail hauberk skirt under the surcoat, and mail sleeves already via sleeve
    P(smooth(cyl('hauberk', 0.165, 0.15, 0.08, (0, 0, 0.36), M['mail'], seg=12)), 'hips')
    P(smooth(cyl('surcoat_hem', 0.16, 0.16, 0.012, (0, 0, 0.355), M['team'], seg=12)), 'hips')
    P(smooth(cyl('coif', 0.09, 0.09, 0.1, (0, 0, 0.76), M['mail'], seg=12)), 'head')
    P(sphere('helm', 0.092, (0, 0, 0.83), M['iron'], scale=(1, 1, 1.15)), 'head')
    P(cyl('helmtip', 0.035, 0.0, 0.07, (0, 0, 0.93), M['iron'], seg=8), 'head')
    P(box('nasal', (0.02, 0.02, 0.08), (0, -0.092, 0.8), M['iron'], bevel=0.004), 'head')
    P(box('brow', (0.17, 0.02, 0.02), (0, -0.085, 0.84), M['iron'], bevel=0.004), 'head')
    for s in (1, -1):
        P(smooth(cyl('pauldron', 0.06, 0.05, 0.04, (s * 0.15, 0, 0.66), M['iron'], seg=10)), f'arm.{"L" if s > 0 else "R"}')
    # sword (blade forward from the right hand)
    P(box('grip', (0.022, 0.08, 0.022), (-0.15, 0.0, 0.385), M['dleather'], bevel=0.004), 'weapon')
    P(sphere('pommel', 0.022, (-0.15, 0.045, 0.385), M['gold'], seg=6, rings=4), 'weapon')
    P(box('guard', (0.12, 0.02, 0.02), (-0.15, -0.045, 0.385), M['gold'], bevel=0.004), 'weapon')
    P(box('blade', (0.03, 0.36, 0.008), (-0.15, -0.23, 0.385), M['iron'], bevel=0.003), 'weapon')
    # kite shield on the left forearm, facing outward/forward
    sh = box('shield', (0.025, 0.2, 0.34), (0.2, -0.03, 0.44), M['team'], bevel=0.01)
    P(sh, 'arm.L')
    P(box('shield_rim', (0.02, 0.22, 0.36), (0.193, -0.03, 0.44), M['dwood'], bevel=0.01), 'arm.L')
    P(box('shield_bar', (0.03, 0.05, 0.34), (0.205, -0.03, 0.44), M['gold'], bevel=0.004), 'arm.L')
    P(box('shield_bar2', (0.03, 0.2, 0.05), (0.205, -0.03, 0.5), M['gold'], bevel=0.004), 'arm.L')
    P(box('shield_tip', (0.025, 0.14, 0.14), (0.2, -0.03, 0.27), M['team'], bevel=0.005, rot=(math.pi / 4, 0, 0)), 'arm.L')

    def guard(k=0.0):
        return {'arm.R': (25, 0, 6), 'weapon': (45, 0, 0), 'arm.L': (30, 0, 10)}

    def walk(k):
        return merge(walk_base(k, arms=8), {'arm.R': (25 + 8 * S(k * TAU), 0, 6), 'weapon': (45, 0, 0), 'arm.L': (30, 0, 10)})

    def attack(k):
        # wind up over the shoulder, then cut down and forward
        if k < 0.45:
            t = k / 0.45
            arm, w, lean = 25 + 125 * t, 45 - 20 * t, -6 * t
        elif k < 0.7:
            t = (k - 0.45) / 0.25
            arm, w, lean = 150 - 120 * t, 25 - 60 * t, -6 + 20 * t
        else:
            t = (k - 0.7) / 0.3
            arm, w, lean = 30 - 5 * t, -35 + 80 * t, 14 - 14 * t
        return {'arm.R': (arm, 0, 6), 'weapon': (w, 0, 0), 'arm.L': (40, 0, 8), 'spine': (lean, 0, 0),
                'leg.L': (14, 0, 0), 'leg.R': (-10, 0, 0)}

    def idle(k):
        return merge(idle_base(k), guard())
    return {'walk': (18, 8, walk), 'attack': (20, 10, attack), 'idle': (72, 4, idle)}


# ------------------------------------------------------------------ spearman
def spearman(r, M):
    body(r, M, tunic='team', sleeve='linen', legs='hose', boots='leather', bare_head=False)
    P = r.part
    # quilted gambeson bands and a kettle hat
    for z in (0.43, 0.52, 0.61):
        P(smooth(cyl('quilt', 0.14 - (z - 0.43) * 0.15, 0.14 - (z - 0.43) * 0.15, 0.012, (0, 0, z), M['linen'], seg=12)), 'spine')
    P(sphere('cap', 0.088, (0, 0, 0.84), M['iron'], scale=(1, 1, 0.85)), 'head')
    P(smooth(cyl('kettle_brim', 0.16, 0.13, 0.03, (0, 0, 0.84), M['iron'], seg=16)), 'head')
    P(sphere('beard', 0.06, (0, -0.05, 0.75), M['beard'], scale=(1, 0.7, 0.8)), 'head')
    # spear: shaft forward from the hand, leaf blade in front
    P(cyl('shaft', 0.014, 0.014, 1.2, (-0.15, -0.3, 0.385), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('spearhead', 0.03, 0.0, 0.14, (-0.15, -0.96, 0.385), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('ferrule', 0.018, 0.018, 0.04, (-0.15, 0.3, 0.385), M['iron'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    # round shield
    P(cyl('rshield', 0.15, 0.15, 0.025, (0.2, -0.02, 0.45), M['team'], seg=16, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(cyl('rrim', 0.155, 0.155, 0.018, (0.196, -0.02, 0.45), M['dwood'], seg=16, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(sphere('boss', 0.04, (0.215, -0.02, 0.45), M['iron'], seg=8, rings=5), 'arm.L')

    def carry(k=0.0):
        return {'arm.R': (12, 0, 6), 'weapon': (70, 0, 0), 'arm.L': (28, 0, 8)}

    def walk(k):
        return merge(walk_base(k, arms=6), carry())

    def attack(k):
        if k < 0.35:   # level the spear
            t = k / 0.35
            arm, w, lean = 12 + 23 * t, 70 - 105 * t, 0
        elif k < 0.55:  # thrust
            t = (k - 0.35) / 0.2
            arm, w, lean = 35 + 50 * t, -35 - 50 * t, 18 * t
        else:          # recover
            t = (k - 0.55) / 0.45
            arm, w, lean = 85 - 50 * t, -85 + 50 * t, 18 - 18 * t
        return {'arm.R': (arm, 0, 4), 'weapon': (w, 0, 0), 'arm.L': (40, 0, 6), 'spine': (lean, 0, 0),
                'leg.L': (18, 0, 0), 'leg.R': (-14, 0, 0)}

    def idle(k):
        return merge(idle_base(k), carry())
    return {'walk': (18, 8, walk), 'attack': (20, 10, attack), 'idle': (72, 4, idle)}


# ------------------------------------------------------------------ archer
def archer(r, M):
    body(r, M, tunic='team', sleeve='green', legs='hose', boots='leather', bare_head=False)
    P = r.part
    # hood and short cape
    P(sphere('hood', 0.096, (0, 0.012, 0.82), M['green'], scale=(1, 1.05, 1.1)), 'head')
    P(cyl('hoodtip', 0.05, 0.0, 0.12, (0, 0.07, 0.9), M['green'], seg=8, rot=(-0.7, 0, 0)), 'head')
    P(smooth(cyl('mantle', 0.16, 0.1, 0.1, (0, 0, 0.68), M['green'], seg=12)), 'spine')
    # quiver on the back with fletchings
    P(cyl('quiver', 0.04, 0.035, 0.3, (0.05, 0.14, 0.58), M['leather'], seg=8, rot=(0.25, 0, -0.3)), 'spine')
    for i in range(4):
        P(box('fletch', (0.012, 0.012, 0.07), (0.03 + (i % 2) * 0.02, 0.1 + (i // 2) * 0.015, 0.75), M['feather'], bevel=0), 'spine')
    # longbow in the left hand, vertical when held out forward (offhand bone keeps it upright)
    for sgn in (1, -1):
        P(box('limb', (0.018, 0.02, 0.32), (0.15, 0.03, 0.385 + sgn * 0.16), M['dwood'], bevel=0.004,
              rot=(sgn * -0.18, 0, 0)), 'offhand')
    P(box('bowgrip', (0.024, 0.028, 0.06), (0.15, -0.0, 0.385), M['leather'], bevel=0.004), 'offhand')
    P(box('string', (0.004, 0.004, 0.62), (0.15, 0.06, 0.385), M['linen'], bevel=0), 'offhand')
    P(box('dagger', (0.02, 0.02, 0.1), (-0.12, -0.08, 0.39), M['iron'], bevel=0.003), 'hips')

    def hold(arm_l):
        return {'arm.L': (arm_l, 0, 6), 'offhand': (-arm_l, 0, 0)}

    def walk(k):
        return merge(walk_base(k, arms=14), hold(20 + 6 * S(k * TAU)))

    def attack(k):
        # raise bow, draw, loose, recover
        if k < 0.3:
            t = k / 0.3
            al, ar, ao = 20 + 65 * t, 70 * t, 0
        elif k < 0.7:
            t = (k - 0.3) / 0.4
            al, ar, ao = 85, 70 + 10 * t, -12 * t
        elif k < 0.8:
            t = (k - 0.7) / 0.1
            al, ar, ao = 85, 80 - 15 * t, -12 + 35 * t
        else:
            t = (k - 0.8) / 0.2
            al, ar, ao = 85 - 65 * t, 65 - 65 * t, 23 - 23 * t
        return merge(hold(al), {'arm.R': (ar, 0, ao), 'spine': (0, -12, 0), 'head': (0, 10, 0),
                                'leg.L': (14, 0, 0), 'leg.R': (-12, 0, 0)})

    def idle(k):
        return merge(idle_base(k), hold(18))
    return {'walk': (18, 8, walk), 'attack': (24, 12, attack), 'idle': (72, 4, idle)}


BUILDERS = {'villager': villager, 'swordsman': swordsman, 'spearman': spearman, 'archer': archer}


def build(name):
    reset()
    M = mats()
    r = Rig(name)
    skeleton(r)
    spec = BUILDERS[name](r, M)
    r.measure(up_bones=('weapon', 'offhand'))
    r.bake(name)
    for tname, bone, objs in getattr(r, 'tools', []):
        tool = join(tname, objs)
        mw = tool.matrix_world.copy()
        tool.parent = r.obj
        tool.parent_type = 'BONE'
        tool.parent_bone = bone
        bpy.context.view_layer.update()
        tool.matrix_world = mw
    r.actions(FPS, spec)
    export(os.path.join(OUT, name + '.glb'))


if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        build(n)
