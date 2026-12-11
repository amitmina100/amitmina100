"""Standard war-elephant equipment, fitted to the animal's actual surface.

Everything that touches the elephant is placed by measuring the body mesh (BVH ray casts and
closest-point queries), so it sits on the skin instead of floating or cutting into it:
  saddle cloth  a sheet marched down each side from the spine, following the skin while the
                surface faces up and hanging free once the body curves under; folds grow toward the
                hem; gold embroidered border and faction panel come from its UVs; tassels on the hem;
  pad (gaddi)   a quilted cushion under the howdah;
  harness       girth band and chest band (rays cast inward onto body + cloth), crupper to the tail,
                neck rope for the mahout's feet; brass buckles and rivets along the straps; a bell;
  howdah        planked wooden box: floor, corner and middle posts with turned finials, top rails,
                side brackets down to the pad, rope lashings to the girth.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .anatomy import _tube_mesh, to_object
from .sdf import catmull

DEPS = None


def bvh_of(*objs):
    dg = bpy.context.evaluated_depsgraph_get()
    return [BVHTree.FromObject(o, dg) for o in objs]


def cast_in(trees, origin, direction):
    """Outermost hit along a ray (the first surface met coming from outside) among several BVHs."""
    best = None
    for t in trees:
        h = t.ray_cast(Vector(origin), Vector(direction))
        if h[0] is not None and (best is None or h[3] < best[3]):
            best = h
    return best


# --------------------------------------------------------------------------- drape
def drape(body_tree, y0, y1, nu, length_fn, ds=0.012, off=0.012, fold_amp=0.02, fold_lam=0.11, seed=0):
    """A cloth sheet over the back. For each of nu+1 columns (y from y0 to y1) a path is marched from
    the spine down both sides: it follows the skin while the skin faces up, then hangs, pushed out of
    the body (legs, shoulders) wherever it would pass inside. length_fn(u) is the drop from the spine
    to the hem at column u in [0,1]. Returns verts (rows x cols), per-vertex (u, v) and hang amount."""
    rng = np.random.default_rng(seed)
    phase = rng.uniform(0, 2 * math.pi, 4)
    cols = []
    for i in range(nu + 1):
        u = i / nu
        y = y0 + (y1 - y0) * u
        top = body_tree.ray_cast(Vector((0, y, 3)), Vector((0, 0, -1)))[0]
        L = length_fn(u)
        n_steps = int(L / ds)
        col = {}
        for s in (1, -1):
            p = top + Vector((0, 0, off))
            path = [(Vector(p), 0.0)]
            hanging = 0.0
            for k in range(n_steps):
                loc, nrm, _, _ = body_tree.find_nearest(p)
                if hanging == 0.0 and nrm.z > 0.08:
                    t = Vector((s * nrm.z, 0, -s * nrm.x))
                    if t.length < 1e-6:
                        t = Vector((s, 0, 0))
                    t.normalize()
                    p = p + t * ds
                    loc, nrm, _, _ = body_tree.find_nearest(p)
                    p = loc + nrm * off
                else:
                    hanging += ds
                    p = p + Vector((s * 0.06 * ds, 0, -ds))   # falls, with a slight outward flare
                    loc, nrm, _, _ = body_tree.find_nearest(p)
                    if (p - loc).dot(nrm) < off:              # never inside the body
                        p = loc + nrm * off
                path.append((Vector(p), hanging))
            col[s] = path
        cols.append(col)
    # resample every side path to the same row count by arc length, so row j is the same fraction of
    # the drop in every column (the spine is always the middle row)
    K = max(len(c[s]) for c in cols for s in (1, -1)) - 1
    res = []
    for col in cols:
        out = {}
        for s in (1, -1):
            P = np.array([tuple(p) for p, _ in col[s]])
            Hh = np.array([h for _, h in col[s]])
            arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
            f = np.linspace(0, arc[-1], K + 1)
            Q = np.stack([np.interp(f, arc, P[:, k]) for k in range(3)], axis=1)
            out[s] = [(Vector(q), float(h)) for q, h in zip(Q, np.interp(f, arc, Hh))]
        cols_rows = list(reversed(out[-1]))[:-1] + out[1]          # right hem .. spine .. left hem
        res.append(cols_rows)
    cols = res
    nv = len(cols[0])
    V = np.zeros((nv, nu + 1, 3))
    H = np.zeros((nv, nu + 1))
    for i, rows in enumerate(cols):
        m = len(rows)
        for j in range(nv):
            p, h = rows[min(j, m - 1)]
            V[j, i] = p
            H[j, i] = h
    # folds: grow with the hanging length, a gentle sway along y, shallower near the corners
    Y = V[:, :, 1]
    side = np.sign(V[:, :, 0])
    hang = np.clip(H / 0.18, 0, 1)
    wave = np.sin(2 * math.pi * Y / fold_lam + phase[0]) + 0.45 * np.sin(2 * math.pi * Y / (fold_lam * 0.47) + phase[1])
    V[:, :, 0] += side * fold_amp * hang ** 1.3 * (0.6 + 0.4 * wave)
    V[:, :, 1] += 0.012 * hang * np.sin(2 * math.pi * V[:, :, 2] / 0.2 + phase[2])
    jj = np.arange(nv)[:, None] * np.ones((1, nu + 1))
    UV = np.stack([np.ones((nv, 1)) * np.linspace(0, 1, nu + 1)[None, :], jj / (nv - 1)], axis=-1)
    return V, UV, H


def grid_object(name, V, UV, thick=0.0, mat=None):
    nv, nu1 = V.shape[:2]
    verts = V.reshape(-1, 3)
    F = []
    for j in range(nv - 1):
        for i in range(nu1 - 1):
            a = j * nu1 + i
            F.append((a, a + 1, a + nu1 + 1, a + nu1))
    ob = to_object(name, verts, [list(f) for f in F])
    uvl = ob.data.uv_layers.new(name='UVMap')
    uvf = UV.reshape(-1, 2)
    for poly in ob.data.polygons:
        for li in poly.loop_indices:
            uvl.data[li].uv = uvf[ob.data.loops[li].vertex_index]
    if thick:
        m = ob.modifiers.new('sol', 'SOLIDIFY')
        m.thickness = thick
        m.offset = 1.0
    if mat:
        ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


# --------------------------------------------------------------------------- straps and ropes
def ring_path(trees, centre, u, v, n=72, off=0.004, keep=None, outward=False):
    """A loop around the body in the plane (u, v) through centre: rays cast inward from outside (the
    outermost surface, so straps go over cloth), or with outward=True from the centre out (skin only)."""
    pts, nrms = [], []
    c = Vector(centre)
    for k in range(n):
        a = 2 * math.pi * k / n
        d = Vector(u) * math.cos(a) + Vector(v) * math.sin(a)
        if keep and not keep(a):
            continue
        if outward:
            h = trees[0].ray_cast(c, d)
            h = h if h[0] is not None else None
        else:
            h = cast_in(trees, c + d * 2.5, -d)
        if h is None:
            continue
        pts.append(h[0] + h[1] * off)
        nrms.append(Vector(h[1]))
    return pts, nrms


def strap_mesh(name, pts, nrms, width, thick, closed=True, mat=None):
    """A flat strap following pts with its face on the surface normals."""
    n = len(pts)
    V, F = [], []
    for i in range(n):
        p, nrm = pts[i], nrms[i].normalized()
        nxt, prv = pts[(i + 1) % n if closed else min(i + 1, n - 1)], pts[(i - 1) % n if closed else max(i - 1, 0)]
        t = (nxt - prv).normalized()
        b = t.cross(nrm).normalized()
        for dz, dw in ((0, -1), (0, 1), (1, 1), (1, -1)):
            V.append(p + b * (width / 2 * dw) + nrm * (thick * dz))
    m = n if closed else n - 1
    for i in range(m):
        a, c = i * 4, ((i + 1) % n) * 4
        for k in range(4):
            F.append((a + k, a + (k + 1) % 4, c + (k + 1) % 4, c + k))
    if not closed:
        F += [(0, 1, 2, 3), ((n - 1) * 4 + 3, (n - 1) * 4 + 2, (n - 1) * 4 + 1, (n - 1) * 4)]
    ob = to_object(name, np.array([tuple(v) for v in V]), [list(f) for f in F])
    if mat:
        ob.data.materials.append(mat)
    return ob


def rope(name, pts, radius, mat=None, closed=False, twist=True):
    P = [tuple(p) for p in pts]
    if closed:
        P = P + [P[0]]
    C, R = catmull(P, [radius] * len(P), max(8, len(P) * 3))
    V, F = _tube_mesh(C, R, 8, cap_end=False)
    if twist:
        # a laid-rope look: three strands as a helical bulge
        V = np.array(V)
        n = len(C)
        for i in range(n):
            for k in range(8):
                ang = 2 * math.pi * k / 8 + i * 0.9
                V[i * 8 + k] += (V[i * 8 + k] - C[i]) * 0.18 * math.cos(3 * ang)
    ob = to_object(name, V, F)
    if mat:
        ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def studs(name, pts, nrms, r, mat=None, every=1, squash=0.5):
    """Dome-headed rivets/studs at points along a strap."""
    bm = bmesh.new()
    for i in range(0, len(pts), every):
        p, nrm = pts[i], nrms[i].normalized()
        m = bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=6, radius=r)
        vs = m['verts']
        rot = nrm.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        for v in vs:
            v.co = rot @ Vector((v.co.x, v.co.y, v.co.z * squash)) + p
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if mat:
        ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def box_at(bm, centre, size, frame=None, bevel=0.0):
    """A box into bmesh `bm` at centre with half sizes, oriented by a 3x3 frame (columns x, y, z)."""
    m = bmesh.ops.create_cube(bm, size=1.0)
    vs = m['verts']
    F = frame if frame is not None else np.eye(3)
    for v in vs:
        loc = np.array([v.co.x * size[0] * 2, v.co.y * size[1] * 2, v.co.z * size[2] * 2])
        w = F @ loc + np.array(centre)
        v.co = Vector(w)
    return vs


def bm_object(name, bm, mat=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if mat:
        ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = smooth
    return ob


def lathe(bm, base, profile, seg=12):
    """A turned shape (finial, post top) around a vertical axis: profile [(dz, r)]."""
    rings = []
    for dz, r in profile:
        ring = [bm.verts.new((base[0] + r * math.cos(2 * math.pi * k / seg), base[1] + r * math.sin(2 * math.pi * k / seg), base[2] + dz))
                for k in range(seg)]
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
    top = bm.verts.new((base[0], base[1], base[2] + profile[-1][0] + 0.002))
    for k in range(seg):
        bm.faces.new((rings[-1][k], rings[-1][(k + 1) % seg], top))


# --------------------------------------------------------------------------- the pieces
HOWDAH = dict(y=0.02, half_x=0.285, half_y=0.29, wall=0.34)


def saddle_cloth(body, M, seed=1):
    t = bvh_of(body)[0]
    # longest in the middle of each side, the front and back corners cut up and rounded
    def length(u):
        return 0.66 + 0.2 * math.sin(math.pi * u) ** 0.5
    V, UV, H = drape(t, -0.3, 0.34, 52, length, off=0.016, seed=seed)
    cloth = grid_object('saddle_cloth', V, UV, thick=0.007, mat=M['team_cloth'])
    cloth['hang'] = float(H.max())
    # tassels along both hems: a cord, a gold bead and a fringe
    bm = bmesh.new()
    for row in (0, V.shape[0] - 1):
        for i in range(1, V.shape[1] - 1, 3):
            p = V[row, i]
            s = math.copysign(1, p[0])
            top = Vector(p) + Vector((s * 0.004, 0, -0.002))
            lathe(bm, (top.x, top.y, top.z - 0.075), [(0.0, 0.004), (0.02, 0.012), (0.045, 0.006), (0.055, 0.009), (0.062, 0.006), (0.075, 0.002)], 8)
    tassels = bm_object('tassels', bm, M['gold_thread'], smooth=True)
    return cloth, tassels, V


def pad(body, M):
    """Quilted cushion (gaddi) under the howdah: a thick padded drape, shorter than the cloth."""
    t = bvh_of(body)[0]
    hy = HOWDAH['y']
    V, UV, H = drape(t, hy - HOWDAH['half_y'] - 0.03, hy + HOWDAH['half_y'] + 0.03, 24, lambda u: 0.3, off=0.03, fold_amp=0.0)
    # puff it up: quilting bulges between stitch lines
    UVf = UV
    q = (np.sin(UVf[..., 0] * math.pi * 10) ** 2) * (np.sin(UVf[..., 1] * math.pi * 14) ** 2)
    nrm = V - np.array([0, 0, 1.0])
    nrm[..., 1] = 0
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    V = V + nrm * (0.012 * q)[..., None]
    ob = grid_object('pad', V, UV, thick=0.02, mat=M['quilt'])
    return ob


def harness(body, cloth, M):
    trees = bvh_of(body, cloth)
    objs = []
    hy = HOWDAH['y']
    # girth band over the cloth, just behind the howdah's front edge, and one behind it
    for k, y in enumerate((hy - 0.1, hy + 0.16)):
        pts, nrms = ring_path(trees, (0, y, 1.05), (1, 0, 0), (0, 0, 1), n=96, off=0.003)
        objs.append(strap_mesh(f'girth_{k}', pts, nrms, 0.045, 0.008, mat=M['leather']))
        objs.append(studs(f'girth_studs_{k}', [p + n * 0.008 for p, n in zip(pts, nrms)], nrms, 0.006, M['brass'], every=4))
    # chest band: round the front of the chest, tilted up toward the withers
    # breast collar: round the front of the chest between the two ends of the front girth
    v = Vector((0, -1, 0.15)).normalized()
    pts, nrms = ring_path(trees, (0, hy - 0.1, 1.02), (1, 0, 0), tuple(v), n=120, off=0.004, outward=True,
                          keep=lambda a: -0.05 < a < math.pi + 0.05)
    order = sorted(range(len(pts)), key=lambda i: math.atan2(-(pts[i].y - (hy - 0.1)), pts[i].x))
    pts, nrms = [pts[i] for i in order], [nrms[i] for i in order]
    objs.append(strap_mesh('chest_band', pts, nrms, 0.04, 0.008, closed=False, mat=M['leather']))
    objs.append(studs('chest_studs', [p + n * 0.008 for p, n in zip(pts, nrms)], nrms, 0.0065, M['brass'], every=3))
    # crupper: from the howdah back along the spine to a loop under the tail
    crup = []
    for y in np.linspace(hy + 0.27, 0.6, 16):
        h = cast_in(trees, (0, y, 3), (0, 0, -1))
        crup.append((h[0] + h[1] * 0.004, Vector(h[1])))
    objs.append(strap_mesh('crupper', [c[0] for c in crup], [c[1] for c in crup], 0.035, 0.007, closed=False, mat=M['leather']))
    # neck rope for the mahout's feet, behind the ears
    pts, nrms = ring_path(trees, (0, -0.6, 1.17), (1, 0, 0), tuple(Vector((0, 0.35, 1)).normalized()), n=60, off=0.012)
    objs.append(rope('neck_rope', pts, 0.011, M['rope'], closed=True))
    # a bronze bell hanging under the throat from the neck rope
    low = min(pts, key=lambda p: p.z)
    bm = bmesh.new()
    lathe(bm, (low.x, low.y - 0.01, low.z - 0.1), [(0.0, 0.035), (0.01, 0.038), (0.03, 0.03), (0.07, 0.024), (0.09, 0.012), (0.1, 0.006)], 16)
    objs.append(bm_object('bell', bm, M['bronze'], smooth=True))
    objs.append(rope('bell_cord', [low, low + Vector((0, -0.01, -0.03))], 0.005, M['rope']))
    return objs


def howdah(body, M, top_z=None, over=()):
    t = bvh_of(body)[0]
    trees = bvh_of(body, *over)
    H = HOWDAH
    hy, hx, hl, wall = H['y'], H['half_x'], H['half_y'], H['wall']
    top = t.ray_cast(Vector((0, hy, 3)), Vector((0, 0, -1)))[0].z
    floor = top + 0.07 if top_z is None else top_z
    objs = []
    bm = bmesh.new()
    # floor boards (across), side planks (along), posts, rails
    n_fb = 9
    for i in range(n_fb):
        y = hy - hl + (i + 0.5) * (2 * hl / n_fb)
        box_at(bm, (0, y, floor), (hx, hl / n_fb * 0.96, 0.012))
    for s in (1, -1):
        n_pl = int((wall - 0.02) / 0.042)
        for k in range(n_pl):                                         # side planks, slightly irregular
            z = floor + 0.03 + k * 0.042
            box_at(bm, (s * (hx - 0.008), hy, z), (0.009, hl - 0.012, 0.019 - 0.002 * (k % 2)))
        for k in range(n_pl):                                         # end planks
            z = floor + 0.03 + k * 0.042
            box_at(bm, (0, hy + s * (hl - 0.008), z), (hx - 0.012, 0.009, 0.019))
    wood = bm_object('howdah_boards', bm, M['wood'])
    objs.append(wood)
    bm = bmesh.new()
    posts = [(sx * hx, hy + sy * hl) for sx in (1, -1) for sy in (1, -1)] + [(sx * hx, hy) for sx in (1, -1)]
    for (x, y) in posts:
        box_at(bm, (x, y, floor + wall / 2 + 0.01), (0.017, 0.017, wall / 2 + 0.02))
    for s in (1, -1):                                                 # top rails
        box_at(bm, (s * hx, hy, floor + wall + 0.03), (0.02, hl + 0.02, 0.012))
        box_at(bm, (0, hy + s * hl, floor + wall + 0.03), (hx + 0.02, 0.02, 0.012))
        box_at(bm, (s * hx, hy, floor - 0.012), (0.022, hl + 0.03, 0.016))   # bearers under the floor
    objs.append(bm_object('howdah_frame', bm, M['dwood']))
    bm = bmesh.new()
    for (x, y) in posts:
        lathe(bm, (x, y, floor + wall + 0.042), [(0, 0.014), (0.012, 0.02), (0.022, 0.012), (0.04, 0.016), (0.058, 0.006), (0.07, 0.001)], 12)
    objs.append(bm_object('howdah_finials', bm, M['brass'], smooth=True))
    # brackets: diagonal struts from the frame down to the pad on each side
    bm = bmesh.new()
    for s in (1, -1):
        for y in (hy - hl * 0.7, hy + hl * 0.7):
            a = Vector((s * hx, y, floor - 0.01))
            h = t.ray_cast(Vector((s * 2.0, y, floor - 0.12)), Vector((-s, 0, 0)))
            b = h[0] + h[1] * 0.04 if h[0] else Vector((s * (hx + 0.08), y, floor - 0.12))
            d = b - a
            mid = (a + b) / 2
            zax = d.normalized()
            xax = Vector((0, 1, 0)).cross(zax).normalized()
            yax = zax.cross(xax)
            frame = np.array([list(xax), list(yax), list(zax)]).T
            box_at(bm, tuple(mid), (0.012, 0.014, d.length / 2), frame)
    objs.append(bm_object('howdah_brackets', bm, M['dwood']))
    # rope lashings: from each corner down the flank to the girth, and criss-cross on the end walls
    for sx in (1, -1):
        for sy, gy in ((-1, hy - 0.1), (1, hy + 0.16)):                # down to the two girths
            a = Vector((sx * hx, gy, floor + 0.01))
            pts = [a]
            for k in range(1, 9):
                z = floor - 0.04 - k * 0.045
                h = cast_in(trees, (sx * 2.0, a.y, z), (-sx, 0, 0))
                if h is not None:
                    pts.append(h[0] + h[1] * 0.008)
            if len(pts) > 2:
                objs.append(rope(f'lash_{sx}_{sy}', pts, 0.006, M['rope']))
    for sy in (1, -1):
        y = hy + sy * (hl + 0.012)
        objs.append(rope(f'xlash_a{sy}', [(-hx, y, floor + 0.03), (0, y, floor + wall * 0.5), (hx, y, floor + wall - 0.01)], 0.004, M['rope']))
        objs.append(rope(f'xlash_b{sy}', [(hx, y, floor + 0.03), (0, y, floor + wall * 0.5), (-hx, y, floor + wall - 0.01)], 0.004, M['rope']))
    for o in objs:
        o['floor'] = floor
    return objs, floor


def build_standard(parts, M, riders=True):
    from . import riders as RD
    body = parts['body']
    cloth, tassels, CV = saddle_cloth(body, M)
    p = pad(body, M)
    hz = harness(body, cloth, M)
    hw, floor = howdah(body, M, over=(cloth, p))
    out = dict(cloth=cloth, tassels=tassels, pad=p, harness=hz, howdah=hw, floor=floor)
    if riders:
        out['riders'] = RD.build_riders(body, out, M)
    return out
