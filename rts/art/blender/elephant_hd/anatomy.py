"""The unarmoured Asian elephant: anatomical master.

Units are game tiles (1 = one map tile); the animal faces -Y, Blender Z is up, the soles rest on
z = 0. Shoulder height about 1.3 (a footman is about 0.9 tall).

Asian-elephant traits modelled here, from field references of Elephas maximus:
- the highest point is the twin-domed head, with a groove between the domes;
- the back is convex (arched), highest behind the withers, sloping to a low tail set;
- the ears are smaller than an African elephant's, rounded, with the top edge folding forward;
- a single finger-like process on the upper lip of the trunk tip;
- five toenails on the fore feet, four on the hind;
- sunken temples, a short neck, a deep chest and columnar legs with the elbow behind the body
  line and the stifle low on the hind leg.

Everything here is a pure function of the parameters, so the master is reproducible.
"""
import math

import bmesh
import bpy
import numpy as np

from .sdf import Field, catmull, fbm, vnoise

# --------------------------------------------------------------------------- proportions
# (x is the left-side offset; the right side mirrors it with a little asymmetry, see ASYM)
P = dict(
    voxel=0.0058,
    # trunk centreline from the forehead base to the tip (left/right x = 0)
    trunk=[(0.0, -0.94, 1.1), (0.0, -1.01, 0.9), (0.0, -1.045, 0.68), (0.004, -1.035, 0.47),
           (0.01, -1.005, 0.3), (0.014, -1.01, 0.19), (0.012, -1.06, 0.135)],
    trunk_r=[0.132, 0.106, 0.085, 0.069, 0.057, 0.048, 0.041],
    tail=[(0.0, 0.64, 1.1), (0.0, 0.69, 0.98), (0.004, 0.715, 0.8), (0.01, 0.72, 0.62)],
    tail_r=[0.034, 0.022, 0.015, 0.011],
    front=dict(x=0.215, y=-0.33),
    hind=dict(x=0.2, y=0.37),
)
# small left/right differences so the animal is not mirror-perfect
ASYM = dict(front_dy=0.012, hind_dy=-0.01, dome_dz=0.008, ear_tilt=0.05, tusk_len=0.94)


def leg_points(front, side, asym=0.0):
    """Shoulder/hip to sole: joint centres and radii for one leg (side = +1 left, -1 right)."""
    if front:
        x, y = P['front']['x'] * side, P['front']['y'] + asym
        pts = [(x * 0.82, y - 0.02, 1.08), (x * 0.98, y + 0.01, 0.84), (x, y + 0.035, 0.62),   # shoulder, upper arm, elbow
               (x, y + 0.005, 0.44), (x * 1.0, y - 0.005, 0.29),                              # forearm, wrist (carpus)
               (x * 1.01, y - 0.01, 0.14), (x * 1.02, y - 0.015, 0.045)]                      # pastern, foot
        rad = [0.21, 0.175, 0.142, 0.126, 0.11, 0.114, 0.134]
    else:
        x, y = P['hind']['x'] * side, P['hind']['y'] + asym
        pts = [(x * 0.84, y - 0.02, 1.08), (x * 0.98, y - 0.05, 0.8), (x, y - 0.075, 0.55),    # hip, thigh, stifle (knee, low and forward)
               (x, y - 0.03, 0.4), (x, y + 0.03, 0.26),                                       # shank, hock (heel back)
               (x * 1.005, y + 0.01, 0.13), (x * 1.01, y + 0.005, 0.045)]
        rad = [0.22, 0.182, 0.138, 0.118, 0.102, 0.106, 0.124]
    return pts, rad


