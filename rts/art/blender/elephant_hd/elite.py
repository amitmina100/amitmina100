"""Elite War Elephant armour, fitted to the animal's surface like the standard gear.

  chamfron     forged steel head plate projected onto the forehead and upper trunk (eyes and the
               working length of the trunk stay free), a raised central ridge, gold-inlaid
               engraving (material), a gold rim, rivets, and a plume holder with a team plume;
  cheek plates steel plates behind each eye, riveted, with a mail curtain hanging to the throat;
  lamellar     barding over the flanks: hundreds of small overlapping steel plates set row by row
               on a drape of the body, laced with team-coloured cord every few rows;
  tusks        gold bands and steel tusk blades over the tips;
  howdah       open canopy on corner posts with a scalloped valance and finial, two banner poles
               with swallow-tailed team pennants, gilt finials.
Elite and standard differ in silhouette (plume, canopy, banners) and in value (bright steel on the
head and flanks), so they stay distinguishable at gameplay zoom.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from .anatomy import _tube_mesh, to_object
from .gear import HOWDAH, bm_object, box_at, bvh_of, cast_in, drape, lathe, rope, studs
from .sdf import catmull


def _grid_smooth(V, mask, iters=4):
    for _ in range(iters):
        P = V.copy()
        acc = np.zeros_like(V)
        cnt = np.zeros(V.shape[:2])
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(np.roll(V, dj, 0), di, 1)
            m = np.roll(np.roll(mask, dj, 0), di, 1) & mask
            acc += np.where(m[..., None], sh, 0)
            cnt += m
        avg = np.where(cnt[..., None] > 0, acc / np.maximum(cnt, 1)[..., None], V)
        V = np.where(mask[..., None], 0.5 * P + 0.5 * avg, V)
    return V


def _loop_smooth(P, w=3):
    A = np.array([tuple(p) for p in P])
    n = len(A)
    out = [Vector(A[[(i + k) % n for k in range(-w, w + 1)]].mean(0)) for i in range(n)]
    return out


def projected_plate(tree, name, grid_a, grid_b, inside, origin_fn, dir_vec, off, thick, mat, smooth=4):
    """A plate on the body: a grid over (a, b) cast along dir_vec from origin_fn(a, b); cells kept
    where inside(a, b). Returns the object and its boundary loop points/normals (for rims and rivets)."""
    na, nb = len(grid_a), len(grid_b)
    V = np.zeros((nb, na, 3))
    Nn = np.zeros((nb, na, 3))
    ok = np.zeros((nb, na), bool)
    for j, b in enumerate(grid_b):
        for i, a in enumerate(grid_a):
            h = tree.ray_cast(Vector(origin_fn(a, b)), Vector(dir_vec))
            if h[0] is not None:
                V[j, i] = h[0]
                Nn[j, i] = h[1]
                ok[j, i] = True
    Nn = _grid_smooth(Nn, ok, 6)
    Nn /= np.maximum(np.linalg.norm(Nn, axis=-1, keepdims=True), 1e-9)
    V = _grid_smooth(V + Nn * off, ok, smooth)
    keep = np.array([[inside(a, b) for a in grid_a] for b in grid_b]) & ok
    vid = -np.ones((nb, na), int)
    verts, F = [], []
    for j in range(nb - 1):
        for i in range(na - 1):
            if keep[j, i] and keep[j, i + 1] and keep[j + 1, i] and keep[j + 1, i + 1]:
                q = []
                for jj, ii in ((j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)):
                    if vid[jj, ii] < 0:
                        vid[jj, ii] = len(verts)
                        verts.append(V[jj, ii])
                    q.append(vid[jj, ii])
                F.append(q)
    ob = to_object(name, np.array(verts), F)
    sol = ob.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = thick
    sol.offset = 1.0
    ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
    # boundary: verts of the kept region that touch a removed cell, ordered by angle round the centroid
    bnd = []
    for j in range(nb):
        for i in range(na):
            if vid[j, i] >= 0:
                nbr = [(j + dj, i + di) for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1))]
                if any(not (0 <= a < nb and 0 <= b < na) or vid[a, b] < 0 for a, b in nbr):
                    bnd.append((V[j, i], Nn[j, i], grid_a[i], grid_b[j]))
    ca = np.mean([b[2] for b in bnd])
    cb = np.mean([b[3] for b in bnd])
    bnd.sort(key=lambda t: math.atan2(t[3] - cb, t[2] - ca))
    return ob, [Vector(b[0] + b[1] * thick) for b in bnd], [Vector(b[1]) for b in bnd], V, Nn, keep


def chamfron(body, M):
    t = bvh_of(body)[0]
    objs = []

    def half_w(z):        # the plate's half width at height z (front view)
        pts = [(0.98, 0.05), (1.06, 0.07), (1.16, 0.1), (1.26, 0.122), (1.36, 0.15), (1.46, 0.15), (1.54, 0.115), (1.6, 0.05)]
        return float(np.interp(z, [p[0] for p in pts], [p[1] for p in pts], left=-1, right=-1))
    xs = np.linspace(-0.17, 0.17, 49)
    zs = np.linspace(0.96, 1.62, 90)
    plate, rim, rn, V, N, keep = projected_plate(
        t, 'chamfron', xs, zs, lambda x, z: abs(x) <= half_w(z), lambda x, z: (x, -2.0, z), (0, 1, 0), 0.016, 0.007, M['steel_engraved'])
    objs.append(plate)
    rim, rn = _loop_smooth(rim), _loop_smooth(rn)
    objs.append(rope('chamfron_rim', rim, 0.0065, M['gold'], closed=True, twist=False))
    objs.append(studs('chamfron_rivets', [p - n * 0.0 + (Vector((0, 0, 0))) for p, n in zip(rim[::4], rn[::4])], rn[::4], 0.0065, M['gold']))
    # central ridge down the middle
    ridge = []
    for j, z in enumerate(zs):
        i = len(xs) // 2
        if keep[j, i]:
            ridge.append(Vector(V[j, i] + N[j, i] * 0.01))
    objs.append(rope('chamfron_ridge', ridge[2:-2], 0.009, M['steel'], twist=False))
    # plume holder on the brow and a team plume of tapered strands
    top = ridge[-3]
    bm = bmesh.new()
    lathe(bm, (top.x, top.y, top.z - 0.005), [(0, 0.016), (0.02, 0.012), (0.035, 0.018), (0.05, 0.01), (0.06, 0.006)], 14)
    objs.append(bm_object('plume_holder', bm, M['gold'], smooth=True))
    rng = np.random.default_rng(5)
    V_all, F_all = [], []
    base = np.array(top) + [0, 0, 0.055]
    for k in range(70):
        a = rng.uniform(0, 2 * math.pi)
        tilt = rng.uniform(0.1, 0.55)
        L = rng.uniform(0.14, 0.24)
        d = np.array([math.cos(a) * math.sin(tilt) * 0.7, -0.12 + math.sin(a) * math.sin(tilt) * 0.4, math.cos(tilt)])
        d /= np.linalg.norm(d)
        p0 = base + rng.normal(0, 0.004, 3)
        L *= 0.75
        pts = [p0, p0 + d * L * 0.5, p0 + d * L + np.array([0, -0.08, -0.12]) * L]
        C, R = catmull(pts, [0.006, 0.005, 0.001], 8)
        Vt, Ft = _tube_mesh(C, R, 5, cap_end=False)
        off = sum(len(v) for v in V_all)
        V_all.append(Vt)
        F_all += [[i + off for i in f] for f in Ft]
    pl = to_object('plume', np.vstack(V_all), F_all)
    pl.data.materials.append(M['team_plume'])
    objs.append(pl)
    # cheek plates behind each eye, with a mail curtain under them
    for s in (1, -1):
        ys = np.linspace(-0.85, -0.66, 30)
        zs2 = np.linspace(1.0, 1.4, 50)
        def inside(y, z, s=s):
            eye = (y + 0.865) ** 2 / 0.055 ** 2 + (z - 1.205) ** 2 / 0.05 ** 2 > 1.0
            return eye and -0.83 < y < -0.745 and 1.06 < z < 1.33 - 2.0 * (y + 0.83) ** 2
        cp, crim, crn, CV, CN, ck = projected_plate(t, f'cheek_{s}', ys, zs2, inside, lambda y, z, s=s: (s * 2.0, y, z), (-s, 0, 0), 0.016, 0.006, M['steel_engraved'])
        objs.append(cp)
        crim, crn = _loop_smooth(crim), _loop_smooth(crn)
        objs.append(rope(f'cheek_rim_{s}', crim, 0.005, M['gold'], closed=True, twist=False))
        objs.append(studs(f'cheek_rivets_{s}', crim[::5], crn[::5], 0.0055, M['gold']))
        # mail: from the plate's lower edge down over the cheek and throat
        ys3 = np.linspace(-0.83, -0.7, 20)
        zs3 = np.linspace(0.9, 1.07, 22)
        mp, *_ = projected_plate(t, f'mail_{s}', ys3, zs3, lambda y, z: z > 0.93 + 0.25 * (y + 0.83) ** 2 * 3, lambda y, z, s=s: (s * 2.0, y, z), (-s, 0, 0), 0.012, 0.004, M['mail'], smooth=2)
        objs.append(mp)
    return objs


def lamellar(body, cloth, M, seed=2):
    """Rows of small steel plates over the flanks, each row overlapping the one below."""
    t = bvh_of(body)[0]
    V, UV, H = drape(t, -0.24, 0.3, 40, lambda u: 0.6 + 0.05 * math.sin(math.pi * u), off=0.03, fold_amp=0.0)
    nv, nu = V.shape[:2]
    Vs = V.copy()
    # plates per row/column; the drape rows are ~12 mm apart, plates 30 mm tall
    pw, ph = 0.046, 0.032
    rng = np.random.default_rng(seed)
    bm = bmesh.new()
    bm_lace = bmesh.new()
    bm_riv = bmesh.new()
    bm_lo = bmesh.new()                                      # runtime stand-in: one quad per plate
    du = np.gradient(Vs, axis=1)
    dv = np.gradient(Vs, axis=0)
    # smooth normals of the drape grid itself (the skin's own normals carry wrinkle noise)
    GN = np.cross(du, dv)
    GN /= np.maximum(np.linalg.norm(GN, axis=-1, keepdims=True), 1e-9)
    axis = Vs - np.stack([np.zeros(Vs.shape[:2]), Vs[..., 1], np.full(Vs.shape[:2], 1.0)], axis=-1)
    GN *= np.sign(np.sum(GN * axis, axis=-1, keepdims=True))
    for _ in range(3):
        GN = _grid_smooth(GN, np.ones(GN.shape[:2], bool), 1)
        GN /= np.maximum(np.linalg.norm(GN, axis=-1, keepdims=True), 1e-9)
    # walk down each side from the spine: arc length per row index
    mid = nv // 2
    arc = np.zeros(nv)
    for j in range(mid + 1, nv):
        arc[j] = arc[j - 1] + np.linalg.norm(Vs[j, nu // 2] - Vs[j - 1, nu // 2])
    for j in range(mid - 1, -1, -1):
        arc[j] = arc[j + 1] + np.linalg.norm(Vs[j, nu // 2] - Vs[j + 1, nu // 2])
    ylen = np.linalg.norm(Vs[mid, -1] - Vs[mid, 0])
    ncol = int(ylen / pw)
    row_i = 0
    for side in (1, -1):
        idx = range(mid, nv) if side == 1 else range(mid, -1, -1)
        idx = list(idx)
        a_max = arc[idx[-1]]
        r = 0
        a = 0.06                                             # leave the spine to the cloth and the howdah pad
        while a < a_max - 0.01:
            jj = min(idx, key=lambda q: abs(arc[q] - a))
            for c in range(ncol):
                uu = (c + 0.5 + (0.5 if r % 2 else 0.0)) / ncol
                if uu > 1:
                    continue
                ii = min(int(uu * (nu - 1)), nu - 2)
                fr = uu * (nu - 1) - ii
                P = Vs[jj, ii] * (1 - fr) + Vs[jj, ii + 1] * fr
                nrm = GN[jj, ii]
                # 'down' is away from the spine along the drape rows; on the flat of the back a
                # z test is ambiguous and flipped neighbouring plates at random
                down = dv[jj, ii] * side
                tv = down - nrm * (down @ nrm)
                tv = tv / max(np.linalg.norm(tv), 1e-9)
                tu = np.cross(tv, nrm)
                # the plate's lower edge kicks out so it overlaps the row below
                tilt = 0.18
                tvv = tv * math.cos(tilt) + nrm * math.sin(tilt)
                nn = np.cross(tu, tvv)
                nn = nn if nn @ nrm > 0 else -nn
                frame = np.stack([tu, -tvv, nn], axis=1)
                cen = P + tv * ph * 0.45 + nrm * (0.004 + 0.002 * r % 3 * 0) + rng.normal(0, 0.0008, 3)
                box_at(bm, cen, (pw * 0.47, ph * 0.55, 0.0016), frame)
                q = [bm_lo.verts.new(tuple(cen + tu * pw * 0.47 * a - tvv * ph * 0.55 * b + nn * 0.0016))
                     for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                bm_lo.faces.new(q)
                for sx in (-1, 1):
                    rp = cen + tu * pw * 0.28 * sx - tvv * ph * 0.32 + nn * 0.0018
                    m = bmesh.ops.create_uvsphere(bm_riv, u_segments=5, v_segments=3, radius=0.0026)
                    for v in m['verts']:
                        v.co += Vector(rp)
            # lacing cord along every third row's top edge
            if r % 3 == 0:
                for c in range(nu - 1):
                    p0, p1 = Vs[jj, c], Vs[jj, c + 1]
                    tu = (p1 - p0)
                    L = np.linalg.norm(tu)
                    tu = tu / L
                    nrm = GN[jj, c]
                    tv = np.cross(nrm, tu)
                    box_at(bm_lace, (p0 + p1) / 2 + nrm * 0.0055, (L / 2 + 0.001, 0.005, 0.0025), np.stack([tu, tv, nrm], axis=1))
            a += ph * 0.82
            r += 1
    plates = bm_object('lamellar', bm, M['steel_plate'])
    lace = bm_object('lamellar_lacing', bm_lace, M['team_lace'])
    riv = bm_object('lamellar_rivets', bm_riv, M['brass'], smooth=True)
    lo = bm_object('lamellar_lo', bm_lo, M['steel_plate'])
    lo['lo_only'] = True
    lo.hide_render = True
    return [plates, lace, riv, lo]


def tusk_fittings(parts, M):
    objs = []
    for k in ('tusk_L', 'tusk_R'):
        tk = parts[k]
        C = np.array(tk['curve'])
        n = len(C)
        # gold bands at a third and two thirds
        for f in (0.22, 0.45):
            i = int(f * (n - 1))
            d = C[min(i + 1, n - 1)] - C[max(i - 1, 0)]
            d /= np.linalg.norm(d)
            q = Vector(d).to_track_quat('Z', 'Y')
            bm = bmesh.new()
            lathe(bm, (0, 0, -0.012), [(0, 0.041 - f * 0.02), (0.004, 0.044 - f * 0.02), (0.02, 0.044 - f * 0.02), (0.024, 0.041 - f * 0.02), (0.0241, 0)], 20)
            for v in bm.verts:
                v.co = q @ v.co + Vector(C[i])
            objs.append(bm_object(f'{k}_band{f}', bm, M['gold'], smooth=True))
        # steel blade over the last quarter, extending past the tip
        i0 = int(0.72 * (n - 1))
        seg = list(C[i0:])
        d = C[-1] - C[-2]
        d /= np.linalg.norm(d)
        seg.append(C[-1] + d * 0.07)
        R = list(np.linspace(0.026, 0.012, len(seg) - 1)) + [0.0008]
        Cc, Rr = catmull(seg, R, 30)
        Vb, Fb = _tube_mesh(Cc, Rr, 6, cap_end=True)       # hexagonal: reads as forged facets
        bl = to_object(f'{k}_blade', Vb, Fb)
        bl.data.materials.append(M['steel'])
        objs.append(bl)
    return objs


def canopy(gear_out, M):
    H = HOWDAH
    hy, hx, hl, wall = H['y'], H['half_x'], H['half_y'], H['wall']
    fl = gear_out['floor']
    objs = []
    top = fl + wall + 0.62
    bm = bmesh.new()
    for sx in (1, -1):
        for sy in (1, -1):
            box_at(bm, (sx * hx, hy + sy * hl, (fl + wall + top) / 2), (0.012, 0.012, (top - fl - wall) / 2 + 0.02))
    objs.append(bm_object('canopy_posts', bm, M['gold']))
    # dome roof: team cloth over ribs, a scalloped valance and a gold finial
    bm = bmesh.new()
    seg, rings = 32, 9
    ex, ey = hx * 1.12, hl * 1.12
    vs = []
    for r in range(rings):
        t = r / (rings - 1)
        rr = (1 - t) ** 1.25
        z = top + 0.07 * math.sin(t * math.pi) + 0.26 * t ** 1.6     # ogee: swells, then draws up to a point
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            sq = 1 / max(abs(math.cos(a)), abs(math.sin(a))) ** 0.55      # squarish plan
            ring.append(bm.verts.new((ex * rr * math.cos(a) * sq, hy + ey * rr * math.sin(a) * sq, z)))
        vs.append(ring)
    for r in range(rings - 1):
        for k in range(seg):
            bm.faces.new((vs[r][k], vs[r][(k + 1) % seg], vs[r + 1][(k + 1) % seg], vs[r + 1][k]))
    # valance: scallops hanging from the rim
    val = []
    for k in range(seg * 2):
        a = 2 * math.pi * k / (seg * 2)
        sq = 1 / max(abs(math.cos(a)), abs(math.sin(a))) ** 0.55
        p_top = (ex * math.cos(a) * sq, hy + ey * math.sin(a) * sq, top)
        drop = 0.06 + 0.035 * abs(math.sin(k * math.pi / 2))
        p_bot = (ex * 1.01 * math.cos(a) * sq, hy + ey * 1.01 * math.sin(a) * sq, top - drop)
        val.append((bm.verts.new(p_top), bm.verts.new(p_bot)))
    for k in range(seg * 2):
        a0, b0 = val[k]
        a1, b1 = val[(k + 1) % (seg * 2)]
        bm.faces.new((a0, a1, b1, b0))
    roof = bm_object('canopy_roof', bm, M['team_banner'], smooth=True)
    sol = roof.modifiers.new('s', 'SOLIDIFY')
    sol.thickness = 0.006
    objs.append(roof)
    bm = bmesh.new()
    lathe(bm, (0, hy, top + 0.32), [(0, 0.03), (0.02, 0.035), (0.04, 0.02), (0.07, 0.028), (0.1, 0.012), (0.16, 0.004), (0.18, 0.0)], 16)
    objs.append(bm_object('canopy_finial', bm, M['gold'], smooth=True))
    # banners on poles at the rear corners: swallow-tailed pennants rippling in the wind
    for sx in (1, -1):
        base = np.array([sx * (hx + 0.03), hy + hl + 0.02, fl + 0.05])
        tip = base + [sx * 0.04, 0.03, 1.15]
        objs.append(rope(f'banner_pole_{sx}', [base, tip], 0.008, M['dwood'], twist=False))
        bm = bmesh.new()
        lathe(bm, tuple(tip), [(0, 0.012), (0.02, 0.016), (0.05, 0.002)], 10)
        objs.append(bm_object(f'banner_tip_{sx}', bm, M['gold'], smooth=True))
        nu, nv = 24, 6
        Lb, Hb = 0.46, 0.15
        verts, F = [], []
        for j in range(nv + 1):
            for i in range(nu + 1):
                u, v = i / nu, j / nv
                fork = 0.0
                if u > 0.75:                                   # swallow tail: cut a notch in the middle
                    fork = (u - 0.75) / 0.25 * (1 - abs(v - 0.5) * 2) * Lb * 0.22
                x = u * Lb - fork
                wave = 0.05 * u * math.sin(u * 7.0 + v * 0.6)
                zz = -v * Hb * (1 - 0.35 * u)
                verts.append(tip + np.array([sx * 0.0, 0, -0.04]) + np.array([sx * wave, x, zz - 0.02 * u]))
        for j in range(nv):
            for i in range(nu):
                a = j * (nu + 1) + i
                F.append([a, a + 1, a + nu + 2, a + nu + 1])
        bn = to_object(f'banner_{sx}', np.array(verts), F)
        bn.data.materials.append(M['team_banner'])
        s2 = bn.modifiers.new('s', 'SOLIDIFY')
        s2.thickness = 0.004
        for p in bn.data.polygons:
            p.use_smooth = True
        objs.append(bn)
    return objs


def build_elite(parts, M, gilt=True):
    from . import gear
    out = gear.build_standard(parts, M)
    body = parts['body']
    out['chamfron'] = chamfron(body, M)
    out['lamellar'] = lamellar(body, out['cloth'], M)
    out['tusks'] = tusk_fittings(parts, M)
    out['canopy'] = canopy(out, M)
    # gilt finials on the elite howdah
    for o in out['howdah']:
        if gilt and o.name.startswith('howdah_finials'):
            o.data.materials[0] = M['gold']
    return out
