"""Lighting, cameras and renders for the barracks master asset.

The gameplay camera matches client/render/scene.js exactly: perspective, 38 degree vertical
field of view, 0.95 rad above the horizon, yaw 225 degrees (looking from the front-left, -X +Y),
at the default zoom distance 26 (and the closest, 12). Player 2 looks from the opposite corner.
The sun matches the game's: over the camera's left shoulder, about 39 degrees up.
"""
import math
import os

import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
FOV = math.radians(38)
PITCH = 0.95


def view_axes(yaw_deg=225):
    """FWD: into the screen along the ground; RIGHT: screen right (Blender coords)."""
    # game: camera at (x + sin(yaw) d, h, z + cos(yaw) d) in three.js (x, y-up, z); Blender y = -three z
    yaw = math.radians(yaw_deg)
    off = Vector((math.sin(yaw), -math.cos(yaw), 0))   # camera offset direction from the target
    fwd = -off
    right = Vector((fwd.y, -fwd.x, 0)) * -1
    right = Vector((-fwd.y, fwd.x, 0)) if False else Vector((fwd.y * -1, fwd.x, 0)) * -1
    return fwd, Vector((-fwd.y, fwd.x, 0)) * -1


def setup_cycles_lighting(samples=96, yaw_deg=225, ground=True, transparent=False, sun_energy=4.7, exposure=0.0, sky='gradient', sky_strength=0.22):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transparent_max_bounces = 4
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.view_settings.exposure = exposure
    sc.render.film_transparent = transparent
    w = bpy.data.worlds.new('sky')
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    # a soft sky: blue overhead, paler at the horizon, as fill light (the sun gives the key)
    grad = nt.nodes.new('ShaderNodeTexGradient')
    grad.gradient_type = 'LINEAR'
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.5
    ramp.color_ramp.elements[0].color = (0.82, 0.8, 0.76, 1)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (0.42, 0.58, 0.88, 1)
    nt.links.new(sep.outputs['Z'], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 0.78
    sc.world = w
    fwd, right = game_axes(yaw_deg)
    if sky == 'physical':
        # physically based sky (multiple scattering) as the fill light; the sun lamp is the key
        sk = nt.nodes.new('ShaderNodeTexSky')
        sk.sky_type = 'MULTIPLE_SCATTERING'
        sk.sun_disc = False
        sk.sun_elevation = 0.68
        dd = (-right * 0.72 - fwd * 0.62)
        sk.sun_rotation = math.atan2(dd.x, dd.y)
        sk.air_density, sk.aerosol_density = 1.0, 1.2
        nt.links.new(sk.outputs['Color'], bg.inputs['Color'])
        bg.inputs['Strength'].default_value = sky_strength
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    d = (-right * 0.72 - fwd * 0.62)
    d.z = 0
    d.normalize()
    d.z = math.tan(0.68)
    d.normalize()
    sun.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    sun.data.energy = sun_energy
    sun.data.color = (1.0, 0.86, 0.66)
    sun.data.angle = math.radians(2.0)   # soft shadow edges
    sc.collection.objects.link(sun)
    if ground:
        bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.001))
        g = bpy.context.object
        g.name = 'terrain'
        gm = bpy.data.materials.new('terrain')
        gm.use_nodes = True
        gnt = gm.node_tree
        tex = gnt.nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(os.path.join(ROOT, 'public', 'textures', 'grass.webp'))
        mp = gnt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (60 / 4.5, 60 / 4.5, 1)
        tcn = gnt.nodes.new('ShaderNodeTexCoord')
        gnt.links.new(tcn.outputs['UV'], mp.inputs['Vector'])
        gnt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        gnt.links.new(tex.outputs['Color'], gnt.nodes['Principled BSDF'].inputs['Base Color'])
        gnt.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1.0
        g.data.materials.append(gm)
        if transparent:
            g.is_shadow_catcher = True
    return sun


def game_axes(yaw_deg=225):
    """Blender-space FWD (into the screen, on the ground) and RIGHT (screen right) for a game yaw.
    yaw 225 -> FWD (0.707, -0.707), the default view of player 1."""
    yaw = math.radians(yaw_deg)
    # three.js camera sits at target + (sin yaw, cos yaw) * d in (x, z); Blender y = -z
    cam_off = Vector((math.sin(yaw), -math.cos(yaw), 0))
    fwd = -cam_off
    right = Vector((fwd.y, -fwd.x, 0))
    return fwd, right


def setup_gameplay_camera(target=(0, 0, 0.9), dist=26.0, yaw_deg=225, pitch=PITCH, ortho_scale=None, name='cam'):
    sc = bpy.context.scene
    cam = bpy.data.objects.get(name) or bpy.data.objects.new(name, bpy.data.cameras.new(name))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    fwd, _ = game_axes(yaw_deg)
    h, d = math.sin(pitch) * dist, math.cos(pitch) * dist
    t = Vector(target)
    cam.location = t - fwd * d + Vector((0, 0, h))
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'VERTICAL'
    if ortho_scale:
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = ortho_scale
    else:
        cam.data.type = 'PERSP'
        cam.data.angle_y = FOV
    cam.data.clip_start = 0.1
    cam.data.clip_end = 200
    sc.camera = cam
    return cam


def frame_building(res, half_width_m=1.75, target=(0, 0, 0.8), dist=26.0, yaw_deg=225, pitch=PITCH):
    """Camera along the gameplay direction, zoomed so the building fills the frame: same view
    angle as the game (the perspective at this distance is close to orthographic)."""
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    cam = setup_gameplay_camera(target, dist, yaw_deg, pitch)
    # vertical fov that spans the building
    cam.data.angle_y = 2 * math.atan(half_width_m * (res[1] / res[0]) / dist) * 1.0
    return cam


def render_preview(path, res=None, samples=None):
    sc = bpy.context.scene
    if res:
        sc.render.resolution_x, sc.render.resolution_y = res
    if samples:
        sc.cycles.samples = samples
    sc.render.filepath = path
    sc.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)
    return path


def clay_override():
    m = bpy.data.materials.new('clay')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.62, 0.6, 0.57, 1)
    b.inputs['Roughness'].default_value = 0.8
    for o in bpy.context.scene.objects:
        if o.type == 'MESH' and o.name != 'terrain':
            o.data.materials.clear()
            o.data.materials.append(m)
