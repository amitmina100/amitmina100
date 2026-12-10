"""Architectural component library for the scripted buildings (run with Blender's Python).

Every part is built in metres-as-tiles (one game tile = 1.0), z up, with the building's front
facing +Y. Parts are plain mesh objects appended to a list; a building joins them at the end, so
each building ends up as one mesh with one primitive per material (few draw calls).

The library:
  materials   shared PBR materials (textures from art/textures, see textures.py)
  timber      beam, post, timber_frame (infill walls, studs, braces), railing, ladder
  roofs       thatch_roof (layered, ragged), course_roof (real tile/slate/shingle courses),
              cone_roof, pyramid_roof, gable_end
  masonry     foundation (rough stones), ashlar_block, string_course, buttress, column,
              parapet, crenels, balustrade
  openings    arch_door (round or pointed, voussoirs and iron-banded door), window (shuttered,
              arched or gothic tracery), dormer
  towers      round_tower, square_tower, chimney
  dressing    banner, wall_banner, shield, barrel, sack, basket, chopping_block, firewood,
              bell_frame, lamp_post, statue, ground patches (earth, cobbles)
Small imperfections come from a seeded random generator: beams lean and vary in thickness,
rough stones vary in size, thatch edges are ragged.
"""
import math
import random

import bpy  # noqa: F401  (needed before bmesh)
import bmesh
from mathutils import Vector, Matrix

from kit import TEX, mesh_from_bmesh, apply_transform, cyl, sphere  # noqa: F401
import os

PI = math.pi
R = random.Random(7)


def seed(n):
    R.seed(n)


def rnd(a, b):
    return R.uniform(a, b)


# ------------------------------------------------------------------ materials
_M = {}


def _mat(name, tex=None, tint=None, rough=0.85, metal=0.0, normal=0.7, scale=1.0, color=(0.8, 0.8, 0.8)):
    if name in _M:
        return _M[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if tex:
        img = nt.nodes.new('ShaderNodeTexImage')
        img.image = bpy.data.images.get(tex + '.png') or bpy.data.images.load(os.path.join(TEX, tex + '.png'))
        col = img.outputs['Color']
        if tint:
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            nt.links.new(col, mix.inputs[6])
            mix.inputs[7].default_value = (*tint, 1)
            col = mix.outputs[2]
        nt.links.new(col, bsdf.inputs['Base Color'])
        nimg = nt.nodes.new('ShaderNodeTexImage')
        nimg.image = bpy.data.images.get(tex + '_n.png') or bpy.data.images.load(os.path.join(TEX, tex + '_n.png'))
        nimg.image.colorspace_settings.name = 'Non-Color'
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal
        nt.links.new(nimg.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    m['uv_scale'] = scale
    _M[name] = m
    return m


def mats():
    """The shared material set. 'team_*' materials are recoloured per player in game."""
    _M.clear()
    return dict(
        oak=_mat('oak', 'oak', scale=1.6, normal=0.9),
        planks=_mat('planks', 'wood', scale=1.4),
        thatch=_mat('thatch', 'thatch', tint=(0.98, 0.88, 0.72), scale=1.1, normal=1.0, rough=0.95),
        shingle=_mat('shingle', 'shingles', tint=(0.62, 0.46, 0.32), scale=1.5, normal=0.9),
        terracotta=_mat('terracotta', 'terracotta', scale=1.7, normal=1.0, rough=0.75),
        slate=_mat('slate', 'slate', scale=1.9, normal=0.9, rough=0.6),
        limestone=_mat('limestone', 'ashlar', scale=1.1, normal=0.8),
        sandstone=_mat('sandstone', 'sandstone', scale=1.2, normal=0.8),
        fieldstone=_mat('fieldstone', 'stone', scale=1.5, normal=0.9),
        whitewash=_mat('whitewash', 'whitewash', scale=0.9, normal=0.5),
        cobble=_mat('cobble', 'cobble', tint=(0.78, 0.76, 0.72), scale=1.1, normal=0.9),
        earth=_mat('earth', 'earth', tint=(0.8, 0.78, 0.75), scale=0.7, normal=0.6, rough=1.0),
        canvas=_mat('canvas', 'canvas', scale=1.1, normal=0.5),
        iron=_mat('iron', color=(0.12, 0.12, 0.13), rough=0.45, metal=0.85),
        bronze=_mat('bronze', color=(0.62, 0.42, 0.18), rough=0.3, metal=1.0),
        glass=_mat('glass', color=(0.06, 0.08, 0.1), rough=0.12, metal=0.4),
        dark=_mat('dark', color=(0.035, 0.03, 0.028), rough=0.9),
        rope=_mat('rope', color=(0.42, 0.33, 0.2), rough=1.0),
        team=_mat('team_cloth', color=(0.85, 0.85, 0.85), rough=0.9),
        ember=_mat('ember', color=(0.9, 0.3, 0.05), rough=0.6),
    )


# ------------------------------------------------------------------ geometry basics
def grain_uv(obj, scale=None, axis=None):
    """Box-style UVs where v follows the part's long axis on every face, so wood grain and
    stone courses run the right way on beams, braces and rafters at any angle."""
    me = obj.data
    if scale is None:
        m = me.materials[0] if me.materials else None
        scale = m.get('uv_scale', 1.0) if m else 1.0
    if axis is None:
        lo = Vector((min(v.co[i] for v in me.vertices) for i in range(3)))
        hi = Vector((max(v.co[i] for v in me.vertices) for i in range(3)))
        axis = obj.get('axis')
        axis = Vector(axis) if axis else Vector((0, 0, 1)) if (hi - lo).z >= max((hi - lo).x, (hi - lo).y) * 0.8 else \
            Vector((1, 0, 0)) if (hi - lo).x > (hi - lo).y else Vector((0, 1, 0))
    axis = Vector(axis).normalized()
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    off = Vector((rnd(0, 5), rnd(0, 5), rnd(0, 5)))
    for f in bm.faces:
        n = f.normal
        d = axis - axis.dot(n) * n
        if d.length < 0.3:  # end grain: plain projection
            ax = max(range(3), key=lambda i: abs(n[i]))
            for l in f.loops:
                p = l.vert.co + off
                u, v = (p.y, p.z) if ax == 0 else (p.x, p.z) if ax == 1 else (p.x, p.y)
                l[uv].uv = (u * scale, v * scale)
            continue
        d.normalize()
        side = n.cross(d)
        for l in f.loops:
            p = l.vert.co + off
            l[uv].uv = (p.dot(side) * scale, p.dot(d) * scale)
    bm.to_mesh(me)
    bm.free()


def _obj(name, bm, mat, smooth=False, uv=True, axis=None):
    obj = mesh_from_bmesh(name, bm, mat)
    if axis is not None:
        obj['axis'] = tuple(axis)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    if uv:
        grain_uv(obj)
    return obj


def bevelled(obj, w=0.012):
    if w <= 0:
        return obj
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=w, segments=1, affect='EDGES', clamp_overlap=True)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def block(name, size, loc, mat, rot=(0, 0, 0), bevel=0.012, axis=None):
    """Axis box (size x,y,z) centred at loc, rotated by euler rot."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0 and min(size) > 0.05:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * 0.3), segments=1, affect='EDGES', clamp_overlap=True)
    mw = Matrix.Translation(Vector(loc)) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.transform(bm, matrix=mw, verts=bm.verts)
    if axis is None:
        ax = max(range(3), key=lambda i: size[i])
        axis = (mw.to_3x3() @ Vector([1 if i == ax else 0 for i in range(3)]))
    return _obj(name, bm, mat, axis=axis)


def hull(name, pts, mat, smooth=False, axis=None):
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in pts]
    bmesh.ops.convex_hull(bm, input=vs)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _obj(name, bm, mat, smooth=smooth, axis=axis)


def tube(name, a, b, r1, r2, mat, seg=8, cap=True, jitter=0.0):
    """Cylinder from point a to point b (radii r1 at a, r2 at b)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, segments=seg, radius1=r1, radius2=r2, depth=d.length)
    if jitter:
        for v in bm.verts:
            v.co.x += rnd(-jitter, jitter)
            v.co.y += rnd(-jitter, jitter)
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4(), verts=bm.verts)
    return _obj(name, bm, mat, smooth=seg >= 8, axis=d)


