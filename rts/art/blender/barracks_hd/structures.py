"""Doors, stone pillars, the balcony gallery, stairs and the fighting walk on the yard walls."""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, R, chamfer_box, chance, cylinder, frame, jitter, rnd, rod, warp
from .masonry import create_irregular_stone
from .timber import create_weathered_beam, iron_strap


def create_plank_door(buf: Buf, M, sgn, u, w, h, z0=0.0, depth=0.1, swing=0.0, hinge=-1, frame_mat='timber', recess=True):
    """A heavy door of vertical planks with ledges, a brace, strap hinges and a ring handle, set
    `depth` back in an opening whose wall plane is local XZ of M (outward side sgn). swing opens it
    inwards (radians) about the hinge side (-1 left, +1 right)."""
    hx = u + hinge * w / 2
    yb = -sgn * depth
    piv = Matrix.Translation((hx, yb, 0)) @ Matrix.Rotation(-hinge * sgn * swing, 4, 'Z') @ Matrix.Translation((-hx, -yb, 0))
    n = max(3, round(w / 0.055))
    pw = w / n
    for i in range(n):
        x = u - w / 2 + pw * (i + 0.5)
        V, F = chamfer_box(pw - 0.004, 0.025, h * rnd(0.985, 1.0) - 0.004, 0.003)
        V = jitter(V, (0.0008, 0.0015, 0.001))
        V = V[:, [2, 1, 0]]  # long axis = local X for the grain
        V[:, [0, 2]] = V[:, [2, 0]]
        V += np.array([x, yb, z0 + h / 2])
        buf.add('door', (V, F), M @ piv, lc=np.stack([V[:, 2] * 1.0, V[:, 0], V[:, 1]], 1))
    for zz in (z0 + h * 0.18, z0 + h * 0.8):
        V, F = chamfer_box(w * 0.94, 0.02, 0.05, 0.004)
        V += np.array([u, yb + sgn * 0.022, zz])
        buf.add('door', (V, F), M @ piv)
        # strap hinge running most of the way across
        V, F = chamfer_box(w * 0.72, 0.008, 0.026, 0.002)
        V += np.array([u + hinge * w * 0.13, yb + sgn * 0.035, zz])
        buf.add('iron', (V, F), M @ piv)
        for k in range(5):
            V, F = chamfer_box(0.012, 0.012, 0.012, 0.004)
            V += np.array([u + hinge * w * 0.13 + (k - 2) * w * 0.15, yb + sgn * 0.04, zz])
            buf.add('iron', (V, F), M @ piv)
    # diagonal brace between the ledges
    a = np.array([u - hinge * w * 0.4, yb + sgn * 0.022, z0 + h * 0.24])
    b = np.array([u + hinge * w * 0.4, yb + sgn * 0.022, z0 + h * 0.74])
    L = np.linalg.norm(b - a)
    V, F = chamfer_box(L, 0.018, 0.045, 0.004)
    ang = math.atan2(b[2] - a[2], b[0] - a[0])
    Rm = np.array(Matrix.Rotation(-ang, 3, 'Y'))
    V = V @ Rm.T + (a + b) / 2
    buf.add('door', (V, F), M @ piv)
    # ring handle
    V, F = cylinder(0.008, 0.028, 0.028, seg=10, cap=False)
    Vr = V[:, [1, 0, 2]] + np.array([u - hinge * w * 0.3, yb + sgn * 0.035, z0 + h * 0.48])
    buf.add('iron', (Vr, F), M @ piv)
    if recess:
        # dark space behind, timber frame round the opening, a threshold
        V, F = chamfer_box(w + 0.06, 0.02, h + 0.03, 0.003)
        V += np.array([u, yb - sgn * 0.25, z0 + h / 2])
        buf.add('interior', (V, F), M)
        for s in (-1, 1):
            create_weathered_beam(buf, M @ Vector((u + s * (w / 2 + 0.03), sgn * 0.01, z0)), M @ Vector((u + s * (w / 2 + 0.03), sgn * 0.01, z0 + h + 0.03)),
                                  0.06, 0.07, frame_mat, up=tuple(M.col[1].xyz * sgn))
        create_weathered_beam(buf, M @ Vector((u - w / 2 - 0.08, sgn * 0.01, z0 + h + 0.05)), M @ Vector((u + w / 2 + 0.08, sgn * 0.01, z0 + h + 0.05)),
                              0.08, 0.08, frame_mat, pegs=(0.08, 0.92))
        V, F = create_irregular_stone(w + 0.12, 0.04, depth + 0.12, rough=0.4, chip=0.0)
        V += np.array([u, -sgn * depth / 2 + sgn * 0.04, z0 + 0.01])
        buf.add('stone', (V, F), M, wear=0.6)


