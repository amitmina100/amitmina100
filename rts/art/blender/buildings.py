"""Medieval buildings. Front faces Blender +Y (towards player 1's camera; the game turns
them for the other player). 'team_roof' and 'team_cloth' are tinted in game.
The mill's sails are a separate object named 'blades' that the game spins.
Run: python art/blender/buildings.py [name ...]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')
PI = math.pi


def M():
    return dict(
        stone=material('stone', tex='stone', scale=1.6),
        dstone=material('dstone', color=(0.42, 0.4, 0.37), tex='stone', scale=1.6),
        plaster=material('plaster', tex='plaster', scale=0.8),
        wood=material('wood', tex='wood', scale=1.5),
        roof=material('team_roof', tex='shingles', scale=1.4, normal=0.9),
        thatch=material('thatch', tex='thatch', scale=1.2, normal=0.8),
        team=material('team_cloth', color=(0.85, 0.85, 0.85), rough=0.9),
        dark=material('dark', color=(0.05, 0.05, 0.06), rough=0.3),
        iron=material('iron', color=(0.25, 0.25, 0.27), rough=0.4, metal=0.8),
        gold=material('goldtrim', color=(0.8, 0.6, 0.18), rough=0.35, metal=0.9),
        linen=material('linen', color=(0.82, 0.77, 0.64), rough=0.95),
        soil=material('soil', color=(0.3, 0.2, 0.12), rough=1.0),
        red=material('paint_red', color=(0.62, 0.1, 0.08), rough=0.8),
        white=material('paint_white', color=(0.85, 0.82, 0.74), rough=0.8),
        hay=material('hay', color=(0.85, 0.7, 0.35), tex='thatch', scale=2.5, normal=0.5),
        ore=material('ore', color=(0.95, 0.72, 0.2), rough=0.3, metal=0.9),
        rock=material('rock', color=(0.55, 0.54, 0.52), rough=0.9),
        canvas=material('canvas', color=(0.36, 0.25, 0.12), rough=0.95),
        dirt=material('dirt', color=(0.2, 0.14, 0.07), rough=1.0),
        sack=material('sack', color=(0.72, 0.6, 0.4), rough=1.0),
    )


# ---------------------------------------------------------------- helpers
def plinth(P, m, w, d, top=0.16):
    P.append(box('plinth', (w, d, 0.9), (0, 0, top - 0.45), m['stone'], bevel=0.04))


def merlons_rect(P, m, cx, cy, w, d, z, size=0.16, gap=0.14, mat='stone'):
    """Crenellations along the edge of a w x d rectangle (centre cx, cy) at height z."""
    step = size + gap
    for sy in (-1, 1):
        n = max(2, int(w / step))
        for i in range(n):
            x = cx - w / 2 + size / 2 + i * (w - size) / (n - 1)
            P.append(box('merlon', (size, size * 0.8, size * 1.2), (x, cy + sy * (d / 2 - size * 0.4), z + size * 0.6), m[mat], bevel=0.01))
    for sx in (-1, 1):
        n = max(2, int(d / step))
        for i in range(1, n - 1):
            y = cy - d / 2 + size / 2 + i * (d - size) / (n - 1)
            P.append(box('merlon', (size * 0.8, size, size * 1.2), (cx + sx * (w / 2 - size * 0.4), y, z + size * 0.6), m[mat], bevel=0.01))


def merlons_round(P, m, cx, cy, r, z, n=8, size=0.14, mat='stone'):
    for i in range(n):
        a = i / n * 2 * PI
        P.append(box('merlon', (size, size * 0.7, size * 1.2), (cx + math.cos(a) * r, cy + math.sin(a) * r, z + size * 0.6),
                     m[mat], bevel=0.01, rot=(0, 0, a + PI / 2)))


def round_tower(P, m, x, y, r, h, roof_h=0.8, base=0.0, merlons=True):
    P.append(cyl('tower', r, r * 0.92, h, (x, y, base + h / 2), m['stone'], seg=14))
    P.append(cyl('corbel', r * 0.92, r * 1.12, 0.12, (x, y, base + h + 0.06), m['dstone'], seg=14))
    if merlons:
        merlons_round(P, m, x, y, r * 1.02, base + h + 0.12, n=8, size=0.12 + r * 0.08)
    P.append(cyl('cone', r * 1.08, 0.0, roof_h, (x, y, base + h + 0.12 + roof_h / 2 + 0.06), m['roof'], seg=14))
    P.append(cyl('finial', 0.025, 0.01, 0.18, (x, y, base + h + 0.12 + roof_h + 0.12), m['iron'], seg=6))


def banner(P, m, x, y, z, h=1.1, w=0.26, facing='y'):
    """Pole with a team-coloured pennon."""
    P.append(cyl('pole', 0.022, 0.018, h, (x, y, z + h / 2), m['wood'], seg=6))
    P.append(sphere('knob', 0.035, (x, y, z + h + 0.02), m['gold'], seg=6, rings=4))
    if facing == 'y':
        P.append(box('pennon', (0.015, w * 1.4, w), (x, y + w * 0.72, z + h - w / 2 - 0.05), m['team'], bevel=0))
    else:
        P.append(box('pennon', (w * 1.4, 0.015, w), (x + w * 0.72, y, z + h - w / 2 - 0.05), m['team'], bevel=0))


def wall_banner(P, m, x, y, z, w=0.3, h=0.6):
    """Hanging team banner on a +Y facing wall, with a gold stripe and a swallowtail."""
    P.append(box('rod', (w + 0.08, 0.03, 0.03), (x, y + 0.03, z), m['wood'], bevel=0.005))
    P.append(box('banner', (w, 0.015, h), (x, y + 0.02, z - h / 2), m['team'], bevel=0))
    P.append(box('stripe', (w * 0.18, 0.02, h * 0.9), (x, y + 0.025, z - h / 2), m['gold'], bevel=0))
    for s in (-1, 1):
        P.append(box('tail', (w * 0.36, 0.015, w * 0.36), (x + s * w * 0.25, y + 0.02, z - h), m['team'], bevel=0, rot=(0, PI / 4, 0)))


def timber_block(P, m, cx, cy, w, d, h, z0, braces=True, front_door=None):
    """Plaster walls with an oak frame; returns the top height."""
    P.append(box('walls', (w, d, h), (cx, cy, z0 + h / 2), m['plaster'], bevel=0))
    t = 0.07
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('post', (t, t, h + 0.02), (cx + sx * w / 2, cy + sy * d / 2, z0 + h / 2), m['wood']))
    for z in (z0 + 0.03, z0 + h * 0.55, z0 + h):
        for sy in (-1, 1):
            P.append(box('beamx', (w + 0.04, t, t * 0.9), (cx, cy + sy * (d / 2 + 0.005), z), m['wood']))
        for sx in (-1, 1):
            P.append(box('beamy', (t, d + 0.04, t * 0.9), (cx + sx * (w / 2 + 0.005), cy, z), m['wood']))
    # studs on the long walls
    n = max(2, int(w / 0.45))
    for i in range(1, n):
        x = cx - w / 2 + i * w / n
        for sy in (-1, 1):
            P.append(box('stud', (t * 0.8, t * 0.8, h), (x, cy + sy * (d / 2 + 0.008), z0 + h / 2), m['wood']))
    if braces:
        for sy in (-1, 1):
            for sx in (-1, 1):
                L = math.hypot(w / n, h * 0.5)
                P.append(box('brace', (L, t * 0.7, t * 0.7), (cx + sx * (w / 2 - w / n / 2), cy + sy * (d / 2 + 0.012), z0 + h * 0.28),
                             m['wood'], rot=(0, sx * math.atan2(h * 0.5, w / n), 0)))
    return z0 + h


def gable_block(P, m, cx, cy, w, d, z, rh, roof='roof', over=0.18, gable_mat='plaster'):
    """Gable ends + roof (ridge along x) on top of walls w x d at height z."""
    for sx in (-1, 1):
        P.append(prism('gable', 0.04, d, rh, (cx + sx * w / 2, cy, z), m[gable_mat]))
    for o in gable_roof('roof', w + over * 2, d + over * 2.3, rh + 0.05, z - 0.04, m[roof], ridge_mat=m['wood']):
        o.location.x += cx
        o.location.y += cy
        bpy.context.view_layer.update()
        apply_transform(o)
        P.append(o)


def door(P, m, x, y, z, w=0.34, h=0.55, arch=True):
    P.append(box('door', (w, 0.05, h), (x, y + 0.02, z + h / 2), m['wood']))
    for i in range(1, 3):
        P.append(box('band', (w + 0.02, 0.06, 0.025), (x, y + 0.03, z + h * i / 3), m['iron'], bevel=0.003))
    if arch:
        P.append(cyl('arch', w / 2, w / 2, 0.05, (x, y + 0.02, z + h), m['wood'], seg=12, rot=(PI / 2, 0, 0)))
        P.append(box('jamb', (w + 0.12, 0.07, 0.07), (x, y + 0.03, z + h + w / 2 + 0.02), m['dstone'], bevel=0.01))


def window(P, m, x, y, z, w=0.16, h=0.18, axis='y'):
    if axis == 'y':
        P.append(box('glass', (w, 0.03, h), (x, y, z), m['dark'], bevel=0))
        P.append(box('sill', (w + 0.06, 0.06, 0.03), (x, y + 0.01, z - h / 2 - 0.01), m['wood']))
        for s in (-1, 1):
            P.append(box('shutter', (w * 0.5, 0.03, h + 0.02), (x + s * w * 0.78, y + 0.015, z), m['wood']))
    else:
        P.append(box('glass', (0.03, w, h), (x, y, z), m['dark'], bevel=0))
        P.append(box('sill', (0.06, w + 0.06, 0.03), (x, y, z - h / 2 - 0.01), m['wood']))


def barrel(P, m, x, y, z=0.16, r=0.12, h=0.3):
    P.append(cyl('barrel', r, r, h, (x, y, z + h / 2), m['wood'], seg=12))
    for zz in (z + h * 0.2, z + h * 0.8):
        P.append(cyl('hoop', r + 0.006, r + 0.006, 0.025, (x, y, zz), m['iron'], seg=12))


def crate(P, m, x, y, z=0.16, s=0.24, rot=0.0):
    P.append(box('crate', (s, s, s), (x, y, z + s / 2), m['wood'], bevel=0.015, rot=(0, 0, rot)))


def logs(P, m, x, y, z, n=6, L=0.9, r=0.07, axis='x'):
    k = 0
    row = 0
    while k < n:
        per = max(1, 3 - row)
        for i in range(per):
            if k >= n:
                break
            off = (i - (per - 1) / 2) * r * 2.05
            zz = z + r + row * r * 1.75
            if axis == 'x':
                P.append(cyl('log', r, r, L, (x, y + off, zz), m['wood'], seg=8, rot=(0, PI / 2, 0)))
            else:
                P.append(cyl('log', r, r, L, (x + off, y, zz), m['wood'], seg=8, rot=(PI / 2, 0, 0)))
            k += 1
        row += 1


def fence(P, m, pts, z=0.16, h=0.32, post_every=0.45):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        n = max(1, int(L / post_every))
        for i in range(n + 1):
            t = i / n
            P.append(box('post', (0.05, 0.05, h), (x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z + h / 2), m['wood'], bevel=0.006))
        ang = math.atan2(y1 - y0, x1 - x0)
        for zz in (z + h * 0.45, z + h * 0.85):
            P.append(box('rail', (L, 0.03, 0.035), ((x0 + x1) / 2, (y0 + y1) / 2, zz), m['wood'], bevel=0.004, rot=(0, 0, ang)))


def haybale(P, m, x, y, z=0.16, rot=0.0):
    P.append(box('hay', (0.34, 0.22, 0.2), (x, y, z + 0.1), m['hay'], bevel=0.03, rot=(0, 0, rot)))


def finish_export(name, P, extra=()):
    obj = join(name, P)
    export(os.path.join(OUT, name + '.glb'))


# ---------------------------------------------------------------- buildings
def town_center(m):
    P = []
    plinth(P, m, 3.9, 3.9, top=0.2)
    P.append(box('court', (3.5, 3.5, 0.04), (0, 0, 0.21), m['dstone'], bevel=0.01))
    # curtain walls along the back and sides
    wz, wh = 0.2, 1.0
    P.append(box('wall_back', (3.0, 0.24, wh), (0, -1.55, wz + wh / 2), m['stone'], bevel=0.02))
    for sx in (-1, 1):
        P.append(box('wall_side', (0.24, 3.0, wh), (sx * 1.55, 0, wz + wh / 2), m['stone'], bevel=0.02))
        merlons_rect(P, m, sx * 1.55, 0, 0.24, 2.6, wz + wh, size=0.13, gap=0.13)
    merlons_rect(P, m, 0, -1.55, 2.6, 0.24, wz + wh, size=0.13, gap=0.13)
    # central keep with crenellations and a hipped roof
    kz, kh = 0.2, 2.3
    P.append(box('keep', (1.5, 1.4, kh), (0, -0.45, kz + kh / 2), m['stone'], bevel=0.03))
    P.append(box('keep_corbel', (1.62, 1.52, 0.12), (0, -0.45, kz + kh + 0.06), m['dstone'], bevel=0.02))
    merlons_rect(P, m, 0, -0.45, 1.6, 1.5, kz + kh + 0.12, size=0.16, gap=0.16)
    P.append(cyl('keep_roof', 0.95, 0.0, 0.9, (0, -0.45, kz + kh + 0.6), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    banner(P, m, 0, -0.45, kz + kh + 1.0, h=0.8, w=0.3)
    for (x, z) in ((-0.4, 1.6), (0.4, 1.6), (0, 2.1)):
        window(P, m, x, 0.26, z, w=0.1, h=0.2)
    # front great hall, timber framed
    top = timber_block(P, m, 0, 0.6, 2.5, 1.0, 0.95, 0.24)
    gable_block(P, m, 0, 0.6, 2.5, 1.0, top, 0.6)
    door(P, m, 0, 1.1, 0.24, w=0.46, h=0.6)
    for x in (-0.8, 0.8):
        window(P, m, x, 1.11, 0.68)
        wall_banner(P, m, x * 0.5, 1.11, 0.98, w=0.22, h=0.32)
    P.append(box('steps', (0.7, 0.3, 0.1), (0, 1.3, 0.23), m['stone'], bevel=0.02))
    # corner towers
    for x, y in ((-1.55, -1.55), (1.55, -1.55), (-1.55, 1.55), (1.55, 1.55)):
        round_tower(P, m, x, y, 0.36, 1.75, roof_h=0.75, base=0.2)
    # yard props
    barrel(P, m, 1.1, 1.3, 0.22)
    barrel(P, m, 1.3, 1.15, 0.22, r=0.1, h=0.26)
    crate(P, m, -1.15, 1.25, 0.22, rot=0.3)
    crate(P, m, -1.1, 1.0, 0.22, s=0.18, rot=0.1)
    # well
    P.append(cyl('well', 0.2, 0.2, 0.28, (1.0, -0.1, 0.36), m['stone'], seg=12))
    P.append(cyl('water', 0.15, 0.15, 0.02, (1.0, -0.1, 0.49), m['dark'], seg=12))
    for s in (-1, 1):
        P.append(box('wpost', (0.04, 0.04, 0.45), (1.0 + s * 0.18, -0.1, 0.62), m['wood']))
    P.append(cyl('wroof', 0.28, 0.0, 0.2, (1.0, -0.1, 0.92), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    finish_export('town_center', P)


def town_center_dawn(m):
    """Dawn Age town center: a camp of timber and canvas around a raised log platform."""
    P = []
    # trodden patches of earth where people work (the rest stands on grass)
    for (x, y, sx, sy) in ((0, 0.9, 1.4, 1.6), (-1.35, 0.75, 1.1, 1.2), (1.35, 0.75, 1.1, 1.2), (1.3, -1.35, 1.1, 1.0), (-1.3, -1.4, 1.0, 1.0)):
        P.append(cyl('earth', 0.5, 0.5, 0.03, (x, y, 0.0), m['dirt'], seg=10, bevel=0, rot=(0, 0, 0.3)))
        bpy.context.view_layer.objects.active = P[-1]
        P[-1].scale = (sx, sy, 1)
        bpy.context.view_layer.update()
        apply_transform(P[-1])
    # central platform: log walls, a plank deck, a stake railing and a big tent
    px, py, pw, pd, ph = 0.0, -0.35, 1.8, 1.6, 0.6
    r = 0.075
    for row in range(4):
        z = 0.03 + r + row * r * 1.95
        for sy in (-1, 1):
            P.append(cyl('log', r, r, pw + 0.1, (px, py + sy * pd / 2, z), m['wood'], seg=8, rot=(0, PI / 2, 0)))
        for sx in (-1, 1):
            P.append(cyl('log', r, r, pd + 0.1, (px + sx * pw / 2, py, z + r * 0.97), m['wood'], seg=8, rot=(PI / 2, 0, 0)))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(cyl('corner', 0.1, 0.1, ph + 0.12, (px + sx * pw / 2, py + sy * pd / 2, (ph + 0.12) / 2), m['wood'], seg=8))
    P.append(box('deck', (pw + 0.12, pd + 0.12, 0.06), (px, py, ph), m['wood'], bevel=0))
    for i in range(9):
        x = px - pw / 2 + (i + 0.5) * pw / 9
        P.append(box('plank_gap', (0.012, pd + 0.1, 0.005), (x, py, ph + 0.032), m['dark'], bevel=0))
    # stake railing round the back and sides of the deck
    def stakes(x0, y0, x1, y1):
        L = math.hypot(x1 - x0, y1 - y0)
        n = max(2, int(L / 0.13))
        for i in range(n + 1):
            t = i / n
            x, y = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            hh = 0.3 + (i % 2) * 0.05
            P.append(cyl('stake', 0.03, 0.03, hh, (x, y, ph + hh / 2), m['wood'], seg=5))
            P.append(cyl('tip', 0.03, 0.0, 0.07, (x, y, ph + hh + 0.035), m['wood'], seg=5))
    e = 0.04
    stakes(px - pw / 2 + e, py - pd / 2 + e, px + pw / 2 - e, py - pd / 2 + e)
    stakes(px - pw / 2 + e, py - pd / 2 + e, px - pw / 2 + e, py + pd / 2 - e)
    stakes(px + pw / 2 - e, py - pd / 2 + e, px + pw / 2 - e, py + pd / 2 - e)
    for sx in (-1, 1):
        stakes(px + sx * (pw / 2 - e), py + pd / 2 - e, px + sx * 0.35, py + pd / 2 - e)
    # tent on the deck
    th = 0.95
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(cyl('tpost', 0.045, 0.045, th, (px + sx * 0.72, py + sy * 0.62, ph + th / 2), m['wood'], seg=6))
    tent_roof(P, m, px, py, 1.02, 0.85, ph + th)
    banner(P, m, px, py, ph + th + 0.85, h=0.6, w=0.24)
    # hanging cloth walls at the back of the tent
    P.append(box('wall_cloth', (1.44, 0.02, th * 0.75), (px, py - 0.62, ph + th * 0.62), m['canvas'], bevel=0))
    P.append(box('wall_stripe', (1.44, 0.025, 0.07), (px, py - 0.61, ph + th * 0.32), m['team'], bevel=0))
    # ramp up to the deck
    L = 0.95
    ang = math.atan2(ph, L)
    P.append(box('ramp', (0.55, math.hypot(L, ph), 0.05), (px, py + pd / 2 + L / 2, ph / 2), m['wood'], bevel=0, rot=(ang, 0, 0)))
    for i in range(6):
        t = (i + 0.5) / 6
        P.append(box('cleat', (0.55, 0.03, 0.025), (px, py + pd / 2 + L * (1 - t), ph * t + 0.035), m['wood'], bevel=0, rot=(ang, 0, 0)))
    # three open pavilions with stores
    pavilion(P, m, -1.35, 0.75, 0.95, 1.05, 0.7)
    pavilion(P, m, 1.35, 0.75, 0.95, 1.05, 0.7)
    pavilion(P, m, 1.3, -1.35, 1.0, 0.85, 0.66, roof_h=0.4)
    logs(P, m, -1.35, 0.75, 0.025, n=6, L=0.8, r=0.07)
    for i, (x, y) in enumerate(((1.15, 0.55), (1.45, 0.6), (1.3, 0.9), (1.55, 0.95), (1.1, 0.95))):
        sack(P, m, x, y, s=0.95 + (i % 2) * 0.15)
    haybale(P, m, 1.15, -1.3, 0.02, rot=0.2)
    haybale(P, m, 1.5, -1.45, 0.02, rot=-0.1)
    haybale(P, m, 1.32, -1.35, 0.22, rot=0.05)
    # odds and ends in the yard
    barrel(P, m, -0.95, -1.35, 0.025)
    barrel(P, m, -1.2, -1.5, 0.025, r=0.1, h=0.26)
    crate(P, m, -1.5, -1.25, 0.025, rot=0.4)
    crate(P, m, -1.55, -1.55, 0.025, s=0.2, rot=0.1)
    crate(P, m, -1.5, -1.25, 0.265, s=0.18, rot=0.7)
    # cooking fire ringed with stones
    fx, fy = -0.55, 1.45
    for i in range(8):
        a = i / 8 * 2 * PI
        P.append(sphere('firestone', 0.06, (fx + math.cos(a) * 0.17, fy + math.sin(a) * 0.17, 0.05), m['rock'], seg=6, rings=4))
    for a in (0.3, 1.9, 3.6):
        P.append(cyl('brand', 0.03, 0.03, 0.3, (fx, fy, 0.08), m['wood'], seg=5, rot=(0.25, 0, a)))
    P.append(sphere('embers', 0.08, (fx, fy, 0.06), m['red'], seg=6, rings=4, scale=(1, 1, 0.5)))
    # a corner fence and a front banner pole
    fence(P, m, [(-1.9, -0.3), (-1.9, -1.9), (-0.3, -1.9)], z=0.02, h=0.3)
    banner(P, m, 0.65, 1.6, 0.02, h=1.0)
    finish_export('town_center_dawn', P)


def mill(m):
    P = []
    plinth(P, m, 1.8, 1.8)
    P.append(cyl('base', 0.66, 0.7, 0.35, (0, 0, 0.33), m['stone'], seg=16))
    P.append(cyl('body', 0.52, 0.62, 1.35, (0, 0, 1.17), m['plaster'], seg=16))
    for i in range(8):
        a = i / 8 * 2 * PI
        P.append(box('rib', (0.06, 0.06, 1.37), (math.cos(a) * 0.575, math.sin(a) * 0.575, 1.17), m['wood'],
                     rot=(math.sin(a) * 0.065, -math.cos(a) * 0.065, 0)))
    P.append(cyl('band', 0.55, 0.55, 0.07, (0, 0, 1.85), m['wood'], seg=16))
    P.append(cyl('cap', 0.6, 0.0, 0.85, (0, 0, 2.3), m['thatch'], seg=16))
    P.append(cyl('capring', 0.6, 0.6, 0.06, (0, 0, 1.9), m['wood'], seg=16))
    door(P, m, 0, 0.6, 0.5, w=0.26, h=0.42)
    window(P, m, 0.25, 0.55, 1.35, w=0.1, h=0.14)
    # axle housing on the front
    P.append(box('axle_box', (0.16, 0.3, 0.16), (0, 0.6, 1.72), m['wood']))
    # sacks of grain and a hand cart
    for i, (x, y) in enumerate(((-0.62, 0.66), (-0.45, 0.72), (-0.55, 0.52))):
        P.append(sphere('sack', 0.11, (x, y, 0.27), m['linen'], seg=8, rings=6, scale=(1, 1, 1.15)))
    P.append(box('cart', (0.4, 0.24, 0.12), (0.6, 0.55, 0.36), m['wood'], bevel=0.01))
    for s in (-1, 1):
        P.append(cyl('wheel', 0.13, 0.13, 0.03, (0.6 + s * 0.0, 0.55 + s * 0.14, 0.3), m['wood'], seg=10, rot=(PI / 2, 0, 0)))
    P.append(box('handle', (0.5, 0.02, 0.02), (0.75, 0.55, 0.42), m['wood'], rot=(0, -0.3, 0)))
    banner(P, m, -0.75, -0.6, 0.16, h=1.2)
    obj = join('mill', P)
    # sails: separate object spinning about the Y axis
    S = []
    S.append(cyl('hub', 0.08, 0.08, 0.12, (0, 0, 0), m['wood'], seg=10, rot=(PI / 2, 0, 0)))
    for i in range(4):
        a = i / 4 * 2 * PI + PI / 4
        c, s = math.cos(a), math.sin(a)
        S.append(box('spar', (0.05, 0.04, 1.15), (c * 0.57, 0.05, s * 0.57), m['wood'], rot=(0, -(a - PI / 2), 0)))
        S.append(box('sail', (0.24, 0.015, 0.85), (c * 0.66 + math.cos(a + PI / 2) * 0.13, 0.07, s * 0.66 + math.sin(a + PI / 2) * 0.13),
                     m['linen'], bevel=0, rot=(0, -(a - PI / 2), 0)))
        for k in range(4):
            r = 0.3 + k * 0.24
            S.append(box('lath', (0.3, 0.02, 0.025), (c * r + math.cos(a + PI / 2) * 0.12, 0.08, s * r + math.sin(a + PI / 2) * 0.12),
                         m['wood'], bevel=0, rot=(0, -(a - PI / 2), 0)))
    blades = join('blades', S)
    blades.location = (0, 0.78, 1.72)
    export(os.path.join(OUT, 'mill.glb'))


def tent_roof(P, m, cx, cy, half, h, z, trim=True):
    """Square canvas pyramid with a team-coloured scalloped valance."""
    r = half * math.sqrt(2)
    P.append(cyl('tent', r, 0.0, h, (cx, cy, z + h / 2), m['canvas'], seg=4, rot=(0, 0, PI / 4), bevel=0))
    P.append(cyl('tent_cap', 0.06, 0.03, 0.12, (cx, cy, z + h + 0.02), m['wood'], seg=6))
    if trim:
        valance(P, m, cx, cy, half * 2, half * 2, z)


def valance(P, m, cx, cy, w, d, z, drop=0.1, teeth=True):
    """Team cloth band hanging from the roof edge all round, with scallops below it."""
    for sy in (-1, 1):
        P.append(box('valance', (w, 0.02, drop), (cx, cy + sy * d / 2, z - drop / 2), m['team'], bevel=0))
    for sx in (-1, 1):
        P.append(box('valance', (0.02, d, drop), (cx + sx * w / 2, cy, z - drop / 2), m['team'], bevel=0))
    if not teeth:
        return
    t = 0.07
    for sy in (-1, 1):
        n = max(2, int(w / (t * 1.6)))
        for i in range(n):
            x = cx - w / 2 + (i + 0.5) * w / n
            P.append(box('scallop', (t, 0.018, t), (x, cy + sy * d / 2, z - drop), m['team'], bevel=0, rot=(0, PI / 4, 0)))
    for sx in (-1, 1):
        n = max(2, int(d / (t * 1.6)))
        for i in range(n):
            y = cy - d / 2 + (i + 0.5) * d / n
            P.append(box('scallop', (0.018, t, t), (cx + sx * w / 2, y, z - drop), m['team'], bevel=0, rot=(PI / 4, 0, 0)))


def pavilion(P, m, cx, cy, w, d, h, roof_h=0.45):
    """Open canvas pavilion on four poles with a gable roof (ridge along x)."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(cyl('pole', 0.035, 0.035, h, (cx + sx * w / 2, cy + sy * d / 2, h / 2), m['wood'], seg=6))
    for o in gable_roof('canvas', w + 0.24, d + 0.3, roof_h, h, m['canvas'], thick=0.04):
        o.location.x += cx
        o.location.y += cy
        bpy.context.view_layer.update()
        apply_transform(o)
        P.append(o)
    for sx in (-1, 1):
        P.append(prism('gable', 0.02, d + 0.22, roof_h * 0.92, (cx + sx * (w / 2 + 0.1), cy, h + 0.03), m['canvas']))
    # team bands along the eaves, and a ridge pole
    for sy in (-1, 1):
        P.append(box('valance', (w + 0.26, 0.02, 0.09), (cx, cy + sy * (d / 2 + 0.15), h - 0.03), m['team'], bevel=0))
        n = int((w + 0.26) / 0.11)
        for i in range(n):
            x = cx - (w + 0.26) / 2 + (i + 0.5) * (w + 0.26) / n
            P.append(box('scallop', (0.065, 0.018, 0.065), (x, cy + sy * (d / 2 + 0.15), h - 0.08), m['team'], bevel=0, rot=(0, PI / 4, 0)))
    P.append(cyl('ridge', 0.025, 0.025, w + 0.36, (cx, cy, h + roof_h + 0.04), m['wood'], seg=6, rot=(0, PI / 2, 0)))


