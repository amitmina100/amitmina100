"""Bake seamless material textures from Blender procedural node setups.

Run with Blender's Python:  python art/blender/textures.py [name ...]

Every pattern is sampled on a 4D torus (the image's u and v each walk a circle), so the
noise and Voronoi patterns wrap around perfectly and the baked images tile without seams.
Regular patterns (planks, shingle rows, thatch courses) count their rows and columns modulo the
repeat, so they wrap too.

Outputs: building materials go to art/textures/ (the model scripts embed them):
  <name>.png     colour
  <name>_n.png   tangent-space normal map, made from the baked height
ground layers go to public/textures/, for the terrain shader:
  <name>.webp    colour with height in the alpha channel
"""
import math
import os
import sys

import bpy
import numpy as np

ART = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX = os.path.join(ART, 'textures')
PUB = os.path.join(os.path.dirname(ART), 'public', 'textures')
TAU = 2 * math.pi


class Graph:
    """Tiny helper for building shader node graphs from Python expressions."""

    def __init__(self, mat):
        self.nt = mat.node_tree
        self.nt.nodes.clear()
        self.out = self.nt.nodes.new('ShaderNodeOutputMaterial')
        self.emit = self.nt.nodes.new('ShaderNodeEmission')
        self.nt.links.new(self.emit.outputs[0], self.out.inputs['Surface'])
        uvn = self.nt.nodes.new('ShaderNodeTexCoord')
        sep = self.node('ShaderNodeSeparateXYZ', [uvn.outputs['UV']])
        self.u, self.v = sep.outputs[0], sep.outputs[1]

    def node(self, kind, inputs=(), **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        items = inputs.items() if isinstance(inputs, dict) else enumerate(inputs)
        for k, v in items:
            sock = n.inputs[k]
            if hasattr(v, 'is_output'):
                self.nt.links.new(v, sock)
            elif v is not None:
                sock.default_value = v
        return n

    def m(self, op, a, b=0.0, c=None):
        n = self.node('ShaderNodeMath', [a, b] + ([c] if c is not None else []), operation=op)
        return n.outputs[0]

    def add(self, a, b): return self.m('ADD', a, b)
    def mul(self, a, b): return self.m('MULTIPLY', a, b)
    def sub(self, a, b): return self.m('SUBTRACT', a, b)

    def mix(self, a, b, f):
        """Linear mix of two floats."""
        return self.add(a, self.mul(self.sub(b, a), f))

    def ramp(self, f, stops, interp='LINEAR'):
        """Map a 0-1 value through colour stops [(pos, (r,g,b)), ...]."""
        n = self.node('ShaderNodeValToRGB', [f])
        cr = n.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (p, col) in zip(cr.elements, stops):
            el.position = p
            el.color = (*col, 1) if len(col) == 3 else col
        return n.outputs['Color']

    def smooth(self, e0, e1, x):
        n = self.node('ShaderNodeMapRange', {'Value': x, 'From Min': e0, 'From Max': e1}, interpolation_type='SMOOTHSTEP')
        return n.outputs[0]

    def lin(self, e0, e1, x, lo=0.0, hi=1.0):
        n = self.node('ShaderNodeMapRange', {'Value': x, 'From Min': e0, 'From Max': e1, 'To Min': lo, 'To Max': hi})
        return n.outputs[0]

    def torus(self, ru, rv, ou=0.0, ov=0.0, du=None, dv=None):
        """4D torus coordinates: (vector xyz, w). ru/rv set feature size along u/v.
        du/dv optionally warp the angles (domain distortion that still tiles)."""
        au = self.mul(self.add(self.u, du) if du is not None else self.u, TAU)
        av = self.mul(self.add(self.v, dv) if dv is not None else self.v, TAU)
        x = self.add(self.mul(self.m('COSINE', au), ru), ou)
        y = self.add(self.mul(self.m('SINE', au), ru), ou * 0.7)
        z = self.add(self.mul(self.m('COSINE', av), rv), ov)
        w = self.add(self.mul(self.m('SINE', av), rv), ov * 1.3)
        vec = self.node('ShaderNodeCombineXYZ', [x, y, z]).outputs[0]
        return vec, w

    def noise(self, ru, rv=None, scale=1.0, detail=4.0, rough=0.55, seed=0.0, du=None, dv=None, distortion=0.0):
        """Tileable fBm noise, 0..1 (centred on 0.5)."""
        rv = ru if rv is None else rv
        vec, w = self.torus(ru, rv, seed * 3.17, seed * 5.31, du, dv)
        n = self.node('ShaderNodeTexNoise', {'Vector': vec, 'W': w, 'Scale': scale, 'Detail': detail,
                                             'Roughness': rough, 'Distortion': distortion}, noise_dimensions='4D')
        return n

    def voronoi(self, ru, rv=None, scale=1.0, feature='F1', metric='EUCLIDEAN', seed=0.0, rand=1.0, du=None, dv=None):
        rv = ru if rv is None else rv
        vec, w = self.torus(ru, rv, seed * 2.11, seed * 4.07, du, dv)
        n = self.node('ShaderNodeTexVoronoi', {'Vector': vec, 'W': w, 'Scale': scale, 'Randomness': rand},
                      voronoi_dimensions='4D', feature=feature, distance=metric)
        return n

    def cellrand(self, a, b, seed=0.0):
        """Random 0..1 per integer cell (a, b): white noise on the cell id."""
        vec = self.node('ShaderNodeCombineXYZ', [a, b, seed]).outputs[0]
        return self.node('ShaderNodeTexWhiteNoise', {'Vector': vec}, noise_dimensions='3D').outputs['Value']

    def gray(self, v):
        return self.node('ShaderNodeCombineColor', [v, v, v]).outputs[0]

    def rgb_mix(self, a, b, f, blend='MIX'):
        n = self.node('ShaderNodeMix', {'Factor': f, 'A': a, 'B': b}, data_type='RGBA', blend_type=blend)
        return n.outputs['Result']


# ---------------- the patterns ----------------
# each returns (colour socket, height socket in 0..1)

def grass(g):
    # thin blades (noise stretched along v, so narrow across u), crisped with a threshold,
    # over tufts and broad tonal patches
    warp = g.mul(g.noise(2.0, seed=9).outputs[0], 0.05)
    b1 = g.noise(55.0, 9.0, scale=2.0, detail=1, rough=0.5, seed=2, du=warp).outputs[0]
    b2 = g.noise(80.0, 14.0, scale=2.0, detail=1, rough=0.5, seed=5, du=g.mul(warp, -1.3)).outputs[0]
    blades = g.m('MAXIMUM', g.smooth(0.5, 0.68, b1), g.mul(g.smooth(0.52, 0.7, b2), 0.8))
    tuft = g.voronoi(1.6, scale=3.0, seed=1)
    tufts = g.smooth(0.9, 0.2, tuft.outputs['Distance'])
    patch = g.noise(0.8, scale=2.0, detail=4, rough=0.5, seed=4).outputs[0]
    fine = g.noise(30.0, scale=4.0, detail=2, seed=3).outputs[0]
    h = g.add(g.mul(blades, 0.55), g.add(g.mul(tufts, 0.3), g.mul(fine, 0.15)))
    dark = g.ramp(fine, [(0.3, (0.018, 0.035, 0.008)), (0.7, (0.04, 0.07, 0.015))])
    lit = g.ramp(g.add(g.mul(tuft.outputs['Color'], 0.6), g.mul(patch, 0.4)),
                 [(0.0, (0.07, 0.14, 0.025)), (0.45, (0.11, 0.19, 0.035)), (0.75, (0.18, 0.24, 0.05)), (1.0, (0.27, 0.29, 0.08))])
    col = g.rgb_mix(dark, lit, g.add(g.mul(blades, 0.75), g.mul(tufts, 0.25)))
    # sun-bleached tips here and there
    tip = g.mul(g.smooth(0.66, 0.75, b1), g.smooth(0.55, 0.8, patch))
    col = g.rgb_mix(col, (0.36, 0.36, 0.13, 1), g.mul(tip, 0.6))
    return col, g.lin(0.0, 0.95, h)


def drygrass(g):
    col, h = grass(g)
    tone = g.noise(1.4, scale=2.0, detail=3, seed=11)
    dry = g.ramp(h, [(0.0, (0.07, 0.06, 0.02)), (0.5, (0.2, 0.17, 0.06)), (1.0, (0.42, 0.36, 0.15))])
    col = g.rgb_mix(col, dry, g.lin(0.3, 0.7, tone.outputs[0], 0.55, 0.85))
    return col, h


def dirt(g):
    # packed earth with pebbles and a few tufts of grass
    base = g.noise(2.0, scale=3.0, detail=6, rough=0.6, seed=21)
    fine = g.noise(14.0, scale=4.0, detail=3, rough=0.7, seed=22)
    peb = g.voronoi(9.0, scale=3.0, seed=23)
    peb2 = g.voronoi(16.0, scale=3.0, seed=24)
    pebble = g.add(g.mul(g.smooth(0.33, 0.18, peb.outputs['Distance']), g.smooth(0.55, 0.75, peb.outputs['Color'])),
                   g.mul(g.smooth(0.3, 0.15, peb2.outputs['Distance']), g.smooth(0.6, 0.8, peb2.outputs['Color'])))
    pebble = g.m('MINIMUM', pebble, 1.0)
    h = g.add(g.mul(base.outputs[0], 0.5), g.add(g.mul(fine.outputs[0], 0.25), g.mul(pebble, 0.45)))
    h = g.lin(0.25, 1.1, h)
    soil = g.ramp(g.mix(base.outputs[0], fine.outputs[0], 0.4),
                  [(0.2, (0.06, 0.035, 0.018)), (0.5, (0.13, 0.08, 0.04)), (0.8, (0.2, 0.14, 0.08))])
    stone = g.ramp(peb.outputs['Color'], [(0, (0.15, 0.13, 0.11)), (1, (0.32, 0.3, 0.26))])
    col = g.rgb_mix(soil, stone, pebble)
    # ruts: darker damp lines
    rut = g.noise(3.0, 0.6, scale=2.0, detail=2, seed=25)
    col = g.rgb_mix(col, (0.05, 0.03, 0.015, 1), g.mul(g.smooth(0.62, 0.7, rut.outputs[0]), 0.35))
    return col, h


def forest(g):
    # leaf litter, needles, moss and twigs
    leaves = g.voronoi(10.0, 10.0, scale=2.5, seed=31)
    leaves2 = g.voronoi(15.0, scale=2.5, seed=32)
    moss = g.noise(1.2, scale=2.5, detail=5, seed=33)
    needles = g.noise(30.0, 4.0, scale=4.0, detail=2, seed=34)
    leaf = g.m('MAXIMUM', g.smooth(0.5, 0.3, leaves.outputs['Distance']), g.smooth(0.45, 0.25, leaves2.outputs['Distance']))
    h = g.add(g.mul(leaf, 0.5), g.add(g.mul(needles.outputs[0], 0.3), g.mul(moss.outputs[0], 0.3)))
    h = g.lin(0.2, 1.0, h)
    litter = g.ramp(leaves.outputs['Color'], [(0.0, (0.09, 0.05, 0.02)), (0.4, (0.18, 0.09, 0.03)),
                                              (0.7, (0.25, 0.16, 0.05)), (1.0, (0.13, 0.12, 0.04))], 'CONSTANT')
    soil = g.ramp(needles.outputs[0], [(0.3, (0.025, 0.018, 0.01)), (0.7, (0.08, 0.05, 0.025))])
    col = g.rgb_mix(soil, litter, leaf)
    mossc = g.ramp(moss.outputs[0], [(0, (0.03, 0.05, 0.01)), (1, (0.08, 0.13, 0.025))])
    col = g.rgb_mix(col, mossc, g.smooth(0.55, 0.68, moss.outputs[0]))
    return col, h


def rock(g):
    # cracked stone slabs with lichen
    cells = g.voronoi(2.5, scale=2.5, seed=41, feature='DISTANCE_TO_EDGE')
    cell = g.voronoi(2.5, scale=2.5, seed=41)
    grain = g.noise(6.0, scale=4.0, detail=8, rough=0.65, seed=42)
    lichen = g.noise(3.0, scale=3.0, detail=4, seed=43)
    crack = g.smooth(0.0, 0.06, cells.outputs['Distance'])
    h = g.mul(crack, g.add(0.45, g.mul(grain.outputs[0], 0.6)))
    col = g.ramp(g.mix(cell.outputs['Color'], grain.outputs[0], 0.6),
                 [(0.2, (0.09, 0.085, 0.075)), (0.55, (0.2, 0.19, 0.17)), (0.85, (0.33, 0.32, 0.29))])
    col = g.rgb_mix((0.02, 0.018, 0.015, 1), col, crack)
    col = g.rgb_mix(col, (0.22, 0.24, 0.1, 1), g.mul(g.smooth(0.6, 0.7, lichen.outputs[0]), 0.6))
    return col, h


def sand(g):
    ripple = g.noise(1.5, 12.0, scale=2.0, detail=2, seed=51, du=g.mul(g.noise(1.0, seed=52).outputs[0], 0.15))
    grain = g.noise(40.0, scale=4.0, detail=2, seed=53)
    peb = g.voronoi(12.0, scale=3.0, seed=54)
    pebble = g.mul(g.smooth(0.25, 0.12, peb.outputs['Distance']), g.smooth(0.75, 0.9, peb.outputs['Color']))
    h = g.add(g.mul(ripple.outputs[0], 0.5), g.add(g.mul(grain.outputs[0], 0.3), g.mul(pebble, 0.4)))
    h = g.lin(0.25, 0.95, h)
    col = g.ramp(h, [(0.0, (0.3, 0.24, 0.14)), (0.5, (0.45, 0.37, 0.23)), (1.0, (0.58, 0.5, 0.33))])
    col = g.rgb_mix(col, (0.2, 0.17, 0.13, 1), pebble)
    return col, h


# --- building materials ---

def thatch(g):
    # courses of straw bundles hanging down the roof: thick vertical strands, ragged ends,
    # a soft shadow under each course and grey weathering
    rows = 6
    ragged = g.mul(g.noise(18.0, 1.0, scale=2.0, detail=2, seed=65).outputs[0], 0.5)
    vv = g.add(g.mul(g.v, rows), ragged)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)  # 0 at the ragged bottom of a course, 1 at the top
    jitter = g.cellrand(g.m('MODULO', row, float(rows)), 0.0, 1.0)
    bend = g.mul(g.noise(3.0, 1.0, seed=62).outputs[0], 0.05)
    s1 = g.noise(40.0, 2.0, scale=2.0, detail=2, rough=0.5, seed=61, du=bend, dv=g.mul(jitter, 0.3)).outputs[0]
    s2 = g.noise(90.0, 3.0, scale=2.0, detail=1, rough=0.5, seed=66, du=bend).outputs[0]
    strands = g.add(g.mul(g.smooth(0.35, 0.7, s1), 0.65), g.mul(g.smooth(0.4, 0.65, s2), 0.35))
    lip = g.smooth(0.0, 0.45, t)
    h = g.mul(g.add(0.25, g.mul(lip, 0.75)), g.add(0.35, g.mul(strands, 0.65)))
    col = g.ramp(strands, [(0.0, (0.07, 0.05, 0.025)), (0.35, (0.2, 0.15, 0.07)),
                           (0.7, (0.36, 0.28, 0.13)), (1.0, (0.5, 0.41, 0.21))])
    weather = g.noise(1.2, 2.0, scale=2.0, detail=4, seed=64).outputs[0]
    col = g.rgb_mix(col, (0.17, 0.16, 0.14, 1), g.mul(g.smooth(0.42, 0.68, weather), 0.6))
    moss = g.noise(2.5, scale=2.0, detail=4, seed=67).outputs[0]
    col = g.rgb_mix(col, (0.08, 0.1, 0.03, 1), g.mul(g.smooth(0.66, 0.74, moss), 0.6))
    col = g.rgb_mix((0.02, 0.015, 0.008, 1), col, g.add(0.35, g.mul(lip, 0.65)))
    return col, g.lin(0.1, 1.0, h)


