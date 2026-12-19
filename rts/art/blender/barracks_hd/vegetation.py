"""Ground dressing: an irregular trodden-earth patch that fades into the terrain, moss on the wall
foot, weeds and grass tufts in shaded corners, pebbles, wood chips and a little debris."""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, R, chamfer_box, chance, cylinder, frame, ico, jitter, rnd


def ground_patch(buf, outline_fn, rings=6, seg=72, mat='ground'):
    """An irregular disc: centre at full strength, its outer ring fading (wear = fade 0..1).
    outline_fn(angle) -> radius vector (x, y) of the outer edge."""
    V = [(0.0, 0.0, 0.004)]
    fade = [0.0]
    for r in range(1, rings + 1):
        f = r / rings
        for i in range(seg):
            a = i / seg * math.tau
            ex, ey = outline_fn(a)
            k = f + (rnd(-0.03, 0.03) if r < rings else 0)
            V.append((ex * k, ey * k, 0.004 + 0.003 * (1 - f) + rnd(0, 0.002)))
            fade.append(np.clip((f - 0.62) / 0.38, 0, 1))
    F = [(0, 1 + (i + 1) % seg, 1 + i) for i in range(seg)]
    for r in range(rings - 1):
        o = 1 + r * seg
        for i in range(seg):
            F.append((o + i, o + (i + 1) % seg, o + seg + (i + 1) % seg, o + seg + i))
    V = np.array(V)
    F = [tuple(reversed(f)) for f in F]
    buf.add(mat, (V, F), wear=np.array(fade), lc=V)


def grass_tuft(buf, c, h=0.09, blades=7, mat='grass', spread=0.03):
    c = Vector(c)
    for i in range(blades):
        a = rnd(0, math.tau)
        lean = rnd(0.2, 0.7)
        hh = h * rnd(0.6, 1.2)
        base = c + Vector((math.cos(a) * rnd(0, spread), math.sin(a) * rnd(0, spread), 0))
        d = Vector((math.cos(a) * lean, math.sin(a) * lean, 1)).normalized()
        w = rnd(0.006, 0.011)
        side = Vector((-math.sin(a), math.cos(a), 0)) * w
        mid = base + d * hh * 0.5 + Vector((math.cos(a), math.sin(a), 0)) * hh * 0.08
        tip = base + d * hh + Vector((math.cos(a), math.sin(a), -0.3)) * hh * 0.25
        V = np.array([base - side, base + side, mid + side * 0.7, mid - side * 0.7, tip])
        F = [(0, 1, 2, 3), (3, 2, 4), (3, 2, 1, 0), (2, 3, 4)]
        buf.add(mat, (V, F), wear=np.array([0, 0, 0.5, 0.5, 1.0]), lc=V * 10)


def weed(buf, c, leaves=6, r=0.06, mat='weed'):
    c = Vector(c)
    for i in range(leaves):
        a = i / leaves * math.tau + rnd(-0.3, 0.3)
        L = r * rnd(0.6, 1.1)
        d = Vector((math.cos(a), math.sin(a), 0))
        s = Vector((-d.y, d.x, 0))
        lift = rnd(0.2, 0.6)
        p = [c, c + d * L * 0.4 + s * L * 0.18 + Vector((0, 0, L * lift * 0.6)), c + d * L + Vector((0, 0, L * lift * 0.3)), c + d * L * 0.4 - s * L * 0.18 + Vector((0, 0, L * lift * 0.6)),
             c + d * L * 0.45 + Vector((0, 0, L * lift * 0.75))]
        V = np.array(p)
        F = [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (4, 1, 0), (4, 2, 1), (4, 3, 2), (4, 0, 3)]
        buf.add(mat, (V, F), wear=np.array([0, 0.5, 1, 0.5, 0.4]), lc=V * 6)


def moss_clump(buf, c, r=0.05, mat='moss', n=1.0):
    V, F = ico(1.0, 8, 4)
    V = V * np.array([r * rnd(0.8, 1.4), r * rnd(0.7, 1.2), r * 0.18])
    V = jitter(V, (r * 0.15, r * 0.15, r * 0.06))
    buf.add(mat, (V, F), Matrix.Translation(Vector(c)) @ Matrix.Rotation(rnd(0, 6.28), 4, 'Z'), smooth=True)


def pebble(buf, c, r=0.02, mat='pebble'):
    V, F = ico(1.0, 6, 4)
    V = V * np.array([r * rnd(0.8, 1.5), r * rnd(0.7, 1.1), r * rnd(0.4, 0.7)])
    V = jitter(V, (r * 0.15,) * 3)
    buf.add(mat, (V, F), Matrix.Translation(Vector(c) + Vector((0, 0, r * 0.2))) @ Matrix.Rotation(rnd(0, 6.28), 4, 'Z'), smooth=True)