def jitter(obj, amp, keep_bottom=None):
    """Push vertices about a little (organic surfaces). keep_bottom: z below which verts stay put."""
    for v in obj.data.vertices:
        if keep_bottom is not None and v.co.z <= keep_bottom:
            continue
        v.co += Vector((rnd(-amp, amp), rnd(-amp, amp), rnd(-amp, amp)))
    return obj


def subdivide(obj, cuts=2):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=cuts, use_grid_fill=True)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


# ------------------------------------------------------------------ timber
def beam(P, m, a, b, t=0.07, mat='oak', rough=0.25):
    """A squared beam from a to b, t thick, a little uneven (rough: how uneven, 0..1)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    L = d.length
    tw, th = t * rnd(1 - 0.15 * rough, 1 + 0.15 * rough), t * rnd(1 - 0.15 * rough, 1 + 0.15 * rough)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((tw, th, L)), verts=bm.verts)
    if t > 0.05:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=t * 0.12, segments=1, affect='EDGES', clamp_overlap=True)
    # a slight twist and sag along the length
    for v in bm.verts:
        k = v.co.z / max(L, 1e-6)
        v.co.x += rough * t * 0.25 * math.sin(k * PI + 1.0)
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    rot = q.to_matrix().to_4x4() @ Matrix.Rotation(rnd(-0.06, 0.06) * rough, 4, 'Z')
    bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ rot, verts=bm.verts)
    o = _obj('beam', bm, m[mat], axis=d)
    P.append(o)
    return o


def post(P, m, x, y, z0, z1, t=0.08, mat='oak', rough=0.3, round_=False):
    if round_:
        o = tube('post', (x, y, z0), (x + rnd(-0.01, 0.01), y + rnd(-0.01, 0.01), z1), t * 0.55, t * 0.5, m[mat], seg=7, jitter=t * 0.06)
        P.append(o)
        return o
    return beam(P, m, (x, y, z0), (x + rnd(-0.008, 0.008) * rough, y + rnd(-0.008, 0.008) * rough, z1), t, mat, rough)


def rope_lash(P, m, x, y, z, r=0.05):
    """A few turns of rope round a joint."""
    for i in range(2):
        P.append(tube('lash', (x, y, z - 0.012 + i * 0.024), (x, y, z + i * 0.024), r + 0.012, r + 0.012, m['rope'], seg=8, cap=False))


def wall_panel(P, m, a, b, z0, z1, mat, inset=0.0, thick=0.06):
    """A flat infill wall between two plan points a, b from z0 to z1."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    d = b - a
    n = Vector((-d.y, d.x, 0)).normalized()
    mid = (a + b) / 2 - n * inset
    ang = math.atan2(d.y, d.x)
    o = block('panel', (d.length, thick, z1 - z0), (mid.x, mid.y, (z0 + z1) / 2), m[mat], rot=(0, 0, ang), bevel=0, axis=(math.cos(ang), math.sin(ang), 0))
    P.append(o)
    return o


def timber_frame(P, m, cx, cy, w, d, z0, h, infill='whitewash', t=0.075, studs=0.42, braces=True,
                 open_sides=(), rails=(0.5,), rough=0.3, sill=True):
    """A box frame w x d x h at (cx, cy) on z0: corner posts, sill and wall plates, studs, mid
    rails and diagonal braces; infill panels (or nothing for open sides: 'front', 'back', 'left',
    'right'). Returns the top height."""
    z1 = z0 + h
    xs, ys = (cx - w / 2, cx + w / 2), (cy - d / 2, cy + d / 2)
    sides = {
        'front': ((xs[0], ys[1]), (xs[1], ys[1])), 'back': ((xs[1], ys[0]), (xs[0], ys[0])),
        'left': ((xs[0], ys[0]), (xs[0], ys[1])), 'right': ((xs[1], ys[1]), (xs[1], ys[0])),
    }
    for x in xs:
        for y in ys:
            post(P, m, x, y, z0, z1 + t * 0.4, t * 1.25, rough=rough)
    for name, (a, b) in sides.items():
        a3, b3 = Vector((*a, 0)), Vector((*b, 0))
        L = (b3 - a3).length
        dirv = (b3 - a3).normalized()
        out = Vector((dirv.y, -dirv.x, 0)) * (t * 0.15)
        beam(P, m, (*(a3 + out).xy, z1), (*(b3 + out).xy, z1), t * 1.1, rough=rough)  # wall plate
        if name in open_sides:
            continue
        if sill:
            beam(P, m, (*(a3 + out).xy, z0 + t * 0.5), (*(b3 + out).xy, z0 + t * 0.5), t * 1.1, rough=rough)
        if infill:
            wall_panel(P, m, a, b, z0, z1, infill, inset=t * 0.2)
        n = max(1, round(L / studs))
        for i in range(1, n):
            p = a3 + (b3 - a3) * (i / n) + out
            post(P, m, p.x, p.y, z0, z1, t * 0.85, rough=rough)
        for r in rails:
            beam(P, m, (*(a3 + out).xy, z0 + h * r), (*(b3 + out).xy, z0 + h * r), t * 0.8, rough=rough)
        if braces and n >= 2:
            for end, sgn in ((a3, 1), (b3, -1)):
                p0 = end + out + dirv * sgn * 0.02
                p1 = end + out + dirv * sgn * (L / n)
                beam(P, m, (*p0.xy, z0 + h * 0.08), (*p1.xy, z0 + h * min(rails or (0.5,)) - 0.02), t * 0.7, rough=rough)
    return z1


def railing(P, m, pts, z, h=0.22, t=0.035, every=0.22, mat='oak', turned=False):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        n = max(1, int(L / every))
        for i in range(n + 1):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            if turned:
                P.append(tube('baluster', (x, y, z), (x, y, z + h), t * 0.7, t * 0.45, m[mat], seg=6))
                P.append(sphere('bal_knob', t * 0.7, (x, y, z + h * 0.55), m[mat], seg=6, rings=4))
            else:
                post(P, m, x, y, z, z + h, t, mat, rough=0.2)
        beam(P, m, (x0, y0, z + h), (x1, y1, z + h), t * 1.2, mat, rough=0.2)


