"""Hanging cloth banners with real folds, a ragged weathered hem, thickness and iron brackets.
The cloth is the 'team_cloth' material so the game can recolour it per player."""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, chamfer_box, frame, grid, rnd, rod


def create_fabric_banner(buf: Buf, top_center, facing, w=0.16, h=0.42, folds=3.0, depth=0.02, bracket=True, tails=True,
                         wall_gap=0.05, trim=True):
    """A banner hanging from a rod held off the wall by two iron brackets.
    facing: outward wall normal (plan). top_center: point on the wall face at the rod height."""
    n = Vector((*facing, 0)).normalized()
    side = Vector((0, 0, 1)).cross(n)          # across the banner
    o = Vector(top_center) + n * wall_gap
    nu, nv = 10, 18
    V, F = grid(w, h, nu, nv)
    V[:, 0] -= w / 2
    u = V[:, 0] / (w / 2)
    t = -V[:, 2] / h                               # 0 top .. 1 bottom
    ph = rnd(0, math.tau)
    # vertical folds, deeper toward the bottom; the cloth hangs slightly away from the wall
    V[:, 1] = np.sin(u * folds * math.pi + ph) * depth * (0.35 + 0.65 * t) + t * 0.012
    # gathers at the rod: narrower at the top line
    V[:, 0] *= 1 - 0.06 * (1 - t) ** 4
    # swallowtail and a ragged hem
    if tails:
        notch = np.clip(1 - np.abs(u) * 2.2, 0, 1) * h * 0.16
        bottom = V[:, 2] < -h + 1e-6
        cut = (np.abs(u) < 0.5)
        V[:, 2] += np.where(t > 0.75, notch * ((t - 0.75) / 0.25), 0)
    rag = np.array([rnd(-0.01, 0.006) for _ in range(nu + 1)])
    for j in range(nv + 1):
        f = j / nv
        if f > 0.85:
            V[j * (nu + 1):(j + 1) * (nu + 1), 2] += rag * (f - 0.85) / 0.15
    # thickness: a second sheet behind, reversed
    back = V.copy()
    back[:, 1] -= 0.004
    Fb = [tuple(reversed(f)) for f in F]
    Vt = np.vstack([V, back])
    Ft = F + [tuple(i + len(V) for i in f) for f in Fb]
    # close the side edges and the hem so the cloth has visible thickness
    rows = nv + 1
    for j in range(nv):
        for i in (0, nu):
            a0, a1 = j * (nu + 1) + i, (j + 1) * (nu + 1) + i
            Ft.append((a0, a1, a1 + len(V), a0 + len(V)))
    for i in range(nu):
        a0, a1 = nv * (nu + 1) + i, nv * (nu + 1) + i + 1
        Ft.append((a0, a1, a1 + len(V), a0 + len(V)))
    M = Matrix(((side.x, -n.x, 0, 0), (side.y, -n.y, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    M.translation = o
    # 'wear' on the cloth = how far down it hangs (dirtier, faded hem)
    tt = np.concatenate([t, t])
    buf.add('team_cloth', (Vt, Ft), M, wear=np.clip((tt - 0.6) / 0.4, 0, 1), lc=np.stack([Vt[:, 2], Vt[:, 0], Vt[:, 1]], 1))
    if trim:
        for z0 in (-0.03, -h * 0.9):
            V2, F2 = chamfer_box(w * 0.96, 0.006, 0.022, 0.002)
            V2[:, 1] = np.sin((V2[:, 0] / (w / 2)) * folds * math.pi + ph) * depth * (0.35 + 0.65 * (-z0 / h)) + (-z0 / h) * 0.012 - 0.003
            V2[:, 2] += z0
            buf.add('trim', (V2, F2), M)
    # the rod and its brackets
    rod(buf, 'timber', o - side * (w / 2 + 0.035) + Vector((0, 0, 0.012)), o + side * (w / 2 + 0.035) + Vector((0, 0, 0.012)), 0.011, seg=8)
    for s in (-1, 1):
        V3, F3 = chamfer_box(0.012, 0.012, 0.03, 0.003)
        buf.add('iron', (V3, F3), Matrix.Translation(o + side * s * (w / 2 + 0.035) + Vector((0, 0, 0.012))))
    if bracket:
        for s in (-1, 1):
            a = Vector(top_center) + side * s * (w / 2 + 0.02) + Vector((0, 0, 0.02))
            b = o + side * s * (w / 2 + 0.02) + Vector((0, 0, 0.02))
            V3, F3 = chamfer_box((b - a).length + 0.02, 0.012, 0.02, 0.003)
            buf.add('iron', (V3, F3), frame((a + b) / 2, b - a))
            c = a - Vector((0, 0, 0.07))
            V3, F3 = chamfer_box((b - c).length, 0.01, 0.012, 0.003)
            buf.add('iron', (V3, F3), frame((b + c) / 2, b - c))
            V3, F3 = chamfer_box(0.01, 0.03, 0.03, 0.003)
            buf.add('iron', (V3, F3), Matrix.Translation(a - Vector((0, 0, 0.03))))
