"""Military props: weapon racks, spears, swords, axes, shields, practice posts, straw dummies,
crates, barrels, chests, rope coils and an archery butt."""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, R, chamfer_box, chance, cylinder, frame, ico, jitter, rnd, rod, rot, warp
from .timber import create_weathered_beam, iron_strap
from .structures import plank_run


def spear(buf, foot, top, r=0.011, head=0.11):
    foot, top = Vector(foot), Vector(top)
    d = (top - foot).normalized()
    rod(buf, 'shaft', foot, top, r, r * 0.9, seg=6, wear=0.0)
    # leaf-shaped iron head with a socket
    rod(buf, 'iron', top - d * 0.03, top + d * 0.01, r * 1.4, r * 1.2, seg=6)
    V, F = ico(1.0, seg=4, rings=3)
    V = V * np.array([head * 0.5, 0.028, 0.006])
    V[:, 0] += head * 0.5
    buf.add('steel', (V, F), frame(top, d))


def sword(buf, base, d, L=0.34):
    base, d = Vector(base), Vector(d).normalized()
    V, F = chamfer_box(L, 0.032, 0.006, 0.002)
    V[:, 1] *= np.interp(V[:, 0], [-L / 2, L / 2 - 0.05, L / 2], [1, 0.85, 0.1])
    V[:, 0] += L / 2 + 0.07
    buf.add('steel', (V, F), frame(base, d))
    rod(buf, 'leather', base, base + d * 0.07, 0.011, seg=6)
    V, F = chamfer_box(0.012, 0.1, 0.014, 0.003)
    V[:, 0] += 0.072
    buf.add('iron', (V, F), frame(base, d))
    V, F = ico(0.018, 6, 4)
    buf.add('iron', (V, F), frame(base - d * 0.01, d))


def axe(buf, base, d, L=0.42):
    base, d = Vector(base), Vector(d).normalized()
    rod(buf, 'shaft', base, base + d * L, 0.011, 0.012, seg=6)
    V, F = chamfer_box(0.1, 0.012, 0.07, 0.003)
    V[:, 2] *= np.interp(V[:, 0], [-0.05, 0.05], [0.4, 1.2])
    V[:, 0] += 0.05
    M = frame(base + d * (L - 0.05), d.cross(Vector((0, 0, 1))) if abs(d.z) < 0.9 else Vector((1, 0, 0)), up=tuple(d))
    buf.add('steel', (V, F), M)


def round_shield(buf, c, normal, r=0.13, team=True, up=(0, 0, 1)):
    """Planked round shield: team-painted face, iron rim and boss, a crack or two."""
    c, n = Vector(c), Vector(normal).normalized()
    M = frame(c, n, up=up)  # local X out of the face
    seg = 18
    V, F = cylinder(0.016, r, r, seg=seg)
    buf.add('team_cloth' if team else 'planks', (V, F), M @ Matrix.Translation((-0.008, 0, 0)), lc=V[:, [1, 2, 0]])
    V, F = cylinder(0.022, r + 0.008, r + 0.008, seg=seg, cap=False)
    V2, F2 = cylinder(0.022, r - 0.004, r - 0.004, seg=seg, cap=False)
    # rim as a thin band: outer + inner + caps
    Vb = np.vstack([V, V2])
    Fb = [f for f in F] + [tuple(reversed([i + len(V) for i in f])) for f in F2]
    for i in range(seg):
        j = (i + 1) % seg
        Fb.append((i, j, len(V) + j, len(V) + i))
        Fb.append((seg + j, seg + i, len(V) + seg + i, len(V) + seg + j))
    buf.add('iron', (Vb, Fb), M @ Matrix.Translation((-0.011, 0, 0)))
    V, F = ico(r * 0.24, seg=8, rings=4, squash=1.0)
    V[:, 2] *= 1.0
    V = V[:, [2, 0, 1]] * np.array([0.6, 1, 1])
    buf.add('iron', (V, F), M @ Matrix.Translation((0.008, 0, 0)))
    for a in range(4):  # rivets
        ang = a / 4 * math.tau + 0.4
        V, F = ico(0.007, 5, 3)
        buf.add('iron', (V, F), M @ Matrix.Translation((0.009, math.cos(ang) * r * 0.62, math.sin(ang) * r * 0.62)))