# ------------------------------------------------------------------ roofs
def thatch_roof(P, m, cx, cy, w, d, z, h, hip=0.35, over=0.22, layers=3, ragged=0.035, mat='thatch'):
    """A thick, steep thatched roof over a w x d plan (ridge along x) with eaves at z.
    hip: how far the ends are hipped (0 gable .. 0.5 pyramid, as a fraction of d).
    Built as a few stacked layers so the eaves show courses of straw, then roughed up."""
    W, D = w + 2 * over, d + 2 * over
    objs = []
    for k in range(layers):
        lift = k * h * 0.07
        shrink = k * 0.06
        zb = z + lift - 0.02
        th = 0.11 + 0.02 * k
        ridge_half = max(0.02, W / 2 - hip * D - shrink)
        hw, hd = W / 2 - shrink, D / 2 - shrink
        pts = [(cx + sx * hw, cy + sy * hd, zb) for sx in (-1, 1) for sy in (-1, 1)]
        pts += [(cx + sx * hw, cy + sy * hd, zb + th) for sx in (-1, 1) for sy in (-1, 1)]
        pts += [(cx + sx * ridge_half, cy, z + h + k * 0.015) for sx in (-1, 1)]
        o = hull('thatch', pts, m[mat], axis=(0, 0, 1))
        subdivide(o, 3)
        for v in o.data.vertices:  # ragged eaves and a lumpy surface
            edge = 1.0 - min(1.0, (v.co.z - zb) / (h * 0.25))
            v.co.z -= max(0.0, edge) * rnd(0, ragged * 1.6)
            v.co.x += rnd(-ragged, ragged) * 0.6
            v.co.y += rnd(-ragged, ragged) * 0.6
            v.co.z += rnd(-ragged, ragged) * 0.4
        grain_uv(o, axis=(0, 0, 1))
        for p in o.data.polygons:
            p.use_smooth = True
        objs.append(o)
    # ridge roll of bound straw
    rh = max(0.05, W / 2 - hip * D)
    objs.append(tube('ridge', (cx - rh - 0.05, cy, z + h + 0.03), (cx + rh + 0.05, cy, z + h + 0.03), 0.09, 0.09, m[mat], seg=8))
    for i in range(int(2 * rh / 0.35) + 1):  # pegged liggers across the ridge
        x = cx - rh + i * 0.35
        objs.append(tube('ligger', (x, cy - 0.11, z + h - 0.03), (x, cy + 0.11, z + h - 0.03), 0.012, 0.012, m['planks'], seg=4, cap=False))
    P.extend(objs)
    return z + h


def course_roof(P, m, cx, cy, w, d, z, h, mat='terracotta', over=0.16, courses=None, course_lip=0.035,
                ridge=True, hip_ends=False, ridge_mat=None, axis='x'):
    """A gabled roof (ridge along x, or along y with axis='y') of real overlapping courses:
    each course is a thin slab whose lower edge kicks out, so tiles, slates or shingles read as
    stepped rows from the game camera. Returns the ridge height."""
    if axis == 'y':
        objs = []
        course_roof(objs, m, 0, 0, d, w, 0, h, mat, over, courses, course_lip, ridge, hip_ends, ridge_mat)
        for o in objs:
            o.data.transform(Matrix.Translation((cx, cy, z)) @ Matrix.Rotation(PI / 2, 4, 'Z'))
            grain_uv(o, axis=(0, 0, 1))
        P.extend(objs)
        return z + h
    W = w + 2 * over
    half = d / 2 + over
    slope = math.atan2(h, d / 2)
    run = half / math.cos(slope) if False else math.hypot(half, half * math.tan(slope))
    n = courses or max(4, int(run / 0.16))
    step = run / n
    zc = z - over * math.tan(slope)  # eave height after overhang
    for s in (-1, 1):
        for i in range(n):
            t0 = i / n
            # course centre along the slope from the eave
            yy = cy + s * (half - (t0 + 0.5 / n) * half)
            zz = zc + (t0 + 0.5 / n) * (h + over * math.tan(slope))
            jit = rnd(-0.004, 0.004)
            o = block('course', (W + rnd(-0.01, 0.01), step * 1.35, 0.035), (cx, yy, zz + 0.02 + jit), m[mat],
                      rot=(-s * (slope + 0.07), 0, 0), bevel=0, axis=(0, 0, 1))
            # kick the lower edge out
            for v in o.data.vertices:
                if (v.co.y - yy) * s > step * 0.4:
                    v.co.z -= course_lip * 0.4
            grain_uv(o, axis=(0, -s * math.cos(slope), math.sin(slope)))
            P.append(o)
        # solid underlay so nothing shows through between courses
        P.append(block('underlay', (W - 0.02, run, 0.04), (cx, cy + s * half / 2, zc + (h + over * math.tan(slope)) / 2 - 0.02), m[mat],
                       rot=(-s * slope, 0, 0), bevel=0, axis=(0, 0, 1)))
    if ridge:
        rm = m[ridge_mat or mat]
        P.append(tube('ridge', (cx - W / 2 - 0.02, cy, z + h + 0.03), (cx + W / 2 + 0.02, cy, z + h + 0.03), 0.06, 0.06, rm, seg=8))
    return z + h


def gable_end(P, m, cx, cy, w, d, z, h, mat='whitewash', axis='x', timbers=False, t=0.06):
    """Triangular gable walls closing the ends of a roof (ridge along x by default)."""
    for s in (-1, 1):
        if axis == 'x':
            x = cx + s * w / 2
            pts = [(x - 0.03, cy - d / 2, z), (x + 0.03, cy - d / 2, z), (x - 0.03, cy + d / 2, z), (x + 0.03, cy + d / 2, z),
                   (x - 0.03, cy, z + h), (x + 0.03, cy, z + h)]
        else:
            y = cy + s * d / 2
            pts = [(cx - w / 2, y - 0.03, z), (cx - w / 2, y + 0.03, z), (cx + w / 2, y - 0.03, z), (cx + w / 2, y + 0.03, z),
                   (cx, y - 0.03, z + h), (cx, y + 0.03, z + h)]
        P.append(hull('gable', pts, m[mat], axis=(0, 0, 1)))
        if timbers:
            if axis == 'x':
                x = cx + s * (w / 2 + 0.02)
                beam(P, m, (x, cy, z), (x, cy, z + h - 0.05), t)
                beam(P, m, (x, cy - d / 2, z + 0.02), (x, cy, z + h), t)
                beam(P, m, (x, cy + d / 2, z + 0.02), (x, cy, z + h), t)
                beam(P, m, (x, cy - d / 4, z + h * 0.5), (x, cy + d / 4, z + h * 0.5), t * 0.8)
            else:
                y = cy + s * (d / 2 + 0.02)
                beam(P, m, (cx, y, z), (cx, y, z + h - 0.05), t)
                beam(P, m, (cx - w / 2, y, z + 0.02), (cx, y, z + h), t)
                beam(P, m, (cx + w / 2, y, z + 0.02), (cx, y, z + h), t)
                beam(P, m, (cx - w / 4, y, z + h * 0.5), (cx + w / 4, y, z + h * 0.5), t * 0.8)


