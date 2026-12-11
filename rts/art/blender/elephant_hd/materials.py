"""Cycles materials for the elephant master: skin, ivory, eyes, nails, hair.

Skin is built in three scales, all in object space so the pattern rides with the animal:
  macro   value and hue drift over the body, charcoal in folds (short-range AO), dust collecting
          on the lower legs, belly and back, pink depigmentation freckles on the trunk, face and
          ear edges (a trait of older Asian elephants), slightly darker, browner back;
  medium  the cracked-earth cell network of elephant skin: Voronoi cell edges as fine grooves,
          deeper where the skin folds;
  micro   pores and fine roughness.
Palette: warm grey, charcoal, muted brown, dust.
"""
import bpy

from barracks_hd.materials import G

SKIN = (0.255, 0.24, 0.225)
CHARCOAL = (0.085, 0.08, 0.078)
BROWN = (0.3, 0.24, 0.19)
DUST = (0.47, 0.41, 0.34)
PINK = (0.62, 0.45, 0.4)


class E(G):
    """G with object-space coordinates (the barracks graphs used per-element attributes)."""

    def __init__(self, name):
        super().__init__(name)
        tc = self.n('ShaderNodeTexCoord')
        self.obj = tc.outputs['Object']

    def warp(self, v, scale, amt, seed_off=(0, 0, 0)):
        """Domain warp: v + (noise colour - 0.5) * amt, so cell patterns lose their regularity."""
        c = self.noise(self.vec(v, (1, 1, 1), seed_off), scale, 3.0, 0.55, out='Color')
        a = self.n('ShaderNodeVectorMath', operation='SUBTRACT')
        self.link(c, a.inputs[0])
        a.inputs[1].default_value = (0.5, 0.5, 0.5)
        b = self.n('ShaderNodeVectorMath', operation='MULTIPLY_ADD')
        self.link(a.outputs[0], b.inputs[0])
        b.inputs[1].default_value = (amt, amt, amt)
        self.link(v, b.inputs[2])
        return b.outputs[0]

    def comp(self, v, axis):
        s = self.n('ShaderNodeSeparateXYZ')
        self.link(v, s.inputs[0])
        return s.outputs[axis]


def skin(name='elephant_skin', ear=False, pink=1.0, dust=1.0):
    g = E(name)
    o = g.obj
    # ---- macro colour
    drift = g.noise(g.vec(o, (1.6, 1.6, 1.6)), 2.0, 3.0, 0.5)
    base = g.mix(SKIN, BROWN, g.maprange(drift, 0.35, 0.7, 0.0, 0.45))
    z = g.comp(o, 'Z')
    # back and top of the head a touch darker and browner (sun and mud)
    up = g.up()
    base = g.mix(base, (0.24, 0.215, 0.195), g.math('MULTIPLY', g.maprange(up, 0.4, 0.95, 0.0, 0.5), g.maprange(z, 1.0, 1.4, 0.0, 1.0)))
    # pink depigmentation: freckled patches on the trunk base, face and ear rims
    frk = g.noise(g.vec(o, (1, 1, 1)), 38.0, 4.0, 0.6)
    patch = g.noise(g.vec(o, (1, 1, 1), (3.3, 1.1, 0.4)), 5.0, 2.0, 0.5)
    if ear:
        region = g.maprange(g.noise(g.vec(o, (1, 1, 1), (7, 2, 1)), 3.0, 2.0, 0.5), 0.35, 0.65, 0.0, 1.0)
    else:
        y = g.comp(o, 'Y')
        face = g.math('MULTIPLY', g.maprange(y, -0.78, -0.92, 0.0, 1.0), g.maprange(z, 0.65, 0.95, 0.0, 1.0))
        region = g.math('MULTIPLY', face, g.maprange(z, 1.42, 1.2, 0.0, 1.0))
    spots = g.math('MULTIPLY', g.maprange(frk, 0.5, 0.62, 0.0, 1.0), g.maprange(patch, 0.38, 0.6, 0.0, 1.0))
    base = g.mix(base, PINK, g.math('MULTIPLY', g.math('MULTIPLY', spots, region), 0.85 * pink))
    # ---- medium: cracked skin cell network
    # elephant skin creases criss-cross: two warped, anisotropic cell networks, the coarse one only
    # in patches (some skin is smoother), the fine one everywhere and faint
    w1 = g.warp(o, 14.0, 0.035)
    cells = g.voronoi(g.vec(w1, (1.0, 1.0, 1.6)), 95.0, 'DISTANCE_TO_EDGE', 'Distance', 1.0)
    vis = g.maprange(g.noise(g.vec(o, (1, 1, 1), (9, 9, 9)), 4.0, 2.0, 0.5), 0.3, 0.7, 0.55, 1.0)
    crack = g.math('MULTIPLY', g.maprange(cells, 0.0, 0.05, 1.0, 0.0), vis)
    w2 = g.warp(o, 40.0, 0.012, (3, 1, 2))
    cells2 = g.voronoi(g.vec(w2, (1.6, 1.0, 0.7), (1.7, 0.3, 2.2)), 260.0, 'DISTANCE_TO_EDGE', 'Distance', 1.0)
    crack2 = g.maprange(cells2, 0.0, 0.07, 0.8, 0.0)
    occl = g.ao(0.05)
    fold = g.maprange(occl, 0.35, 0.95, 1.0, 0.0)            # 1 deep in folds
    crack_all = g.math('MAXIMUM', crack, g.math('MULTIPLY', crack2, 0.55))
    base = g.mix(base, CHARCOAL, g.math('MULTIPLY', crack_all, g.math('ADD', 0.18, g.math('MULTIPLY', fold, 0.4))))
    base = g.mix(base, CHARCOAL, g.math('MULTIPLY', fold, 0.55))
    # ---- dust: lower legs and feet, belly, the upper surfaces; never inside the cracks
    legs = g.maprange(z, 0.45, 0.05, 0.0, 1.0)
    topd = g.math('MULTIPLY', g.maprange(up, 0.55, 0.95, 0.0, 0.55), g.maprange(g.noise(g.vec(o, (1, 1, 1)), 6.0, 3.0, 0.6), 0.45, 0.7, 0.0, 1.0))
    dustn = g.noise(g.vec(o, (1, 1, 1), (5, 5, 5)), 12.0, 4.0, 0.65)
    dmask = g.math('MULTIPLY', g.math('MAXIMUM', g.math('MULTIPLY', legs, g.maprange(dustn, 0.3, 0.6, 0.3, 1.0)), topd),
                   g.math('SUBTRACT', 1.0, g.math('MULTIPLY', crack, 0.7)))
    base = g.mix(base, DUST, g.math('MULTIPLY', dmask, 0.75 * dust))
    # ---- roughness and height
    rough = g.maprange(dmask, 0.0, 1.0, 0.72, 0.95)
    pores = g.noise(g.vec(o, (1, 1, 1)), 900.0, 2.0, 0.5)
    fine = g.noise(g.vec(o, (1, 1, 1)), 240.0, 3.0, 0.6)
    height = g.math('ADD', g.math('MULTIPLY', crack_all, -0.5), g.math('ADD', g.math('MULTIPLY', pores, 0.15), g.math('MULTIPLY', fine, 0.25)))
    if ear:
        # veins on the ear: thin branching ridges
        vein = g.voronoi(g.vec(o, (1, 1.6, 0.6)), 9.0, 'DISTANCE_TO_EDGE', 'Distance', 1.0)
        v = g.maprange(vein, 0.0, 0.025, 1.0, 0.0)
        height = g.math('ADD', height, g.math('MULTIPLY', v, 0.6))
        base = g.mix(base, (0.36, 0.3, 0.28), g.math('MULTIPLY', v, 0.25))
    return g.finish(base, rough, height, bump=0.35, bump_dist=0.004, bevel=0, ao=0.12, ao_strength=0.35)


