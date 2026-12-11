"""Inspection and beauty renders for the elephant master (Cycles).

Views: front, side, rear, three-quarter, top, the gameplay camera (matches client/render/scene.js:
perspective 38 degree vertical field of view, 0.95 rad above the horizon, yaw 225 degrees) and
eight directions at 45 degree steps. Clay and material modes."""
import math
import os

import bpy
from mathutils import Vector

from barracks_hd import render as R

OUT = os.environ.get('ELE_OUT', '/tmp/claude-0/s/649348988006/scratchpad/ele')
CENTER = Vector((0, -0.15, 0.78))


def studio(transparent=False, samples=48, ground=True, sun_energy=4.2):
    sc = bpy.context.scene
    R.setup_cycles_lighting(samples=samples, ground=False, transparent=transparent, sun_energy=sun_energy, sky='gradient', exposure=-0.6)
    sc.cycles.use_denoising = True
    try:
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    if ground:
        bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
        g = bpy.context.object
        g.name = 'floor'
        m = bpy.data.materials.new('floor')
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (0.36, 0.33, 0.29, 1)   # dusty earth: warm ground bounce
        b.inputs['Roughness'].default_value = 1.0
        g.data.materials.append(m)
        if transparent:
            g.is_shadow_catcher = True
    return sc


def camera(name, direction, dist=6.0, fov_deg=18, target=CENTER, ortho=None):
    sc = bpy.context.scene
    cam = bpy.data.objects.get(name) or bpy.data.objects.new(name, bpy.data.cameras.new(name))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    d = Vector(direction).normalized()
    cam.location = Vector(target) + d * dist
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'VERTICAL'
    if ortho:
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = ortho
    else:
        cam.data.type = 'PERSP'
        cam.data.angle_y = math.radians(fov_deg)
    sc.camera = cam
    return cam


VIEWS = {
    'side': ((1, 0, 0.08), 2.4),
    'front': ((0, -1, 0.1), 2.1),
    'rear': ((0, 1, 0.1), 2.1),
    'threeq': ((0.75, -0.9, 0.42), 2.5),
    'top': ((0.001, 0, 1), 2.6),
    'head': ((0.55, -1.0, 0.25), 0.9),
    'eye': ((1.0, -0.35, 0.1), 0.32),
    'tip': ((0.7, -1.0, 0.15), 0.34),
    'foot': ((0.6, -1.0, 0.25), 0.55),
    # equipped: taller framing for the howdah crew
    'gside': ((1, 0, 0.08), 2.9),
    'gfront': ((0, -1, 0.1), 2.8),
    'grear': ((0, 1, 0.12), 2.8),
    'gthreeq': ((0.75, -0.9, 0.42), 3.0),
    'riders': ((0.8, -0.9, 0.3), 1.25),
    'cloth': ((1, -0.25, 0.2), 1.1),
}
TARGETS = {'gside': (0, -0.12, 1.2), 'gfront': (0, -0.12, 1.2), 'grear': (0, -0.12, 1.2), 'gthreeq': (0, -0.12, 1.15),
           'riders': (0, -0.25, 1.85), 'cloth': (0.3, 0.02, 1.05),
           'head': (0.05, -0.85, 1.12), 'eye': (0.15, -0.86, 1.2), 'tip': (0.01, -1.04, 0.2), 'foot': (0.2, -0.34, 0.15)}


def render_view(view, path, res=1024, samples=None, target=None):
    sc = bpy.context.scene
    sc.render.resolution_x = sc.render.resolution_y = res
    if view == 'game':
        R.setup_gameplay_camera(target=(0, -0.15, 0.7), dist=26.0, yaw_deg=225)
        cam = sc.camera
        cam.data.angle_y = 2 * math.atan(1.35 / 26.0)
    elif view.startswith('dir'):
        yaw = 225 + 45 * int(view[3:])
        R.setup_gameplay_camera(target=(0, -0.15, 0.95), dist=26.0, yaw_deg=yaw)
        sc.camera.data.angle_y = 2 * math.atan(1.7 / 26.0)       # tall enough for the elite canopy
    else:
        d, scale = VIEWS[view]
        camera('cam_' + view, d, ortho=scale, target=target or Vector(TARGETS.get(view, CENTER)))
    if samples:
        sc.cycles.samples = samples
    sc.render.filepath = path
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA' if sc.render.film_transparent else 'RGB'
    bpy.ops.render.render(write_still=True)
    return path


def clay(objs, color=(0.6, 0.58, 0.55)):
    m = bpy.data.materials.get('clay') or bpy.data.materials.new('clay')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = 0.75
    for o in objs:
        if o.type == 'MESH':
            o.data.materials.clear()
            o.data.materials.append(m)


def contact_sheet(paths, out, cols=3, cell=512, labels=None):
    from PIL import Image, ImageDraw
    ims = [Image.open(p).convert('RGB').resize((cell, cell)) for p in paths]
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell, rows * cell), (30, 30, 30))
    dr = ImageDraw.Draw(sheet)
    for i, im in enumerate(ims):
        x, y = (i % cols) * cell, (i // cols) * cell
        sheet.paste(im, (x, y))
        if labels:
            dr.text((x + 8, y + 6), labels[i], fill=(255, 255, 255))
    sheet.save(out)
    return out