def wood(g):
    # vertical planks: grain lines running along each plank, knots, gaps between planks
    planks = 4
    uu = g.mul(g.u, planks)
    col_i = g.m('FLOOR', uu)
    t = g.m('FRACT', uu)
    r = g.cellrand(col_i, 0.0, 2.0)
    r2 = g.cellrand(col_i, 0.0, 3.0)
    figure = g.noise(5.0, 0.8, scale=2.0, detail=4, rough=0.55, seed=71, dv=g.mul(r2, 1.0)).outputs[0]
    rings = g.m('FRACT', g.mul(g.add(figure, g.mul(r, 2.0)), 11.0))
    lines = g.smooth(0.75, 0.95, rings)
    fibre = g.noise(60.0, 2.0, scale=2.0, detail=2, seed=73).outputs[0]
    knots = g.voronoi(3.0, 2.0, scale=2.0, seed=72)
    knot = g.mul(g.smooth(0.25, 0.04, knots.outputs['Distance']), g.smooth(0.85, 0.92, knots.outputs['Color']))
    gap = g.mul(g.smooth(0.0, 0.03, t), g.smooth(1.0, 0.97, t))
    h = g.mul(gap, g.add(0.6, g.sub(g.mul(fibre, 0.2), g.mul(lines, 0.15))))
    h = g.sub(h, g.mul(knot, 0.2))
    tone = g.lin(0.0, 1.0, r, 0.72, 1.12)
    col = g.ramp(g.add(g.mul(fibre, 0.5), g.mul(figure, 0.5)),
                 [(0.2, (0.1, 0.06, 0.03)), (0.5, (0.18, 0.11, 0.055)), (0.8, (0.26, 0.17, 0.09))])
    col = g.rgb_mix(col, (0.05, 0.028, 0.012, 1), g.mul(lines, 0.55))
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    weather = g.noise(1.0, 2.0, scale=2.0, detail=3, seed=74).outputs[0]
    col = g.rgb_mix(col, (0.16, 0.15, 0.13, 1), g.mul(g.smooth(0.5, 0.75, weather), 0.4))
    col = g.rgb_mix(col, (0.035, 0.02, 0.01, 1), knot)
    col = g.rgb_mix((0.012, 0.008, 0.004, 1), col, g.add(0.1, g.mul(gap, 0.9)))
    return col, g.lin(0.0, 0.8, h)


