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
def dark(m):
    """A war band's camp: a rough timber hall under thatch, an armoury lean-to, and a stake-fenced
    yard with straw dummies, a spear rack, a sparring ring and a war drum."""
    arch.seed(21)
    P = []
    patch(P, m, 0, 0.0, HALF * 0.97, HALF * 0.95, 'earth', wobble=0.08, seg=28)
    # the hall: rubble footing, heavy timber frame with plank walls, deep thatch, door to the yard
    hx, hy, hw, hd = 0.22, -0.6, 2.0, 1.0
    z0 = foundation(P, m, hx, hy, hw + 0.1, hd + 0.1, h=0.14, rough=True)
    top = timber_frame(P, m, hx, hy, hw, hd, z0, 0.78, infill='planks', t=0.085, studs=0.4, rough=1.0, rails=(0.45,))
    thatch_roof(P, m, hx, hy, hw, hd, top, 1.0, hip=0.22, over=0.18, layers=3, ragged=0.05)
    arch_door(P, m, hx + 0.15, hy + hd / 2 + 0.02, z0, w=0.4, h=0.56, frame='oak', ironwork=True, door='planks', depth=0.09)
    for x in (-0.55, 0.75):
        window(P, m, hx + x, hy + hd / 2 + 0.04, z0 + 0.45, w=0.14, h=0.16, kind='shutter')
    window(P, m, hx - hw / 2 - 0.04, hy, z0 + 0.45, w=0.16, h=0.16, kind='shutter', facing='x')
    # shields hung along the front wall, under the eaves
    for x in (-0.25, 0.48, 0.92):
        round_shield(P, m, hx + x, hy + hd / 2 + 0.06, z0 + 0.56, r=0.11, tilt=1.45, yaw=math.pi / 2)
    # crossed ridge horns at the gable ends, as on the Dark Age hall
    for sx in (-1, 1):
        x = hx + sx * (hw / 2 - 0.2)
        beam(P, m, (x, hy - 0.04, top + 0.93), (x + sx * 0.1, hy - 0.16, top + 1.18), 0.045, rough=1.0)
        beam(P, m, (x, hy + 0.04, top + 0.93), (x + sx * 0.1, hy + 0.16, top + 1.18), 0.045, rough=1.0)
    # armoury lean-to on the camera side: posts, a thatched pent roof, spears and shields inside
    ax, ay = -1.12, -0.55
    for y in (ay - 0.42, ay + 0.42):
        post(P, m, ax - 0.2, y, 0, 0.62, 0.075, round_=True, rough=1.0)
        rope_lash(P, m, ax - 0.2, y, 0.55, r=0.04)
    beam(P, m, (ax - 0.2, ay - 0.47, 0.62), (ax - 0.2, ay + 0.47, 0.62), 0.065, rough=1.0)
    P.append(block('leanto_roof', (0.5, 1.08, 0.09), (ax + 0.0, ay, 0.74), m['thatch'], rot=(0, -0.42, 0), bevel=0.02, axis=(0, 1, 0)))
    spear_rack(P, m, ax + 0.05, ay, w=0.6, n=5, yaw=math.pi / 2)
    round_shield(P, m, ax - 0.12, ay + 0.3, 0.16, r=0.12, tilt=1.25, yaw=math.pi)
    yard_props(P, m, [('barrel', ax + 0.1, ay - 0.35, 0)])
    # training yard in front: dummies, sparring ring, drum, bench, rack, stakes
    dummy(P, m, 0.62, 0.55, yaw=0.3)
    dummy(P, m, 1.0, 0.15, yaw=-0.4)
    ring = [(math.cos(a) * 0.38 - 0.25, math.sin(a) * 0.32 + 0.5) for a in [i / 6 * 2 * math.pi for i in range(6)]]
    for x, y in ring:
        post(P, m, x, y, 0, 0.26, 0.05, round_=True, rough=1.0)
    for (ax_, ay_), (bx_, by_) in zip(ring, ring[1:] + ring[:1]):
        P.append(tube('ring_rope', (ax_, ay_, 0.22), (bx_, by_, 0.22), 0.01, 0.01, m['rope'], seg=4))
    patch(P, m, -0.25, 0.5, 0.36, 0.3, 'earth', z=0.006, wobble=0.1, seg=14)
    war_drum(P, m, 0.42, -0.0)
    log_bench(P, m, 0.05, 1.12, L=0.55, yaw=0.0)
    # the lookout at the corner nearest the camera
    watch_tower(P, m, -1.02, 0.98)
    yard_props(P, m, [('firewood', 1.12, -1.2, 0), ('crates', 1.0, 0.75, 0.2), ('sacks', -1.2, -1.25, 0)])
    # stake fence round the sides of the yard, open at the front so troops can march out
    stake_fence(P, m, [(-1.4, -0.05), (-1.4, 0.62)], h=0.7, out=(-1, 0.3))
    stake_fence(P, m, [(-0.62, 1.4), (-0.35, 1.4)], h=0.7, out=(0, 1))
    stake_fence(P, m, [(0.45, 1.4), (1.4, 1.4), (1.4, -0.05)], h=0.7, out=(1, 0.3))
    # shields hung on the fence where the camera sees them
    for x in (0.65, 1.15):
        round_shield(P, m, x, 1.46, 0.42, r=0.13, tilt=1.5, yaw=math.pi / 2)
    for y in (0.0, 0.4):
        round_shield(P, m, -1.46, y, 0.42, r=0.13, tilt=1.5, yaw=math.pi)
    # the war band's banner, tall at the front right
    banner(P, m, 0.92, 1.18, 0.0, h=1.75, w=0.28, facing='x')
    post(P, m, 0.92, 1.18, 0, 0.1, 0.11, round_=True)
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
