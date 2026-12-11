"""War-elephant skeleton, IK controls and skin weights.

Deform skeleton (exported):
  root > pelvis > spine > chest > neck > head > jaw, trunk_01..trunk_16 (chain), ear_01/02.L/R, plume
  pelvis > tail_01..tail_06, thigh/shin/hfoot.L/R;  chest > upperarm/forearm/foot.L/R
  spine > howdah > archer, spearman, spear_arm, banner.L/R;  neck > mahout > mahout_arm
Control bones (authoring only, not exported): ik_foot.FL/FR/HL/HR with pole_.. targets, all
children of root, so a whole-body move (the death roll) carries the planted feet with it.

Weights: the animal body gets Blender's heat-diffusion weights from the animal bones only; ears
blend from head to ear bones along their length; tusks, eyes and armour on the head are rigid
to head (armour must stay rigid); cloth, pad and straps take the body's weights at the nearest
surface point so they ride the skin; howdah, riders, lamellar and banners are rigid to their bones.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from .anatomy import ASYM, P, leg_points
from .gear import HOWDAH
from .sdf import catmull

TRUNK_N = 16
TAIL_N = 6
LEGS = {'FL': (True, 1), 'FR': (True, -1), 'HL': (False, 1), 'HR': (False, -1)}


def _chain_points(pts, radii, n):
    C, R = catmull(pts, radii, 200)
    seg = np.linalg.norm(np.diff(C, axis=0), axis=1)
    arc = np.concatenate([[0], np.cumsum(seg)])
    f = np.linspace(0, arc[-1], n + 1)
    return np.stack([np.interp(f, arc, C[:, k]) for k in range(3)], axis=1)


def leg_bones(key):
    front, s = LEGS[key]
    asym = (ASYM['front_dy'] if front else ASYM['hind_dy']) if s < 0 else 0.0
    pts, _ = leg_points(front, s, asym)
    side = 'L' if s > 0 else 'R'
    if front:
        names = (f'upperarm.{side}', f'forearm.{side}', f'foot.{side}')
    else:
        names = (f'thigh.{side}', f'shin.{side}', f'hfoot.{side}')
    return names, pts


def build_armature(floor=1.58, mahout_base=(0, -0.52, 1.47)):
    arm = bpy.data.armatures.new('elephant_rig')
    ob = bpy.data.objects.new('elephant_rig', arm)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.edit_bones

    def bone(name, head, tail, parent=None, deform=True, roll=0.0):
        b = eb.new(name)
        b.head, b.tail = Vector(head), Vector(tail)
        b.roll = roll
        b.use_deform = deform
        if parent:
            b.parent = eb[parent]
        return b

    bone('root', (0, 0, 0), (0, 0, 0.3))
    bone('pelvis', (0, 0.36, 1.12), (0, 0.08, 1.2), 'root')
    bone('spine', (0, 0.08, 1.2), (0, -0.2, 1.22), 'pelvis').use_connect = True
    bone('chest', (0, -0.2, 1.22), (0, -0.46, 1.2), 'spine').use_connect = True
    bone('neck', (0, -0.46, 1.2), (0, -0.63, 1.25), 'chest').use_connect = True
    bone('head', (0, -0.63, 1.25), (0, -0.88, 1.28), 'neck').use_connect = True
    bone('jaw', (0, -0.74, 1.06), (0, -0.87, 0.98), 'head')
    T = _chain_points(P['trunk'], P['trunk_r'], TRUNK_N)
    prev = 'head'
    for i in range(TRUNK_N):
        b = bone(f'trunk_{i + 1:02d}', T[i], T[i + 1], prev)
        if i:
            b.use_connect = True
        prev = b.name
    for s, side in ((1, 'L'), (-1, 'R')):
        top, bot = np.array([0.168 * s, -0.705, 1.44]), np.array([0.192 * s, -0.675, 1.1])
        root_mid = (top + bot) / 2
        out = 0.3 + (ASYM['ear_tilt'] if s < 0 else 0)
        back = np.array([math.sin(out) * s, math.cos(out), 0.0])
        bone(f'ear_01.{side}', root_mid, root_mid + back * 0.12 + [0, 0, -0.02], 'head')
        bone(f'ear_02.{side}', root_mid + back * 0.12 + [0, 0, -0.02], root_mid + back * 0.25 + [0, 0, -0.05], f'ear_01.{side}').use_connect = True
    T = _chain_points(P['tail'], P['tail_r'], TAIL_N)
    prev = 'pelvis'
    for i in range(TAIL_N):
        b = bone(f'tail_{i + 1:02d}', T[i], T[i + 1], prev)
        if i:
            b.use_connect = True
        prev = b.name
    for key, (front, s) in LEGS.items():
        names, pts = leg_bones(key)
        parent = 'chest' if front else 'pelvis'
        bone(names[0], pts[0], pts[2], parent)
        bone(names[1], pts[2], pts[4], names[0]).use_connect = True
        bone(names[2], pts[4], pts[6], names[1]).use_connect = True
        # controls: the IK target sits at the wrist/hock, the pole well in front of/behind the middle joint
        bone(f'ik_foot.{key}', pts[4], pts[6], 'root', deform=False)      # same rest frame as the foot bone
        pole_y = 0.6 if front else -0.6
        bone(f'pole.{key}', np.array(pts[2]) + [0, pole_y, 0], np.array(pts[2]) + [0, pole_y, 0.1], 'root', deform=False)
    hy = HOWDAH['y']
    bone('howdah', (0, hy, floor), (0, hy, floor + 0.3), 'spine')
    bone('archer', (0.11, hy - 0.14, floor + 0.45), (0.11, hy - 0.14, floor + 0.75), 'howdah')
    bone('spearman', (-0.11, hy + 0.15, floor + 0.45), (-0.11, hy + 0.15, floor + 0.75), 'howdah')
    bone('spear_arm', (-0.21, hy + 0.15, floor + 0.69), (-0.17, hy + 0.04, floor + 0.94), 'spearman')
    for s, side in ((1, 'L'), (-1, 'R')):
        x = s * (HOWDAH['half_x'] + 0.03)
        bone(f'banner.{side}', (x, hy + HOWDAH['half_y'] + 0.02, floor + 0.05), (x + s * 0.04, hy + HOWDAH['half_y'] + 0.05, floor + 1.2), 'howdah')
    mb = np.array(mahout_base)
    bone('mahout', mb, mb + [0, 0, 0.3], 'neck')
    bone('mahout_arm', mb + [-0.105, -0.005, 0.215], mb + [-0.135, -0.23, 0.17], 'mahout')
    bone('plume', (0, -0.86, 1.6), (0, -0.88, 1.78), 'head')
    bpy.ops.object.mode_set(mode='POSE')
    pb = ob.pose.bones
    for b in pb:
        b.rotation_mode = 'QUATERNION'
    for key, (front, s) in LEGS.items():
        names, _ = leg_bones(key)
        c = pb[names[1]].constraints.new('IK')
        c.target = ob
        c.subtarget = f'ik_foot.{key}'
        c.pole_target = ob
        c.pole_subtarget = f'pole.{key}'
        c.pole_angle = _pole_angle(ob, names[1], f'pole.{key}')
        c.chain_count = 2
        cr = pb[names[2]].constraints.new('COPY_ROTATION')
        cr.target = ob
        cr.subtarget = f'ik_foot.{key}'
        cr.mix_mode = 'REPLACE'
        cr.target_space = 'WORLD'
        cr.owner_space = 'WORLD'
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


def _pole_angle(ob, bone_name, pole_name):
    """The IK pole angle that keeps the chain in its rest bend (standard signed-angle method)."""
    arm = ob.data
    b = arm.edit_bones[bone_name] if ob.mode == 'EDIT' else arm.bones[bone_name]
    base = b.parent
    pole = arm.edit_bones[pole_name] if ob.mode == 'EDIT' else arm.bones[pole_name]
    bh = base.head if hasattr(base, 'head') else base.head_local
    bt = b.tail if hasattr(b, 'tail') else b.tail_local
    ph = pole.head if hasattr(pole, 'head') else pole.head_local
    pole_normal = (bt - bh).cross(ph - bh)
    x_axis = base.x_axis if hasattr(base, 'x_axis') else base.matrix_local.to_3x3().col[0]
    proj = pole_normal.cross(bt - bh)
    ang = x_axis.angle(proj)
    if x_axis.cross(proj).dot(bt - bh) < 0:
        ang = -ang
    return ang


# --------------------------------------------------------------------------- weights
ANIMAL_BONES = None


def animal_bones(ob):
    keep = ('root', 'pelvis', 'spine', 'chest', 'neck', 'head', 'jaw', 'trunk_', 'tail_', 'upperarm', 'forearm', 'foot.',
            'thigh', 'shin', 'hfoot')
    return [b.name for b in ob.data.bones if b.use_deform and b.name.startswith(keep) and b.name != 'root']


def heat_weights(body, rig):
    """Automatic (heat) weights for the animal body from the animal bones only."""
    allowed = set(animal_bones(rig))
    saved = {}
    for b in rig.data.bones:
        saved[b.name] = b.use_deform
        b.use_deform = b.name in allowed
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    for b in rig.data.bones:
        b.use_deform = saved[b.name]
    ok = len(body.vertex_groups) > 0 and any(_group_total(body, g.index) > 0 for g in body.vertex_groups)
    return ok


def _group_total(ob, gi):
    t = 0.0
    for v in ob.data.vertices:
        for g in v.groups:
            if g.group == gi:
                t += g.weight
    return t


def rigid(ob, bone):
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')


def transfer(ob, src):
    """Copy the source's vertex-group weights at the nearest surface point (cloth riding the skin)."""
    for g in src.vertex_groups:
        if g.name not in ob.vertex_groups:
            ob.vertex_groups.new(name=g.name)
    m = ob.modifiers.new('dt', 'DATA_TRANSFER')
    m.object = src
    m.use_vert_data = True
    m.data_types_verts = {'VGROUP_WEIGHTS'}
    m.vert_mapping = 'POLYINTERP_NEAREST'
    m.layers_vgroup_select_src = 'ALL'
    m.layers_vgroup_select_dst = 'NAME'
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.datalayer_transfer if False else None
    bpy.ops.object.modifier_apply(modifier=m.name)


