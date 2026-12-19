"""Shared helpers for rigged units: bones, rigid skinning, vertex-color baking and
pose-based actions. Units face Blender -Y (game +Z)."""
import math
import bmesh
import bpy
from mathutils import Vector, noise
from kit import material

# shading kinds baked into the vertex colours (see Rig.bake)
CLOTH = ('team_cloth', 'pants', 'hose', 'linen', 'green', 'feather', 'apron', 'dress', 'kerchief', 'wool', 'robe', 'rope', 'felt')
LEATHER = ('leather', 'dleather')
MAIL = ('steel',)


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
        kinds = []
        for o in self.parts:
            me = o.data
            col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
            while me.uv_layers:
                me.uv_layers.remove(me.uv_layers[0])
            # a part may carry several materials (the skinned body): colour and tag face by face
            slot_rgb, slot_kind, slot_new = [], [], []
            for m in me.materials:
                if m.name.startswith('team'):
                    rgb, nm = (1, 1, 1), m
                else:
                    rgb = m.get('vc') or tuple(m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value[:3])
                    nm = metal if m.name in metal_names else body
                if m.name not in kinds:
                    kinds.append(m.name)
                slot_rgb.append(rgb)
                slot_kind.append(kinds.index(m.name))
                slot_new.append(nm)
            uniq = []
            for nm in slot_new:
                if nm not in uniq:
                    uniq.append(nm)
            k = me.attributes.new('kind', 'INT', 'FACE')
            for poly in me.polygons:
                mi = poly.material_index
                rgb = slot_rgb[mi]
                for li in poly.loop_indices:
                    col.data[li].color = (*rgb, 1)
                k.data[poly.index].value = slot_kind[mi]
            new_index = [uniq.index(nm) for nm in slot_new]
            olds = [p.material_index for p in me.polygons]
            me.materials.clear()
            for nm in uniq:
                me.materials.append(nm)
            for p, mi in zip(me.polygons, olds):
                p.material_index = new_index[mi]
        mesh = join_parts(name, self.parts)
        shade(mesh, kinds)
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


def bake_ao(mesh, distance=0.14):
    """Cycles ambient occlusion into a float colour layer 'ao' (rest pose, with a ground plane)."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 96
    sc.cycles.device = 'CPU'
    sc.render.bake.target = 'VERTEX_COLORS'
    me = mesh.data
    keep = me.color_attributes.active_color_name
    ao = me.color_attributes.new('ao', 'FLOAT_COLOR', 'CORNER')
    me.color_attributes.active_color = ao
    bpy.ops.mesh.primitive_plane_add(size=4)
    ground = bpy.context.active_object
    others = [o for o in sc.objects if o not in (mesh, ground) and not o.hide_render]
    for o in others:
        o.hide_render = True
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    sc.world = sc.world or bpy.data.worlds.new('w')
    sc.world.light_settings.distance = distance
    bpy.ops.object.bake(type='AO')
    bpy.data.objects.remove(ground)
    for o in others:
        o.hide_render = False
    me.color_attributes.active_color = me.color_attributes[keep]
    return ao


def shade(mesh, kinds):
    """Bake the material colours into something that reads as cloth, leather, mail and skin:
    ambient occlusion, a little weave or mottling, dust on hems and boots."""
    me = mesh.data
    ao = bake_ao(mesh)
    col = me.color_attributes['Col']
    kind = me.attributes['kind']
    for poly in me.polygons:
        kname = kinds[kind.data[poly.index].value]
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            p = v.co
            a = 0.35 + 0.65 * min(1.0, ao.data[li].color[0] * 1.08)
            n1 = noise.noise(p * 9.0)
            n2 = noise.noise(p * 31.0 + Vector((2, 5, 1)))
            tint = (1.0, 1.0, 1.0)
            if kname in CLOTH or kname.startswith('team'):
                f = 0.93 + 0.06 * n1 + 0.05 * n2
            elif kname in LEATHER:
                f = 0.88 + 0.12 * n1 + 0.08 * n2 + 0.08 * max(0.0, v.normal.z)  # worn, lighter on top
            elif kname in MAIL:
                f = 0.8 + 0.25 * (noise.noise(p * 90.0) * 0.5 + 0.5)
            elif kname in ('hair', 'beard'):
                # strands: streaks running down the head
                f = 0.78 + 0.22 * (noise.noise(Vector((p.x * 140, p.y * 140, p.z * 12))) * 0.5 + 0.5) + 0.06 * n1
            elif kname == 'skin':
                f = 0.97 + 0.04 * n1
            elif kname == 'fleece':
                # a sheep's wool: big locks, curls and the creases between them; cream on the back,
                # greyer and browner (and dirtier) down the sides to the belly
                clumps = noise.noise(p * 24.0) * 0.5 + 0.5
                curls = 1 - abs(noise.noise(p * 64.0 + Vector((3, 1, 2))))
                up = min(1.0, max(0.0, (p.z - 0.3) / 0.2))
                f = (0.6 + 0.26 * clumps + 0.2 * curls) * (0.62 + 0.38 * up)
                tint = (1.0, 0.96 + 0.04 * up, 0.86 + 0.14 * up)
            else:
                f = 0.95 + 0.05 * n1
            # dust: road dirt on boots and hems
            if p.z < 0.2 and kname not in MAIL:
                f *= 0.82 + 0.18 * (p.z / 0.2)
            c = col.data[li].color
            col.data[li].color = (c[0] * f * a * tint[0], c[1] * f * a * tint[1], c[2] * f * a * tint[2], 1.0)
    me.color_attributes.remove(ao)
    me.attributes.remove(kind)
    col_b = me.color_attributes.active_color
    me.color_attributes.render_color_index = me.color_attributes.find('Col')


def loft(name, rings, mat, x=0.0, seg=14, cap_top=True, cap_bottom=True, folds=0):
    """A smooth body built through rings, bottom to top: (z, rx, ry[, y][, fold]) per ring.
    fold: depth of `folds` vertical pleats at that ring (cloth hanging in folds)."""
    bm = bmesh.new()
    loops = []
    for r in rings:
        z, rx, ry = r[0], r[1], r[2]
        cy = r[3] if len(r) > 3 else 0.0
        fd = r[4] if len(r) > 4 else 0.0
        ring = []
        for i in range(seg):
            a = i / seg * math.tau
            k = 1 + fd * math.sin(a * folds) if folds else 1
            ring.append(bm.verts.new((x + math.cos(a) * rx * k, cy + math.sin(a) * ry * k, z)))
        loops.append(ring)
    for lo, hi in zip(loops, loops[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new([lo[i], lo[j], hi[j], hi[i]])
    if cap_bottom:
        bm.faces.new(list(reversed(loops[0])))
    if cap_top:
        bm.faces.new(loops[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat)
    return smooth(o)