def kite_shield(buf, c, normal, h=0.32, w=0.19, team=True):
    c, n = Vector(c), Vector(normal).normalized()
    M = frame(c, n)
    pts = []
    for k in range(13):
        t = k / 12 * math.pi
        pts.append((math.cos(t) * w / 2, math.sin(t) * h * 0.22 + h * 0.18))
    pts.append((0, -h * 0.62))
    pts = pts[::-1]
    V = []
    for x0 in (-0.008, 0.008):
        for (y, z) in pts:
            V.append((x0 + (-(y / (w / 2)) ** 2 * 0.012 if x0 > 0 else 0), y, z))
    n_ = len(pts)
    F = [tuple(range(n_ - 1, -1, -1)), tuple(range(n_, 2 * n_))]
    for i in range(n_):
        j = (i + 1) % n_
        F.append((i, j, n_ + j, n_ + i))
    V = np.array(V, float)
    buf.add('team_cloth' if team else 'planks', (V, F), M, lc=V[:, [2, 1, 0]])
    V2, F2 = ico(0.025, 8, 4)
    V2 = V2[:, [2, 0, 1]] * np.array([0.5, 1, 1]) + np.array([0.012, 0, h * 0.08])
    buf.add('iron', (V2, F2), M)


def weapon_rack(buf, c, yaw=0.0, w=0.62, spears=5, swords=2, shields=1):
    """A free-standing rack: two trestle ends, a top bar with notches and a foot rail; spears and
    a pair of swords stood in it, a shield leaning on the end."""
    c = Vector(c)
    ux = Vector((math.cos(yaw), math.sin(yaw), 0))
    uy = Vector((-ux.y, ux.x, 0))
    for s in (-1, 1):
        e = c + ux * s * w / 2
        for k in (-1, 1):
            create_weathered_beam(buf, e + uy * k * 0.13, e + Vector((0, 0, 0.52)), 0.04, 0.04, 'timber', wear=0.3)
    create_weathered_beam(buf, c - ux * (w / 2 + 0.04) + Vector((0, 0, 0.5)), c + ux * (w / 2 + 0.04) + Vector((0, 0, 0.5)), 0.045, 0.04, 'timber', pegs=(0.1, 0.9))
    create_weathered_beam(buf, c - ux * w / 2 + uy * 0.1 + Vector((0, 0, 0.08)), c + ux * w / 2 + uy * 0.1 + Vector((0, 0, 0.08)), 0.04, 0.04, 'timber')
    for i in range(spears):
        f = (i + 0.5) / spears - 0.5
        foot = c + ux * f * w * 0.85 + uy * 0.1 + Vector((0, 0, 0.02))
        top = c + ux * (f * w * 0.85 + rnd(-0.02, 0.02)) - uy * 0.06 + Vector((0, 0, 1.0 + rnd(-0.05, 0.05)))
        spear(buf, foot, top)
    for i in range(swords):
        f = 0.38 - i * 0.12
        sword(buf, c + ux * f * w - uy * 0.02 + Vector((0, 0, 0.52)), Vector((0, 0, -1)) + uy * 0.15)
    for i in range(shields):
        round_shield(buf, c + ux * (w / 2 + 0.06) + Vector((0, 0, 0.16)), ux * 1.0 + Vector((0, 0, 0.35)), r=0.13)


