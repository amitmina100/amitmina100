"""Rubble and dressed-stone masonry from individually modelled stones.

create_masonry_wall() lays stones in staggered courses over a continuous mortar backing wall
that sits a little behind the stone faces, so the joints read as recessed mortar and never show
the inside of the model. Openings (doors, windows) cut holes in the backing and get jamb stones,
a lintel and a sill. Corner quoins alternate long and short so walls lock together.
"""
import math

import numpy as np
from mathutils import Vector

from .core import Buf, chamfer_box, chance, frame, jitter, rnd


def create_irregular_stone(L, H, D, rough=1.0, chip=0.25):
    """One stone: a chamfered box with uneven corners, a bulging face and the odd knocked-off
    corner. Local X along the wall, Y out of the wall (face at +D/2), Z up."""
    b = min(L, H, D) * rnd(0.1, 0.18)
    V, F = chamfer_box(L, D, H, b)
    V = jitter(V, (0.014 * rough * L / 0.15, 0.012 * rough, 0.012 * rough * H / 0.09))
    # a gently domed face
    front = V[:, 1] > 0
    V[front, 1] += (1 - (V[front, 0] / (L / 2)) ** 2).clip(0) * D * rnd(0.04, 0.12)
    if chance(chip):  # a broken corner
        c = np.argmax(V[:, 0] * rnd(-1, 1) + V[:, 2] * rnd(-1, 1) + V[:, 1])
        V[c] -= np.sign(V[c]) * np.array([L * 0.12, D * 0.15, H * 0.15])
    return V, F


def _overlaps(u0, u1, z0, z1, holes, pad=0.004):
    for (a0, a1, b0, b1) in holes:
        if u1 > a0 - pad and u0 < a1 + pad and z1 > b0 - pad and z0 < b1 + pad:
            return True
    return False


def backing_pieces(L, z0, z1, holes):
    """Rectangles covering [0,L] x [z0,z1] minus the holes (each hole a (u0,u1,z0,z1))."""
    cuts = sorted({0.0, L, *[h[0] for h in holes], *[h[1] for h in holes]})
    out = []
    for a, b in zip(cuts, cuts[1:]):
        if b - a < 1e-4:
            continue
        mid = (a + b) / 2
        spans = [(z0, z1)]
        for (h0, h1, hz0, hz1) in holes:
            if h0 <= mid <= h1:
                nxt = []
                for s0, s1 in spans:
                    if hz1 <= s0 or hz0 >= s1:
                        nxt.append((s0, s1))
                        continue
                    if hz0 > s0:
                        nxt.append((s0, hz0))
                    if hz1 < s1:
                        nxt.append((hz1, s1))
                spans = nxt
        out += [(a, b, s0, s1) for s0, s1 in spans if s1 - s0 > 1e-4]
    return out