def build_field():
    v = P['voxel']
    f = Field((-0.48, -1.16, -0.02), (0.48, 0.82, 1.66), v)
    # ---- torso: chest, barrel, belly, rump and the arched back
    f.ellipsoid((0, -0.3, 0.99), (0.315, 0.3, 0.345), k=0.0)
    f.ellipsoid((0, -0.02, 1.0), (0.335, 0.37, 0.34), k=0.12)
    f.ellipsoid((0, 0.02, 0.86), (0.305, 0.36, 0.22), k=0.1)          # belly, slightly rounded and low
    f.ellipsoid((0, 0.34, 1.0), (0.325, 0.28, 0.31), k=0.12)          # rump
    f.ellipsoid((0, 0.5, 0.96), (0.25, 0.17, 0.25), k=0.1)            # buttocks, rounding to the tail set
    f.tube([(0, -0.5, 1.15), (0, -0.25, 1.23), (0, 0.05, 1.255), (0, 0.32, 1.2), (0, 0.54, 1.07)],
           [0.2, 0.24, 0.255, 0.24, 0.17], k=0.24, k_join=0.0)       # spine: convex back line, broad and blended
    for s in (1, -1):
        f.ellipsoid((0.16 * s, -0.36, 1.05), (0.15, 0.2, 0.28), k=0.09)          # shoulder (scapula) mass
        f.ellipsoid((0.15 * s, 0.42, 1.07), (0.14, 0.2, 0.25), k=0.09)           # haunch
        f.ellipsoid((0.11 * s, 0.43, 1.24), (0.06, 0.09, 0.05), k=0.05)          # pelvic bones under the skin
        f.ellipsoid((0.27 * s, 0.02, 0.97), (0.06, 0.28, 0.18), k=0.12)           # flank / rib cage swell
    # ---- neck: short and thick
    f.ellipsoid((0, -0.56, 1.13), (0.22, 0.16, 0.27), k=0.1)
    # ---- head: twin domes, forehead, cheeks, lower lip
    f.ellipsoid((0, -0.735, 1.26), (0.21, 0.21, 0.255), k=0.09)        # cranium
    for s in (1, -1):
        dz = ASYM['dome_dz'] if s < 0 else 0.0
        f.ellipsoid((0.082 * s, -0.755, 1.435 + dz), (0.115, 0.13, 0.125), k=0.06)  # twin domes
        f.ellipsoid((0.125 * s, -0.83, 1.09), (0.085, 0.11, 0.11), k=0.06)       # cheek
        f.ellipsoid((0.105 * s, -0.86, 1.28), (0.07, 0.07, 0.09), k=0.05)        # brow, above the eye
    f.ellipsoid((0, -0.885, 1.2), (0.14, 0.12, 0.21), k=0.07)          # forehead falling to the trunk
    for s in (1, -1):
        f.ellipsoid((0.098 * s, -0.9, 1.03), (0.052, 0.06, 0.055), k=0.03)       # tusk sheath in the upper lip
    f.ellipsoid((0, -0.875, 0.985), (0.075, 0.075, 0.06), k=0.035)     # lower lip, under the trunk
    f.ellipsoid((0, -0.8, 0.98), (0.1, 0.1, 0.07), k=0.06)             # lower jaw
    # groove between the domes, sunken temples, eye sockets, mouth corners
    f.ellipsoid((0, -0.76, 1.53), (0.018, 0.12, 0.06), k=0.035, mode='sub')
    for s in (1, -1):
        f.ellipsoid((0.19 * s, -0.71, 1.27), (0.045, 0.08, 0.07), k=0.05, mode='sub')
        f.ellipsoid((0.152 * s, -0.865, 1.205), (0.02, 0.032, 0.017), k=0.016, mode='sub')
        # eyelids: a heavy hooded upper lid and a softer lower one, leaving an almond opening
        f.ellipsoid((0.151 * s, -0.864, 1.222), (0.019, 0.036, 0.012), k=0.012)
        f.ellipsoid((0.152 * s, -0.866, 1.188), (0.016, 0.031, 0.01), k=0.012)
        # mouth corner fold running back from under the trunk
        f.round_cone((0.06 * s, -0.9, 0.995), (0.11 * s, -0.8, 0.975), 0.012, 0.006, k=0.01, mode='sub')
        f.ellipsoid((0.07 * s, -0.885, 1.005), (0.03, 0.03, 0.012), k=0.015, mode='sub')
    # ---- trunk: a spline tube, plus the finger on the tip's upper lip and two nostrils
    f.tube(P['trunk'], P['trunk_r'], k=0.06, k_join=0.0, samples=60)
    tip, pre = np.array(P['trunk'][-1]), np.array(P['trunk'][-2])
    ax = (tip - pre) / np.linalg.norm(tip - pre)
    f.ellipsoid(tuple(tip + ax * 0.03 + np.array([0, -0.012, 0.0])), (0.018, 0.022, 0.03), k=0.012)  # finger
    for s in (1, -1):
        f.ellipsoid(tuple(tip + ax * 0.035 + np.array([0.014 * s, 0.008, -0.005])), (0.0095, 0.0095, 0.02), k=0.006, mode='sub')
    # ---- tail (the tuft is separate hair geometry)
    f.tube(P['tail'], P['tail_r'], k=0.05, k_join=0.0, samples=24)
    # ---- legs
    for front in (True, False):
        for s in (1, -1):
            asym = (ASYM['front_dy'] if front else ASYM['hind_dy']) if s < 0 else 0.0
            pts, rad = leg_points(front, s, asym)
            f.tube(pts, rad, k=0.1, k_join=0.0, samples=40)
            x, y = pts[-1][0], pts[-1][1]
            # broad round sole pad, a little wider at the front of the foot; elbow / heel point
            f.ellipsoid((x, y - (0.012 if front else 0.0), 0.05), (0.142 if front else 0.13, 0.15 if front else 0.14, 0.06), k=0.035)
            if front:
                f.ellipsoid((pts[2][0], pts[2][1] + 0.06, 0.63), (0.085, 0.07, 0.09), k=0.05)     # olecranon (elbow)
            else:
                f.ellipsoid((pts[4][0], pts[4][1] + 0.05, 0.27), (0.06, 0.05, 0.07), k=0.04)      # heel of the hock
                f.ellipsoid((pts[2][0], pts[2][1] - 0.04, 0.56), (0.08, 0.06, 0.08), k=0.05)      # kneecap
    f.halfspace_floor(0.0, k=0.012)
    return f


