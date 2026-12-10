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
        canvas=material('canvas', tex='canvas', scale=1.1, normal=0.5),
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


def finish_export(name, P, extra=(), props=()):
    obj = join(name, P)
    dress(props)
    export(os.path.join(OUT, name + '.glb'), export_vertex_color='ACTIVE')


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
    # well
    P.append(cyl('well', 0.2, 0.2, 0.28, (1.0, -0.1, 0.36), m['stone'], seg=12))
    P.append(cyl('water', 0.15, 0.15, 0.02, (1.0, -0.1, 0.49), m['dark'], seg=12))
    for s in (-1, 1):
        P.append(box('wpost', (0.04, 0.04, 0.45), (1.0 + s * 0.18, -0.1, 0.62), m['wood']))
    P.append(cyl('wroof', 0.28, 0.0, 0.2, (1.0, -0.1, 0.92), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    finish_export('town_center', P, props=[
        ('barrels', 1.0, 1.3, 0.22, 0.3, 0.9), ('crates', -1.0, 1.28, 0.22, -0.2, 0.85),
        ('sacks', 0.62, 1.42, 0.22, 0.5, 0.8), ('tools', -0.75, -0.95, 0.22, 0.0, 0.9)])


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
    finish_export('town_center_dawn', P, props=[
        ('logs', -1.35, 0.75, 0.025, PI / 2, 1.0), ('sacks', 1.2, 0.6, 0.02, 0.3, 1.0), ('sacks', 1.45, 0.98, 0.02, 2.0, 0.9),
        ('hay', 1.3, -1.38, 0.02, 0.15, 1.0), ('barrels', -1.0, -1.42, 0.025, 0.4, 0.95), ('crates', -1.5, -1.4, 0.025, -0.3, 0.95),
        ('firewood', -0.9, 1.55, 0.0, 0.2, 0.9)])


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
    bpy.context.view_layer.update()
    dress([('sacks', -0.55, 0.6, 0.16, 0.4, 0.95), ('cart', 0.66, 0.36, 0.16, PI / 2, 0.6), ('barrel', -0.7, -0.62, 0.16, 0, 0.9)])
    export(os.path.join(OUT, 'mill.glb'), export_vertex_color='ACTIVE')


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
    # saw horse
    for s in (-1, 1):
        P.append(box('leg', (0.03, 0.03, 0.34), (-0.55 + s * 0.2, 0.45, 0.32), m['wood'], rot=(0.35, 0, 0)))
        P.append(box('leg', (0.03, 0.03, 0.34), (-0.55 + s * 0.2, 0.55, 0.32), m['wood'], rot=(-0.35, 0, 0)))
    P.append(cyl('sawlog', 0.07, 0.07, 0.7, (-0.55, 0.5, 0.5), m['wood'], seg=8, rot=(0, PI / 2, 0)))
    P.append(box('saw', (0.5, 0.01, 0.08), (-0.55, 0.5, 0.62), m['iron'], bevel=0))
    banner(P, m, 0.82, 0.8, 0.16, h=1.1)
    finish_export('lumber_camp', P, props=[
        ('logs', 0, -0.4, 0.17, PI / 2, 1.5), ('firewood', 0.32, 0.5, 0.17, 0.0, 1.1)])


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
    # tools: pick and shovel, lantern post
    P.append(cyl('pickhaft', 0.014, 0.014, 0.5, (-0.4, 0.6, 0.4), m['wood'], seg=6, rot=(0, 0.3, 0)))
    P.append(box('pick', (0.26, 0.03, 0.03), (-0.33, 0.6, 0.64), m['iron'], bevel=0.005, rot=(0, 0.3, 0)))
    P.append(cyl('lpost', 0.025, 0.025, 0.9, (0.8, 0.8, 0.61), m['wood'], seg=6))
    P.append(box('lantern', (0.08, 0.08, 0.1), (0.8, 0.72, 0.98), m['ore'], bevel=0.01))
    banner(P, m, -0.82, 0.82, 0.16, h=1.1)
    finish_export('mining_camp', P, props=[
        ('cart_stone', 0.45, 0.3, 0.17, PI / 2, 0.65), ('barrels', -0.62, 0.5, 0.17, 0.2, 0.75), ('blocks', -0.05, 0.6, 0.17, 0.1, 0.8)])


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
    finish_export('barracks', P, props=[
        ('barrels', 1.15, 0.4, 0.17, 0.6, 0.85), ('crates', -1.1, 0.4, 0.17, 0.2, 0.85)])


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
    finish_export('archery_range', P, props=[
        ('barrel', 0.7, -0.9, 0.17, 0, 0.8), ('crates', -1.05, 0.25, 0.17, 0.3, 0.8), ('hay', 1.05, 0.3, 0.17, 1.2, 0.8)])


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
    banner(P, m, 1.25, -1.3, 0.16, h=1.5)
    finish_export('stable', P, props=[
        ('hay', 0.8, 0.72, 0.17, 0.3, 1.0), ('cart_hay', 0.75, 1.05, 0.17, 0.0, 0.55), ('barrel', -1.1, 0.42, 0.17, 0, 0.85)])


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


def strut(P, m, a, b, t, mat='wood'):
    """A square timber from point a to point b."""
    from mathutils import Vector
    a, b = Vector(a), Vector(b)
    d = b - a
    o = box('strut', (t, t, d.length), (0, 0, 0), m[mat], bevel=0.006)
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    o.location = tuple((a + b) / 2)
    bpy.context.view_layer.update()
    apply_transform(o)
    P.append(o)


def ring(P, m, x, y, z, r, w, t, n=16, mat='wood'):
    """A wheel rim in the YZ plane made of n short timbers."""
    for i in range(n):
        a0, a1 = i / n * 2 * PI, (i + 1) / n * 2 * PI
        strut(P, m, (x, y + r * math.cos(a0), z + r * math.sin(a0)), (x, y + r * math.cos(a1), z + r * math.sin(a1)), t, mat)


def dock(m):
    """A timber dock on piles over the water: a deck with a slip for the boats on the water side
    (+Y), a net shed, a crane and drying nets. The game sits it at the water surface (z = 0) and
    turns it so -Y faces the shore."""
    P = []
    top = 0.22
    # piles down to the lake bed
    for x in (-1.3, -0.45, 0.45, 1.3):
        for y in (-1.3, -0.5, 0.25):
            P.append(cyl('pile', 0.07, 0.08, 2.9, (x, y, top - 1.45), m['wood'], seg=8))
    for x in (-1.3, -0.95, 0.95, 1.3):
        for y in (0.8, 1.35):
            P.append(cyl('pile', 0.07, 0.08, 2.9, (x, y, top - 1.45), m['wood'], seg=8))
    # deck planks across the landward half, and two jetties either side of the slip
    n = 11
    for i in range(n):
        y = -1.42 + (i + 0.5) * (1.55 / n)
        P.append(box('plank', (2.9, 1.55 / n - 0.018, 0.05), (0, y, top), m['wood'], bevel=0.006))
    for sx in (-1, 1):
        for i in range(4):
            x = sx * (0.88 + (i + 0.5) * 0.14)
            P.append(box('jetty_plank', (0.125, 1.3, 0.05), (x, 0.78, top), m['wood'], bevel=0.006))
        P.append(box('stringer', (0.6, 0.06, 0.08), (sx * 1.15, 1.42, top - 0.05), m['wood'], bevel=0.006))
        P.append(cyl('bollard', 0.05, 0.06, 0.22, (sx * 0.92, 1.35, top + 0.13), m['wood'], seg=8))
        P.append(cyl('bollard_cap', 0.065, 0.065, 0.03, (sx * 0.92, 1.35, top + 0.25), m['iron'], seg=8))
    P.append(box('slip_beam', (1.8, 0.08, 0.08), (0, 0.08, top - 0.04), m['wood'], bevel=0.006))
    # a ramp up onto the shore
    P.append(box('ramp', (0.9, 0.7, 0.05), (0.55, -1.72, top + 0.16), m['wood'], bevel=0.006, rot=(-0.5, 0, 0)))
    # net shed with a team roof
    tb = timber_block(P, m, -0.75, -0.85, 1.15, 0.85, 0.55, top + 0.03, braces=False)
    gable_block(P, m, -0.75, -0.85, 1.15, 0.85, tb, 0.42)
    door(P, m, -0.75, -0.42, top + 0.03, w=0.3, h=0.42, arch=False)
    # crane over the slip: post, boom, rope and a basket
    P.append(cyl('crane_post', 0.06, 0.07, 1.5, (0.75, -0.25, top + 0.75), m['wood'], seg=8))
    strut(P, m, (0.75, -0.3, top + 1.4), (0.42, 0.66, top + 1.22), 0.07)
    strut(P, m, (0.75, -0.25, top + 0.95), (0.62, 0.1, top + 1.33), 0.05)
    P.append(cyl('crane_rope', 0.008, 0.008, 0.58, (0.42, 0.66, top + 0.93), m['linen'], seg=4))
    P.append(cyl('crane_basket', 0.1, 0.08, 0.12, (0.45, 0.62, top + 0.58), m['hay'], seg=10))
    # drying nets on a frame
    for x in (0.2, 1.25):
        P.append(cyl('net_post', 0.03, 0.03, 0.8, (x, -1.2, top + 0.4), m['wood'], seg=6))
    P.append(box('net', (1.0, 0.02, 0.5), (0.72, -1.2, top + 0.48), m['dirt'], bevel=0))
    P.append(box('net_rope', (1.1, 0.025, 0.025), (0.72, -1.2, top + 0.76), m['linen'], bevel=0))
    for i in range(6):
        P.append(cyl('float', 0.03, 0.03, 0.05, (0.3 + i * 0.17, -1.19, top + 0.75), m['white'], seg=6, rot=(PI / 2, 0, 0)))
    banner(P, m, -1.32, 1.3, top, h=1.2, w=0.26)
    finish_export('dock', P, props=[
        ('barrels', 1.1, -0.75, top + 0.025, 0.4, 0.75), ('crates', -1.15, 0.0, top + 0.025, 0.2, 0.7), ('sacks', 0.1, -0.35, top + 0.025, 0, 0.7)])


def monastery(m):
    """A stone church with a bell tower and spire, an apse, and a little walled herb garden."""
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('garden', (2.7, 1.0, 0.03), (0, 0.85, 0.17), m['soil'], bevel=0))
    cx, cy = 0.15, -0.45
    P.append(box('nave', (1.9, 1.05, 1.15), (cx, cy, 0.16 + 0.575), m['stone'], bevel=0.02))
    gable_block(P, m, cx, cy, 1.9, 1.05, 1.31, 0.7, gable_mat='stone')
    # apse with a half-cone roof
    P.append(cyl('apse', 0.48, 0.48, 0.95, (cx + 0.95, cy, 0.16 + 0.475), m['stone'], seg=16))
    P.append(cyl('apse_roof', 0.56, 0.0, 0.55, (cx + 0.95, cy, 1.11 + 0.27), m['roof'], seg=16))
    # buttresses and tall lancet windows along the front wall, door in the middle
    for x in (-0.7, -0.15, 0.45, 1.0):
        P.append(box('buttress', (0.14, 0.18, 0.85), (cx + x - 0.15, cy + 0.6, 0.6), m['dstone'], bevel=0.02))
    for x in (-0.45, 0.75):
        P.append(box('lancet', (0.12, 0.03, 0.42), (cx + x - 0.15, cy + 0.53, 0.86), m['dark'], bevel=0))
        P.append(cyl('lancet_top', 0.06, 0.06, 0.03, (cx + x - 0.15, cy + 0.53, 1.07), m['dark'], seg=10, rot=(PI / 2, 0, 0)))
    door(P, m, cx + 0.15, cy + 0.52, 0.16, w=0.36, h=0.55)
    P.append(cyl('rose', 0.13, 0.13, 0.03, (cx + 0.15, cy + 0.535, 1.12), m['dark'], seg=14, rot=(PI / 2, 0, 0)))
    P.append(cyl('rose_ring', 0.15, 0.15, 0.025, (cx + 0.15, cy + 0.53, 1.12), m['dstone'], seg=14, rot=(PI / 2, 0, 0)))
    # bell tower with an open belfry and a team-roofed spire topped by a cross
    tx = cx - 1.15
    P.append(box('tower', (0.62, 0.62, 2.0), (tx, cy, 0.16 + 1.0), m['stone'], bevel=0.02))
    P.append(box('belfry_floor', (0.7, 0.7, 0.08), (tx, cy, 2.2), m['dstone'], bevel=0.01))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('belfry_post', (0.12, 0.12, 0.45), (tx + sx * 0.26, cy + sy * 0.26, 2.46), m['stone'], bevel=0.01))
    P.append(cyl('bell', 0.1, 0.13, 0.18, (tx, cy, 2.4), m['gold'], seg=10))
    P.append(box('belfry_top', (0.72, 0.72, 0.08), (tx, cy, 2.72), m['dstone'], bevel=0.01))
    P.append(cyl('spire', 0.5, 0.0, 1.1, (tx, cy, 2.76 + 0.55), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    P.append(box('cross_v', (0.04, 0.04, 0.32), (tx, cy, 3.98), m['gold'], bevel=0))
    P.append(box('cross_h', (0.2, 0.04, 0.04), (tx, cy, 4.04), m['gold'], bevel=0))
    for z in (0.7, 1.4):
        P.append(box('slit', (0.06, 0.03, 0.22), (tx, cy + 0.32, z), m['dark'], bevel=0))
    wall_banner(P, m, tx, cy + 0.315, 1.95, w=0.24, h=0.45)
    # garden wall, herb beds and a well
    fence(P, m, [(-1.35, 0.3), (-1.35, 1.35), (1.35, 1.35), (1.35, 0.3)], z=0.17, h=0.26)
    for x in (-0.85, -0.35):
        P.append(box('bed', (0.38, 0.6, 0.06), (x, 0.85, 0.2), m['dirt'], bevel=0.01))
    P.append(cyl('well', 0.2, 0.2, 0.28, (0.75, 0.85, 0.3), m['stone'], seg=12))
    P.append(cyl('well_water', 0.15, 0.15, 0.02, (0.75, 0.85, 0.43), m['dark'], seg=12))
    for s in (-1, 1):
        P.append(box('well_post', (0.04, 0.04, 0.45), (0.75 + s * 0.2, 0.85, 0.6), m['wood']))
    P.append(box('well_roof', (0.5, 0.3, 0.04), (0.75, 0.85, 0.84), m['roof'], bevel=0.01))
    finish_export('monastery', P, props=[
        ('flowers_b', -0.85, 0.85, 0.23, 0, 0.6), ('bush_b', -0.35, 0.8, 0.23, 1.0, 0.7), ('flowers_c', -0.35, 1.05, 0.23, 0, 0.5),
        ('barrel', 1.15, 0.45, 0.17, 0, 0.8)])


def siege_workshop(m):
    """A carpenters' yard: an open timber shed, a treadwheel crane and a mangonel being built."""
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('yard', (2.7, 2.7, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    shed(P, m, 0.15, -0.8, 2.3, 1.05, 1.15, roof='roof')
    for x in (-0.5, 0.75):
        wall_banner(P, m, x, -1.3, 1.1, w=0.24, h=0.4)
    # treadwheel crane
    wx, wy = -1.0, 0.35
    for s in (-1, 1):
        ring(P, m, wx + s * 0.12, wy, 0.72, 0.47, 0.05, 0.06)
        P.append(box('wheel_leg', (0.06, 0.06, 0.8), (wx + s * 0.2, wy, 0.56), m['wood']))
    for i in range(10):
        a = i / 10 * 2 * PI
        P.append(box('tread', (0.3, 0.05, 0.03), (wx, wy + 0.47 * math.cos(a), 0.72 + 0.47 * math.sin(a)), m['wood'], bevel=0, rot=(a, 0, 0)))
    for i in range(8):
        a = i / 8 * PI
        P.append(box('wheel_spoke', (0.04, 0.03, 0.95), (wx, wy, 0.72), m['wood'], rot=(a, 0, 0)))
    P.append(box('crane_mast', (0.1, 0.1, 1.9), (wx, wy - 0.4, 1.1), m['wood']))
    P.append(box('crane_jib', (0.08, 0.9, 0.08), (wx, wy - 0.05, 1.95), m['wood'], rot=(-0.35, 0, 0)))
    P.append(cyl('crane_rope', 0.008, 0.008, 0.9, (wx, wy + 0.35, 1.65), m['linen'], seg=4))
    P.append(box('crane_load', (0.5, 0.12, 0.12), (wx, wy + 0.35, 1.2), m['wood']))
    # a mangonel frame on the stocks
    mx, my = 0.45, 0.55
    for s in (-1, 1):
        P.append(box('frame_rail', (0.07, 1.0, 0.08), (mx + s * 0.25, my, 0.36), m['wood']))
        P.append(cyl('frame_wheel', 0.17, 0.17, 0.05, (mx + s * 0.36, my - 0.32, 0.34), m['wood'], seg=14, rot=(0, PI / 2, 0)))
        P.append(box('frame_upright', (0.07, 0.07, 0.55), (mx + s * 0.22, my - 0.15, 0.65), m['wood'], rot=(0.25, 0, 0)))
    for y in (-0.35, 0.0, 0.35):
        P.append(box('frame_cross', (0.56, 0.07, 0.06), (mx, my + y, 0.4), m['wood']))
    P.append(box('frame_arm', (0.06, 0.8, 0.06), (mx, my + 0.2, 0.47), m['wood'], rot=(0.12, 0, 0)))
    P.append(box('trestle', (0.5, 0.06, 0.2), (mx, my + 0.55, 0.27), m['wood']))
    # spare wheels leaning on the shed and a pile of shot
    for i in range(2):
        P.append(cyl('spare_wheel', 0.2, 0.2, 0.05, (1.15, -0.1 + i * 0.12, 0.38), m['wood'], seg=14, rot=(0.25, PI / 2, 0)))
    for i, (x, y, z) in enumerate(((-0.2, 1.05, 0.25), (-0.05, 1.08, 0.25), (-0.13, 0.95, 0.25), (-0.12, 1.02, 0.36))):
        P.append(sphere('shot', 0.08, (x, y, z), m['rock'], seg=8, rings=6))
    banner(P, m, 1.3, 1.3, 0.16, h=1.4)
    finish_export('siege_workshop', P, props=[
        ('logs', -0.2, 0.3, 0.17, 0.2, 0.8), ('tools', 0.9, -0.15, 0.17, 0.0, 0.8), ('blocks', 1.05, 1.0, 0.17, 0.5, 0.7)])


def stake(P, m, x, y, h, r=0.065, lean=(0.0, 0.0), z0=-0.15):
    """A sharpened log driven into the ground: shaft, cut point and a band of rope."""
    rot = (lean[0], lean[1], 0)
    P.append(cyl('stake', r, r * 0.93, h, (x, y, z0 + h / 2), m['wood'], seg=7, rot=rot, bevel=0.004))
    P.append(cyl('point', r * 0.93, 0.004, r * 2.6, (x + lean[1] * h, y - lean[0] * h, z0 + h + r * 1.3), m['wood'], seg=7, rot=rot, bevel=0))


def berm(P, m, w, d, x=0.0, y=0.0):
    P.append(box('berm', (w, d, 0.22), (x, y, -0.06), m['dirt'], bevel=0.06))


def palisade_wall(m):
    """The post at the middle of a wall tile: three stakes lashed together. The game adds a
    palisade_link (below) towards every neighbouring wall tile, so lines and corners join up."""
    P = []
    berm(P, m, 0.42, 0.42)
    for i, (x, y) in enumerate(((-0.07, -0.04), (0.07, -0.04), (0.0, 0.07))):
        stake(P, m, x, y, 1.02 + 0.08 * ((i * 7) % 3) / 2, r=0.075)
    P.append(cyl('lashing', 0.15, 0.15, 0.05, (0, 0, 0.62), m['linen'], seg=10))
    finish_export('palisade_wall', P)


def palisade_link(m):
    """Half a tile of palisade, from the tile centre out along -Y (the game turns and stretches
    it towards each neighbouring wall)."""
    P = []
    berm(P, m, 0.36, 0.56, y=-0.24)
    hs = (0.96, 1.06, 0.92)
    for i, y in enumerate((-0.13, -0.27, -0.41)):
        stake(P, m, 0.0, y, hs[i], r=0.066, lean=(0, 0.02 * (i - 1)))
    for z in (0.28, 0.7):
        P.append(box('rail', (0.035, 0.52, 0.045), (0.07, -0.25, z), m['wood'], bevel=0.005))
    finish_export('palisade_link', P)


def palisade_gate(m):
    """A gate in a palisade: two heavy posts, a lintel with a team banner and two plank doors
    standing open. The wall runs along X; units pass through along Y."""
    P = []
    berm(P, m, 1.0, 0.38)
    for sx in (-1, 1):
        stake(P, m, sx * 0.44, 0.0, 1.38, r=0.095)
        stake(P, m, sx * 0.5, -0.1, 1.15, r=0.07)
        stake(P, m, sx * 0.5, 0.1, 1.2, r=0.07)
    P.append(box('lintel', (1.12, 0.14, 0.13), (0, 0, 1.12), m['wood'], bevel=0.01))
    P.append(box('lintel_top', (1.0, 0.1, 0.08), (0, 0, 1.22), m['wood'], bevel=0.01))
    for sx in (-1, 1):
        # door leaves swung right open, flat inward (+Y) against the posts
        P.append(box('door', (0.05, 0.36, 0.86), (sx * 0.33, 0.22, 0.42), m['wood'], bevel=0.006))
        for zz in (0.18, 0.66):
            P.append(box('door_band', (0.06, 0.37, 0.04), (sx * 0.33, 0.22, zz), m['iron'], bevel=0))
    P.append(box('threshold', (0.72, 0.3, 0.04), (0, 0, 0.0), m['wood'], bevel=0.006))
    wall_banner(P, m, 0, 0.08, 1.05, w=0.24, h=0.32)
    finish_export('palisade_gate', P)


def outpost(m):
    """A timber lookout: four legs with cross braces, a railed platform under a little team roof,
    a ladder and a brazier for signalling."""
    P = []
    berm(P, m, 0.95, 0.95)
    top = 1.4
    z0, z1 = -0.1, top + 0.55
    legr = lambda z: 0.38 - 0.11 * (z - z0) / (z1 - z0)
    for sx in (-1, 1):
        for sy in (-1, 1):
            strut(P, m, (sx * legr(z0), sy * legr(z0), z0), (sx * legr(z1), sy * legr(z1), z1), 0.08)
    # X braces in each side, in two storeys
    for za, zb in ((0.1, 0.75), (0.75, top - 0.05)):
        ra, rb = legr(za), legr(zb)
        for s_ in (-1, 1):
            strut(P, m, (s_ * ra, -ra, za), (s_ * rb, rb, zb), 0.04)
            strut(P, m, (s_ * ra, ra, za), (s_ * rb, -rb, zb), 0.04)
            strut(P, m, (-ra, s_ * ra, za), (rb, s_ * rb, zb), 0.04)
            strut(P, m, (ra, s_ * ra, za), (-rb, s_ * rb, zb), 0.04)
    P.append(box('platform', (0.82, 0.82, 0.06), (0, 0, top), m['wood'], bevel=0.008))
    for sx in (-1, 1):
        P.append(box('rail', (0.8, 0.04, 0.04), (0, sx * 0.39, top + 0.32), m['wood'], bevel=0.004))
        P.append(box('rail', (0.04, 0.8, 0.04), (sx * 0.39, 0, top + 0.32), m['wood'], bevel=0.004))
    P.append(cyl('roof', 0.62, 0.0, 0.42, (0, 0, top + 0.82), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    # ladder up the front
    for sx in (-1, 1):
        strut(P, m, (sx * 0.12, 0.62, -0.05), (sx * 0.12, 0.42, top), 0.035)
    for i in range(7):
        t = (i + 0.5) / 7
        P.append(box('rung', (0.26, 0.03, 0.03), (0, 0.62 - 0.2 * t, -0.05 + (top + 0.05) * t), m['wood'], bevel=0))
    # brazier with embers
    P.append(cyl('brazier', 0.11, 0.07, 0.12, (-0.2, -0.2, top + 0.1), m['iron'], seg=10))
    P.append(cyl('embers', 0.095, 0.06, 0.04, (-0.2, -0.2, top + 0.17), m['red'], seg=10))
    banner(P, m, 0.25, -0.25, top + 0.03, h=0.75, w=0.18)
    finish_export('outpost', P)


def blacksmith(m):
    """A stone forge with a tall chimney, an open workshop under a lean-to with an anvil, a quench
    tub and a grindstone, and a rack of finished blades."""
    P = []
    plinth(P, m, 2.85, 2.85)
    P.append(box('yard', (2.7, 2.7, 0.03), (0, 0, 0.17), m['soil'], bevel=0))
    P.append(box('forge_house', (1.6, 1.3, 0.95), (-0.5, -0.6, 0.16 + 0.475), m['stone'], bevel=0.03))
    gable_block(P, m, -0.5, -0.6, 1.6, 1.3, 1.11, 0.6, gable_mat='stone')
    P.append(box('chimney', (0.42, 0.42, 1.9), (-1.05, -0.95, 1.1), m['dstone'], bevel=0.02))
    P.append(box('chimney_cap', (0.5, 0.5, 0.08), (-1.05, -0.95, 2.08), m['stone'], bevel=0.01))
    door(P, m, -0.5, 0.05, 0.16, w=0.4, h=0.55)
    P.append(box('forge_glow', (0.3, 0.03, 0.22), (-1.0, 0.06, 0.4), m['red'], bevel=0))
    # lean-to workshop on the right
    for x in (0.45, 1.25):
        for y in (-0.05, 0.75):
            P.append(cyl('post', 0.04, 0.04, 0.9, (x, y, 0.61), m['wood'], seg=6))
    P.append(box('leanto', (1.0, 1.0, 0.05), (0.85, 0.35, 1.1), m['roof'], bevel=0.01, rot=(-0.25, 0, 0)))
    P.append(box('anvil_block', (0.22, 0.22, 0.22), (0.75, 0.35, 0.28), m['wood'], bevel=0.01))
    P.append(box('anvil', (0.3, 0.1, 0.08), (0.75, 0.35, 0.43), m['iron'], bevel=0.01))
    P.append(cyl('anvil_horn', 0.04, 0.0, 0.12, (0.95, 0.35, 0.44), m['iron'], seg=6, rot=(0, PI / 2, 0)))
    P.append(cyl('tub', 0.14, 0.12, 0.2, (1.1, 0.0, 0.27), m['wood'], seg=12))
    P.append(cyl('water', 0.12, 0.12, 0.01, (1.1, 0.0, 0.37), m['dark'], seg=12))
    P.append(cyl('grindstone', 0.18, 0.18, 0.06, (0.55, 0.95, 0.4), m['rock'], seg=14, rot=(0, PI / 2, 0)))
    P.append(box('grind_frame', (0.1, 0.36, 0.22), (0.55, 0.95, 0.27), m['wood'], bevel=0.005))
    # weapons rack against the forge
    P.append(box('rack', (0.8, 0.05, 0.05), (-0.5, 0.2, 0.75), m['wood']))
    for i in range(5):
        P.append(box('blade', (0.03, 0.01, 0.48), (-0.82 + i * 0.16, 0.22, 0.5), m['iron'], bevel=0))
        P.append(box('hilt', (0.1, 0.02, 0.02), (-0.82 + i * 0.16, 0.22, 0.73), m['wood'], bevel=0))
    wall_banner(P, m, 0.1, 0.06, 1.0, w=0.2, h=0.34)
    banner(P, m, 1.25, -1.2, 0.16, h=1.5, w=0.3)
    finish_export('blacksmith', P, props=[('barrels', 1.2, 1.15, 0.17, 0.3, 0.8), ('crates', -1.15, 1.1, 0.17, 0.5, 0.8)])


def stall(P, m, cx, cy, goods, rot=0.0):
    """A market stall: a counter with goods under a striped awning in team colours."""
    w, d = 0.9, 0.55
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(cyl('pole', 0.03, 0.03, 0.85, (cx + sx * w / 2, cy + sy * d / 2, 0.6), m['wood'], seg=6))
    for i in range(6):
        P.append(box('awning', (w / 6 + 0.01, d + 0.25, 0.03), (cx - w / 2 + (i + 0.5) * w / 6, cy + 0.06, 1.05),
                     m['team' if i % 2 else 'linen'], bevel=0, rot=(-0.22, 0, 0)))
    P.append(box('counter', (w, 0.3, 0.32), (cx, cy + d / 2 - 0.12, 0.33), m['wood'], bevel=0.01))
    for i, g in enumerate(goods):
        x = cx - w / 2 + 0.15 + i * (w - 0.3) / max(1, len(goods) - 1)
        P.append(sphere('goods', 0.07, (x, cy + d / 2 - 0.12, 0.54), m[g], seg=8, rings=5))


def market(m):
    """A town square: four stalls round a well, and a merchant's timber house at the back."""
    P = []
    plinth(P, m, 3.85, 3.85)
    P.append(box('paving', (3.7, 3.7, 0.03), (0, 0, 0.17), m['dstone'], bevel=0))
    top = timber_block(P, m, 0, -1.25, 2.6, 1.0, 0.75, 0.16)
    gable_block(P, m, 0, -1.25, 2.6, 1.0, top, 0.6)
    door(P, m, 0, -0.73, 0.16, w=0.4, h=0.55)
    for x in (-0.8, 0.8):
        window(P, m, x, -0.73, 0.55)
    stall(P, m, -1.15, 0.1, ['hay', 'red', 'hay'])
    stall(P, m, 1.15, 0.1, ['ore', 'linen', 'ore'])
    stall(P, m, -1.15, 1.3, ['red', 'red', 'white'])
    stall(P, m, 1.15, 1.3, ['sack', 'hay', 'sack'])
    # the well
    P.append(cyl('well', 0.3, 0.3, 0.35, (0, 0.75, 0.35), m['stone'], seg=14))
    P.append(cyl('well_water', 0.24, 0.24, 0.01, (0, 0.75, 0.5), m['dark'], seg=14))
    for sx in (-1, 1):
        P.append(cyl('well_post', 0.03, 0.03, 0.6, (sx * 0.28, 0.75, 0.75), m['wood'], seg=6))
    P.append(cyl('well_axle', 0.025, 0.025, 0.62, (0, 0.75, 1.0), m['wood'], seg=6, rot=(0, PI / 2, 0)))
    P.append(cyl('well_roof', 0.42, 0.0, 0.25, (0, 0.75, 1.17), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    banner(P, m, -1.75, -0.4, 0.16, h=1.7, w=0.32)
    banner(P, m, 1.75, -0.4, 0.16, h=1.7, w=0.32)
    finish_export('market', P, props=[('barrels', 1.6, -0.55, 0.17, 0, 0.8), ('sacks', -1.6, -0.6, 0.17, 0, 0.8), ('crates', 0.0, 1.6, 0.17, 0.2, 0.8)])


def university(m):
    """A stone hall of learning with tall windows, a square tower with a spire over the entrance,
    and steps up to the door."""
    P = []
    plinth(P, m, 2.85, 2.85, top=0.22)
    P.append(box('hall', (2.4, 1.3, 1.1), (0, -0.4, 0.22 + 0.55), m['plaster'], bevel=0.02))
    for sx in (-1, 1):
        P.append(box('buttress', (0.12, 1.36, 1.1), (sx * 1.2, -0.4, 0.77), m['stone'], bevel=0.01))
    gable_block(P, m, 0, -0.4, 2.4, 1.3, 1.32, 0.65, gable_mat='plaster')
    for x in (-0.85, -0.45, 0.45, 0.85):
        P.append(box('tall_window', (0.18, 0.04, 0.55), (x, 0.26, 0.85), m['dark'], bevel=0))
        P.append(box('window_sill', (0.24, 0.06, 0.04), (x, 0.27, 0.56), m['stone'], bevel=0))
    # entrance tower with a clock face and spire
    P.append(box('tower', (0.75, 0.75, 2.2), (0, 0.45, 0.22 + 1.1), m['stone'], bevel=0.02))
    merlons_rect(P, m, 0, 0.45, 0.75, 0.75, 2.42, size=0.1, gap=0.1)
    P.append(cyl('spire', 0.5, 0.0, 1.0, (0, 0.45, 2.42 + 0.5), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    P.append(cyl('clock', 0.17, 0.17, 0.03, (0, 0.83, 1.95), m['white'], seg=16, rot=(PI / 2, 0, 0)))
    P.append(box('hand', (0.02, 0.02, 0.12), (0, 0.85, 1.99), m['dark'], bevel=0))
    door(P, m, 0, 0.8, 0.22, w=0.36, h=0.6)
    for i in range(3):
        P.append(box('step', (0.7, 0.14, 0.07), (0, 0.95 + i * 0.12, 0.2 - i * 0.07), m['stone'], bevel=0.005))
    wall_banner(P, m, -0.55, 0.27, 1.25, w=0.2, h=0.36)
    wall_banner(P, m, 0.55, 0.27, 1.25, w=0.2, h=0.36)
    banner(P, m, 1.2, 1.2, 0.22, h=1.4, w=0.3)
    finish_export('university', P, props=[('crates', -1.1, 1.0, 0.23, 0.3, 0.7)])


def castle(m):
    """A stone castle: a square keep inside curtain walls with round corner towers and a gatehouse
    on the front (+Y)."""
    P = []
    plinth(P, m, 3.9, 3.9, top=0.2)
    h = 1.3
    # curtain walls
    for sy in (-1, 1):
        P.append(box('curtain', (3.2, 0.3, h), (0, sy * 1.6, 0.2 + h / 2), m['stone'], bevel=0.02))
        merlons_rect(P, m, 0, sy * 1.6, 3.2, 0.3, 0.2 + h, size=0.13, gap=0.12)
    for sx in (-1, 1):
        P.append(box('curtain', (0.3, 3.2, h), (sx * 1.6, 0, 0.2 + h / 2), m['stone'], bevel=0.02))
        merlons_rect(P, m, sx * 1.6, 0, 0.3, 3.2, 0.2 + h, size=0.13, gap=0.12)
    for sx in (-1, 1):
        for sy in (-1, 1):
            round_tower(P, m, sx * 1.6, sy * 1.6, 0.42, 1.9, roof_h=0.75, base=0.2)
    # keep
    P.append(box('keep', (1.5, 1.5, 2.6), (0, -0.2, 0.2 + 1.3), m['stone'], bevel=0.02))
    P.append(box('keep_corbel', (1.62, 1.62, 0.12), (0, -0.2, 2.86), m['dstone'], bevel=0.01))
    merlons_rect(P, m, 0, -0.2, 1.62, 1.62, 2.92, size=0.15, gap=0.13)
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('turret', (0.3, 0.3, 0.5), (sx * 0.68, -0.2 + sy * 0.68, 3.1), m['stone'], bevel=0.01))
            P.append(cyl('turret_roof', 0.26, 0.0, 0.4, (sx * 0.68, -0.2 + sy * 0.68, 3.55), m['roof'], seg=4, rot=(0, 0, PI / 4)))
    for z in (1.3, 2.1):
        for x in (-0.4, 0.4):
            P.append(box('slit', (0.05, 0.03, 0.24), (x, 0.56, z), m['dark'], bevel=0))
    wall_banner(P, m, 0, 0.56, 2.65, w=0.36, h=0.7)
    # gatehouse
    for sx in (-1, 1):
        P.append(box('gate_tower', (0.45, 0.5, 1.75), (sx * 0.42, 1.62, 0.2 + 0.875), m['stone'], bevel=0.02))
        merlons_rect(P, m, sx * 0.42, 1.62, 0.45, 0.5, 1.95, size=0.11, gap=0.1)
    P.append(box('gate_arch', (0.4, 0.06, 0.65), (0, 1.88, 0.2 + 0.33), m['dark'], bevel=0))
    P.append(box('portcullis', (0.38, 0.04, 0.5), (0, 1.9, 0.2 + 0.45), m['iron'], bevel=0))
    P.append(box('bridge', (0.5, 0.4, 0.06), (0, 2.05, 0.18), m['wood'], bevel=0.005))
    banner(P, m, 0, -0.2, 3.0, h=1.0, w=0.34)
    banner(P, m, -1.6, 1.6, 2.9, h=0.6, w=0.22)
    banner(P, m, 1.6, 1.6, 2.9, h=0.6, w=0.22)
    finish_export('castle', P)


BUILDERS = dict(town_center=town_center, town_center_dawn=town_center_dawn, mill=mill, lumber_camp=lumber_camp, mining_camp=mining_camp, farm=farm,
                barracks=barracks, archery_range=archery_range, stable=stable, tower=tower,
                dock=dock, monastery=monastery, siege_workshop=siege_workshop,
                palisade_wall=palisade_wall, palisade_link=palisade_link, palisade_gate=palisade_gate, outpost=outpost,
                blacksmith=blacksmith, market=market, university=university, castle=castle)

if __name__ == '__main__':
    for n in (sys.argv[1:] or list(BUILDERS)):
        reset()
        BUILDERS[n](M())
