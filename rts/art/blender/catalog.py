"""Render a labelled catalogue sheet of a model library (one exported .json glTF).

    python art/blender/catalog.py public/models/props.json out.png [columns]

Each top-level object is laid out on a grid with its name underneath, lit by a low sun like the game.
"""
import math
import os
import shutil
import sys
import tempfile

import bpy
from mathutils import Vector

src, out = sys.argv[1], sys.argv[2]
cols = int(sys.argv[3]) if len(sys.argv) > 3 else 7
bpy.ops.wm.read_factory_settings(use_empty=True)
tmp = os.path.join(tempfile.mkdtemp(), 'lib.gltf')
shutil.copy(src, tmp)
bpy.ops.import_scene.gltf(filepath=tmp)

roots = [o for o in bpy.context.scene.objects if o.parent is None and o.type == 'MESH']
roots.sort(key=lambda o: (-round(o.location.y, 2), o.location.x))
cell = 1.5
for o in roots:
    # vertex colours drive the base colour (the importer leaves them unused)
    for m in o.data.materials:
        nt = m.node_tree
        bsdf = nt.nodes.get('Principled BSDF')
        attr = nt.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = o.data.color_attributes[0].name if o.data.color_attributes else 'Col'
        nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = 0.85
rows = math.ceil(len(roots) / cols)
for i, o in enumerate(roots):
    cx, cy = (i % cols) * cell, -(i // cols) * cell
    o.location = (cx, cy, 0)
    t = bpy.data.curves.new(f'label{i}', 'FONT')
    t.body = o.name
    t.size = 0.13
    t.align_x = 'CENTER'
    lab = bpy.data.objects.new(f'label{i}', t)
    lab.location = (cx, cy - 0.55, 0.002)
    bpy.context.collection.objects.link(lab)
    lm = bpy.data.materials.new('lab')
    lm.use_nodes = True
    lm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.02, 0.02, 0.015, 1)
    t.materials.append(lm)

w, h = (cols - 1) * cell, (rows - 1) * cell
ctr = Vector((w / 2, -h / 2, 0))
bpy.ops.mesh.primitive_plane_add(size=max(w, h) * 3 + 6, location=ctr)
g = bpy.context.object
gm = bpy.data.materials.new('ground')
gm.use_nodes = True
gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.3, 0.22, 1)
g.data.materials.append(gm)

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
bpy.context.collection.objects.link(cam)
cam.data.type = 'ORTHO'
cam.data.ortho_scale = max(w + cell, (h + cell) * 1.7) * 1.02
ang = math.radians(52)
cam.location = ctr + Vector((0, -math.cos(ang) * 30, math.sin(ang) * 30))
cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = cam
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.5
sun.data.angle = math.radians(4)
sun.rotation_euler = (math.radians(48), math.radians(0), math.radians(-35))
bpy.context.collection.objects.link(sun)
world = bpy.data.worlds.new('w')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.68, 0.8, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
bpy.context.scene.world = world
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.samples = 32
sc.cycles.device = 'CPU'
sc.render.resolution_x = 1600
sc.render.resolution_y = int(1600 * (h + cell) * 1.7 / (w + cell) * 0.6) if w else 900
sc.view_settings.view_transform = 'AgX'
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