def straw_dummy(buf, c, yaw=0.0, h=0.62):
    """A quintain-style dummy: post, crossbar arms, sacking body stuffed with straw, a helm, a
    team rag, rope lashings."""
    c = Vector(c)
    create_weathered_beam(buf, c - Vector((0, 0, 0.02)), c + Vector((0, 0, h * 0.95)), 0.05, 0.05, 'timber', wear=0.4)
    ux = Vector((math.cos(yaw), math.sin(yaw), 0))
    create_weathered_beam(buf, c - ux * 0.22 + Vector((0, 0, h * 0.72)), c + ux * 0.22 + Vector((0, 0, h * 0.74)), 0.035, 0.035, 'timber')
    V, F = ico(1.0, 10, 7)
    V = V * np.array([0.1, 0.085, 0.17])
    V = jitter(V, (0.008, 0.008, 0.01))
    buf.add('sacking', (V, F), Matrix.Translation(c + Vector((0, 0, h * 0.62))), smooth=True)
    V, F = ico(0.07, 8, 6)
    V = jitter(V, (0.005, 0.005, 0.005))
    buf.add('sacking', (V, F), Matrix.Translation(c + Vector((0, 0, h * 0.86 + 0.05))))
    V, F = ico(0.078, 10, 6)
    V = V[V[:, 2] >= -0.001] if False else V
    V[:, 2] = np.maximum(V[:, 2], -0.005)
    buf.add('iron', (V, F), Matrix.Translation(c + Vector((0, 0, h * 0.86 + 0.07))))
    for z in (h * 0.52, h * 0.72):
        rod(buf, 'rope', c + Vector((0, 0, z - 0.008)), c + Vector((0, 0, z + 0.008)), 0.098, seg=10)
    for k in range(14):  # straw poking out
        a = rnd(0, math.tau)
        p = c + Vector((math.cos(a) * 0.08, math.sin(a) * 0.07, h * rnd(0.48, 0.78)))
        V, F = cylinder(rnd(0.03, 0.06), 0.003, 0.001, seg=3, cap=False)
        buf.add('straw', (V, F), frame(p, Vector((math.cos(a), math.sin(a), rnd(-0.5, 0.5)))))
    V, F = chamfer_box(0.04, 0.17, 0.12, 0.005)
    buf.add('team_cloth', (V, F), Matrix.Translation(c + Vector((0, 0, h * 0.62))) @ Matrix.Rotation(yaw + 1.2, 4, 'Z') @ Matrix.Translation((0.085, 0, 0)))


def pell(buf, c, h=0.55):
    """A thick practice post, hacked about."""
    c = Vector(c)
    V, F = cylinder(h, 0.06, 0.055, seg=10)
    V = warp(V, bend=0.01)
    for k in range(5):
        from .core import RJ
        V[RJ.randrange(len(V))] *= 0.9
    buf.add('timber', (V, F), frame(c - Vector((0, 0, 0.02)), (0, 0, 1)), wear=np.clip(1 - V[:, 0] / 0.2, 0, 1) * 0.8)
    for k in range(4):  # cut notches as lighter wood
        z = rnd(0.2, 0.5)
        a = rnd(0, math.tau)
        V, F = chamfer_box(0.04, 0.004, 0.012, 0.001)
        buf.add('planks', (V, F), Matrix.Translation(c + Vector((math.cos(a) * 0.058, math.sin(a) * 0.058, z))) @ Matrix.Rotation(a + math.pi / 2, 4, 'Z') @ Matrix.Rotation(rnd(-0.4, 0.4), 4, 'Y'))


def crate(buf, c, s=0.2, yaw=0.0, h=None, lid=True, spears_in=False):
    c = Vector(c)
    h = h or s * 0.85
    M = Matrix.Translation(c) @ Matrix.Rotation(yaw, 4, 'Z')
    for side in range(4):
        ang = side * math.pi / 2
        R2 = Matrix.Rotation(ang, 4, 'Z')
        for k in range(3):
            V, F = chamfer_box(s - 0.004, 0.016, h / 3 - 0.006, 0.003)
            V = jitter(V, (0.001, 0.001, 0.001))
            V += np.array([0, s / 2 - 0.008, h / 6 + k * h / 3])
            buf.add('crate', (V, F), M @ R2)
        for e in (-1, 1):
            V, F = chamfer_box(0.025, 0.02, h, 0.004)
            V += np.array([e * (s / 2 - 0.012), s / 2 - 0.002, h / 2])
            buf.add('timber', (V, F), M @ R2)
    if lid:
        for k in range(3):
            V, F = chamfer_box(s / 3 - 0.006, s, 0.016, 0.003)
            V += np.array([-s / 3 + k * s / 3, 0, h + 0.008])
            buf.add('crate', (V, F), M)
    else:
        V, F = chamfer_box(s - 0.02, s - 0.02, 0.01, 0.002)
        V += np.array([0, 0, h - 0.05])
        buf.add('straw', (V, F), M)


