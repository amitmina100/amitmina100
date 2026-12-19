"""Command line for the high-detail barracks.

    cd art/blender && python -m barracks_hd.run master  ITER [--clay] [--views] [--samples N]
    cd art/blender && python -m barracks_hd.run runtime          (bake + export the game model)
    cd art/blender && python -m barracks_hd.run sprite           (pre-rendered sprite experiment)

Renders go to art/review/barracks_dark/ (the visual regression gallery).
"""
import os
import sys
import time

import bpy

from . import core, render
from .generate_barracks import build

REVIEW = os.path.join(render.ROOT, 'art', 'review', 'barracks_dark')
SRC = os.path.join(render.ROOT, 'art', 'models', 'barracks')
SUBSURF = ('pebble', 'moss')
SHEETS = ('grass', 'weed', 'ground', 'path', 'team_cloth')


def make_master(clay=False, materials=True):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    t0 = time.time()
    B, roof = build()
    objs = B.build(prefix='hd_')
    for mat, ob in objs.items():
        if mat not in SHEETS:
            core.recalc_normals(ob)
        if mat in SUBSURF:
            m = ob.modifiers.new('round', 'SUBSURF')
            m.levels = m.render_levels = 1
    if materials and not clay:
        from .materials import assign
        assign(objs)
    tris = B.tri_count()
    dg = bpy.context.evaluated_depsgraph_get()
    tris_eval = sum(sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).data.polygons) for o in objs.values())
    print(f'master: {tris} tris built, {tris_eval} after subdivision, {len(objs)} objects, {time.time() - t0:.1f}s, shingles {roof and roof["count"]}')
    return objs, tris_eval


def renders(tag, clay=False, views=False, samples=64, big=True, multires=False):
    os.makedirs(REVIEW, exist_ok=True)
    render.setup_cycles_lighting(samples=samples)
    if clay:
        render.clay_override()
    out = {}
    t0 = time.time()
    # the gameplay view, framed on the building
    render.frame_building((1600, 1200) if big else (1024, 768), half_width_m=2.9, target=(0.0, 0.0, 0.85))
    out['main'] = render.render_preview(os.path.join(REVIEW, f'{tag}.png'))
    print(f'render {time.time() - t0:.0f}s')
    if multires:
        # master inspection at 2048, then the same image at sprite and gameplay sizes
        render.frame_building((2048, 2048), half_width_m=2.45, target=(0.0, 0.05, 0.8))
        p = render.render_preview(os.path.join(REVIEW, f'{tag}_2048.png'))
        from PIL import Image
        im = Image.open(p)
        for s in (1024, 512, 256):
            im.resize((s, s), Image.LANCZOS).save(os.path.join(REVIEW, f'{tag}_{s}.png'))
        # true gameplay pixels: the game camera at the default zoom in a 1280 x 800 window, cropped
        sc = bpy.context.scene
        render.setup_gameplay_camera((0, 0, 0.0), 26.0)
        sc.render.use_border = True
        sc.render.use_crop_to_border = True
        sc.render.border_min_x, sc.render.border_max_x = 0.4, 0.6
        sc.render.border_min_y, sc.render.border_max_y = 0.33, 0.67
        render.render_preview(os.path.join(REVIEW, f'{tag}_gameplay_zoom26.png'), res=(1280, 800))
        render.setup_gameplay_camera((0, 0, 0.0), 12.0)
        sc.render.border_min_x, sc.render.border_max_x = 0.3, 0.7
        sc.render.border_min_y, sc.render.border_max_y = 0.15, 0.85
        render.render_preview(os.path.join(REVIEW, f'{tag}_gameplay_zoom12.png'), res=(1280, 800))
        sc.render.use_border = False
    if views:
        for name, yaw in (('p2_rear', 45), ('side_left', 270), ('front', 180), ('three_quarter_right', 135)):
            render.frame_building((1024, 768), half_width_m=2.0, yaw_deg=yaw, pitch=0.6 if name in ('front', 'side_left') else render.PITCH)
            out[name] = render.render_preview(os.path.join(REVIEW, f'{tag}_{name}.png'))
    return out


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'master':
        tag = sys.argv[2]
        clay = '--clay' in sys.argv
        s = int(sys.argv[sys.argv.index('--samples') + 1]) if '--samples' in sys.argv else 64
        make_master(clay=clay)
        renders(tag, clay=clay, views='--views' in sys.argv, samples=s, multires='--multires' in sys.argv)
        if '--save' in sys.argv:
            os.makedirs(SRC, exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SRC, 'barracks_dark_master.blend'), compress=True)
