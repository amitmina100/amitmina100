"""Riders: the mahout on the neck and soldiers in the howdah.

Each figure is a signed-distance body (pelvis, torso, chest, neck, head with brow, nose, cheeks
and ears, arms, hands, legs, feet) blended with smooth unions and meshed, sized to the elephant
(a standing person ~0.95 units tall against a ~1.45 shoulder height). Clothing regions are given
per vertex by the nearest body segment; worn gear (turban, helmet, belt, quiver, bow, spear, goad,
shields) is separate geometry. Poses are joint positions, so the same builder makes the seated
mahout and the standing soldiers; each figure keeps its joints for the rig.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from .anatomy import _tube_mesh, neighbours, taubin, to_object, vertex_normals
from .gear import bm_object, box_at, lathe, rope
from .sdf import Field, catmull, fbm

VOX = 0.0032


def _seg_dist(X, a, b):
    a, b = np.asarray(a), np.asarray(b)
    ab = b - a
    t = np.clip(((X - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(X - (a + t[:, None] * ab), axis=1)


def figure(name, J, M, regions, build=1.0, seed=0, beard=False):
    """J: joint dict (world positions). regions: {segment: material key}. Returns the body object."""
    j = {k: np.array(v, dtype=float) for k, v in J.items()}
    pts = np.array(list(j.values()))
    lo, hi = pts.min(0) - 0.14, pts.max(0) + 0.14
    f = Field(tuple(lo), tuple(hi), VOX)
    W = build
    # torso: pelvis, belly, ribcage, shoulders
    f.ellipsoid(tuple(j['pelvis']), (0.085 * W, 0.06, 0.06), k=0.0)
    f.round_cone(tuple(j['pelvis']), tuple(j['chest']), 0.068 * W, 0.08 * W, k=0.04)
    f.ellipsoid(tuple(j['chest']), (0.088 * W, 0.058, 0.07), k=0.04)
    for s in 'LR':
        f.round_cone(tuple(j['chest'] + (j['shoulder.' + s] - j['chest']) * 0.3), tuple(j['shoulder.' + s]), 0.05, 0.042, k=0.03)
    f.round_cone(tuple(j['neck']), tuple(j['head'] - (j['head'] - j['neck']) * 0.3), 0.032, 0.03, k=0.02)
    # head: cranium, jaw, brow ridge, nose, cheeks, ears
    h = j['head']
    fwd = j.get('face_dir', np.array([0, -1.0, 0]))
    fwd = fwd / np.linalg.norm(fwd)
    side = np.cross(fwd, [0, 0, 1.0])
    f.ellipsoid(tuple(h), (0.052, 0.058, 0.064), k=0.0)
    f.ellipsoid(tuple(h + fwd * 0.026 - [0, 0, 0.036]), (0.04, 0.036, 0.034), k=0.025)          # jaw
    f.ellipsoid(tuple(h + fwd * 0.046 + [0, 0, 0.012]), (0.04, 0.014, 0.012), k=0.012)          # brow
    f.round_cone(tuple(h + fwd * 0.05 + [0, 0, 0.004]), tuple(h + fwd * 0.066 - [0, 0, 0.018]), 0.006, 0.01, k=0.008)  # nose
    for s in (1, -1):
        f.ellipsoid(tuple(h + fwd * 0.05 + side * 0.019 * s + [0, 0, 0.004]), (0.009, 0.007, 0.006), k=0.006, mode='sub')  # eye socket
        f.ellipsoid(tuple(h + fwd * 0.034 + side * 0.03 * s - [0, 0, 0.016]), (0.016, 0.014, 0.014), k=0.012)   # cheek
        f.ellipsoid(tuple(h + side * 0.053 * s), (0.008, 0.014, 0.019), k=0.008)                                # ear
    if beard:
        f.ellipsoid(tuple(h + fwd * 0.05 - [0, 0, 0.004]), (0.022, 0.006, 0.004), k=0.006)                     # moustache
    # limbs
    for s in 'LR':
        f.round_cone(tuple(j['shoulder.' + s]), tuple(j['elbow.' + s]), 0.034 * W, 0.027, k=0.02)
        f.round_cone(tuple(j['elbow.' + s]), tuple(j['wrist.' + s]), 0.027, 0.02, k=0.015)
        hand_dir = j['hand.' + s] - j['wrist.' + s]
        f.round_cone(tuple(j['wrist.' + s]), tuple(j['hand.' + s]), 0.019, 0.017, k=0.01)
        f.round_cone(tuple(j['hip.' + s]), tuple(j['knee.' + s]), 0.05 * W, 0.034, k=0.03)
        f.round_cone(tuple(j['knee.' + s]), tuple(j['ankle.' + s]), 0.034, 0.024, k=0.02)
        f.round_cone(tuple(j['ankle.' + s]), tuple(j['toe.' + s]), 0.025, 0.02, k=0.015)
    V, F = f.mesh()
    A, deg = neighbours(V, F)
    V = taubin(V, F, 4, A=A, deg=deg)
    N = vertex_normals(V, F)
    V = V + N * (0.0012 * fbm(V, 60.0, 2, seed))[:, None]                # cloth and skin irregularity
    ob = to_object(name, V, F)
    # material per vertex region: nearest segment
    segs = {
        'head': (j['neck'], j['head'] + [0, 0, 0.06]),
        'torso': (j['pelvis'], j['chest'] + [0, 0, 0.04]),
        'pelvis': (j['pelvis'] - [0, 0, 0.02], j['pelvis'] + [0, 0, 0.03]),
    }
    for s in 'LR':
        segs['upperarm.' + s] = (j['shoulder.' + s], j['elbow.' + s])
        segs['forearm.' + s] = (j['elbow.' + s], j['wrist.' + s])
        segs['hand.' + s] = (j['wrist.' + s], j['hand.' + s])
        segs['thigh.' + s] = (j['hip.' + s], j['knee.' + s])
        segs['shin.' + s] = (j['knee.' + s], j['ankle.' + s])
        segs['foot.' + s] = (j['ankle.' + s], j['toe.' + s])
    names = list(segs)
    D = np.stack([_seg_dist(V, *segs[n]) for n in names], axis=1)
    lab = np.array(names)[D.argmin(1)]
    keys = []
    for n in names:
        base = n.split('.')[0]
        keys.append(regions.get(base, 'skin'))
    mats = sorted(set(keys))
    for mk in mats:
        ob.data.materials.append(M[mk])
    vkey = np.array([regions.get(l.split('.')[0], 'skin') for l in lab])
    for p in ob.data.polygons:
        vs = list(p.vertices)
        k = max(set(vkey[vs]), key=list(vkey[vs]).count)
        p.material_index = mats.index(k)
        p.use_smooth = True
    ob['joints'] = {k: list(map(float, v)) for k, v in j.items() if k != 'face_dir'}
    # eyes
    bm = bmesh.new()
    for s in (1, -1):
        c = h + fwd * 0.047 + side * 0.019 * s + [0, 0, 0.004]
        m = bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=6, radius=0.0055)
        for v in m['verts']:
            v.co += Vector(c)
    eyes = bm_object(name + '_eyes', bm, M['eyes_h'], smooth=True)
    return ob, eyes


# --------------------------------------------------------------------------- poses
def seated_mahout(base):
    """Astride the neck: knees forward and out along the neck, shins down behind the ears."""
    b = np.array(base)
    J = dict(pelvis=b, chest=b + [0, -0.01, 0.15], neck=b + [0, -0.012, 0.25], head=b + [0, -0.02, 0.33],
             face_dir=np.array([0, -1.0, -0.15]))
    for s, x in (('L', 1), ('R', -1)):
        J['shoulder.' + s] = b + [0.105 * x, -0.005, 0.215]
        J['hip.' + s] = b + [0.06 * x, 0, 0.0]
        J['knee.' + s] = b + [0.17 * x, -0.13, -0.04]
        J['ankle.' + s] = b + [0.2 * x, -0.06, -0.21]
        J['toe.' + s] = b + [0.205 * x, -0.12, -0.23]
    # right hand raised forward with the goad, left resting on the knee
    J['elbow.R'] = b + [-0.15, -0.09, 0.12]
    J['wrist.R'] = b + [-0.14, -0.2, 0.16]
    J['hand.R'] = b + [-0.135, -0.23, 0.17]
    J['elbow.L'] = b + [0.14, -0.05, 0.08]
    J['wrist.L'] = b + [0.16, -0.12, 0.0]
    J['hand.L'] = b + [0.165, -0.14, -0.025]
    return J


def standing(base, facing=(0, -1, 0), arms='bow'):
    """Standing soldier; base is the floor point between the feet."""
    b = np.array(base)
    fw = np.array(facing, float)
    fw /= np.linalg.norm(fw)
    sd = np.cross(fw, [0, 0, 1.0])       # +x for a figure facing -y is... cross((0,-1,0),(0,0,1)) = (-1,0,0)
    sd = -sd                             # now +sd points to the figure's left
    def P(x, f, z):
        return b + sd * x + fw * f + np.array([0, 0, z])
    J = dict(pelvis=P(0, 0, 0.47), chest=P(0, 0.005, 0.62), neck=P(0, 0.008, 0.72), head=P(0, 0.012, 0.8), face_dir=fw.copy())
    for s, x in (('L', 1), ('R', -1)):
        J['shoulder.' + s] = P(0.105 * x, 0, 0.685)
        J['hip.' + s] = P(0.06 * x, 0, 0.45)
        J['knee.' + s] = P(0.065 * x, 0.01, 0.255)
        J['ankle.' + s] = P(0.065 * x, 0, 0.06)
        J['toe.' + s] = P(0.066 * x, 0.08, 0.02)
    if arms == 'bow':
        # bow arm straight out to the front-left, draw hand at the cheek
        J['elbow.L'] = P(0.13, 0.15, 0.7)
        J['wrist.L'] = P(0.12, 0.3, 0.71)
        J['hand.L'] = P(0.118, 0.33, 0.71)
        J['elbow.R'] = P(-0.19, 0.02, 0.7)
        J['wrist.R'] = P(-0.05, 0.08, 0.76)
        J['hand.R'] = P(-0.03, 0.09, 0.77)
    else:
        # spear held overhand, ready to thrust down; left hand on the howdah rail
        J['elbow.R'] = P(-0.17, -0.04, 0.82)
        J['wrist.R'] = P(-0.13, 0.08, 0.93)
        J['hand.R'] = P(-0.125, 0.1, 0.95)
        J['elbow.L'] = P(0.15, 0.08, 0.55)
        J['wrist.L'] = P(0.16, 0.2, 0.5)
        J['hand.L'] = P(0.16, 0.23, 0.49)
    return J, fw, sd


# --------------------------------------------------------------------------- worn and held gear
def turban(M, head, fwd):
    """Wrapped turban: a cloth band coiling up around the head, with a tail at the back."""
    h = np.array(head)
    pts, R = [], []
    turns = 3.2
    n = 90
    for i in range(n):
        t = i / (n - 1)
        a = 2 * math.pi * turns * t
        rr = 0.06 - 0.016 * t
        tilt = 0.012 * math.cos(a)
        pts.append(h + [rr * math.cos(a), rr * math.sin(a) * 1.08, 0.012 + 0.05 * t + tilt])
        R.append(0.018 - 0.004 * t)
    C, Rr = catmull(pts, R, n * 2)
    V, F = _tube_mesh(C, Rr, 10, cap_end=True)
    ob = to_object('turban', V, F)
    ob.data.materials.append(M['turban'])
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def helmet(M, head, name='helmet'):
    """Segmented iron helmet with a point, a brow band and a mail aventail at the back and sides."""
    h = np.array(head)
    bm = bmesh.new()
    prof = [(-0.008, 0.066), (0.01, 0.066), (0.03, 0.062), (0.05, 0.052), (0.068, 0.036), (0.082, 0.016), (0.1, 0.003)]
    lathe(bm, (h[0], h[1], h[2] + 0.0), prof, 20)
    ob = bm_object(name, bm, M['steel'], smooth=True)
    bm = bmesh.new()
    lathe(bm, (h[0], h[1], h[2] - 0.006), [(0, 0.069), (0.014, 0.069), (0.0141, 0.0)], 24)
    band = bm_object(name + '_band', bm, M['brass'], smooth=True)
    # aventail: a short skirt of mail from the rim, open at the face
    bm = bmesh.new()
    seg, rows = 24, 5
    vs = []
    for r in range(rows):
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring.append(bm.verts.new((h[0] + math.cos(a) * (0.066 + 0.004 * r), h[1] + math.sin(a) * (0.066 + 0.004 * r), h[2] - 0.006 - 0.014 * r)))
        vs.append(ring)
    for r in range(rows - 1):
        for k in range(seg):
            a = 2 * math.pi * k / seg
            if math.sin(a) < -0.55:       # leave the face (toward -y) open
                continue
            bm.faces.new((vs[r][k], vs[r][(k + 1) % seg], vs[r + 1][(k + 1) % seg], vs[r + 1][k]))
    mail = bm_object(name + '_mail', bm, M['mail'], smooth=True)
    sol = mail.modifiers.new('s', 'SOLIDIFY')
    sol.thickness = 0.003
    return [ob, band, mail]


def goad(M, hand, direction):
    """The mahout's ankus: a short staff with an iron hook and spike."""
    h = np.array(hand)
    d = np.array(direction, float)
    d /= np.linalg.norm(d)
    a, b = h - d * 0.12, h + d * 0.2
    shaft = rope('ankus_shaft', [a, (a + b) / 2, b], 0.007, M['dwood'], twist=False)
    hook = [b, b + d * 0.035, b + d * 0.05 + [0, 0, -0.02], b + d * 0.035 + [0, 0, -0.038], b + d * 0.015 + [0, 0, -0.03]]
    C, R = catmull(hook, [0.006, 0.005, 0.004, 0.003, 0.0015], 24)
    V, F = _tube_mesh(C, R, 8, cap_end=True)
    hk = to_object('ankus_hook', V, F)
    hk.data.materials.append(M['steel'])
    return [shaft, hk]