def cone_roof(P, m, x, y, z, r, h, mat='slate', seg=12, finial='iron'):
    o = tube('cone', (x, y, z), (x, y, z + h), r, 0.01, m[mat], seg=seg)
    grain_uv(o, axis=(0, 0, 1))
    P.append(o)
    # a flared eave ring
    P.append(tube('eave', (x, y, z - 0.03), (x, y, z + 0.05), r * 1.06, r * 0.96, m[mat], seg=seg))
    if finial:
        P.append(tube('finial', (x, y, z + h - 0.02), (x, y, z + h + 0.22), 0.02, 0.008, m[finial], seg=6))
        P.append(sphere('finial_ball', 0.035, (x, y, z + h + 0.05), m[finial], seg=8, rings=5))


def pyramid_roof(P, m, x, y, z, w, d, h, mat='slate', over=0.06, finial='iron', flare=0.08):
    pts = [(x + sx * (w / 2 + over), y + sy * (d / 2 + over), z) for sx in (-1, 1) for sy in (-1, 1)]
    pts += [(x + sx * (w / 2 + over * 0.6), y + sy * (d / 2 + over * 0.6), z + flare) for sx in (-1, 1) for sy in (-1, 1)]
    pts.append((x, y, z + h))
    o = hull('pyramid', pts, m[mat], axis=(0, 0, 1))
    P.append(o)
    if finial:
        P.append(tube('finial', (x, y, z + h - 0.02), (x, y, z + h + 0.25), 0.02, 0.008, m[finial], seg=6))
        P.append(sphere('finial_ball', 0.035, (x, y, z + h + 0.06), m[finial], seg=8, rings=5))


# ------------------------------------------------------------------ masonry
def foundation(P, m, cx, cy, w, d, h=0.18, mat='fieldstone', rough=True, stones=True):
    """A plinth. rough: a ring of irregular boulders along the bottom edge (early ages)."""
    o = block('footing', (w, d, h + 0.3), (cx, cy, h / 2 - 0.15), m[mat], bevel=0.03 if not rough else 0.05)
    if rough:
        subdivide(o, 2)
        jitter(o, 0.015, keep_bottom=-0.1)
        grain_uv(o)
    P.append(o)
    if stones:
        per = w + d
        n = int(per * 2 / 0.2)
        for i in range(n):
            t = i / n * 2 * (w + d)
            if t < w:
                x, y = cx - w / 2 + t, cy + d / 2
            elif t < w + d:
                x, y = cx + w / 2, cy + d / 2 - (t - w)
            elif t < 2 * w + d:
                x, y = cx + w / 2 - (t - w - d), cy - d / 2
            else:
                x, y = cx - w / 2, cy - d / 2 + (t - 2 * w - d)
            s = rnd(0.07, 0.12)
            st = sphere('boulder', s, (x + rnd(-0.03, 0.03), y + rnd(-0.03, 0.03), rnd(0.0, h * 0.4)), m['fieldstone'], seg=6, rings=4,
                        scale=(rnd(1.0, 1.6), rnd(0.9, 1.3), rnd(0.6, 0.9)))
            jitter(st, s * 0.15)
            grain_uv(st)
            P.append(st)
    return h


def masonry(P, m, cx, cy, w, d, z0, h, mat='limestone', plinth=None, cornice=None, quoins=None, rot=0.0):
    """A solid stone block with an optional projecting plinth course, cornice and corner quoins
    (in another stone), so walls read as built rather than extruded."""
    P.append(block('wall', (w, d, h), (cx, cy, z0 + h / 2), m[mat], bevel=0.02, rot=(0, 0, rot)))
    if plinth:
        P.append(block('plinth', (w + 0.08, d + 0.08, 0.14), (cx, cy, z0 + 0.07), m[plinth], bevel=0.02, rot=(0, 0, rot)))
    if cornice:
        P.append(block('cornice', (w + 0.08, d + 0.08, 0.07), (cx, cy, z0 + h - 0.02), m[cornice], bevel=0.015, rot=(0, 0, rot)))
    if quoins:
        n = int(h / 0.16)
        for sx in (-1, 1):
            for sy in (-1, 1):
                for i in range(n):
                    long_x = i % 2 == 0
                    P.append(block('quoin', (0.2 if long_x else 0.07, 0.07 if long_x else 0.2, 0.14),
                                   (cx + sx * (w / 2 - (0.09 if long_x else 0.025)), cy + sy * (d / 2 - (0.025 if long_x else 0.09)), z0 + 0.08 + i * 0.16),
                                   m[quoins], bevel=0.012))


def string_course(P, m, cx, cy, w, d, z, mat='sandstone', t=0.05):
    P.append(block('string', (w + t * 2, d + t * 2, t), (cx, cy, z), m[mat], bevel=0.01))


def buttress(P, m, x, y, z0, h, depth=0.22, wid=0.16, facing=(0, 1), mat='limestone', steps=2):
    """A stepped buttress against a wall at (x, y), sticking out towards facing."""
    fx, fy = facing
    for k in range(steps):
        hh = h * (1 - k / steps)
        dd = depth * (1 - k * 0.4 / steps)
        P.append(block('buttress', (wid if fx == 0 else dd, dd if fx == 0 else wid, hh),
                       (x + fx * dd / 2, y + fy * dd / 2, z0 + hh / 2), m[mat], bevel=0.015))
        # sloped weathering cap
        cap_z = z0 + hh
        P.append(block('weather', (wid + 0.01 if fx == 0 else dd * 0.7, dd * 0.7 if fx == 0 else wid + 0.01, 0.05),
                       (x + fx * dd * 0.45, y + fy * dd * 0.45, cap_z), m[mat], rot=(-fy * 0.5, fx * 0.5, 0), bevel=0.01))


def column(P, m, x, y, z0, h, r=0.06, mat='limestone', capital=True):
    P.append(block('col_base', (r * 2.8, r * 2.8, 0.07), (x, y, z0 + 0.035), m[mat], bevel=0.01))
    P.append(tube('shaft', (x, y, z0 + 0.07), (x, y, z0 + h - 0.07), r, r * 0.9, m[mat], seg=10))
    if capital:
        P.append(tube('capital', (x, y, z0 + h - 0.09), (x, y, z0 + h - 0.03), r * 0.95, r * 1.5, m[mat], seg=10))
        P.append(block('abacus', (r * 3.2, r * 3.2, 0.05), (x, y, z0 + h - 0.02), m[mat], bevel=0.008))


def crenels(P, m, cx, cy, w, d, z, size=0.12, gap=0.11, mat='limestone', sides=('front', 'back', 'left', 'right')):
    step = size + gap
    for side in sides:
        if side in ('front', 'back'):
            y = cy + (d / 2 - size * 0.4) * (1 if side == 'front' else -1)
            n = max(2, int(w / step))
            for i in range(n):
                x = cx - w / 2 + size / 2 + i * (w - size) / (n - 1)
                P.append(block('merlon', (size, size * 0.75, size * 1.25), (x, y, z + size * 0.62), m[mat], bevel=0.01))
        else:
            x = cx + (w / 2 - size * 0.4) * (1 if side == 'right' else -1)
            n = max(2, int(d / step))
            for i in range(1, n - 1):
                y = cy - d / 2 + size / 2 + i * (d - size) / (n - 1)
                P.append(block('merlon', (size * 0.75, size, size * 1.25), (x, y, z + size * 0.62), m[mat], bevel=0.01))