def create_masonry_pillar(buf: Buf, cx, cy, sx, sy, z0, z1, mat='stone', cap=True):
    """A free-standing pier of big dressed stones, courses alternating their joints."""
    V, F = chamfer_box(sx - 0.04, sy - 0.04, z1 - z0, 0.01)
    V += np.array([cx, cy, (z0 + z1) / 2])
    buf.add('mortar', (V, F))
    z = z0
    k = 0
    while z < z1 - 0.03:
        h = min(rnd(0.1, 0.14), z1 - z)
        g = 0.009
        if k % 2 == 0:
            parts = [((cx - sx / 4, cy), (sx / 2, sy)), ((cx + sx / 4, cy), (sx / 2, sy))]
        else:
            parts = [((cx, cy - sy / 4), (sx, sy / 2)), ((cx, cy + sy / 4), (sx, sy / 2))]
        if chance(0.35):
            parts = [((cx, cy), (sx, sy))]
        for (px, py), (lx, ly) in parts:
            V, F = create_irregular_stone(lx - g, h - g, ly - g, rough=0.6, chip=0.25)
            V += np.array([px + rnd(-0.003, 0.003), py + rnd(-0.003, 0.003), z + h / 2])
            wear = np.clip(1 - (V[:, 2] - z0) / 0.3, 0, 1)
            buf.add(mat, (V, F), wear=wear)
        z += h
        k += 1
    if cap:
        V, F = create_irregular_stone(sx + 0.06, 0.07, sy + 0.06, rough=0.5, chip=0.15)
        V += np.array([cx, cy, z1 + 0.035])
        buf.add(mat, (V, F), wear=0.5)


def plank_run(buf, a, b, width, z, plank_w=0.055, gap=0.006, mat='planks', across=False, wear=0.2):
    """Floorboards over a rectangle from plan a to b (centre line), `width` wide. Boards run along
    a->b (or across it), with small gaps, uneven ends and the odd short board."""
    a, b = Vector((*a, z)), Vector((*b, z))
    d = b - a
    L = d.length
    ux = d.normalized()
    uy = Vector((-ux.y, ux.x, 0))
    if not across:
        n = max(1, int(width / (plank_w + gap)))
        for i in range(n):
            off = -width / 2 + (i + 0.5) * width / n
            s = 0.0
            while s < L - 0.01:
                ln = min(L - s, rnd(0.45, 0.9))
                V, F = chamfer_box(ln - 0.006, width / n - gap, 0.022, 0.003)
                V = warp(V, bend=rnd(-0.003, 0.003), twist=rnd(-0.04, 0.04))
                V = jitter(V, (0.002, 0.001, 0.0015))
                c = a + ux * (s + ln / 2) + uy * off + Vector((0, 0, rnd(-0.002, 0.002)))
                buf.add(mat, (V, F), frame(c, ux), wear=wear)
                s += ln
    else:
        n = max(1, int(L / (plank_w + gap)))
        for i in range(n):
            c = a + ux * ((i + 0.5) * L / n) + Vector((0, 0, rnd(-0.002, 0.002)))
            ln = width + rnd(-0.01, 0.02)
            V, F = chamfer_box(ln, L / n - gap, 0.022, 0.003)
            V = warp(V, bend=rnd(-0.003, 0.003), twist=rnd(-0.04, 0.04))
            V = jitter(V, (0.002, 0.001, 0.0015))
            buf.add(mat, (V, F), frame(c + uy * rnd(-0.01, 0.01), uy), wear=wear)


def railing(buf, pts, z, h=0.26, every=0.32, mat='timber', mid=True, x_braces=False):
    """Posts, a top rail and a mid rail along a polyline, each joint pegged."""
    for (p0, p1) in zip(pts, pts[1:]):
        p0, p1 = Vector((*p0, z)), Vector((*p1, z))
        L = (p1 - p0).length
        n = max(1, round(L / every))
        for i in range(n + 1):
            p = p0 + (p1 - p0) * (i / n)
            create_weathered_beam(buf, p - Vector((0, 0, 0.02)), p + Vector((0, 0, h + 0.03)), 0.042, 0.042, mat, pegs=(0.85,), wear=0.1)
        create_weathered_beam(buf, p0 + Vector((0, 0, h)), p1 + Vector((0, 0, h)), 0.045, 0.04, mat, wear=0.05, ext=0.03)
        if mid:
            create_weathered_beam(buf, p0 + Vector((0, 0, h * 0.5)), p1 + Vector((0, 0, h * 0.5)), 0.03, 0.03, mat, wear=0.05)
        if x_braces:
            for i in range(n):
                q0 = p0 + (p1 - p0) * (i / n)
                q1 = p0 + (p1 - p0) * ((i + 1) / n)
                create_weathered_beam(buf, q0 + Vector((0, 0, 0.03)), q1 + Vector((0, 0, h * 0.5 - 0.02)), 0.026, 0.026, mat)


