"""Experimental pre-rendered sprite of the master barracks for the game (behind ?sprites=1).

For each relative view (225 deg: player 1's camera on an unrotated building, 45 deg: the opposite
corner) an orthographic camera along the game's exact view direction renders:
  <view>_color.webp  colour + alpha (Cycles, game-matched sun, ground shadows via a shadow catcher;
                     team cloth rendered neutral grey so the game can tint it)
  <view>_data.png    R,G = depth along the view direction relative to the building origin, 16 bit
                     across two channels (range +-DEPTH m); B = 0 outside the building, 127 building, 255 team cloth
meta.json: ortho size, resolution, depth range, pitch, views. The game rebuilds each pixel's world
position from the depth and writes a true gl_FragDepth, so units are occluded correctly at any zoom.
"""
import json
import math
import os

import bpy
import numpy as np
from mathutils import Vector

from . import render
from .run import make_master

OUT = os.path.join(render.ROOT, 'public', 'sprites', 'barracks_dark')
SIZE = 4.6        # metres covered by the image (square)
RES = 1024
DEPTH = 4.0       # depth range +- metres around the anchor


def _emission(name, color=None, node_fn=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    if color is not None:
        em.inputs['Color'].default_value = (*color, 1)
    if node_fn:
        node_fn(nt, em)
    nt.links.new(em.outputs[0], out.inputs['Surface'])
    return m


def _swap(objs, fn):
    saved = {o: [s.material for s in o.material_slots] for o in objs}
    for o in objs:
        m = fn(o)
        for s in o.material_slots:
            s.material = m
    return saved


def _restore(saved):
    for o, mats in saved.items():
        for s, m in zip(o.material_slots, mats):
            s.material = m


def render_views(views=(225, 45)):
    os.makedirs(OUT, exist_ok=True)
    objs, _ = make_master()
    sc = bpy.context.scene
    render.setup_cycles_lighting(samples=64, transparent=True)
    terrain = bpy.data.objects['terrain']
    team = bpy.data.materials.get('team_cloth')
    team_rgb = tuple(team.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value)[:3] if team else None
    meshes = [o for o in objs.values()]
    for yaw in views:
        fwd, right = render.game_axes(yaw)
        cam = render.setup_gameplay_camera((0, 0, 0), 30.0, yaw, render.PITCH, ortho_scale=SIZE, name='spritecam')
        sc.render.resolution_x = sc.render.resolution_y = RES
        F = (Vector((0, 0, 0)) - cam.location).normalized()
        # 1. colour, team cloth neutral
        sc.view_settings.view_transform = 'AgX'
        sc.render.film_transparent = True
        terrain.hide_render = False
        saved = _swap([objs['team_cloth']], lambda o: _neutral_team()) if 'team_cloth' in objs else {}
        sc.cycles.samples = 64
        sc.render.image_settings.file_format = 'PNG'
        sc.render.image_settings.color_mode = 'RGBA'
        path = os.path.join(OUT, f'{yaw}_color.png')
        render.render_preview(path)
        _restore(saved)
        # 2. mask: team cloth red, everything else of the building green, ground pieces hidden
        sc.view_settings.view_transform = 'Standard'
        sc.view_settings.look = 'None'
        terrain.hide_render = True
        hidden = [o for k, o in objs.items() if k in ('ground', 'path')]
        for o in hidden:
            o.hide_render = True
        red, green = _emission('m_team', (1, 0, 0)), _emission('m_bld', (0, 1, 0))
        saved = _swap(meshes, lambda o: red if o.name == 'hd_team_cloth' else green)
        sc.cycles.samples = 8
        sc.render.filter_size = 0.01
        mpath = os.path.join(OUT, f'{yaw}_mask_tmp.png')
        render.render_preview(mpath)
        # 3. depth: distance along the view direction, relative to the anchor, as emission (EXR)
        def depth_nodes(nt, em):
            geo = nt.nodes.new('ShaderNodeNewGeometry')
            dot = nt.nodes.new('ShaderNodeVectorMath')
            dot.operation = 'DOT_PRODUCT'
            dot.inputs[1].default_value = tuple(F)
            nt.links.new(geo.outputs['Position'], dot.inputs[0])
            mr = nt.nodes.new('ShaderNodeMapRange')
            mr.inputs['From Min'].default_value, mr.inputs['From Max'].default_value = -DEPTH, DEPTH
            mr.clamp = True
            nt.links.new(dot.outputs['Value'], mr.inputs['Value'])
            nt.links.new(mr.outputs['Result'], em.inputs['Color'])
        dm = _emission('m_depth', node_fn=depth_nodes)
        _restore(saved)
        saved = _swap(meshes, lambda o: dm)
        terrain.hide_render = False
        tsaved = _swap([terrain], lambda o: dm)
        sc.render.film_transparent = False
        sc.view_settings.view_transform = 'Raw' if 'Raw' in [e.identifier for e in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Standard'
        sc.render.image_settings.file_format = 'OPEN_EXR'
        sc.render.image_settings.color_depth = '32'
        dpath = os.path.join(OUT, f'{yaw}_depth_tmp.exr')
        render.render_preview(dpath)
        _restore(saved)
        _restore(tsaved)
        for o in hidden:
            o.hide_render = False
        sc.render.filter_size = 1.5
        sc.render.image_settings.file_format = 'PNG'
        sc.render.image_settings.color_depth = '8'
        sc.view_settings.view_transform = 'AgX'
        sc.view_settings.look = 'AgX - Medium High Contrast'
        _pack(yaw, mpath, dpath)
    meta = dict(size=SIZE, res=RES, depth=DEPTH, pitch=render.PITCH, views=list(views), anchor=[0, 0, 0])
    json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'), indent=1)


_NT = None


def _neutral_team():
    global _NT
    if _NT is None:
        _NT = bpy.data.materials.get('team_cloth').copy()
        _NT.name = 'team_neutral'
        for n in _NT.node_tree.nodes:
            if n.type == 'MIX':
                for i in (6, 7):
                    if not n.inputs[i].is_linked and np.allclose(tuple(n.inputs[i].default_value)[:3], (0.1, 0.2, 0.48), atol=1e-3):
                        n.inputs[i].default_value = (0.72, 0.72, 0.72, 1)
    return _NT


def _load(path):
    img = bpy.data.images.load(path)
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(img.size[1], img.size[0], 4)[::-1]   # top row first
    bpy.data.images.remove(img)
    return a


def _pack(yaw, mpath, dpath):
    from PIL import Image
    m = _load(mpath)
    d = _load(dpath)[..., 0]
    q = np.clip(np.round(d * 65535), 0, 65535).astype(np.uint32)
    # no alpha channel: browsers may drop the colour of fully transparent pixels on upload, and the
    # ground pixels need their depth. B = 0 outside, 127 building, 255 team cloth.
    cover = (np.maximum(m[..., 1], m[..., 0]) * (m[..., 3] > 0)) > 0.5
    out = np.zeros(m.shape[:2] + (3,), np.uint8)
    out[..., 0] = q >> 8
    out[..., 1] = q & 255
    out[..., 2] = np.where(cover, 127 + np.clip(m[..., 0] * 128, 0, 128), 0).astype(np.uint8)
    Image.fromarray(out, 'RGB').save(os.path.join(OUT, f'{yaw}_data.png'), optimize=True)
    c = Image.open(os.path.join(OUT, f'{yaw}_color.png'))
    c.save(os.path.join(OUT, f'{yaw}_color.webp'), quality=90, method=6)
    for p in (mpath, dpath, os.path.join(OUT, f'{yaw}_color.png')):
        os.remove(p)


if __name__ == '__main__':
    render_views()