# --------------------------------------------------------------------------- mesh utilities
def to_object(name, V, F, collection=None):
    me = bpy.data.meshes.new(name)
    if isinstance(F, list):   # mixed quads and triangles
        me.from_pydata([tuple(map(float, v)) for v in V], [], [tuple(f) for f in F])
        me.validate()
        me.shade_smooth()
        ob = bpy.data.objects.new(name, me)
        (collection or bpy.context.scene.collection).objects.link(ob)
        return ob
    me.vertices.add(len(V))
    me.vertices.foreach_set('co', V.astype(np.float32).ravel())
    me.loops.add(F.size)
    me.loops.foreach_set('vertex_index', F.astype(np.int32).ravel())
    me.polygons.add(len(F))
    me.polygons.foreach_set('loop_start', np.arange(0, F.size, F.shape[1], dtype=np.int32))
    me.polygons.foreach_set('loop_total', np.full(len(F), F.shape[1], dtype=np.int32))
    me.update(calc_edges=True)
    me.validate()
    me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def vertex_normals(V, F):
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    N = np.zeros_like(V)
    for i in range(3):
        np.add.at(N, F[:, i], fn)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)


def neighbours(V, F):
    from scipy import sparse
    n = len(V)
    i = np.concatenate([F[:, 0], F[:, 1], F[:, 2], F[:, 1], F[:, 2], F[:, 0]])
    j = np.concatenate([F[:, 1], F[:, 2], F[:, 0], F[:, 0], F[:, 1], F[:, 2]])
    A = sparse.coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    A.data[:] = 1.0
    deg = np.asarray(A.sum(1)).ravel()
    return A, deg


def taubin(V, F, iters=6, lam=0.5, mu=-0.53, A=None, deg=None):
    """Volume-preserving smoothing: removes voxel stepping without shrinking the animal."""
    if A is None:
        A, deg = neighbours(V, F)
    for _ in range(iters):
        for w in (lam, mu):
            avg = (A @ V) / deg[:, None]
            V = V + w * (avg - V)
    return V