def bow(M, grip, fw, up=(0, 0, 1), half=0.26, draw=None):
    """A recurve composite bow held vertically at grip, with its string pulled back to draw."""
    g = np.array(grip)
    fw = np.array(fw, float)
    u = np.array(up, float)
    pts, R = [], []
    for t in np.linspace(-1, 1, 15):
        z = t * half
        bend = 0.05 * (1 - t * t) - 0.02 * max(0, abs(t) - 0.75) * 12 * (abs(t) - 0.75)  # curve, recurved tips
        pts.append(g + u * z + fw * bend)
        R.append(0.008 * (1 - 0.6 * abs(t)) + 0.002)
    C, Rr = catmull(pts, R, 40)
    V, F = _tube_mesh(C, Rr, 8, cap_end=True)
    lim = to_object('bow', V, F)
    lim.data.materials.append(M['bow'])
    tips = [pts[0], pts[-1]]
    nock = np.array(draw) if draw is not None else (tips[0] + tips[1]) / 2
    st = rope('bowstring', [tips[0], nock, tips[1]], 0.0012, M['rope'], twist=False)
    arrow = rope('arrow', [nock, nock + (g - nock) * 1.25], 0.0025, M['wood_h'], twist=False)
    return [lim, st, arrow]


def quiver(M, top, lean=(0.0, 0.25, -1.0)):
    t = np.array(top)
    d = np.array(lean, float)
    d /= np.linalg.norm(d)
    C = [t, t + d * 0.3]
    V, F = _tube_mesh(np.array(C), np.array([0.026, 0.022]), 12, cap_end=True)
    q = to_object('quiver', V, F)
    q.data.materials.append(M['leather'])
    objs = [q]
    rng = np.random.default_rng(3)
    for i in range(7):
        off = np.array([rng.uniform(-0.012, 0.012), rng.uniform(-0.012, 0.012), 0])
        a = t + off
        objs.append(rope(f'arrow_q{i}', [a, a - d * 0.06], 0.0022, M['wood_h'], twist=False))
        objs.append(rope(f'fletch_q{i}', [a - d * 0.005, a - d * 0.05], 0.0055, M['fletch'], twist=False))
    return objs


