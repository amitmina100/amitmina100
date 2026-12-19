"""Rigged foot units: villager, the militia, spearman, archer and skirmisher lines, and the monk.
Each faces Blender -Y (game +Z). Material 'team_cloth' is tinted in game.
Run: python art/blender/units.py [name ...]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, smooth, flat, loft
import anatomy as A

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')
FPS = 24
S = math.sin
TAU = 2 * math.pi


def mats():
    return dict(
        skin=flat('skin', (0.62, 0.36, 0.23), 0.7),
        team=material('team_cloth', color=(0.85, 0.85, 0.85), rough=0.9),
        pants=flat('pants', (0.33, 0.25, 0.17)),
        hose=flat('hose', (0.22, 0.2, 0.18)),
        leather=flat('leather', (0.3, 0.18, 0.09)),
        dleather=flat('dleather', (0.18, 0.11, 0.06)),
        hair=flat('hair', (0.25, 0.15, 0.07)),
        beard=flat('beard', (0.32, 0.2, 0.1)),
        brow=flat('brow', (0.12, 0.07, 0.035)),
        lips=flat('lips', (0.4, 0.17, 0.13)),
        straw=flat('straw', (0.78, 0.62, 0.32)),
        wood=flat('wood', (0.42, 0.27, 0.15)),
        dwood=flat('dwood', (0.26, 0.16, 0.08)),
        linen=flat('linen', (0.7, 0.64, 0.5)),
        apron=flat('apron', (0.3, 0.24, 0.16)),
        dress=flat('dress', (0.36, 0.3, 0.22)),
        kerchief=flat('kerchief', (0.16, 0.24, 0.42)),
        wool=flat('wool', (0.4, 0.36, 0.3)),
        green=flat('green', (0.2, 0.28, 0.13)),
        mail=flat('steel', (0.5, 0.52, 0.55)),
        iron=flat('iron', (0.66, 0.67, 0.7)),
        steeldark=flat('steeldark', (0.3, 0.31, 0.33)),
        gold=flat('gold', (0.85, 0.65, 0.2)),
        eyes=flat('eyes', (0.05, 0.04, 0.03), 0.3),
        feather=flat('feather', (0.9, 0.88, 0.82)),
        fletch_red=flat('fletch_red', (0.6, 0.12, 0.08)),
        robe=flat('robe', (0.36, 0.22, 0.1)),
        rope=flat('rope', (0.72, 0.64, 0.46)),
        felt=flat('felt', (0.42, 0.3, 0.18)),
    )


HEAD = (0, 0.004, 0.808)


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


def body(r, M, tunic='team', sleeve='team', legs='pants', boots='leather', hair='short', skirt=True,
         beard=None, female=False, short_sleeves=False, seed=0, face_on=True):
    """A person about 0.9 tall: one continuous skinned body (shoulders and hips bend smoothly),
    a tunic skirt hanging in folds, boots, hands with thumbs, and a sculpted face with hair."""
    P = r.part
    nodes, edges = A.person_nodes(female=female)
    A.skin_figure(r, 'body', nodes, edges,
                  A.body_painter(M, tunic=tunic, sleeve=sleeve, legs=legs, short_sleeves=short_sleeves))
    for s, side in ((1, 'L'), (-1, 'R')):
        x = s * 0.06
        if boots:
            # boot: sole and toe, ankle, turned-down cuff
            P(loft('boot', [(0.0, 0.036, 0.064, -0.022), (0.03, 0.039, 0.068, -0.024), (0.07, 0.033, 0.045, -0.01),
                            (0.13, 0.035, 0.037), (0.15, 0.041, 0.043), (0.17, 0.042, 0.044)], M[boots], x=x, seg=12), f'leg.{side}')
        ax = s * 0.15
        # hand: palm, four fingers in a mitten curl, thumb
        P(sphere('hand', 0.027, (ax, -0.004, 0.388), M['skin'], seg=10, rings=7, scale=(0.75, 1, 1.15)), f'arm.{side}')
        P(sphere('fingers', 0.021, (ax, -0.012, 0.36), M['skin'], seg=8, rings=6, scale=(0.75, 1.0, 1.1)), f'arm.{side}')
        P(sphere('thumb', 0.012, (ax - s * 0.018, -0.026, 0.39), M['skin'], seg=6, rings=4, scale=(1, 1, 1.4)), f'arm.{side}')
        if not short_sleeves:
            P(loft('cuff', [(0.465, 0.034, 0.034), (0.49, 0.036, 0.036)], M[sleeve], x=ax, seg=10), f'arm.{side}')
    if skirt:
        # tunic skirt hanging from the belt in folds, open below
        P(loft('skirt', [(0.29, 0.15, 0.125, 0, 0.07), (0.36, 0.132, 0.108, 0, 0.04), (0.43, 0.108, 0.084, 0, 0.0),
                         (0.47, 0.096, 0.072)], M[tunic], seg=24, folds=7, cap_bottom=False, cap_top=False), 'hips')
    P(loft('collar', [(0.68, 0.06, 0.054, 0.004), (0.705, 0.052, 0.048, 0.004)], M[tunic], seg=14, cap_top=False), 'spine')
    P(loft('belt', [(0.445, 0.106, 0.082), (0.472, 0.103, 0.079)], M['leather'], seg=18), 'hips')
    P(box('buckle', (0.03, 0.014, 0.026), (0, -0.085, 0.458), M['gold'], bevel=0.004), 'hips')
    P(box('belt_end', (0.014, 0.01, 0.06), (0.022, -0.085, 0.42), M['leather'], bevel=0), 'hips')
    if face_on:
        A.face(P, M, HEAD, female=female, beard=beard, seed=seed)
    if hair:
        A.hair_shell(P, M, hair, HEAD)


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
def villager_tools(r, M):
    # Tools are separate objects on the hand bones so the game can swap them:
    # the axe for chopping/building, the hunting bow for shooting game.
    hx, hz = -0.15, 0.385
    axe = [A.tube_path('haft', [(hx, 0.04, hz), (hx, -0.2, hz + 0.004), (hx, -0.36, hz + 0.02)], [0.011, 0.012, 0.013], M['wood'], seg=6)]
    axe.append(box('axehead', (0.018, 0.05, 0.05), (hx, -0.33, hz + 0.045), M['iron'], bevel=0))
    axe.append(box('axebit', (0.012, 0.03, 0.095), (hx, -0.35, hz + 0.075), M['iron'], bevel=0))
    bow = []
    A.longbow(lambda o, b: bow.append(o), M, (0.15, 0.0, 0.385), half=0.27)
    r.tools = [('tool_axe', 'weapon', axe), ('tool_bow', 'offhand', bow)]


def villager_kit(r, M, hat=True):
    P = r.part
    P(A.panel('apron', 0.12, 0.45, 0.27, 0.09, 0.145, M['apron'], flare=0.25, folds=2, fold=0.06), 'hips')
    P(loft('pouch', [(0.39, 0.026, 0.02), (0.42, 0.032, 0.024), (0.45, 0.024, 0.018)], M['leather'], x=0.11, seg=8), 'hips')
    if hat:
        P(A.tube_path('brim', [(0, 0, 0.872), (0, 0, 0.888)], [0.15, 0.15], M['straw'], seg=18), 'head')
        P(loft('crown', [(0.875, 0.085, 0.09), (0.93, 0.075, 0.08), (0.96, 0.04, 0.045)], M['straw'], seg=14), 'head')
    villager_tools(r, M)


def villager(r, M):
    body(r, M, legs='pants', hair='short', seed=1)
    villager_kit(r, M)
    return villager_actions()


def villager_b(r, M):
    """Older villager: bald crown, full beard, rolled sleeves, wool tunic."""
    body(r, M, tunic='team', sleeve='wool', legs='pants', hair='bald', beard='beard', short_sleeves=True, seed=2)
    villager_kit(r, M, hat=False)
    return villager_actions()


def villager_f(r, M):
    """Villager woman: long dress to the ankles, kerchief over braided hair."""
    body(r, M, tunic='team', sleeve='team', legs='dress', boots='dleather', hair='long', skirt=False, female=True, seed=3)
    P = r.part
    # long dress from the waist, in folds, flaring at the hem
    P(loft('dress', [(0.05, 0.16, 0.14, 0.004, 0.06), (0.16, 0.148, 0.128, 0, 0.05), (0.3, 0.13, 0.108, 0, 0.035),
                     (0.42, 0.112, 0.088, 0, 0.0), (0.48, 0.098, 0.074)], M['dress'], seg=26, folds=9, cap_bottom=False, cap_top=False), 'hips')
    P(A.panel('apron', 0.12, 0.47, 0.14, 0.086, 0.158, M['apron'], flare=0.3, folds=3, fold=0.05), 'hips')
    # kerchief tied over the hair
    keep = lambda d: d.z > 0.1 - 0.6 * max(0.0, d.y) and not (d.y < -0.5 and d.z < 0.55)  # noqa: E731
    P(A._shell('kerchief', HEAD, 0.082, 0.092, 0.094, keep, lambda d: 0.01 * A.noise.noise(d * 5), M['kerchief']), 'head')
    P(loft('pouch', [(0.39, 0.026, 0.02), (0.42, 0.032, 0.024), (0.45, 0.024, 0.018)], M['leather'], x=0.11, seg=8), 'hips')
    villager_tools(r, M)
    return villager_actions()


def ease_in(t):
    return t * t


def villager_actions():
    """One clip per kind of work, each timed so the tool lands at a known moment (VILLAGER_IMPACT in
    the game, where the chips fly and the sound plays). The arm is one bone from shoulder to hand,
    so swings come from the body: the hips and spine turn and bend, the legs brace."""
    def chop(k):
        # a level, two-handed swing at the trunk: wind back to the right, whip through, follow
        # through past the tree, recover. The axe is held flat (weapon bone turned against the arm).
        # Both hands meet on the haft (arms turned in); the turn of the body swings the axe.
        if k < 0.55:
            t = 0.5 - 0.5 * math.cos(k / 0.55 * math.pi)       # wind up, slowing at the top
            tw, lean, raise_, dip = 75 * t, -6 * t, 18 * t, 0
        elif k < 0.72:
            t = ease_in((k - 0.55) / 0.17)                       # the strike speeds up into the trunk
            tw, lean, raise_, dip = 75 - 105 * t, -6 + 18 * t, 18 - 22 * t, -0.02 * t
        elif k < 0.8:
            t = (k - 0.72) / 0.08                                 # stopped by the wood: a small kick back
            tw, lean, raise_, dip = -30 + 10 * math.sin(t * math.pi), 12, -4, -0.02
        else:
            t = 0.5 - 0.5 * math.cos((k - 0.8) / 0.2 * math.pi)  # back to the ready stance
            tw, lean, raise_, dip = -30 * (1 - t), 12 * (1 - t), -4 * (1 - t), -0.02 * (1 - t)
        return {'hips': (0, tw * 0.35, 0), 'spine': (lean + 6, tw * 0.65, 0), 'head': (-6, -tw * 0.45, 0),
                'arm.R': (70 + raise_, -12, 0), 'arm.L': (66 + raise_, 17, 0), 'weapon': (-60 - raise_, 0, 0),
                'leg.L': (16, 0, 6), 'leg.R': (-12, 0, 6), 'lift': (0, 0, dip)}

    def mine(k):
        # a pick swung over the head and driven down, with the whole back behind it
        lift = 0.5 - 0.5 * math.cos(k / 0.68 * math.pi) if k < 0.68 else 0
        strike = ease_in((k - 0.68) / 0.12) if 0.68 <= k < 0.8 else (1 if k >= 0.8 else 0)
        back = (k - 0.8) / 0.2 if k >= 0.8 else 0
        a = 155 * lift if k < 0.68 else 155 * (1 - strike) + 20 * strike - 20 * back
        lean = -10 * lift if k < 0.68 else -10 + 32 * strike - 22 * back
        return {'arm.R': (a, 0, -4), 'arm.L': (a * 0.92, 0, -10), 'spine': (lean, 0, 0), 'head': (lean * -0.3, 0, 0),
                'weapon': (-10, 0, 0), 'leg.L': (16, 0, 5), 'leg.R': (-12, 0, 5), 'lift': (0, 0, -0.02 * strike * (1 - back))}

    def build(k):
        # short hammer strokes at chest height, the other hand steadying the work
        up = 0.5 - 0.5 * math.cos(k / 0.62 * math.pi) if k < 0.62 else 0
        hit = ease_in((k - 0.62) / 0.13) if 0.62 <= k < 0.75 else (1 if k >= 0.75 else 0)
        rest = (k - 0.75) / 0.25 if k >= 0.75 else 0
        a = 40 + 70 * up if k < 0.62 else 110 - 75 * hit + 5 * rest
        return {'arm.R': (a, 0, 4), 'arm.L': (48, 0, -14), 'spine': (20 + 4 * hit, 0, 0), 'head': (12, 0, 0),
                'weapon': (-35, 0, 0), 'leg.L': (14, 0, 0), 'leg.R': (-6, 0, 0)}

    def farm(k):
        # the hoe: lift, chop into the soil, drag it back towards the feet
        if k < 0.45:
            t = 0.5 - 0.5 * math.cos(k / 0.45 * math.pi)
            a, lean = 25 + 70 * t, 12 - 6 * t
        elif k < 0.58:
            t = ease_in((k - 0.45) / 0.13)
            a, lean = 95 - 75 * t, 6 + 20 * t
        else:
            t = (k - 0.58) / 0.42
            a, lean = 20 + 5 * t, 26 - 14 * t
        return {'arm.R': (a, 0, -6), 'arm.L': (a * 0.95, 0, -16), 'spine': (lean, 0, 0), 'head': (10, 0, 0),
                'weapon': (-20, 0, 0), 'leg.L': (14, 0, 0), 'leg.R': (-10, 0, 0)}

    def forage(k):
        # bent over a bush, picking with both hands in turn
        s1, s2 = S(k * TAU), S(k * TAU + math.pi)
        return {'spine': (36, 4 * s1, 0), 'head': (14, 6 * s1, 0), 'hips': (8, 0, 0),
                'arm.R': (58 + 22 * s1, 0, -6), 'arm.L': (58 + 22 * s2, 0, -6),
                'leg.L': (18, 0, 4), 'leg.R': (-4, 0, 4), 'lift': (0, 0, -0.03)}

    def butcher(k):
        # knelt over the carcass, working a knife back and forth
        s1 = S(k * TAU * 2)
        return {'spine': (40, 0, 0), 'head': (16, 0, 0), 'hips': (10, 0, 0),
                'arm.R': (52 + 14 * s1, 0, 4), 'arm.L': (44, 0, -10), 'weapon': (-30, 0, 0),
                'leg.L': (30, 0, 4), 'leg.R': (-6, 0, 4), 'lift': (0, 0, -0.05)}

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
            'idle': (72, 4, idle_base),
            'chop': (24, 24, chop), 'mine': (24, 24, mine), 'build': (14, 14, build), 'farm': (28, 28, farm),
            'forage': (32, 16, forage), 'butcher': (20, 20, butcher)}


def shield_plate(name, outline, thick, mat):
    """A flat shield from an outline in the YZ plane (at the x of the points), slightly domed."""
    import bmesh
    bm = bmesh.new()
    cy = sum(p[1] for p in outline) / len(outline)
    cz = sum(p[2] for p in outline) / len(outline)
    front = [bm.verts.new((p[0] + thick / 2, p[1], p[2])) for p in outline]
    back = [bm.verts.new((p[0] - thick / 2, p[1], p[2])) for p in outline]
    c = bm.verts.new((outline[0][0] + thick / 2 + 0.018, cy, cz))
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([front[i], front[j], c])
        bm.faces.new([back[i], back[j], front[j], front[i]])
    bm.faces.new(list(reversed(back)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return o


# ------------------------------------------------------------------ men-at-arms
def men_at_arms(r, M):
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair=None, seed=4)
    P = r.part
    # mail hauberk hem below the surcoat
    P(loft('hauberk', [(0.25, 0.142, 0.118), (0.31, 0.13, 0.106), (0.4, 0.108, 0.084)], M['mail'], seg=20, cap_top=False, cap_bottom=False), 'hips')
    # mail coif round the face, conical helm with a nasal and brow band
    keep = lambda d: d.z > -0.75 and not (d.y < -0.35 and -0.62 < d.z < 0.3 and abs(d.x) < 0.72)  # noqa: E731
    P(A._shell('coif', HEAD, 0.08, 0.088, 0.094, keep, lambda d: 0.02 * max(0.0, -d.z), M['mail'], lift=-0.006), 'head')
    P(loft('helm', [(0.83, 0.084, 0.092, 0.004), (0.87, 0.08, 0.088, 0.004), (0.91, 0.06, 0.066, 0.006),
                    (0.95, 0.03, 0.034, 0.008), (0.97, 0.006, 0.006, 0.01)], M['iron'], seg=16), 'head')
    P(loft('helmband', [(0.826, 0.087, 0.095, 0.004), (0.846, 0.087, 0.095, 0.004)], M['steeldark'], seg=16), 'head')
    P(box('nasal', (0.016, 0.012, 0.075), (0, -0.094, 0.8), M['iron'], bevel=0), 'head')
    for s_ in (1, -1):
        P(loft('pauldron', [(0.62, 0.05, 0.052), (0.66, 0.052, 0.054), (0.69, 0.03, 0.03)], M['iron'], x=s_ * 0.14, seg=12),
          f'arm.{"L" if s_ > 0 else "R"}')
    A.sword(P, M, (-0.15, 0.0, 0.385), length=0.4)
    # heater shield on the left forearm, team-painted with a metal rim and boss
    sh = []
    for i, (z, w) in enumerate(((0.6, 0.2), (0.52, 0.2), (0.42, 0.18), (0.34, 0.13), (0.28, 0.06), (0.25, 0.0))):
        sh.append((z, w))
    bm_pts = [(0.2, -0.03 - w / 2, z) for z, w in sh] + [(0.2, -0.03 + w / 2, z) for z, w in reversed(sh)]
    P(shield_plate('shield', bm_pts, 0.02, M['team']), 'arm.L')
    P(shield_plate('shield_rim', [(x - 0.004, y + (0.008 if y > -0.03 else -0.008), z + (0.006 if z > 0.5 else -0.006)) for x, y, z in bm_pts], 0.012, M['dwood']), 'arm.L')
    P(box('shield_bar', (0.026, 0.035, 0.3), (0.214, -0.03, 0.44), M['gold'], bevel=0), 'arm.L')
    P(box('shield_bar2', (0.026, 0.18, 0.035), (0.214, -0.03, 0.53), M['gold'], bevel=0), 'arm.L')
    return sword_actions()


def sword_actions():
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


# ------------------------------------------------------------------ militia
def militia(r, M):
    """Dark Age levy: padded linen coat, leather cap, short sword and a plain wooden buckler."""
    body(r, M, tunic='team', sleeve='linen', legs='hose', boots='leather', hair='tousled', seed=7)
    P = r.part
    P(loft('padding', [(0.44, 0.098, 0.078, 0, 0.0), (0.54, 0.094, 0.074, -0.002, 0.04), (0.62, 0.1, 0.078, -0.004, 0.04),
                       (0.67, 0.08, 0.062, 0, 0.02), (0.69, 0.058, 0.048)], M['linen'], seg=26, folds=10, cap_bottom=False), 'spine')
    # round leather cap with a turned brim
    P(loft('cap', [(0.84, 0.086, 0.094, 0.004), (0.88, 0.08, 0.088, 0.004), (0.92, 0.055, 0.06, 0.004), (0.945, 0.0, 0.0, 0.004)], M['leather'], seg=16), 'head')
    P(loft('cap_rim', [(0.835, 0.09, 0.098, 0.004), (0.85, 0.09, 0.098, 0.004)], M['dleather'], seg=16), 'head')
    A.sword(P, M, (-0.15, 0.0, 0.385), length=0.32, guard_w=0.09)
    P(cyl('buckler', 0.11, 0.11, 0.022, (0.2, -0.03, 0.44), M['wood'], seg=14, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(cyl('buckler_rim', 0.115, 0.115, 0.014, (0.197, -0.03, 0.44), M['team'], seg=14, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(sphere('buckler_boss', 0.03, (0.214, -0.03, 0.44), M['iron'], seg=8, rings=5), 'arm.L')
    return sword_actions()


# ------------------------------------------------------------------ spearman
def spearman(r, M):
    body(r, M, tunic='team', sleeve='linen', legs='hose', boots='leather', hair='tousled', beard='beard', seed=5)
    P = r.part
    # quilted gambeson bands and a kettle hat
    # padded gambeson vest over the tunic, quilted in vertical channels
    P(loft('gambeson', [(0.44, 0.1, 0.08, 0, 0.0), (0.52, 0.094, 0.074, -0.002, 0.05), (0.6, 0.104, 0.08, -0.004, 0.05),
                        (0.66, 0.088, 0.066, 0, 0.03), (0.69, 0.06, 0.05)], M['linen'], seg=28, folds=14, cap_bottom=False), 'spine')
    P(loft('cap', [(0.845, 0.084, 0.092, 0.004), (0.89, 0.074, 0.082, 0.004), (0.925, 0.045, 0.05, 0.004), (0.94, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(loft('kettle_brim', [(0.835, 0.15, 0.155, 0.004), (0.85, 0.125, 0.13, 0.004), (0.858, 0.085, 0.093, 0.004)], M['iron'], seg=20), 'head')
    # spear: shaft forward from the hand, leaf blade in front
    P(cyl('shaft', 0.014, 0.014, 1.2, (-0.15, -0.3, 0.385), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('spearhead', 0.03, 0.0, 0.14, (-0.15, -0.96, 0.385), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('ferrule', 0.018, 0.018, 0.04, (-0.15, 0.3, 0.385), M['iron'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    # round shield
    P(cyl('rshield', 0.15, 0.15, 0.025, (0.2, -0.02, 0.45), M['team'], seg=16, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(cyl('rrim', 0.155, 0.155, 0.018, (0.196, -0.02, 0.45), M['dwood'], seg=16, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(sphere('boss', 0.04, (0.215, -0.02, 0.45), M['iron'], seg=8, rings=5), 'arm.L')
    return spear_actions()


def spear_actions():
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
    body(r, M, tunic='team', sleeve='green', legs='hose', boots='leather', hair='short', seed=6)
    P = r.part
    # hood framing the face, with a liripipe tail down the back
    keep = lambda d: d.z > -0.55 and not (d.y < -0.3 and -0.7 < d.z < 0.45 and abs(d.x) < 0.75)  # noqa: E731
    P(A._shell('hood', HEAD, 0.088, 0.096, 0.1, keep, lambda d: 0.015 * A.noise.noise(d * 4), M['green']), 'head')
    P(A.tube_path('liripipe', [(0, 0.08, 0.86), (0, 0.12, 0.8), (0.01, 0.13, 0.72), (0.02, 0.12, 0.64)],
                  [0.04, 0.03, 0.018, 0.008], M['green'], seg=8), 'head')
    # shoulder cape (capuchon) in folds
    P(loft('cape', [(0.56, 0.17, 0.125, 0.006, 0.07), (0.62, 0.15, 0.11, 0.004, 0.04), (0.69, 0.09, 0.08, 0.004)],
           M['green'], seg=24, folds=8, cap_bottom=False), 'spine')
    # bracer on the bow arm
    P(loft('bracer', [(0.415, 0.029, 0.029), (0.47, 0.033, 0.033)], M['leather'], x=0.15, seg=10), 'arm.L')
    A.quiver(P, M, (-0.075, 0.11, 0.72))
    A.longbow(P, M, (0.15, 0.0, 0.385), half=0.37)
    P(box('dagger', (0.018, 0.018, 0.09), (-0.1, -0.07, 0.4), M['iron'], bevel=0), 'hips')
    P(box('dagger_hilt', (0.02, 0.02, 0.04), (-0.1, -0.07, 0.46), M['dleather'], bevel=0), 'hips')

    return bow_actions()


def bow_actions():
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


# ------------------------------------------------------------------ skirmisher
def skirmisher(r, M):
    """Light javelin thrower: quilted jack, felt cap, a sheaf of javelins and one ready to throw."""
    body(r, M, tunic='team', sleeve='linen', legs='hose', boots='leather', hair='short', seed=8)
    P = r.part
    P(loft('jack', [(0.42, 0.104, 0.084, 0, 0.0), (0.5, 0.098, 0.078, -0.002, 0.05), (0.6, 0.106, 0.082, -0.004, 0.05),
                    (0.66, 0.088, 0.066, 0, 0.03), (0.69, 0.06, 0.05)], M['linen'], seg=28, folds=16, cap_bottom=False), 'spine')
    # pointed felt cap with a feather
    P(loft('felt_cap', [(0.845, 0.086, 0.094, 0.006), (0.88, 0.078, 0.084, 0.004), (0.93, 0.04, 0.046, -0.01), (0.97, 0.0, 0.0, -0.03)], M['felt'], seg=14), 'head')
    P(A.tube_path('plume', [(0.06, 0.02, 0.9), (0.08, 0.06, 0.98), (0.09, 0.1, 1.03)], [0.012, 0.01, 0.002], M['feather'], seg=5), 'head')
    skirm_gear(P, M)
    return skirm_actions()


def skirm_gear(P, M, targe_r=0.1, rim=False):
    # javelin in the throwing hand, pointing forward; three more held in the left
    def javelin(name, x, y0, y1, z, bone):
        P(A.tube_path(name, [(x, y0, z), (x, y1, z)], [0.008, 0.008], M['wood'], seg=5), bone)
        P(cyl(name + '_tip', 0.014, 0.0, 0.06, (x, y1 - 0.03, z), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), bone)
    javelin('javelin', -0.15, 0.25, -0.45, 0.385, 'weapon')
    for i, dz in enumerate((-0.012, 0.0, 0.012)):
        javelin(f'sheaf{i}', 0.15 + dz, 0.22, -0.42 - i * 0.02, 0.385 + dz * 1.5, 'offhand')
    # small round shield on the left forearm
    P(cyl('targe', targe_r, targe_r, 0.02, (0.2, -0.02, 0.5), M['team'], seg=14, rot=(0, math.pi / 2, 0)), 'arm.L')
    P(sphere('targe_boss', 0.026, (0.212, -0.02, 0.5), M['iron'], seg=8, rings=5), 'arm.L')
    if rim:
        P(cyl('targe_rim', targe_r + 0.008, targe_r + 0.008, 0.012, (0.196, -0.02, 0.5), M['iron'], seg=16, rot=(0, math.pi / 2, 0)), 'arm.L')


def skirm_actions():
    def ready(k=0.0):
        return {'arm.R': (20, 0, 8), 'weapon': (25, 0, 0), 'arm.L': (30, 0, 8), 'offhand': (40, 0, 0)}

    def walk(k):
        return merge(walk_base(k, arms=8), ready())

    def attack(k):
        # draw the javelin back over the shoulder, step and hurl it, follow through
        if k < 0.45:
            t = k / 0.45
            arm, w, tw, lean = 20 + 130 * t, 25 - 10 * t, -20 * t, -8 * t
        elif k < 0.62:
            t = (k - 0.45) / 0.17
            arm, w, tw, lean = 150 - 70 * t, 15 - 35 * t, -20 + 35 * t, -8 + 22 * t
        else:
            t = (k - 0.62) / 0.38
            arm, w, tw, lean = 80 - 60 * t, -20 + 45 * t, 15 - 15 * t, 14 - 14 * t
        return {'arm.R': (arm, 0, 10), 'weapon': (w, 0, 0), 'arm.L': (45, 0, 10), 'offhand': (40, 0, 0),
                'spine': (lean, tw, 0), 'leg.L': (18, 0, 0), 'leg.R': (-14, 0, 0)}

    def idle(k):
        return merge(idle_base(k), ready())
    return {'walk': (18, 8, walk), 'attack': (22, 11, attack), 'idle': (72, 4, idle)}


# ------------------------------------------------------------------ monk
def monk(r, M):
    """A monk in a long brown habit with the hood down, a rope girdle, a team-coloured stole
    and a tall staff."""
    body(r, M, tunic='robe', sleeve='robe', legs='robe', boots='dleather', hair='bald', beard='beard', skirt=False, seed=9)
    P = r.part
    P(loft('habit', [(0.04, 0.17, 0.15, 0.004, 0.06), (0.16, 0.152, 0.13, 0, 0.05), (0.3, 0.13, 0.108, 0, 0.035),
                     (0.42, 0.11, 0.086, 0, 0.0), (0.48, 0.098, 0.074)], M['robe'], seg=26, folds=9, cap_bottom=False, cap_top=False), 'hips')
    # wide sleeves hanging from the forearms
    for s_, side in ((1, 'L'), (-1, 'R')):
        P(loft('sleeve', [(0.4, 0.05, 0.05, 0, 0.02), (0.47, 0.044, 0.044), (0.55, 0.04, 0.04)], M['robe'], x=s_ * 0.15, seg=12, cap_bottom=False, cap_top=False), f'arm.{side}')
    # hood lying on the shoulders
    P(loft('cowl', [(0.62, 0.1, 0.09, 0.01), (0.67, 0.11, 0.1, 0.02), (0.72, 0.085, 0.085, 0.03), (0.75, 0.05, 0.05, 0.035)], M['robe'], seg=18, cap_top=False), 'spine')
    P(loft('girdle', [(0.445, 0.108, 0.084), (0.462, 0.106, 0.082)], M['rope'], seg=18), 'hips')
    P(A.tube_path('cord', [(0.05, -0.085, 0.45), (0.06, -0.09, 0.35), (0.055, -0.092, 0.25)], [0.007, 0.007, 0.006], M['rope'], seg=5), 'hips')
    P(A.panel('stole', 0.06, 0.7, 0.3, 0.1, 0.13, M['team'], flare=0.1), 'spine')
    P(box('cross', (0.012, 0.01, 0.07), (0, -0.112, 0.56), M['gold'], bevel=0), 'spine')
    P(box('cross_bar', (0.04, 0.01, 0.012), (0, -0.112, 0.575), M['gold'], bevel=0), 'spine')
    # staff upright in the right hand
    P(A.tube_path('staff', [(-0.15, -0.02, 0.02), (-0.15, -0.02, 0.6), (-0.15, -0.02, 1.08)], [0.012, 0.012, 0.011], M['dwood'], seg=6), 'weapon')
    P(A.tube_path('crook', [(-0.15, -0.02, 1.08), (-0.15, -0.05, 1.13), (-0.15, -0.09, 1.12), (-0.15, -0.1, 1.07)], [0.011, 0.011, 0.01, 0.009], M['dwood'], seg=6), 'weapon')

    def hold(k=0.0):
        return {'arm.R': (14, 0, 6), 'weapon': (-14, 0, 0), 'arm.L': (8, 0, 4)}

    def walk(k):
        return merge(walk_base(k, arms=6), hold(), {'weapon': (-14 + 6 * S(k * TAU), 0, 0)})

    def attack(k):
        # raise the staff and the free hand and sway, chanting
        sway = S(k * TAU)
        up = min(1.0, k / 0.2) if k < 0.8 else (1 - (k - 0.8) / 0.2) * 0.4 + 0.6
        return {'arm.R': (14 + 100 * up, 0, 10 + 6 * sway), 'weapon': (-14 - 100 * up, 0, 0), 'arm.L': (8 + 120 * up, 0, 18 + 8 * sway),
                'spine': (-6 * up, 6 * sway, 0), 'head': (-12 * up, 0, 0)}

    def idle(k):
        return merge(idle_base(k), hold())
    return {'walk': (22, 8, walk), 'attack': (24, 12, attack), 'idle': (72, 4, idle)}


# ------------------------------------------------------------------ the militia line, upgraded
def mail_coat(P, M, hem=0.22):
    """A mail hauberk showing below the surcoat, down to `hem`."""
    P(loft('hauberk', [(hem, 0.15, 0.126), (0.3, 0.134, 0.11), (0.4, 0.108, 0.084)], M['mail'], seg=20, cap_top=False, cap_bottom=False), 'hips')


def coif(P, M):
    keep = lambda d: d.z > -0.75 and not (d.y < -0.35 and -0.62 < d.z < 0.3 and abs(d.x) < 0.72)  # noqa: E731
    P(A._shell('coif', HEAD, 0.08, 0.088, 0.094, keep, lambda d: 0.02 * max(0.0, -d.z), M['mail'], lift=-0.006), 'head')


def breastplate(P, M):
    P(loft('breastplate', [(0.47, 0.1, 0.082, -0.004), (0.55, 0.104, 0.09, -0.01), (0.63, 0.1, 0.082, -0.006), (0.67, 0.08, 0.064)],
           M['iron'], seg=20, cap_bottom=False), 'spine')
    P(loft('fauld', [(0.4, 0.118, 0.096), (0.47, 0.106, 0.086)], M['iron'], seg=20, cap_top=False, cap_bottom=False), 'hips')


def plate_limbs(P, M):
    for s_, side in ((1, 'L'), (-1, 'R')):
        P(loft('pauldron', [(0.6, 0.052, 0.054), (0.65, 0.058, 0.06), (0.69, 0.034, 0.034)], M['iron'], x=s_ * 0.145, seg=12), f'arm.{side}')
        P(loft('vambrace', [(0.43, 0.034, 0.034), (0.5, 0.036, 0.036)], M['iron'], x=s_ * 0.15, seg=10), f'arm.{side}')
        P(loft('greave', [(0.12, 0.042, 0.044), (0.24, 0.046, 0.048)], M['iron'], x=s_ * 0.06, seg=10), f'leg.{side}')
        P(sphere('poleyn', 0.036, (s_ * 0.06, -0.025, 0.25), M['iron'], seg=8, rings=5), f'leg.{side}')


def greatsword(P, M):
    """A two-handed sword: long blade, wide crossguard and a grip long enough for both hands."""
    A.sword(P, M, (-0.15, 0.0, 0.385), length=0.62, guard_w=0.17)
    P(cyl('long_grip', 0.012, 0.012, 0.09, (-0.15, 0.06, 0.385), M['dleather'], seg=8, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(sphere('big_pommel', 0.024, (-0.15, 0.11, 0.385), M['gold'], seg=8, rings=5), 'weapon')


def kite_shield(P, M):
    sh = ((0.64, 0.2), (0.56, 0.21), (0.46, 0.19), (0.36, 0.14), (0.28, 0.07), (0.22, 0.0))
    pts = [(0.2, -0.03 - w / 2, z) for z, w in sh] + [(0.2, -0.03 + w / 2, z) for z, w in reversed(sh)]
    P(shield_plate('shield', pts, 0.02, M['team']), 'arm.L')
    P(shield_plate('shield_rim', [(x - 0.004, y + (0.008 if y > -0.03 else -0.008), z + (0.006 if z > 0.5 else -0.006)) for x, y, z in pts], 0.012, M['iron']), 'arm.L')
    P(box('shield_cross', (0.026, 0.035, 0.3), (0.214, -0.03, 0.46), M['gold'], bevel=0), 'arm.L')
    P(box('shield_cross2', (0.026, 0.16, 0.035), (0.214, -0.03, 0.56), M['gold'], bevel=0), 'arm.L')


def long_swordsman(r, M):
    """Castle Age: knee-length mail under a team surcoat, mail coif and a round helm with a nasal,
    a longer sword and a kite shield."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair=None, beard='beard', seed=8)
    P = r.part
    mail_coat(P, M, hem=0.2)
    coif(P, M)
    P(loft('helm', [(0.83, 0.086, 0.094, 0.004), (0.87, 0.084, 0.092, 0.004), (0.92, 0.064, 0.07, 0.006), (0.955, 0.0, 0.0, 0.008)], M['iron'], seg=16), 'head')
    P(box('nasal', (0.016, 0.012, 0.08), (0, -0.096, 0.8), M['iron'], bevel=0), 'head')
    for s_ in (1, -1):
        P(loft('pauldron', [(0.62, 0.05, 0.052), (0.66, 0.052, 0.054), (0.69, 0.03, 0.03)], M['iron'], x=s_ * 0.14, seg=12),
          f'arm.{"L" if s_ > 0 else "R"}')
    A.sword(P, M, (-0.15, 0.0, 0.385), length=0.5)
    kite_shield(P, M)
    return sword_actions()