def balustrade(P, m, pts, z, h=0.16, mat='limestone', every=0.09):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        ang = math.atan2(y1 - y0, x1 - x0)
        P.append(block('bal_base', (L, 0.09, 0.04), ((x0 + x1) / 2, (y0 + y1) / 2, z + 0.02), m[mat], rot=(0, 0, ang), bevel=0.008))
        P.append(block('bal_rail', (L + 0.04, 0.1, 0.045), ((x0 + x1) / 2, (y0 + y1) / 2, z + h), m[mat], rot=(0, 0, ang), bevel=0.01))
        n = max(2, int(L / every))
        for i in range(1, n):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            P.append(tube('baluster', (x, y, z + 0.04), (x, y, z + h - 0.02), 0.022, 0.016, m[mat], seg=6))


# ------------------------------------------------------------------ openings
def _arch_ring(P, m, x, y, z, w, h, depth, mat, pointed, n=7, facing='y'):
    """Voussoirs round an arch whose springing line is at z, opening width w, rise h."""
    r = w / 2
    rr = w * 0.8
    phi_apex = math.acos(max(-1.0, min(1.0, (r - rr) / rr)))
    zs = h / (rr * math.sin(phi_apex)) if pointed else 1.0
    for i in range(n):
        a0, a1 = PI * i / n, PI * (i + 1) / n
        am = (a0 + a1) / 2
        if pointed:
            left = am >= PI / 2
            t = (am - PI / 2) / (PI / 2) if left else (PI / 2 - am) / (PI / 2)
            phi = phi_apex + t * (PI - phi_apex)
            dx = (-r + rr) + rr * math.cos(phi)  # left arc, centred right of the left springing point
            px = x + dx if left else x - dx
            pz = z + rr * math.sin(phi) * zs
        else:
            px, pz = x + r * math.cos(am), z + h * math.sin(am)
        L = 0.11 + w * 0.06
        if facing == 'y':
            P.append(block('voussoir', (L * 0.55, depth, L), (px, y, pz), m[mat], rot=(0, -(am - PI / 2), 0), bevel=0.008))
        else:
            P.append(block('voussoir', (depth, L * 0.55, L), (x, px - x + y, pz), m[mat], rot=((am - PI / 2), 0, 0), bevel=0.008))


def arch_door(P, m, x, y, z, w=0.4, h=0.6, depth=0.12, frame='sandstone', pointed=False, door='planks', facing='y', ironwork=True, steps=0):
    """An arched doorway in a +Y facing wall at y (or +X facing with facing='x'): dark recess,
    a plank door with iron straps and ring, and a ring of voussoirs round the arch."""
    rise = w * (0.75 if pointed else 0.5)
    spring = z + h - rise
    if facing == 'y':
        P.append(block('recess', (w, depth, h), (x, y - depth / 2 + 0.01, z + h / 2), m['dark'], bevel=0))
        P.append(block('door', (w * 0.92, 0.04, h - rise * 0.6), (x, y - 0.02, z + (h - rise * 0.6) / 2), m[door], bevel=0, axis=(0, 0, 1)))
        if ironwork:
            for k in (0.25, 0.65):
                P.append(block('strap', (w * 0.85, 0.05, 0.025), (x, y, z + (h - rise) * k + 0.05), m['iron'], bevel=0))
            P.append(tube('ring', (x + w * 0.2, y + 0.01, z + h * 0.42), (x + w * 0.2, y + 0.035, z + h * 0.42), 0.025, 0.025, m['iron'], seg=8))
        for sx in (-1, 1):
            P.append(block('jamb', (0.09, depth + 0.04, spring - z), (x + sx * (w / 2 + 0.045), y, (z + spring) / 2), m[frame], bevel=0.01))
        _arch_ring(P, m, x, y, spring, w + 0.09, rise + 0.05, depth + 0.04, frame, pointed)
        for i in range(steps):
            P.append(block('step', (w + 0.3 - i * 0.06, 0.14, 0.06), (x, y + 0.07 + (steps - 1 - i) * 0.12, z - 0.03 - (steps - 1 - i) * 0.06), m[frame], bevel=0.01))
    else:
        P.append(block('recess', (depth, w, h), (x - depth / 2 + 0.01, y, z + h / 2), m['dark'], bevel=0))
        P.append(block('door', (0.04, w * 0.92, h - rise * 0.6), (x - 0.02, y, z + (h - rise * 0.6) / 2), m[door], bevel=0, axis=(0, 0, 1)))
        if ironwork:
            for k in (0.25, 0.65):
                P.append(block('strap', (0.05, w * 0.85, 0.025), (x, y, z + (h - rise) * k + 0.05), m['iron'], bevel=0))
        for sy in (-1, 1):
            P.append(block('jamb', (depth + 0.04, 0.09, spring - z), (x, y + sy * (w / 2 + 0.045), (z + spring) / 2), m[frame], bevel=0.01))
        _arch_ring(P, m, x, y, spring, w + 0.09, rise + 0.05, depth + 0.04, frame, pointed, facing='x')


def window(P, m, x, y, z, w=0.16, h=0.22, kind='shutter', facing='y', frame='oak', depth=0.05):
    """kind: 'shutter' (square, open plank shutters), 'arched' (round head, stone frame),
    'gothic' (pointed, mullion and tracery, leaded glass), 'slit'."""
    def at(dx, dz, dy=0.0):
        return (x + dx, y + dy, z + dz) if facing == 'y' else (x + dy, y + dx, z + dz)

    def sz(a, b, c):
        return (a, b, c) if facing == 'y' else (b, a, c)
    if kind == 'slit':
        P.append(block('slit', sz(w * 0.35, depth, h), at(0, 0, -depth / 2 + 0.012), m['dark'], bevel=0))
        return
    glass = 'glass' if kind == 'gothic' else 'dark'
    P.append(block('pane', sz(w, depth, h), at(0, 0, -depth / 2 + 0.01), m[glass], bevel=0))
    if kind == 'shutter':
        for s in (-1, 1):
            P.append(block('frame', sz(0.03, 0.04, h + 0.04), at(s * (w / 2 + 0.015), 0), m[frame], bevel=0))
            P.append(block('shutter', sz(w * 0.5, 0.025, h), at(s * (w * 0.78 + 0.02), 0, 0.01), m['planks'], bevel=0, axis=(0, 0, 1)))
        P.append(block('lintel', sz(w + 0.1, 0.05, 0.04), at(0, h / 2 + 0.02), m[frame], bevel=0))
        P.append(block('sill', sz(w + 0.08, 0.07, 0.03), at(0, -h / 2 - 0.015, 0.01), m[frame], bevel=0))
        P.append(block('mullion', sz(0.018, 0.03, h), at(0, 0), m[frame], bevel=0))
    else:
        fm = 'sandstone' if frame == 'oak' else frame
        for s in (-1, 1):
            P.append(block('jamb', sz(0.045, depth + 0.02, h), at(s * (w / 2 + 0.02), 0), m[fm], bevel=0.006))
        rise = w * (0.7 if kind == 'gothic' else 0.5)
        # head: a stack of thin slabs following the arch outline
        n = 5
        for i in range(n):
            a = PI * (i + 0.5) / n
            dx = (w / 2 + 0.02) * math.cos(a)
            dz = h / 2 + rise * (math.sin(a) if kind == 'arched' else (1 - abs(math.cos(a))) ** 0.8)
            P.append(block('head', sz(0.06, depth + 0.02, 0.05), at(dx, dz), m[fm], rot=(0, -(a - PI / 2), 0) if facing == 'y' else ((a - PI / 2), 0, 0), bevel=0))
        P.append(block('head_fill', sz(w, depth, rise * 0.9), at(0, h / 2 + rise * 0.4, -depth / 2 + 0.01), m[glass], bevel=0))
        P.append(block('sill', sz(w + 0.1, depth + 0.05, 0.035), at(0, -h / 2 - 0.02, 0.01), m[fm], bevel=0.005))
        if kind == 'gothic':
            P.append(block('mullion', sz(0.02, 0.03, h + rise * 0.7), at(0, rise * 0.35), m[fm], bevel=0))
            P.append(block('transom', sz(w, 0.03, 0.02), at(0, h * 0.15), m[fm], bevel=0))
            P.append(tube('rose', at(0, h / 2 + rise * 0.55, 0.005), at(0, h / 2 + rise * 0.55, 0.03), w * 0.17, w * 0.17, m[fm], seg=8))