def barrel(buf, c, r=0.1, h=0.27, lying=False, yaw=0.0, staves=14):
    """Staves bulging at the middle, iron hoops, a lid of planks."""
    c = Vector(c)
    M = Matrix.Translation(c) @ Matrix.Rotation(yaw, 4, 'Z')
    if lying:
        M = M @ Matrix.Translation((0, 0, r)) @ Matrix.Rotation(math.pi / 2, 4, 'Y') @ Matrix.Translation((0, 0, -h / 2))
    for i in range(staves):
        a = i / staves * math.tau
        V, F = chamfer_box(h, 2 * math.pi * r / staves - 0.002, 0.014, 0.003)
        x = V[:, 0] / h
        bul = 1 + 0.14 * (1 - (2 * x) ** 2)
        V = V[:, [1, 2, 0]]
        V[:, 1] += r
        V[:, 1] *= bul
        V[:, 0] *= bul
        V[:, 2] += h / 2
        Rz = np.array(Matrix.Rotation(a, 3, 'Z'))
        V = V @ Rz.T
        buf.add('barrel', (V, F), M, lc=np.stack([V[:, 2], V[:, 0], V[:, 1]], 1), wear=np.clip(1 - V[:, 2] / 0.08, 0, 1) * 0.6)
    for z in (0.04, h * 0.3, h * 0.7, h - 0.04):
        x = z / h - 0.5
        rr = r * (1 + 0.14 * (1 - (2 * x) ** 2)) + 0.008
        V, F = cylinder(0.018, rr, rr, seg=staves * 2, cap=False)
        V2, F2 = cylinder(0.018, rr - 0.006, rr - 0.006, seg=staves * 2, cap=False)
        buf.add('iron', (V, F), M @ Matrix.Translation((0, 0, z - 0.009)) @ Matrix.Rotation(-math.pi / 2, 4, 'Y'))
    V, F = cylinder(0.012, r * 0.98, r * 0.98, seg=staves)
    buf.add('planks', (V, F), M @ Matrix.Translation((0, 0, h - 0.025)) @ Matrix.Rotation(-math.pi / 2, 4, 'Y'))


def chest(buf, c, yaw=0.0, w=0.3, d=0.18, h=0.16):
    c = Vector(c)
    M = Matrix.Translation(c) @ Matrix.Rotation(yaw, 4, 'Z')
    V, F = chamfer_box(w, d, h, 0.008)
    V = jitter(V, (0.001, 0.001, 0.001))
    V += np.array([0, 0, h / 2])
    buf.add('crate', (V, F), M)
    # curved lid
    seg = 8
    Vl = []
    for x in (-w / 2, w / 2):
        for i in range(seg + 1):
            a = i / seg * math.pi
            Vl.append((x, math.cos(a) * d / 2, h + math.sin(a) * d * 0.28))
    Vl = np.array(Vl)
    F = [(i, i + 1, seg + 2 + i, seg + 1 + i) for i in range(seg)]
    F.append(tuple(range(seg, -1, -1)))
    F.append(tuple(range(seg + 1, 2 * seg + 2)))
    buf.add('crate', (Vl, F), M)
    for x in (-w * 0.32, 0, w * 0.32):
        Vb = []
        for xx in (x - 0.012, x + 0.012):
            for i in range(seg + 1):
                a = i / seg * math.pi
                Vb.append((xx, math.cos(a) * (d / 2 + 0.004), h + math.sin(a) * (d * 0.28 + 0.004)))
        Vb.append((x - 0.012, d / 2 + 0.004, 0.0))
        Vb.append((x + 0.012, d / 2 + 0.004, 0.0))
        Vb = np.array(Vb)
        Fb = [(i, i + 1, seg + 2 + i, seg + 1 + i) for i in range(seg)]
        Fb.append((0, seg + 1, 2 * seg + 3, 2 * seg + 2))
        buf.add('iron', (Vb, Fb), M)
    V, F = chamfer_box(0.03, 0.01, 0.04, 0.003)
    V += np.array([0, d / 2 + 0.006, h - 0.01])
    buf.add('iron', (V, F), M)


