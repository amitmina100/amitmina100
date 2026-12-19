"""Physically based material library for the barracks master asset (Cycles).

Every material is a Principled BSDF graph driven by the per-element attributes from core.py:
  lc   element-local coordinates: wood grain is noise stretched along local X, so it follows every
       beam, plank and shingle; each stone samples its own patch of texture,
  var  per-element random: colour, value and roughness differ from piece to piece,
  wear weathering weight: moss, lichen, dirt, fading.
Large-scale variation uses object position, small-scale detail the project's own tiling texture
images (art/textures) mapped through lc, cracks and pores come from Voronoi and stretched noise,
crevices darken through the AO node, edges catch light through the Bevel node.
"""
import os

import bpy

from .render import ROOT

TEX = os.path.join(ROOT, 'art', 'textures')


class G:
    def __init__(self, name):
        self.m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.nt.nodes.clear()
        self.out = self.n('ShaderNodeOutputMaterial')
        self.bsdf = self.n('ShaderNodeBsdfPrincipled')
        self.link(self.bsdf.outputs[0], self.out.inputs['Surface'])
        self.lc = self.attr('lc').outputs['Vector']
        self.var = self.attr('var').outputs['Fac']
        self.wear = self.attr('wear').outputs['Fac']
        self.geo = self.n('ShaderNodeNewGeometry')
        self.pos = self.geo.outputs['Position']

    def n(self, kind, **kw):
        node = self.nt.nodes.new(kind)
        for k, v in kw.items():
            setattr(node, k, v)
        return node

    def link(self, a, b):
        self.nt.links.new(a, b)

    def attr(self, name):
        a = self.n('ShaderNodeAttribute')
        a.attribute_name = name
        return a

    def vec(self, src, scale=(1, 1, 1), off=(0, 0, 0)):
        m = self.n('ShaderNodeMapping')
        self.link(src, m.inputs['Vector'])
        m.inputs['Scale'].default_value = scale
        m.inputs['Location'].default_value = off
        return m.outputs['Vector']

    def noise(self, v, scale=5.0, detail=4.0, rough=0.55, dist=0.0, out='Fac'):
        t = self.n('ShaderNodeTexNoise')
        self.link(v, t.inputs['Vector'])
        t.inputs['Scale'].default_value = scale
        t.inputs['Detail'].default_value = detail
        t.inputs['Roughness'].default_value = rough
        t.inputs['Distortion'].default_value = dist
        return t.outputs[out]

    def voronoi(self, v, scale=10.0, feature='F1', out='Distance', rand=1.0):
        t = self.n('ShaderNodeTexVoronoi')
        t.feature = feature
        self.link(v, t.inputs['Vector'])
        t.inputs['Scale'].default_value = scale
        t.inputs['Randomness'].default_value = rand
        return t.outputs[out]

    def image(self, name, v, srgb=True):
        t = self.n('ShaderNodeTexImage')
        img = bpy.data.images.get(name + '.png') or bpy.data.images.load(os.path.join(TEX, name + '.png'))
        if not srgb:
            img.colorspace_settings.name = 'Non-Color'
        t.image = img
        t.interpolation = 'Cubic'
        self.link(v, t.inputs['Vector'])
        return t.outputs['Color']

    def ramp(self, fac, stops, interp='LINEAR'):
        r = self.n('ShaderNodeValToRGB')
        r.color_ramp.interpolation = interp
        els = r.color_ramp.elements
        while len(els) < len(stops):
            els.new(0.5)
        for e, (p, c) in zip(els, stops):
            e.position = p
            e.color = (*c, 1) if len(c) == 3 else c
        self.link(fac, r.inputs['Fac'])
        return r.outputs['Color']

    def mix(self, a, b, fac, blend='MIX'):
        m = self.n('ShaderNodeMix')
        m.data_type = 'RGBA'
        m.blend_type = blend
        for k, (sock, v) in enumerate(((m.inputs[6], a), (m.inputs[7], b), (m.inputs['Factor'], fac))):
            if isinstance(v, (int, float)):
                sock.default_value = v if k == 2 else (v, v, v, 1)
            elif isinstance(v, tuple):
                sock.default_value = (*v, 1) if len(v) == 3 else v
            else:
                self.link(v, sock)
        return m.outputs[2]

    def math(self, op, a, b=0.0, clamp=False):
        m = self.n('ShaderNodeMath')
        m.operation = op
        m.use_clamp = clamp
        for sock, v in ((m.inputs[0], a), (m.inputs[1], b)):
            if isinstance(v, (int, float)):
                sock.default_value = v
            else:
                self.link(v, sock)
        return m.outputs[0]

    def maprange(self, v, a, b, c=0.0, d=1.0):
        m = self.n('ShaderNodeMapRange')
        self.link(v, m.inputs['Value'])
        m.inputs['From Min'].default_value = a
        m.inputs['From Max'].default_value = b
        m.inputs['To Min'].default_value = c
        m.inputs['To Max'].default_value = d
        m.clamp = True
        return m.outputs['Result']

    def up(self):
        s = self.n('ShaderNodeSeparateXYZ')
        self.link(self.geo.outputs['Normal'], s.inputs[0])
        return s.outputs['Z']

    def z(self):
        s = self.n('ShaderNodeSeparateXYZ')
        self.link(self.pos, s.inputs[0])
        return s.outputs['Z']

    def ao(self, dist=0.06):
        a = self.n('ShaderNodeAmbientOcclusion')
        a.inputs['Distance'].default_value = dist
        a.samples = 8
        return a.outputs['AO']

    def finish(self, color, rough=0.85, height=None, bump=0.4, bump_dist=0.01, metal=0.0, bevel=0.004, ao=0.06, ao_strength=0.55):
        if ao:
            occl = self.maprange(self.ao(ao), 0.0, 1.0, 1.0 - ao_strength, 1.0)
            color = self.mix(color, occl, 1.0, 'MULTIPLY')
        self.link(color, self.bsdf.inputs['Base Color'])
        if isinstance(rough, (int, float)):
            self.bsdf.inputs['Roughness'].default_value = rough
        else:
            self.link(rough, self.bsdf.inputs['Roughness'])
        if isinstance(metal, (int, float)):
            self.bsdf.inputs['Metallic'].default_value = metal
        else:
            self.link(metal, self.bsdf.inputs['Metallic'])
        nrm = None
        if bevel:
            bv = self.n('ShaderNodeBevel')
            bv.inputs['Radius'].default_value = bevel
            bv.samples = 6
            nrm = bv.outputs['Normal']
        if height is not None:
            b = self.n('ShaderNodeBump')
            b.inputs['Strength'].default_value = bump
            b.inputs['Distance'].default_value = bump_dist
            self.link(height, b.inputs['Height'])
            if nrm is not None:
                self.link(nrm, b.inputs['Normal'])
            nrm = b.outputs['Normal']
        if nrm is not None:
            self.link(nrm, self.bsdf.inputs['Normal'])
        return self.m


