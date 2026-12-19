"""Render the title-screen backdrop from the game's own models.

    python titlescene.py [width height samples]     (default 1920 1080 64)

A castle on a rise above a village and fields at dusk, forest framing the left (where the menu
sits) and the right. Writes client/title.jpg (bundled by the title-screen CSS).
"""
import math
import os
import random
import shutil
import sys
import tempfile

import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(ROOT, 'public', 'models')
TEX = os.path.join(ROOT, 'public', 'textures')
W, H, SAMPLES = (int(a) for a in (sys.argv[1:4] if len(sys.argv) >= 4 else (1920, 1080, 64)))
TEAM = (0.62, 0.07, 0.06)  # a red banner reads best against the dusk sky
rnd = random.Random(7)
tmp = tempfile.mkdtemp()


def hill(x, y):
    """Ground height: a broad rise under the castle, a gentle roll elsewhere."""
    h = 2.6 * math.exp(-((x - 11) ** 2 + (y - 24) ** 2) / 70)
    h += 0.5 * math.sin(x * 0.17) * math.cos(y * 0.13) + 0.012 * max(0.0, y - 10) * 2.0
    return h


def tint(m):
    if not m.use_nodes or not m.name.startswith('team'):
        return
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    img = next((n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name != 'Non-Color'), None)
    lin = (*[c ** 2.2 for c in TEAM], 1)
    if img:
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1
        nt.links.new(img.outputs['Color'], mix.inputs[6]); mix.inputs[7].default_value = lin
        nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    elif bsdf:
        bsdf.inputs['Base Color'].default_value = lin


bpy.ops.wm.read_factory_settings(use_empty=True)
lib = bpy.data.collections.new('lib')


def load(name):
    """Import a model file into a hidden library; return its top-level objects by name."""
    src = os.path.join(tmp, name + '.gltf')
    shutil.copy(os.path.join(MODELS, name + '.json'), src)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=src)
    new = set(bpy.data.objects) - before
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        lib.objects.link(o)
    return {o.name.split('.')[0]: o for o in new if o.parent is None}


def place(root, x, y, rot=0.0, s=1.0, z=None):
    """Linked copy of a model (and its children) standing on the ground at x, y."""
    def copy(o, parent):
        c = o.copy()
        bpy.context.scene.collection.objects.link(c)
        c.parent = parent
        if parent is not None:
            c.matrix_parent_inverse = o.matrix_parent_inverse.copy()
        for ch in o.children:
            copy(ch, c)
        return c
    r = copy(root, None)
    r.location = (x, y, hill(x, y) if z is None else z)
    r.rotation_mode = 'XYZ'
    r.rotation_euler.z += rot
    r.scale = (s, s, s)
    return r


sc = bpy.context.scene
sc.collection.children.link(lib)
models = {}
for n in ['castle', 'house', 'mill', 'tower', 'farm', 'barracks', 'blacksmith', 'market', 'lumber_camp']:
    roots = list(load(n).values())  # the building plus its yard props, all top-level
    grp = bpy.data.objects.new(n + '_grp', None); lib.objects.link(grp)
    for o in roots:
        o.parent = grp
    models[n] = grp
trees = load('trees')
props = load('props')
for m in bpy.data.materials:
    tint(m)
lib.hide_render = True
lib.hide_viewport = True

# ---- ground: a rolling mesh with the game's grass texture ----
N, SZ = 180, 140.0
verts, faces = [], []
for j in range(N + 1):
    for i in range(N + 1):
        x, y = -SZ / 2 + SZ * i / N, -30 + SZ * j / N
        verts.append((x, y, hill(x, y)))
for j in range(N):
    for i in range(N):
        a = j * (N + 1) + i
        faces.append((a, a + 1, a + N + 2, a + N + 1))
me = bpy.data.meshes.new('ground'); me.from_pydata(verts, [], faces); me.update()
for p in me.polygons:
    p.use_smooth = True