# --------------------------------------------------------------------------- sculpted skin folds
def _closest_on_polyline(X, C):
    """For points X (n,3) and a polyline C (m,3): arclength parameter, distance, segment tangent."""
    seg = C[1:] - C[:-1]
    L = np.linalg.norm(seg, axis=1)
    cum = np.concatenate([[0], np.cumsum(L)])
    best_d = np.full(len(X), np.inf)
    best_s = np.zeros(len(X))
    best_t = np.zeros((len(X), 3))
    for i in range(len(seg)):
        t = np.clip(((X - C[i]) @ seg[i]) / (L[i] ** 2), 0, 1)
        q = C[i] + t[:, None] * seg[i]
        d = np.linalg.norm(X - q, axis=1)
        m = d < best_d
        best_d[m] = d[m]
        best_s[m] = cum[i] + t[m] * L[i]
        best_t[m] = seg[i] / L[i]
    return best_s, best_d, best_t, cum[-1]


def groove(x, sharp=3.0):
    """Periodic crease profile: 0 on the skin between folds, 1 at the bottom of a crease."""
    c = 0.5 + 0.5 * np.cos(2 * np.pi * x)
    return c ** sharp


def sculpt(V, F, seed=3):
    """Macro and medium skin detail as real geometry: trunk rings, joint folds, neck and shoulder
    creases, flank folds, plus a low-frequency organic swell so no surface is perfectly smooth."""
    N = vertex_normals(V, F)
    disp = np.zeros(len(V))
    # organic irregularity (large) and a soft crease network (medium)
    disp += 0.006 * fbm(V, 3.0, 3, seed)
    net = 1 - np.abs(fbm(V + 3.1, 16.0, 3, seed + 5))
    disp -= 0.0008 * np.clip((net - 0.85) / 0.15, 0, 1) ** 2

    # trunk: transverse rings, deep on the upper (front) surface, fading toward the tip and on the underside
    C, R = catmull(P['trunk'], P['trunk_r'], 80)
    s, d, tan, Ltot = _closest_on_polyline(V, C)
    idx = np.clip(np.searchsorted(np.linspace(0, Ltot, len(R)), s), 0, len(R) - 1)
    near = d < R[idx] + 0.02
    wob = 0.32 * vnoise(V * np.array([30, 30, 6]), 1.0, seed + 9) + 0.5 * vnoise(np.c_[s, s, s], 9.0, seed + 12)
    lam = 0.021 + 0.012 * (s / Ltot)
    ring = groove(s / lam + wob, 2.6) * np.clip(0.55 + 0.7 * vnoise(V, 11.0, seed + 13), 0.15, 1.2)
    # which side of the trunk: the front surface (facing -Y and outward) carries the rings
    front = np.clip(-(N[:, 1]) * 0.8 + 0.4, 0, 1)
    amp = 0.0042 * (1 - 0.55 * s / Ltot) * (0.35 + 0.65 * front)
    base_fade = np.clip(s / 0.06, 0, 1)
    disp -= np.where(near, amp * ring * base_fade, 0)
    # a couple of longitudinal furrows along the trunk underside
    lon = groove(np.arctan2(V[:, 0], V[:, 1] - C[np.clip((s / Ltot * 79).astype(int), 0, 79), 1]) * 4 / np.pi, 4)
    disp -= np.where(near, 0.0012 * lon * (N[:, 1] > 0.2), 0)

    # leg joints: horizontal folds that will compress when the joint bends
    def fold_band(mask, zc, width, lam_, amp_):
        w = np.clip(1 - np.abs(V[:, 2] - zc) / width, 0, 1) ** 1.5
        return -np.where(mask, amp_ * w * groove(V[:, 2] / lam_ + 0.3 * vnoise(V, 25, seed + 2), 2.2), 0)
    for front in (True, False):
        for s_ in (1, -1):
            pts, rad = leg_points(front, s_)
            cx, cy = pts[3][0], pts[3][1]
            leg = (np.hypot(V[:, 0] - cx, V[:, 1] - cy) < 0.2) & (V[:, 2] < 0.75)
            disp += fold_band(leg, 0.29 if front else 0.26, 0.09, 0.026, 0.0035)   # wrist / hock
            disp += fold_band(leg, 0.12, 0.06, 0.02, 0.0022)                       # pastern above the foot
            disp += fold_band(leg, 0.6 if front else 0.55, 0.1, 0.034, 0.0028)     # elbow / stifle
    # neck folds: vertical creases behind the head, deeper underneath
    neck = (V[:, 1] > -0.66) & (V[:, 1] < -0.42) & (V[:, 2] > 0.8)
    nf = groove(V[:, 1] / 0.034 + 0.4 * vnoise(V, 9, seed + 4), 2.4)
    disp -= np.where(neck, 0.0042 * nf * np.clip(1.4 - V[:, 2], 0.3, 1), 0)
    # shoulder and hip creases: a few curved diagonal folds behind the shoulder and in front of the thigh
    for y0, sgn in ((-0.2, 1), (0.25, -1)):
        band = np.clip(1 - np.abs(V[:, 1] - y0 - sgn * 0.15 * (V[:, 2] - 0.9)) / 0.11, 0, 1)
        sides = np.abs(V[:, 0]) > 0.16
        mod = np.clip(0.5 + 0.8 * vnoise(V, 4, seed + 8), 0, 1)        # folds come and go along their length
        disp -= np.where(sides, 0.0026 * band * mod * groove((V[:, 1] - sgn * 0.3 * V[:, 2]) / 0.07 + 0.55 * vnoise(V, 5, seed + 6), 2.4), 0)
    # long folds on the lower flank and belly
    flank = (np.abs(V[:, 0]) > 0.12) & (V[:, 2] > 0.62) & (V[:, 2] < 0.9) & (np.abs(V[:, 1]) < 0.4)
    disp -= np.where(flank, 0.002 * groove(V[:, 2] / 0.055 + 0.5 * vnoise(V, 6, seed + 7), 2.0), 0)
    # around the eye: a few concentric wrinkles
    for s_ in (1, -1):
        e = np.array([0.152 * s_, -0.865, 1.205])
        r = np.linalg.norm(V - e, axis=1)
        disp -= np.where((r > 0.028) & (r < 0.08), 0.0016 * groove(r / 0.012, 2.0) * (1 - r / 0.08), 0)
    return V + N * disp[:, None]