def ear_weights(ob, side):
    s = 1 if side == 'L' else -1
    top, bot = np.array([0.168 * s, -0.705, 1.44]), np.array([0.192 * s, -0.675, 1.1])
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    gh = ob.vertex_groups.new(name='head')
    g1 = ob.vertex_groups.new(name=f'ear_01.{side}')
    g2 = ob.vertex_groups.new(name=f'ear_02.{side}')
    V = np.array([v.co[:] for v in ob.data.vertices])
    ab = bot - top
    t = np.clip(((V - top) @ ab) / (ab @ ab), 0, 1)
    d = np.linalg.norm(V - (top + t[:, None] * ab), axis=1)
    for i, di in enumerate(d):
        wh = float(np.clip(1 - di / 0.05, 0, 1))
        w2 = float(np.clip((di - 0.1) / 0.1, 0, 1))
        w1 = max(0.0, 1 - wh - w2)
        for g, w in ((gh, wh), (g1, w1), (g2, w2)):
            if w > 0:
                g.add([i], w, 'REPLACE')


def chain_weights(ob, bones, rig, falloff=0.06):
    """Smooth weights along a bone chain by distance to each bone segment (tail tuft, plume, banners)."""
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    V = np.array([v.co[:] for v in ob.data.vertices])
    D = []
    for bn in bones:
        b = rig.data.bones[bn]
        a, c = np.array(b.head_local), np.array(b.tail_local)
        ac = c - a
        t = np.clip(((V - a) @ ac) / (ac @ ac), 0, 1)
        D.append(np.linalg.norm(V - (a + t[:, None] * ac), axis=1))
    D = np.stack(D, 1)
    W = np.exp(-(D / falloff) ** 2)
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    gs = [ob.vertex_groups.new(name=bn) for bn in bones]
    for i in range(len(V)):
        for k, g in enumerate(gs):
            if W[i, k] > 0.02:
                g.add([i], float(W[i, k]), 'REPLACE')