def stone(g):
    # rough fieldstone wall: irregular stones, wider than tall, in dark mortar
    edge = g.voronoi(3.2, 5.5, scale=1.0, seed=81, feature='DISTANCE_TO_EDGE', rand=0.85)
    cell = g.voronoi(3.2, 5.5, scale=1.0, seed=81, rand=0.85)
    grain = g.noise(8.0, scale=3.0, detail=7, rough=0.6, seed=82)
    dirt = g.noise(1.5, scale=2.0, detail=3, seed=83)
    bulge = g.smooth(0.0, 0.16, edge.outputs['Distance'])
    h = g.mul(bulge, g.add(0.6, g.mul(grain.outputs[0], 0.4)))
    shade = g.ramp(cell.outputs['Color'], [(0.0, (0.15, 0.14, 0.12)), (0.35, (0.26, 0.24, 0.2)),
                                           (0.7, (0.36, 0.33, 0.27)), (1.0, (0.3, 0.28, 0.26))])
    col = g.rgb_mix(shade, g.ramp(grain.outputs[0], [(0.3, (0.5, 0.5, 0.5)), (0.7, (1.2, 1.2, 1.2))]), 1.0, 'MULTIPLY')
    mortar = g.ramp(grain.outputs[0], [(0.3, (0.05, 0.045, 0.035)), (0.7, (0.12, 0.11, 0.09))])
    col = g.rgb_mix(mortar, col, g.smooth(0.0, 0.07, edge.outputs['Distance']))
    col = g.rgb_mix(col, (0.08, 0.09, 0.04, 1), g.mul(g.smooth(0.6, 0.75, dirt.outputs[0]), 0.4))
    return col, h