def dormer(P, m, x, y, z, w=0.3, h=0.3, roof='slate', wall='limestone', facing='y'):
    """A small gabled dormer window standing on a roof slope at (x, y, z)."""
    P.append(block('dormer', (w, 0.3, h), (x, y - 0.1, z + h / 2), m[wall], bevel=0.01))
    window(P, m, x, y + 0.055, z + h * 0.45, w=w * 0.45, h=h * 0.5, kind='arched', frame='limestone')
    pts = [(x + sx * (w / 2 + 0.05), y + yy, z + h - 0.02) for sx in (-1, 1) for yy in (0.08, -0.3)]
    pts += [(x, y + 0.08, z + h + w * 0.55), (x, y - 0.3, z + h + w * 0.55)]
    P.append(hull('dormer_roof', pts, m[roof], axis=(0, 0, 1)))


# ------------------------------------------------------------------ towers and chimneys
def round_tower(P, m, x, y, z0, r, h, mat='limestone', roof='slate', roof_h=None, crenel=False, slits=True, corbel='sandstone'):
    P.append(tube('tower', (x, y, z0), (x, y, z0 + h), r * 1.04, r, m[mat], seg=14))
    if corbel:
        P.append(tube('corbel', (x, y, z0 + h - 0.02), (x, y, z0 + h + 0.1), r, r * 1.12, m[corbel], seg=14))
    top = z0 + h + (0.1 if corbel else 0)
    if crenel:
        for i in range(8):
            a = i / 8 * 2 * PI
            P.append(block('merlon', (0.11, 0.08, 0.14), (x + math.cos(a) * r * 1.05, y + math.sin(a) * r * 1.05, top + 0.07), m[mat], rot=(0, 0, a + PI / 2), bevel=0.008))
    if roof:
        cone_roof(P, m, x, y, top + (0.0 if not crenel else 0.02), r * 1.18, roof_h or r * 2.6, mat=roof)
    if slits:
        for k in range(int(h / 0.55)):
            a = PI / 2 + PI / 4 + (k % 2) * 0.4 - PI / 4
            P.append(block('slit', (0.04, 0.04, 0.16), (x + math.cos(a) * r, y + math.sin(a) * r, z0 + 0.35 + k * 0.5), m['dark'], rot=(0, 0, a + PI / 2), bevel=0))
    return top


def square_tower(P, m, x, y, z0, s, h, mat='limestone', roof='slate', roof_h=None, quoins='sandstone', cornice='sandstone'):
    masonry(P, m, x, y, s, s, z0, h, mat, plinth=quoins, cornice=cornice, quoins=quoins)
    if roof:
        pyramid_roof(P, m, x, y, z0 + h + 0.02, s, s, roof_h or s * 1.6, mat=roof)
    return z0 + h


def chimney(P, m, x, y, z0, h, w=0.16, mat='fieldstone', pots=1, cap='sandstone'):
    P.append(block('chimney', (w, w * 0.85, h), (x, y, z0 + h / 2), m[mat], bevel=0.01, axis=(0, 0, 1)))
    P.append(block('chim_cap', (w + 0.05, w * 0.85 + 0.05, 0.05), (x, y, z0 + h), m[cap], bevel=0.008))
    for i in range(pots):
        px = x + (i - (pots - 1) / 2) * 0.07
        P.append(tube('pot', (px, y, z0 + h + 0.02), (px, y, z0 + h + 0.11), 0.03, 0.025, m['terracotta'], seg=6))


# ------------------------------------------------------------------ dressing
def banner(P, m, x, y, z, h=1.0, w=0.28, facing='y', pole='oak', knob='bronze', wave=True):
    """A pole with a long team-coloured swallowtail flag that has a fold or two."""
    P.append(tube('pole', (x, y, z), (x, y, z + h), 0.025, 0.018, m[pole], seg=6))
    P.append(sphere('knob', 0.04, (x, y, z + h + 0.02), m[knob], seg=8, rings=5))
    L = w * 1.6
    bm = bmesh.new()
    nx, nz = 6, 3
    vs = {}
    for i in range(nx + 1):
        for k in range(nz + 1):
            u, v = i / nx, k / nz
            tail = 0.0 if u < 0.75 else (u - 0.75) / 0.25 * (0.5 - abs(v - 0.5)) * 0.9
            px = u * L
            pz = -(v * w) * (1 - (tail if False else 0))
            if u > 0.75 and abs(v - 0.5) < 0.25:
                px -= (0.25 - abs(v - 0.5)) * L * 0.5 * (u - 0.75) / 0.25
            off = math.sin(u * PI * 1.8 + v * 0.8) * 0.06 * u if wave else 0
            pz -= u * L * 0.42  # the free end droops
            px *= 0.92
            vs[i, k] = bm.verts.new((px, off, pz))
    for i in range(nx):
        for k in range(nz):
            bm.faces.new([vs[i, k], vs[i + 1, k], vs[i + 1, k + 1], vs[i, k + 1]])
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.012)
    rotz = 0 if facing == 'x' else PI / 2
    bmesh.ops.transform(bm, matrix=Matrix.Translation((x, y, z + h - 0.04)) @ Matrix.Rotation(rotz, 4, 'Z'), verts=bm.verts)
    P.append(_obj('flag', bm, m['team'], axis=(1, 0, 0)))