def rope_coil(buf, c, r=0.08, turns=4):
    c = Vector(c)
    for t in range(turns):
        rr = r - t * 0.006
        z = 0.012 + t * 0.017
        n = 14
        for i in range(n):
            a0, a1 = i / n * math.tau, (i + 1) / n * math.tau
            p0 = c + Vector((math.cos(a0) * rr, math.sin(a0) * rr, z))
            p1 = c + Vector((math.cos(a1) * rr, math.sin(a1) * rr, z))
            rod(buf, 'rope', p0, p1 + (p1 - p0) * 0.05, 0.01, seg=6)
    rod(buf, 'rope', c + Vector((r, 0, 0.07)), c + Vector((r + 0.1, 0.05, 0.01)), 0.009, seg=6)


def archery_butt(buf, c, facing, r=0.16):
    """A straw target on a tripod stand."""
    c, n = Vector(c), Vector((*facing, 0)).normalized()
    up = Vector((0, 0, 1))
    side = up.cross(n)
    ctr = c + Vector((0, 0, 0.36)) + n * 0.02
    for s in (-1, 1):
        create_weathered_beam(buf, c + side * s * 0.15 + n * 0.08, ctr + side * s * 0.05 + Vector((0, 0, 0.18)) - n * 0.03, 0.035, 0.035, 'timber', wear=0.4)
    create_weathered_beam(buf, c - n * 0.25, ctr - n * 0.05 + Vector((0, 0, 0.12)), 0.035, 0.035, 'timber')
    M = frame(ctr, n + Vector((0, 0, 0.18)))
    V, F = cylinder(0.08, r, r * 0.95, seg=20)
    buf.add('thatch', (V, F), M @ Matrix.Translation((-0.04, 0, 0)), lc=V[:, [1, 0, 2]], wear=0.3)
    for k, (rr, mat) in enumerate(((r * 0.78, 'canvas'), (r * 0.52, 'team_cloth'), (r * 0.25, 'canvas'))):
        V, F = cylinder(0.004, rr, rr, seg=18)
        buf.add(mat, (V, F), M @ Matrix.Translation((0.04 + k * 0.002, 0, 0)))
    for k in range(3):  # arrows stuck in it
        p = ctr + side * rnd(-0.08, 0.08) + Vector((0, 0, rnd(-0.08, 0.08)))
        d = -(n + side * rnd(-0.15, 0.15) + Vector((0, 0, rnd(-0.1, 0.05)))).normalized()
        rod(buf, 'shaft', p - d * 0.03, p - d * 0.3, 0.004, seg=4)
        V, F = chamfer_box(0.05, 0.002, 0.02, 0.0005)
        buf.add('canvas', (V, F), frame(p - d * 0.27, -d))


def leaning_spears(buf, base, wall_n, n=3, spread=0.12):
    base = Vector(base)
    wn = Vector((*wall_n, 0)).normalized()
    side = Vector((-wn.y, wn.x, 0))
    for i in range(n):
        f = (i - (n - 1) / 2) * spread / max(1, n - 1)
        foot = base + side * f + wn * 0.22
        top = base + side * (f + rnd(-0.03, 0.03)) + wn * 0.03 + Vector((0, 0, 0.95 + rnd(-0.05, 0.05)))
        spear(buf, foot, top)
