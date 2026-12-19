"""The Town Center in four ages, built from the architectural library in arch.py.

    python art/blender/towncenters.py [dark feudal castle imperial] [--source]

All four share one plan on the 4 x 4 tile footprint, so they read as one place growing up:
  - a great hall in the middle, ridge running left-right, entrance on the front (+Y),
  - a bell at the front-left corner (towards the game camera) that grows from a timber A-frame
    into a belfry, a stone bell tower and finally a clock tower with a spire,
  - stores and workshops on the right, a yard in front, a back corner tower or shed.
Materials move from rough timber and thatch, to whitewash and shingles, to limestone and
terracotta, to carved stone and slate with bronze accents.

Outputs:
  public/models/town_center_<age>.json   what the game loads (glTF, textures embedded)
  with --source, also under art/models/town_center/:
    town_center_<age>.glb, _lod1.glb, _lod2.glb   high, medium and low detail
    town_center_<age>.blend                       editable scene (collision box included)
The origin is the centre of the footprint at ground level; 1 unit = 1 tile.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from kit import reset, join, export  # noqa: E402
import arch  # noqa: E402
from arch import *  # noqa: E402,F401,F403

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'public', 'models')
SRC = os.path.join(ROOT, 'art', 'models', 'town_center')
HALF = 1.95  # stay inside the 4-tile footprint


# ---------------------------------------------------------------- shared pieces
def yard_props(P, m, spots, rich=0):
    """Everyday clutter. spots: list of (kind, x, y, yaw)."""
    for kind, x, y, yaw in spots:
        if kind == 'barrels':
            barrel(P, m, x, y)
            barrel(P, m, x + 0.2, y + 0.04, r=0.09)
            barrel(P, m, x + 0.08, y - 0.22, lying=True, yaw=yaw)
        elif kind == 'barrel':
            barrel(P, m, x, y)
        elif kind == 'sacks':
            for i, (dx, dy, dz) in enumerate(((0, 0, 0), (0.15, 0.04, 0), (0.06, -0.12, 0), (0.07, -0.02, 0.15))):
                sack(P, m, x + dx, y + dy, dz, r=0.075 + 0.01 * (i % 2))
        elif kind == 'baskets':
            basket(P, m, x, y)
            basket(P, m, x + 0.19, y + 0.05, r=0.08)
            apples(P, m, x, y, 0.1)
        elif kind == 'crates':
            crate(P, m, x, y, yaw=yaw)
            crate(P, m, x + 0.2, y + 0.03, s=0.16, yaw=yaw + 0.3)
            crate(P, m, x + 0.05, y, z=0.18, s=0.15, yaw=yaw - 0.2)
        elif kind == 'firewood':
            firewood(P, m, x, y, axis='x' if abs(math.sin(yaw)) < 0.7 else 'y')
        elif kind == 'block':
            chopping_block(P, m, x, y)
        elif kind == 'logs':
            for i in range(3):
                P.append(tube('log', (x - 0.35, y + i * 0.13, 0.065), (x + 0.35, y + i * 0.13 + 0.02, 0.065), 0.065, 0.06, m['oak'], seg=7))
            P.append(tube('log', (x - 0.33, y + 0.065, 0.18), (x + 0.33, y + 0.07, 0.18), 0.06, 0.06, m['oak'], seg=7))


def apples(P, m, x, y, z):
    P.append(sphere('apples', 0.06, (x, y, z), m['ember'], seg=8, rings=5, scale=(1.2, 1.2, 0.4)))


def stall(P, m, cx, cy, w=0.7, d=0.45, h=0.55, rot=0.0):
    """A market stall: trestle table with goods under a team-striped canvas awning."""
    objs = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            post(objs, m, cx + sx * w / 2, cy + sy * d / 2, 0, h + (0.12 if sy < 0 else 0), 0.045, rough=0.2)
    objs.append(block('table', (w, d * 0.8, 0.04), (cx, cy, 0.3), m['planks'], bevel=0, axis=(1, 0, 0)))
    for i in range(3):
        f = (i + 0.5) / 3
        objs.append(block('awning', (w + 0.1, (d + 0.16) / 3 + 0.01, 0.015), (cx, cy - d / 2 - 0.08 + f * (d + 0.16), h + 0.12 - f * 0.14),
                          m['team' if i % 2 == 0 else 'canvas'], rot=(-0.22, 0, 0), bevel=0, axis=(1, 0, 0)))
    for i in range(3):
        apples(objs, m, cx - w / 3 + i * w / 3, cy, 0.34)
    for o in objs:
        o.data.transform(Matrix.Translation((cx, cy, 0)) @ Matrix.Rotation(rot, 4, 'Z') @ Matrix.Translation((-cx, -cy, 0)))
    P.extend(objs)


# ---------------------------------------------------------------- DARK AGE
def dark(m):
    """A new settlement: a long timber hall under a deep thatch, open work shelters, a bell on
    an A-frame, stores, fences and firewood on trodden earth."""
    arch.seed(11)
    P = []
    patch(P, m, 0, 0.05, HALF * 0.95, HALF * 0.92, 'earth', wobble=0.1, seg=30)
    # great hall: rough stone footing, heavy timber frame, plank and daub walls, deep thatch
    hx, hy, hw, hd = 0.25, -0.3, 2.05, 1.35
    z0 = foundation(P, m, hx, hy, hw + 0.12, hd + 0.12, h=0.16, rough=True)
    top = timber_frame(P, m, hx, hy, hw, hd, z0, 1.0, infill='whitewash', t=0.09, studs=0.48, rough=1.0, rails=(0.55,))
    # the front is a deep open porch: posts and a lintel, the wall set back
    thatch_roof(P, m, hx, hy, hw, hd, top, 1.3, hip=0.28, over=0.2, layers=3, ragged=0.045)
    arch_door(P, m, hx, hy + hd / 2 + 0.02, z0, w=0.42, h=0.62, frame='oak', ironwork=False, door='planks', depth=0.1)
    for x in (-0.75, 0.75):
        window(P, m, hx + x * 0.9, hy + hd / 2 + 0.04, z0 + 0.55, w=0.18, h=0.2, kind='shutter')
    window(P, m, hx - hw / 2 - 0.04, hy + 0.3, z0 + 0.55, w=0.2, h=0.2, kind='shutter', facing='x')
    for x in (-hw / 2 - 0.05, hw / 2 + 0.05):  # roof props: forked posts holding the eaves
        for y in (hy + hd / 2 + 0.2,):
            post(P, m, hx + x * 0.9, y, 0, top + 0.02, 0.1, round_=True, rough=1.0)
            rope_lash(P, m, hx + x * 0.9, y, top - 0.15, r=0.05)
    beam(P, m, (hx - hw / 2 * 0.9, hy + hd / 2 + 0.2, top), (hx + hw / 2 * 0.9, hy + hd / 2 + 0.2, top), 0.1, rough=1.0)
    # carved ridge horns at the gable ends
    for sx in (-1, 1):
        x = hx + sx * (hw / 2 - 0.25)
        beam(P, m, (x, hy - 0.05, top + 1.22), (x + sx * 0.12, hy - 0.18, top + 1.5), 0.05, rough=1.0)
        beam(P, m, (x, hy + 0.05, top + 1.22), (x + sx * 0.12, hy + 0.18, top + 1.5), 0.05, rough=1.0)
    # open-sided work shelter on the right
    sx_, sy_ = -1.4, -0.5
    for x in (sx_ - 0.4, sx_ + 0.4):
        for y in (sy_ - 0.55, sy_ + 0.55):
            post(P, m, x, y, 0, 0.78, 0.085, round_=True, rough=1.0)
            rope_lash(P, m, x, y, 0.7, r=0.045)
    for y in (sy_ - 0.55, sy_ + 0.55):
        beam(P, m, (sx_ - 0.45, y, 0.78), (sx_ + 0.45, y, 0.78), 0.07, rough=1.0)
    thatch_roof(P, m, sx_, sy_, 0.85, 1.15, 0.78, 0.55, hip=0.5, over=0.14, layers=2, ragged=0.035)
    P.append(block('workbench', (0.5, 0.2, 0.05), (sx_, sy_ + 0.25, 0.34), m['planks'], bevel=0, axis=(1, 0, 0)))
    for dx in (-0.2, 0.2):
        post(P, m, sx_ + dx, sy_ + 0.25, 0, 0.32, 0.04, rough=0.8)
    yard_props(P, m, [('sacks', sx_ - 0.2, sy_ - 0.3, 0), ('baskets', sx_ + 0.1, sy_ - 0.32, 0), ('block', sx_ - 0.15, sy_ + 0.05, 0)])
    # a small store behind on the left, with its own thatch
    tx, ty = 1.45, -1.45
    z1 = foundation(P, m, tx, ty, 0.78, 0.62, h=0.1, rough=True, stones=False)
    t2 = timber_frame(P, m, tx, ty, 0.7, 0.55, z1, 0.55, infill='planks', t=0.07, studs=0.35, rough=1.0, braces=False)
    thatch_roof(P, m, tx, ty, 0.7, 0.55, t2, 0.55, hip=0.45, over=0.14, layers=2)
    # the bell, front left (towards the camera)
    patch(P, m, -1.35, 1.25, 0.42, 0.38, 'earth', z=0.005, wobble=0.15)
    bell_frame(P, m, -1.35, 1.25, 0.0, h=1.15, w=0.5, roof='thatch', rough=1.0)
    # the settlement's banner, tall and to the front right
    banner(P, m, 1.25, 1.45, 0.0, h=2.0, w=0.32, facing='x')
    post(P, m, 1.25, 1.45, 0, 0.1, 0.12, round_=True)
    cart(P, m, 0.75, 1.0, yaw=2.6, load='hay')
    haystack(P, m, 1.5, 0.75, r=0.28, h=0.5)
    haystack(P, m, -0.35, -1.65, r=0.25, h=0.42)
    # fence round the right-hand yard, firewood, chopping block, barrels, crates
    fence_pts = [(-0.9, -1.88), (-1.88, -1.88), (-1.88, -1.15)]
    railing(P, m, fence_pts, 0.0, h=0.3, t=0.04, every=0.3)
    yard_props(P, m, [('firewood', -1.35, -1.55, 0), ('barrels', -0.85, 1.35, 0.4), ('crates', 1.45, 0.55, 0.3),
                      ('sacks', -0.5, 1.55, 0), ('logs', 1.45, -0.55, 0), ('baskets', 0.9, 1.6, 0)])
    # a cooking fire ringed with stones
    fx, fy = 0.05, 1.35
    for i in range(8):
        a = i / 8 * 2 * math.pi
        o = sphere('firestone', 0.05, (fx + math.cos(a) * 0.15, fy + math.sin(a) * 0.15, 0.03), m['fieldstone'], seg=6, rings=4)
        P.append(o)
    for a in (0.3, 1.9, 3.6):
        P.append(tube('brand', (fx - math.cos(a) * 0.12, fy - math.sin(a) * 0.12, 0.03), (fx + math.cos(a) * 0.05, fy + math.sin(a) * 0.05, 0.1), 0.025, 0.02, m['oak'], seg=5))
    P.append(sphere('embers', 0.07, (fx, fy, 0.04), m['ember'], seg=8, rings=4, scale=(1, 1, 0.4)))
    return P


# ---------------------------------------------------------------- FEUDAL AGE
def feudal(m):
    """The same hall rebuilt for keeps: stone footings, a whitewashed jettied upper floor, shingle
    roofs, a covered porch, a timber belfry on a stone base and a small paved forecourt."""
    arch.seed(22)
    P = []
    patch(P, m, 0, 0.05, HALF * 0.97, HALF * 0.95, 'earth', wobble=0.08, seg=30)
    paving(P, m, 0, 1.15, 1.3, 1.1, 'cobble', z=0.012, kerb='fieldstone')
    hx, hy, hw, hd = 0.0, -0.3, 2.3, 1.35
    z0 = foundation(P, m, hx, hy, hw + 0.12, hd + 0.12, h=0.3, mat='fieldstone', rough=False, stones=False)
    t1 = timber_frame(P, m, hx, hy, hw, hd, z0, 0.78, infill='whitewash', t=0.075, studs=0.4, rough=0.35)
    # jettied upper floor: a little wider, close-studded
    P.append(block('jetty', (hw + 0.2, hd + 0.2, 0.08), (hx, hy, t1 + 0.04), m['oak'], bevel=0.01, axis=(1, 0, 0)))
    for i in range(9):  # joist ends under the jetty
        x = hx - hw / 2 + 0.1 + i * (hw - 0.2) / 8
        P.append(block('joist', (0.06, 0.08, 0.06), (x, hy + hd / 2 + 0.06, t1 - 0.02), m['oak'], bevel=0.005))
    t2 = timber_frame(P, m, hx, hy, hw + 0.16, hd + 0.16, t1 + 0.08, 0.66, infill='whitewash', t=0.065, studs=0.26, rough=0.3, rails=(0.45,))
    course_roof(P, m, hx, hy, hw + 0.16, hd + 0.16, t2, 1.05, mat='shingle', over=0.2, ridge_mat='oak')
    gable_end(P, m, hx, hy, hw + 0.16, hd + 0.16, t2, 1.05, mat='whitewash', timbers=True)
    # windows with shutters, both floors
    for x in (-0.8, -0.35, 0.35, 0.8):
        window(P, m, x, hy + hd / 2 + 0.13, t1 + 0.42, w=0.16, h=0.2, kind='shutter')
    for x in (-0.75, 0.75):
        window(P, m, x, hy + hd / 2 + 0.05, z0 + 0.42, w=0.18, h=0.22, kind='shutter')
    for y in (hy - 0.3, hy + 0.3):
        window(P, m, hx - hw / 2 - 0.13, y, t1 + 0.42, w=0.16, h=0.2, kind='shutter', facing='x')
    window(P, m, hx - hw / 2 - 0.05, hy, z0 + 0.42, w=0.18, h=0.22, kind='shutter', facing='x')
    # covered porch with its own little gable roof and a railing
    py0 = hy + hd / 2
    arch_door(P, m, hx, py0 + 0.03, z0, w=0.42, h=0.62, frame='oak', door='planks', depth=0.1)
    for sx in (-1, 1):
        post(P, m, hx + sx * 0.38, py0 + 0.6, 0.0, z0 + 0.82, 0.08, rough=0.3)
        beam(P, m, (hx + sx * 0.38, py0 + 0.6, z0 + 0.6), (hx + sx * 0.38, py0 + 0.02, z0 + 0.82), 0.05)
        railing(P, m, [(hx + sx * 0.38, py0 + 0.6), (hx + sx * 0.38, py0 + 0.08)], 0.02, h=0.24, t=0.03, every=0.13, turned=True)
    beam(P, m, (hx - 0.42, py0 + 0.6, z0 + 0.82), (hx + 0.42, py0 + 0.6, z0 + 0.82), 0.07)
    course_roof(P, m, hx, py0 + 0.33, 0.62, 0.84, z0 + 0.84, 0.36, mat='shingle', over=0.1, axis='y', ridge_mat='oak')
    gable_end(P, m, hx, py0 + 0.33, 0.62, 0.84, z0 + 0.84, 0.36, mat='whitewash', axis='y', timbers=True, t=0.04)
    P.append(block('porch_floor', (0.9, 0.62, 0.06), (hx, py0 + 0.32, 0.12), m['fieldstone'], bevel=0.01))
    # chimneys
    chimney(P, m, hx + 0.6, hy - 0.35, t2 + 0.3, 1.0, w=0.2, mat='fieldstone', pots=1)
    chimney(P, m, hx - 0.85, hy - 0.4, t2 + 0.2, 0.95, w=0.18, mat='fieldstone', pots=0)
    for x in (-0.6, 0.6):
        dormer(P, m, x, hy + 0.35, t2 + 0.3, w=0.26, h=0.24, roof='shingle', wall='whitewash')
    P.append(block('louvre', (0.26, 0.26, 0.2), (hx - 0.1, hy, t2 + 1.1), m['oak'], bevel=0.01))
    pyramid_roof(P, m, hx - 0.1, hy, t2 + 1.2, 0.3, 0.3, 0.25, mat='shingle', over=0.04, finial='bronze')
    wall_banner(P, m, hx - hw / 2 - 0.13, hy, t2 - 0.08, w=0.22, h=0.4, facing='x')
    # storehouse on the right, early terracotta roof, ridge front to back
    sx_, sy_ = 1.43, 0.05
    z2 = foundation(P, m, sx_, sy_, 0.82, 1.4, h=0.2, mat='fieldstone', rough=False, stones=False)
    t3 = timber_frame(P, m, sx_, sy_, 0.72, 1.3, z2, 0.72, infill='whitewash', t=0.065, studs=0.4, rough=0.35)
    course_roof(P, m, sx_, sy_, 0.72, 1.3, t3, 0.62, mat='terracotta', over=0.14, axis='y')
    gable_end(P, m, sx_, sy_, 0.72, 1.3, t3, 0.62, mat='whitewash', axis='y', timbers=True, t=0.05)
    arch_door(P, m, sx_, sy_ + 0.67, z2, w=0.36, h=0.52, frame='oak', door='planks', depth=0.08)
    P.append(block('hoist', (0.06, 0.4, 0.06), (sx_, sy_ + 0.8, t3 + 0.35), m['oak'], bevel=0.005))
    # belfry: stone base, open timber stage, shingle spire (where the A-frame stood)
    bx, by = -1.35, 1.25
    masonry(P, m, bx, by, 0.6, 0.6, 0.0, 0.6, 'fieldstone', plinth=None)
    for sx in (-1, 1):
        for sy in (-1, 1):
            post(P, m, bx + sx * 0.25, by + sy * 0.25, 0.6, 1.55, 0.08, rough=0.3)
        beam(P, m, (bx + sx * 0.25, by - 0.25, 0.75), (bx + sx * 0.25, by + 0.25, 1.4), 0.05)
        beam(P, m, (bx - 0.25, by + sx * 0.25, 0.75), (bx + 0.25, by + sx * 0.25, 1.4), 0.05)
    railing(P, m, [(bx - 0.27, by + 0.27), (bx + 0.27, by + 0.27), (bx + 0.27, by - 0.27)], 1.0, h=0.2, t=0.03, every=0.11, turned=True)
    P.append(block('bell_floor', (0.62, 0.62, 0.06), (bx, by, 0.63), m['planks'], bevel=0))
    P.append(tube('bell', (bx, by, 1.15), (bx, by, 1.38), 0.12, 0.07, m['bronze'], seg=12))
    P.append(tube('bell_lip', (bx, by, 1.13), (bx, by, 1.16), 0.135, 0.135, m['bronze'], seg=12))
    beam(P, m, (bx - 0.27, by, 1.5), (bx + 0.27, by, 1.5), 0.07)
    pyramid_roof(P, m, bx, by, 1.57, 0.62, 0.62, 0.85, mat='shingle', over=0.1, finial='bronze')
    banner(P, m, bx, by, 2.4, h=0.55, w=0.24, facing='x', knob='bronze')
    # a market stall in the forecourt, tall banner, supplies set in order
    stall(P, m, 1.05, 1.5, w=0.55, d=0.36, h=0.5, rot=-0.15)
    banner(P, m, -0.55, 1.75, 0.0, h=2.1, w=0.34, facing='x')
    railing(P, m, [(0.95, -1.85), (1.88, -1.85), (1.88, -0.8)], 0.0, h=0.3, t=0.035, every=0.25)
    yard_props(P, m, [('barrels', 1.15, -1.35, 0.3), ('crates', 0.5, -1.45, 0.2), ('sacks', -0.85, 1.5, 0),
                      ('firewood', -1.62, -0.35, 1.57), ('baskets', 0.45, 1.65, 0), ('barrel', -0.6, 1.35, 0),
                      ('block', -1.55, 0.25, 0), ('logs', -1.45, -1.45, 0)])
    cart(P, m, -1.6, 0.6, yaw=1.2, load='sacks')
    return P


# ---------------------------------------------------------------- CASTLE AGE
def castle(m):
    """A stone civic hall: limestone walls with sandstone dressings, terracotta roofs, an arched
    iron-bound entrance, buttresses, a stone bell tower, a round stair tower, an arcade to the
    stores and a paved courtyard with heraldry."""
    arch.seed(33)
    P = []
    paving(P, m, 0, 0.0, 3.8, 3.8, 'cobble', z=0.0, kerb='sandstone')
    hx, hy, hw, hd = 0.0, -0.3, 2.3, 1.4
    masonry(P, m, hx, hy, hw, hd, 0.02, 1.55, 'limestone', plinth='sandstone', cornice='sandstone', quoins='sandstone')
    string_course(P, m, hx, hy, hw, hd, 0.82, 'sandstone')
    top = 0.02 + 1.55
    course_roof(P, m, hx, hy, hw + 0.04, hd + 0.04, top, 1.05, mat='terracotta', over=0.16)
    gable_end(P, m, hx, hy, hw, hd, top, 1.05, mat='limestone')
    for sx in (-1, 1):  # coping and kneelers on the gables
        P.append(block('kneeler', (0.14, 0.16, 0.12), (hx + sx * hw / 2, hy + hd / 2 - 0.02, top + 0.05), m['sandstone'], bevel=0.01))
        P.append(block('kneeler', (0.14, 0.16, 0.12), (hx + sx * hw / 2, hy - hd / 2 + 0.02, top + 0.05), m['sandstone'], bevel=0.01))
    fy = hy + hd / 2
    arch_door(P, m, hx, fy + 0.02, 0.12, w=0.5, h=0.75, frame='sandstone', door='oak', depth=0.14, steps=2)
    for x in (-0.75, 0.75):
        window(P, m, x, fy + 0.02, 0.48, w=0.17, h=0.26, kind='arched')
        window(P, m, x, fy + 0.02, 1.15, w=0.17, h=0.3, kind='arched')
    window(P, m, 0, fy + 0.02, 1.2, w=0.22, h=0.3, kind='arched')
    for y in (hy - 0.35, hy + 0.35):
        window(P, m, hx - hw / 2 - 0.02, y, 1.15, w=0.16, h=0.3, kind='arched', facing='x')
        window(P, m, hx - hw / 2 - 0.02, y, 0.48, w=0.16, h=0.24, kind='arched', facing='x')
    for x in (-1.12, -0.42, 0.42, 1.12):
        buttress(P, m, x, fy, 0.02, 1.0, depth=0.2, wid=0.15, facing=(0, 1), mat='limestone')
    for y in (hy - 0.65, hy + 0.65):
        buttress(P, m, hx - hw / 2, y, 0.02, 1.0, depth=0.2, wid=0.15, facing=(-1, 0), mat='limestone')
    for x in (-0.38, 0.38):
        shield(P, m, x * 0.55 + (0.0 if x < 0 else 0.0), fy + 0.04, 1.0, s=0.18)
    wall_banner(P, m, -0.42, fy + 0.2, top - 0.08, w=0.22, h=0.55)
    wall_banner(P, m, 0.42, fy + 0.2, top - 0.08, w=0.22, h=0.55)
    chimney(P, m, hx + 0.65, hy - 0.4, top + 0.3, 1.0, w=0.22, mat='sandstone', pots=2, cap='limestone')
    chimney(P, m, hx - 0.65, hy - 0.4, top + 0.3, 1.0, w=0.22, mat='sandstone', pots=2, cap='limestone')
    # stores on the right reached by a covered arcade
    sx_, sy_ = 1.45, -0.55
    masonry(P, m, sx_, sy_, 0.72, 1.05, 0.02, 1.0, 'limestone', plinth='sandstone', cornice='sandstone')
    course_roof(P, m, sx_, sy_, 0.72, 1.05, 1.02, 0.6, mat='terracotta', over=0.12, axis='y')
    gable_end(P, m, sx_, sy_, 0.72, 1.05, 1.02, 0.6, mat='limestone', axis='y')
    arch_door(P, m, sx_, sy_ + 0.53, 0.04, w=0.36, h=0.55, frame='sandstone', door='planks', depth=0.1)
    ay = 0.55
    for x in (1.25, 1.55, 1.85):
        column(P, m, x, ay + 0.55, 0.02, 0.62, r=0.05)
    P.append(block('arcade_beam', (0.75, 0.12, 0.1), (1.55, ay + 0.55, 0.68), m['sandstone'], bevel=0.01))
    course_roof(P, m, 1.55, ay + 0.25, 0.75, 0.68, 0.7, 0.32, mat='terracotta', over=0.08, axis='x', courses=4)
    P.append(block('arcade_back', (0.75, 0.08, 0.68), (1.55, ay - 0.05, 0.36), m['limestone'], bevel=0.01))
    yard_props(P, m, [('barrels', 1.3, 0.75, 0.2), ('crates', 1.75, 0.7, 0.1)])
    # bell tower, front left (where the A-frame and the belfry stood)
    bx, by = -1.38, 1.22
    masonry(P, m, bx, by, 0.62, 0.62, 0.02, 1.9, 'limestone', plinth='sandstone', cornice='sandstone', quoins='sandstone')
    for k, z in enumerate((0.55, 1.15)):
        window(P, m, bx, by + 0.32, z, w=0.08, h=0.2, kind='slit')
        window(P, m, bx - 0.32, by, z + 0.2, w=0.08, h=0.2, kind='slit', facing='x')
    # open belfry stage with round arches on each face
    bz = 1.94
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(block('pier', (0.13, 0.13, 0.55), (bx + sx * 0.25, by + sy * 0.25, bz + 0.275), m['limestone'], bevel=0.01))
    _ring = arch._arch_ring
    _ring(P, m, bx, by + 0.27, bz + 0.42, 0.38, 0.17, 0.1, 'sandstone', False)
    _ring(P, m, bx - 0.27, by, bz + 0.42, 0.38, 0.17, 0.1, 'sandstone', False, facing='x')
    P.append(tube('bell', (bx, by, bz + 0.18), (bx, by, bz + 0.42), 0.13, 0.07, m['bronze'], seg=12))
    P.append(block('belfry_cap', (0.68, 0.68, 0.09), (bx, by, bz + 0.62), m['sandstone'], bevel=0.015))
    crenels(P, m, bx, by, 0.66, 0.66, bz + 0.66, size=0.1, gap=0.09)
    pyramid_roof(P, m, bx, by, bz + 0.68, 0.5, 0.5, 0.75, mat='terracotta', over=0.02, finial='bronze')
    banner(P, m, bx, by, bz + 1.4, h=0.5, w=0.24, facing='x')
    # round stair tower at the back left corner of the hall
    round_tower(P, m, hx - hw / 2 + 0.05, hy - hd / 2 + 0.05, 0.02, 0.3, 2.4, mat='limestone', roof='slate', roof_h=0.85, crenel=False)
    # heraldic banners flanking the courtyard, a well, tidy supplies
    banner(P, m, -0.55, 1.65, 0.0, h=1.9, w=0.34, facing='x')
    banner(P, m, 0.62, 1.65, 0.0, h=1.9, w=0.34, facing='x')
    P.append(tube('well', (0.25, 1.2, 0.0), (0.25, 1.2, 0.26), 0.17, 0.17, m['limestone'], seg=12))
    P.append(tube('water', (0.25, 1.2, 0.2), (0.25, 1.2, 0.25), 0.13, 0.13, m['glass'], seg=12))
    for s in (-1, 1):
        P.append(block('well_post', (0.04, 0.04, 0.42), (0.25 + s * 0.15, 1.2, 0.45), m['oak'], bevel=0))
    course_roof(P, m, 0.25, 1.2, 0.36, 0.3, 0.66, 0.16, mat='terracotta', over=0.04, courses=2)
    yard_props(P, m, [('sacks', -0.75, 1.15, 0), ('barrel', 1.0, 1.4, 0), ('crates', -1.75, -1.4, 0.3), ('barrels', -1.0, -1.55, 0.2)])
    return P


# ---------------------------------------------------------------- IMPERIAL AGE
def imperial(m):
    """The civic palace: a tall carved-stone hall with slate roofs, dormers and iron cresting,
    two gothic wings, a ceremonial porch, a clock tower with a spire where the old bell stood,
    corner turrets, statues, lamps and a refined forecourt."""
    arch.seed(44)
    P = []
    paving(P, m, 0, 0.0, 3.85, 3.85, 'cobble', kerb='sandstone')
    paving(P, m, 0, 1.25, 1.2, 1.25, 'limestone', z=0.025, th=0.03)
    hx, hy, hw, hd = 0.0, -0.35, 1.7, 1.5
    masonry(P, m, hx, hy, hw, hd, 0.02, 2.0, 'limestone', plinth='sandstone', cornice='sandstone', quoins='sandstone')
    string_course(P, m, hx, hy, hw, hd, 0.95, 'sandstone')
    top = 2.02
    balustrade(P, m, [(hx - hw / 2, hy + hd / 2 + 0.02), (hx + hw / 2, hy + hd / 2 + 0.02)], top + 0.02, h=0.17)
    course_roof(P, m, hx, hy, hw - 0.1, hd - 0.15, top + 0.04, 1.35, mat='slate', over=0.04, ridge_mat='iron')
    gable_end(P, m, hx, hy, hw - 0.1, hd - 0.15, top + 0.04, 1.35, mat='limestone')
    for i in range(9):  # iron cresting along the ridge
        x = hx - (hw - 0.2) / 2 + i * (hw - 0.2) / 8
        P.append(tube('crest', (x, hy, top + 1.4), (x, hy, top + 1.56), 0.012, 0.006, m['iron'], seg=4))
        P.append(sphere('crest_ball', 0.018, (x, hy, top + 1.54), m['bronze'], seg=6, rings=4))
    for x in (-0.45, 0.45):
        dormer(P, m, x, hy + 0.25, top + 0.35, w=0.3, h=0.3, roof='slate', wall='limestone')
    fy = hy + hd / 2
    for x in (-0.55, 0.55):
        window(P, m, x, fy + 0.02, 0.55, w=0.2, h=0.36, kind='gothic')
        window(P, m, x, fy + 0.02, 1.45, w=0.2, h=0.42, kind='gothic')
    for y in (hy - 0.4, hy + 0.4):
        window(P, m, hx - hw / 2 - 0.02, y, 1.45, w=0.18, h=0.4, kind='gothic', facing='x')
    for x in (-0.86, 0.86):  # buttresses with pinnacles
        buttress(P, m, x, fy, 0.02, 1.7, depth=0.22, wid=0.15, facing=(0, 1), mat='limestone', steps=3)
        P.append(block('pinnacle_base', (0.15, 0.15, 0.4), (x, fy + 0.06, top + 0.2), m['sandstone'], bevel=0.01))
        P.append(tube('pinnacle', (x, fy + 0.06, top + 0.4), (x, fy + 0.06, top + 0.85), 0.09, 0.0, m['limestone'], seg=4))
        P.append(sphere('finial', 0.03, (x, fy + 0.06, top + 0.86), m['bronze'], seg=6, rings=4))
    # ceremonial porch: projecting gabled bay with a pointed portal, rose window and statues
    px, py = 0.0, fy + 0.22
    masonry(P, m, px, py, 0.9, 0.44, 0.02, 1.55, 'limestone', plinth='sandstone', cornice='sandstone', quoins='sandstone')
    arch_door(P, m, px, py + 0.22, 0.1, w=0.5, h=0.95, frame='sandstone', door='oak', depth=0.16, pointed=True, steps=3)
    course_roof(P, m, px, py, 0.9, 0.44, 1.57, 0.55, mat='slate', over=0.06, axis='y', ridge_mat='iron')
    gable_end(P, m, px, py, 0.9, 0.44, 1.57, 0.55, mat='limestone', axis='y')
    P.append(tube('rose', (px, py + 0.23, 1.82), (px, py + 0.26, 1.82), 0.14, 0.14, m['sandstone'], seg=14))
    P.append(tube('rose_glass', (px, py + 0.25, 1.82), (px, py + 0.27, 1.82), 0.1, 0.1, m['glass'], seg=14))
    for sx in (-1, 1):
        P.append(tube('porch_pinnacle', (px + sx * 0.45, py + 0.2, 1.57), (px + sx * 0.45, py + 0.2, 2.05), 0.07, 0.0, m['limestone'], seg=4))
        P.append(sphere('finial', 0.025, (px + sx * 0.45, py + 0.2, 2.06), m['bronze'], seg=6, rings=4))
        statue(P, m, px + sx * 0.75, py + 0.5, 0.0, h=0.5)
        lamp_post(P, m, px + sx * 0.42, py + 1.05, 0.0)
    shield(P, m, px, py + 0.24, 1.3, s=0.2)
    # two wings, lower, slate roofs running front to back, gothic windows
    for sx in (-1, 1):
        wx = hx + sx * (hw / 2 + 0.33)
        if sx < 0:
            wy, wd = hy - 0.2, 1.0
        else:
            wy, wd = hy + 0.05, 1.5
        masonry(P, m, wx, wy, 0.66, wd, 0.02, 1.35, 'limestone', plinth='sandstone', cornice='sandstone')
        course_roof(P, m, wx, wy, 0.66, wd, 1.37, 0.65, mat='slate', over=0.06, axis='y', ridge_mat='iron')
        gable_end(P, m, wx, wy, 0.66, wd, 1.37, 0.65, mat='limestone', axis='y')
        window(P, m, wx, wy + wd / 2 + 0.02, 0.7, w=0.18, h=0.36, kind='gothic')
        P.append(tube('oculus', (wx, wy + wd / 2 + 0.01, 1.66), (wx, wy + wd / 2 + 0.04, 1.66), 0.08, 0.08, m['sandstone'], seg=10))
        wall_banner(P, m, wx, wy + wd / 2 + 0.02, 1.27, w=0.24, h=0.42)
    window(P, m, hx - hw / 2 - 0.66, hy - 0.2, 0.7, w=0.18, h=0.36, kind='gothic', facing='x')
    chimney(P, m, hx + hw / 2 + 0.33, hy - 0.45, 1.6, 0.7, w=0.2, mat='sandstone', pots=2, cap='limestone')
    # clock tower with spire, front left (the bell's place since the Dark Age)
    bx, by = -1.4, 1.2
    square_tower(P, m, bx, by, 0.02, 0.66, 2.7, mat='limestone', roof=None)
    string_course(P, m, bx, by, 0.66, 0.66, 1.0, 'sandstone')
    for z in (0.6,):
        window(P, m, bx, by + 0.34, z, w=0.14, h=0.32, kind='gothic')
        window(P, m, bx - 0.34, by, z, w=0.14, h=0.32, kind='gothic', facing='x')
    for face in ('y', 'x'):  # clock faces
        at = (bx, by + 0.345, 2.15) if face == 'y' else (bx - 0.345, by, 2.15)
        n = (0, 1, 0) if face == 'y' else (-1, 0, 0)
        P.append(tube('clock', at, (at[0] + n[0] * 0.03, at[1] + n[1] * 0.03, at[2]), 0.2, 0.2, m['sandstone'], seg=16))
        P.append(tube('clock_face', at, (at[0] + n[0] * 0.04, at[1] + n[1] * 0.04, at[2]), 0.16, 0.16, m['limestone'], seg=16))
        P.append(tube('hand', (at[0] + n[0] * 0.045, at[1] + n[1] * 0.045, at[2]), (at[0] + n[0] * 0.045 + (0.0 if face == 'y' else 0), at[1] + n[1] * 0.045, at[2] + 0.12), 0.012, 0.012, m['bronze'], seg=4))
        P.append(tube('hand', (at[0] + n[0] * 0.05, at[1] + n[1] * 0.05, at[2]), (at[0] + n[0] * 0.05 + (0.09 if face == 'y' else 0), at[1] + n[1] * 0.05 + (0.0 if face == 'y' else 0.09), at[2]), 0.012, 0.012, m['bronze'], seg=4))
    bz = 2.72
    crenels(P, m, bx, by, 0.7, 0.7, bz, size=0.1, gap=0.08, mat='sandstone')
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(tube('turret', (bx + sx * 0.33, by + sy * 0.33, bz - 0.2), (bx + sx * 0.33, by + sy * 0.33, bz + 0.25), 0.06, 0.06, m['limestone'], seg=8))
            P.append(tube('turret_cap', (bx + sx * 0.33, by + sy * 0.33, bz + 0.25), (bx + sx * 0.33, by + sy * 0.33, bz + 0.5), 0.075, 0.0, m['slate'], seg=8))
    P.append(tube('spire_base', (bx, by, bz), (bx, by, bz + 0.3), 0.26, 0.26, m['limestone'], seg=8))
    cone_roof(P, m, bx, by, bz + 0.3, 0.32, 1.45, mat='slate', seg=8, finial='bronze')
    banner(P, m, bx, by, bz + 1.85, h=0.45, w=0.22, facing='x')
    # round turrets at the back corners
    round_tower(P, m, hx - hw / 2 - 0.62, hy - 0.72, 0.02, 0.26, 2.1, mat='limestone', roof='slate', roof_h=0.8, crenel=False)
    round_tower(P, m, hx + hw / 2 + 0.62, hy - 0.72, 0.02, 0.26, 2.3, mat='limestone', roof='slate', roof_h=0.85, crenel=False)
    # banner poles on the forecourt, a fountain basin with a bronze figure
    banner(P, m, -0.8, 1.78, 0.0, h=2.0, w=0.36, facing='x', pole='iron')
    banner(P, m, 0.8, 1.78, 0.0, h=2.0, w=0.36, facing='x', pole='iron')
    P.append(tube('basin', (1.2, 1.25, 0.0), (1.2, 1.25, 0.16), 0.3, 0.3, m['sandstone'], seg=14))
    P.append(tube('basin_water', (1.2, 1.25, 0.12), (1.2, 1.25, 0.15), 0.25, 0.25, m['glass'], seg=14))
    P.append(tube('fountain', (1.2, 1.25, 0.15), (1.2, 1.25, 0.5), 0.05, 0.04, m['sandstone'], seg=8))
    P.append(sphere('fountain_top', 0.08, (1.2, 1.25, 0.52), m['bronze'], seg=8, rings=5))
    railing(P, m, [(-1.9, -1.9), (1.9, -1.9)], 0.02, h=0.22, t=0.018, every=0.12, mat='iron')
    return P


AGES = dict(dark=dark, feudal=feudal, castle=castle, imperial=imperial)


def triangles(objs):
    n = 0
    for o in objs:
        o.data.calc_loop_triangles()
        n += len(o.data.loop_triangles)
    return n


def export_model(name, P, src_dir=None, foot=3.9):
    """Join parts into one object named `name` and export public/models/<name>.json for the game.
    With src_dir, also write <name>.glb, two decimated LODs, a collision box and an editable .blend
    there. Shared by every age-by-age building script (towncenters.py, barracks.py)."""
    P = [o for o in P if o is not None]
    obj = join(name, P)
    bpy.context.view_layer.update()
    tris = triangles([obj])
    lo = [min(v.co[i] for v in obj.data.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in obj.data.vertices) for i in range(3)]
    print(f'{name}: {tris} triangles, {len(obj.data.materials)} materials, extent x {lo[0]:.2f}..{hi[0]:.2f} '
          f'y {lo[1]:.2f}..{hi[1]:.2f} z {lo[2]:.2f}..{hi[2]:.2f}')
    export(os.path.join(OUT, name + '.glb'), selection=[obj])
    if src_dir:
        os.makedirs(src_dir, exist_ok=True)
        collision_box(name + '_collision', foot, foot, hi[2] * 0.8)
        glb = dict(export_format='GLB', export_image_format='WEBP', export_image_quality=82, export_apply=True, export_yup=True,
                   use_selection=True)
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(src_dir, name + '.glb'), **glb)
        for lod, ratio in ((1, 0.45), (2, 0.15)):
            low = obj.copy()
            low.data = obj.data.copy()
            low.name = f'{name}_lod{lod}'
            bpy.context.collection.objects.link(low)
            mod = low.modifiers.new('decimate', 'DECIMATE')
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.ops.object.select_all(action='DESELECT')
            low.select_set(True)
            bpy.context.view_layer.objects.active = low
            bpy.ops.object.modifier_apply(modifier=mod.name)
            print(f'  lod{lod}: {triangles([low])} triangles')
            bpy.ops.export_scene.gltf(filepath=os.path.join(src_dir, f'{name}_lod{lod}.glb'), **glb)
            low.hide_set(True)
            low.hide_render = True
        bpy.ops.file.make_paths_relative()
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(src_dir, name + '.blend'), compress=True)


def build(age, source=False):
    reset()
    m = mats()
    export_model(f'town_center_{age}', AGES[age](m), SRC if source else None)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    for age in (args or list(AGES)):
        build(age, source='--source' in sys.argv)
