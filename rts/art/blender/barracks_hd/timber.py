"""Timber: weathered beams, pegged joints, box-framed walls with plaster infill, brackets."""
import math

import numpy as np
from mathutils import Vector

from .core import Buf, beam_between, chamfer_box, chance, cylinder, frame, jitter, rnd, rod, warp


def create_weathered_beam(buf: Buf, a, b, w, h=None, mat='timber', pegs=(), rough=1.0, wear=0.0, up=(0, 0, 1), ext=0.0):
    """A squared beam a->b with irregular faces, chamfers, a slight bow and twist; pegs: list of
    fractions along the beam where an oak peg head shows on the front face."""
    beam_between(buf, mat, a, b, w, h, bevel=min(w, h or w) * 0.12, rough=rough, wear=wear, up=up, ext=ext)
    a, b = Vector(a), Vector(b)
    M = frame(a, b - a, up)
    for f in pegs:
        p = a + (b - a) * f
        n = M.col[1].xyz
        V, F = cylinder(0.018, 0.009, 0.008, seg=6)
        buf.add('peg', (V, F), frame(p + n * ((h or w) * 0.5 - 0.004), n), wear=wear)


def iron_strap(buf, a, b, w=0.025, t=0.006, up=(0, 0, 1), nails=3):
    a, b = Vector(a), Vector(b)
    V, F = chamfer_box((b - a).length, t, w, 0.002)
    M = frame((a + b) / 2, b - a, up)
    buf.add('iron', (V, F), M)
    for i in range(nails):
        f = (i + 0.5) / nails
        p = a + (b - a) * f
        V, F = chamfer_box(0.01, t * 1.8, 0.01, 0.003)
        buf.add('iron', (V, F), frame(p, b - a, up))