def create_masonry_wall(buf: Buf, a, b, z0, z1, thick=0.2, faces=('out',), holes=(), course=(0.07, 0.105),
                        length=(0.1, 0.22), stone='stone', mortar='mortar', quoins=(True, True), quoin_mat=None,
                        cap=False, wear_low=0.28, rough=1.0, out_dir=None):
    """A wall from plan point a to b between heights z0 and z1. 'out' is the side to the right of
    a->b (or out_dir). holes: (u0, u1, zb, zt) openings measured along the wall from a."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    d = b - a
    L = d.length
    ux = d.normalized()
    nrm = Vector((ux.y, -ux.x, 0)) if out_dir is None else Vector((*out_dir, 0)).normalized()
    M = frame(a, ux)          # local X along the wall, local Y to the left, Z up
    side = 1 if nrm.dot(M.col[1].xyz) > 0 else -1
    # mortar backing, recessed behind the stone faces
    t_back = thick - 0.035
    for (p0, p1, q0, q1) in backing_pieces(L, z0, z1, holes):
        V, F = chamfer_box(p1 - p0, t_back, q1 - q0, 0.004)
        V += np.array([(p0 + p1) / 2, 0, (q0 + q1) / 2])
        buf.add(mortar, (V, F), M, wear=np.clip(1 - ((V[:, 2]) - z0) / 0.5, 0, 1) * 0.6)
    skip = [(h0 - 0.125, h1 + 0.125, hz0 - (0.05 if hz0 > z0 + 0.02 else 0), hz1 + 0.115) for (h0, h1, hz0, hz1) in holes]
    for face in faces:
        s = side if face == 'out' else -side
        z = z0
        row = 0
        while z < z1 - 0.02:
            h = min(rnd(*course), z1 - z)
            if z1 - (z + h) < course[0] * 0.6:
                h = z1 - z
            u = -rnd(0, length[0]) if row % 2 else 0.0
            col = 0
            while u < L - 0.005:
                sl = rnd(*length)
                if u + sl > L - length[0] * 0.5:
                    sl = L - u
                u0, u1 = max(u, 0), min(u + sl, L)
                gap = 0.009
                if u1 - u0 > 0.03 and not _overlaps(u0, u1, z, z + h, skip):
                    # quoins at the wall ends are bigger, dressed and alternate long and short
                    is_q = (u0 < 1e-3 and quoins[0]) or (u1 > L - 1e-3 and quoins[1])
                    if is_q:
                        ql = 0.24 if row % 2 == 0 else 0.13
                        if u0 < 1e-3:
                            u1 = min(L, max(u1, ql))
                        else:
                            u0 = max(0, min(u0, L - ql))
                    sh = h - gap
                    dep = rnd(0.07, 0.11) if not is_q else 0.12
                    V, F = create_irregular_stone(u1 - u0 - gap, sh, dep, rough=0.55 if is_q else rough, chip=0.1 if is_q else 0.3)
                    if s < 0:
                        V[:, 1] *= -1
                        F = [tuple(reversed(f)) for f in F]
                    y = s * (thick / 2 - dep / 2 + rnd(0.004, 0.016))
                    V += np.array([(u0 + u1) / 2 + rnd(-0.003, 0.003), y, z + h / 2 + rnd(-0.002, 0.002)])
                    zz = V[:, 2]
                    w = np.clip(1 - (zz - z0) / wear_low, 0, 1) if wear_low else np.zeros(len(V))
                    buf.add(quoin_mat if (is_q and quoin_mat) else stone, (V, F), M, wear=w)
                u += sl
                col += 1
            z += h
            row += 1
    # stones around openings: jambs, a lintel and a sill
    for (h0, h1, hz0, hz1) in holes:
        lt = 0.11
        V, F = create_irregular_stone(h1 - h0 + 0.16, lt, thick + 0.01, rough=0.5, chip=0.1)
        V += np.array([(h0 + h1) / 2, 0, hz1 + lt / 2])
        buf.add(quoin_mat or stone, (V, F), M, wear=0.1)
        if hz0 > z0 + 0.02:
            V, F = create_irregular_stone(h1 - h0 + 0.08, 0.045, thick + 0.05, rough=0.4, chip=0.0)
            V += np.array([(h0 + h1) / 2, side * 0.02, hz0 - 0.02])
            buf.add(quoin_mat or stone, (V, F), M, wear=0.2)
        z = hz0
        k = 0
        while z < hz1 - 0.02:
            h = min(rnd(0.09, 0.13), hz1 - z)
            for uu, sgn in ((h0, -1), (h1, 1)):
                w = 0.12 if k % 2 else 0.08
                V, F = create_irregular_stone(w, h - 0.009, thick + 0.004, rough=0.5, chip=0.1)
                V += np.array([uu + sgn * w / 2, 0, z + h / 2])
                buf.add(quoin_mat or stone, (V, F), M, wear=0.15)
            z += h
            k += 1
    if cap:
        # a coping of rough stones set on edge, two across, mossy
        for side_off in (-thick / 4, thick / 4):
            u = rnd(0, 0.05)
            while u < L - 0.01:
                sl = min(rnd(0.07, 0.14), L - u)
                hh = rnd(0.045, 0.075)
                V, F = create_irregular_stone(sl - 0.012, hh, thick / 2 - 0.01, rough=1.3, chip=0.45)
                V += np.array([u + sl / 2, side_off + rnd(-0.008, 0.008), z1 + hh / 2 - 0.004])
                buf.add(stone, (V, F), M, wear=rnd(0.2, 0.9))
                u += sl
    return M
