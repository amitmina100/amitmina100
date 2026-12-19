"""Fast geometry assembly for the high-detail barracks.

Thousands of small elements (stones, shingles, planks, straw bundles) are built as plain numpy
vertex arrays and collected per material into one mesh each, instead of one Blender object per
element: building 300k polygons this way takes seconds.

Every vertex carries three attributes the material library reads:
  lc   element-local coordinate (plus a random offset): wood grain runs along local X of every
       beam and plank, and every stone gets its own patch of texture,
  var  one random number per element, for colour and roughness variation between pieces,
  wear a 0..1 weathering weight (moss, dirt, darkening) chosen by the component that made it.
"""
import math
import random

import bpy  # noqa: F401  (must come before bmesh / mathutils)
import bmesh
import numpy as np
from mathutils import Matrix, Vector

R = random.Random(1)
RJ = random.Random(2)    # vertex-level noise: kept apart so a lower level of detail (fewer vertices)
                         # draws the same layout numbers from R as the master
LOD = 'master'           # 'master' or 'runtime' (plain boxes, fewer segments)


def seed(n):
    R.seed(n)
    RJ.seed(n + 1)


def set_lod(lod):
    global LOD
    LOD = lod


def rj(a=0.0, b=1.0):
    return RJ.uniform(a, b)


def rnd(a=0.0, b=1.0):
    return R.uniform(a, b)


def chance(p):
    return R.random() < p


# ------------------------------------------------------------------ transforms
def frame(origin, x_axis, up=(0, 0, 1)):
    """A 4x4 matrix placing local X along x_axis (and local Z as close to `up` as possible)."""
    x = Vector(x_axis).normalized()
    u = Vector(up)
    if abs(x.dot(u.normalized())) > 0.98:
        u = Vector((0, 1, 0)) if abs(x.y) < 0.9 else Vector((1, 0, 0))
    y = u.cross(x).normalized()
    z = x.cross(y).normalized()
    M = Matrix(((x.x, y.x, z.x, 0), (x.y, y.y, z.y, 0), (x.z, y.z, z.z, 0), (0, 0, 0, 1)))
    M.translation = Vector(origin)
    return M


def rot(rx=0.0, ry=0.0, rz=0.0, at=(0, 0, 0)):
    M = Matrix.Rotation(rz, 4, 'Z') @ Matrix.Rotation(ry, 4, 'Y') @ Matrix.Rotation(rx, 4, 'X')
    M.translation = Vector(at)
    return M


# ------------------------------------------------------------------ templates
def _orient(V, F):
    """Make faces of a convex-ish template point away from its centre."""
    c = V.mean(axis=0)
    out = []
    for f in F:
        p = V[list(f)]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        if np.dot(n, p.mean(axis=0) - c) < 0:
            f = tuple(reversed(f))
        out.append(tuple(f))
    return out


_CB = None