def plaster(g):
    # wattle and daub: off-white lime wash, patchy, with dirt creeping up from the bottom
    base = g.noise(2.0, scale=3.0, detail=7, rough=0.6, seed=91)
    fine = g.noise(20.0, scale=4.0, detail=3, seed=92)
    patches = g.noise(1.0, scale=2.0, detail=4, seed=93)
    crack = g.voronoi(2.0, scale=2.0, seed=94, feature='DISTANCE_TO_EDGE')
    cracks = g.mul(g.smooth(0.015, 0.0, crack.outputs['Distance']), g.smooth(0.55, 0.65, patches.outputs[0]))
    h = g.add(g.mul(base.outputs[0], 0.6), g.mul(fine.outputs[0], 0.25))
    h = g.sub(h, g.mul(cracks, 0.3))
    col = g.ramp(base.outputs[0], [(0.3, (0.42, 0.37, 0.29)), (0.6, (0.6, 0.55, 0.45)), (0.8, (0.68, 0.64, 0.54))])
    col = g.rgb_mix(col, (0.3, 0.22, 0.13, 1), g.mul(g.smooth(0.58, 0.72, patches.outputs[0]), 0.55))
    col = g.rgb_mix(col, (0.12, 0.09, 0.06, 1), cracks)
    return col, g.lin(0.1, 0.9, h)


