"""Wooden shingle roofs from hundreds of individually modelled shingles.

create_shingle_variants() makes a small library of shingle shapes (different widths, lengths,
thicknesses, a slight cup across the width, chipped or split corners). populate_shingle_roof()
lays them in staggered overlapping courses on both slopes of a gabled roof, each shingle sitting
on the two courses below it, with restrained variation in position, rotation, size and colour.
"""
import math

import numpy as np
from mathutils import Matrix, Vector

from .core import Buf, R, chamfer_box, chance, jitter, rnd, rod
from .timber import create_weathered_beam


def create_shingle_variants(n=16, length=0.2, seed=5):
    """Shingle templates: local X across the course, Y down the slope (butt end at +Y/2), Z up."""
    st = R.getstate()
    R.seed(seed)
    out = []
    for i in range(n):
        w = rnd(0.075, 0.135)
        L = length * rnd(0.92, 1.06)
        t = rnd(0.014, 0.02)
        V, F = chamfer_box(w, L, t, 0.0035)
        # thicker at the butt, thin at the head; cupped across the width; a little warped
        y = (V[:, 1] / L + 0.5)            # 0 head .. 1 butt
        V[:, 2] *= 0.55 + 0.45 * y
        V[:, 2] += (V[:, 0] / (w / 2)) ** 2 * rnd(0.0, 0.004)
        V[:, 2] += V[:, 0] * y * rnd(-0.02, 0.02)
        V = jitter(V, (0.0015, 0.002, 0.0006))
        kind = i % 5
        if kind == 1:   # one butt corner chipped off
            c = np.argmax(V[:, 1] + V[:, 0] * (1 if chance(0.5) else -1))
            V[c, 1] -= rnd(0.012, 0.025)
            V[c, 0] *= 0.8
        elif kind == 3:  # ragged, uneven butt
            m = V[:, 1] > L * 0.4
            V[m, 1] -= np.abs(V[m, 0]) * rnd(0.1, 0.3)
        out.append((V, F, w, L))
    R.setstate(st)
    return out


