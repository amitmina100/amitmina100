"""High-detail master -> optimized runtime asset (bake_high_detail_to_low_detail, export_runtime_asset).

1. Build the master (chamfered geometry, every small detail, full Cycles materials).
2. Build the runtime mesh from the same seed with LOD 'runtime': plain boxes and fewer segments,
   the same layout piece for piece; tiny dressing (ivy, straw fibres, grass, pegs, spars) is not
   modelled but baked onto the surfaces under it.
3. Atlas-unwrap the runtime mesh and bake from the master, selected-to-active:
   base colour (the materials already darken crevices with AO), a tangent-space normal map
   (bevels, grain, cracks, the ivy), ambient occlusion (multiplied in) and roughness.
4. The ground patch gets its own colour texture whose alpha fades it into the terrain.
5. Team cloth stays a plain 'team_cloth' material for the game to recolour; the lit window keeps
   an emissive material.
6. Export public/models/barracks_dark.json (+ GLB, LODs and the .blend under art/models/barracks).
"""
import math
import os
import sys
import time

import bpy
import numpy as np

from . import core, render
from .generate_barracks import build
from .run import SHEETS, SUBSURF

ROOT = render.ROOT
SRC = os.path.join(ROOT, 'art', 'models', 'barracks')
NAME = 'barracks_dark'
DROP = ('ivy', 'straw', 'grass', 'weed', 'moss', 'pebble', 'peg', 'hazel')
GROUND = ('ground', 'path')
GROUND_HI = ('ground', 'path', 'grass', 'weed', 'moss', 'pebble')
OWN = ('team_cloth', 'interior_lit')   # keep their own materials, not baked into the atlas
ATLAS = int(os.environ.get('ATLAS', 2048))