def spear(M, hand, d, length=0.75):
    h = np.array(hand)
    d = np.array(d, float)
    d /= np.linalg.norm(d)
    a, b = h - d * length * 0.35, h + d * length * 0.65
    shaft = rope('spear_shaft', [a, b], 0.0065, M['wood_h'], twist=False)
    C = [b, b + d * 0.04, b + d * 0.1]
    V, F = _tube_mesh(np.array(C), np.array([0.009, 0.014, 0.001]), 4, cap_end=True)
    blade = to_object('spear_blade', V, F)
    blade.data.materials.append(M['steel'])
    return [shaft, blade]


def shield(M, centre, normal, r=0.085, name='shield'):
    """Round hide shield, team-painted face, brass boss and rim studs, hung on the howdah wall."""
    c = Vector(centre)
    n = Vector(normal).normalized()
    q = n.to_track_quat('Z', 'Y')
    bm = bmesh.new()
    lathe(bm, (0, 0, 0), [(0.0, r), (0.006, r * 0.98), (0.014, r * 0.75), (0.02, r * 0.3), (0.022, 0.0)], 32)
    for v in bm.verts:
        v.co = q @ v.co + c
    face = bm_object(name, bm, M['team_paint'], smooth=True)
    bm = bmesh.new()
    lathe(bm, (0, 0, 0.018), [(0.0, 0.026), (0.012, 0.02), (0.022, 0.008), (0.026, 0.0)], 16)
    for k in range(12):
        a = 2 * math.pi * k / 12
        m = bmesh.ops.create_uvsphere(bm, u_segments=6, v_segments=4, radius=0.0045)
        for v in m['verts']:
            v.co += Vector((math.cos(a) * r * 0.9, math.sin(a) * r * 0.9, 0.006))
    for v in bm.verts:
        v.co = q @ v.co + c
    boss = bm_object(name + '_boss', bm, M['brass'], smooth=True)
    return [face, boss]