# ------------------------------------------------------------------ wood family
def wood(name, dark, light, weather=(0.42, 0.4, 0.36), grain_scale=(2.0, 34.0, 34.0), tex='oak', moss=True, rough=0.82, var_amt=0.35,
         crack=True, img_mix=0.35):
    g = G(name)
    v = g.vec(g.lc, grain_scale)
    grain = g.noise(v, 3.0, 8.0, 0.62, dist=0.4)
    rings = g.noise(g.vec(g.lc, (0.6, 9, 9)), 2.0, 3.0, 0.5)
    base = g.ramp(g.math('ADD', g.math('MULTIPLY', grain, 0.7), g.math('MULTIPLY', rings, 0.3)), [(0.25, dark), (0.75, light)])
    img = g.image(tex, g.vec(g.lc, (1.3, 2.6, 2.6)))
    base = g.mix(base, img, img_mix, 'OVERLAY')
    # piece-to-piece value shift
    vv = g.maprange(g.var, 0, 1, 1 - var_amt, 1 + var_amt * 0.6)
    base = g.mix(base, g.ramp(vv, [(0.0, (0, 0, 0)), (1.0, (1, 1, 1))]) if False else base, 0.0)
    shade = g.n('ShaderNodeCombineColor')
    for i in range(3):
        g.link(vv, shade.inputs[i])
    base = g.mix(base, shade.outputs[0], 1.0, 'MULTIPLY')
    # grey silvering where weathered, worse on upward faces
    weath = g.math('MULTIPLY', g.math('ADD', g.wear, g.math('MULTIPLY', g.maprange(g.up(), 0.3, 1.0), 0.5)), g.noise(g.vec(g.pos, (1, 1, 1)), 3.0, 3.0), clamp=True)
    base = g.mix(base, weather, g.math('MULTIPLY', weath, 0.75))
    height = g.math('MULTIPLY', grain, 0.6)
    if crack:
        cr = g.noise(g.vec(g.lc, (1.0, 70.0, 70.0)), 2.0, 2.0, 0.5)
        crm = g.maprange(cr, 0.48, 0.5, 1.0, 0.0)
        crm = g.math('MULTIPLY', crm, g.maprange(g.noise(g.vec(g.lc, (2, 2, 2)), 3.0), 0.5, 0.6), clamp=True)
        base = g.mix(base, (0.03, 0.025, 0.02), g.math('MULTIPLY', crm, 0.85))
        height = g.math('SUBTRACT', height, g.math('MULTIPLY', crm, 0.5))
    if moss:
        mm = g.math('MULTIPLY', g.math('MULTIPLY', g.wear, g.maprange(g.up(), 0.4, 0.9)), g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 9.0, 4.0), 0.45, 0.62), clamp=True)
        base = g.mix(base, g.mix((0.11, 0.15, 0.04), (0.2, 0.24, 0.07), g.noise(g.pos, 40.0)), mm)
    r = g.maprange(g.var, 0, 1, rough - 0.08, rough + 0.08)
    return g.finish(base, rough=r, height=height, bump=0.35, bump_dist=0.006, bevel=0.0035)