def shingles(g):
    # split wooden shingles in staggered rows (greyish so the game can tint the roof)
    rows, cols = 10, 7
    vv = g.mul(g.v, rows)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)
    off = g.mul(g.m('MODULO', row, 2.0), 0.5)
    uu = g.add(g.mul(g.u, cols), off)
    ci = g.m('MODULO', g.m('FLOOR', uu), float(cols))
    s = g.m('FRACT', uu)
    r = g.cellrand(ci, row, 5.0)
    grain = g.noise(12.0, 1.0, scale=3.0, detail=5, seed=101, dv=g.mul(r, 1.0))
    side = g.mul(g.smooth(0.0, 0.06, s), g.smooth(1.0, 0.94, s))
    # ragged bottom edge: each shingle's bottom varies a little
    bottom = g.smooth(0.0, 0.12, g.sub(t, g.mul(r, 0.12)))
    h = g.mul(g.mul(side, bottom), g.add(g.mul(t, 0.5), g.add(0.3, g.mul(grain.outputs[0], 0.25))))
    tone = g.lin(0.0, 1.0, r, 0.55, 1.0)
    col = g.ramp(grain.outputs[0], [(0.3, (0.3, 0.29, 0.27)), (0.7, (0.55, 0.53, 0.5))])
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    col = g.rgb_mix((0.04, 0.04, 0.04, 1), col, g.add(0.2, g.mul(g.mul(side, bottom), 0.8)))
    return col, h


def canvas(g):
    # stitched panels of coarse, weathered canvas with darker stains and patches
    panels = 3
    uu = g.mul(g.u, panels)
    t = g.m('FRACT', uu)
    pi_ = g.m('FLOOR', uu)
    seam = g.mul(g.smooth(0.0, 0.025, t), g.smooth(1.0, 0.975, t))
    r = g.cellrand(pi_, 0.0, 4.0)
    weave_u = g.noise(120.0, 6.0, scale=2.0, detail=1, seed=111).outputs[0]
    weave_v = g.noise(6.0, 120.0, scale=2.0, detail=1, seed=112).outputs[0]
    weave = g.add(g.mul(weave_u, 0.5), g.mul(weave_v, 0.5))
    folds = g.noise(2.0, 0.6, scale=2.0, detail=3, seed=113).outputs[0]
    stains = g.noise(1.5, scale=2.5, detail=5, seed=114).outputs[0]
    patch = g.voronoi(1.5, scale=2.0, seed=115)
    patches = g.mul(g.smooth(0.18, 0.15, patch.outputs['Distance']), g.smooth(0.8, 0.85, patch.outputs['Color']))
    h = g.mul(seam, g.add(0.45, g.add(g.mul(weave, 0.25), g.mul(folds, 0.3))))
    tone = g.lin(0.0, 1.0, r, 0.85, 1.1)
    col = g.ramp(g.add(g.mul(weave, 0.4), g.mul(folds, 0.6)),
                 [(0.2, (0.16, 0.11, 0.06)), (0.5, (0.28, 0.2, 0.11)), (0.8, (0.38, 0.29, 0.16))])
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    col = g.rgb_mix(col, (0.1, 0.07, 0.04, 1), g.mul(g.smooth(0.55, 0.72, stains), 0.55))
    col = g.rgb_mix(col, (0.22, 0.17, 0.1, 1), patches)
    col = g.rgb_mix((0.05, 0.035, 0.02, 1), col, g.add(0.3, g.mul(seam, 0.7)))
    return col, h


def ashlar(g):
    # dressed limestone in level courses of varied block lengths, fine pale joints, soot and lichen
    rows = 7
    vv = g.mul(g.v, rows)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)
    rr = g.m('MODULO', row, float(rows))
    shift = g.cellrand(rr, 0.0, 11.0)
    cols = 4
    uu = g.add(g.mul(g.u, cols), shift)
    ci = g.m('MODULO', g.m('FLOOR', uu), float(cols))
    s = g.m('FRACT', uu)
    r = g.cellrand(ci, rr, 12.0)
    edge = g.m('MINIMUM', g.m('MINIMUM', s, g.sub(1.0, s)), g.mul(g.m('MINIMUM', t, g.sub(1.0, t)), 0.55))
    face = g.smooth(0.0, 0.05, edge)
    grain = g.noise(10.0, scale=3.0, detail=6, rough=0.6, seed=121).outputs[0]
    pits = g.voronoi(14.0, scale=1.0, seed=122)
    pit = g.smooth(0.06, 0.0, pits.outputs['Distance'])
    chip = g.noise(4.0, scale=2.0, detail=3, seed=123).outputs[0]
    h = g.mul(face, g.add(0.75, g.sub(g.mul(grain, 0.2), g.mul(pit, 0.15))))
    tone = g.lin(0.0, 1.0, r, 0.82, 1.08)
    col = g.ramp(grain, [(0.2, (0.42, 0.39, 0.33)), (0.55, (0.56, 0.52, 0.44)), (0.85, (0.64, 0.6, 0.52))])
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    soot = g.noise(1.2, 2.5, scale=2.0, detail=4, seed=124).outputs[0]
    col = g.rgb_mix(col, (0.2, 0.19, 0.17, 1), g.mul(g.smooth(0.5, 0.75, soot), 0.45))
    lichen = g.noise(3.0, scale=2.0, detail=5, seed=125).outputs[0]
    col = g.rgb_mix(col, (0.36, 0.38, 0.2, 1), g.mul(g.smooth(0.68, 0.76, lichen), 0.5))
    col = g.rgb_mix(col, (0.3, 0.28, 0.24, 1), g.mul(pit, 0.5))
    col = g.rgb_mix(col, (0.62, 0.6, 0.55, 1), g.mul(g.sub(1.0, face), g.smooth(0.3, 0.7, chip)))
    col = g.rgb_mix((0.24, 0.22, 0.19, 1), col, g.add(0.25, g.mul(face, 0.75)))
    return col, g.lin(0.0, 1.0, h)