def create_timber_frame(buf: Buf, a, b, z0, z1, out, t=0.075, stud=0.3, rail=0.48, windows=(), braces=True,
                        plaster='plaster', timber='timber', ends=(True, True), sill=True, glow=()):
    """A box-framed wall from plan point a to b: sill beam, wall plate, corner posts, studs,
    a mid rail and down-braces, with recessed plaster panels between. `out` is the outward normal.
    windows: list of (u_centre, width, z_bottom, z_top) - real openings with a frame, sill, shutters
    and a dark (or faintly lit) interior behind. Returns the list of stud positions."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    d = b - a
    L = d.length
    ux = d.normalized()
    n = Vector((*out, 0)).normalized()
    M = frame(a, ux)
    sgn = 1 if n.dot(M.col[1].xyz) > 0 else -1

    def P(u, z, o=0.0):
        p = a + ux * u + n * o
        return (p.x, p.y, z)
    H = z1 - z0
    zr = z0 + H * rail
    # plaster backing set back behind the timber faces, with holes for the windows
    from .masonry import backing_pieces
    holes = [(u - w / 2, u + w / 2, zb, zt) for (u, w, zb, zt) in windows]
    for (p0, p1, q0, q1) in backing_pieces(L, z0, z1, holes):
        V, F = chamfer_box(p1 - p0, 0.05, q1 - q0, 0.003)
        V = jitter(V, (0.0, 0.004, 0.0))
        V += np.array([(p0 + p1) / 2, -sgn * 0.035, (q0 + q1) / 2])
        buf.add(plaster, (V, F), M, wear=np.clip(1 - (V[:, 2] - z0) / 0.25, 0, 1) * 0.5)
    # sill and plate
    if sill:
        create_weathered_beam(buf, P(-0.02 if ends[0] else 0, z0 + t * 0.55), P(L + (0.02 if ends[1] else 0), z0 + t * 0.55), t * 1.15, t * 1.1, timber, wear=0.3)
    create_weathered_beam(buf, P(-0.04, z1 - t * 0.5), P(L + 0.04, z1 - t * 0.5), t * 1.2, t * 1.1, timber, wear=0.05)
    # posts: corners, then studs every `stud`, skipping window openings
    us = []
    k = max(2, round(L / stud))
    for i in range(k + 1):
        u = i / k * L
        if (i == 0 and not ends[0]) or (i == k and not ends[1]):
            continue
        if any(abs(u - wu) < ww / 2 + t * 0.4 for (wu, ww, _, _) in windows):
            continue
        us.append(u)
        corner = i in (0, k)
        create_weathered_beam(buf, P(u, z0 + t), P(u, z1 - t), t * (1.3 if corner else 0.9), t * (1.15 if corner else 0.95),
                              timber, pegs=(0.03, 0.97), wear=0.1, up=tuple(n))
    # posts each side of every window, with a head and sill rail
    for (wu, ww, zb, zt) in windows:
        for s in (-1, 1):
            u = wu + s * (ww / 2 + t * 0.45)
            create_weathered_beam(buf, P(u, z0 + t), P(u, z1 - t), t * 0.9, t, timber, pegs=(0.03, 0.97), up=tuple(n))
            us.append(u)
    us.sort()
    # mid rail between posts, broken by windows; braces in the end bays
    for u0, u1 in zip(us, us[1:]):
        mid = (u0 + u1) / 2
        win = next((w for w in windows if abs(mid - w[0]) < w[1] / 2 + 0.01), None)
        if win:
            continue
        create_weathered_beam(buf, P(u0, zr), P(u1, zr), t * 0.8, t * 0.85, timber, pegs=(0.05, 0.95), up=(0, 0, 1))
    if braces and len(us) > 2:
        for (u0, u1) in ((us[0], us[1]), (us[-1], us[-2])):
            create_weathered_beam(buf, P(u0, z1 - t * 1.2), P(u1, zr + t * 0.4), t * 0.8, t * 0.8, timber, up=tuple(n))
            create_weathered_beam(buf, P(u0, z0 + t * 1.2), P(u1, zr - t * 0.4), t * 0.8, t * 0.8, timber, up=tuple(n))
    for i, (wu, ww, zb, zt) in enumerate(windows):
        create_recessed_window(buf, M, sgn, wu, ww, zb, zt, depth=0.09, lit=i in glow)
    return us


def create_recessed_window(buf, M, sgn, u, w, zb, zt, depth=0.09, lit=False, shutters=True, frame_mat='timber'):
    """A window opening in a wall whose plane is local XZ of M at Y=0, outward side sgn."""
    def add(mat, size, c, rz=0.0, ry=0.0, wear=0.0):
        V, F = chamfer_box(*size, min(size) * 0.2)
        V = jitter(V, (0.001, 0.001, 0.001))
        if rz or ry:
            from mathutils import Matrix
            R = np.array(Matrix.Rotation(rz, 3, 'Z') @ Matrix.Rotation(ry, 3, 'Y'))
            V = V @ R.T
        V += np.array(c)
        buf.add(mat, (V, F), M, wear=wear)
    hh = zt - zb
    # dark interior box behind the opening (faint warm light on some)
    add('interior_lit' if lit else 'interior', (w + 0.04, 0.02, hh + 0.04), (u, -sgn * (depth + 0.02), (zb + zt) / 2))
    # reveal boards lining the opening
    for s in (-1, 1):
        add('planks', (0.012, depth, hh), (u + s * (w / 2 + 0.006), -sgn * depth / 2 + sgn * 0.01, (zb + zt) / 2))
    add('planks', (w + 0.02, depth, 0.012), (u, -sgn * depth / 2 + sgn * 0.01, zt + 0.006))
    # a sill board that sticks out, a mullion and a cross bar
    add(frame_mat, (w + 0.09, 0.07, 0.025), (u, sgn * 0.03, zb - 0.012), wear=0.2)
    add(frame_mat, (0.022, 0.025, hh), (u, -sgn * depth * 0.45, (zb + zt) / 2))
    add(frame_mat, (w, 0.02, 0.018), (u, -sgn * depth * 0.45, zb + hh * 0.55))
    if shutters:
        # two plank shutters folded open against the wall, one hanging slightly askew
        for s in (-1, 1):
            sw = w / 2 + 0.005
            ang = rnd(-0.06, 0.06)
            cx = u + s * (w / 2 + 0.035 + sw / 2)
            for k in range(3):
                add('planks', (sw / 3 - 0.004, 0.016, hh * rnd(0.97, 1.0)), (cx - sw / 2 + sw / 6 + k * sw / 3, sgn * 0.022, (zb + zt) / 2), ry=ang)
            for zz in (zb + hh * 0.2, zt - hh * 0.2):
                add('iron', (sw * 0.9, 0.008, 0.014), (cx, sgn * 0.032, zz))
                add('planks', (sw * 0.95, 0.012, 0.035), (cx, sgn * 0.034, zz + 0.022))


def bracket(buf, top, wall_pt, down=0.22, t=0.05, mat='timber'):
    """A diagonal knee brace from a wall point below to the underside of an overhanging member."""
    top, wall_pt = Vector(top), Vector(wall_pt)
    foot = wall_pt - Vector((0, 0, down))
    create_weathered_beam(buf, foot, top, t, t * 1.1, mat, up=(0, 0, 1))


def create_gable(buf, cx, y0, y1, z0, h, out_x, t=0.07, plaster='plaster', timber='timber', window=True):
    """A timber-framed gable triangle in the plane x = cx facing out_x (+1 or -1)."""
    ym = (y0 + y1) / 2
    d = (y1 - y0)
    # plaster triangle (a thin prism) set back from the timbers
    xs = cx - out_x * 0.03
    V = np.array([(xs - 0.025, y0, z0), (xs - 0.025, y1, z0), (xs - 0.025, ym, z0 + h), (xs + 0.025, y0, z0), (xs + 0.025, y1, z0), (xs + 0.025, ym, z0 + h)])
    F = [(0, 1, 2), (3, 5, 4), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)]
    buf.add(plaster, (V - np.array([0, 0, 0]), F), wear=0.0)
    x = cx
    create_weathered_beam(buf, (x, y0, z0 + t * 0.5), (x, y1, z0 + t * 0.5), t * 1.1, t, timber)
    create_weathered_beam(buf, (x, ym, z0 + t), (x, ym, z0 + h - 0.04), t, t, timber, pegs=(0.05,), up=(out_x, 0, 0))
    zc = z0 + h * 0.48
    create_weathered_beam(buf, (x, ym - d / 2 * 0.52, zc), (x, ym + d / 2 * 0.52, zc), t * 0.85, t * 0.85, timber, pegs=(0.04, 0.96))
    for s in (-1, 1):
        create_weathered_beam(buf, (x, ym + s * d / 2 * 0.9, z0 + t), (x, ym + s * d / 2 * 0.55, zc), t * 0.8, t * 0.8, timber, up=(out_x, 0, 0))
        create_weathered_beam(buf, (x, ym + s * d * 0.22, z0 + t), (x, ym + s * 0.04, zc - 0.02), t * 0.7, t * 0.7, timber, up=(out_x, 0, 0))
    if window:
        M = frame((cx, ym, 0), (0, 1, 0))  # local X along +Y, local Y = -X
        create_recessed_window(buf, M, -out_x, 0.0, 0.1, zc + 0.05, zc + 0.2, depth=0.06, shutters=False)
