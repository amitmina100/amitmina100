"""Shared helpers for rigged units: bones, rigid skinning, vertex-color baking and
pose-based actions. Units face Blender -Y (game +Z)."""
import math
import bpy
from mathutils import Vector
from kit import material


class Rig:
    def __init__(self, name):
        self.data = bpy.data.armatures.new(name)
        self.obj = bpy.data.objects.new(name + '_rig', self.data)
        bpy.context.collection.objects.link(self.obj)
        bpy.context.view_layer.objects.active = self.obj
        bpy.ops.object.mode_set(mode='EDIT')
        self.parts = []
        self.sign = {}
        self.side = {}

    def bone(self, name, head, tail, parent=None):
        b = self.data.edit_bones.new(name)
        b.head, b.tail = Vector(head), Vector(tail)
        b.roll = 0
        if parent:
            b.parent = self.data.edit_bones[parent]

    def done_bones(self):
        bpy.ops.object.mode_set(mode='OBJECT')

    def part(self, obj, bone_name):
        vg = obj.vertex_groups.new(name=bone_name)
        vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
        self.parts.append(obj)
        return obj

    def measure(self, up_bones=()):
        """Learn which rotation sign moves each bone's tail forward (-Y), or up (+Z)
        for bones listed in up_bones, and which Z sign moves it outward (away from x=0)."""
        bpy.context.view_layer.objects.active = self.obj
        bpy.ops.object.mode_set(mode='POSE')
        pb = self.obj.pose.bones
        mw = self.obj.matrix_world
        for b in pb:
            b.rotation_mode = 'XYZ'
        for b in pb:
            t0 = mw @ b.tail
            b.rotation_euler = (math.radians(20), 0, 0)
            bpy.context.view_layer.update()
            t1 = mw @ b.tail
            if b.name in up_bones:
                self.sign[b.name] = 1 if t1.z > t0.z else -1
            else:
                self.sign[b.name] = 1 if t1.y < t0.y else -1
            b.rotation_euler = (0, 0, math.radians(20))
            bpy.context.view_layer.update()
            t2 = mw @ b.tail
            hx = (mw @ b.head).x
            self.side[b.name] = 1 if abs(t2.x) > abs(t0.x) or (abs(hx) < 1e-4 and t2.x > t0.x) else -1
            b.rotation_euler = (0, 0, 0)
        bpy.context.view_layer.update()
        bpy.ops.object.mode_set(mode='OBJECT')

    def bake(self, name, metal_names=('iron', 'steel', 'gold')):
        """Bake every non-team part's material colour into vertex colours; join into one
        skinned mesh with 'body', 'metal' and 'team_*' materials (3 draw calls)."""
        def vc_mat(mname, rough, metal):
            m = bpy.data.materials.new(mname)
            m.use_nodes = True
            ca = m.node_tree.nodes.new('ShaderNodeVertexColor')
            ca.layer_name = 'Col'
            bsdf = m.node_tree.nodes['Principled BSDF']
            bsdf.inputs['Roughness'].default_value = rough
            bsdf.inputs['Metallic'].default_value = metal
            m.node_tree.links.new(ca.outputs['Color'], bsdf.inputs['Base Color'])
            return m
        body = vc_mat('body', 0.8, 0.0)
        metal = vc_mat('metal', 0.38, 0.75)
        for o in self.parts:
            m = o.data.materials[0]
            col = o.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
            while o.data.uv_layers:
                o.data.uv_layers.remove(o.data.uv_layers[0])
            if m.name.startswith('team'):
                rgb = (1, 1, 1)
            else:
                rgb = m.get('vc') or tuple(m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value[:3])
                o.data.materials[0] = metal if m.name in metal_names else body
            for d in col.data:
                d.color = (*rgb, 1)
        mesh = join_parts(name, self.parts)
        mesh.parent = self.obj
        mod = mesh.modifiers.new('rig', 'ARMATURE')
        mod.object = self.obj
        return mesh

    def actions(self, fps, spec):
        """spec: {name: (frames, steps, fn)}; fn(k in 0..1) -> {bone: (fwd, twist, out)}
        in degrees, plus optional 'lift': (x, y, z) offset of the root bone."""
        bpy.context.view_layer.objects.active = self.obj
        bpy.ops.object.mode_set(mode='POSE')
        bpy.context.scene.render.fps = fps
        pb = self.obj.pose.bones
        self.obj.animation_data_create()
        root = [b for b in pb if b.parent is None][0]
        for name, (frames, steps, fn) in spec.items():
            act = bpy.data.actions.new(name)
            act.use_fake_user = True
            self.obj.animation_data.action = act
            for i in range(steps + 1):
                f = round(i * frames / steps)
                pose = fn(i / steps)
                for b in pb:
                    b.rotation_euler = (0, 0, 0)
                    b.location = (0, 0, 0)
                for bn, v in pose.items():
                    if bn == 'lift':
                        # root bone points up (+Z) or forward: map world offset to bone space
                        root.location = root.bone.matrix_local.to_3x3().inverted() @ Vector(v)
                        continue
                    fwd, tw, out = v
                    pb[bn].rotation_euler = (math.radians(fwd * self.sign[bn]), math.radians(tw),
                                             math.radians(out * self.side[bn]))
                for b in pb:
                    b.keyframe_insert('rotation_euler', frame=f)
                    b.keyframe_insert('location', frame=f)
            act.frame_range = (0, frames)
        self.obj.animation_data.action = None
        for b in pb:
            b.rotation_euler = (0, 0, 0)
            b.location = (0, 0, 0)
        bpy.ops.object.mode_set(mode='OBJECT')


def join_parts(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    return obj


def smooth(o):
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def flat(name, color, rough=0.85):
    return material(name, color=color, rough=rough)