def twohand_actions():
    """Both hands on the hilt: carried upright at the shoulder, swung in a big diagonal cut."""
    def guard(k=0.0):
        return {'arm.R': (40, 0, -8), 'arm.L': (40, 0, -26), 'weapon': (70, 0, 0)}

    def walk(k):
        return merge(walk_base(k, arms=0), guard())

    def attack(k):
        if k < 0.45:      # raise high over the right shoulder
            t = k / 0.45
            arm, w, lean = 40 + 110 * t, 70 + 20 * t, -8 * t
        elif k < 0.7:     # cut down
            t = (k - 0.45) / 0.25
            arm, w, lean = 150 - 130 * t, 90 - 120 * t, -8 + 26 * t
        else:             # recover
            t = (k - 0.7) / 0.3
            arm, w, lean = 20 + 20 * t, -30 + 100 * t, 18 - 18 * t
        return {'arm.R': (arm, 0, -8), 'arm.L': (arm, 0, -26), 'weapon': (w, 0, 0), 'spine': (lean, -10 * (1 - abs(2 * k - 1)), 0),
                'leg.L': (16, 0, 0), 'leg.R': (-12, 0, 0)}

    def idle(k):
        return merge(idle_base(k), guard())
    return {'walk': (18, 8, walk), 'attack': (22, 11, attack), 'idle': (72, 4, idle)}