def sandstone(g):
    # warm sandstone blocks, taller courses, visible bedding layers and worn rounded arrises
    rows = 5
    vv = g.mul(g.v, rows)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)
    rr = g.m('MODULO', row, float(rows))
    shift = g.mul(g.m('MODULO', row, 2.0), 0.5)
    cols = 3
    uu = g.add(g.mul(g.u, cols), g.add(shift, g.mul(g.cellrand(rr, 0.0, 13.0), 0.2)))
    ci = g.m('MODULO', g.m('FLOOR', uu), float(cols))
    s = g.m('FRACT', uu)
    r = g.cellrand(ci, rr, 14.0)
    edge = g.m('MINIMUM', g.m('MINIMUM', s, g.sub(1.0, s)), g.mul(g.m('MINIMUM', t, g.sub(1.0, t)), 0.6))
    face = g.smooth(0.0, 0.09, edge)
    beds = g.noise(1.5, 25.0, scale=2.0, detail=3, seed=131, dv=g.mul(r, 2.0)).outputs[0]
    grain = g.noise(16.0, scale=3.0, detail=5, seed=132).outputs[0]
    erosion = g.noise(5.0, scale=2.0, detail=5, rough=0.65, seed=133).outputs[0]
    h = g.mul(face, g.add(0.6, g.add(g.mul(beds, 0.2), g.mul(g.smooth(0.55, 0.8, erosion), -0.2))))
    h = g.add(h, g.mul(grain, 0.08))
    tone = g.lin(0.0, 1.0, r, 0.85, 1.1)
    col = g.ramp(g.add(g.mul(beds, 0.6), g.mul(grain, 0.4)),
                 [(0.2, (0.42, 0.27, 0.15)), (0.5, (0.58, 0.4, 0.23)), (0.8, (0.68, 0.5, 0.31))])
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    soot = g.noise(1.0, 2.0, scale=2.0, detail=4, seed=134).outputs[0]
    col = g.rgb_mix(col, (0.24, 0.17, 0.11, 1), g.mul(g.smooth(0.55, 0.78, soot), 0.45))
    col = g.rgb_mix((0.25, 0.18, 0.12, 1), col, g.add(0.3, g.mul(face, 0.7)))
    return col, g.lin(0.0, 0.9, h)


def terracotta(g):
    # half-round clay tiles: tile columns along u, courses along v, each tile its own fired colour
    rows, cols = 8, 6
    vv = g.mul(g.v, rows)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)
    uu = g.mul(g.u, cols)
    ci = g.m('FLOOR', uu)
    s = g.m('FRACT', uu)
    r = g.cellrand(g.m('MODULO', ci, float(cols)), g.m('MODULO', row, float(rows)), 15.0)
    r2 = g.cellrand(g.m('MODULO', ci, float(cols)), g.m('MODULO', row, float(rows)), 16.0)
    roundness = g.m('SINE', g.mul(s, math.pi))
    lap = g.smooth(0.0, 0.18, t)
    h = g.mul(roundness, g.add(0.35, g.mul(lap, 0.5)))
    grit = g.noise(30.0, scale=3.0, detail=4, seed=141).outputs[0]
    h = g.add(h, g.mul(grit, 0.06))
    base = g.ramp(r, [(0.0, (0.42, 0.14, 0.06)), (0.4, (0.55, 0.22, 0.09)), (0.75, (0.62, 0.3, 0.13)), (1.0, (0.5, 0.26, 0.14))])
    col = g.rgb_mix(base, g.ramp(grit, [(0.3, (0.8, 0.8, 0.8)), (0.7, (1.1, 1.1, 1.1))]), 1.0, 'MULTIPLY')
    lichen = g.noise(2.0, scale=2.0, detail=4, seed=142).outputs[0]
    col = g.rgb_mix(col, (0.4, 0.38, 0.22, 1), g.mul(g.smooth(0.66, 0.74, lichen), g.mul(g.smooth(0.6, 1.0, r2), 0.9)))
    grime = g.noise(1.0, 3.0, scale=2.0, detail=3, seed=143).outputs[0]
    col = g.rgb_mix(col, (0.16, 0.1, 0.07, 1), g.mul(g.smooth(0.5, 0.75, grime), 0.4))
    col = g.rgb_mix((0.08, 0.04, 0.02, 1), col, g.add(0.25, g.mul(g.mul(roundness, lap), 0.75)))
    return col, h


def slate(g):
    # overlapping split slates, blue-grey, staggered, uneven bottom edges
    rows, cols = 10, 6
    vv = g.mul(g.v, rows)
    row = g.m('FLOOR', vv)
    t = g.m('FRACT', vv)
    off = g.mul(g.m('MODULO', row, 2.0), 0.5)
    uu = g.add(g.mul(g.u, cols), off)
    ci = g.m('MODULO', g.m('FLOOR', uu), float(cols))
    s = g.m('FRACT', uu)
    r = g.cellrand(ci, g.m('MODULO', row, float(rows)), 17.0)
    side = g.mul(g.smooth(0.0, 0.04, s), g.smooth(1.0, 0.96, s))
    bottom = g.smooth(0.0, 0.1, g.sub(t, g.mul(r, 0.1)))
    layers = g.noise(8.0, 30.0, scale=2.0, detail=3, seed=151).outputs[0]
    h = g.mul(g.mul(side, bottom), g.add(g.mul(t, 0.4), g.add(0.4, g.mul(layers, 0.2))))
    tone = g.lin(0.0, 1.0, r, 0.75, 1.1)
    col = g.ramp(layers, [(0.3, (0.1, 0.11, 0.13)), (0.7, (0.2, 0.21, 0.24))])
    col = g.rgb_mix(col, g.gray(tone), 1.0, 'MULTIPLY')
    lichen = g.noise(2.0, scale=2.0, detail=4, seed=152).outputs[0]
    col = g.rgb_mix(col, (0.32, 0.33, 0.24, 1), g.mul(g.smooth(0.68, 0.76, lichen), 0.5))
    col = g.rgb_mix((0.02, 0.02, 0.025, 1), col, g.add(0.2, g.mul(g.mul(side, bottom), 0.8)))
    return col, h