def create_wooden_balcony(buf, x0, x1, y_wall, depth, z, posts=True, rail_sides=('front', 'left'), post_every=0.55, end_left_open=False):
    """A gallery along a wall facing +Y: joists from the wall, an edge beam on posts with knee
    braces, floorboards with gaps and a pegged railing."""
    y1 = y_wall + depth
    # joists cantilevered out of the wall
    n = max(2, round((x1 - x0) / 0.24))
    for i in range(n + 1):
        x = x0 + 0.03 + i * (x1 - x0 - 0.06) / n
        create_weathered_beam(buf, (x, y_wall - 0.05, z - 0.045), (x, y1 + 0.04, z - 0.045), 0.05, 0.065, 'timber', wear=0.1)
    create_weathered_beam(buf, (x0 - 0.03, y1 - 0.02, z - 0.06), (x1 + 0.03, y1 - 0.02, z - 0.06), 0.08, 0.09, 'timber', pegs=(0.1, 0.5, 0.9), wear=0.1)
    plank_run(buf, (x0, (y_wall + y1) / 2), (x1, (y_wall + y1) / 2), depth + 0.02, z - 0.0, across=True)
    if posts:
        k = max(1, round((x1 - x0) / post_every))
        for i in range(k + 1):
            x = x0 + 0.04 + i * (x1 - x0 - 0.08) / k
            create_weathered_beam(buf, (x, y1 - 0.02, 0.0), (x, y1 - 0.02, z - 0.1), 0.08, 0.08, 'timber', pegs=(0.92,), wear=np.array([0.0]))
            for s in (-1, 1):
                if (i == 0 and s < 0) or (i == k and s > 0):
                    continue
                create_weathered_beam(buf, (x, y1 - 0.02, z - 0.32), (x + s * 0.2, y1 - 0.02, z - 0.08), 0.045, 0.05, 'timber')
            V, F = create_irregular_stone(0.13, 0.05, 0.13, rough=0.6)
            V += np.array([x, y1 - 0.02, 0.02])
            buf.add('stone', (V, F), wear=0.8)
    pts = []
    if 'left' in rail_sides:
        pts.append((x0 + 0.02, y_wall + 0.04))
    pts += [(x0 + 0.02, y1 - 0.03), (x1 - 0.02, y1 - 0.03)]
    if 'right' in rail_sides:
        pts.append((x1 - 0.02, y_wall + 0.04))
    railing(buf, pts, z, h=0.25, x_braces=True)
    return y1


def create_stairs(buf, bottom, top, width=0.26, mat='planks'):
    """A steep timber stair: two stringers and treads."""
    bottom, top = Vector(bottom), Vector(top)
    d = top - bottom
    flat = Vector((d.x, d.y, 0)).normalized()
    side = Vector((-flat.y, flat.x, 0))
    for s in (-1, 1):
        o = side * s * width / 2
        create_weathered_beam(buf, bottom + o, top + o + Vector((0, 0, 0.02)), 0.035, 0.09, 'timber', up=tuple(side), wear=0.2)
    n = max(3, round(d.z / 0.1))
    for i in range(1, n + 1):
        f = i / (n + 0.4)
        c = bottom + d * f + Vector((0, 0, 0.035))
        V, F = chamfer_box(width - 0.01, 0.09, 0.022, 0.004)
        V = jitter(V, (0.002, 0.002, 0.001))
        buf.add(mat, (V, F), frame(c, side), wear=0.35)


def create_wall_walk(buf, a, b, z, inward, width=0.28, rail=True):
    """Planks on top of a yard wall overhanging the yard side on joists, rail on the outer edge."""
    a2, b2 = Vector(a), Vector(b)
    iw = Vector((*inward, 0)).normalized()
    c0 = a2 + iw.xy * 0.04
    c1 = b2 + iw.xy * 0.04
    plank_run(buf, tuple(c0), tuple(c1), width, z)
    d = (b2 - a2)
    n = max(1, round(d.length / 0.3))
    for i in range(n + 1):
        p = a2 + d * (i / n)
        create_weathered_beam(buf, (*(p - iw.xy * 0.06), z - 0.035), (*(p + iw.xy * (width / 2 + 0.07)), z - 0.035), 0.045, 0.05, 'timber', wear=0.1)
    if rail:
        o = -iw.xy * (width / 2 - 0.0)
        railing(buf, [tuple(a2 + o), tuple(b2 + o)], z, h=0.22)
