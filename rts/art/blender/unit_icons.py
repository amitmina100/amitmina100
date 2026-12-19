"""Unit portraits and unit-upgrade icons for the command panel, rendered from the game's own models.

    python unit_icons.py [unit ...]      (default: every unit in shared/defs.js)

public/icons/units/<unit>.png   the unit, framed head-to-thigh for people and whole for cavalry,
                                siege, ships and animals, on a soft warm backdrop
public/icons/up/<tech>.png      a unit-line upgrade: the new unit's portrait on a gold backdrop, with
                                a gold frame and an up-arrow badge, so it never reads as "train"
All 128x128 with transparency, team parts in the same neutral blue as the building icons.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from icons import ROOT, MODELS, SIZE, TEAM  # noqa: E402

OUT_U = os.path.join(ROOT, 'public', 'icons', 'units')
OUT_UP = os.path.join(ROOT, 'public', 'icons', 'up')
WHOLE = {'scout', 'knight', 'mangonel', 'ram', 'scorpion', 'war_elephant', 'elite_war_elephant', 'fishing_ship', 'sheep', 'boar', 'deer'}


def defs():
    """Unit names and the upgrade techs (tech -> unit it makes), read from shared/defs.js with node."""
    js = ("import('" + os.path.join(ROOT, 'shared', 'defs.js') + "').then(d => console.log(JSON.stringify({"
          "units: Object.keys(d.UNITS), up: Object.fromEntries(Object.entries(d.TECHS).filter(([k, v]) => v.upgrade)"
          ".map(([k, v]) => [k, v.upgrade[1]]))})))")
    return json.loads(subprocess.check_output(['node', '-e', js]))


def tint(m):
    """Multiply whatever feeds a team material's base colour (vertex colours here) by the team blue."""
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if not bsdf:
        return
    lin = (*[c ** 2.2 for c in TEAM], 1)
    sock = bsdf.inputs['Base Color']
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1
    if sock.links:
        nt.links.new(sock.links[0].from_socket, mix.inputs[6])
    else:
        mix.inputs[6].default_value = sock.default_value
    mix.inputs[7].default_value = lin
    nt.links.new(mix.outputs[2], sock)


# units that share another unit's model file (the HD elephant holds both variants)
FILE = {'elite_war_elephant': 'war_elephant'}


def tint_mask(m):
    """Runtime 'teamtex' materials: team = (1 - colour alpha) * 2, as in client/render/assets.js."""
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    sock = bsdf.inputs['Base Color'] if bsdf else None
    if not sock or not sock.links:
        return
    tex = sock.links[0].from_node
    if tex.type != 'TEX_IMAGE':
        return
    tex.image.alpha_mode = 'CHANNEL_PACKED'          # keep colour under low alpha
    for l in list(bsdf.inputs['Alpha'].links):
        nt.links.remove(l)
    bsdf.inputs['Alpha'].default_value = 1.0
    f = nt.nodes.new('ShaderNodeMath'); f.operation = 'MULTIPLY_ADD'
    nt.links.new(tex.outputs['Alpha'], f.inputs[0]); f.inputs[1].default_value = -2.0; f.inputs[2].default_value = 2.0
    f.use_clamp = True
    mul = nt.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1
    nt.links.new(tex.outputs['Color'], mul.inputs[6])
    mul.inputs[7].default_value = (*[(c ** 2.2) / 0.448 for c in TEAM], 1)
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'
    nt.links.new(f.outputs[0], mix.inputs['Factor'])
    nt.links.new(tex.outputs['Color'], mix.inputs[6])
    nt.links.new(mul.outputs[2], mix.inputs[7])
    nt.links.new(mix.outputs[2], sock)