def build_body(name='elephant_body', smooth_iters=6):
    f = build_field()
    V, F = f.mesh()
    A, deg = neighbours(V, F)
    V = taubin(V, F, smooth_iters, A=A, deg=deg)
    V = sculpt(V, F)
    V = taubin(V, F, 1, lam=0.25, mu=-0.26, A=A, deg=deg)  # soften the sculpt's sharpest steps
    return to_object(name, V, F[:, ::-1] if False else F)


# --------------------------------------------------------------------------- separate parts
def _grid_sheet(outline_fn, nu, nv):
    """A sheet over (u, v) in [0,1]^2, mapped through outline_fn(u, v) -> (x, y, z)."""
    V = []
    for j in range(nv + 1):
        for i in range(nu + 1):
            V.append(outline_fn(i / nu, j / nv))
    F = []
    for j in range(nv):
        for i in range(nu):
            a = j * (nu + 1) + i
            F.append((a, a + 1, a + nu + 2, a + nu + 1))
    return np.array(V), np.array(F)


def ear(side, seed=0):
    """An Asian elephant's ear: rounded, the top edge rolled forward, a lobe hanging low at the
    front. The outline is drawn in (u back from the root, v down from the top) metres,
    triangulated and relaxed, then laid back against the neck with a slight cup and thickened."""
    tilt = ASYM['ear_tilt'] if side < 0 else 0.0
    rng = np.random.default_rng(seed + (7 if side < 0 else 0))
    outline = [(0.0, 0.0), (0.05, -0.012), (0.11, -0.014), (0.17, -0.004), (0.215, 0.022), (0.245, 0.065),
               (0.258, 0.12), (0.252, 0.18), (0.228, 0.235), (0.19, 0.282), (0.145, 0.318), (0.105, 0.35),
               (0.078, 0.392), (0.058, 0.43), (0.036, 0.44), (0.02, 0.41), (0.008, 0.35), (0.0, 0.28),
               (0.0, 0.2), (0.0, 0.12), (0.0, 0.06)]
    outline = [(u * (1 + rng.normal(0, 0.025)) if u > 0.02 else u, v) for u, v in outline]
    bm = bmesh.new()
    vs = [bm.verts.new((u, v, 0)) for u, v in outline]
    bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for _ in range(3):
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bmesh.ops.beautify_fill(bm, faces=bm.faces[:], edges=bm.edges[:])
    inner = [v for v in bm.verts if not v.is_boundary]
    for _ in range(8):
        bmesh.ops.smooth_vert(bm, verts=inner, factor=0.6, use_axis_x=True, use_axis_y=True)
    UV = np.array([v.co[:2] for v in bm.verts])
    B = np.array([v.co[:2] for v in bm.verts if v.is_boundary and v.co[0] > 0.02])
    rim_d = np.min(np.linalg.norm(UV[:, None, :] - B[None, :, :], axis=2), axis=1)
    F = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    top, bot = np.array([0.168 * side, -0.705, 1.44]), np.array([0.192 * side, -0.675, 1.1])
    root_len = np.linalg.norm(top - bot)
    out = 0.3 + tilt
    back = np.array([math.sin(out) * side, math.cos(out), 0.0])
    side_n = np.array([math.cos(out) * side, -math.sin(out), 0.0])   # outward from the ear's face
    V = []
    for (u, v), rd in zip(UV, rim_d):
        t = v / root_len
        root = top + (bot - top) * t
        p = root + back * u
        p = p + side_n * (0.05 * math.sin(math.pi * min(1.0, u / 0.26)) * (0.4 + 0.6 * max(0.0, 1 - abs(t - 0.45))))  # cupped
        p[2] -= 0.04 * (u / 0.26) ** 2 * max(0.0, t)                                # hangs a little at the back
        roll = max(0.0, 1 - (v + 0.014) / 0.06)                                     # the top rim rolls forward
        p = p + side_n * 0.028 * roll - back * 0.012 * roll + np.array([0, 0, 0.012 * roll])
        rim = max(0.0, 1 - rd / 0.035) ** 2 * min(1.0, u / 0.06)                  # the free edge curls outward
        p = p + side_n * 0.014 * rim
        V.append(p)
    V = np.array(V)
    ob = to_object(f'ear_{"L" if side > 0 else "R"}', V, F)
    sub = ob.modifiers.new('sub', 'SUBSURF')
    sub.levels = 1
    sol = ob.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.008
    sol.offset = 0.0
    sol.use_even_offset = True
    _apply_mods(ob)
    V2 = _coords(ob)
    w = 0.005 * fbm(V2, 14.0, 2, seed + 3)
    V2 += np.outer(w, side_n)
    _set_coords(ob, V2)
    return ob


