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


# --------------------------------------------------------------------------- equipment
TEAM_PREVIEW = (0.42, 0.045, 0.035)      # stands in for the player colour in renders (tinted in game)
GOLD = (0.83, 0.6, 0.22)


def _uv(g):
    tc = g.n('ShaderNodeTexCoord')
    return tc.outputs['UV']


def team_cloth(name='team_cloth', color=TEAM_PREVIEW):
    """Heavy woven saddle cloth in the faction colour: gold embroidered border on every edge with an
    inner line, a medallion panel on each side, fine weave and dust toward the hem."""
    g = E(name)
    uv = _uv(g)
    u, v = g.comp(uv, 'X'), g.comp(uv, 'Y')
    hem = g.math('MINIMUM', v, g.math('SUBTRACT', 1.0, v))            # 0 at the hems
    end = g.math('MINIMUM', u, g.math('SUBTRACT', 1.0, u))
    edge = g.math('MINIMUM', g.math('MULTIPLY', hem, 1.25), end)
    border = g.maprange(edge, 0.042, 0.036, 0.0, 1.0)
    line = g.math('MULTIPLY', g.maprange(edge, 0.058, 0.055, 0.0, 1.0), g.maprange(edge, 0.049, 0.052, 0.0, 1.0))
    # embroidery inside the border: a running diamond pattern
    wav = g.n('ShaderNodeTexWave')
    wav.bands_direction = 'DIAGONAL'
    g.link(g.vec(uv, (40, 40, 1)), wav.inputs['Vector'])
    wav.inputs['Scale'].default_value = 1.0
    diamond = g.maprange(wav.outputs['Fac'], 0.4, 0.8, 0.55, 1.0)
    # medallions: one on each side, centred on the hanging panel
    dx = g.math('SUBTRACT', u, 0.5)
    rad = []
    for vc in (0.2, 0.8):
        dy = g.math('MULTIPLY', g.math('SUBTRACT', v, vc), 0.75)
        rad.append(g.math('SQRT', g.math('ADD', g.math('POWER', dx, 2.0), g.math('POWER', dy, 2.0))))
    r = g.math('MINIMUM', rad[0], rad[1])
    ring = g.math('MULTIPLY', g.maprange(r, 0.15, 0.14, 0.0, 1.0), g.maprange(r, 0.115, 0.125, 0.0, 1.0))
    disc = g.maprange(r, 0.115, 0.11, 0.0, 1.0)
    star = g.math('MULTIPLY', g.maprange(r, 0.08, 0.075, 0.0, 1.0), 1.0)
    base = g.mix(color, (color[0] * 0.55, color[1] * 0.55, color[2] * 0.55), g.maprange(g.noise(g.vec(g.obj, (1, 1, 1)), 6.0, 3.0, 0.5), 0.3, 0.7, 0.0, 0.6))
    base = g.mix(base, (0.12, 0.07, 0.05), disc)                                  # dark field inside the medallion
    gold = g.mix(GOLD, (0.5, 0.33, 0.1), g.maprange(diamond, 0.55, 1.0, 1.0, 0.0))
    deco = g.math('MAXIMUM', g.math('MAXIMUM', border, line), g.math('MAXIMUM', ring, star))
    base = g.mix(base, gold, deco)
    # weave and wear: a fine cross weave, dust and fading toward the hem
    weave = g.n('ShaderNodeTexWave')
    weave.bands_direction = 'X'
    g.link(g.vec(g.obj, (1, 1, 1)), weave.inputs['Vector'])
    weave.inputs['Scale'].default_value = 420.0
    weave2 = g.n('ShaderNodeTexWave')
    weave2.bands_direction = 'Z'
    g.link(g.vec(g.obj, (1, 1, 1)), weave2.inputs['Vector'])
    weave2.inputs['Scale'].default_value = 420.0
    w = g.math('MULTIPLY', weave.outputs['Fac'], weave2.outputs['Fac'])
    dustm = g.math('MULTIPLY', g.maprange(hem, 0.2, 0.0, 0.0, 0.45), g.maprange(g.noise(g.vec(g.obj, (1, 1, 1)), 14.0, 3.0, 0.6), 0.35, 0.7, 0.2, 1.0))
    base = g.mix(base, DUST, dustm)
    rough = g.mix(0.88, 0.45, deco)
    metal = g.math('MULTIPLY', deco, 0.6)
    height = g.math('ADD', g.math('MULTIPLY', w, 0.3), g.math('MULTIPLY', deco, 0.8))
    return g.finish(base, rough, height, bump=0.25, bump_dist=0.002, metal=metal, bevel=0, ao=0.05, ao_strength=0.5)


