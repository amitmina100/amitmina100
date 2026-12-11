"""Command line for the elephant pipeline.

  python -m elephant_hd.build anatomy [tag]    bare animal: build, save the master, clay renders
  python -m elephant_hd.build skin [tag]       the same with the skin, ivory, eye, nail and hair materials
Run from art/blender with the Blender Python (bpy) interpreter.
"""
import os
import sys
import time

import bpy

from . import anatomy, elite, gear, materials, studio

MASTERS = os.environ.get('ELE_MASTERS', os.path.join(studio.OUT, 'masters'))


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def stage_anatomy(tag, shaded=False, kit=None):
    reset()
    t = time.time()
    parts = anatomy.build_animal()
    body = parts['body']
    print(f'anatomy built in {time.time() - t:.1f}s; body {len(body.data.polygons)} faces')
    os.makedirs(MASTERS, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(MASTERS, f'anatomy_{tag}.blend'))
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if shaded:
        materials.assign(parts)
        if kit:
            t = time.time()
            kit(parts, materials.gear_mats())
            print(f'gear built in {time.time() - t:.1f}s')
        objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(MASTERS, f'{kit.__name__ if kit else "skin"}_{tag}.blend'))
    else:
        studio.clay(objs, (0.5, 0.48, 0.45))
    studio.studio(samples=int(os.environ.get('SAMPLES', 32)), sun_energy=3.0)
    out = os.path.join(studio.OUT, tag)
    os.makedirs(out, exist_ok=True)
    views = os.environ.get('VIEWS', 'side,front,threeq,rear,head,game').split(',')
    paths = []
    for v in views:
        t = time.time()
        pre = ('gear' if kit else 'skin') if shaded else 'clay'
        paths.append(studio.render_view(v, os.path.join(out, f'{pre}_{v}.png'), res=int(os.environ.get('RES', 768))))
        print(f'render {v} {time.time() - t:.1f}s')
    studio.contact_sheet(paths, os.path.join(out, f'{pre}_sheet.png'), cols=3, cell=512, labels=views)


def stage_skin(tag):
    stage_anatomy(tag, shaded=True)


def stage_gear(tag):
    stage_anatomy(tag, shaded=True, kit=gear.build_standard)


def stage_elite(tag):
    stage_anatomy(tag, shaded=True, kit=elite.build_elite)


if __name__ == '__main__':
    stage = sys.argv[1]
    tag = sys.argv[2] if len(sys.argv) > 2 else 'iter'
    {'anatomy': stage_anatomy, 'skin': stage_skin, 'gear': stage_gear, 'elite': stage_elite}[stage](tag)