def shingle():
    g = G('shingle')
    v = g.vec(g.lc, (2.0, 30.0, 30.0))
    grain = g.noise(v, 4.0, 8.0, 0.65, dist=0.3)
    # every shingle its own weathering: silver-grey, brown, a few dark ones
    tint = g.ramp(g.var, [(0.0, (0.24, 0.19, 0.14)), (0.4, (0.3, 0.25, 0.19)), (0.75, (0.34, 0.3, 0.25)), (1.0, (0.28, 0.25, 0.21))])
    base = g.mix(tint, g.ramp(grain, [(0.2, (0.55, 0.5, 0.45)), (0.8, (1.2, 1.15, 1.1))]), 1.0, 'MULTIPLY')
    img = g.image('wood', g.vec(g.lc, (2.0, 4.0, 4.0)))
    base = g.mix(base, img, 0.25, 'OVERLAY')
    bleach = g.maprange(g.z(), 1.45, 2.15)
    base = g.mix(base, (0.42, 0.39, 0.35), g.math('MULTIPLY', bleach, g.math('MULTIPLY', g.noise(g.vec(g.pos, (1, 1, 1)), 3.0), 0.7)))
    base = g.mix(base, (0.13, 0.11, 0.09), g.math('MULTIPLY', g.maprange(g.z(), 1.45, 1.2), 0.45))
    # darker toward the head (under the course above) - lc.x runs head->butt along the slope
    sx = g.n('ShaderNodeSeparateXYZ')
    g.link(g.attr('lc').outputs['Vector'], sx.inputs[0])
    # lichen and moss on the low courses and in damp patches
    damp = g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 2.5, 4.0), 0.5, 0.68)
    mm = g.math('MULTIPLY', g.math('MAXIMUM', g.wear, g.math('MULTIPLY', damp, 0.6)), g.maprange(g.noise(g.vec(g.lc, (1, 1, 1)), 18.0, 3.0), 0.42, 0.6), clamp=True)
    moss = g.mix((0.12, 0.15, 0.05), (0.27, 0.29, 0.12), g.noise(g.pos, 60.0))
    base = g.mix(base, moss, g.math('MULTIPLY', mm, 0.85))
    # lichen dots
    lic = g.maprange(g.voronoi(g.vec(g.lc, (1, 1, 1)), 30.0), 0.0, 0.12, 1.0, 0.0)
    lic = g.math('MULTIPLY', lic, g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 4.0), 0.55, 0.7), clamp=True)
    base = g.mix(base, (0.55, 0.56, 0.45), g.math('MULTIPLY', lic, 0.5))
    cr = g.maprange(g.noise(g.vec(g.lc, (1.0, 90.0, 90.0)), 2.0, 2.0), 0.485, 0.5, 1.0, 0.0)
    base = g.mix(base, (0.04, 0.035, 0.03), g.math('MULTIPLY', cr, 0.7))
    height = g.math('SUBTRACT', grain, g.math('MULTIPLY', cr, 0.6))
    return g.finish(base, rough=g.maprange(g.var, 0, 1, 0.78, 0.92), height=height, bump=0.45, bump_dist=0.005, bevel=0.003, ao=0.05, ao_strength=0.6)