def chip(buf, c, mat='planks'):
    V, F = chamfer_box(rnd(0.02, 0.06), rnd(0.008, 0.02), rnd(0.004, 0.008), 0.001)
    buf.add(mat, (V, F), Matrix.Translation(Vector(c) + Vector((0, 0, 0.004))) @ Matrix.Rotation(rnd(0, 6.28), 4, 'Z') @ Matrix.Rotation(rnd(-0.2, 0.2), 4, 'X'))


def scatter_foundation_vegetation(buf, wall_lines, density=1.0, inside=None, avoid=None):
    """Distribute moss, weeds, grass, pebbles and chips along wall feet. wall_lines: list of
    ((x0, y0), (x1, y1), (nx, ny)) - a wall foot and the normal of the side to dress. Denser near
    corners (where the lines end). avoid(x, y) -> True to keep a spot clear (doorways, paths)."""
    for (a, b, nrm) in wall_lines:
        a, b, n = Vector((*a, 0)), Vector((*b, 0)), Vector((*nrm, 0)).normalized()
        L = (b - a).length
        k = int(L * 26 * density)
        for i in range(k):
            f = rnd(0, 1)
            corner = max(0, 1 - min(f, 1 - f) * L / 0.35)
            if not chance(0.45 + 0.55 * corner):
                continue
            off = abs(R.gauss(0, 0.045)) + 0.005
            p = a + (b - a) * f + n * off
            if avoid and avoid(p.x, p.y):
                continue
            roll = R.random()
            if roll < 0.32:
                moss_clump(buf, p, r=rnd(0.025, 0.06))
            elif roll < 0.55:
                grass_tuft(buf, p, h=rnd(0.05, 0.11))
            elif roll < 0.68:
                weed(buf, p, r=rnd(0.035, 0.07))
            elif roll < 0.86:
                pebble(buf, p + n * rnd(0, 0.05), r=rnd(0.01, 0.028))
            else:
                chip(buf, p + n * rnd(0, 0.1))


def path_strip(buf, pts, width=0.34, mat='path', z=0.009):
    """A worn path along a polyline: a flat strip, three verts across, edges fading out."""
    V, W, F = [], [], []
    pts = [Vector((*p, 0)) for p in pts]
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        s = Vector((-d.y, d.x, 0))
        ww = width * rnd(0.85, 1.15)
        for k, f in enumerate((-1, -0.45, 0, 0.45, 1)):
            q = p + s * f * ww / 2 + s * rnd(-0.02, 0.02)
            V.append((q.x, q.y, z + (0.001 if abs(f) < 1 else -0.002)))
            W.append(abs(f) ** 1.5)
    n = 5
    for i in range(len(pts) - 1):
        for k in range(n - 1):
            a = i * n + k
            F.append((a, a + 1, a + n + 1, a + n))
    V = np.array(V)
    buf.add(mat, (V, F), wear=np.array(W), lc=V)


def ivy_patch(buf, a, b, out, u0, width, height, z0=0.0, density=1.0, mat='ivy'):
    """Ivy climbing a wall face from the foot: wiry stems fanning upward and small leaves that
    face out from the wall, thinning toward the top and edges of the patch."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    ux = (b - a).normalized()
    n = Vector((*out, 0)).normalized()
    base = a + ux * u0
    # stems
    for s in range(int(4 * density) + 2):
        p = base + ux * rnd(-width * 0.3, width * 0.3) + n * 0.004 + Vector((0, 0, z0))
        for k in range(int(rnd(4, 9))):
            q = p + ux * rnd(-0.05, 0.05) + Vector((0, 0, rnd(0.03, 0.07)))
            if q.z > z0 + height:
                break
            from .core import rod
            rod(buf, 'hazel', p, q, 0.0035, seg=4)
            p = q
    k = int(width * height * 2600 * density)
    for i in range(k):
        f = rnd(-0.5, 0.5)
        hz = rnd(0, 1) ** 1.6 * height * (1 - abs(f) * 1.2)
        if hz < 0:
            continue
        c = base + ux * f * width + Vector((0, 0, z0 + hz)) + n * rnd(0.008, 0.03)
        s = rnd(0.012, 0.024)
        tilt = Vector((rnd(-0.4, 0.4), rnd(-0.4, 0.4), rnd(0.2, 0.7)))
        nn = (n + tilt).normalized()
        u = nn.cross(Vector((0, 0, 1))).normalized() if abs(nn.z) < 0.95 else ux
        v = nn.cross(u).normalized()
        pts = [c - v * s, c + u * s * 0.8, c + v * s * 0.9, c - u * s * 0.8, c + nn * s * 0.25]
        V = np.array(pts)
        F = [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)]
        buf.add(mat, (V, F), wear=np.array([0.2, 0.6, 1.0, 0.6, 0.5]) * rnd(0.5, 1.0), lc=V * 30)
