"""Preview the Town Centers through the game's own camera and light.

    python art/blender/tcpreview.py OUTDIR [age ...]

The camera matches client/render/scene.js: perspective, 38 degree vertical field of view,
0.95 rad above the horizon, looking from the left-front (yaw 225 degrees), at the default zoom
(26) and the closest zoom (12). The sun sits over the camera's left shoulder about 39 degrees up,
warm, with a cool sky fill, like the game. Writes for each age a close-up and a gameplay-zoom
image, and all four side by side.
"""
import math
import os
import shutil
import sys
import tempfile

import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS = os.path.join(ROOT, 'public', 'models')
out_dir = sys.argv[1]
ages = sys.argv[2:] or ['dark', 'feudal', 'castle', 'imperial']
TEAM = (0.18, 0.43, 0.88)
FOV = math.radians(38)
PITCH = 0.95
FWD = Vector((0.7071, -0.7071, 0))   # into the screen, on the ground
RIGHT = Vector((-0.7071, -0.7071, 0))


def scene_setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    w = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.72, 0.9, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sc.world = w
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    d = (-RIGHT * 0.72 - FWD * 0.62)
    d.z = 0
    d.normalize()
    d.z = math.tan(0.68)
    d.normalize()
    sun.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    sun.data.energy = 4.2
    sun.data.color = (1.0, 0.88, 0.69)
    sun.data.angle = math.radians(2.5)
    sc.collection.objects.link(sun)
    # grass ground with the game's own texture
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    g = bpy.context.object
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    nt = gm.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(ROOT, 'public', 'textures', 'grass.webp'))
    mapping = nt.nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (80 / 4.5, 80 / 4.5, 1)
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nt.links.new(tc.outputs['UV'], mapping.inputs['Vector'])
    nt.links.new(mapping.outputs['Vector'], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    nt.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1.0
    g.data.materials.append(gm)


def load(age, at):
    tmp = tempfile.mkdtemp()
    src = os.path.join(tmp, f'tc_{age}.gltf')
    shutil.copy(os.path.join(MODELS, (age if '_' in age else f'town_center_{age}') + '.json'), src)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=src)
    for o in set(bpy.data.objects) - before:
        if o.parent is None:
            o.location = Vector(at)
    for m in bpy.data.materials:
        if m.name.startswith('team') and not m.get('tinted'):
            m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*TEAM, 1)
            m['tinted'] = True


def camera(target, dist, res, name):
    sc = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    h, d = math.sin(PITCH) * dist, math.cos(PITCH) * dist
    t = Vector(target)
    cam.location = t - FWD * d + Vector((0, 0, h))
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle_y = FOV
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.filepath = os.path.join(out_dir, name)
    bpy.ops.render.render(write_still=True)


def crop(path, box):
    from PIL import Image
    im = Image.open(path)
    im.crop(box).save(path)


if __name__ == '__main__':
    os.makedirs(out_dir, exist_ok=True)
    scene_setup()
    for i, age in enumerate(ages):
        load(age, tuple(RIGHT * (i * 5.2)))
    # the game window is about 1280 x 800 at deviceScaleFactor 1
    for i, age in enumerate(ages):
        c = tuple(RIGHT * (i * 5.2) + Vector((0, 0, 1.0)))
        bpy.context.scene.render.use_border = True
        bpy.context.scene.render.use_crop_to_border = True
        bpy.context.scene.render.border_min_x, bpy.context.scene.render.border_max_x = 0.33, 0.67
        bpy.context.scene.render.border_min_y, bpy.context.scene.render.border_max_y = 0.1, 0.92
        camera(c, 12, (1280 * 2, 800 * 2), f'{age}_closeup.png')      # closest zoom, at 2x pixels
        bpy.context.scene.render.border_min_x, bpy.context.scene.render.border_max_x = 0.4, 0.6
        bpy.context.scene.render.border_min_y, bpy.context.scene.render.border_max_y = 0.3, 0.7
        camera(c, 26, (1280, 800), f'{age}_game.png')                   # default zoom, true size
    bpy.context.scene.render.use_border = False
    mid = tuple(RIGHT * ((len(ages) - 1) * 2.6) + Vector((0, 0, 1.0)))
    camera(mid, 26, (1280, 800), 'side_by_side_game.png')
    if '--big' in os.environ.get('TCP', ''):
        camera(mid, 26, (2560, 1600), 'side_by_side.png')
