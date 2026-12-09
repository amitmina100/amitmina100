"""Rigged villager with idle / walk / work / attack animations.
Faces Blender -Y (game +Z). Material 'team_cloth' is tinted in game."""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa
import bpy
from mathutils import Vector

reset()
skin = material('skin', color=(0.86, 0.62, 0.46), rough=0.7)
cloth = material('team_cloth', color=(0.85, 0.85, 0.85), rough=0.9)
pants = material('pants', color=(0.36, 0.27, 0.18), rough=0.95)
leather = material('leather', color=(0.3, 0.18, 0.09), rough=0.8)
hair = material('hair', color=(0.25, 0.15, 0.07), rough=0.9)
straw = material('straw', tex='thatch', scale=3.0, normal=0.4)
wood = material('wood', tex='wood', scale=3.0)
iron = material('iron', color=(0.55, 0.56, 0.58), rough=0.35, metal=0.9)

# ---------- skeleton ----------
arm_data = bpy.data.armatures.new('rig')
rig = bpy.data.objects.new('villager_rig', arm_data)
bpy.context.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
B = {}
def bone(name, head, tail, parent=None):
    b = arm_data.edit_bones.new(name)
    b.head, b.tail = Vector(head), Vector(tail)
    b.roll = 0
    if parent:
        b.parent = arm_data.edit_bones[parent]
    B[name] = b
bone('hips', (0, 0, 0.40), (0, 0, 0.48))
bone('spine', (0, 0, 0.48), (0, 0, 0.68), 'hips')
bone('head', (0, 0, 0.68), (0, 0, 0.9), 'spine')
for s, side in ((1, 'L'), (-1, 'R')):
    bone(f'arm.{side}', (s * 0.15, 0, 0.64), (s * 0.15, 0, 0.40), 'spine')
    bone(f'leg.{side}', (s * 0.06, 0, 0.40), (s * 0.06, 0, 0.04), 'hips')
bpy.ops.object.mode_set(mode='OBJECT')

# ---------- body parts, each bound rigidly to one bone ----------
parts = []
def part(obj, bone_name):
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    parts.append(obj)
    return obj
def smooth(o):
    for p in o.data.polygons:
        p.use_smooth = True
    return o

for s, side in ((1, 'L'), (-1, 'R')):
    part(smooth(cyl('thigh', 0.048, 0.042, 0.3, (s * 0.06, 0, 0.25), pants, seg=8)), f'leg.{side}')
    part(box('boot', (0.08, 0.13, 0.08), (s * 0.06, -0.02, 0.05), leather, bevel=0.02), f'leg.{side}')
    part(smooth(cyl('sleeve', 0.042, 0.038, 0.13, (s * 0.15, 0, 0.58), cloth, seg=8)), f'arm.{side}')
    part(smooth(cyl('forearm', 0.033, 0.03, 0.12, (s * 0.15, 0, 0.46), skin, seg=8)), f'arm.{side}')
    part(sphere('hand', 0.036, (s * 0.15, 0, 0.385), skin, seg=8, rings=6), f'arm.{side}')
# tunic flares out like a skirt
part(smooth(cyl('tunic', 0.15, 0.115, 0.3, (0, 0, 0.5), cloth, seg=10)), 'spine')
part(smooth(cyl('chest', 0.115, 0.1, 0.1, (0, 0, 0.66), cloth, seg=10)), 'spine')
part(smooth(cyl('belt', 0.135, 0.135, 0.035, (0, 0, 0.45), leather, seg=10)), 'hips')
part(box('buckle', (0.04, 0.02, 0.03), (0, -0.135, 0.45), iron, bevel=0.005), 'hips')
part(box('pouch', (0.06, 0.04, 0.06), (0.11, -0.08, 0.42), leather, bevel=0.01), 'hips')
# head
part(smooth(cyl('neck', 0.035, 0.035, 0.05, (0, 0, 0.72), skin, seg=8)), 'head')
part(sphere('skull', 0.082, (0, 0, 0.8), skin, scale=(1, 0.95, 1.08)), 'head')
part(sphere('nose', 0.017, (0, -0.08, 0.79), skin, seg=6, rings=4), 'head')
part(sphere('hair', 0.086, (0, 0.012, 0.815), hair, scale=(1.02, 1, 0.95)), 'head')
for s in (1, -1):
    part(sphere('eye', 0.011, (s * 0.03, -0.074, 0.81), material('eyes', color=(0.05, 0.04, 0.03), rough=0.3), seg=6, rings=4), 'head')
# straw hat
part(smooth(cyl('brim', 0.17, 0.17, 0.018, (0, 0, 0.865), straw, seg=16)), 'head')
part(smooth(cyl('crown', 0.03, 0.09, 0.09, (0, 0, 0.91), straw, seg=12)), 'head')
# axe in the right hand, blade forward (-Y)
part(cyl('haft', 0.012, 0.012, 0.36, (-0.15, -0.14, 0.385), wood, seg=6, rot=(math.pi / 2, 0, 0)), 'arm.R')
part(box('axehead', (0.02, 0.07, 0.09), (-0.15, -0.3, 0.41), iron, bevel=0.005), 'arm.R')