def tusk(side, length=0.5, seed=0):
    """A curved ivory tusk: emerges forward-down from the sheath, sweeps up; slight asymmetry."""
    L = length * (ASYM['tusk_len'] if side < 0 else 1.0)
    root = np.array([0.098 * side, -0.9, 1.035])
    k = L / 0.5
    pts = [root, root + np.array([0.016 * side, -0.11 * k, -0.11 * k]),
           root + np.array([0.022 * side, -0.27 * k, -0.17 * k]),
           root + np.array([0.012 * side, -0.42 * k, -0.11 * k]),
           root + np.array([-0.006 * side, -0.5 * k, 0.0])]     # forward, down, then up; tips turn inward
    C, R = catmull(pts, [0.04, 0.037, 0.031, 0.021, 0.007], 40)
    V, F = _tube_mesh(C, R, 16, cap_end=True)
    ob = to_object(f'tusk_{"L" if side > 0 else "R"}', V, F)
    ob['curve'] = [list(map(float, c)) for c in C]
    return ob


def _tube_mesh(C, R, seg, cap_end=True):
    V, F = [], []
    n = len(C)
    prev_u = None
    for i in range(n):
        t = C[min(i + 1, n - 1)] - C[max(i - 1, 0)]
        t = t / np.linalg.norm(t)
        ref = np.array([1.0, 0, 0]) if abs(t[0]) < 0.9 else np.array([0, 0, 1.0])
        u = np.cross(t, ref) if prev_u is None else prev_u - t * (prev_u @ t)
        u /= np.linalg.norm(u)
        prev_u = u
        w = np.cross(t, u)
        for k in range(seg):
            a = 2 * math.pi * k / seg
            V.append(C[i] + (u * math.cos(a) + w * math.sin(a)) * R[i])
    for i in range(n - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            F.append((a, b, b + seg, a + seg))
    V = np.array(V)
    if cap_end:
        V = np.vstack([V, C[-1] + (C[-1] - C[-2]) * 0.3])
        tip = len(V) - 1
        F += [((n - 1) * seg + (k + 1) % seg, (n - 1) * seg + k, tip, tip) for k in range(seg)]
        F = [f if f[2] != f[3] else f for f in F]
    tris = [f for f in F if f[2] == f[3]]
    quads = [f for f in F if f[2] != f[3]]
    allF = [list(q) for q in quads] + [[t[0], t[1], t[2]] for t in tris]
    return V, allF


def eye(side):
    """Eyeball (separate, dark brown iris with a wet highlight) and the lids around it."""
    c = np.array([0.149 * side, -0.862, 1.205])
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.0175, segments=24, ring_count=16, location=tuple(c))
    ob = bpy.context.object
    ob.name = f'eye_{"L" if side > 0 else "R"}'
    ob.scale = (0.8, 1.0, 0.85)
    ob.rotation_euler = (0, 0, -0.5 * side)
    bpy.ops.object.shade_smooth()
    return ob


