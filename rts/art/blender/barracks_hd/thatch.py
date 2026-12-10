"""Layered straw thatch: curved, tapered straw bundles laid in overlapping courses, loose fibres
along the eaves and verges, and a bound ridge roll with crossed hazel spars."""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, R, chance, chamfer_box, cylinder, jitter, rnd, rod
from .timber import create_weathered_beam


def straw_bundle(L, r_butt, r_head, seg=6, bend=0.02, nseg=4):
    """A curved tapered bundle along local X from the head (x=0) to the butt (x=L)."""
    V = []
    for k in range(nseg + 1):
        f = k / nseg
        r = r_head + (r_butt - r_head) * f ** 0.7
        zc = math.sin(f * math.pi) * bend
        for i in range(seg):
            a = i / seg * math.tau
            V.append((f * L, math.cos(a) * r * 1.25, zc + math.sin(a) * r * 0.75))
    F = [(k * seg + i, k * seg + (i + 1) % seg, (k + 1) * seg + (i + 1) % seg, (k + 1) * seg + i) for k in range(nseg) for i in range(seg)]
    F.append(tuple(range(seg - 1, -1, -1)))
    F.append(tuple(range(nseg * seg, nseg * seg + seg)))
    V = np.array(V, float)
    # ragged butt end: straws of different lengths
    butt = V[:, 0] > L * 0.99
    from .core import rj
    V[butt, 0] += np.array([rj(-0.012, 0.012) for _ in range(butt.sum())])
    return V, F


def fibre(L, r=0.0025):
    V, F = cylinder(L, r, r * 0.4, seg=3, cap=False)
    return V, F


def create_layered_thatch(buf: Buf, cx, cy, w, d, z, h, over=0.08, gable_over=0.07, mat='thatch', course=0.062):
    half = d / 2 + over
    pitch = math.atan2(h, d / 2)
    run = half / math.cos(pitch)
    x0, x1 = cx - w / 2 - gable_over, cx + w / 2 + gable_over
    ridge_z = z + h
    z_eave = ridge_z - half * math.tan(pitch)
    for s in (-1, 1):
        t_dir = Vector((0, -s * math.cos(pitch), math.sin(pitch)))
        nrm = Vector((0, s * math.sin(pitch), math.cos(pitch)))
        eave = Vector((0, cy + s * half, z_eave))
        # a solid straw underlayer
        V, F = chamfer_box(x1 - x0 + 0.02, run, 0.09, 0.02)
        M = Matrix(((1, t_dir.x, nrm.x, 0), (0, t_dir.y, nrm.y, 0), (0, t_dir.z, nrm.z, 0), (0, 0, 0, 1)))
        M.translation = eave + t_dir * (run / 2) + nrm * 0.03 + Vector((cx, 0, 0))
        buf.add(mat, (V, F), M, wear=0.6)
        rows = int(run / course) + 1
        for r in range(rows):
            tb = r * course
            u = x0 - (r % 2) * 0.02
            while u < x1 - 0.005:
                rb = rnd(0.02, 0.03)
                L = rnd(0.16, 0.22)
                Vb, Fb = straw_bundle(L, rb, rb * 0.35, bend=rnd(0.008, 0.02))
                uc = u + rb
                u += rb * 2 * rnd(0.75, 0.9)
                # head up the slope, butt at the course line; rolled a little, splayed a little
                ang = rnd(-0.12, 0.12)
                ca, sa = math.cos(ang), math.sin(ang)
                lx = Vb[:, 0]
                tt = tb + L - lx + rnd(-0.008, 0.008)  # butt (x=L) at tb
                tt = np.minimum(tt, run - 0.01)
                uu = uc + Vb[:, 1] + (L - lx) * sa * 0.3
                lift = 0.07 + Vb[:, 2] + (lx / L) * 0.03 + rnd(0, 0.012)
                W = np.outer(np.clip(uu, x0 - 0.02, x1 + 0.02), (1, 0, 0)) + np.array(eave)[None, :] + np.outer(tt, t_dir) + np.outer(lift, nrm)
                wear = rnd(0.5, 1.0) if r > 1 else rnd(0.0, 0.5)
                buf.add(mat, (W, Fb), None, wear=wear, lc=Vb)
        # loose straws hanging out of the eave, ragged
        u = x0
        while u < x1:
            u += rnd(0.006, 0.014)
            L = rnd(0.03, 0.08)
            Vf, Ff = fibre(L)
            a = eave + Vector((u, 0, 0)) + nrm * rnd(0.03, 0.09) + t_dir * rnd(0.0, 0.04)
            dirv = (-t_dir * rnd(0.7, 1.0) + nrm * rnd(-0.4, 0.1) + Vector((rnd(-0.3, 0.3), 0, 0))).normalized()
            from .core import frame
            buf.add('straw', (Vf, Ff), frame(a, dirv), wear=rnd(0, 0.6))
        # verges: bundles turned along the gable edges
        for xe, sx in ((x0, -1), (x1, 1)):
            for k in range(int(run / 0.07)):
                tb = k * 0.07
                Vb, Fb = straw_bundle(0.1, 0.03, 0.015, bend=0.01)
                c = eave + Vector((xe + sx * 0.0, 0, 0)) + t_dir * (tb + 0.04) + nrm * 0.045
                from .core import frame
                buf.add(mat, (Vb, Fb), frame(c, Vector((-sx, 0, 0)) + nrm * 0.3, up=tuple(nrm)), wear=0.7, lc=Vb)
            for k in range(40):
                Vf, Ff = fibre(rnd(0.03, 0.06))
                a = eave + Vector((xe, 0, 0)) + t_dir * rnd(0, run) + nrm * rnd(0.02, 0.05)
                buf.add('straw', (Vf, Ff), frame(a, Vector((sx, 0, -0.5)) + Vector((0, rnd(-0.3, 0.3), 0))), wear=0.4)
        # timber under the eave: a wall plate and rafter feet
        create_weathered_beam(buf, eave + Vector((x0 + 0.02, 0, 0)) - nrm * 0.03 + t_dir * 0.06, eave + Vector((x1 - 0.02, 0, 0)) - nrm * 0.03 + t_dir * 0.06,
                              0.045, 0.045, 'timber', up=tuple(nrm))
    # ridge roll, bound with rope, with crossed hazel spars pegging it down
    from .core import frame
    rod(buf, mat, (x0 - 0.03, cy, ridge_z + 0.02), (x1 + 0.03, cy, ridge_z + 0.02), 0.055, 0.055, seg=10, wear=0.8)
    xx = x0
    while xx < x1:
        for s in (-1, 1):
            a = Vector((xx, cy - 0.07, ridge_z - 0.03))
            b = Vector((xx + 0.09 * s, cy + 0.07, ridge_z - 0.03))
            if s < 0:
                a.x += 0.09
            rod(buf, 'hazel', a + Vector((0, 0, 0.075)), b + Vector((0, 0, 0.075)), 0.006, seg=5)
        xx += 0.09
    for x in np.linspace(x0, x1, 6):
        rod(buf, 'rope', (x - 0.008, cy, ridge_z + 0.02), (x + 0.008, cy, ridge_z + 0.02), 0.06, seg=10)
    return dict(ridge_z=ridge_z, eave_z=z_eave, x0=x0, x1=x1, half=half)