# ------------------------------------------------------------------ stone family
def stone(name='stone', palette=None, rough_bump=1.0, moss_amt=1.0):
    g = G(name)
    palette = palette or [(0.0, (0.3, 0.29, 0.27)), (0.3, (0.42, 0.38, 0.31)), (0.55, (0.37, 0.35, 0.32)), (0.8, (0.45, 0.36, 0.25)), (1.0, (0.28, 0.27, 0.26))]
    tint = g.ramp(g.var, palette)
    mott = g.noise(g.vec(g.lc, (1, 1, 1)), 6.0, 6.0, 0.6)
    base = g.mix(tint, g.ramp(mott, [(0.3, (0.75, 0.73, 0.7)), (0.7, (1.15, 1.12, 1.08))]), 1.0, 'MULTIPLY')
    img = g.image('stone', g.vec(g.lc, (2.0, 2.0, 2.0)))
    base = g.mix(base, img, 0.35, 'OVERLAY')
    # pits and grain
    pits = g.maprange(g.voronoi(g.vec(g.lc, (1, 1, 1)), 60.0), 0.0, 0.18, 1.0, 0.0)
    base = g.mix(base, (0.18, 0.17, 0.16), g.math('MULTIPLY', pits, 0.45))
    fine = g.noise(g.vec(g.lc, (1, 1, 1)), 80.0, 4.0, 0.7)
    # hairline cracks
    cr = g.maprange(g.noise(g.vec(g.lc, (1, 1, 1)), 9.0, 3.0, 0.5, dist=1.2), 0.495, 0.505, 1.0, 0.0)
    cr = g.math('MULTIPLY', cr, g.maprange(g.noise(g.vec(g.lc, (1, 1, 1)), 3.0), 0.55, 0.65), clamp=True)
    base = g.mix(base, (0.12, 0.11, 0.1), g.math('MULTIPLY', cr, 0.8))
    # mineral stains running down from above
    st = g.noise(g.vec(g.pos, (9.0, 9.0, 0.8)), 3.0, 3.0)
    base = g.mix(base, (0.3, 0.27, 0.22), g.math('MULTIPLY', g.maprange(st, 0.55, 0.75), 0.5))
    # dirt at the foot, moss on the low courses and on top faces in damp places
    low = g.maprange(g.z(), 0.0, 0.2, 1.0, 0.0)
    base = g.mix(base, (0.22, 0.18, 0.13), g.math('MULTIPLY', low, 0.55))
    damp = g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 3.0, 4.0), 0.45, 0.65)
    mz = g.math('ADD', g.math('MULTIPLY', g.wear, 0.9), g.math('MULTIPLY', g.maprange(g.up(), 0.5, 0.95), 0.45))
    mm = g.math('MULTIPLY', g.math('MULTIPLY', mz, damp), g.maprange(g.noise(g.vec(g.lc, (1, 1, 1)), 14.0, 4.0), 0.4, 0.58), clamp=True)
    moss = g.mix((0.1, 0.15, 0.04), (0.24, 0.29, 0.09), g.noise(g.pos, 50.0))
    base = g.mix(base, moss, g.math('MULTIPLY', mm, 0.9 * moss_amt))
    height = g.math('ADD', g.math('MULTIPLY', fine, 0.35 * rough_bump), g.math('MULTIPLY', mott, 0.5 * rough_bump))
    height = g.math('SUBTRACT', height, g.math('MULTIPLY', g.math('ADD', pits, cr), 0.35))
    return g.finish(base, rough=g.mix(0.82, 0.98, mm), height=height, bump=0.5, bump_dist=0.012, bevel=0.0, ao=0.08, ao_strength=0.5)


def mortar():
    g = G('mortar')
    n = g.noise(g.vec(g.pos, (1, 1, 1)), 60.0, 4.0, 0.7)
    base = g.ramp(n, [(0.3, (0.16, 0.15, 0.13)), (0.7, (0.25, 0.23, 0.2))])
    low = g.maprange(g.z(), 0.0, 0.25, 1.0, 0.0)
    base = g.mix(base, (0.17, 0.15, 0.11), g.math('MULTIPLY', low, 0.6))
    return g.finish(base, rough=0.95, height=n, bump=0.3, bump_dist=0.006, bevel=0, ao=0.05, ao_strength=0.7)