def ivory(name='ivory'):
    g = E(name)
    o = g.obj
    # growth grain running along the tusk, staining toward the root, a polished worn tip
    grain = g.noise(g.vec(o, (8, 1.2, 8)), 18.0, 5.0, 0.6)
    lines = g.noise(g.vec(o, (60, 3, 60)), 6.0, 2.0, 0.5)
    base = g.ramp(grain, [(0.2, (0.6, 0.5, 0.36)), (0.55, (0.8, 0.72, 0.56)), (0.85, (0.86, 0.8, 0.66))])
    base = g.mix(base, (0.5, 0.4, 0.28), g.maprange(lines, 0.55, 0.75, 0.0, 0.35))
    y = g.comp(o, 'Y')
    base = g.mix(base, (0.36, 0.28, 0.2), g.maprange(y, -0.94, -0.88, 0.0, 0.85))   # stained where it leaves the lip
    rough = g.maprange(y, -1.3, -1.0, 0.22, 0.5)
    m = g.finish(base, rough, g.math('ADD', g.math('MULTIPLY', lines, 0.3), g.math('MULTIPLY', grain, 0.2)), bump=0.12, bump_dist=0.002, bevel=0, ao=0.05, ao_strength=0.4)
    g.bsdf.inputs['Subsurface Weight'].default_value = 0.15
    g.bsdf.inputs['Subsurface Radius'].default_value = (0.004, 0.003, 0.002)
    return m


def eye(name='elephant_eye'):
    g = E(name)
    base = (0.07, 0.035, 0.018)
    m = g.finish(g.mix(base, base, 0.0), 0.08, None, bevel=0, ao=0)
    g.bsdf.inputs['Coat Weight'].default_value = 1.0
    g.bsdf.inputs['Coat Roughness'].default_value = 0.02
    return m


def nail(name='toenail'):
    g = E(name)
    o = g.obj
    n = g.noise(g.vec(o, (40, 40, 6)), 30.0, 3.0, 0.6)
    base = g.ramp(n, [(0.3, (0.38, 0.35, 0.3)), (0.7, (0.6, 0.55, 0.46))])
    base = g.mix(base, DUST, 0.35)
    return g.finish(base, 0.6, n, bump=0.2, bump_dist=0.002, bevel=0, ao=0.03)


def hair(name='tail_hair'):
    g = E(name)
    return g.finish(g.mix((0.04, 0.035, 0.03), (0.04, 0.035, 0.03), 0.0), 0.55, None, bevel=0, ao=0)


def assign(parts):
    """parts: the dict from anatomy.build_animal()."""
    sk, ek, iv, ey, nl, hr = skin(), skin('elephant_ear', ear=True), ivory(), eye(), nail(), hair()
    for k, ob in parts.items():
        mat = {'body': sk, 'tuft': hr, 'nails': nl}.get(k) or (ek if k.startswith('ear') else iv if k.startswith('tusk') else ey if k.startswith('eye') else sk)
        for o in (ob if isinstance(ob, list) else [ob]):
            o.data.materials.clear()
            o.data.materials.append(mat)
            for p in o.data.polygons:
                p.use_smooth = True
