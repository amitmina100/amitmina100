"""Small modelling kit for scripted Blender assets (run with Blender's Python)."""
import math
import os
import bpy  # must come first: it makes bmesh and mathutils importable
import bmesh
from mathutils import Vector, Matrix

ART = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX = os.path.join(ART, 'textures')
_mats = {}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def material(name, color=(0.8, 0.8, 0.8), tex=None, rough=0.85, metal=0.0, normal=0.6, scale=1.0):
    """Principled material, optionally with a color + normal texture from art/textures."""
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if tex:
        img = nt.nodes.new('ShaderNodeTexImage')
        img.image = bpy.data.images.load(os.path.join(TEX, tex + '.png'))
        nt.links.new(img.outputs['Color'], bsdf.inputs['Base Color'])
        nimg = nt.nodes.new('ShaderNodeTexImage')
        nimg.image = bpy.data.images.load(os.path.join(TEX, tex + '_n.png'))
        nimg.image.colorspace_settings.name = 'Non-Color'
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal
        nt.links.new(nimg.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    m['uv_scale'] = scale
    _mats[name] = m
    return m


def _link(obj):
    bpy.context.collection.objects.link(obj)
    return obj


def mesh_from_bmesh(name, bm, mat):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = _link(bpy.data.objects.new(name, me))
    if mat:
        obj.data.materials.append(mat)
    return obj


def box_uv(obj, scale=1.0):
    """World-space box mapping so texture density matches across parts."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    mw = obj.matrix_world
    for f in bm.faces:
        n = (mw.to_3x3() @ f.normal)
        ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            p = mw @ l.vert.co
            if ax == 0:
                u, v = p.y, p.z
            elif ax == 1:
                u, v = p.x, p.z
            else:
                u, v = p.x, p.y
            l[uv].uv = (u * scale, v * scale)
    bm.to_mesh(me)
    bm.free()


def finish(obj, bevel=0.0, segments=1, uv=True):
    if bevel > 0:
        mod = obj.modifiers.new('bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = 'ANGLE'
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)
    if uv:
        m = obj.data.materials[0] if obj.data.materials else None
        box_uv(obj, m.get('uv_scale', 1.0) if m else 1.0)
    for p in obj.data.polygons:
        p.use_smooth = False
    return obj


def box(name, size, loc, mat, bevel=0.015, rot=(0, 0, 0)):
    if min(size) < 0.09:
        bevel = 0  # invisible at game scale, and it multiplies the vertex count
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    obj = mesh_from_bmesh(name, bm, mat)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.view_layer.update()
    apply_transform(obj)
    return finish(obj, bevel)


def cyl(name, r1, r2, h, loc, mat, seg=12, rot=(0, 0, 0), bevel=0.01):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    obj = mesh_from_bmesh(name, bm, mat)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.view_layer.update()
    apply_transform(obj)
    return finish(obj, bevel)


def sphere(name, r, loc, mat, seg=12, rings=8, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    obj = mesh_from_bmesh(name, bm, mat)
    obj.location = loc
    bpy.context.view_layer.update()
    apply_transform(obj)
    finish(obj)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def prism(name, w, d, h, loc, mat):
    """Triangular prism (gable end), ridge along x."""
    bm = bmesh.new()
    pts = [(-d / 2, 0), (d / 2, 0), (0, h)]
    vs = [bm.verts.new((x, y, z)) for x in (-w / 2, w / 2) for (y, z) in pts]
    bm.faces.new([vs[0], vs[1], vs[2]])
    bm.faces.new([vs[5], vs[4], vs[3]])
    for a, b in ((0, 1), (1, 2), (2, 0)):
        bm.faces.new([vs[a], vs[a + 3], vs[b + 3], vs[b]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = mesh_from_bmesh(name, bm, mat)
    obj.location = loc
    bpy.context.view_layer.update()
    return finish(obj)


def gable_roof(name, w, d, h, z, mat, thick=0.07, ridge_mat=None):
    """Two sloped slabs meeting at a ridge along x. Returns list of objects."""
    half = d / 2
    ang = math.atan2(h, half)
    slope = math.hypot(half, h)
    objs = []
    for s in (-1, 1):
        o = box(f'{name}_{s}', (w, slope + thick, thick), (0, 0, 0), mat, bevel=0.01)
        o.rotation_euler = (s * ang, 0, 0)
        o.location = (0, -s * (half / 2), z + h / 2 + thick / 2)
        bpy.context.view_layer.update()
        apply_transform(o)
        box_uv(o, mat.get('uv_scale', 1.0))
        objs.append(o)
    if ridge_mat:
        objs.append(box(f'{name}_ridge', (w + 0.04, 0.1, 0.1), (0, 0, z + h + 0.03), ridge_mat, rot=(math.pi / 4, 0, 0)))
    return objs


def apply_transform(obj):
    obj.data.transform(obj.matrix_world)
    obj.matrix_world = Matrix.Identity(4)


def join(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    return obj


def export(path, selection=None, **extra):
    """Export a .glb, then convert it to the .json glTF the game loads."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    if selection:
        for o in selection:
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=bool(selection),
        export_image_format='WEBP', export_image_quality=82, export_apply=True,
        export_animations=True, export_animation_mode='ACTIONS', export_yup=True, **extra,
    )
    # the game loads glTF JSON (some hosts refuse .glb): convert, then drop the .glb
    import json, base64, struct
    data = open(path, 'rb').read()
    off, gl, binary = 12, None, None
    while off < len(data):
        n, typ = struct.unpack_from('<II', data, off)
        chunk = data[off + 8: off + 8 + n]
        if typ == 0x4E4F534A:
            gl = json.loads(chunk)
        elif typ == 0x004E4942:
            binary = chunk
        off += 8 + n
    if binary:
        gl['buffers'][0]['uri'] = 'data:application/octet-stream;base64,' + base64.b64encode(binary).decode()
    out = path[:-4] + '.json'
    with open(out, 'w') as f:
        json.dump(gl, f, separators=(',', ':'))
    os.remove(path)
    print('exported', out, os.path.getsize(out) // 1024, 'KB')


def dress(specs):
    """Place props from the library (art/blender/props.py) round a building.

    specs: (prop, x, y, z, yaw, scale) tuples. Each prop is built at the origin with every other
    object hidden, so its baked ambient occlusion is its own, then moved into place. Returns the
    placed objects; export with export_vertex_color='ACTIVE' to keep their colours.
    """
    import props
    lib = dict(props.LIBRARY)
    placed = []
    for i, (name, x, y, z, yaw, s) in enumerate(specs):
        others = [o for o in bpy.context.scene.objects if not o.hide_render]
        for o in others:
            o.hide_render = True
        obj = props.build(f'dress_{name}_{i}', lib[name](f'd{i}_{name}'))
        for o in others:
            o.hide_render = False
        obj.matrix_world = Matrix.Translation(Vector((x, y, z))) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Scale(s, 4)
        bpy.context.view_layer.update()
        apply_transform(obj)
        placed.append(obj)
    return placed