def plaster():
    g = G('plaster')
    blot = g.noise(g.vec(g.pos, (1, 1, 1)), 4.0, 5.0, 0.6)
    base = g.ramp(blot, [(0.3, (0.5, 0.46, 0.38)), (0.7, (0.64, 0.59, 0.5))])
    img = g.image('plaster', g.vec(g.pos, (2.5, 2.5, 2.5)))
    base = g.mix(base, img, 0.3, 'OVERLAY')
    streak = g.noise(g.vec(g.pos, (14.0, 14.0, 1.2)), 2.0, 3.0)
    base = g.mix(base, (0.36, 0.32, 0.26), g.math('MULTIPLY', g.maprange(streak, 0.55, 0.75), 0.45))
    base = g.mix(base, (0.3, 0.25, 0.18), g.math('MULTIPLY', g.wear, 0.7))
    # patched and flaking spots showing the daub beneath
    flake = g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 7.0, 6.0, 0.7), 0.66, 0.7)
    base = g.mix(base, (0.36, 0.28, 0.19), flake)
    fine = g.noise(g.vec(g.pos, (1, 1, 1)), 120.0, 3.0)
    return g.finish(base, rough=0.92, height=g.math('SUBTRACT', fine, g.math('MULTIPLY', flake, 1.5)), bump=0.3, bump_dist=0.005, bevel=0, ao=0.06, ao_strength=0.55)


# ------------------------------------------------------------------ thatch and straw
def thatch(name='thatch', fresh=(0.62, 0.47, 0.22), old=(0.33, 0.27, 0.19)):
    g = G(name)
    strands = g.noise(g.vec(g.lc, (2.0, 160.0, 160.0)), 2.0, 6.0, 0.7)
    tint = g.mix(fresh, old, g.math('MULTIPLY', g.wear, g.maprange(g.var, 0, 1, 0.6, 1.0)))
    base = g.mix(tint, g.ramp(strands, [(0.25, (0.45, 0.42, 0.38)), (0.75, (1.2, 1.12, 1.0))]), 1.0, 'MULTIPLY')
    img = g.image('thatch', g.vec(g.lc, (3.0, 6.0, 6.0)))
    base = g.mix(base, img, 0.3, 'OVERLAY')
    blot = g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 6.0, 3.0), 0.5, 0.68)
    base = g.mix(base, (0.24, 0.21, 0.16), g.math('MULTIPLY', blot, 0.6))
    streak = g.maprange(g.noise(g.vec(g.pos, (18.0, 1.5, 18.0)), 3.0, 3.0), 0.58, 0.72)
    base = g.mix(base, (0.16, 0.17, 0.08), g.math('MULTIPLY', streak, 0.45))
    return g.finish(base, rough=0.95, height=strands, bump=0.6, bump_dist=0.006, bevel=0, ao=0.06, ao_strength=0.65)


def simple(name, color, rough=0.85, metal=0.0, noise=0.15, scale=40.0, bump=0.2, emit=None, ao=0.04):
    g = G(name)
    n = g.noise(g.vec(g.lc, (1, 1, 1)), scale, 4.0, 0.6)
    base = g.mix(color, g.ramp(n, [(0.3, tuple(c * (1 - noise) for c in color)), (0.7, tuple(min(1, c * (1 + noise)) for c in color))]), 1.0)
    if emit:
        g.bsdf.inputs['Emission Color'].default_value = (*emit[0], 1)
        g.bsdf.inputs['Emission Strength'].default_value = emit[1]
    return g.finish(base, rough=rough, height=n, bump=bump, bump_dist=0.004, metal=metal, bevel=0, ao=ao, ao_strength=0.5 if ao else 0)


def iron():
    g = G('iron')
    rust = g.maprange(g.noise(g.vec(g.lc, (1, 1, 1)), 25.0, 5.0, 0.65), 0.5, 0.68)
    base = g.mix((0.07, 0.065, 0.06), (0.22, 0.1, 0.04), rust)
    return g.finish(base, rough=g.mix(0.5, 0.92, rust), metal=g.mix(0.75, 0.0, rust), height=rust, bump=0.3, bump_dist=0.003, bevel=0.002, ao=0.03)


