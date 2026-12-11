"""Runtime War Elephant: low-poly meshes baked from the master, rigged, animated, exported.

  python -m elephant_hd.runtime            (from art/blender, with the bpy interpreter)

1. Build the high-detail master (animal + standard gear + riders + elite armour) in this session.
2. Low-poly copies of every part, decimated to a per-part triangle budget; rivets, studs, thin lashings
   and lacing exist only in the master and reach the runtime through the baked textures.
3. Rig: one skeleton (rig.py); per-part skin weights; the parts are joined into three skinned meshes:
   animal (shared), gear_std (standard kit and crew), gear_elite (the elite additions, worn on top).
4. Each group gets its own atlas, baked from the master: colour (team areas neutral), normal,
   roughness, metal, ambient occlusion (multiplied into colour) and a team mask in the colour alpha.
   The mask is the difference between two colour bakes with the team colour grey and red, so gold
   embroidery on team cloth stays gold.
5. 14 clips (anim.py) baked to FK; LOD1 and LOD2 by decimation (same skeleton and weights).
6. Export public/models/war_elephant.json (one file: both variants share skeleton, body, clips) and,
   under art/models/elephant, the GLB, LOD GLBs, 2048 textures and the runtime .blend.
"""
import math
import os
import sys
import time

import bpy
import numpy as np

from . import anatomy, anim, elite, materials, rig, studio
from .gear import HOWDAH

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
SRC = os.path.join(ROOT, 'art', 'models', 'elephant')
TEX = int(os.environ.get('TEX', 2048))
EXPORT_TEX = int(os.environ.get('EXPORT_TEX', 1024))

ELITE_PREFIX = ('chamfron', 'plume', 'cheek_', 'mail_', 'lamellar', 'canopy_', 'banner_')
BAKE_ONLY = ('studs', 'rivets', 'lamellar_lacing', 'chamfron_ridge', 'bell_cord', 'xlash', 'lash_', 'bowstring',
             'fletch_q', 'arrow_q', 'lamellar')          # 'lamellar' itself is replaced by lamellar_lo
BUDGET = {'elephant_body': 11000, 'mahout': 1000, 'archer': 1000, 'spearman': 1000, 'ear_L': 700, 'ear_R': 700,
          'saddle_cloth': 1300, 'pad': 500, 'tassels': 700, 'plume': 400, 'chamfron': 700, 'canopy_roof': 500,
          'tail_tuft': 300, 'turban': 160, 'tusk_L': 220, 'tusk_R': 220, 'chamfron_rim': 260}


def group_of(name):
    if name.startswith(('elephant_body', 'ear_', 'eye_', 'nail_', 'tail_tuft')) or name in ('tusk_L', 'tusk_R'):
        return 'animal'
    if name.startswith(ELITE_PREFIX) or ('_band' in name and name.startswith('tusk')) or name.endswith('_blade') and name.startswith('tusk'):
        return 'elite'
    return 'std'


def bone_of(name):
    """Rigid bone for a part (None: weights are computed another way)."""
    rules = [
        (('tusk', 'eye_', 'chamfron', 'cheek_', 'mail_', 'plume_holder'), 'head'),
        (('plume',), 'plume'),
        (('lamellar',), 'spine'),
        (('howdah', 'shield', 'canopy_'), 'howdah'),
        (('banner_1', 'banner_pole_1', 'banner_tip_1'), 'banner.L'),
        (('banner_-1', 'banner_pole_-1', 'banner_tip_-1'), 'banner.R'),
        (('turban', 'mahout_eyes'), 'mahout'),
        (('ankus',), 'mahout_arm'),
        (('bow', 'arrow', 'quiver', 'helmet_a', 'archer'), 'archer'),
        (('spear_',), 'spear_arm'),
        (('helmet_s', 'spearman_eyes'), 'spearman'),
        (('tail_tuft',), 'tail_06'),
    ]
    for pre, b in rules:
        if name.startswith(pre):
            return b
    return None


SKIN_FROM_BODY = ('saddle_cloth', 'pad', 'tassels', 'girth', 'chest_band', 'crupper', 'neck_rope', 'bell', 'nail_')