def two_handed_swordsman(r, M):
    """Imperial Age: breastplate over mail, open-faced sallet, and a great two-handed sword."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair=None, beard='beard', seed=9)
    P = r.part
    mail_coat(P, M, hem=0.24)
    breastplate(P, M)
    coif(P, M)
    # sallet: rounded skull with a flared tail at the back
    P(loft('sallet', [(0.83, 0.09, 0.098, 0.012), (0.87, 0.088, 0.096, 0.006), (0.92, 0.066, 0.072, 0.004), (0.955, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(box('sallet_tail', (0.15, 0.06, 0.02), (0, 0.085, 0.82), M['iron'], bevel=0, rot=(-0.4, 0, 0)), 'head')
    for s_ in (1, -1):
        P(loft('pauldron', [(0.6, 0.052, 0.054), (0.65, 0.058, 0.06), (0.69, 0.034, 0.034)], M['iron'], x=s_ * 0.145, seg=12),
          f'arm.{"L" if s_ > 0 else "R"}')
    greatsword(P, M)
    return twohand_actions()


def champion(r, M):
    """The best of the line: full plate under a team tabard, a great helm with a crest, and a
    two-handed sword."""
    body(r, M, tunic='team', sleeve='mail', legs='mail', boots='dleather', hair=None, seed=10, face_on=False)
    P = r.part
    mail_coat(P, M, hem=0.26)
    breastplate(P, M)
    plate_limbs(P, M)
    # team tabard over the plate
    P(box('tabard', (0.13, 0.012, 0.34), (0, -0.098, 0.5), M['team'], bevel=0), 'spine')
    P(box('tabard_cross', (0.03, 0.014, 0.2), (0, -0.104, 0.54), M['gold'], bevel=0), 'spine')
    # great helm: flat-topped barrel with an eye slit, breaths and a plume
    P(cyl('greathelm', 0.092, 0.09, 0.16, (0, 0.004, 0.82), M['iron'], seg=16), 'head')
    P(cyl('helm_top', 0.09, 0.06, 0.03, (0, 0.004, 0.915), M['iron'], seg=16), 'head')
    P(box('eye_slit', (0.12, 0.02, 0.012), (0, -0.088, 0.85), M['eyes'], bevel=0), 'head')
    P(box('helm_cross', (0.012, 0.02, 0.1), (0, -0.09, 0.8), M['gold'], bevel=0), 'head')
    P(sphere('plume', 0.04, (0, 0.03, 0.955), M['team'], seg=8, rings=6, scale=(0.6, 1.6, 0.9)), 'head')
    greatsword(P, M)
    return twohand_actions()


# ------------------------------------------------------------------ the spearman line, upgraded
def pikeman(r, M):
    """Castle Age: a long pike, a mail shirt under the padded coat and a brimmed kettle hat."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='leather', hair='short', beard='beard', seed=11)
    P = r.part
    mail_coat(P, M, hem=0.3)
    P(loft('gambeson', [(0.44, 0.1, 0.08, 0, 0.0), (0.52, 0.094, 0.074, -0.002, 0.05), (0.6, 0.104, 0.08, -0.004, 0.05),
                        (0.66, 0.088, 0.066, 0, 0.03), (0.69, 0.06, 0.05)], M['linen'], seg=28, folds=14, cap_bottom=False), 'spine')
    coif(P, M)
    P(loft('cap', [(0.845, 0.086, 0.094, 0.004), (0.89, 0.076, 0.084, 0.004), (0.925, 0.045, 0.05, 0.004), (0.94, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(loft('kettle_brim', [(0.835, 0.16, 0.165, 0.004), (0.85, 0.13, 0.135, 0.004), (0.858, 0.088, 0.095, 0.004)], M['iron'], seg=20), 'head')
    P(cyl('shaft', 0.014, 0.016, 1.7, (-0.15, -0.45, 0.385), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('pikehead', 0.022, 0.0, 0.17, (-0.15, -1.38, 0.385), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('langet', 0.017, 0.017, 0.12, (-0.15, -1.25, 0.385), M['iron'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('ferrule', 0.018, 0.018, 0.04, (-0.15, 0.4, 0.385), M['iron'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    return spear_actions()


def halberdier(r, M):
    """Imperial Age: breastplate and sallet, and a halberd: axe blade, top spike and a back hook."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair=None, beard='beard', seed=12)
    P = r.part
    mail_coat(P, M, hem=0.26)
    breastplate(P, M)
    coif(P, M)
    P(loft('sallet', [(0.83, 0.09, 0.098, 0.012), (0.87, 0.088, 0.096, 0.006), (0.92, 0.066, 0.072, 0.004), (0.955, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(box('sallet_tail', (0.15, 0.06, 0.02), (0, 0.085, 0.82), M['iron'], bevel=0, rot=(-0.4, 0, 0)), 'head')
    plate_limbs(P, M)
    P(cyl('shaft', 0.015, 0.016, 1.45, (-0.15, -0.35, 0.385), M['wood'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(cyl('spike', 0.02, 0.0, 0.2, (-0.15, -1.17, 0.385), M['iron'], seg=4, rot=(math.pi / 2, 0, 0)), 'weapon')
    P(box('axe_blade', (0.012, 0.16, 0.13), (-0.15, -0.98, 0.45), M['iron'], bevel=0), 'weapon')
    P(box('axe_edge', (0.008, 0.03, 0.17), (-0.15, -1.06, 0.45), M['iron'], bevel=0), 'weapon')
    P(box('hook', (0.01, 0.05, 0.08), (-0.15, -0.98, 0.33), M['iron'], bevel=0, rot=(0.5, 0, 0)), 'weapon')
    for z in (-0.9, -1.04):
        P(cyl('collar', 0.02, 0.02, 0.02, (-0.15, z, 0.385), M['steeldark'], seg=6, rot=(math.pi / 2, 0, 0)), 'weapon')
    return spear_actions()



# ------------------------------------------------------------------ the archer line, upgraded
def crossbow(P, M, big=False):
    """A crossbow in the right hand, stock pointing forward: tiller, prod across the front,
    string drawn back to the nut, trigger and a foot stirrup."""
    hx, hz = -0.15, 0.385
    L = 0.5 if big else 0.42
    P(box('tiller', (0.03, L, 0.035), (hx, -L / 2 + 0.13, hz + 0.01), M['wood'], bevel=0.006), 'weapon')
    P(box('butt', (0.036, 0.1, 0.06), (hx, 0.1, hz - 0.005), M['dwood'], bevel=0.008), 'weapon')
    P(box('trigger', (0.01, 0.014, 0.07), (hx, 0.01, hz - 0.04), M['iron'], bevel=0), 'weapon')
    fy = -L + 0.15
    half = 0.27 if big else 0.22
    pts, rad = [], []
    for i in range(11):
        t = -1 + i / 5
        pts.append((hx + half * t, fy + 0.05 * t * t, hz + 0.02))
        rad.append((0.014 if big else 0.011) * (1 - 0.5 * abs(t)))
    P(A.tube_path('prod', pts, rad, M['iron' if big else 'dwood'], seg=6), 'weapon')
    ny = -0.06
    P(A.tube_path('cbstring', [(hx - half, fy + 0.05, hz + 0.02), (hx, ny, hz + 0.03), (hx + half, fy + 0.05, hz + 0.02)],
                  [0.0025] * 3, M['linen'], seg=4), 'weapon')
    P(cyl('nut', 0.012, 0.012, 0.03, (hx, ny, hz + 0.03), M['iron'], seg=8, rot=(0, math.pi / 2, 0)), 'weapon')
    P(A.tube_path('bolt', [(hx, ny - 0.01, hz + 0.04), (hx, fy - 0.04, hz + 0.04)], [0.005, 0.005], M['wood'], seg=4), 'weapon')
    P(cyl('stirrup', 0.04, 0.04, 0.01, (hx, fy - 0.05, hz + 0.01), M['iron'], seg=10, rot=(math.pi / 2, 0, 0)), 'weapon')
    if big:
        # a windlass hook hanging at the belt
        P(box('windlass', (0.06, 0.03, 0.08), (0.1, -0.06, 0.4), M['iron'], bevel=0.004), 'hips')


def bolt_case(P, M):
    P(box('bolt_case', (0.07, 0.05, 0.16), (0.13, 0.04, 0.36), M['leather'], bevel=0.01), 'hips')
    for k in range(4):
        P(box('bolt_fletch', (0.008, 0.008, 0.04), (0.11 + k * 0.014, 0.04, 0.46), M['feather'], bevel=0), 'hips')


def crossbow_actions():
    """Held level at the hip; raised to the shoulder to shoot, then lowered nose-down and spanned."""
    def carry():
        return {'arm.R': (28, 0, 4), 'weapon': (-28, 0, 0), 'arm.L': (34, 0, -24)}

    def walk(k):
        return merge(walk_base(k, arms=0), carry())

    def aim(a):
        return {'arm.R': (a, 0, 6), 'weapon': (-a, 0, 0), 'arm.L': (a - 8, 0, -30), 'head': (8, 0, 0), 'spine': (0, -6, 0)}

    def attack(k):
        if k < 0.2:       # shoulder it
            return aim(28 + 50 * k / 0.2)
        if k < 0.42:      # aim
            return aim(78)
        if k < 0.5:       # loose: recoil kicks the nose up
            t = (k - 0.42) / 0.08
            d = aim(78)
            d['weapon'] = (-78 + 10 * S(t * math.pi), 0, 0)
            d['spine'] = (-4 * S(t * math.pi), -6, 0)
            return d
        # nose down to the ground, foot in the stirrup, crank the string back, lift again
        t = (k - 0.5) / 0.5
        down = S(t * math.pi)
        crank = 25 * S(t * 6 * math.pi) * down
        return {'arm.R': (28 + 20 * down + crank, 0, 6), 'weapon': (-28 - 50 * down, 0, 0), 'arm.L': (34 + 10 * down, 0, -24),
                'spine': (18 * down, 0, 0), 'leg.R': (-20 * down, 0, 0), 'leg.L': (10 * down, 0, 0)}

    def idle(k):
        return merge(idle_base(k), carry())
    return {'walk': (18, 8, walk), 'attack': (30, 15, attack), 'idle': (72, 4, idle)}


def crossbowman(r, M):
    """Castle Age: padded gambeson under a team tunic, an iron skull cap, a crossbow and a bolt case."""
    body(r, M, tunic='team', sleeve='linen', legs='hose', boots='leather', hair='short', beard='beard', seed=13)
    P = r.part
    P(loft('gambeson', [(0.44, 0.1, 0.08, 0, 0.0), (0.52, 0.094, 0.074, -0.002, 0.05), (0.6, 0.104, 0.08, -0.004, 0.05),
                        (0.66, 0.088, 0.066, 0, 0.03), (0.69, 0.06, 0.05)], M['linen'], seg=28, folds=14, cap_bottom=False), 'spine')
    P(loft('skullcap', [(0.85, 0.088, 0.096, 0.004), (0.89, 0.08, 0.088, 0.004), (0.925, 0.05, 0.056, 0.004), (0.945, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(loft('cap_band', [(0.845, 0.09, 0.098, 0.004), (0.86, 0.09, 0.098, 0.004)], M['steeldark'], seg=16), 'head')
    crossbow(P, M)
    bolt_case(P, M)
    return crossbow_actions()


def arbalester(r, M):
    """Imperial Age: mail shirt and coif, a brimmed kettle hat, a steel-bowed arbalest and a
    team-painted pavise slung on the back."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair=None, beard='beard', seed=14)
    P = r.part
    mail_coat(P, M, hem=0.28)
    coif(P, M)
    P(loft('cap', [(0.845, 0.086, 0.094, 0.004), (0.89, 0.076, 0.084, 0.004), (0.925, 0.045, 0.05, 0.004), (0.94, 0.0, 0.0, 0.004)], M['iron'], seg=16), 'head')
    P(loft('kettle_brim', [(0.835, 0.15, 0.155, 0.004), (0.85, 0.12, 0.125, 0.004), (0.858, 0.088, 0.095, 0.004)], M['iron'], seg=20), 'head')
    # pavise on the back: tall, ridged, team-painted with a gold cross
    P(box('pavise', (0.3, 0.03, 0.46), (0, 0.14, 0.5), M['team'], bevel=0.01, rot=(0.08, 0, 0)), 'spine')
    P(box('pavise_ridge', (0.06, 0.03, 0.46), (0, 0.16, 0.5), M['dwood'], bevel=0.006, rot=(0.08, 0, 0)), 'spine')
    P(box('pavise_cross', (0.18, 0.012, 0.035), (0, 0.124, 0.56), M['gold'], bevel=0, rot=(0.08, 0, 0)), 'spine')
    crossbow(P, M, big=True)
    bolt_case(P, M)
    return crossbow_actions()


def elite_skirmisher(r, M):
    """Castle Age skirmisher: mail sleeves under the quilted jack, an iron cap with a brim, and a
    larger iron-rimmed targe."""
    body(r, M, tunic='team', sleeve='mail', legs='hose', boots='dleather', hair='short', beard='beard', seed=15)
    P = r.part
    P(loft('jack', [(0.42, 0.104, 0.084, 0, 0.0), (0.5, 0.098, 0.078, -0.002, 0.05), (0.6, 0.106, 0.082, -0.004, 0.05),
                    (0.66, 0.088, 0.066, 0, 0.03), (0.69, 0.06, 0.05)], M['linen'], seg=28, folds=16, cap_bottom=False), 'spine')
    P(loft('cap', [(0.845, 0.086, 0.094, 0.004), (0.885, 0.078, 0.086, 0.004), (0.92, 0.046, 0.052, 0.0), (0.95, 0.0, 0.0, -0.01)], M['iron'], seg=16), 'head')
    P(loft('cap_brim', [(0.838, 0.11, 0.118, 0.004), (0.85, 0.09, 0.097, 0.004)], M['iron'], seg=18), 'head')
    P(A.tube_path('plume', [(0.05, 0.02, 0.92), (0.07, 0.06, 1.0), (0.08, 0.1, 1.04)], [0.012, 0.01, 0.002], M['team'], seg=5), 'head')
    skirm_gear(P, M, targe_r=0.125, rim=True)
    return skirm_actions()


BUILDERS = {'villager': villager, 'villager_b': villager_b, 'villager_f': villager_f, 'militia': militia, 'men_at_arms': men_at_arms,
            'spearman': spearman, 'archer': archer, 'skirmisher': skirmisher, 'monk': monk,
            'long_swordsman': long_swordsman, 'two_handed_swordsman': two_handed_swordsman, 'champion': champion,
            'pikeman': pikeman, 'halberdier': halberdier,
            'crossbowman': crossbowman, 'arbalester': arbalester, 'elite_skirmisher': elite_skirmisher}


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
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        build(n)