def sack(P, m, x, y, z=0.02, s=1.0):
    P.append(sphere('sack', 0.11 * s, (x, y, z + 0.1 * s), m['sack'], seg=8, rings=6, scale=(1, 0.85, 1.05)))
    P.append(cyl('tie', 0.03 * s, 0.02 * s, 0.05 * s, (x, y, z + 0.22 * s), m['sack'], seg=6))


def shed(P, m, cx, cy, w, d, h, roof='thatch', back_wall=True):
    """Open timber shed: posts, a plank back wall and a gable roof."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('post', (0.08, 0.08, h), (cx + sx * w / 2, cy + sy * d / 2, 0.16 + h / 2), m['wood'], bevel=0.01))
    for sy in (-1, 1):
        P.append(box('plate', (w + 0.1, 0.08, 0.08), (cx, cy + sy * d / 2, 0.16 + h), m['wood'], bevel=0.01))
    for sx in (-1, 1):
        P.append(box('tie', (0.08, d + 0.1, 0.08), (cx + sx * w / 2, cy, 0.16 + h), m['wood'], bevel=0.01))
    if back_wall:
        for i in range(int(h / 0.14)):
            P.append(box('plank', (w, 0.04, 0.12), (cx, cy - d / 2, 0.22 + i * 0.14), m['wood'], bevel=0.008))
    for o in gable_roof('roof', w + 0.3, d + 0.4, 0.5, 0.16 + h, m[roof], ridge_mat=m['wood']):
        o.location.x += cx
        o.location.y += cy
        bpy.context.view_layer.update()
        apply_transform(o)
        P.append(o)
    for sx in (-1, 1):
        P.append(prism('gable', 0.04, d, 0.48, (cx + sx * w / 2, cy, 0.16 + h + 0.04), m['wood']))


def lumber_camp(m):
    P = []
    plinth(P, m, 1.85, 1.85)
    P.append(box('yard', (1.8, 1.8, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    shed(P, m, 0, -0.35, 1.5, 0.9, 0.85)
    logs(P, m, 0, -0.4, 0.17, n=6, L=1.25, r=0.085)
    # chopping block, axe and split wood
    P.append(cyl('block', 0.15, 0.17, 0.22, (0.45, 0.5, 0.28), m['wood'], seg=10))
    P.append(cyl('haft', 0.015, 0.015, 0.4, (0.45, 0.42, 0.52), m['wood'], seg=6, rot=(0.5, 0, 0)))
    P.append(box('axehead', (0.02, 0.1, 0.08), (0.45, 0.52, 0.38), m['iron'], bevel=0.005))
    for i in range(5):
        P.append(box('split', (0.06, 0.06, 0.24), (0.1 + i * 0.07, 0.62, 0.3), m['wood'], bevel=0.008, rot=(0, (i - 2) * 0.12, 0)))
    # saw horse
    for s in (-1, 1):
        P.append(box('leg', (0.03, 0.03, 0.34), (-0.55 + s * 0.2, 0.45, 0.32), m['wood'], rot=(0.35, 0, 0)))
        P.append(box('leg', (0.03, 0.03, 0.34), (-0.55 + s * 0.2, 0.55, 0.32), m['wood'], rot=(-0.35, 0, 0)))
    P.append(cyl('sawlog', 0.07, 0.07, 0.7, (-0.55, 0.5, 0.5), m['wood'], seg=8, rot=(0, PI / 2, 0)))
    P.append(box('saw', (0.5, 0.01, 0.08), (-0.55, 0.5, 0.62), m['iron'], bevel=0))
    banner(P, m, 0.82, 0.8, 0.16, h=1.1)
    finish_export('lumber_camp', P)


def mining_camp(m):
    P = []
    plinth(P, m, 1.85, 1.85)
    P.append(box('yard', (1.8, 1.8, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    shed(P, m, -0.1, -0.35, 1.4, 0.9, 0.8)
    # ore pile under the shed
    for i, (x, y, r) in enumerate(((-0.4, -0.4, 0.2), (-0.1, -0.45, 0.24), (0.25, -0.4, 0.18), (0.0, -0.2, 0.15))):
        P.append(sphere('rock', r, (x, y, 0.17 + r * 0.5), m['rock'], seg=6, rings=4, scale=(1.2, 1, 0.7)))
    for x, y in ((-0.25, -0.3), (0.1, -0.25), (-0.05, -0.55)):
        P.append(sphere('nugget', 0.06, (x, y, 0.36), m['ore'], seg=5, rings=3))
    # mine cart full of ore
    P.append(box('cart', (0.5, 0.32, 0.22), (0.35, 0.45, 0.4), m['wood'], bevel=0.015))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(cyl('wheel', 0.08, 0.08, 0.04, (0.35 + sx * 0.17, 0.45 + sy * 0.18, 0.26), m['iron'], seg=10, rot=(PI / 2, 0, 0)))
    for i in range(5):
        P.append(sphere('cartore', 0.07, (0.2 + (i % 3) * 0.13, 0.4 + (i // 3) * 0.1, 0.53), m['ore'] if i % 2 else m['rock'], seg=5, rings=3))
    # tools: pick and shovel against a barrel, lantern post
    barrel(P, m, -0.6, 0.55, 0.17)
    P.append(cyl('pickhaft', 0.014, 0.014, 0.5, (-0.4, 0.6, 0.4), m['wood'], seg=6, rot=(0, 0.3, 0)))
    P.append(box('pick', (0.26, 0.03, 0.03), (-0.33, 0.6, 0.64), m['iron'], bevel=0.005, rot=(0, 0.3, 0)))
    P.append(cyl('lpost', 0.025, 0.025, 0.9, (0.8, 0.8, 0.61), m['wood'], seg=6))
    P.append(box('lantern', (0.08, 0.08, 0.1), (0.8, 0.72, 0.98), m['ore'], bevel=0.01))
    banner(P, m, -0.82, 0.82, 0.16, h=1.1)
    finish_export('mining_camp', P)


def farm(m):
    P = []
    P.append(box('field', (2.9, 2.9, 0.4), (0, 0, -0.16), m['soil'], bevel=0.04))
    for i in range(6):
        P.append(box('furrow', (2.6, 0.2, 0.06), (0, -1.2 + i * 0.48, 0.05), m['soil'], bevel=0.03))
    # wattle fence round three sides, open at the front
    e = 1.42
    fence(P, m, [(-e, e - 0.5), (-e, -e), (e, -e), (e, e - 0.5)], z=0.0, h=0.28)
    # scarecrow in team colours
    P.append(cyl('scpost', 0.02, 0.02, 0.9, (1.05, 1.05, 0.45), m['wood'], seg=5))
    P.append(box('scarm', (0.45, 0.03, 0.03), (1.05, 1.05, 0.7), m['wood']))
    P.append(box('scshirt', (0.22, 0.1, 0.26), (1.05, 1.05, 0.62), m['team'], bevel=0.02))
    P.append(sphere('schead', 0.08, (1.05, 1.05, 0.86), m['linen'], seg=8, rings=6))
    P.append(cyl('schat', 0.13, 0.03, 0.08, (1.05, 1.05, 0.94), m['hay'], seg=10))
    P.append(cyl('haystack', 0.25, 0.04, 0.45, (-1.15, 1.15, 0.22), m['hay'], seg=10))
    finish_export('farm', P)


def barracks(m):
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('yard', (2.7, 2.7, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    # stone ground floor, jettied timber upper floor
    P.append(box('ground', (2.3, 1.4, 0.8), (0, -0.55, 0.56), m['stone'], bevel=0.03))
    top = timber_block(P, m, 0, -0.55, 2.45, 1.55, 0.6, 0.96)
    gable_block(P, m, 0, -0.55, 2.45, 1.55, top, 0.7)
    door(P, m, 0, 0.16, 0.16, w=0.5, h=0.55)
    for x in (-0.75, 0.75):
        window(P, m, x, 0.25, 1.25)
        P.append(box('slit', (0.06, 0.03, 0.24), (x, 0.16, 0.6), m['dark'], bevel=0))
    wall_banner(P, m, -0.45, 0.17, 0.92, w=0.24, h=0.4)
    wall_banner(P, m, 0.45, 0.17, 0.92, w=0.24, h=0.4)
    # training yard: weapon rack, practice dummy, shields
    P.append(box('rack', (0.9, 0.05, 0.05), (-0.75, 0.95, 0.62), m['wood']))
    P.append(box('rackbase', (0.9, 0.2, 0.04), (-0.75, 0.95, 0.19), m['wood']))
    for s in (-1, 1):
        P.append(box('rackpost', (0.05, 0.05, 0.5), (-0.75 + s * 0.42, 0.95, 0.42), m['wood']))
    for i in range(5):
        P.append(cyl('spear', 0.012, 0.012, 0.8, (-1.1 + i * 0.17, 0.97, 0.56), m['wood'], seg=5, rot=(0.12, 0, 0)))
        P.append(cyl('spearhead', 0.025, 0.0, 0.1, (-1.1 + i * 0.17, 0.92, 0.99), m['iron'], seg=4, rot=(0.12, 0, 0)))
    P.append(cyl('dummy_post', 0.03, 0.03, 0.8, (0.8, 0.85, 0.56), m['wood'], seg=6))
    P.append(cyl('dummy', 0.13, 0.1, 0.32, (0.8, 0.85, 0.75), m['hay'], seg=8))
    P.append(sphere('dummy_head', 0.09, (0.8, 0.85, 0.99), m['linen'], seg=8, rings=6))
    P.append(box('dummy_arm', (0.5, 0.05, 0.05), (0.8, 0.85, 0.83), m['wood']))
    P.append(cyl('shield', 0.14, 0.14, 0.03, (0.4, 1.15, 0.3), m['team'], seg=14, rot=(1.2, 0, 0)))
    P.append(sphere('boss', 0.03, (0.4, 1.17, 0.31), m['iron'], seg=6, rings=4))
    banner(P, m, 1.25, -1.25, 0.16, h=1.6, w=0.32)
    banner(P, m, -1.25, -1.25, 0.16, h=1.6, w=0.32)
    finish_export('barracks', P)


def archery_range(m):
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('yard', (2.7, 2.7, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    shed(P, m, 0, -0.75, 2.4, 1.0, 1.0, roof='roof')
    for x in (-0.8, 0.8):
        wall_banner(P, m, x, -1.22, 1.05, w=0.24, h=0.4)
    # bow rack and quivers under the shed
    for i in range(4):
        P.append(box('bowstave', (0.02, 0.03, 0.75), (-0.9 + i * 0.16, -1.15, 0.58), m['wood'], bevel=0.004, rot=(0.15, 0, 0)))
    barrel(P, m, 0.7, -0.9, 0.17, r=0.1, h=0.28)
    for i in range(6):
        P.append(cyl('arrow', 0.006, 0.006, 0.4, (0.66 + (i % 3) * 0.04, -0.9 + (i // 3) * 0.05, 0.55), m['wood'], seg=4))
    # three straw butts with painted targets, facing the shed
    for x in (-0.85, 0, 0.85):
        P.append(cyl('butt', 0.27, 0.27, 0.2, (x, 1.0, 0.5), m['hay'], seg=14, rot=(PI / 2, 0, 0)))
        for r, mat, dy in ((0.22, 'white', 0.105), (0.15, 'red', 0.11), (0.07, 'white', 0.115), (0.03, 'gold', 0.12)):
            P.append(cyl('ring', r, r, 0.01, (x, 1.0 + dy, 0.5), m[mat], seg=14, rot=(PI / 2, 0, 0)))
        for s in (-1, 1):
            P.append(box('easel', (0.04, 0.04, 0.6), (x + s * 0.18, 0.92, 0.42), m['wood'], rot=(-0.2, s * 0.12, 0)))
        P.append(cyl('stuck', 0.006, 0.006, 0.3, (x + 0.06, 1.18, 0.55), m['wood'], seg=4, rot=(PI / 2 + 0.1, 0, 0)))
    fence(P, m, [(-1.35, 1.35), (1.35, 1.35)], z=0.17, h=0.3)
    banner(P, m, 1.3, 0.2, 0.16, h=1.3)
    finish_export('archery_range', P)


def stable(m):
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('yard', (2.7, 2.7, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    P.append(box('footing', (2.4, 1.4, 0.25), (0, -0.6, 0.29), m['stone'], bevel=0.02))
    # timber barn: plank walls
    P.append(box('barn', (2.3, 1.3, 0.85), (0, -0.6, 0.83), m['wood'], bevel=0.01))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('post', (0.09, 0.09, 1.0), (sx * 1.15, -0.6 + sy * 0.65, 0.75), m['wood'], bevel=0.01))
    for o in gable_roof('roof', 2.65, 1.75, 0.75, 1.25, m['roof'], ridge_mat=m['wood']):
        o.location.y -= 0.6
        bpy.context.view_layer.update()
        apply_transform(o)
        P.append(o)
    for sx in (-1, 1):
        P.append(prism('gable', 0.04, 1.3, 0.72, (sx * 1.15, -0.6, 1.25), m['wood']))
    # three stall half-doors and a hayloft door
    for x in (-0.72, 0, 0.72):
        P.append(box('stall', (0.5, 0.04, 0.42), (x, 0.06, 0.42), m['wood']))
        P.append(box('stall_x', (0.6, 0.03, 0.04), (x, 0.09, 0.42), m['wood'], rot=(0, 0.7, 0)))
        P.append(box('stall_dark', (0.5, 0.03, 0.3), (x, 0.055, 0.82), m['dark'], bevel=0))
    P.append(box('loft', (0.36, 0.04, 0.3), (0, 0.06, 1.42), m['dark'], bevel=0))
    P.append(box('beam_out', (0.06, 0.4, 0.06), (0, 0.15, 1.72), m['wood']))
    # paddock fence, trough and hay
    fence(P, m, [(-1.35, 0.3), (-1.35, 1.35), (1.35, 1.35), (1.35, 0.3)], z=0.17, h=0.34)
    P.append(box('trough', (0.6, 0.22, 0.16), (-0.6, 0.75, 0.25), m['wood'], bevel=0.015))
    P.append(box('trough_water', (0.52, 0.15, 0.02), (-0.6, 0.75, 0.33), m['dark'], bevel=0))
    haybale(P, m, 0.7, 0.7)
    haybale(P, m, 0.95, 0.65, rot=0.4)
    haybale(P, m, 0.8, 0.68, z=0.36, rot=0.2)
    banner(P, m, 1.25, -1.3, 0.16, h=1.5)
    finish_export('stable', P)


def tower(m):
    P = []
    plinth(P, m, 1.8, 1.8)
    P.append(cyl('base', 0.68, 0.62, 0.3, (0, 0, 0.31), m['dstone'], seg=16))
    P.append(cyl('shaft', 0.58, 0.5, 2.6, (0, 0, 1.75), m['stone'], seg=16))
    # wooden hoarding with a team roof on top
    P.append(cyl('corbel', 0.5, 0.66, 0.16, (0, 0, 3.12), m['dstone'], seg=16))
    P.append(cyl('hoarding', 0.66, 0.66, 0.42, (0, 0, 3.41), m['wood'], seg=16))
    for i in range(12):
        a = i / 12 * 2 * PI
        P.append(box('hoardpost', (0.06, 0.06, 0.44), (math.cos(a) * 0.67, math.sin(a) * 0.67, 3.41), m['wood'], rot=(0, 0, a)))
        P.append(box('loop', (0.04, 0.03, 0.14), (math.cos(a + PI / 12) * 0.665, math.sin(a + PI / 12) * 0.665, 3.45), m['dark'],
                     bevel=0, rot=(0, 0, a + PI / 12 + PI / 2)))
    P.append(cyl('roof', 0.8, 0.0, 1.0, (0, 0, 4.12), m['roof'], seg=16))
    P.append(cyl('finial', 0.03, 0.01, 0.2, (0, 0, 4.7), m['iron'], seg=6))
    banner(P, m, 0, 0, 4.6, h=0.55, w=0.24)
    # arrow slits and a door
    for z in (1.4, 2.3):
        for a in (PI / 2, PI / 2 + 1.6, PI / 2 - 1.6):
            P.append(box('slit', (0.05, 0.04, 0.26), (math.cos(a) * 0.55, math.sin(a) * 0.55, z), m['dark'], bevel=0, rot=(0, 0, a + PI / 2)))
    door(P, m, 0, 0.6, 0.46, w=0.3, h=0.42)
    P.append(box('stair', (0.42, 0.3, 0.14), (0, 0.78, 0.37), m['stone'], bevel=0.02))
    wall_banner(P, m, 0, 0.56, 3.05, w=0.22, h=0.42)
    finish_export('tower', P)


BUILDERS = dict(town_center=town_center, town_center_dawn=town_center_dawn, mill=mill, lumber_camp=lumber_camp, mining_camp=mining_camp, farm=farm,
                barracks=barracks, archery_range=archery_range, stable=stable, tower=tower)

if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        reset()
        BUILDERS[n](M())
