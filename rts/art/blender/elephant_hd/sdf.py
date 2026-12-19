"""Signed-distance modelling for organic creatures.

An animal is described as smoothly blended anatomical volumes (ellipsoids, tapered limb segments,
spline tubes), sampled on a regular grid and turned into one continuous surface with marching
cubes. Each primitive only touches the part of the grid it can influence, so a fine grid stays
fast. Negative (carving) primitives cut sockets, grooves and hollows with a smooth edge.
"""
import math

import numpy as np


def smin(a, b, k):
    """Polynomial smooth minimum: union with a fillet of about k."""
    if k <= 0:
        return np.minimum(a, b)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1.0 - h)


def smax(a, b, k):
    """Smooth maximum: intersection/subtraction with a fillet."""
    return -smin(-a, -b, k)


class Field:
    def __init__(self, lo, hi, voxel):
        self.lo = np.array(lo, dtype=np.float32)
        self.voxel = float(voxel)
        n = np.ceil((np.array(hi) - self.lo) / voxel).astype(int) + 1
        self.n = n
        self.d = np.full(n, 1.0, dtype=np.float32)
        self.ax = [self.lo[i] + np.arange(n[i], dtype=np.float32) * voxel for i in range(3)]

    def _box(self, bmin, bmax):
        i0 = np.maximum(0, np.floor((np.array(bmin) - self.lo) / self.voxel).astype(int))
        i1 = np.minimum(self.n, np.ceil((np.array(bmax) - self.lo) / self.voxel).astype(int) + 1)
        if np.any(i1 <= i0):
            return None
        sl = tuple(slice(i0[i], i1[i]) for i in range(3))
        X, Y, Z = np.meshgrid(self.ax[0][sl[0]], self.ax[1][sl[1]], self.ax[2][sl[2]], indexing='ij')
        return sl, X, Y, Z

    def apply(self, dist_fn, bmin, bmax, k, mode='add'):
        """dist_fn(X, Y, Z) -> distances on the sub-grid; blended into the field."""
        pad = k + 3 * self.voxel
        b = self._box(np.array(bmin) - pad, np.array(bmax) + pad)
        if b is None:
            return
        sl, X, Y, Z = b
        d = dist_fn(X, Y, Z).astype(np.float32)
        cur = self.d[sl]
        if mode == 'add':
            self.d[sl] = smin(cur, d, k)
        elif mode == 'sub':
            self.d[sl] = smax(cur, -d, k)
        elif mode == 'clip':      # keep only where d < 0 (intersection)
            self.d[sl] = smax(cur, d, k)

    # ---------- primitives ----------
    def ellipsoid(self, c, r, k=0.04, mode='add', rot=None):
        c = np.array(c, dtype=np.float32)
        r = np.array(r, dtype=np.float32)
        R = None if rot is None else np.array(rot, dtype=np.float32)

        def f(X, Y, Z):
            P = np.stack([X - c[0], Y - c[1], Z - c[2]], -1)
            if R is not None:
                P = P @ R  # into the ellipsoid's own axes (R columns = local axes in world)
            k0 = np.linalg.norm(P / r, axis=-1)
            k1 = np.linalg.norm(P / (r * r), axis=-1)
            return k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)
        m = float(r.max())
        self.apply(f, c - m, c + m, k, mode)

    def round_cone(self, a, b, r1, r2, k=0.04, mode='add'):
        """Tapered capsule from a (radius r1) to b (radius r2): exact distance (I. Quilez)."""
        a = np.array(a, dtype=np.float32)
        b = np.array(b, dtype=np.float32)
        ba = b - a
        l2 = float(ba @ ba)
        rr = r1 - r2
        a2 = l2 - rr * rr
        il2 = 1.0 / l2

        def f(X, Y, Z):
            pa = np.stack([X - a[0], Y - a[1], Z - a[2]], -1)
            y = pa @ ba
            z = y - l2
            xv = pa * l2 - y[..., None] * ba
            x2 = np.sum(xv * xv, -1)
            y2 = y * y * l2
            z2 = z * z * l2
            kk = math.copysign(1.0, rr) * rr * rr * x2
            d = np.where(np.sign(z) * a2 * z2 > kk, np.sqrt(x2 + z2) * il2 - r2,
                         np.where(np.sign(y) * a2 * y2 < kk, np.sqrt(x2 + y2) * il2 - r1,
                                  (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1))
            return d
        m = max(r1, r2)
        self.apply(f, np.minimum(a, b) - m, np.maximum(a, b) + m, k, mode)

    def tube(self, pts, radii, k=0.03, k_join=None, mode='add', samples=None):
        """A tapering tube along a smooth (Catmull-Rom) curve through pts."""
        P, Rr = catmull(pts, radii, samples or max(8, 6 * len(pts)))
        for i in range(len(P) - 1):
            self.round_cone(P[i], P[i + 1], Rr[i], Rr[i + 1], k if i == 0 else (k_join if k_join is not None else 0.0), mode)

    def halfspace_floor(self, z0=0.0, k=0.01):
        """Flatten everything below z0 (weight-bearing soles)."""
        self.d = smax(self.d, (z0 - self.ax[2])[None, None, :].astype(np.float32), k)

    def mesh(self, level=0.0):
        from skimage import measure
        V, F, N, _ = measure.marching_cubes(self.d, level=level, spacing=(self.voxel,) * 3)
        V = V + self.lo
        return V.astype(np.float64), F.astype(np.int64)


def catmull(pts, radii, n):
    """Sample a Catmull-Rom spline through pts (and radii) at n points."""
    pts = np.array(pts, dtype=np.float64)
    radii = np.array(radii, dtype=np.float64)
    P = np.vstack([2 * pts[0] - pts[1], pts, 2 * pts[-1] - pts[-2]])
    R = np.concatenate([[2 * radii[0] - radii[1]], radii, [2 * radii[-1] - radii[-2]]])
    segs = len(pts) - 1
    out, rout = [], []
    for i in range(n):
        t = i / (n - 1) * segs
        s = min(int(t), segs - 1)
        u = t - s
        p0, p1, p2, p3 = P[s], P[s + 1], P[s + 2], P[s + 3]
        u2, u3 = u * u, u * u * u
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3))
        r0, r1, r2, r3 = R[s], R[s + 1], R[s + 2], R[s + 3]
        rout.append(max(0.002, 0.5 * ((2 * r1) + (-r0 + r2) * u + (2 * r0 - 5 * r1 + 4 * r2 - r3) * u2 + (-r0 + 3 * r1 - 3 * r2 + r3) * u3)))
    return np.array(out), np.array(rout)


# ---------- value noise for organic variation (numpy, deterministic) ----------
def _hash(ix, iy, iz, seed):
    h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 144665) & 0xFFFFFFFF
    h = (h ^ (h >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0


def vnoise(P, scale, seed=0):
    """Smooth value noise in [-1, 1] at points P (n, 3)."""
    Q = P * scale
    i = np.floor(Q).astype(np.int64)
    f = Q - i
    u = f * f * (3 - 2 * f)
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (u[:, 0] if dx else 1 - u[:, 0]) * (u[:, 1] if dy else 1 - u[:, 1]) * (u[:, 2] if dz else 1 - u[:, 2])
                out = out + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out * 2 - 1


def fbm(P, scale, octaves=4, seed=0, gain=0.5):
    s, a, tot, norm = scale, 1.0, 0.0, 0.0
    for o in range(octaves):
        tot = tot + a * vnoise(P, s, seed + o * 17)
        norm += a
        s *= 2.03
        a *= gain
    return tot / norm
