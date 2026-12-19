"""The Barracks, age by age, built from the architectural library in arch.py like the Town Centers.

    python art/blender/barracks.py [dark] [--source]

The plan, shared by every age, on the 3 x 3 tile footprint:
  - a long hall across the back where the soldiers sleep, ridge running left-right, door to the front (+Y),
  - an armoury lean-to on the left (-X, the side the game camera sees),
  - a training yard in front: practice dummies, a weapon rack, a sparring ring, a war drum,
  - a fence of sharpened stakes round the yard, open at the front, and a tall banner.
Dark Age: rough timber and thatch on a rubble footing, plank walls, stakes lashed with rope.

Outputs public/models/barracks_<age>.json for the game; with --source also
art/models/barracks/barracks_<age>.glb, _lod1.glb, _lod2.glb and .blend.
The origin is the centre of the footprint at ground level; 1 unit = 1 tile.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from kit import reset  # noqa: E402
import arch  # noqa: E402
from arch import *  # noqa: E402,F401,F403
from towncenters import ROOT, export_model, yard_props  # noqa: E402

SRC = os.path.join(ROOT, 'art', 'models', 'barracks')
HALF = 1.45  # stay inside the 3-tile footprint


# ---------------------------------------------------------------- shared pieces
def stake(P, m, x, y, h, r=0.055, lean=0.0, yaw=0.0):
    """A sharpened log driven into the ground, leaning outwards by `lean` towards angle `yaw`."""
    tip = (x + math.cos(yaw) * lean, y + math.sin(yaw) * lean, h)
    mid = (x + (tip[0] - x) * 0.82, y + (tip[1] - y) * 0.82, h * 0.82)
    P.append(tube('stake', (x, y, -0.02), mid, r, r * 0.92, m['oak'], seg=7, jitter=r * 0.08))
    P.append(tube('stake_tip', mid, tip, r * 0.92, 0.008, m['planks'], seg=7))


def stake_fence(P, m, pts, h=0.5, gap=0.1, out=(0, 1)):
    """Stakes along a polyline, every `gap`, alternating heights, tied by a rope rail."""
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        L = math.hypot(bx - ax, by - ay)
        n = max(1, int(L / gap))
        for i in range(n + 1):
            f = i / n
            x, y = ax + (bx - ax) * f, ay + (by - ay) * f
            stake(P, m, x, y, h * rnd(0.85, 1.05) * (1.0 if i % 2 else 0.9), lean=0.04, yaw=math.atan2(out[1], out[0]))
        P.append(tube('fence_rope', (ax, ay, h * 0.45), (bx, by, h * 0.45), 0.012, 0.012, m['rope'], seg=5))


def dummy(P, m, x, y, yaw=0.0, h=0.62):
    """A straw practice dummy on a post: crossbar arms, a sacking head, a team rag tied round it."""
    post(P, m, x, y, 0, h, 0.06, round_=True, rough=1.0)
    c, s = math.cos(yaw), math.sin(yaw)
    P.append(tube('dummy_arm', (x - c * 0.22, y - s * 0.22, h * 0.72), (x + c * 0.22, y + s * 0.22, h * 0.74), 0.022, 0.02, m['oak'], seg=5))
    body = tube('dummy_body', (x, y, h * 0.42), (x, y, h * 0.86), 0.1, 0.085, m['thatch'], seg=9, jitter=0.012)
    P.append(body)
    P.append(sphere('dummy_head', 0.075, (x, y, h * 0.86 + 0.07), m['canvas'], seg=8, rings=6))
    P.append(tube('dummy_rag', (x, y, h * 0.6), (x, y, h * 0.66), 0.105, 0.1, m['team'], seg=9))
    rope_lash(P, m, x, y, h * 0.48, r=0.1)


def round_shield(P, m, x, y, z, r=0.13, tilt=1.2, yaw=0.0):
    """A round wooden shield, team face, iron boss and rim, leaning back by `tilt`."""
    n = (math.cos(yaw), math.sin(yaw))
    a = (x - n[0] * 0.012, y - n[1] * 0.012, z)
    rot = Matrix.Rotation(yaw - math.pi / 2, 4, 'Z') @ Matrix.Rotation(-tilt, 4, 'X')  # local +Z (the face) points along yaw
    for name, rr, th, mat, off in (('rim', r, 0.022, 'iron', 0.0), ('face', r * 0.92, 0.026, 'team', 0.004)):
        o = tube(name, (0, 0, -th / 2 + off), (0, 0, th / 2 + off), rr, rr, m[mat], seg=14)
        o.data.transform(Matrix.Translation(a) @ rot)
        P.append(o)
    b = sphere('boss', r * 0.22, (0, 0, 0.02), m['iron'], seg=8, rings=5, scale=(1, 1, 0.6))
    b.data.transform(Matrix.Translation(a) @ rot)
    P.append(b)


def spear_rack(P, m, x, y, w=0.7, n=6, yaw=0.0):
    """An A-frame rack with spears leaning in it and a round shield at each end."""
    c, s = math.cos(yaw), math.sin(yaw)
    for k in (-1, 1):
        ex, ey = x + c * k * w / 2, y + s * k * w / 2
        for d in (-1, 1):
            P.append(tube('rack_leg', (ex - s * d * 0.12, ey + c * d * 0.12, 0), (ex, ey, 0.42), 0.02, 0.018, m['oak'], seg=5))
    P.append(tube('rack_bar', (x - c * w / 2, y - s * w / 2, 0.4), (x + c * w / 2, y + s * w / 2, 0.4), 0.02, 0.02, m['oak'], seg=5))
    for i in range(n):
        f = (i + 0.5) / n - 0.5
        bx, by = x + c * f * w * 0.9, y + s * f * w * 0.9
        foot = (bx + s * 0.14, by - c * 0.14, 0.0)
        top = (bx - s * 0.05, by + c * 0.05, 0.86)
        P.append(tube('spear', foot, top, 0.011, 0.01, m['oak'], seg=5))
        d = (top[0] - foot[0], top[1] - foot[1], top[2] - foot[2])
        L = math.sqrt(sum(v * v for v in d))
        tip = tuple(top[j] + d[j] / L * 0.12 for j in range(3))
        P.append(tube('spearhead', top, tip, 0.022, 0.0, m['iron'], seg=4))


def war_drum(P, m, x, y, r=0.17, h=0.3):
    """A big wooden drum on a cross-legged stand, hide head, team band, two beaters."""
    for a in (0.6, 2.2, 3.8, 5.4):
        P.append(tube('drum_leg', (x + math.cos(a) * r * 1.1, y + math.sin(a) * r * 1.1, 0), (x + math.cos(a) * r * 0.5, y + math.sin(a) * r * 0.5, 0.26), 0.018, 0.016, m['oak'], seg=5))
    z0 = 0.24
    P.append(tube('drum_body', (x, y, z0), (x, y, z0 + h), r, r * 1.02, m['planks'], seg=14))
    P.append(tube('drum_head', (x, y, z0 + h), (x, y, z0 + h + 0.012), r * 1.02, r * 1.0, m['canvas'], seg=14))
    P.append(tube('drum_band', (x, y, z0 + h * 0.4), (x, y, z0 + h * 0.62), r * 1.03, r * 1.03, m['team'], seg=14))
    for zz in (z0 + 0.02, z0 + h - 0.02):
        P.append(tube('drum_hoop', (x, y, zz - 0.012), (x, y, zz + 0.012), r * 1.05, r * 1.05, m['iron'], seg=14))
    for d in (-1, 1):
        P.append(tube('beater', (x + d * 0.05, y + 0.02, z0 + h + 0.02), (x + d * 0.2, y + 0.18, z0 + h + 0.12), 0.012, 0.012, m['oak'], seg=5))
        P.append(sphere('beater_head', 0.03, (x + d * 0.2, y + 0.18, z0 + h + 0.12), m['canvas'], seg=6, rings=4))


def watch_tower(P, m, x, y, s=0.5, h=1.15, roof_h=0.45):
    """A timber lookout: four leaning posts, braced, a plank platform behind a stake parapet,
    a ladder up the front and a small thatch cap."""
    for dx in (-1, 1):
        for dy in (-1, 1):
            P.append(tube('tower_leg', (x + dx * s * 0.62, y + dy * s * 0.62, -0.02), (x + dx * s / 2, y + dy * s / 2, h + 0.55), 0.05, 0.045, m['oak'], seg=7, jitter=0.004))
    for z in (0.35, 0.75):
        k = 0.62 - (0.12 * z / h)
        for a, b in (((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1))):
            P.append(tube('tower_rail', (x + a[0] * s * k, y + a[1] * s * k, z), (x + b[0] * s * k, y + b[1] * s * k, z + 0.18), 0.022, 0.022, m['oak'], seg=5))
    P.append(block('platform', (s * 1.25, s * 1.25, 0.05), (x, y, h), m['planks'], bevel=0.01, axis=(1, 0, 0)))
    half = s * 0.6
    pts = [(x - half, y - half), (x + half, y - half), (x + half, y + half), (x - half, y + half), (x - half, y - half)]
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        for i in range(5):
            f = i / 5
            px, py = ax + (bx - ax) * f, ay + (by - ay) * f
            P.append(tube('parapet', (px, py, h), (px, py, h + 0.24 * rnd(0.85, 1.05)), 0.035, 0.03, m['oak'], seg=6))
            P.append(tube('parapet_tip', (px, py, h + 0.24), (px, py, h + 0.31), 0.03, 0.005, m['planks'], seg=6))
    # ladder up the front
    for d in (-1, 1):
        P.append(tube('ladder', (x + d * 0.1, y + s * 0.95, 0), (x + d * 0.1, y + s * 0.62, h), 0.018, 0.018, m['oak'], seg=5))
    for i in range(1, 7):
        f = i / 7
        P.append(tube('rung', (x - 0.1, y + s * (0.95 - 0.33 * f), h * f), (x + 0.1, y + s * (0.95 - 0.33 * f), h * f), 0.012, 0.012, m['oak'], seg=4))
    thatch_roof(P, m, x, y, s * 1.05, s * 1.05, h + 0.55, roof_h, hip=0.5, over=0.12, layers=2, ragged=0.04)


def log_bench(P, m, x, y, L=0.6, yaw=0.0):
    c, s = math.cos(yaw), math.sin(yaw)
    P.append(tube('bench', (x - c * L / 2, y - s * L / 2, 0.14), (x + c * L / 2, y + s * L / 2, 0.14), 0.07, 0.065, m['oak'], seg=8, jitter=0.006))
    for k in (-0.35, 0.35):
        P.append(tube('bench_leg', (x + c * k * L, y + s * k * L, 0), (x + c * k * L, y + s * k * L, 0.1), 0.06, 0.06, m['oak'], seg=7))


# ---------------------------------------------------------------- DARK AGE
def stone_wall(P, m, a, b, h=0.46, t=0.18):
    """A rubble yard wall from plan point a to b, capped with flat stones."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    cx, cy = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    P.append(block('yard_wall', (L, t, h), (cx, cy, h / 2), m['fieldstone'], rot=(0, 0, ang), bevel=0.02, axis=(math.cos(ang), math.sin(ang), 0)))
    P.append(block('wall_cap', (L + 0.02, t + 0.05, 0.05), (cx, cy, h + 0.01), m['fieldstone'], rot=(0, 0, ang), bevel=0.015))