def wall_banner(P, m, x, y, z, w=0.26, h=0.5, facing='y', trim='bronze'):
    """A hanging team banner on a wall facing +Y (or +X), with a pole, a trim stripe and a
    swallowtail."""
    if facing == 'y':
        P.append(tube('rod', (x - w / 2 - 0.05, y + 0.04, z), (x + w / 2 + 0.05, y + 0.04, z), 0.014, 0.014, m['oak'], seg=6))
        P.append(block('banner', (w, 0.015, h), (x, y + 0.035, z - h / 2), m['team'], bevel=0, axis=(0, 0, 1)))
        P.append(block('trim', (w * 0.14, 0.02, h * 0.92), (x, y + 0.042, z - h / 2), m[trim], bevel=0))
        for s in (-1, 1):
            P.append(block('tail', (w * 0.36, 0.015, w * 0.36), (x + s * w * 0.25, y + 0.035, z - h), m['team'], bevel=0, rot=(0, PI / 4, 0)))
    else:
        P.append(tube('rod', (x + 0.04, y - w / 2 - 0.05, z), (x + 0.04, y + w / 2 + 0.05, z), 0.014, 0.014, m['oak'], seg=6))
        P.append(block('banner', (0.015, w, h), (x + 0.035, y, z - h / 2), m['team'], bevel=0, axis=(0, 0, 1)))
        P.append(block('trim', (0.02, w * 0.14, h * 0.92), (x + 0.042, y, z - h / 2), m[trim], bevel=0))
        for s in (-1, 1):
            P.append(block('tail', (0.015, w * 0.36, w * 0.36), (x + 0.035, y + s * w * 0.25, z - h), m['team'], bevel=0, rot=(PI / 4, 0, 0)))


def shield(P, m, x, y, z, s=0.2, facing='y'):
    """A heater shield: team field, bronze rim and boss."""
    pts2 = [(-0.5, 0.5), (0.5, 0.5), (0.5, 0.05), (0.3, -0.35), (0.0, -0.55), (-0.3, -0.35), (-0.5, 0.05)]
    for mat, sc, dy in (('bronze', 1.0, 0.0), ('team', 0.86, 0.012)):
        bm = bmesh.new()
        vs = [bm.verts.new((px * s * sc, 0, pz * s * sc)) for px, pz in pts2]
        f = bm.faces.new(vs)
        bmesh.ops.solidify(bm, geom=[f], thickness=0.025)
        rz = 0 if facing == 'y' else -PI / 2
        bmesh.ops.transform(bm, matrix=Matrix.Translation((x, y + dy, z) if facing == 'y' else (x + dy, y, z)) @ Matrix.Rotation(rz, 4, 'Z'), verts=bm.verts)
        P.append(_obj('shield', bm, m[mat], axis=(0, 0, 1)))
    P.append(sphere('boss', s * 0.12, (x, y + 0.035, z) if facing == 'y' else (x + 0.035, y, z), m['bronze'], seg=8, rings=5))


def barrel(P, m, x, y, z=0.0, r=0.1, h=0.26, lying=False, yaw=0.0):
    if lying:
        a = (x - math.cos(yaw) * h / 2, y - math.sin(yaw) * h / 2, z + r)
        b = (x + math.cos(yaw) * h / 2, y + math.sin(yaw) * h / 2, z + r)
    else:
        a, b = (x, y, z), (x, y, z + h)
    A, B = Vector(a), Vector(b)
    mid = (A + B) / 2
    P.append(tube('stave_lo', A, mid, r * 0.88, r, m['planks'], seg=10))
    P.append(tube('stave_hi', mid, B, r, r * 0.88, m['planks'], seg=10))
    for k in (0.15, 0.85):
        p = A + (B - A) * k
        P.append(tube('hoop', p - (B - A).normalized() * 0.012, p + (B - A).normalized() * 0.012, r * 0.96, r * 0.96, m['iron'], seg=10, cap=False))


def sack(P, m, x, y, z=0.0, r=0.08, yaw=0.0):
    o = sphere('sack', r, (x, y, z + r * 0.8), m['canvas'], seg=8, rings=6, scale=(1.0, 0.85, 1.25))
    jitter(o, r * 0.08)
    grain_uv(o)
    P.append(o)
    P.append(tube('tie', (x, y, z + r * 1.8), (x, y, z + r * 2.1), r * 0.3, r * 0.15, m['rope'], seg=6))


def basket(P, m, x, y, z=0.0, r=0.09, h=0.1, fill='thatch'):
    P.append(tube('basket', (x, y, z), (x, y, z + h), r * 0.8, r, m['thatch'], seg=10, cap=True))
    P.append(tube('basket_rim', (x, y, z + h - 0.01), (x, y, z + h + 0.01), r + 0.008, r + 0.008, m['rope'], seg=10, cap=False))


def chopping_block(P, m, x, y, z=0.0):
    P.append(tube('block', (x, y, z), (x, y, z + 0.14), 0.09, 0.085, m['oak'], seg=9))
    P.append(block('axe_head', (0.07, 0.015, 0.045), (x + 0.02, y, z + 0.16), m['iron'], rot=(0, 0.3, 0), bevel=0))
    P.append(tube('axe_haft', (x + 0.03, y, z + 0.15), (x + 0.2, y + 0.02, z + 0.3), 0.01, 0.01, m['oak'], seg=5))


def firewood(P, m, x, y, z=0.0, L=0.4, rows=3, axis='x'):
    for row in range(rows):
        per = 4 - row
        for i in range(per):
            off = (i - (per - 1) / 2) * 0.075
            zz = z + 0.035 + row * 0.062
            if axis == 'x':
                P.append(tube('split', (x - L / 2, y + off, zz), (x + L / 2 + rnd(-0.03, 0.03), y + off, zz), 0.034, 0.034, m['oak'], seg=5))
            else:
                P.append(tube('split', (x + off, y - L / 2, zz), (x + off, y + L / 2 + rnd(-0.03, 0.03), zz), 0.034, 0.034, m['oak'], seg=5))


def crate(P, m, x, y, z=0.0, s=0.18, yaw=0.0):
    P.append(block('crate', (s, s, s), (x, y, z + s / 2), m['planks'], rot=(0, 0, yaw), bevel=0.01, axis=(0, 0, 1)))
    for dz in (0.02, s - 0.02):
        P.append(block('crate_band', (s + 0.012, s + 0.012, 0.02), (x, y, z + dz), m['oak'], rot=(0, 0, yaw), bevel=0))