def cobble(g):
    # rounded cobbles packed in earth, worn shiny on top
    cell = g.voronoi(4.0, scale=1.0, seed=161, rand=0.9)
    edge = g.voronoi(4.0, scale=1.0, seed=161, feature='DISTANCE_TO_EDGE', rand=0.9)
    dome = g.smooth(0.0, 0.22, edge.outputs['Distance'])
    grain = g.noise(25.0, scale=3.0, detail=4, seed=162).outputs[0]
    h = g.mul(dome, g.add(0.7, g.mul(grain, 0.3)))
    col = g.ramp(cell.outputs['Color'], [(0.0, (0.2, 0.18, 0.15)), (0.4, (0.33, 0.3, 0.25)), (0.75, (0.42, 0.38, 0.31)), (1.0, (0.36, 0.3, 0.22))])
    col = g.rgb_mix(col, g.ramp(grain, [(0.3, (0.8, 0.8, 0.8)), (0.7, (1.15, 1.15, 1.15))]), 1.0, 'MULTIPLY')
    earth = g.ramp(grain, [(0.3, (0.09, 0.065, 0.04)), (0.7, (0.16, 0.12, 0.07))])
    col = g.rgb_mix(earth, col, g.smooth(0.02, 0.12, edge.outputs['Distance']))
    moss = g.noise(2.0, scale=2.0, detail=4, seed=163).outputs[0]
    col = g.rgb_mix(col, (0.1, 0.13, 0.04, 1), g.mul(g.mul(g.smooth(0.6, 0.72, moss), g.smooth(0.12, 0.0, edge.outputs['Distance'])), 0.8))
    return col, h


def oak(g):
    # adzed oak beam: grain runs along v, long drying cracks, weathered silver-brown
    fibre = g.noise(40.0, 1.5, scale=2.0, detail=3, seed=171).outputs[0]
    figure = g.noise(6.0, 0.6, scale=2.0, detail=4, seed=172).outputs[0]
    rings = g.m('FRACT', g.mul(g.add(figure, g.mul(g.u, 3.0)), 9.0))
    lines = g.smooth(0.8, 0.96, rings)
    crack_n = g.noise(14.0, 0.4, scale=2.0, detail=2, seed=173).outputs[0]
    crack = g.mul(g.smooth(0.025, 0.0, g.m('ABSOLUTE', g.sub(crack_n, 0.5))), g.smooth(0.45, 0.6, g.noise(2.0, 1.0, seed=174).outputs[0]))
    adze = g.noise(4.0, 6.0, scale=2.0, detail=2, seed=175).outputs[0]
    h = g.sub(g.add(0.6, g.add(g.mul(fibre, 0.2), g.mul(adze, 0.15))), g.add(g.mul(lines, 0.1), g.mul(crack, 0.5)))
    col = g.ramp(g.add(g.mul(fibre, 0.5), g.mul(figure, 0.5)),
                 [(0.2, (0.09, 0.055, 0.03)), (0.5, (0.16, 0.1, 0.055)), (0.8, (0.24, 0.16, 0.09))])
    col = g.rgb_mix(col, (0.045, 0.025, 0.012, 1), g.mul(lines, 0.5))
    weather = g.noise(1.0, 2.0, scale=2.0, detail=3, seed=176).outputs[0]
    col = g.rgb_mix(col, (0.2, 0.19, 0.17, 1), g.mul(g.smooth(0.45, 0.75, weather), 0.45))
    col = g.rgb_mix(col, (0.015, 0.01, 0.005, 1), crack)
    return col, g.lin(0.0, 0.9, h)


def whitewash(g):
    # lime-washed daub, brighter than the old plaster, with damp stains low down and worn patches
    base = g.noise(2.5, scale=3.0, detail=7, rough=0.6, seed=181).outputs[0]
    fine = g.noise(25.0, scale=4.0, detail=3, seed=182).outputs[0]
    patches = g.noise(1.0, scale=2.0, detail=4, seed=183).outputs[0]
    crack = g.voronoi(2.5, scale=2.0, seed=184, feature='DISTANCE_TO_EDGE').outputs['Distance']
    cracks = g.mul(g.smooth(0.012, 0.0, crack), g.smooth(0.55, 0.62, patches))
    worn = g.smooth(0.66, 0.72, patches)
    h = g.sub(g.add(g.mul(base, 0.5), g.mul(fine, 0.3)), g.add(g.mul(cracks, 0.3), g.mul(worn, 0.15)))
    col = g.ramp(base, [(0.3, (0.66, 0.62, 0.53)), (0.6, (0.78, 0.75, 0.66)), (0.8, (0.84, 0.81, 0.73))])
    damp = g.noise(1.5, 3.0, scale=2.0, detail=4, seed=185).outputs[0]
    col = g.rgb_mix(col, (0.5, 0.45, 0.36, 1), g.mul(g.smooth(0.5, 0.75, damp), 0.45))
    col = g.rgb_mix(col, (0.42, 0.32, 0.2, 1), g.mul(worn, 0.7))
    col = g.rgb_mix(col, (0.2, 0.17, 0.13, 1), cracks)
    return col, g.lin(0.0, 0.9, h)


