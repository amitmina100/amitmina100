"""Sprite experiment and 8-direction gallery, rendered from the HD master with the gameplay camera.

    python -m elephant_hd.sprites <master.blend> [res]

For each variant (std, elite): eight directions at 45 degree steps (Cycles, transparent), the
same eight with the team cloth grey, and from the pair a team mask (as the runtime bake does).
Writes <OUT>/sprites/{variant}_dir{i}.png, {variant}_atlas.png (8 x 1, RGBA) and
{variant}_team.png (the mask atlas, white = team colour), plus a gallery sheet of both variants.
"""
import os
import sys

import bpy
import numpy as np

from . import materials, studio
from .runtime import group_of, recolor_team

GREY = (0.7, 0.7, 0.7)


def show_variant(variant):
    for o in bpy.data.objects:
        if o.type != 'MESH' or o.name == 'floor':
            continue
        lo_only = bool(o.get('lo_only'))
        hide = lo_only or (variant == 'std' and group_of(o.name) == 'elite')
        o.hide_render = hide


def main(master, res=256, samples=32):
    from PIL import Image
    bpy.ops.wm.open_mainfile(filepath=master)
    studio.studio(transparent=True, samples=samples, sun_energy=3.0)
    out = os.path.join(studio.OUT, 'sprites')
    os.makedirs(out, exist_ok=True)
    sheet_paths, labels = [], []
    for variant in ('std', 'elite'):
        show_variant(variant)
        col, grey = [], []
        for i in range(8):
            p = studio.render_view(f'dir{i}', os.path.join(out, f'{variant}_dir{i}.png'), res=res)
            col.append(np.asarray(Image.open(p).convert('RGBA'), np.float32) / 255)
            sheet_paths.append(p)
            labels.append(f'{variant} dir{i}')
        recolor_team(materials.TEAM_PREVIEW, GREY)
        for i in range(8):
            p = studio.render_view(f'dir{i}', os.path.join(out, f'{variant}_dir{i}_grey.png'), res=res)
            grey.append(np.asarray(Image.open(p).convert('RGBA'), np.float32) / 255)
        recolor_team(GREY, materials.TEAM_PREVIEW)
        atlas = np.concatenate(col, axis=1)
        g = np.concatenate(grey, axis=1)
        mask = np.clip(1 - (atlas[..., 1] + 1e-3) / (g[..., 1] + 1e-3), 0, 1)
        mask = np.clip((mask - 0.15) / 0.6, 0, 1) * atlas[..., 3]
        Image.fromarray((atlas * 255).astype(np.uint8), 'RGBA').save(os.path.join(out, f'{variant}_atlas.png'))
        Image.fromarray((g * 255).astype(np.uint8), 'RGBA').save(os.path.join(out, f'{variant}_atlas_grey.png'))
        Image.fromarray((mask * 255).astype(np.uint8), 'L').save(os.path.join(out, f'{variant}_team.png'))
    studio.contact_sheet(sheet_paths, os.path.join(studio.OUT, 'dirs_sheet.png'), cols=8, cell=res, labels=labels)
    print('sprites done', flush=True)


if __name__ == '__main__':
    a = sys.argv[1:]
    main(a[0], int(a[1]) if len(a) > 1 else 256)