def walkway(P, m, a, b, z, out, w=0.3):
    """A plank fighting walk on top of a wall, overhanging inwards, with a rail on the outer edge."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    cx, cy = (a[0] + b[0]) / 2 - out[0] * 0.05, (a[1] + b[1]) / 2 - out[1] * 0.05
    P.append(block('walk', (L, w, 0.04), (cx, cy, z + 0.02), m['planks'], rot=(0, 0, ang), bevel=0.006, axis=(math.cos(ang), math.sin(ang), 0)))
    e = (out[0] * (w / 2 - 0.08), out[1] * (w / 2 - 0.08))
    railing(P, m, [(a[0] + e[0], a[1] + e[1]), (b[0] + e[0], b[1] + e[1])], z + 0.04, h=0.2, t=0.025, every=0.26)
    # joists poking out under the inner edge
    n = max(1, int(L / 0.3))
    for i in range(n + 1):
        f = i / n
        x, y = a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f
        beam(P, m, (x + out[0] * 0.05, y + out[1] * 0.05, z - 0.03), (x - out[0] * 0.24, y - out[1] * 0.24, z - 0.03), 0.035, rough=0.6)


def dark(m):
    """A war band's hall: a long two-storey hall at the back, rubble below and timber framing above
    under a steep shingle roof, fronting a stone-walled drill yard with a plank fighting walk on
    the camera-side walls and a roofed gateway hung with the band's colours."""
    arch.seed(21)
    P = []
    patch(P, m, 0, 0.0, HALF * 0.97, HALF * 0.95, 'earth', wobble=0.08, seg=28)
    # ---- the hall
    hx, hy, hw, hd = 0.15, -0.66, 2.16, 1.0
    z1 = 0.5
    masonry(P, m, hx, hy, hw, hd, 0, z1, mat='fieldstone', plinth='fieldstone')
    jet = 0.06  # the upper storey juts out over the stone
    top = timber_frame(P, m, hx, hy, hw + jet, hd + jet, z1, 0.58, infill='whitewash', t=0.07, studs=0.36, rough=0.8, rails=(0.5,), sill=True)
    for x in [hx - hw / 2 + 0.1 + i * (hw - 0.2) / 6 for i in range(7)]:  # joist ends carrying the jetty
        beam(P, m, (x, hy + hd / 2 - 0.05, z1 - 0.02), (x, hy + hd / 2 + jet, z1 - 0.02), 0.045, rough=0.6)
    course_roof(P, m, hx, hy, hw + jet, hd + jet, top, 0.72, mat='shingle', over=0.08, ridge_mat='oak')
    gable_end(P, m, hx, hy, hw + jet, hd + jet, top, 0.72, mat='whitewash', timbers=True)
    arch_door(P, m, hx + 0.42, hy + hd / 2 + 0.02, 0, w=0.36, h=0.44, frame='oak', ironwork=True, door='planks', depth=0.09)
    window(P, m, hx - 0.35, hy + hd / 2 + 0.03, 0.24, w=0.12, h=0.12, kind='shutter')
    for i, x in enumerate((-0.82, -0.42, 0.0, 0.42, 0.82)):
        if i % 2 == 0:
            window(P, m, hx + x, hy + (hd + jet) / 2 + 0.03, z1 + 0.24, w=0.15, h=0.17, kind='shutter')
        else:
            wall_banner(P, m, hx + x, hy + (hd + jet) / 2 + 0.01, z1 + 0.44, w=0.13, h=0.34)
    window(P, m, hx - (hw + jet) / 2 - 0.03, hy, z1 + 0.24, w=0.16, h=0.17, kind='shutter', facing='x')
    wall_banner(P, m, hx - (hw + jet) / 2 - 0.07, hy + 0.3, z1 + 0.44, w=0.12, h=0.32, facing='x')
    # timber struts propping the far gable, as halls that grew a storey do
    for dy in (-0.3, 0.3):
        beam(P, m, (hx + hw / 2 + 0.17, hy + dy, 0), (hx + (hw + jet) / 2, hy + dy, z1 + 0.35), 0.05, rough=0.8)
    # ---- the yard walls: left (camera side) and front, with a fighting walk; right side plain
    W, F = -1.3, 1.3
    stone_wall(P, m, (W, -1.25), (W, F + 0.09))
    stone_wall(P, m, (W - 0.09, F), (-0.92, F))
    stone_wall(P, m, (-0.28, F), (1.39, F))
    stone_wall(P, m, (1.3, F - 0.09), (1.3, -0.14))
    walkway(P, m, (W, -0.05), (W, F - 0.12), 0.49, out=(-1, 0))
    walkway(P, m, (W + 0.12, F), (-0.95, F), 0.49, out=(0, 1))
    walkway(P, m, (-0.25, F), (0.55, F), 0.49, out=(0, 1))
    P.append(block('walk', (0.3, 0.3, 0.04), (W - 0.05, F + 0.05, 0.51), m['planks'], bevel=0.006))  # corner landing
    for x in (-1.12, 0.38):  # props under the inner edge of the walk
        post(P, m, x, F - 0.22, 0, 0.47, 0.04, round_=True, rough=0.8)
    post(P, m, W + 0.22, 0.55, 0, 0.47, 0.04, round_=True, rough=0.8)
    # a ladder up to the walk from the yard
    for d in (-1, 1):
        P.append(tube('ladder', (W + 0.55, 0.3 + d * 0.09, 0), (W + 0.2, 0.3 + d * 0.09, 0.52), 0.016, 0.016, m['oak'], seg=5))
    for i in range(1, 5):
        f = i / 5
        P.append(tube('rung', (W + 0.55 - 0.35 * f, 0.21, 0.52 * f), (W + 0.55 - 0.35 * f, 0.39, 0.52 * f), 0.011, 0.011, m['oak'], seg=4))
    # the band's colours hung on the outside of the yard walls, where the camera sees them
    for x in (0.25, 0.95):
        wall_banner(P, m, x, F + 0.1, 0.44, w=0.13, h=0.3)
    for y in (-0.7, 0.75):
        wall_banner(P, m, W - 0.15, y, 0.44, w=0.13, h=0.3, facing='x')
    barrel(P, m, W + 0.02, 0.95, 0.51, r=0.08, h=0.18)
    barrel(P, m, 0.3, F + 0.01, 0.51, r=0.075, h=0.16)
    # ---- the gateway: stone piers, a lintel, a little thatched roof and the band's colours
    gx, gw = -0.6, 0.64
    for s in (-1, 1):
        masonry(P, m, gx + s * (gw / 2 + 0.06), F, 0.16, 0.26, 0, 0.82, mat='fieldstone', cornice='fieldstone')
        wall_banner(P, m, gx + s * (gw / 2 + 0.06), F + 0.13, 0.74, w=0.12, h=0.36)
    beam(P, m, (gx - gw / 2 - 0.14, F, 0.84), (gx + gw / 2 + 0.14, F, 0.84), 0.08, rough=0.6)
    thatch_roof(P, m, gx, F, gw + 0.26, 0.3, 0.88, 0.22, hip=0.15, over=0.05, layers=2, ragged=0.03)
    for s in (-1, 1):  # gate leaves swung open into the yard
        hx0 = gx + s * gw / 2
        P.append(block('gate_leaf', (0.03, 0.3, 0.62), (hx0 - s * 0.04, F - 0.17, 0.33), m['planks'], rot=(0, 0, s * 0.25), bevel=0.006, axis=(0, 0, 1)))
    # ---- the drill yard
    patch(P, m, 0.1, 0.62, 1.0, 0.5, 'earth', z=0.006, wobble=0.1, seg=18)
    dummy(P, m, 0.2, 0.5, yaw=0.2)
    dummy(P, m, 0.62, 0.28, yaw=-0.3)
    dummy(P, m, 0.95, 0.72, yaw=0.5)
    spear_rack(P, m, 1.08, 0.12, w=0.5, n=4, yaw=math.pi / 2)
    round_shield(P, m, 1.2, -0.08, 0.16, r=0.11, tilt=1.25, yaw=math.pi)
    war_drum(P, m, -0.55, 0.38, r=0.13, h=0.24)
    log_bench(P, m, -0.05, -0.02, L=0.5)
    yard_props(P, m, [('crates', 0.95, 1.08, 0.3), ('sacks', -1.12, -1.2, 0), ('firewood', 1.2, -1.28, 0)])
    # the band's tall banner by the gate
    banner(P, m, 0.0, 1.1, 0.0, h=1.6, w=0.26, facing='x')
    post(P, m, 0.0, 1.1, 0, 0.1, 0.1, round_=True)
    return P


AGES = dict(dark=dark)


def build(age, source=False):
    reset()
    m = mats()
    export_model(f'barracks_{age}', AGES[age](m), SRC if source else None, foot=2.9)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    for age in (args or list(AGES)):
        build(age, source='--source' in sys.argv)
