"""Contact sheets of the runtime clips: six frames per clip (the impact frame included), rendered
from the exported runtime file so what is checked is what ships.

    python -m elephant_hd.clips [std|elite] [view]   ->  <OUT>/clips_<variant>.png
"""
import math
import os
import sys

import bpy
from mathutils import Vector

from . import studio

SRC = os.path.join(os.path.dirname(__file__), '..', '..', 'models', 'elephant', 'war_elephant_runtime.blend')
ORDER = ['Idle_01', 'Idle_02', 'Idle_03', 'Walk', 'Turn_Left', 'Turn_Right', 'Attack_Thrust', 'Attack_Sweep',
         'Attack_Structural', 'Trample', 'Hit_Reaction_01', 'Hit_Reaction_02', 'Trumpet', 'Death']
FPS = 24


def main(variant='std', view='gthreeq', res=300, samples=10):
    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    for o in bpy.data.objects:
        if o.type != 'MESH':
            continue
        show = o.name in ('animal_lod0', 'std_lod0') or (variant == 'elite' and o.name == 'elite_lod0')
        o.hide_render = not show
        o.hide_set(not show)
    sc = studio.studio(samples=samples)
    sc.render.fps = FPS
    out_dir = studio.OUT
    os.makedirs(os.path.join(out_dir, 'clips'), exist_ok=True)
    paths, labels = [], []
    ad = arm.animation_data or arm.animation_data_create()
    for name in ORDER:
        act = bpy.data.actions.get(name)
        if not act:
            print('missing clip', name)
            continue
        ad.action = act
        if hasattr(ad, 'action_slot') and getattr(act, 'slots', None):
            ad.action_slot = act.slots[0]
        f0, f1 = act.frame_range
        frames = [f0 + (f1 - f0) * k / 5 for k in range(6)]
        imp = act.get('impact')
        if imp is not None and imp < 0:
            imp = None
        if imp is not None:
            fi = f0 + imp * FPS
            j = min(range(1, 5), key=lambda k: abs(frames[k] - fi))
            frames[j] = fi
        for k, f in enumerate(frames):
            sc.frame_set(int(round(f)))
            p = os.path.join(out_dir, 'clips', f'{variant}_{name}_{k}.png')
            target = Vector((0, -0.1, 1.0)) if name != 'Death' else Vector((0.3, -0.1, 0.8))
            studio.render_view(view, p, res=res, target=target)
            paths.append(p)
            t = (f - f0) / FPS
            labels.append(f'{name} {t:.2f}s' + (' IMPACT' if imp is not None and abs(f - (f0 + imp * FPS)) < 0.6 else ''))
    sheet = os.path.join(out_dir, f'clips_{variant}.png')
    studio.contact_sheet(paths, sheet, cols=6, cell=res, labels=labels)
    print('sheet', sheet, flush=True)


if __name__ == '__main__':
    a = sys.argv[1:]
    main(a[0] if a else 'std', a[1] if len(a) > 1 else 'gthreeq')