# --------------------------------------------------------------------------- helpers
def sel(objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def lowpoly(ob):
    """A decimated, modifier-applied copy of a master part."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    lo = bpy.data.objects.new(ob.name + '_lo', me)
    lo.matrix_world = ob.matrix_world.copy()
    bpy.context.collection.objects.link(lo)
    sel([lo])
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    t = tris(lo)
    target = BUDGET.get(ob.name, max(24, int(t * 0.24)))
    if t > target * 1.05:
        m = lo.modifiers.new('dec', 'DECIMATE')
        m.ratio = max(0.004, target / t)
        bpy.ops.object.modifier_apply(modifier=m.name)
    lo['src'] = ob.name
    for k in ('joints',):
        if k in ob:
            lo[k] = ob[k]
    return lo


def recolor_team(old, new):
    """Swap the team colour in every team material (sockets equal to old * k become new * k)."""
    old, new = np.array(old), np.array(new)
    for m in bpy.data.materials:
        if not m.name.startswith('team') or m.name.startswith('teamtex') or not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            for s in n.inputs:
                v = getattr(s, 'default_value', None)
                try:
                    if v is None or len(v) != 4:
                        continue
                except TypeError:
                    continue
                rgb = np.array(v[:3])
                if np.all(old > 1e-4):
                    k = rgb / old
                    if np.ptp(k) < 0.02 and k.mean() > 0.2:
                        s.default_value = (*(new * k.mean()), 1)


# --------------------------------------------------------------------------- baking
def _image(name, size, alpha=False, data=False):
    img = bpy.data.images.get(name) or bpy.data.images.new(name, size, size, alpha=alpha, float_buffer=False)
    if data:
        img.colorspace_settings.name = 'Non-Color'
    return img


def _px(img):
    a = np.zeros(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def _set(img, arr):
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    img.update()


def _fill(arr, cov):
    """Every texel outside the baked islands takes its nearest baked neighbour, so mipmaps and
    filtering never pull the black background across a UV seam."""
    from scipy import ndimage
    if cov.all() or not cov.any():
        return arr
    idx = ndimage.distance_transform_edt(~cov, return_distances=False, return_indices=True)
    return arr[idx[0], idx[1]]


def fill_group(imgs, cov=None):
    C = _px(imgs['color'])
    if cov is None:
        cov = C[..., :3].sum(-1) > 1e-4
    for k in ('color', 'normal', 'orm'):
        _set(imgs[k], _fill(_px(imgs[k]), cov))


def bake_group(lo, his, name, size, team):
    """Bake his -> lo into images; returns dict of images (colour with team alpha, normal, orm)."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    bk = sc.render.bake
    bk.use_selected_to_active = True
    bk.cage_extrusion = 0.012
    bk.max_ray_distance = 0.08
    bk.margin = 8
    mat = bpy.data.materials.new(name + '_bake')
    mat.use_nodes = True
    lo.data.materials.clear()
    lo.data.materials.append(mat)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = node
    out = {}

    def bake(kind, img, samples=1, **kw):
        node.image = img
        sc.cycles.samples = samples
        sel(his + [lo], lo)
        t = time.time()
        bpy.ops.object.bake(type=kind, **kw)
        print(f'  bake {name} {kind} {time.time() - t:.0f}s', flush=True)

    grey, red = (0.7, 0.7, 0.7), materials.TEAM_PREVIEW
    if team:
        recolor_team(red, grey)
    col = _image(f'{name}_color', size, alpha=True)
    bake('DIFFUSE', col, pass_filter={'COLOR'})
    C = _px(col)
    cov = C[..., :3].sum(-1) > 1e-4                         # texels a ray actually hit
    mask = np.zeros(C.shape[:2], np.float32)
    if team:
        recolor_team(grey, red)
        tmp = _image(f'{name}_red', size)
        bake('DIFFUSE', tmp, pass_filter={'COLOR'})
        Rr = _px(tmp)
        mask = np.clip(1 - (Rr[..., 1] + 1e-3) / (C[..., 1] + 1e-3), 0, 1)
        mask = np.clip((mask - 0.15) / 0.6, 0, 1)
        bpy.data.images.remove(tmp)
    nrm = _image(f'{name}_normal', size, data=True)
    bake('NORMAL', nrm, normal_space='TANGENT')
    rough = _image(f'{name}_rough', size, data=True)
    bake('ROUGHNESS', rough)
    ao = _image(f'{name}_ao', size, data=True)
    bake('AO', ao, samples=12)
    # metal: emission swap, metal materials glow white
    saved = {}
    white = bpy.data.materials.new('bake_metal_on')
    white.use_nodes = True
    w = white.node_tree.nodes['Principled BSDF']
    w.inputs['Emission Color'].default_value = (1, 1, 1, 1)
    w.inputs['Emission Strength'].default_value = 1.0
    black = bpy.data.materials.new('bake_metal_off')
    metal_names = ('steel', 'gold', 'brass', 'bronze', 'mail', 'gold_thread', 'steel_engraved', 'steel_plate')
    for h in his:
        saved[h.name] = [s.material for s in h.material_slots]
        for s in h.material_slots:
            s.material = white if (s.material and s.material.name in metal_names) else black
    met = _image(f'{name}_metal', size, data=True)
    bake('EMIT', met)
    for h in his:
        for s, m in zip(h.material_slots, saved[h.name]):
            s.material = m
    A = _px(ao)[..., 0]
    C[..., :3] *= (0.5 + 0.5 * A)[..., None]
    # alpha = 1 - mask/2: lossy WEBP throws away the colour of fully transparent texels, so
    # the mask never reaches alpha 0 (the shader reads team = (1 - a) * 2)
    C[..., 3] = 1 - 0.5 * mask
    _set(col, C)
    O = np.ones_like(C)
    O[..., 1] = _px(rough)[..., 0]
    O[..., 2] = _px(met)[..., 0]
    orm = _image(f'{name}_orm', size, data=True)
    _set(orm, O)
    for im in (rough, met, ao):
        bpy.data.images.remove(im)
    bpy.data.materials.remove(mat)
    out = dict(color=col, normal=nrm, orm=orm)
    fill_group(out, cov)
    return out


def runtime_material(name, imgs):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexImage')
    tc.image = imgs['color']
    nt.links.new(tc.outputs['Color'], b.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = imgs['normal']
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    to = nt.nodes.new('ShaderNodeTexImage')
    to.image = imgs['orm']
    sp = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(to.outputs['Color'], sp.inputs['Color'])
    nt.links.new(sp.outputs['Green'], b.inputs['Roughness'])
    nt.links.new(sp.outputs['Blue'], b.inputs['Metallic'])
    return m


# --------------------------------------------------------------------------- skinning
def skin_part(lo, arm, body_lo):
    src = lo['src']
    b = bone_of(src)
    if src.startswith('ear_'):
        rig.ear_weights(lo, src[-1])
    elif src.startswith(SKIN_FROM_BODY):
        rig.transfer(lo, body_lo)
    elif src == 'mahout':
        rig.region_split(lo, lo['joints'], 'mahout_arm', 'mahout')
    elif src == 'spearman':
        rig.region_split(lo, lo['joints'], 'spear_arm', 'spearman')
    elif b:
        rig.rigid(lo, b)
    else:
        rig.rigid(lo, 'spine')
    lo.parent = arm
    mod = lo.modifiers.new('rig', 'ARMATURE')
    mod.object = arm


def join(name, objs):
    sel(objs, objs[0])
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    ob.data.name = name
    return ob


def uv_unwrap(ob):
    sel([ob], ob)
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])
    ob.data.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')


