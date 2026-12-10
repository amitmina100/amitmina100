"""The prop library: small things that make a settlement and its countryside look lived in.

Run with Blender's Python:  python art/blender/props.py   (writes public/models/props.json)

Every prop is built from tagged parts ('wood', 'iron', 'straw', ...). The parts are joined, ambient
occlusion is baked into the vertices, and each kind is painted with its own palette and grain, so
the whole library shares one vertex-coloured material and draws cheaply with instancing.

Scale: 1 unit = 1 map tile; a villager stands about 0.9 tall.

Village props (placed round buildings):  crate, crates, barrel, barrels, sacks, hay, logs, firewood,
    blocks, cart, fence, tools
Countryside props (scattered on the map): rock_a..c, bush_a..b, fern, flowers_a..b, stump, fallen_log,
    reeds, mushrooms
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Vector, Matrix, noise  # noqa: E402
from kit import reset, export, join  # noqa: E402
from trees import obj_from_bm, clump, bake_ao  # noqa: E402
from resources import boulder  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models')

# (dark, light) per kind; linear colour, multiplied by the baked AO
PALETTE = {
    'wood': ((0.13, 0.08, 0.04), (0.30, 0.19, 0.10)),
    'plank': ((0.20, 0.13, 0.07), (0.40, 0.27, 0.14)),
    'cut': ((0.48, 0.34, 0.18), (0.70, 0.52, 0.30)),      # sawn log ends
    'bark': ((0.08, 0.055, 0.035), (0.18, 0.12, 0.075)),
    'iron': ((0.05, 0.05, 0.055), (0.14, 0.14, 0.15)),
    'sack': ((0.40, 0.33, 0.21), (0.60, 0.51, 0.34)),
    'straw': ((0.36, 0.26, 0.09), (0.60, 0.47, 0.20)),
    'stone': ((0.34, 0.32, 0.29), (0.56, 0.54, 0.49)),
    'rock': ((0.25, 0.24, 0.22), (0.50, 0.48, 0.44)),
    'leaf': ((0.05, 0.10, 0.025), (0.17, 0.27, 0.07)),
    'fern': ((0.06, 0.14, 0.03), (0.20, 0.33, 0.08)),
    'reed': ((0.14, 0.16, 0.06), (0.42, 0.38, 0.15)),
    'moss': ((0.06, 0.10, 0.025), (0.14, 0.20, 0.05)),
    'cap': ((0.45, 0.10, 0.05), (0.65, 0.20, 0.08)),
    'stem': ((0.55, 0.50, 0.40), (0.75, 0.70, 0.58)),
}
PETALS = {'petal_w': (0.80, 0.78, 0.70), 'petal_y': (0.85, 0.62, 0.10), 'petal_p': (0.62, 0.25, 0.45),
          'petal_b': (0.30, 0.38, 0.75), 'petal_r': (0.70, 0.12, 0.08)}


# ---------- primitives (each returns one tagged object) ----------
def _obj(name, bm, kind, grain=(1, 1, 1), smooth=False):
    o = obj_from_bm(name, bm)
    o['kind'] = kind
    o['grain'] = list(grain)
    for p in o.data.polygons:
        p.use_smooth = smooth
    return o


def _place(bm, loc=(0, 0, 0), rot=(0, 0, 0)):
    m = Matrix.Translation(Vector(loc)) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)


def block(name, size, loc, kind, rot=(0, 0, 0), bevel=0.0, grain=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=bevel, segments=1, affect='EDGES')
    _place(bm, loc, rot)
    return _obj(name, bm, kind, grain)


def tube(name, r0, r1, length, loc, kind, rot=(0, 0, 0), seg=10, grain=(1, 1, 1), caps=None, smooth=True, bulge=0.0):
    """Cylinder along local z, centred. caps: kind for the end faces (e.g. 'cut' for sawn logs)."""
    bm = bmesh.new()
    rings = 5 if bulge else 1
    loops = []
    for i in range(rings + 1):
        t = i / rings
        z = -length / 2 + length * t
        r = (r0 + (r1 - r0) * t) * (1 + bulge * (1 - (2 * t - 1) ** 2))
        loops.append([bm.verts.new((math.cos(a / seg * math.tau) * r, math.sin(a / seg * math.tau) * r, z)) for a in range(seg)])
    for a, b in zip(loops, loops[1:]):
        for k in range(seg):
            bm.faces.new([a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]])
    bm.faces.new(list(reversed(loops[0])))
    bm.faces.new(loops[-1])
    _place(bm, loc, rot)
    o = _obj(name, bm, kind, grain, smooth)
    if caps:
        # caps are the faces with many verts (n-gons); tag them via a face list
        o['capkind'] = caps
        o['caps'] = [p.index for p in o.data.polygons if len(p.vertices) > 4]
        for i in o['caps']:
            o.data.polygons[i].use_smooth = False
    return o


def blob(name, r, loc, kind, squash=0.8, seed=0, lumpy=0.25, subdiv=2):
    o = clump(name, loc, r, squash=squash, seed=seed, lumpy=lumpy, subdiv=subdiv)
    o['kind'] = kind
    o['grain'] = [1, 1, 1]
    return o


def blade(name, base, length, width, yaw, pitch, kind, bend=0.35, segs=3):
    """A curved leaf/blade: a tapered strip bending away from the vertical."""
    bm = bmesh.new()
    rows = []
    for i in range(segs + 1):
        t = i / segs
        w = width * (1 - t) * (0.6 + 0.4 * math.sin(t * math.pi + 0.3))
        ang = pitch + bend * t
        y = math.sin(ang) * length * t
        z = math.cos(ang) * length * t
        rows.append((bm.verts.new((-w / 2, y, z)), bm.verts.new((w / 2, y, z))))
    for a, b in zip(rows, rows[1:]):
        bm.faces.new([a[0], a[1], b[1], b[0]])
    _place(bm, base, (0, 0, yaw))
    o = _obj(name, bm, kind)
    o['twosided'] = 1
    return o


# ---------- village props ----------
def crate(name, loc=(0, 0, 0), s=0.3, yaw=0.0):
    parts = [block(f'{name}_box', (s, s, s), (loc[0], loc[1], loc[2] + s / 2), 'plank', (0, 0, yaw), bevel=0.01, grain=(8, 1, 1))]
    # corner battens
    for sx in (-1, 1):
        for sy in (-1, 1):
            dx, dy = sx * s / 2, sy * s / 2
            c, si = math.cos(yaw), math.sin(yaw)
            parts.append(block(f'{name}_bat{sx}{sy}', (0.035, 0.035, s * 1.02),
                               (loc[0] + dx * c - dy * si, loc[1] + dx * si + dy * c, loc[2] + s / 2), 'wood', (0, 0, yaw), grain=(1, 1, 8)))
    # a band round the middle
    parts.append(block(f'{name}_band', (s + 0.02, s + 0.02, 0.03), (loc[0], loc[1], loc[2] + s / 2), 'wood', (0, 0, yaw), grain=(8, 8, 1)))
    return parts


def barrel(name, loc=(0, 0, 0), h=0.36, r=0.13, lying=False, yaw=0.0):
    rot = (math.pi / 2, 0, yaw) if lying else (0, 0, yaw)
    z = loc[2] + (r * 1.12 if lying else h / 2)
    parts = [tube(f'{name}_body', r, r, h, (loc[0], loc[1], z), 'plank', rot, seg=14, grain=(14, 14, 1), caps='plank', bulge=0.14)]
    for k, t in enumerate((-0.36, 0.36)):
        off = Vector((0, 0, t * h))
        off.rotate(Matrix.Rotation(rot[2], 3, 'Z') @ Matrix.Rotation(rot[0], 3, 'X'))
        rr = r * (1 + 0.14 * (1 - (t * 2) ** 2)) + 0.008
        parts.append(tube(f'{name}_hoop{k}', rr, rr, 0.03, (loc[0] + off.x, loc[1] + off.y, z + off.z), 'iron', rot, seg=14))
    return parts


def sack(name, loc, r=0.12, yaw=0.0, seed=0):
    b = blob(f'{name}_s', r, (loc[0], loc[1], loc[2] + r * 0.75), 'sack', squash=0.75, seed=seed, lumpy=0.12)
    tie = tube(f'{name}_t', 0.025, 0.04, 0.07, (loc[0], loc[1], loc[2] + r * 1.45), 'sack', seg=6)
    return [b, tie]


def hay(name, loc=(0, 0, 0), yaw=0.0, seed=0):
    parts = [block(f'{name}_bale', (0.42, 0.26, 0.24), (loc[0], loc[1], loc[2] + 0.12), 'straw', (0, 0, yaw), bevel=0.04, grain=(2, 20, 20))]
    for k, off in enumerate((-0.11, 0.11)):
        c, si = math.cos(yaw), math.sin(yaw)
        parts.append(block(f'{name}_tie{k}', (0.02, 0.27, 0.25), (loc[0] + off * c, loc[1] + off * si, loc[2] + 0.12), 'wood', (0, 0, yaw)))
    return parts


def log(name, loc, length, r, yaw, z=None, seed=0):
    z = loc[2] + r if z is None else z
    return tube(f'{name}', r * 0.95, r, length, (loc[0], loc[1], z), 'bark', (math.pi / 2, 0, yaw), seg=9, grain=(30, 30, 2), caps='cut')


def log_pile(name, loc=(0, 0, 0), yaw=0.0, seed=0):
    rnd = random.Random(seed)
    parts = []
    r = 0.075
    rows = [(4, 0), (3, 1), (2, 2), (1, 3)]
    c, si = math.cos(yaw), math.sin(yaw)  # logs lie along local y; stack them across x
    for n, row in rows:
        for k in range(n):
            off = (k - (n - 1) / 2) * r * 2.02
            z = loc[2] + r + row * r * 1.72
            L = 0.75 + rnd.uniform(-0.06, 0.06)
            parts.append(log(f'{name}_{row}_{k}', (loc[0] + off * c, loc[1] + off * si, 0), L, r * rnd.uniform(0.9, 1.05), yaw + rnd.uniform(-0.05, 0.05), z=z))
    # chocks
    for s in (-1, 1):
        parts.append(block(f'{name}_ch{s}', (0.06, 0.06, 0.06), (loc[0] + s * 0.32 * c, loc[1] + s * 0.32 * si, loc[2] + 0.03), 'wood'))
    return parts


def firewood(name, loc=(0, 0, 0), yaw=0.0, seed=0):
    rnd = random.Random(seed)
    parts = []
    # a chopping block with an axe, and a heap of split wood
    parts.append(tube(f'{name}_blk', 0.11, 0.12, 0.16, (loc[0] + 0.22, loc[1], loc[2] + 0.08), 'bark', seg=9, grain=(30, 30, 2), caps='cut'))
    parts.append(block(f'{name}_haft', (0.025, 0.025, 0.26), (loc[0] + 0.22, loc[1] + 0.02, loc[2] + 0.25), 'wood', (0.5, 0, 0.3)))
    parts.append(block(f'{name}_head', (0.07, 0.02, 0.045), (loc[0] + 0.22, loc[1] - 0.04, loc[2] + 0.17), 'iron', (0.5, 0, 0.3)))
    for k in range(9):
        a = rnd.uniform(0, math.tau)
        d = rnd.uniform(0, 0.13)
        z = loc[2] + 0.03 + (0.04 if d < 0.07 and k > 4 else 0)
        parts.append(block(f'{name}_s{k}', (0.24, 0.045, 0.045), (loc[0] - 0.08 + math.cos(a) * d, loc[1] + math.sin(a) * d, z),
                           'cut' if k % 3 == 0 else 'bark', (rnd.uniform(-0.2, 0.2), 0, a), grain=(1, 20, 20)))
    return parts


def blocks(name, loc=(0, 0, 0), yaw=0.0, seed=0):
    """Dressed stone blocks, stacked."""
    rnd = random.Random(seed)
    parts = []
    c, si = math.cos(yaw), math.sin(yaw)
    layout = [(-0.14, 0, 0), (0.14, 0, 0), (0, -0.21, 0), (0, 0, 1), (-0.2, -0.22, 0)]
    for k, (x, y, layer) in enumerate(layout):
        w, d, h = rnd.uniform(0.22, 0.26), rnd.uniform(0.16, 0.19), rnd.uniform(0.13, 0.15)
        parts.append(block(f'{name}_{k}', (w, d, h), (loc[0] + x * c - y * si, loc[1] + x * si + y * c, loc[2] + h / 2 + layer * 0.14),
                           'stone', (0, 0, yaw + rnd.uniform(-0.15, 0.15)), bevel=0.012, grain=(6, 6, 6)))
    return parts


def cart(name, loc=(0, 0, 0), yaw=0.0, load='sacks', seed=0):
    c, si = math.cos(yaw), math.sin(yaw)
    P = lambda x, y, z: (loc[0] + x * c - y * si, loc[1] + x * si + y * c, loc[2] + z)  # noqa: E731
    parts = [block(f'{name}_bed', (0.7, 0.42, 0.04), P(0, 0, 0.3), 'plank', (0, 0, yaw), grain=(10, 1, 1))]
    for s in (-1, 1):
        parts.append(block(f'{name}_side{s}', (0.7, 0.03, 0.12), P(0, s * 0.21, 0.37), 'plank', (0, 0, yaw), grain=(10, 1, 1)))
        parts.append(block(f'{name}_shaft{s}', (0.6, 0.03, 0.03), P(0.6, s * 0.14, 0.22), 'wood', (0, 0.35, yaw), grain=(10, 1, 1)))
        # wheel: rim, hub and spokes
        parts.append(tube(f'{name}_rim{s}', 0.2, 0.2, 0.04, P(-0.05, s * 0.27, 0.2), 'wood', (math.pi / 2, 0, yaw), seg=16, smooth=False))
        parts.append(tube(f'{name}_hub{s}', 0.045, 0.045, 0.08, P(-0.05, s * 0.28, 0.2), 'iron', (math.pi / 2, 0, yaw), seg=8))
    parts.append(block(f'{name}_end', (0.03, 0.42, 0.12), P(-0.35, 0, 0.37), 'plank', (0, 0, yaw)))
    parts.append(block(f'{name}_axle', (0.05, 0.56, 0.05), P(-0.05, 0, 0.2), 'wood', (0, 0, yaw), grain=(1, 10, 1)))
    if load == 'sacks':
        for k, (x, y) in enumerate(((-0.18, -0.08), (0.02, 0.09), (0.18, -0.06))):
            parts += sack(f'{name}_sack{k}', P(x, y, 0.32), r=0.11, seed=seed + k)
    elif load == 'stone':
        for k, (x, y) in enumerate(((-0.15, -0.07), (0.05, 0.07), (0.2, -0.05), (-0.05, 0.0))):
            b = boulder(f'{name}_st{k}', P(x, y, 0.38 + (0.05 if k == 3 else 0)), 0.1, seed * 7 + k, cuts=3, subdiv=1)
            b['kind'] = 'rock'
            b['grain'] = [1, 1, 1]
            parts.append(b)
    elif load == 'hay':
        parts.append(blob(f'{name}_hay', 0.24, P(-0.02, 0, 0.36), 'straw', squash=0.4, seed=seed, lumpy=0.22))
    return parts


def fence(name, loc=(0, 0, 0), length=1.0, yaw=0.0, seed=0):
    rnd = random.Random(seed)
    c, si = math.cos(yaw), math.sin(yaw)
    parts = []
    n = max(2, round(length / 0.5) + 1)
    for k in range(n):
        x = -length / 2 + k * length / (n - 1)
        parts.append(tube(f'{name}_post{k}', 0.025, 0.03, 0.34, (loc[0] + x * c, loc[1] + x * si, loc[2] + 0.17), 'wood',
                          (rnd.uniform(-0.06, 0.06), rnd.uniform(-0.06, 0.06), 0), seg=6, grain=(30, 30, 2), smooth=False))
    for k, z in enumerate((0.13, 0.26)):
        parts.append(block(f'{name}_rail{k}', (length + 0.06, 0.025, 0.03), (loc[0], loc[1], loc[2] + z + rnd.uniform(-0.01, 0.01)), 'wood',
                           (rnd.uniform(-0.03, 0.03), 0, yaw), grain=(10, 1, 1)))
    return parts


def tools(name, loc=(0, 0, 0), yaw=0.0, seed=0):
    """A grindstone and a rack of tools leaning on a rail."""
    parts = []
    parts.append(tube(f'{name}_wheel', 0.12, 0.12, 0.05, (loc[0], loc[1], loc[2] + 0.17), 'stone', (math.pi / 2, 0, yaw), seg=14, smooth=False))
    for s in (-1, 1):
        parts.append(block(f'{name}_leg{s}', (0.03, 0.03, 0.2), (loc[0] + s * 0.07, loc[1] + 0.05, loc[2] + 0.1), 'wood'))
    for k in range(3):
        x = loc[0] + 0.22 + k * 0.07
        parts.append(block(f'{name}_h{k}', (0.02, 0.02, 0.4), (x, loc[1], loc[2] + 0.2), 'wood', (0.25, 0, 0)))
        parts.append(block(f'{name}_hd{k}', (0.05 if k != 1 else 0.1, 0.015, 0.06), (x, loc[1] - 0.05, loc[2] + 0.04), 'iron', (0.25, 0, 0)))
    return parts


# ---------- countryside props ----------
def rock(name, seed, r=0.22):
    rnd = random.Random(seed)
    parts = []
    b = boulder(f'{name}_b', (0, 0, 0.0), r, seed, squash=0.6, cuts=rnd.randint(3, 5), subdiv=2)
    b['kind'] = 'rock'
    b['grain'] = [1, 1, 1]
    b['moss'] = 1
    parts.append(b)
    for k in range(rnd.randint(1, 3)):
        a = rnd.uniform(0, math.tau)
        s = boulder(f'{name}_s{k}', (math.cos(a) * r * 1.2, math.sin(a) * r * 1.2, 0), r * rnd.uniform(0.25, 0.4), seed * 3 + k, cuts=3, subdiv=1)
        s['kind'] = 'rock'
        s['grain'] = [1, 1, 1]
        parts.append(s)
    return parts


def bush(name, seed, r=0.2):
    rnd = random.Random(seed)
    parts = []
    for k in range(4):
        a = k / 4 * math.tau + rnd.uniform(-0.4, 0.4)
        d = 0 if k == 0 else r * 0.75
        parts.append(blob(f'{name}_{k}', r * (1 if k == 0 else rnd.uniform(0.65, 0.8)),
                          (math.cos(a) * d, math.sin(a) * d, r * (0.75 if k == 0 else 0.55)), 'leaf', squash=0.8, seed=seed * 9 + k, lumpy=0.32))
    return parts


def fern(name, seed):
    rnd = random.Random(seed)
    parts = []
    n = 9
    for k in range(n):
        yaw = k / n * math.tau + rnd.uniform(-0.2, 0.2)
        parts.append(blade(f'{name}_{k}', (0, 0, 0), rnd.uniform(0.26, 0.34), 0.09, yaw, rnd.uniform(0.35, 0.6), 'fern', bend=0.9, segs=4))
    return parts


def flowers(name, seed, petal):
    rnd = random.Random(seed)
    parts = []
    for k in range(7):
        a, d = rnd.uniform(0, math.tau), rnd.uniform(0, 0.12)
        x, y = math.cos(a) * d, math.sin(a) * d
        h = rnd.uniform(0.12, 0.2)
        parts.append(blade(f'{name}_l{k}', (x, y, 0), h * 0.8, 0.035, rnd.uniform(0, math.tau), rnd.uniform(0.2, 0.5), 'fern', bend=0.5, segs=2))
        parts.append(tube(f'{name}_st{k}', 0.006, 0.004, h, (x, y, h / 2), 'fern', seg=4))
        head = blob(f'{name}_h{k}', 0.03, (x, y, h + 0.01), petal, squash=0.55, seed=seed * 5 + k, lumpy=0.3, subdiv=1)
        parts.append(head)
    return parts


def stump(name, seed):
    rnd = random.Random(seed)
    parts = [tube(f'{name}_t', 0.13, 0.15, 0.16, (0, 0, 0.08), 'bark', seg=10, grain=(30, 30, 2), caps='cut')]
    for k in range(4):
        a = k / 4 * math.tau + rnd.uniform(-0.3, 0.3)
        parts.append(tube(f'{name}_r{k}', 0.035, 0.015, 0.2, (math.cos(a) * 0.15, math.sin(a) * 0.15, 0.03), 'bark',
                          (math.pi / 2 - 0.25, 0, a - math.pi / 2), seg=6, grain=(30, 30, 2)))
    return parts


def fallen_log(name, seed):
    rnd = random.Random(seed)
    parts = [log(f'{name}_l', (0, 0, 0), 1.0, 0.09, 0.0, seed=seed)]
    parts.append(tube(f'{name}_br', 0.03, 0.012, 0.3, (0.2, 0.12, 0.12), 'bark', (math.pi / 2, 0.4, 0.9), seg=6, grain=(30, 30, 2)))
    for k in range(3):
        parts.append(blob(f'{name}_m{k}', 0.05, (rnd.uniform(-0.4, 0.4), 0, 0.16), 'moss', squash=0.4, seed=seed + k, lumpy=0.3, subdiv=1))
    return parts


def reeds(name, seed):
    rnd = random.Random(seed)
    parts = []
    for k in range(16):
        a, d = rnd.uniform(0, math.tau), rnd.uniform(0, 0.18)
        parts.append(blade(f'{name}_{k}', (math.cos(a) * d, math.sin(a) * d, 0), rnd.uniform(0.3, 0.5), 0.025,
                           rnd.uniform(0, math.tau), rnd.uniform(0.0, 0.2), 'reed', bend=0.25, segs=3))
    for k in range(3):
        a, d = rnd.uniform(0, math.tau), rnd.uniform(0, 0.12)
        x, y = math.cos(a) * d, math.sin(a) * d
        parts.append(tube(f'{name}_c{k}', 0.018, 0.018, 0.08, (x, y, 0.44), 'bark', seg=6))  # cattail heads
    return parts


def mushrooms(name, seed):
    rnd = random.Random(seed)
    parts = []
    for k in range(5):
        a, d = rnd.uniform(0, math.tau), rnd.uniform(0, 0.1)
        x, y = math.cos(a) * d, math.sin(a) * d
        h = rnd.uniform(0.04, 0.08)
        parts.append(tube(f'{name}_s{k}', 0.012, 0.01, h, (x, y, h / 2), 'stem', seg=6))
        parts.append(blob(f'{name}_c{k}', 0.03, (x, y, h), 'cap', squash=0.5, seed=seed + k, lumpy=0.1, subdiv=1))
    return parts


# ---------- painting ----------
def paint(obj, kinds, grains):
    me = obj.data
    ao = bake_ao(obj)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    for poly in me.polygons:
        kind, (gx, gy, gz), moss = kinds[poly.index], grains[poly.index][:3], grains[poly.index][3]
        for li in poly.loop_indices:
            vert = me.vertices[me.loops[li].vertex_index]
            v = vert.co
            a = 0.28 + 0.72 * min(1.0, ao.data[li].color[0] * 1.12)
            if kind in PETALS:
                c = [x * (0.75 + 0.25 * a) for x in PETALS[kind]]
            else:
                lo, hi = PALETTE.get(kind, PALETTE['wood'])
                g = Vector((v.x * gx, v.y * gy, v.z * gz))
                n1 = noise.noise(g * 3.0) * 0.5 + 0.5
                n2 = noise.noise(v * 23.0 + Vector((5, 1, 3))) * 0.5 + 0.5
                t = min(1.0, max(0.0, n1 * 0.75 + n2 * 0.35 - 0.05))
                if kind == 'cut':  # growth rings on sawn ends
                    t = 0.5 + 0.5 * math.sin(n1 * 14.0)
                if kind in ('leaf', 'fern', 'reed'):
                    t = min(1.0, t * 0.6 + min(1.0, v.z / 0.4) * 0.5)
                c = [lo[i] + (hi[i] - lo[i]) * t for i in range(3)]
                if moss and vert.normal.z > 0.5 and n2 > 0.55:
                    m = PALETTE['moss'][1]
                    c = [c[i] * 0.4 + m[i] * 0.6 for i in range(3)]
            col.data[li].color = (*[x * a for x in c], 1.0)
    me.color_attributes.remove(me.color_attributes['ao'])
    me.color_attributes.active_color = me.color_attributes['Col']
    me.color_attributes.render_color_index = me.color_attributes.find('Col')


def build(name, parts):
    kinds, grains = [], []
    for o in parts:
        caps = set(o.get('caps', []))
        g = list(o.get('grain', [1, 1, 1])) + [o.get('moss', 0)]
        for p in o.data.polygons:
            kinds.append(o['capkind'] if p.index in caps else o.get('kind', 'wood'))
            grains.append(g)
    obj = join(name, parts)
    paint(obj, kinds, grains)
    me = obj.data
    me.materials.clear()
    m = bpy.data.materials.get('prop') or bpy.data.materials.new('prop')
    m.use_backface_culling = False
    me.materials.append(m)
    print(f'{name:12s} {len(me.polygons):5d} faces')
    return obj


LIBRARY = [
    # village
    ('crate', lambda n: crate(n)),
    ('crates', lambda n: crate(n + 'a', (-0.17, 0, 0), yaw=0.1) + crate(n + 'b', (0.17, 0.02, 0), s=0.26, yaw=-0.2) + crate(n + 'c', (-0.15, 0.01, 0.3), s=0.24, yaw=0.4)),
    ('barrel', lambda n: barrel(n)),
    ('barrels', lambda n: barrel(n + 'a', (-0.14, 0, 0)) + barrel(n + 'b', (0.14, 0.04, 0), yaw=0.5) + barrel(n + 'c', (0.02, -0.26, 0), lying=True, yaw=0.2)),
    ('sacks', lambda n: sack(n + 'a', (-0.1, 0, 0), seed=1) + sack(n + 'b', (0.12, 0.05, 0), seed=2) + sack(n + 'c', (0.0, -0.16, 0), r=0.1, seed=3) + sack(n + 'd', (0.01, 0.0, 0.17), r=0.1, seed=4)),
    ('hay', lambda n: hay(n + 'a', (0, -0.14, 0)) + hay(n + 'b', (0.02, 0.14, 0), yaw=0.08) + hay(n + 'c', (0.0, 0.0, 0.24), yaw=1.5)),
    ('logs', lambda n: log_pile(n, seed=3)),
    ('firewood', lambda n: firewood(n, seed=4)),
    ('blocks', lambda n: blocks(n, seed=5)),
    ('cart', lambda n: cart(n, load='sacks', seed=6)),
    ('cart_stone', lambda n: cart(n, load='stone', seed=7)),
    ('cart_hay', lambda n: cart(n, load='hay', seed=8)),
    ('fence', lambda n: fence(n, seed=9)),
    ('tools', lambda n: tools(n, seed=10)),
    # countryside
    ('rock_a', lambda n: rock(n, 41, 0.2)),
    ('rock_b', lambda n: rock(n, 42, 0.14)),
    ('rock_c', lambda n: rock(n, 43, 0.28)),
    ('bush_a', lambda n: bush(n, 51)),
    ('bush_b', lambda n: bush(n, 52, 0.15)),
    ('fern', lambda n: fern(n, 61)),
    ('flowers_a', lambda n: flowers(n, 71, 'petal_w')),
    ('flowers_b', lambda n: flowers(n, 72, 'petal_y')),
    ('flowers_c', lambda n: flowers(n, 73, 'petal_p')),
    ('stump', lambda n: stump(n, 81)),
    ('fallen_log', lambda n: fallen_log(n, 82)),
    ('reeds', lambda n: reeds(n, 91)),
    ('mushrooms', lambda n: mushrooms(n, 92)),
]


def main():
    reset()
    only = sys.argv[1:]
    objs = []
    for name, make in LIBRARY:
        if only and name not in only:
            continue
        objs.append(build(name, make(name)))
    # lay them out on a grid so the exported file doubles as a catalogue
    for i, o in enumerate(objs):
        o.location = ((i % 7) * 1.4, -(i // 7) * 1.4, 0)
    bpy.context.view_layer.update()
    export(os.path.join(OUT, 'props.glb'), objs, export_vertex_color='ACTIVE', export_normals=True)


if __name__ == '__main__':
    main()