def cloth(name, color, weave='canvas'):
    g = G(name)
    w = g.image(weave, g.vec(g.lc, (9.0, 9.0, 9.0)), srgb=True)
    folds = g.noise(g.vec(g.pos, (1, 1, 1)), 5.0, 3.0)
    base = g.mix(color, w, 0.35, 'OVERLAY')
    base = g.mix(base, g.ramp(folds, [(0.3, (0.85, 0.85, 0.85)), (0.7, (1.05, 1.05, 1.05))]), 1.0, 'MULTIPLY')
    # faded, dirty, frayed hem
    base = g.mix(base, (0.25, 0.22, 0.18), g.math('MULTIPLY', g.wear, 0.55))
    return g.finish(base, rough=0.93, height=g.math('MULTIPLY', w if False else folds, 0.3), bump=0.15, bump_dist=0.004, bevel=0, ao=0.05, ao_strength=0.55)


def ground(name='ground', a=(0.29, 0.23, 0.16), b=(0.37, 0.3, 0.21), straw=True):
    g = G(name)
    n = g.noise(g.vec(g.pos, (1, 1, 1)), 5.0, 6.0, 0.6)
    base = g.ramp(n, [(0.3, a), (0.7, b)])
    img = g.image('earth', g.vec(g.pos, (2.2, 2.2, 2.2)))
    base = g.mix(base, img, 0.45, 'OVERLAY')
    # damp dark patches, little stones, scattered straw
    damp = g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 2.5, 3.0), 0.56, 0.7)
    base = g.mix(base, (0.15, 0.12, 0.09), g.math('MULTIPLY', damp, 0.6))
    st = g.maprange(g.voronoi(g.vec(g.pos, (1, 1, 1)), 45.0), 0.0, 0.1, 1.0, 0.0)
    st = g.math('MULTIPLY', st, g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 13.0), 0.55, 0.62), clamp=True)
    base = g.mix(base, (0.5, 0.47, 0.42), st)
    if straw:
        sw = g.maprange(g.noise(g.vec(g.pos, (60, 6, 1)), 2.0, 2.0), 0.7, 0.75)
        sw = g.math('MULTIPLY', sw, g.maprange(g.noise(g.vec(g.pos, (1, 1, 1)), 6.0), 0.55, 0.65), clamp=True)
        base = g.mix(base, (0.55, 0.43, 0.22), sw)
    h = g.math('ADD', g.math('MULTIPLY', n, 0.5), st)
    m = g.finish(base, rough=g.mix(0.95, 0.6, damp), height=h, bump=0.4, bump_dist=0.01, bevel=0, ao=0.1, ao_strength=0.55)
    # fade into the terrain at the rim: dithered transparency driven by 'wear'
    fade = g.maprange(g.math('ADD', g.wear, g.math('MULTIPLY', g.noise(g.vec(g.pos, (1, 1, 1)), 8.0, 4.0), 0.5)), 0.65, 1.2)
    tr = g.n('ShaderNodeBsdfTransparent')
    mx = g.n('ShaderNodeMixShader')
    g.link(fade, mx.inputs['Fac'])
    g.link(g.bsdf.outputs[0], mx.inputs[1])
    g.link(tr.outputs[0], mx.inputs[2])
    g.link(mx.outputs[0], g.out.inputs['Surface'])
    return m


def foliage(name, root, tip, rough=0.7):
    g = G(name)
    base = g.mix(root, tip, g.wear)
    base = g.mix(base, g.ramp(g.var, [(0, (0.75, 0.75, 0.6)), (1, (1.15, 1.1, 1.0))]), 1.0, 'MULTIPLY')
    g.bsdf.inputs['Subsurface Weight'].default_value = 0.0
    m = g.finish(base, rough=rough, bevel=0, ao=0.04, ao_strength=0.4)
    tl = g.n('ShaderNodeBsdfTranslucent')
    g.link(base, tl.inputs['Color'])
    mx = g.n('ShaderNodeMixShader')
    mx.inputs['Fac'].default_value = 0.25
    g.link(g.bsdf.outputs[0], mx.inputs[1])
    g.link(tl.outputs[0], mx.inputs[2])
    g.link(mx.outputs[0], g.out.inputs['Surface'])
    return m


