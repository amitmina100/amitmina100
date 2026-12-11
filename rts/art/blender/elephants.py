"""Rigged war elephants: war_elephant (leather and bronze) and elite_war_elephant (steel head plate,
mail curtain, gold-trimmed caparison). An original design: armoured head, banded tusks, a team-coloured
saddle cloth with a gold border and tassels, leather girths. Faces Blender -Y (game +Z).
Run: python art/blender/elephants.py [war_elephant|elite_war_elephant]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
from rig import Rig, flat, loft, smooth
from units import mats, merge, OUT, FPS
import anatomy as A

TAU = 2 * math.pi
S = math.sin
LEGS = (('fl', 0.21, -0.32), ('fr', -0.21, -0.32), ('bl', 0.21, 0.36), ('br', -0.21, 0.36))


def skeleton(r):
    r.bone('body', (0, 0, 0.95), (0, 0, 1.1))
    r.bone('neck', (0, -0.45, 1.05), (0, -0.78, 1.08), 'body')
    r.bone('trunk', (0, -0.86, 0.92), (0, -0.92, 0.6), 'neck')
    r.bone('trunk2', (0, -0.92, 0.6), (0, -0.88, 0.3), 'trunk')
    r.bone('tail', (0, 0.6, 0.95), (0, 0.66, 0.6), 'body')
    for s, side in ((1, 'L'), (-1, 'R')):
        r.bone(f'ear.{side}', (s * 0.18, -0.6, 1.12), (s * 0.34, -0.55, 0.92), 'neck')
    for n, x, y in LEGS:
        r.bone(n, (x, y, 0.85), (x, y, 0.45), 'body')
        r.bone(n + '2', (x, y, 0.45), (x, y, 0.04), n)
    r.done_bones()


def elephant(r, M, elite):
    P = r.part
    hide = flat('hide', (0.2, 0.18, 0.17), 0.9)
    hide_dk = flat('hide_dk', (0.13, 0.115, 0.105), 0.9)
    nail = flat('nail', (0.62, 0.58, 0.5))
    ivory = flat('ivory', (0.9, 0.86, 0.74), 0.5)
    metal = M['iron'] if elite else M['gold']   # bronze-ish fittings on the Castle Age beast
    N = [((0, 0.0, 0.98), (0.36, 0.36), 'body'),       # 0 barrel
         ((0, -0.3, 1.0), (0.34, 0.34), 'body'),       # 1 chest
         ((0, -0.5, 1.04), (0.25, 0.25), 'body'),      # 2 neck
         ((0, -0.66, 1.08), (0.22, 0.22), 'neck'),     # 3 skull
         ((0, -0.8, 1.02), (0.16, 0.16), 'neck'),      # 4 brow
         ((0, -0.87, 0.88), (0.1, 0.1), 'trunk'),      # 5 trunk root
         ((0, -0.91, 0.62), (0.07, 0.07), 'trunk'),    # 6
         ((0, -0.9, 0.42), (0.052, 0.052), 'trunk2'),  # 7
         ((0, -0.84, 0.28), (0.04, 0.04), 'trunk2'),   # 8 tip, curling forward
         ((0, 0.32, 0.97), (0.34, 0.34), 'body'),      # 9 rump
         ((0, 0.52, 0.9), (0.24, 0.24), 'body')]       # 10 rear
    E = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 7), (7, 8), (0, 9), (9, 10)]
    for n, x, y in LEGS:
        k = len(N)
        top = 1 if n[0] == 'f' else 9
        N += [((x, y, 0.8), (0.15, 0.15), n), ((x, y, 0.46), (0.115, 0.115), n),
              ((x, y, 0.42), (0.11, 0.11), n + '2'), ((x, y, 0.06), (0.12, 0.12), n + '2')]
        E += [(top, k), (k, k + 1), (k + 1, k + 2), (k + 2, k + 3)]

    def paint(c, nrm):
        return hide_dk if c.z < 0.1 else hide
    A.skin_figure(r, 'elephant', N, E, paint)
    # round out the big masses: the skin modifier gives near-square sections at this size
    P(smooth(sphere('torso', 1.0, (0, 0.02, 0.99), hide, seg=32, rings=20, scale=(0.33, 0.6, 0.34))), 'body')
    P(smooth(sphere('skull', 1.0, (0, -0.68, 1.06), hide, seg=24, rings=16, scale=(0.19, 0.2, 0.21))), 'neck')
    P(smooth(sphere('jowl', 1.0, (0, -0.47, 0.98), hide, seg=20, rings=14, scale=(0.22, 0.16, 0.24))), 'body')
    # great ears, eyes, tail with a tuft
    for s_, side in ((1, 'L'), (-1, 'R')):
        P(sphere('ear', 0.2, (s_ * 0.24, -0.58, 1.0), hide, seg=14, rings=10, scale=(0.12, 0.85, 1.05)), f'ear.{side}')
        P(sphere('eye', 0.016, (s_ * 0.13, -0.8, 1.08), M['eyes'], seg=6, rings=4), 'neck')
        # tusks sweep forward and up, banded near the root and tipped
        # a smooth curve: out and down from the lip, then sweeping forward and up
        c0, c1, c2 = (0.1, -0.84, 0.86), (0.14, -1.08, 0.7), (0.16, -1.22, 1.02)
        pts, rad = [], []
        for i in range(8):
            t = i / 7
            q = [(1 - t) ** 2 * c0[j] + 2 * (1 - t) * t * c1[j] + t * t * c2[j] for j in range(3)]
            pts.append((s_ * q[0], q[1], q[2]))
            rad.append(0.036 * (1 - t) + 0.005 * t)
        P(A.tube_path('tusk', pts, rad, ivory, seg=8), 'neck')
        P(A.tube_path('tusk_band', [(s_ * 0.112, -0.9, 0.82), (s_ * 0.122, -0.95, 0.8)], [0.04, 0.038], M['gold'], seg=8), 'neck')
        if elite:
            P(A.tube_path('tusk_cap', [(s_ * 0.158, -1.2, 0.93), (s_ * 0.162, -1.255, 1.03)], [0.022, 0.004], M['iron'], seg=8), 'neck')
            P(A.tube_path('tusk_band2', [(s_ * 0.14, -1.07, 0.79), (s_ * 0.145, -1.11, 0.81)], [0.03, 0.028], M['gold'], seg=8), 'neck')
    P(A.tube_path('tail', [(0, 0.6, 0.95), (0, 0.66, 0.8), (0, 0.67, 0.62)], [0.03, 0.022, 0.014], hide, seg=6), 'tail')
    P(sphere('tuft', 0.03, (0, 0.67, 0.58), flat('tuft', (0.08, 0.07, 0.06)), seg=6, rings=5, scale=(1, 1, 1.6)), 'tail')

    # head armour: a plate over brow and skull, cheek guards, and (elite) a mail curtain over the trunk root
    head_mat = M['iron'] if elite else M['dleather']
    P(A._shell('head_plate', (0, -0.7, 1.06), 0.2, 0.21, 0.2,
               lambda d: d.z > 0.05 and d.y < 0.3, lambda d: 0.0, head_mat), 'neck')
    P(A.tube_path('brow_plate', [(0, -0.72, 1.25), (0, -0.86, 1.13), (0, -0.94, 0.98)], [0.07, 0.075, 0.06], head_mat, seg=10), 'neck')
    P(A.tube_path('brow_ridge', [(0, -0.7, 1.29), (0, -0.87, 1.17), (0, -0.96, 1.0)], [0.016, 0.016, 0.014], metal, seg=6), 'neck')
    for i in range(5):  # rivets
        t = i / 4
        P(sphere('rivet', 0.013, (0, -0.72 - 0.21 * t, 1.27 - 0.25 * t), metal, seg=6, rings=4), 'neck')
    if elite:
        P(loft('mail', [(0.62, 0.15, 0.12, -0.9, 0.0), (0.78, 0.13, 0.11, -0.88), (0.92, 0.12, 0.1, -0.84)],
               flat('mail_e', (0.42, 0.42, 0.44), 0.45), seg=18, folds=6, cap_bottom=False, cap_top=False), 'trunk')
        for s_ in (1, -1):
            P(sphere('cheek', 0.12, (s_ * 0.17, -0.74, 0.98), M['iron'], seg=12, rings=8, scale=(0.35, 0.9, 0.8)), 'neck')
    else:
        for s_ in (1, -1):
            P(sphere('cheek', 0.1, (s_ * 0.17, -0.74, 0.98), M['dleather'], seg=12, rings=8, scale=(0.3, 0.85, 0.75)), 'neck')

    # caparison: team cloth over the back, gold border, tassels along the hem
    # (the skin surface sits a little inside the nominal node radii: the cloth hugs ~0.33 around the barrel)
    R0, ZC, HEM = 0.335, 0.98, 2.1   # radius, centre height, hem angle from the top (radians)
    P(drape('cloth', -0.26, 0.3, R0, ZC, HEM, M['team']), 'body')
    P(drape('border_f', -0.3, -0.25, R0 + 0.008, ZC, HEM + 0.05, M['gold']), 'body')
    P(drape('border_b', 0.29, 0.34, R0 + 0.008, ZC, HEM + 0.05, M['gold']), 'body')
    hx, hz = R0 * S(HEM), ZC + R0 * math.cos(HEM)
    for s_ in (1, -1):
        P(box('hem', (0.03, 0.66, 0.035), (s_ * (hx + 0.01), 0.02, hz + 0.01), M['gold'], bevel=0), 'body')
        for i in range(9):
            y = -0.27 + i * 0.072
            P(A.tube_path('tassel', [(s_ * (hx + 0.012), y, hz), (s_ * (hx + 0.02), y, hz - 0.09)], [0.008, 0.022], M['gold'], seg=6), 'body')
        # an emblem panel on each flank
        a = 1.15
        px, pz = (R0 + 0.012) * S(a), ZC + (R0 + 0.012) * math.cos(a)
        P(box('panel', (0.012, 0.24, 0.17), (s_ * px, 0.02, pz), M['linen'] if elite else M['gold'], bevel=0, rot=(0, s_ * (math.pi / 2 - a), 0)), 'body')
        P(box('panel_mark', (0.014, 0.1, 0.08), (s_ * (px + 0.004), 0.02, pz), M['team'], bevel=0, rot=(0, s_ * (math.pi / 2 - a), 0)), 'body')
    # leather girths and a breast strap
    for y in (-0.36, 0.4):
        P(A.loft_y('girth', [(y - 0.025, R0 + 0.004, R0 + 0.004, 0.97), (y + 0.025, R0 + 0.004, R0 + 0.004, 0.97)], M['dleather'], seg=24, cap=False), 'body')
    P(A.tube_path('breast', [(0.3, -0.42, 1.1), (0.18, -0.55, 0.88), (0, -0.6, 0.82), (-0.18, -0.55, 0.88), (-0.3, -0.42, 1.1)],
                  [0.02] * 5, M['dleather'], seg=5), 'body')
    for s_ in (1, -1):
        P(sphere('stud', 0.025, (s_ * 0.33, -0.4, 1.12), metal, seg=8, rings=5), 'body')
    if elite:  # a steel saddle ridge along the spine
        P(A.tube_path('ridge', [(0, -0.3, 1.37), (0, 0.0, 1.39), (0, 0.3, 1.36)], [0.025, 0.025, 0.025], M['iron'], seg=6), 'body')


def drape(name, y0, y1, rad, zc, hem, mat, nu=24, nv=6):
    """A cloth sheet curved over the back from one hem (angle -hem from the top) to the other."""
    import bmesh
    bm = bmesh.new()
    grid = []
    for j in range(nv + 1):
        y = y0 + (y1 - y0) * j / nv
        row = []
        for i in range(nu + 1):
            a = -hem + 2 * hem * i / nu
            row.append(bm.verts.new((rad * S(a), y, zc + rad * math.cos(a))))
        grid.append(row)
    for j in range(nv):
        for i in range(nu):
            bm.faces.new([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    sol = o.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.012
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='sol')
    return smooth(o)


def anims():
    def walk(k):
        # a slow amble: the legs on one side move together, half a cycle from the other side
        a = k * TAU
        legs = {}
        for n, ph in (('fl', 0.0), ('bl', 0.0), ('fr', 0.5), ('br', 0.5)):
            p = a + ph * TAU + (0.12 if n[0] == 'b' else 0)
            legs[n] = (18 * S(p), 0, 0)
            legs[n + '2'] = ((12 if n[0] == 'b' else -16) * max(0.0, math.cos(p)), 0, 0)
        return merge(legs, {'body': (0, 0, 2 * S(a)), 'neck': (3 * S(2 * a), 0, 0),
                            'trunk': (10 * S(a), 0, 6 * S(a + 1)), 'trunk2': (12 * S(a + 0.5), 0, 0),
                            'ear.L': (0, 0, 8 * S(a)), 'ear.R': (0, 0, 8 * S(a + 0.5)), 'tail': (5, 0, 15 * S(a)),
                            'lift': (0, 0, 0.012 * abs(S(2 * a)))})

    def attack(k):
        # rear the head, then gore down with the tusks and stamp a forefoot
        if k < 0.4:
            t = k / 0.4
            nk, tr, fl, lift = -22 * t, -40 * t, 30 * t, 0.06 * t
        elif k < 0.6:
            t = (k - 0.4) / 0.2
            nk, tr, fl, lift = -22 + 40 * t, -40 + 70 * t, 30 - 40 * t, 0.06 - 0.08 * t
        else:
            t = (k - 0.6) / 0.4
            nk, tr, fl, lift = 18 * (1 - t), 30 * (1 - t), -10 * (1 - t), -0.02 * (1 - t)
        return {'neck': (nk, 0, 0), 'trunk': (tr, 0, 0), 'trunk2': (tr * 0.8, 0, 0), 'fl': (fl, 0, 0),
                'fl2': (-abs(fl) * 0.8, 0, 0), 'body': (-nk * 0.25, 0, 0), 'ear.L': (0, 0, 25), 'ear.R': (0, 0, 25),
                'tail': (20, 0, 0), 'lift': (0, 0, max(0.0, lift))}

    def idle(k):
        a = k * TAU
        return {'trunk': (8 * S(a), 0, 10 * S(a * 2)), 'trunk2': (15 * S(a + 0.8), 0, 0),
                'ear.L': (0, 0, 14 * max(0.0, S(a * 2))), 'ear.R': (0, 0, 14 * max(0.0, S(a * 2 + 1))),
                'tail': (5, 0, 20 * S(a * 3)), 'neck': (2 * S(a), 0, 0)}
    return {'walk': (32, 16, walk), 'attack': (40, 20, attack), 'idle': (96, 12, idle)}


def build(name):
    reset()
    M = mats()
    r = Rig(name)
    skeleton(r)
    elephant(r, M, name.startswith('elite'))
    r.measure()
    r.bake(name)
    r.actions(FPS, anims())
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


if __name__ == '__main__':
    for n in (sys.argv[1:] or ['war_elephant', 'elite_war_elephant']):
        build(n)