def _chamfer_topology():
    global _CB
    if _CB:
        return _CB
    corners = [(i, j, k) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
    ci = {c: n for n, c in enumerate(corners)}

    def vid(c, a):
        return ci[c] * 3 + a
    F = []
    for a in range(3):
        u, v = [t for t in range(3) if t != a]
        for s in (-1, 1):
            quad = []
            for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                c = [0, 0, 0]
                c[a], c[u], c[v] = s, su, sv
                quad.append(vid(tuple(c), a))
            F.append(tuple(quad))
    for e in range(3):
        a, b = [t for t in range(3) if t != e]
        for sa in (-1, 1):
            for sb in (-1, 1):
                q = []
                for se, ax in ((-1, a), (1, a), (1, b), (-1, b)):
                    c = [0, 0, 0]
                    c[e], c[a], c[b] = se, sa, sb
                    q.append(vid(tuple(c), ax))
                F.append(tuple(q))
    for c in corners:
        F.append((vid(c, 0), vid(c, 1), vid(c, 2)))
    _CB = (corners, F)
    return _CB


def chamfer_box(sx, sy, sz, b=0.01):
    """A box centred on the origin with every edge chamfered by b: 24 verts, 26 faces."""
    if LOD == 'runtime':
        return plain_box(sx, sy, sz)
    corners, F = _chamfer_topology()
    h = (sx / 2, sy / 2, sz / 2)
    b = min(b, min(h) * 0.45)
    V = np.zeros((24, 3))
    for n, c in enumerate(corners):
        for a in range(3):
            V[n * 3 + a] = [c[t] * (h[t] if t == a else h[t] - b) for t in range(3)]
    return V, _orient(V, F)


def plain_box(sx, sy, sz):
    V = np.array([(x * sx / 2, y * sy / 2, z * sz / 2) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float)
    F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return V, _orient(V, F)


def cylinder(L, r1, r2=None, seg=8, cap=True):
    """A cylinder along local X from 0 to L."""
    r2 = r1 if r2 is None else r2
    if LOD == 'runtime':
        seg = max(3, (seg + 1) // 2)
    V = []
    for x, r in ((0.0, r1), (L, r2)):
        for i in range(seg):
            a = i / seg * math.tau
            V.append((x, math.cos(a) * r, math.sin(a) * r))
    F = [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)]
    if cap:
        F.append(tuple(range(seg)))
        F.append(tuple(range(seg, 2 * seg)))
    V = np.array(V, float)
    return V, _orient(V, F)


def ico(r, seg=6, rings=4, squash=1.0):
    if LOD == 'runtime':
        seg, rings = max(4, seg // 2), max(3, rings - 1)
    V = [(0, 0, -r * squash)]
    for j in range(1, rings):
        t = j / rings * math.pi - math.pi / 2
        for i in range(seg):
            a = i / seg * math.tau
            V.append((math.cos(a) * math.cos(t) * r, math.sin(a) * math.cos(t) * r, math.sin(t) * r * squash))
    V.append((0, 0, r * squash))
    F = []
    for i in range(seg):
        F.append((0, 1 + (i + 1) % seg, 1 + i))
    for j in range(rings - 2):
        o = 1 + j * seg
        for i in range(seg):
            F.append((o + i, o + (i + 1) % seg, o + seg + (i + 1) % seg, o + seg + i))
    top = len(V) - 1
    o = 1 + (rings - 2) * seg
    for i in range(seg):
        F.append((o + i, o + (i + 1) % seg, top))
    V = np.array(V, float)
    return V, _orient(V, F)


def grid(w, h, nu, nv):
    """A flat sheet in local XZ (X across 0..w, Z down 0..-h), nu x nv quads, facing -Y."""
    V = np.array([(i / nu * w, 0.0, -j / nv * h) for j in range(nv + 1) for i in range(nu + 1)], float)
    F = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)]
    return V, F


# ------------------------------------------------------------------ deformers (local space)
def jitter(V, amp):
    return V + np.array([[rj(-a, a) for a in amp] for _ in range(len(V))]) if len(V) else V


def warp(V, bend=0.0, twist=0.0, L=None):
    """Bend along local X (sag in Z) and twist about X: timber that is not machine-straight."""
    V = V.copy()
    x = V[:, 0]
    L = L or (x.max() - x.min()) or 1.0
    t = (x - x.min()) / L
    V[:, 2] += bend * np.sin(t * math.pi)
    if twist:
        ang = (t - 0.5) * twist
        y, z = V[:, 1].copy(), V[:, 2].copy()
        V[:, 1] = y * np.cos(ang) - z * np.sin(ang)
        V[:, 2] = y * np.sin(ang) + z * np.cos(ang)
    return V


# ------------------------------------------------------------------ buffers
class Buf:
    """Geometry collected per material."""

    def __init__(self, drop=()):
        self.parts = {}
        self.drop = set(drop)

    def add(self, mat, VF, M=None, var=None, wear=0.0, lc_scale=1.0, smooth=False, lc=None):
        if mat in self.drop:   # still consume the same random numbers as a kept element
            rnd(), rnd(), rnd()
            if var is None:
                rnd()
            return 0
        V, F = VF
        V = np.asarray(V, float)
        p = self.parts.setdefault(mat, dict(V=[], F=[], lc=[], var=[], wear=[], n=0, smooth=smooth))
        off = np.array([rnd(0, 7), rnd(0, 7), rnd(0, 7)])
        lc = (V if lc is None else np.asarray(lc, float)) * lc_scale + off
        if M is not None:
            A = np.array(M)
            V = V @ A[:3, :3].T + A[:3, 3]
        n = p['n']
        p['V'].append(V)
        p['F'].extend(tuple(i + n for i in f) for f in F)
        p['lc'].append(lc)
        v = rnd() if var is None else var
        p['var'].append(np.full(len(V), v))
        w = np.asarray(wear, float)
        p['wear'].append(np.full(len(V), float(w.ravel()[0])) if w.size == 1 else w.ravel())
        p['n'] = n + len(V)
        return n

    def tri_count(self):
        t = 0
        for p in self.parts.values():
            t += sum(len(f) - 2 for f in p['F'])
        return t

    def build(self, collection=None, prefix=''):
        """Make one Blender object per material. Returns {mat: object}."""
        coll = collection or bpy.context.scene.collection
        out = {}
        for mat, p in self.parts.items():
            if not p['n']:
                continue
            V = np.concatenate(p['V'])
            me = bpy.data.meshes.new(prefix + mat)
            me.from_pydata(V.tolist(), [], p['F'])
            for name, data, kind in (('lc', np.concatenate(p['lc']), 'FLOAT_VECTOR'),
                                     ('var', np.concatenate(p['var']), 'FLOAT'), ('wear', np.concatenate(p['wear']), 'FLOAT')):
                a = me.attributes.new(name, kind, 'POINT')
                a.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'value', data.ravel().astype(np.float32))
            me.validate(clean_customdata=False)
            me.polygons.foreach_set('use_smooth', [p['smooth']] * len(me.polygons))
            ob = bpy.data.objects.new(prefix + mat, me)
            coll.objects.link(ob)
            out[mat] = ob
        return out