def bell_frame(P, m, x, y, z=0.0, h=0.9, w=0.42, roof='thatch', bell='bronze', rough=0.6):
    """A rough timber A-frame belfry with a little roof and a bronze bell."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            beam(P, m, (x + sx * w / 2, y + sy * w / 2, z), (x + sx * w / 3, y + sy * w / 3, z + h), 0.06, rough=rough)
        beam(P, m, (x + sx * w / 2, y - w / 2, z + h * 0.35), (x + sx * w / 2.6, y + w / 2.6, z + h * 0.8), 0.04, rough=rough)
    beam(P, m, (x - w / 2.4, y, z + h), (x + w / 2.4, y, z + h), 0.07, rough=rough)
    P.append(tube('bell', (x, y, z + h - 0.25), (x, y, z + h - 0.06), 0.11, 0.06, m[bell], seg=12))
    P.append(tube('bell_lip', (x, y, z + h - 0.27), (x, y, z + h - 0.24), 0.12, 0.12, m[bell], seg=12))
    P.append(tube('bell_rope', (x, y, z + h - 0.27), (x + 0.02, y + 0.03, z + 0.2), 0.008, 0.008, m['rope'], seg=4, cap=False))
    if roof == 'thatch':
        thatch_roof(P, m, x, y, w * 0.9, w * 0.9, z + h + 0.03, 0.32, hip=0.5, over=0.08, layers=2, ragged=0.02)
    elif roof:
        pyramid_roof(P, m, x, y, z + h + 0.03, w * 0.9, w * 0.9, 0.35, mat=roof)


def lamp_post(P, m, x, y, z=0.0, h=0.55):
    P.append(tube('lamp_post', (x, y, z), (x, y, z + h), 0.018, 0.014, m['iron'], seg=6))
    P.append(block('lamp_arm', (0.12, 0.015, 0.015), (x + 0.05, y, z + h), m['iron'], bevel=0))
    P.append(block('lamp', (0.07, 0.07, 0.09), (x + 0.1, y, z + h - 0.06), m['ember'], bevel=0.01))
    P.append(pyramid_roof_obj(m, x + 0.1, y, z + h - 0.015, 0.09, 0.05))


def pyramid_roof_obj(m, x, y, z, s, h):
    pts = [(x + sx * s / 2, y + sy * s / 2, z) for sx in (-1, 1) for sy in (-1, 1)] + [(x, y, z + h)]
    return hull('lamp_cap', pts, m['iron'])


def statue(P, m, x, y, z=0.0, h=0.5, mat='limestone', plinth='sandstone'):
    """A simple robed figure on a plinth, holding a staff: reads as sculpture at RTS scale."""
    P.append(block('statue_plinth', (0.2, 0.2, 0.22), (x, y, z + 0.11), m[plinth], bevel=0.015))
    P.append(block('statue_cap', (0.24, 0.24, 0.04), (x, y, z + 0.24), m[plinth], bevel=0.01))
    b = z + 0.26
    P.append(tube('robe', (x, y, b), (x, y, b + h * 0.62), 0.08, 0.05, m[mat], seg=10))
    P.append(sphere('chest', 0.055, (x, y, b + h * 0.66), m[mat], seg=8, rings=6, scale=(1.1, 0.8, 1.0)))
    P.append(sphere('head', 0.04, (x, y, b + h * 0.82), m[mat], seg=8, rings=6))
    P.append(tube('staff', (x + 0.07, y + 0.02, b), (x + 0.07, y + 0.02, b + h * 0.95), 0.009, 0.009, m['bronze'], seg=5))


def patch(P, m, cx, cy, rx, ry, mat='earth', z=0.0, seg=16, wobble=0.12, th=0.03):
    """An irregular flat ground patch (trodden earth, cobbles, paving) just above the terrain."""
    bm = bmesh.new()
    top, bot = [], []
    for i in range(seg):
        a = i / seg * 2 * PI
        k = 1 + rnd(-wobble, wobble)
        px, py = cx + math.cos(a) * rx * k, cy + math.sin(a) * ry * k
        top.append(bm.verts.new((px, py, z + th)))
        bot.append(bm.verts.new((px * 1.0, py * 1.0, z - 0.04)))
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new([bot[i], bot[j], top[j], top[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    P.append(_obj('patch', bm, m[mat], axis=(1, 0, 0)))


def paving(P, m, cx, cy, w, d, mat='cobble', z=0.0, th=0.035, kerb=None):
    P.append(block('paving', (w, d, th + 0.04), (cx, cy, z + th / 2 - 0.02), m[mat], bevel=0, axis=(1, 0, 0)))
    if kerb:
        for sy in (-1, 1):
            P.append(block('kerb', (w + 0.06, 0.06, th + 0.03), (cx, cy + sy * d / 2, z + th / 2), m[kerb], bevel=0.008))
        for sx in (-1, 1):
            P.append(block('kerb', (0.06, d, th + 0.03), (cx + sx * w / 2, cy, z + th / 2), m[kerb], bevel=0.008))


def collision_box(name, w, d, h):
    """Simple collision proxy (not exported to the game, which uses its tile footprint)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((w, d, h)), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector((0, 0, h / 2)), verts=bm.verts)
    o = mesh_from_bmesh(name, bm, None)
    o.display_type = 'WIRE'
    o.hide_render = True
    return o


def cart(P, m, x, y, yaw=0.0, load='hay'):
    """A two-wheeled hand cart with a load of hay, sacks or logs."""
    objs = []
    objs.append(block('cart_bed', (0.5, 0.32, 0.04), (0, 0, 0.2), m['planks'], bevel=0, axis=(1, 0, 0)))
    for sy in (-1, 1):
        objs.append(block('cart_side', (0.5, 0.03, 0.1), (0, sy * 0.16, 0.26), m['planks'], bevel=0, axis=(1, 0, 0)))
        objs.append(tube('wheel', (0, sy * 0.2, 0.13), (0, sy * 0.24, 0.13), 0.13, 0.13, m['oak'], seg=12))
        objs.append(tube('tyre', (0, sy * 0.195, 0.13), (0, sy * 0.245, 0.13), 0.135, 0.135, m['iron'], seg=12, cap=False))
        objs.append(tube('shaft', (0.22, sy * 0.12, 0.2), (0.62, sy * 0.1, 0.03), 0.018, 0.015, m['oak'], seg=5))
    objs.append(tube('axle', (0, -0.25, 0.13), (0, 0.25, 0.13), 0.02, 0.02, m['oak'], seg=6))
    if load == 'hay':
        o = hull('load', [(sx * 0.24, sy * 0.15, 0.22) for sx in (-1, 1) for sy in (-1, 1)] +
                 [(sx * 0.2, sy * 0.1, 0.42) for sx in (-1, 1) for sy in (-1, 1)], m['thatch'], axis=(1, 0, 0))
        subdivide(o, 2)
        jitter(o, 0.015)
        grain_uv(o, axis=(1, 0, 0))
        objs.append(o)
    elif load == 'sacks':
        for i, (dx, dy) in enumerate(((-0.12, -0.06), (0.1, -0.05), (-0.02, 0.07), (0.15, 0.08))):
            sack(objs, m, dx, dy, 0.21, r=0.07)
    for o in objs:
        o.data.transform(Matrix.Translation((x, y, 0)) @ Matrix.Rotation(yaw, 4, 'Z'))
    P.extend(objs)


def haystack(P, m, x, y, r=0.32, h=0.5):
    """A domed rick of hay on a few stones."""
    o = tube('rick', (x, y, 0.0), (x, y, h * 0.55), r, r * 0.95, m['thatch'], seg=12)
    P.append(o)
    top = sphere('rick_top', r * 0.97, (x, y, h * 0.55), m['thatch'], seg=12, rings=6, scale=(1, 1, h * 0.9 / r))
    jitter(top, 0.015)
    grain_uv(top, axis=(0, 0, 1))
    P.append(top)
    P.append(tube('rick_pole', (x, y, h * 0.9), (x, y, h * 1.45), 0.015, 0.012, m['oak'], seg=5))