# Bake each part's flat material color into vertex colors and use one shared
# 'body' material (plus 'team_cloth'), so a villager costs 2 draw calls, not 10.
TEXCOLOR = {'straw': (0.78, 0.62, 0.32), 'wood': (0.42, 0.27, 0.15)}
bodymat = bpy.data.materials.new('body')
bodymat.use_nodes = True
ca = bodymat.node_tree.nodes.new('ShaderNodeVertexColor')
ca.layer_name = 'Col'
bsdf = bodymat.node_tree.nodes['Principled BSDF']
bsdf.inputs['Roughness'].default_value = 0.8
bodymat.node_tree.links.new(ca.outputs['Color'], bsdf.inputs['Base Color'])
for o in parts:
    m = o.data.materials[0]
    col = o.data.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    if m.name == 'team_cloth':
        rgb = (1, 1, 1)
    else:
        rgb = TEXCOLOR.get(m.name) or tuple(m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value[:3])
        o.data.materials[0] = bodymat
    for d in col.data:
        d.color = (*rgb, 1)

body = join('villager', parts)
body.parent = rig
mod = body.modifiers.new('rig', 'ARMATURE')
mod.object = rig

# ---------- animation ----------
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='POSE')
pb = rig.pose.bones
for b in pb:
    b.rotation_mode = 'XYZ'
rig.animation_data_create()
FPS = 24
bpy.context.scene.render.fps = FPS

def action(name, frames, keys):
    """keys: {frame: {bone: (rx, ry, rz) degrees or ('loc', z)}}"""
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data.action = act
    for f, pose in keys.items():
        for b in pb:
            b.rotation_euler = (0, 0, 0)
            b.location = (0, 0, 0)
        for name_, v in pose.items():
            if name_ == 'hips_z':
                pb['hips'].location = (0, v, 0)  # bone-local Y is world up for vertical bones
            else:
                pb[name_].rotation_euler = tuple(math.radians(a) for a in v)
        for b in pb:
            b.keyframe_insert('rotation_euler', frame=f)
            b.keyframe_insert('location', frame=f)
    act.frame_range = (0, frames)
    return act

# Bone-local X is the side axis, so rotating about X swings limbs forward/back.
# For downward-pointing bones (arms, legs) NEGATIVE X swings the limb forward (towards -Y).
def walk(k):
    s = math.sin(k * 2 * math.pi)
    return {'leg.L': (32 * s, 0, 0), 'leg.R': (-32 * s, 0, 0), 'arm.L': (-24 * s, 0, 0), 'arm.R': (24 * s, 0, 0),
            'spine': (SPINE_FWD * 4, 0, 0), 'hips_z': abs(math.cos(k * 2 * math.pi)) * 0.025}
def work(k):
    # raise the axe over the shoulder, then strike down and forward
    lift = 0.5 - 0.5 * math.cos(k * 2 * math.pi) if k < 0.7 else 0
    strike = (k - 0.7) / 0.3 if k >= 0.7 else 0
    a = 150 * lift if k < 0.7 else 150 * (1 - strike) - 25 * strike
    lean = 14 * strike if k >= 0.7 else -6 * lift  # + = bend forward
    return {'arm.R': (-a, 0, 0), 'arm.L': (-a * 0.55, 0, 0), 'spine': (SPINE_FWD * lean, 0, 0),
            'leg.L': (-12, 0, 0), 'leg.R': (8, 0, 0)}
def idle(k):
    s = math.sin(k * 2 * math.pi)
    return {'spine': (2 * s, 0, 0), 'head': (0, 0, 8 * math.sin(k * 2 * math.pi)), 'arm.L': (3 * s, 0, 4), 'arm.R': (3 * s, 0, -4)}

def make(name, fn, frames, steps):
    action(name, frames, {round(i * frames / steps): fn(i / steps) for i in range(steps + 1)})

# measure which X direction bends the (upward) spine forward
for b in pb:
    b.rotation_euler = (0, 0, 0)
pb['spine'].rotation_euler = (math.radians(30), 0, 0)
bpy.context.view_layer.update()
SPINE_FWD = 1 if (rig.matrix_world @ pb['spine'].tail).y < 0 else -1
pb['spine'].rotation_euler = (0, 0, 0)
print('spine forward sign', SPINE_FWD)

make('walk', walk, 18, 8)
make('work', work, 22, 11)
make('attack', work, 16, 8)
make('idle', idle, 72, 4)

# sanity: which way does +X rotation swing an arm?
rig.animation_data.action = None
for b in pb:
    b.rotation_euler = (0, 0, 0)
pb['arm.R'].rotation_euler = (math.radians(90), 0, 0)
bpy.context.view_layer.update()
print('arm.R tail with +90 X:', tuple(round(v, 3) for v in (rig.matrix_world @ pb['arm.R'].tail)))
pb['arm.R'].rotation_euler = (0, 0, 0)
bpy.ops.object.mode_set(mode='OBJECT')

export(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models', 'villager.glb'))