def _sel(objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    if active:
        active.select_set(True)
        bpy.context.view_layer.objects.active = active


def _join(name, objs):
    _sel(objs, objs[0])
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    return ob


def _target_material(name, img):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree.nodes.new('ShaderNodeTexImage')
    t.image = img
    m.node_tree.nodes.active = t
    return m


def _bake(ob, img, kind, hi, extrusion, ray, samples=1, **kw):
    """Bake `kind` from the hi objects onto ob into img."""
    ob.data.materials.clear()
    ob.data.materials.append(_target_material('bake_' + img.name, img))
    sc = bpy.context.scene
    sc.cycles.samples = samples
    _sel(hi, ob)
    t0 = time.time()
    bpy.ops.object.bake(type=kind, use_selected_to_active=bool(hi), cage_extrusion=extrusion, max_ray_distance=ray, margin=6,
                        margin_type='EXTEND', **kw)
    print(f'  baked {kind} -> {img.name} {img.size[0]}px in {time.time() - t0:.0f}s')


def _img(name, size, data=False, alpha=False):
    img = bpy.data.images.new(name, size, size, alpha=alpha, float_buffer=False)
    if data:
        img.colorspace_settings.name = 'Non-Color'
    return img


def _px(img):
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def _set(img, arr):
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    img.update()


def build_pair():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    from .materials import assign
    core.set_lod('master')
    B, _ = build()
    hi = B.build(prefix='hi_')
    for mat, ob in hi.items():
        if mat not in SHEETS:
            core.recalc_normals(ob)
        if mat in SUBSURF:
            m = ob.modifiers.new('round', 'SUBSURF')
            m.levels = m.render_levels = 1
    assign(hi)
    core.set_lod('runtime')
    L, _ = build(drop=DROP)
    lo = L.build(prefix='lo_')
    core.set_lod('master')
    for mat, ob in lo.items():
        if mat not in SHEETS:
            core.recalc_normals(ob)
    print(f'master {B.tri_count()} tris, runtime {L.tri_count()} tris')
    return hi, lo


def bake_high_detail_to_low_detail(hi, lo):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    render.setup_cycles_lighting(samples=1, ground=False)   # world for AO / shader context
    main = _join('rt_main', [o for m, o in lo.items() if m not in OWN + GROUND])
    ground = _join('rt_ground', [o for m, o in lo.items() if m in GROUND])
    own = {m: lo[m] for m in OWN if m in lo}
    # atlas UVs: smart projection, islands scaled by area so texel density is even
    _sel([main], main)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0015, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.uv.pack_islands(margin=0.0015, rotate=True, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    # ground UVs: a straight top-down projection
    uv = ground.data.uv_layers.new(name='UVMap')
    co = np.array([v.co[:2] for v in ground.data.vertices])
    lo_, hi_ = co.min(0) - 0.01, co.max(0) + 0.01
    span = (hi_ - lo_).max()
    for poly in ground.data.polygons:
        for li in poly.loop_indices:
            p = co[ground.data.loops[li].vertex_index]
            uv.data[li].uv = ((p[0] - lo_[0]) / span, (p[1] - lo_[1]) / span)
    hi_main = [o for m, o in hi.items() if m not in GROUND_HI + ('team_cloth',)]
    hi_ground = [o for m, o in hi.items() if m in GROUND_HI]
    col = _img('barracks_color', ATLAS)
    nrm = _img('barracks_normal', ATLAS, data=True)
    ao = _img('barracks_ao', ATLAS, data=True)
    rgh = _img('barracks_rough', ATLAS // 2, data=True)
    _bake(main, col, 'DIFFUSE', hi_main, 0.03, 0.07, samples=4, pass_filter={'COLOR'})
    _bake(main, nrm, 'NORMAL', hi_main, 0.03, 0.07, samples=1, normal_space='TANGENT')
    _bake(main, ao, 'AO', hi_main, 0.03, 0.07, samples=24)
    _bake(main, rgh, 'ROUGHNESS', hi_main, 0.03, 0.07, samples=1)
    # fold the occlusion into the colour (three.js has no baked AO without a second UV set)
    c, a = _px(col), _px(ao)
    c[..., :3] *= (0.45 + 0.55 * a[..., :1])
    _set(col, c)
    gcol = _img('ground_color', 1024, alpha=True)
    _bake(ground, gcol, 'DIFFUSE', hi_ground, 0.14, 0.2, samples=4, pass_filter={'COLOR'})
    # ground alpha from the fade weight (with the same noise as the master shader)
    galpha = _img('ground_alpha', 1024, data=True)
    m = bpy.data.materials.new('alpha_src')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    at = nt.nodes.new('ShaderNodeAttribute')
    at.attribute_name = 'wear'
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 8.0
    nz.inputs['Detail'].default_value = 4.0
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    nt.links.new(geo.outputs['Position'], nz.inputs['Vector'])
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY_ADD'
    nt.links.new(nz.outputs['Fac'], mul.inputs[0])
    mul.inputs[1].default_value = 0.5
    nt.links.new(at.outputs['Fac'], mul.inputs[2])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value, mr.inputs['From Max'].default_value = 0.65, 1.2
    mr.inputs['To Min'].default_value, mr.inputs['To Max'].default_value = 1.0, 0.0
    nt.links.new(mul.outputs[0], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], em.inputs['Color'])
    nt.links.new(em.outputs[0], out.inputs['Surface'])
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = galpha
    nt.nodes.active = t
    ground.data.materials.clear()
    ground.data.materials.append(m)
    _sel([ground], ground)
    bpy.context.scene.cycles.samples = 1
    bpy.ops.object.bake(type='EMIT', margin=4)
    g, al = _px(gcol), _px(galpha)
    g[..., 3] = al[..., 0]
    _set(gcol, g)
    return main, ground, own, dict(color=col, normal=nrm, rough=rgh, ground=gcol)


def runtime_materials(main, ground, own, imgs):
    def mat(name):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        return m, m.node_tree, m.node_tree.nodes['Principled BSDF']
    m, nt, b = mat('barracks')
    tc = nt.nodes.new('ShaderNodeTexImage')
    tc.image = imgs['color']
    nt.links.new(tc.outputs['Color'], b.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = imgs['normal']
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    tr = nt.nodes.new('ShaderNodeTexImage')
    tr.image = imgs['rough']
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(tr.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], b.inputs['Roughness'])
    b.inputs['Metallic'].default_value = 0.0
    main.data.materials.clear()
    main.data.materials.append(m)
    gm, gnt, gb = mat('ground_patch')
    gt = gnt.nodes.new('ShaderNodeTexImage')
    gt.image = imgs['ground']
    gnt.links.new(gt.outputs['Color'], gb.inputs['Base Color'])
    gnt.links.new(gt.outputs['Alpha'], gb.inputs['Alpha'])
    gb.inputs['Roughness'].default_value = 0.95
    gm.surface_render_method = 'BLENDED' if hasattr(gm, 'surface_render_method') else None
    ground.data.materials.clear()
    ground.data.materials.append(gm)
    if 'team_cloth' in own:
        tm, tnt, tb = mat('team_cloth')
        tb.inputs['Base Color'].default_value = (0.8, 0.8, 0.8, 1)
        tb.inputs['Roughness'].default_value = 0.92
        own['team_cloth'].data.materials.clear()
        own['team_cloth'].data.materials.append(tm)
    if 'interior_lit' in own:
        lm, lnt, lb = mat('window_glow')
        lb.inputs['Base Color'].default_value = (0.03, 0.02, 0.012, 1)
        lb.inputs['Emission Color'].default_value = (1.0, 0.5, 0.18, 1)
        lb.inputs['Emission Strength'].default_value = 0.8
        own['interior_lit'].data.materials.clear()
        own['interior_lit'].data.materials.append(lm)


def export_runtime_asset(main, ground, own, hi):
    from kit import export
    for o in [main, ground, *own.values()]:
        o.data.shade_flat() if False else None
        o.data.polygons.foreach_set('use_smooth', [False] * len(o.data.polygons))
    parts = [main, ground, *own.values()]
    obj = _join(NAME, parts)
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    co = np.array([v.co[:] for v in obj.data.vertices])
    print(f'{NAME}: runtime {tris} triangles, extent {co.min(0).round(2)} .. {co.max(0).round(2)}')
    export(os.path.join(ROOT, 'public', 'models', NAME + '.glb'), selection=[obj])
    os.makedirs(SRC, exist_ok=True)
    glb = dict(export_format='GLB', export_image_format='WEBP', export_image_quality=85, export_apply=True, export_yup=True, use_selection=True)
    _sel([obj], obj)
    bpy.ops.export_scene.gltf(filepath=os.path.join(SRC, NAME + '.glb'), **glb)
    for lod, ratio in ((1, 0.45), (2, 0.15)):
        low = obj.copy()
        low.data = obj.data.copy()
        low.name = f'{NAME}_lod{lod}'
        bpy.context.collection.objects.link(low)
        mod = low.modifiers.new('decimate', 'DECIMATE')
        mod.ratio = ratio
        _sel([low], low)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        print(f'  lod{lod}: {sum(len(p.vertices) - 2 for p in low.data.polygons)} triangles')
        bpy.ops.export_scene.gltf(filepath=os.path.join(SRC, f'{NAME}_lod{lod}.glb'), **glb)
        bpy.data.objects.remove(low)
    for img in bpy.data.images:
        if img.name.startswith(('barracks_', 'ground_')):
            img.filepath_raw = os.path.join(SRC, 'textures', img.name + '.png')
            os.makedirs(os.path.dirname(img.filepath_raw), exist_ok=True)
            img.file_format = 'PNG'
            img.save()
    return obj, tris


if __name__ == '__main__':
    t0 = time.time()
    hi, lo = build_pair()
    main, ground, own, imgs = bake_high_detail_to_low_detail(hi, lo)
    runtime_materials(main, ground, own, imgs)
    obj, tris = export_runtime_asset(main, ground, own, hi)
    for o in hi.values():
        o.hide_render = True
        o.hide_set(True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SRC, NAME + '_runtime.blend'), compress=True)
    print(f'runtime done in {time.time() - t0:.0f}s')