def nails():
    """Toenails: five on each fore foot, four on each hind foot, set into the front of the sole."""
    objs = []
    for front in (True, False):
        for s in (1, -1):
            pts, _ = leg_points(front, s, (ASYM['front_dy'] if front else ASYM['hind_dy']) if s < 0 else 0.0)
            x, y = pts[-1][0], pts[-1][1] - (0.012 if front else 0.0)
            n = 5 if front else 4
            rr = (0.142 if front else 0.13) * 0.93
            for i in range(n):
                a = (-0.95 + 1.9 * i / (n - 1)) * (1.0 if front else 0.85)
                px, py = x + rr * math.sin(a), y - rr * math.cos(a) * (0.15 / 0.142)
                bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=16, ring_count=10, location=(px, py, 0.03))
                o = bpy.context.object
                o.scale = (0.028 if i not in (0, n - 1) else 0.022, 0.011, 0.022)   # flat shields, outer ones smaller
                o.name = f'nail_{"F" if front else "H"}{"L" if s > 0 else "R"}{i}'
                o.rotation_euler = (0.15, 0, -a)
                bpy.ops.object.shade_smooth()
                objs.append(o)
    return objs


def tail_tuft(seed=4):
    """Coarse dark hairs at the end of the tail, as thin tapered strands."""
    rng = np.random.default_rng(seed)
    end = np.array(P['tail'][-1])
    V_all, F_all = [], []
    for i in range(46):
        a = rng.uniform(0, 2 * math.pi)
        r0 = rng.uniform(0, 0.009)
        start = end + np.array([math.cos(a) * r0, math.sin(a) * r0, 0.03 + rng.uniform(-0.02, 0.02)])
        L = rng.uniform(0.07, 0.14)
        bend = np.array([math.cos(a), math.sin(a), 0]) * rng.uniform(0.005, 0.025)
        pts = [start, start + np.array([0, 0.004, -L * 0.5]) + bend * 0.5, start + np.array([0, 0.01, -L]) + bend]
        C, R = catmull(pts, [0.0022, 0.0016, 0.0005], 6)
        V, F = _tube_mesh(C, R, 4, cap_end=False)
        off = sum(len(v) for v in V_all)
        V_all.append(V)
        F_all += [[i + off for i in f] for f in F]
    return to_object('tail_tuft', np.vstack(V_all), F_all)


# --------------------------------------------------------------------------- bpy helpers
def _apply_mods(ob):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def _coords(ob):
    a = np.zeros(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def _set_coords(ob, V):
    ob.data.vertices.foreach_set('co', V.astype(np.float32).ravel())
    ob.data.update()


def build_animal():
    """All anatomical parts of the bare animal, in their own objects."""
    parts = {'body': build_body()}
    for s in (1, -1):
        k = 'L' if s > 0 else 'R'
        parts['ear_' + k] = ear(s)
        parts['tusk_' + k] = tusk(s, length=0.44)
        parts['eye_' + k] = eye(s)
    parts['nails'] = nails()
    parts['tuft'] = tail_tuft()
    return parts