def populate_shingle_roof(buf: Buf, cx, cy, w, d, z, h, over=0.14, gable_over=0.12, expose=0.068, mat='shingle',
                          moss_rows=(), seed=11, deck='deck', ridge_mat='timber', rafters=True, verge='timber'):
    """A gabled roof, ridge along X, centred (cx, cy), wall-plate box w x d at height z, rise h."""
    variants = create_shingle_variants(16, seed=seed)
    half = d / 2 + over
    pitch = math.atan2(h, d / 2)
    run = half / math.cos(pitch)
    x0, x1 = cx - w / 2 - gable_over, cx + w / 2 + gable_over
    ridge_z = z + h
    z_eave = ridge_z - half * math.tan(pitch)
    count = 0
    for s in (-1, 1):
        # slope frame: u along X, t up the slope (from eave to ridge), nrm outward
        t_dir = Vector((0, -s * math.cos(pitch), math.sin(pitch)))
        nrm = Vector((0, s * math.sin(pitch), math.cos(pitch)))
        eave = Vector((0, cy + s * half, z_eave))
        # deck boards under the shingles so nothing shows through
        V, F = chamfer_box(x1 - x0, run, 0.025, 0.004)
        Mdeck = Matrix((tuple(Vector((1, 0, 0))) + (0,), tuple(-t_dir.cross(nrm)) + (0,), tuple(nrm) + (0,), (0, 0, 0, 1))).transposed()
        Mdeck = Matrix(((1, t_dir.x, nrm.x, 0), (0, t_dir.y, nrm.y, 0), (0, t_dir.z, nrm.z, 0), (0, 0, 0, 1)))
        Mdeck.translation = eave + t_dir * (run / 2) - nrm * 0.006 + Vector((cx, 0, 0))
        buf.add(deck, (V, F), Mdeck, wear=0.0)
        rows = int((run - 0.02) / expose) + 1
        for r in range(rows):
            tb = r * expose                     # butt line of this course, up from the eave
            last = r == rows - 1
            stagger = (r % 2) * 0.05 + rnd(-0.015, 0.015)
            u = x0 - stagger
            while u < x1:
                V, F, sw, sl = variants[R.randrange(len(variants))]
                gap = rnd(0.003, 0.009)
                uc = u + sw / 2
                u += sw + gap
                if uc + sw / 2 < x0 + 0.01:
                    continue
                cut = None
                if uc - sw / 2 < x0 - 0.02:   # trim at the verge
                    cut = ('lo', x0 - 0.01)
                if uc + sw / 2 > x1 + 0.02:
                    cut = ('hi', x1 + 0.01)
                VV = V.copy()
                if last:   # top course: shorten so it stops at the ridge
                    VV[:, 1] = np.minimum(VV[:, 1], run - tb - sl / 2)
                # sit on the courses below: butt raised, head on the deck
                lift = np.interp(VV[:, 1] / sl + 0.5, [0, 1], [0.004, 0.036]) + VV[:, 2]
                ang = rnd(-0.03, 0.03)
                ca, sa = math.cos(ang), math.sin(ang)
                xr = VV[:, 0] * ca - VV[:, 1] * sa
                yr = VV[:, 0] * sa + VV[:, 1] * ca
                tt = tb + sl / 2 - yr + rnd(-0.004, 0.004)
                uu = uc + xr
                if cut:
                    uu = np.maximum(uu, cut[1]) if cut[0] == 'lo' else np.minimum(uu, cut[1])
                lift = lift + rnd(-0.002, 0.003)
                # an old roof sags a little between the gables and mid-slope
                lift = lift - 0.028 * np.sin(np.clip((uu - x0) / (x1 - x0), 0, 1) * math.pi) * np.sin(np.clip(tt / run, 0, 1) * math.pi)
                if chance(0.012):   # the odd shingle slipped or lifted
                    lift = lift + rnd(0.006, 0.014) * (VV[:, 1] / sl + 0.5)
                    tt = tt - rnd(0.0, 0.02)
                P = (eave + Vector((0, 0, 0)))
                W = np.outer(uu, (1, 0, 0)) + np.array(P)[None, :] + np.outer(tt, t_dir) + np.outer(lift, nrm)
                W[:, 0] += 0  # already absolute in x
                wear = 0.0
                if r in moss_rows or (r < 3 and chance(0.25)) or chance(0.05):
                    wear = rnd(0.4, 1.0)
                Fo = F if s > 0 else [tuple(reversed(f)) for f in F]
                # local X across, Y along -t (butt down-slope) -> keep lc in template space
                buf.add(mat, (W, F), None, wear=wear, lc=np.stack([VV[:, 1], VV[:, 0], VV[:, 2]], 1))
                count += 1
        # exposed rafter tails under the eave
        if rafters:
            k = int((x1 - x0) / 0.32)
            for i in range(k + 1):
                xx = x0 + 0.06 + i * (x1 - x0 - 0.12) / k
                a = Vector((xx, cy + s * (d / 2 - 0.05), z + 0.02))
                b = eave + Vector((xx, 0, 0)) - nrm * 0.045 + t_dir * 0.015
                create_weathered_beam(buf, a, b, 0.05, 0.06, 'timber', up=(0, s, 1), wear=0.1)
        # verge (barge) boards along both gable edges
        for xe in (x0 - 0.012, x1 + 0.012):
            a = eave + Vector((xe, 0, 0)) + nrm * 0.0 - t_dir * 0.01
            b = Vector((xe, cy, ridge_z)) + nrm * 0.0
            create_weathered_beam(buf, a, b, 0.03, 0.075, verge, up=tuple(nrm), wear=0.15)
        # a fascia board along the eave
        create_weathered_beam(buf, eave + Vector((x0, 0, 0)) - nrm * 0.03, eave + Vector((x1, 0, 0)) - nrm * 0.03, 0.022, 0.05, 'timber', up=tuple(nrm))
    # ridge: individually laid boards in an inverted V, overlapping in short lengths
    u = x0 - 0.03
    while u < x1 + 0.02:
        seg = rnd(0.16, 0.24)
        for s in (-1, 1):
            nrm = Vector((0, s * math.sin(pitch), math.cos(pitch)))
            t_dir = Vector((0, -s * math.cos(pitch), math.sin(pitch)))
            c = Vector((u + seg / 2, cy, ridge_z)) - t_dir * 0.045 + nrm * 0.035
            V, F = chamfer_box(seg + 0.02, 0.1, 0.018, 0.004)
            V = jitter(V, (0.002, 0.003, 0.002))
            M = Matrix(((1, t_dir.x, nrm.x, 0), (0, t_dir.y, nrm.y, 0), (0, t_dir.z, nrm.z, 0), (0, 0, 0, 1)))
            M = Matrix.Translation(c) @ Matrix.Rotation(rnd(-0.03, 0.03), 4, 'X') @ Matrix(M.to_3x3()).to_4x4()
            buf.add(ridge_mat, (V, F), M, wear=0.25)
        u += seg - 0.015
    return dict(count=count, pitch=pitch, eave_z=z_eave, ridge_z=ridge_z, x0=x0, x1=x1, half=half)
