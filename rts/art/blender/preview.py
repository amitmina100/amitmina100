"""Render a quick preview of a .glb: python preview.py model.glb out.png [team_hex]"""
import math
import sys
import bpy
from mathutils import Vector

src, out = sys.argv[1], sys.argv[2]
team = sys.argv[3] if len(sys.argv) > 3 else '2f6fe0'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
rgb = tuple(int(team[i:i + 2], 16) / 255 for i in (0, 2, 4))
for m in bpy.data.materials:
    if m.name.startswith('team'):
        bsdf = m.node_tree.nodes.get('Principled BSDF')
        img = next((n for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name != 'Non-Color'), None)
        if img:
            mix = m.node_tree.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1
            m.node_tree.links.new(img.outputs['Color'], mix.inputs[6])
            mix.inputs[7].default_value = (*[c ** 2.2 for c in rgb], 1)
            m.node_tree.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
        else:
            bsdf.inputs['Base Color'].default_value = (*[c ** 2.2 for c in rgb], 1)
objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
lo = Vector((min(min((o.matrix_world @ Vector(c))[i] for c in o.bound_box) for o in objs) for i in range(3)))
hi = Vector((max(max((o.matrix_world @ Vector(c))[i] for c in o.bound_box) for o in objs) for i in range(3)))
ctr, size = (lo + hi) / 2, max(hi - lo)
# ground
bpy.ops.mesh.primitive_plane_add(size=size * 6, location=(ctr.x, ctr.y, lo.z if lo.z > -0.05 else 0))
g = bpy.context.object
gm = bpy.data.materials.new('ground'); gm.use_nodes = True
gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.16, 0.3, 0.08, 1)
g.data.materials.append(gm)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
bpy.context.collection.objects.link(cam)
d = size * 2.6
cam.location = ctr + Vector((d * 0.55, d * 0.75, d * 0.62))
cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 50
bpy.context.scene.camera = cam
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 4
sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(140))
bpy.context.collection.objects.link(sun)
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.65, 0.8, 1)
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
bpy.context.scene.world = w
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.samples = 24
sc.cycles.device = 'CPU'
sc.render.resolution_x, sc.render.resolution_y = 640, 480
sc.view_settings.view_transform = 'AgX'
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