# --------------------------------------------------------------------------- assembly
def rider_mats(M):
    from . import materials as MT
    M = dict(M)
    M.update(
        skin_h=MT.plain('human_skin', (0.33, 0.2, 0.135), 0.55, 400, 0.05),
        eyes_h=MT.plain('human_eyes', (0.03, 0.02, 0.015), 0.2, 50, 0.0),
        dhoti=MT.plain('dhoti', (0.72, 0.66, 0.54), 0.9, 300, 0.2),
        vest=MT.plain('team_vest', MT.TEAM_PREVIEW, 0.85, 300, 0.25),
        turban=MT.plain('turban', (0.78, 0.55, 0.2), 0.85, 300, 0.25),
        bow=MT.plain('bow_horn', (0.25, 0.13, 0.06), 0.45, 200, 0.1),
        wood_h=MT.plain('shaft_wood', (0.5, 0.36, 0.2), 0.7, 300, 0.1),
        fletch=MT.plain('fletching', (0.75, 0.72, 0.65), 0.9, 100, 0.1),
        team_paint=MT.plain('team_paint', MT.TEAM_PREVIEW, 0.6, 80, 0.3),
        trousers=MT.plain('trousers', (0.3, 0.26, 0.2), 0.9, 300, 0.2),
        boots=MT.leather('boots', (0.12, 0.07, 0.04)),
    )
    return M