def leather(name='leather', color=(0.19, 0.1, 0.05)):
    g = E(name)
    o = g.obj
    n = g.noise(g.vec(o, (1, 1, 1)), 90.0, 4.0, 0.6)
    scuff = g.noise(g.vec(o, (1, 1, 1), (2, 2, 2)), 25.0, 3.0, 0.6)
    base = g.mix(color, (0.32, 0.2, 0.11), g.maprange(scuff, 0.55, 0.75, 0.0, 0.7))
    base = g.mix(base, (0.08, 0.045, 0.025), g.maprange(n, 0.4, 0.6, 0.0, 0.3))
    return g.finish(base, g.maprange(scuff, 0.4, 0.8, 0.55, 0.8), n, bump=0.2, bump_dist=0.002, bevel=0.002, ao=0.04)


def metal(name, color, rough=0.32, tarnish=(0.2, 0.16, 0.08)):
    g = E(name)
    o = g.obj
    n = g.noise(g.vec(o, (1, 1, 1)), 30.0, 4.0, 0.6)
    base = g.mix(color, tarnish, g.maprange(n, 0.45, 0.7, 0.0, 0.6))
    r = g.maprange(n, 0.3, 0.7, rough * 0.7, rough * 1.6)
    return g.finish(base, r, g.noise(g.vec(o, (1, 1, 1)), 300.0, 2.0, 0.5), bump=0.05, bump_dist=0.001, metal=1.0, bevel=0.0015, ao=0.04, ao_strength=0.4)


def plain(name, color, rough=0.85, bump_scale=200.0, bump=0.15):
    g = E(name)
    o = g.obj
    n = g.noise(g.vec(o, (1, 1, 1)), 12.0, 3.0, 0.5)
    base = g.mix(color, tuple(c * 0.7 for c in color), g.maprange(n, 0.35, 0.7, 0.0, 0.7))
    return g.finish(base, rough, g.noise(g.vec(o, (1, 1, 1)), bump_scale, 3.0, 0.6), bump=bump, bump_dist=0.002, bevel=0, ao=0.04)


def hwood(name, color, dark):
    """Howdah timber: grain stretched along the longest axis of each board (boards run along X or Y)."""
    g = E(name)
    o = g.obj
    gx = g.noise(g.vec(o, (4, 60, 60)), 3.0, 6.0, 0.6, dist=0.6)
    gy = g.noise(g.vec(o, (60, 4, 60)), 3.0, 6.0, 0.6, dist=0.6)
    grain = g.math('MAXIMUM', gx, gy)
    base = g.ramp(grain, [(0.3, dark), (0.7, color)])
    wear = g.noise(g.vec(o, (1, 1, 1)), 18.0, 3.0, 0.6)
    base = g.mix(base, (0.42, 0.38, 0.33), g.maprange(wear, 0.6, 0.8, 0.0, 0.45))
    return g.finish(base, 0.78, grain, bump=0.3, bump_dist=0.003, bevel=0.003, ao=0.05)