def earth(g):
    # trodden yard earth with straw bits and pebbles
    base = g.noise(3.0, scale=2.0, detail=6, rough=0.6, seed=191).outputs[0]
    pebble = g.voronoi(18.0, scale=1.0, seed=192)
    peb = g.mul(g.smooth(0.12, 0.05, pebble.outputs['Distance']), g.smooth(0.7, 0.8, pebble.outputs['Color']))
    straw = g.noise(40.0, 3.0, scale=2.0, detail=2, seed=193, du=g.mul(base, 0.2)).outputs[0]
    st = g.mul(g.smooth(0.7, 0.78, straw), g.smooth(0.5, 0.6, g.noise(2.0, seed=194).outputs[0]))
    h = g.add(g.mul(base, 0.6), g.add(g.mul(peb, 0.3), g.mul(st, 0.1)))
    col = g.ramp(base, [(0.2, (0.11, 0.075, 0.045)), (0.6, (0.2, 0.145, 0.09)), (0.9, (0.27, 0.21, 0.13))])
    col = g.rgb_mix(col, (0.38, 0.35, 0.3, 1), peb)
    col = g.rgb_mix(col, (0.5, 0.4, 0.2, 1), g.mul(st, 0.7))
    return col, h


PATTERNS = {
    'canvas': (canvas, 'model'),
    'grass': (grass, 'ground'), 'drygrass': (drygrass, 'ground'), 'dirt': (dirt, 'ground'),
    'forest': (forest, 'ground'), 'rock': (rock, 'ground'), 'sand': (sand, 'ground'),
    'thatch': (thatch, 'model'), 'wood': (wood, 'model'), 'stone': (stone, 'model'),
    'plaster': (plaster, 'model'), 'shingles': (shingles, 'model'),
    'ashlar': (ashlar, 'model'), 'sandstone': (sandstone, 'model'), 'terracotta': (terracotta, 'model'),
    'slate': (slate, 'model'), 'cobble': (cobble, 'model'), 'oak': (oak, 'model'),
    'whitewash': (whitewash, 'model'), 'earth': (earth, 'model'),
}


def setup(res):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 4
    sc.cycles.device = 'CPU'
    bpy.ops.mesh.primitive_plane_add(size=2)
    plane = bpy.context.active_object
    mat = bpy.data.materials.new('bake')
    mat.use_nodes = True
    plane.data.materials.append(mat)
    img = bpy.data.images.new('bake', res, res, float_buffer=True)
    return plane, mat, img


def bake(plane, mat, img, sock):
    g_nodes = mat.node_tree.nodes
    emit = next(n for n in g_nodes if n.type == 'EMISSION')
    for l in list(emit.inputs[0].links):
        mat.node_tree.links.remove(l)
    mat.node_tree.links.new(sock, emit.inputs[0])
    tn = g_nodes.get('bake_target') or g_nodes.new('ShaderNodeTexImage')
    tn.name = 'bake_target'
    tn.image = img
    g_nodes.active = tn
    bpy.context.view_layer.objects.active = plane
    plane.select_set(True)
    bpy.ops.object.bake(type='EMIT', margin=0)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(img.size[1], img.size[0], 4)
    return px[::-1, :, :3].copy()  # top row first


def to_srgb(lin):
    lin = np.clip(lin, 0, 1)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    n = np.dstack([-dx, dy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return (n * 0.5 + 0.5)


def make(name, res):
    from PIL import Image
    fn, kind = PATTERNS[name]
    plane, mat, img = setup(res)
    g = Graph(mat)
    col, h = fn(g)
    if not hasattr(col, 'is_output'):
        raise RuntimeError('colour must be a socket')
    c = bake(plane, mat, img, col)
    hv = bake(plane, mat, img, h)[:, :, 0]
    hv = np.clip(hv, 0, 1)
    srgb = (to_srgb(c) * 255 + 0.5).astype(np.uint8)
    os.makedirs(TEX, exist_ok=True)
    # models embed these, so keep them at 512 px (buildings are a few hundred pixels on screen)
    if kind == 'model':
        Image.fromarray(srgb).resize((512, 512), Image.LANCZOS).save(os.path.join(TEX, name + '.png'), optimize=True)
        nrm = normal_from_height(hv, 6.0 * res / 512)
        Image.fromarray((nrm * 255 + 0.5).astype(np.uint8)).resize((512, 512), Image.LANCZOS).save(os.path.join(TEX, name + '_n.png'), optimize=True)
    if kind == 'ground':
        os.makedirs(PUB, exist_ok=True)
        rgba = np.dstack([srgb, (hv * 255 + 0.5).astype(np.uint8)])
        # the game shows ~40 px per tile and repeats a texture every ~4.5 tiles: 512 px is plenty
        Image.fromarray(rgba, 'RGBA').resize((512, 512), Image.LANCZOS).save(os.path.join(PUB, name + '.webp'), quality=82, method=6)
    print('baked', name)


if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if a in PATTERNS] or list(PATTERNS)
    res = 1024
    for n in names:
        make(n, res)