def render(name, tmp, path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    src = os.path.join(tmp, name + '.gltf')
    shutil.copy(os.path.join(MODELS, FILE.get(name, name) + '.json'), src)
    bpy.ops.import_scene.gltf(filepath=src)
    sc = bpy.context.scene
    # hold the first frame of the idle pose if there is one
    for a in bpy.data.actions:
        if re.search('idle', a.name, re.I):
            for o in sc.objects:
                if o.type == 'ARMATURE':
                    o.animation_data_create().action = a
            break
    sc.frame_set(1)
    for m in bpy.data.materials:
        if m.name.startswith('teamtex') and m.use_nodes:
            tint_mask(m)
        elif m.name.startswith('team') and m.use_nodes:
            tint(m)
    # LOD sets: show LOD0 only, and the elite armour only on the elite unit
    for o in sc.objects:
        mm = re.match(r'(animal|std|elite)_lod(\d)', o.name)
        if mm and (mm.group(2) != '0' or (mm.group(1) == 'elite' and not name.startswith('elite'))):
            o.hide_render = True
    # only the unit itself: glTF bone display shapes come in as loose meshes
    for o in sc.objects:
        if o.type == 'MESH' and not o.material_slots:
            o.hide_render = True
    bpy.context.view_layer.update()
    objs = [o for o in sc.objects if o.type == 'MESH' and not o.hide_render]
    dg = bpy.context.evaluated_depsgraph_get()
    pts, body = [], []
    for o in objs:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        # vertices skinned to the weapon bone: a pike or halberd must not set the framing
        wg = {g.index for g in o.vertex_groups if g.name in ('weapon', 'offhand')}
        for v, v0 in zip(me.vertices, o.data.vertices):
            p = ev.matrix_world @ v.co
            pts.append(p)
            dom = max(v0.groups, key=lambda g: g.weight, default=None)
            if not (dom and dom.group in wg):
                body.append(p)
        ev.to_mesh_clear()
    if name not in WHOLE and len(body) > 50:
        pts = body
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    if name not in WHOLE:
        # people: head to mid-thigh reads far better at 50 px than a whole tiny figure
        # (framed on the body: a pike or halberd held high may run off the top)
        zs = sorted(p.z for p in pts)
        top = zs[int(len(zs) * 0.985)]
        cut = lo.z + (top - lo.z) * 0.38
        pts = [p for p in pts if cut <= p.z <= top + 0.04]
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    bpy.context.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    ctr = sum(pts, Vector()) / len(pts)
    # glTF +Z (the way units face) is Blender -Y: look from the front, a little to the side and above
    direction = Vector((0.5, -0.85, 0.32)).normalized()
    cam.location = ctr + direction * 30
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    xs, ys = zip(*[((inv @ p).x, (inv @ p).y) for p in pts])
    if name not in WHOLE:  # ignore the last few points of a long weapon sideways too
        xs, ys = sorted(xs), sorted(ys)
        k = int(len(xs) * 0.01)
        xs, ys = xs[k:len(xs) - k], ys[k:len(ys) - k]
    cam.data.ortho_scale = max(max(xs) - min(xs), max(ys) - min(ys)) * 1.08
    cam.data.shift_x = (max(xs) + min(xs)) / 2 / cam.data.ortho_scale
    cam.data.shift_y = (max(ys) + min(ys)) / 2 / cam.data.ortho_scale
    sc.camera = cam
    key = bpy.data.objects.new('key', bpy.data.lights.new('key', 'SUN'))
    key.data.energy = 4.5
    key.data.angle = 0.15
    key.rotation_euler = (0.9, 0.2, 0.5)
    rim = bpy.data.objects.new('rim', bpy.data.lights.new('rim', 'SUN'))
    rim.data.energy = 2.5
    rim.data.color = (1.0, 0.9, 0.75)
    rim.rotation_euler = (-1.1, 0.0, 2.6)  # from behind, to separate the figure from the panel
    for l in (key, rim):
        bpy.context.collection.objects.link(l)
    w = bpy.data.worlds.new('w'); w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.68, 0.8, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sc.world = w
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = SIZE * 2  # downsampled below for clean edges
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def compose(raw, out, upgrade=False):
    """Backdrop + portrait (+ gold frame and up-arrow badge for an upgrade)."""
    from PIL import Image, ImageDraw, ImageFilter
    S = SIZE * 2
    fig = Image.open(raw).convert('RGBA')
    bg = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)
    inner, outer = ((255, 214, 120), (150, 98, 22)) if upgrade else ((120, 104, 82), (46, 36, 24))
    for i in range(40, 0, -1):  # radial glow behind the figure
        t = i / 40
        c = tuple(int(outer[k] + (inner[k] - outer[k]) * (1 - t)) for k in range(3))
        r = int(S * 0.5 * t)
        d.ellipse((S / 2 - r * 1.1, S * 0.46 - r, S / 2 + r * 1.1, S * 0.46 + r), fill=c + (255,))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((4, 4, S - 5, S - 5), radius=22, fill=255)
    tile = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    tile.paste(bg, (0, 0), mask)
    # a soft dark outline round the figure so it stands off the backdrop
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sh.putalpha(fig.split()[3].filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(3)).point(lambda a: int(a * 0.7)))
    tile = Image.alpha_composite(tile, sh)
    tile = Image.alpha_composite(tile, fig)
    d = ImageDraw.Draw(tile)
    if upgrade:
        d.rounded_rectangle((4, 4, S - 5, S - 5), radius=22, outline=(255, 205, 80, 255), width=10)
        # up-arrow badge, top right
        cx, cy, r = S - 50, 50, 40
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(40, 110, 40, 255), outline=(255, 225, 120, 255), width=6)
        d.polygon([(cx, cy - 26), (cx + 24, cy + 2), (cx + 10, cy + 2), (cx + 10, cy + 24), (cx - 10, cy + 24), (cx - 10, cy + 2), (cx - 24, cy + 2)], fill=(255, 240, 170, 255))
    else:
        d.rounded_rectangle((4, 4, S - 5, S - 5), radius=22, outline=(120, 96, 58, 255), width=4)
    tile.resize((SIZE, SIZE), Image.LANCZOS).save(out, optimize=True)


if __name__ == '__main__':
    os.makedirs(OUT_U, exist_ok=True)
    os.makedirs(OUT_UP, exist_ok=True)
    d = defs()
    names = [a for a in sys.argv[sys.argv.index('--') + 1:]] if '--' in sys.argv else []
    names = names or d['units']
    tmp = tempfile.mkdtemp()
    for n in names:
        if not os.path.exists(os.path.join(MODELS, FILE.get(n, n) + '.json')):
            print('no model for', n)
            continue
        raw = os.path.join(tmp, n + '_raw.png')
        render(n, tmp, raw)
        compose(raw, os.path.join(OUT_U, n + '.png'))
        for tech, unit in d['up'].items():
            if unit == n:
                compose(raw, os.path.join(OUT_UP, tech + '.png'), upgrade=True)
    shutil.rmtree(tmp)