def moss():
    g = G('moss')
    n = g.noise(g.vec(g.pos, (1, 1, 1)), 60.0, 6.0, 0.7)
    base = g.ramp(n, [(0.25, (0.07, 0.11, 0.03)), (0.55, (0.15, 0.21, 0.05)), (0.85, (0.3, 0.33, 0.1))])
    return g.finish(base, rough=1.0, height=n, bump=0.8, bump_dist=0.006, bevel=0, ao=0.03)


TEAM_PREVIEW = (0.1, 0.2, 0.48)


def library():
    L = {}
    L['timber'] = wood('timber', (0.07, 0.05, 0.035), (0.2, 0.15, 0.1), weather=(0.33, 0.31, 0.28))
    L['peg'] = wood('peg', (0.14, 0.1, 0.06), (0.3, 0.22, 0.14), crack=False, moss=False)
    L['planks'] = wood('planks', (0.2, 0.15, 0.1), (0.4, 0.31, 0.21), weather=(0.45, 0.42, 0.37))
    L['deck'] = wood('deck', (0.05, 0.04, 0.03), (0.12, 0.09, 0.06), moss=False)
    L['door'] = wood('door', (0.12, 0.07, 0.04), (0.28, 0.17, 0.1), weather=(0.36, 0.32, 0.28), tex='wood')
    L['crate'] = wood('crate', (0.26, 0.19, 0.12), (0.48, 0.37, 0.24), tex='wood', moss=False)
    L['barrel'] = wood('barrel', (0.16, 0.1, 0.05), (0.34, 0.22, 0.12), moss=False)
    L['shaft'] = wood('shaft', (0.3, 0.22, 0.13), (0.5, 0.39, 0.25), moss=False, crack=False)
    L['hazel'] = wood('hazel', (0.18, 0.12, 0.07), (0.3, 0.21, 0.12), moss=False, crack=False)
    L['shingle'] = shingle()
    L['stone'] = stone('stone')
    L['stone_dressed'] = stone('stone_dressed', [(0.0, (0.45, 0.39, 0.3)), (0.5, (0.52, 0.45, 0.35)), (1.0, (0.42, 0.38, 0.33))], rough_bump=0.6, moss_amt=0.7)
    L['pebble'] = stone('pebble', [(0.0, (0.38, 0.37, 0.35)), (1.0, (0.55, 0.52, 0.47))])
    L['mortar'] = mortar()
    L['plaster'] = plaster()
    L['thatch'] = thatch()
    L['straw'] = thatch('straw', fresh=(0.68, 0.54, 0.27), old=(0.42, 0.35, 0.23))
    L['iron'] = iron()
    L['steel'] = simple('steel', (0.55, 0.55, 0.57), rough=0.32, metal=1.0, noise=0.2)
    L['team_cloth'] = cloth('team_cloth', TEAM_PREVIEW)
    L['trim'] = cloth('trim', (0.42, 0.28, 0.1))
    L['canvas'] = cloth('canvas', (0.62, 0.56, 0.45))
    L['sacking'] = cloth('sacking', (0.5, 0.42, 0.29))
    L['rope'] = simple('rope', (0.4, 0.31, 0.19), rough=0.95, noise=0.35, scale=120.0, bump=0.6)
    L['leather'] = simple('leather', (0.2, 0.12, 0.07), rough=0.6, noise=0.2)
    L['interior'] = simple('interior', (0.02, 0.018, 0.016), rough=1.0, noise=0.0, ao=0)
    L['interior_lit'] = simple('interior_lit', (0.03, 0.02, 0.012), rough=1.0, noise=0.0, emit=((1.0, 0.52, 0.2), 0.9), ao=0)
    L['ground'] = ground('ground')
    L['path'] = ground('path', (0.22, 0.17, 0.12), (0.29, 0.23, 0.16), straw=False)
    L['grass'] = foliage('grass', (0.1, 0.17, 0.04), (0.38, 0.38, 0.13))
    L['weed'] = foliage('weed', (0.08, 0.15, 0.04), (0.2, 0.3, 0.08))
    L['moss'] = moss()
    L['ivy'] = foliage('ivy', (0.04, 0.09, 0.025), (0.11, 0.2, 0.05), rough=0.45)
    return L


def assign(objs):
    L = library()
    for mat, ob in objs.items():
        ob.data.materials.clear()
        ob.data.materials.append(L.get(mat) or L['timber'])
        if mat not in L:
            print('no material for', mat)