def lod(ob, ratio, suffix):
    c = ob.copy()
    c.data = ob.data.copy()
    c.name = ob.name.replace('lod0', suffix)
    bpy.context.collection.objects.link(c)
    sel([c], c)
    m = c.modifiers.new('dec', 'DECIMATE')
    m.ratio = ratio
    bpy.ops.object.modifier_move_to_index(modifier=m.name, index=0)
    bpy.ops.object.modifier_apply(modifier=m.name)
    return c


# --------------------------------------------------------------------------- main
def build():
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    parts = anatomy.build_animal()
    materials.assign(parts)
    M = materials.gear_mats()
    kit = elite.build_elite(parts, M, gilt=False)
    floor = kit['floor']
    print(f'master built {time.time() - t0:.0f}s', flush=True)
    his = [o for o in bpy.context.scene.objects if o.type == 'MESH' and not o.get('lo_only')]
    arm = rig.build_armature(floor=floor, mahout_base=tuple(bpy.data.objects['mahout']['joints']['pelvis']))
    # low-poly parts
    groups = {'animal': [], 'std': [], 'elite': []}
    hi_groups = {'animal': [], 'std': [], 'elite': []}
    for o in his:
        g = group_of(o.name)
        hi_groups[g].append(o)
        if any(k in o.name for k in BAKE_ONLY) and o.name != 'lamellar_lo':
            continue
        groups[g].append(lowpoly(o))
    lam = bpy.data.objects['lamellar_lo']
    lam_lo = lowpoly(lam)
    lam_lo['src'] = 'lamellar_lo'
    groups['elite'].append(lam_lo)
    body_lo = next(o for o in groups['animal'] if o['src'] == 'elephant_body')
    ok = rig.heat_weights(body_lo, arm)
    print('heat weights', 'ok' if ok else 'FAILED: distance weights instead', flush=True)
    if not ok:
        rig.chain_weights(body_lo, rig.animal_bones(arm), arm, falloff=0.12)
    body_lo.modifiers.clear()
    for g, objs in groups.items():
        for lo in objs:
            if lo is not body_lo:
                skin_part(lo, arm, body_lo)
    body_lo.parent = arm
    body_lo.modifiers.new('rig', 'ARMATURE').object = arm
    print({g: sum(tris(o) for o in objs) for g, objs in groups.items()}, flush=True)
    meshes = {}
    for g, objs in groups.items():
        ob = join(f'{g}_lod0', objs)
        uv_unwrap(ob)
        meshes[g] = ob
    # bake each group from its own master parts (hide the other runtime meshes from rays)
    for o in meshes.values():
        o.hide_render = True
    imgs = {}
    for g, ob in meshes.items():
        ob.hide_render = False
        mods = [m for m in ob.modifiers]
        for m in mods:
            m.show_render = False
        size = TEX if g != 'elite' else TEX // 2
        imgs[g] = bake_group(ob, hi_groups[g], g, size, team=(g != 'animal'))
        for m in mods:
            m.show_render = True
        ob.hide_render = True
        ob.data.materials.clear()
        ob.data.materials.append(runtime_material('elephant_skin_rt' if g == 'animal' else f'teamtex_{g}', imgs[g]))
    print(f'baked {time.time() - t0:.0f}s', flush=True)
    # animation
    anim.author(arm)
    anim.strip_controls(arm)
    print(f'animated {time.time() - t0:.0f}s', flush=True)
    # LODs
    lods = {}
    for g, ob in meshes.items():
        lods[g] = [ob, lod(ob, 0.38, 'lod1'), lod(ob, 0.12, 'lod2')]
        print(g, [tris(o) for o in lods[g]], flush=True)
    return dict(arm=arm, meshes=meshes, lods=lods, imgs=imgs, his=his, kit=kit, parts=parts)