def gear_mats():
    return dict(
        team_cloth=team_cloth(),
        gold_thread=metal('gold_thread', GOLD, rough=0.45),
        quilt=plain('quilt', (0.62, 0.55, 0.42), 0.9),
        leather=leather(),
        brass=metal('brass', (0.78, 0.6, 0.3), rough=0.3),
        bronze=metal('bronze', (0.55, 0.36, 0.18), rough=0.35, tarnish=(0.18, 0.26, 0.2)),
        rope=plain('rope', (0.55, 0.46, 0.31), 0.9, bump_scale=600, bump=0.4),
        wood=hwood('howdah_wood', (0.45, 0.29, 0.15), (0.24, 0.14, 0.07)),
        dwood=hwood('howdah_dwood', (0.3, 0.18, 0.09), (0.14, 0.08, 0.04)),
        steel=metal('steel', (0.62, 0.63, 0.66), rough=0.28, tarnish=(0.3, 0.27, 0.24)),
        steel_plate=metal('steel_plate', (0.46, 0.47, 0.5), rough=0.42, tarnish=(0.24, 0.22, 0.2)),
        gold=metal('gold', GOLD, rough=0.25),
        team_banner=plain('team_banner', TEAM_PREVIEW, 0.8, 300, 0.2),
        team_plume=plain('team_plume', (TEAM_PREVIEW[0] * 1.3, TEAM_PREVIEW[1] * 1.3, TEAM_PREVIEW[2] * 1.3), 0.7, 500, 0.3),
        team_lace=plain('team_lace', TEAM_PREVIEW, 0.75, 600, 0.4),
        steel_engraved=engraved(),
        mail=mail(),
    )


def engraved(name='steel_engraved'):
    """Forged steel with gold-inlaid engraving: flowing scrolls from warped cell edges, hammer marks."""
    g = E(name)
    o = g.obj
    w = g.warp(o, 9.0, 0.06)
    scroll = g.voronoi(g.vec(w, (1, 1, 1)), 22.0, 'DISTANCE_TO_EDGE', 'Distance', 1.0)
    line = g.maprange(scroll, 0.0, 0.012, 1.0, 0.0)
    wav = g.n('ShaderNodeTexWave')
    wav.wave_profile = 'SIN'
    g.link(g.warp(o, 20.0, 0.03, (2, 2, 2)), wav.inputs['Vector'])
    wav.inputs['Scale'].default_value = 60.0
    wav.inputs['Distortion'].default_value = 6.0
    fine = g.math('MULTIPLY', g.maprange(wav.outputs['Fac'], 0.92, 1.0, 0.0, 1.0), 0.6)
    inlay = g.math('MAXIMUM', line, fine)
    hammer = g.voronoi(g.vec(o, (1, 1, 1)), 90.0, 'F1', 'Distance', 1.0)
    n = g.noise(g.vec(o, (1, 1, 1)), 25.0, 4.0, 0.6)
    steel = g.mix((0.4, 0.405, 0.42), (0.2, 0.19, 0.18), g.maprange(n, 0.45, 0.75, 0.0, 0.7))
    base = g.mix(steel, GOLD, inlay)
    rough = g.mix(g.maprange(n, 0.3, 0.8, 0.32, 0.55), 0.3, inlay)
    height = g.math('ADD', g.math('MULTIPLY', inlay, -0.4), g.math('MULTIPLY', hammer, 0.25))
    return g.finish(base, rough, height, bump=0.25, bump_dist=0.0015, metal=1.0, bevel=0.002, ao=0.04, ao_strength=0.4)


def mail(name='mail'):
    """Riveted mail: small rings from Voronoi cells, dark between them."""
    g = E(name)
    o = g.obj
    c = g.voronoi(g.vec(o, (1, 1, 1.4)), 520.0, 'F1', 'Distance', 0.15)
    ring = g.math('MULTIPLY', g.maprange(c, 0.18, 0.3, 0.0, 1.0), g.maprange(c, 0.5, 0.38, 0.0, 1.0))
    base = g.mix((0.08, 0.075, 0.07), (0.5, 0.5, 0.52), ring)
    return g.finish(base, 0.4, ring, bump=0.6, bump_dist=0.0015, metal=1.0, bevel=0, ao=0.03)