def region_split(ob, joints, arm_bone, base_bone, side='R'):
    """Rider body: the right arm (shoulder..hand) to arm_bone, the rest rigid to base_bone."""
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    J = {k: np.array(v) for k, v in joints.items()}
    V = np.array([v.co[:] for v in ob.data.vertices])

    def seg(a, b):
        ab = b - a
        t = np.clip(((V - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
        return np.linalg.norm(V - (a + t[:, None] * ab), axis=1)
    d_arm = np.minimum(seg(J[f'shoulder.{side}'] + (J[f'elbow.{side}'] - J[f'shoulder.{side}']) * 0.25, J[f'elbow.{side}']),
                       np.minimum(seg(J[f'elbow.{side}'], J[f'wrist.{side}']), seg(J[f'wrist.{side}'], J[f'hand.{side}'])))
    d_body = np.minimum(seg(J['pelvis'], J['chest']), seg(J['neck'], J['head']))
    w_arm = np.clip(0.5 + (d_body - d_arm) / 0.04, 0, 1)
    ga, gb = ob.vertex_groups.new(name=arm_bone), ob.vertex_groups.new(name=base_bone)
    for i, w in enumerate(w_arm):
        if w > 0:
            ga.add([i], float(w), 'REPLACE')
        if w < 1:
            gb.add([i], float(1 - w), 'REPLACE')


# --------------------------------------------------------------------------- posing helpers
def world_rot(rig, bone, pitch=0.0, yaw=0.0, roll=0.0):
    """Rotation of a pose bone given in model axes (degrees): pitch>0 swings the tip forward/up
    (about -X), yaw>0 turns it to the animal's left (+X, about +Z), roll>0 tilts it to the left
    (about +Y). Converted to the bone's rest frame."""
    B = rig.data.bones[bone].matrix_local.to_3x3()
    Binv = B.inverted()
    q = Quaternion((0, 0, 1), math.radians(yaw)) @ Quaternion((0, 1, 0), math.radians(roll)) @ Quaternion((1, 0, 0), -math.radians(pitch))
    axis, ang = q.to_axis_angle()
    return Quaternion(Binv @ axis, ang)


def set_loc_world(rig, bone, offset):
    """Pose-bone location for a model-space offset of the bone's head (rest frame)."""
    B = rig.data.bones[bone].matrix_local.to_3x3()
    return B.inverted() @ Vector(offset)
