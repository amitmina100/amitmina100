"""Render the build-menu icons from the game's own building models.

    python icons.py [name ...]      (default: every building on the build page)

Each public/models/<name>.json (glTF) is rendered on a transparent background from the
game's three-quarter view, team parts in a neutral blue, and written to
public/icons/<name>.png at 128x128.
"""
import math
import os
import shutil
import sys
import tempfile

import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(ROOT, 'public', 'models')
OUT = os.path.join(ROOT, 'public', 'icons')
NAMES = ['house', 'mill', 'lumber_camp', 'mining_camp', 'farm', 'dock', 'blacksmith', 'market', 'university',
         'town_center', 'barracks', 'archery_range', 'stable', 'siege_workshop', 'monastery', 'tower', 'castle',
         'outpost', 'palisade_wall', 'palisade_gate']
TEAM = (0.18, 0.44, 0.88)
SIZE = 128


FILE = {'town_center': 'town_center_castle'}  # buildings with one model per age


def tint_team(m):
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if not bsdf:
        return
    img = next((n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name != 'Non-Color'), None)
    lin = (*[c ** 2.2 for c in TEAM], 1)
    if img:
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1
        nt.links.new(img.outputs['Color'], mix.inputs[6])
        mix.inputs[7].default_value = lin
        nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = lin


def render(name, tmp):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    src = os.path.join(tmp, name + '.gltf')
    shutil.copy(os.path.join(MODELS, FILE.get(name, name) + '.json'), src)
    bpy.ops.import_scene.gltf(filepath=src)
    for m in bpy.data.materials:
        if m.name.startswith('team') and m.use_nodes:
            tint_team(m)
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    ctr = (lo + hi) / 2
    # camera from the game's three-quarter view, orthographic, framed on the model
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    bpy.context.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    direction = Vector((0.62, -0.62, 0.72)).normalized()
    cam.location = ctr + direction * 40
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    xs, ys = zip(*[((inv @ p).x, (inv @ p).y) for p in pts])
    cam.data.ortho_scale = max(max(xs) - min(xs), max(ys) - min(ys)) * 1.06
    cam.data.shift_x = (max(xs) + min(xs)) / 2 / cam.data.ortho_scale
    cam.data.shift_y = (max(ys) + min(ys)) / 2 / cam.data.ortho_scale
    bpy.context.scene.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.2
    sun.data.angle = math.radians(8)
    sun.rotation_euler = (math.radians(48), 0, math.radians(30))
    bpy.context.collection.objects.link(sun)
    w = bpy.data.worlds.new('w'); w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.7, 0.85, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.85
    bpy.context.scene.world = w
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = SIZE
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp()
    for n in (sys.argv[1:] or NAMES):
        render(n, tmp)
    shutil.rmtree(tmp)