def build_riders(body_tree_obj, gear_out, M, soldiers=True):
    from .gear import bvh_of
    M = rider_mats(M)
    objs = {}
    t = bvh_of(body_tree_obj)[0]
    # mahout: seated on the neck behind the head
    y = -0.52
    top = t.ray_cast(Vector((0, y, 3)), Vector((0, 0, -1)))[0]
    base = (0, y, top.z + 0.055)
    J = seated_mahout(base)
    regions = dict(head='skin_h', torso='vest', pelvis='dhoti', upperarm='skin_h', forearm='skin_h', hand='skin_h',
                   thigh='dhoti', shin='skin_h', foot='skin_h')
    body, eyes = figure('mahout', J, M, regions, seed=1, beard=True)
    objs['mahout'] = [body, eyes, turban(M, J['head'], J['face_dir'])]
    objs['mahout'] += goad(M, J['hand.R'], (0.02, -0.55, -0.6))
    if soldiers:
        floor = gear_out['floor'] + 0.012
        hy = 0.02
        regions_s = dict(head='skin_h', torso='vest', pelvis='vest', upperarm='mail', forearm='skin_h', hand='skin_h',
                         thigh='vest', shin='boots', foot='boots')
        Ja, fw, sd = standing((0.11, hy - 0.14, floor), facing=(-0.35, -1, 0), arms='bow')
        a, ae = figure('archer', Ja, M, regions_s, seed=2)
        objs['archer'] = [a, ae] + helmet(M, Ja['head'] + [0, 0, 0.005], 'helmet_a')
        objs['archer'] += bow(M, Ja['hand.L'], fw, draw=Ja['hand.R'])
        objs['archer'] += quiver(M, Ja['chest'] - fw * 0.07 + sd * -0.05 + [0, 0, 0.08])
        Js, fw2, sd2 = standing((-0.11, hy + 0.15, floor), facing=(0.4, -1, 0), arms='spear')
        sp, se = figure('spearman', Js, M, regions_s, seed=3)
        objs['spearman'] = [sp, se] + helmet(M, Js['head'] + [0, 0, 0.005], 'helmet_s')
        objs['spearman'] += spear(M, Js['hand.R'], fw2 * 1.0 + np.array([0, 0, -0.55]))
    # shields hung on the howdah's outer walls
    fl = gear_out['floor']
    objs['shields'] = []
    for s in (1, -1):
        for k, yy in enumerate((-0.11, 0.13)):
            objs['shields'] += shield(M, (s * 0.305, 0.02 + yy, fl + 0.17), (s, 0, 0.1), name=f'shield_{s}_{k}')
    return objs