def recalc_normals(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


# ------------------------------------------------------------------ convenience
def beam_between(buf, mat, a, b, w, h=None, bevel=0.008, rough=1.0, wear=0.0, up=(0, 0, 1), ext=0.0, smooth=False):
    """A squared, slightly irregular timber from a to b (w wide, h deep), long axis = local X."""
    a, b = Vector(a), Vector(b)
    d = b - a
    L = d.length + ext * 2
    h = h or w
    V, F = chamfer_box(L, w, h, bevel)
    V = warp(V, bend=rnd(-0.006, 0.006) * rough * L, twist=rnd(-0.06, 0.06) * rough)
    V = jitter(V, (0.002 * rough, 0.004 * rough, 0.004 * rough))
    M = frame((a + b) / 2, d, up)
    return buf.add(mat, (V, F), M, wear=wear, smooth=smooth)


def box_at(buf, mat, size, center, rz=0.0, bevel=0.008, wear=0.0, rx=0.0, ry=0.0, j=0.0):
    V, F = chamfer_box(*size, bevel)
    if j:
        V = jitter(V, (j, j, j))
    return buf.add(mat, (V, F), rot(rx, ry, rz, center), wear=wear)


def rod(buf, mat, a, b, r1, r2=None, seg=8, wear=0.0, smooth=True, cap=True):
    a, b = Vector(a), Vector(b)
    d = b - a
    V, F = cylinder(d.length, r1, r2, seg, cap)
    return buf.add(mat, (V, F), frame(a, d), wear=wear, smooth=smooth)