ground = bpy.data.objects.new('ground', me); sc.collection.objects.link(ground)
gm = bpy.data.materials.new('grass'); gm.use_nodes = True
nt = gm.node_tree; bsdf = nt.nodes['Principled BSDF']
tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping')
mp.inputs['Scale'].default_value = (0.18, 0.18, 0.18)
im = nt.nodes.new('ShaderNodeTexImage'); im.image = bpy.data.images.load(os.path.join(TEX, 'grass.webp'))
nt.links.new(tc.outputs['Object'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], im.inputs['Vector'])
gmix = nt.nodes.new('ShaderNodeMix'); gmix.data_type = 'RGBA'; gmix.blend_type = 'MULTIPLY'; gmix.inputs['Factor'].default_value = 1
gmix.inputs[7].default_value = (0.85, 1.55, 0.42, 1)
nt.links.new(im.outputs['Color'], gmix.inputs[6]); nt.links.new(gmix.outputs[2], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.95
ground.data.materials.append(gm)

# ---- the castle on its rise, a watch tower, the village below ----
place(models['castle'], 11, 24, rot=0.35, s=1.6)
place(models['tower'], 3.5, 27, rot=0.2)
place(models['mill'], 19.5, 16, rot=-0.5)
village = [('house', 6.5, 13.5, 0.3), ('house', 9.2, 12.2, -0.2), ('house', 4.2, 16.2, 0.9), ('house', 13.8, 14.2, 0.1),
           ('house', 11.6, 16.8, 1.4), ('blacksmith', 15.8, 11.0, -0.3), ('market', 8.4, 17.6, 0.5), ('house', 17.6, 19.8, 0.6),
           ('barracks', 1.0, 20.5, 0.4), ('lumber_camp', -4.5, 13.5, 0.8), ('house', 2.0, 11.0, -0.6)]
for n, x, y, r in village:
    place(models[n], x, y, rot=r)
for x, y in [(16, 3.5), (21, 7.0), (11.5, 2.5)]:
    place(models['farm'], x, y, rot=0.15)
for n, x, y in [('cart_hay', 12.4, 9.0), ('hay', 17.6, 8.2), ('barrels', 7.6, 10.4), ('crates', 10.6, 14.6), ('logs', -3.0, 11.0),
                ('fence', 13.0, 6.9), ('sacks', 15.0, 13.0), ('flowers_a', 4.0, 4.0), ('flowers_c', 9.0, 1.5), ('rock_b', -1.0, 2.0)]:
    if n in props:
        place(props[n], x, y, rot=rnd.random() * 6.28)

# ---- forest: deep and dark on the left (behind the menu), a stand on the right ----
kinds = ['pine_a', 'pine_b', 'pine_c', 'oak_a', 'oak_b', 'birch_a']
def forest(x0, x1, y0, y1, n, mix):
    for _ in range(n):
        x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
        k = rnd.choices(kinds, weights=mix)[0]
        place(trees[k], x, y, rot=rnd.random() * 6.28, s=rnd.uniform(1.4, 2.3))
forest(-40, -9, -6, 46, 260, [5, 5, 4, 2, 2, 1])
forest(-9, -2, 28, 46, 40, [4, 4, 3, 2, 2, 1])
forest(25, 44, 14, 50, 110, [3, 3, 2, 3, 3, 2])
forest(-12, 30, 34, 60, 160, [4, 4, 4, 2, 2, 1])
forest(27, 40, -6, 12, 40, [2, 2, 2, 3, 3, 2])
# close framing trees: a dark wing on the left behind the menu, a few on the right edge
for x, y, k, sz in [(-9.5, -6.0, 'pine_b', 3.0), (-7.0, -3.0, 'pine_a', 2.8), (-11.5, -1.0, 'oak_b', 3.2), (-8.0, 1.5, 'pine_c', 2.6),
                    (-5.5, 4.0, 'oak_a', 2.4), (-12.0, 5.0, 'pine_a', 3.0), (19.0, -4.0, 'oak_a', 2.6), (21.5, -1.5, 'birch_a', 2.4)]:
    place(trees[k], x, y, rot=rnd.random() * 6.28, s=sz)

# ---- camera low in the fields, the castle on the right third ----
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam)
cam.location = (4.0, -15.0, 6.5)
cam.rotation_euler = (Vector((3.0, 20.0, 4.0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 30
cam.data.dof.use_dof = True; cam.data.dof.focus_distance = 36; cam.data.dof.aperture_fstop = 5.6
sc.camera = cam

# ---- dusk light: low warm sun behind and right, cool sky fill, a little haze ----
w = bpy.data.worlds.new('w'); w.use_nodes = True; sc.world = w
wn = w.node_tree
sky = wn.nodes.new('ShaderNodeTexSky')
for t in ('NISHITA', 'MULTIPLE_SCATTERING', 'SINGLE_SCATTERING'):
    try:
        sky.sky_type = t
        break
    except TypeError:
        continue
SUN_EL, SUN_AZ = math.radians(1.8), math.radians(70)  # low, behind the castle and a little to its right
sky.sun_elevation = SUN_EL
sky.sun_rotation = SUN_AZ
for attr, val in (('air_density', 1.6), ('aerosol_density', 3.0), ('dust_density', 3.0), ('ozone_density', 2.0)):
    if hasattr(sky, attr):
        setattr(sky, attr, val)
bg = wn.nodes['Background']; bg.inputs['Strength'].default_value = 0.45
wn.links.new(sky.outputs['Color'], bg.inputs['Color'])
# haze in a box round the scene (a world volume would swallow the sky)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 40, 8)); haze = bpy.context.object
haze.scale = (160, 150, 18)
hm = bpy.data.materials.new('haze'); hm.use_nodes = True
hn = hm.node_tree; hn.nodes.remove(hn.nodes['Principled BSDF'])
vol = hn.nodes.new('ShaderNodeVolumeScatter'); vol.inputs['Density'].default_value = 0.0028; vol.inputs['Anisotropy'].default_value = 0.6
vol.inputs['Color'].default_value = (1.0, 0.8, 0.6, 1)
hn.links.new(vol.outputs['Volume'], hn.nodes['Material Output'].inputs['Volume'])
haze.data.materials.append(hm)
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun)
sun.data.energy = 4.5; sun.data.color = (1.0, 0.66, 0.38); sun.data.angle = math.radians(2)
sv = Vector((math.cos(SUN_AZ), math.sin(SUN_AZ), math.tan(math.radians(14))))  # a touch higher than the sky's sun so roofs catch it
sun.rotation_euler = (-sv).to_track_quat('-Z', 'Y').to_euler()
fill = bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN')); sc.collection.objects.link(fill)
fill.data.energy = 0.6; fill.data.color = (0.55, 0.65, 1.0)
fill.rotation_euler = (Vector((0.3, 1.0, -0.8))).to_track_quat('-Z', 'Y').to_euler()

sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.cycles.volume_step_rate = 4
sc.render.resolution_x, sc.render.resolution_y = W, H
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Medium High Contrast'
sc.view_settings.exposure = 0.15
sc.render.image_settings.file_format = 'JPEG'
sc.render.image_settings.quality = 84
sc.render.filepath = os.environ.get('OUT') or os.path.join(ROOT, 'client', 'title.jpg')
bpy.ops.render.render(write_still=True)
shutil.rmtree(tmp)