def save_textures(imgs):
    os.makedirs(os.path.join(SRC, 'textures'), exist_ok=True)
    for g, d in imgs.items():
        for k, img in d.items():
            img.filepath_raw = os.path.join(SRC, 'textures', f'elephant_{g}_{k}.png')
            img.file_format = 'PNG'
            img.save()
            img.pack()


def export(res):
    from kit import export as kexport
    arm = res['arm']
    for o in res['his']:
        o.hide_set(True)
        o.hide_render = True
    objs = [arm] + [o for g in res['lods'].values() for o in g]
    save_textures(res['imgs'])
    for d in res['imgs'].values():
        for img in d.values():
            if img.size[0] > EXPORT_TEX:
                img.scale(EXPORT_TEX, EXPORT_TEX)
    kexport(os.path.join(ROOT, 'public', 'models', 'war_elephant.glb'), selection=objs, export_def_bones=True)
    os.makedirs(SRC, exist_ok=True)
    glb = dict(export_format='GLB', use_selection=True, export_image_format='WEBP', export_image_quality=88, export_apply=True,
               export_yup=True, export_animations=True, export_animation_mode='ACTIONS', export_def_bones=True)
    sel(objs, arm)
    bpy.ops.export_scene.gltf(filepath=os.path.join(SRC, 'war_elephant.glb'), **glb)


def reexport():
    """Re-export from the saved runtime file (texture fixes without a full rebuild)."""
    bpy.ops.wm.open_mainfile(filepath=os.path.join(SRC, 'war_elephant_runtime.blend'))
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    groups = ('animal', 'std', 'elite')
    lods = {g: [bpy.data.objects[f'{g}_lod{i}'] for i in range(3)] for g in groups}
    imgs = {g: {k: bpy.data.images[f'{g}_{k}'] for k in ('color', 'normal', 'orm')} for g in groups}
    for d in imgs.values():
        fill_group(d)
    export(dict(arm=arm, his=[], lods=lods, imgs=imgs))


if __name__ == '__main__' and 'reexport' in sys.argv:
    reexport()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SRC, 'war_elephant_runtime.blend'), compress=True)
    print('runtime done', flush=True)
elif __name__ == '__main__':
    res = build()
    export(res)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SRC, 'war_elephant_runtime.blend'), compress=True)
    print('runtime done', flush=True)
