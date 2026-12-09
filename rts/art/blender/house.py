"""House (2x2 tiles). Door faces Blender +Y (game -Z, towards player 1's camera; the
game rotates buildings for the other player). Material 'team_roof' is tinted in game."""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from kit import *  # noqa

reset()
stone = material('stone', tex='stone', scale=1.6)
plaster = material('plaster', tex='plaster', scale=0.8)
wood = material('wood', tex='wood', scale=1.5)
roof = material('team_roof', tex='shingles', scale=1.4, normal=0.9)
dark = material('dark', color=(0.05, 0.05, 0.06), rough=0.3)
iron = material('iron', color=(0.25, 0.25, 0.27), rough=0.4, metal=0.8)

P = []
# foundation (extends below ground to cover slopes)
P.append(box('base', (1.8, 1.8, 0.9), (0, 0, -0.27), stone, bevel=0.04))
P.append(box('step', (0.5, 0.25, 0.12), (0, 0.98, 0.12), stone, bevel=0.02))
# walls
W, D, H, Z0 = 1.42, 1.12, 0.78, 0.18
P.append(box('walls', (W, D, H), (0, 0, Z0 + H / 2), plaster, bevel=0.0))
# timber frame
t = 0.075
for sx in (-1, 1):
    for sy in (-1, 1):
        P.append(box('post', (t, t, H + 0.02), (sx * W / 2, sy * D / 2, Z0 + H / 2), wood))
for z in (Z0 + 0.03, Z0 + H * 0.55, Z0 + H):
    for sy in (-1, 1):
        P.append(box('beamx', (W + 0.04, t, t * 0.9), (0, sy * (D / 2 + 0.005), z), wood))
    for sx in (-1, 1):
        P.append(box('beamy', (t, D + 0.04, t * 0.9), (sx * (W / 2 + 0.005), 0, z), wood))
# diagonal braces on the long walls
for sy in (-1, 1):
    for sx in (-1, 1):
        L = math.hypot(W * 0.3, H * 0.5)
        P.append(box('brace', (L, t * 0.8, t * 0.8), (sx * W * 0.32, sy * (D / 2 + 0.01), Z0 + H * 0.28),
                     wood, rot=(0, sx * math.atan2(H * 0.5, W * 0.3), 0)))
# gable ends + roof
RH = 0.62
for sx in (-1, 1):
    P.append(prism('gable', 0.04, D, RH, (sx * W / 2, 0, Z0 + H), plaster))
P += gable_roof('roof', W + 0.36, D + 0.42, RH + 0.05, Z0 + H - 0.04, roof, ridge_mat=wood)
# chimney
P.append(box('chimney', (0.24, 0.24, 0.85), (0.42, -0.22, Z0 + H + 0.45), stone, bevel=0.02))
P.append(box('chimcap', (0.3, 0.3, 0.05), (0.42, -0.22, Z0 + H + 0.9), stone, bevel=0.01))
# door with frame and handle
P.append(box('door', (0.32, 0.05, 0.52), (0, D / 2 + 0.03, Z0 + 0.27), wood))
P.append(box('lintel', (0.42, 0.07, 0.07), (0, D / 2 + 0.035, Z0 + 0.56), wood))
P.append(sphere('handle', 0.02, (0.1, D / 2 + 0.07, Z0 + 0.27), iron, seg=6, rings=4))
# windows with shutters
for (x, y, ax) in ((-0.45, D / 2 + 0.02, 'y'), (0.45, D / 2 + 0.02, 'y'), (-W / 2 - 0.02, 0, 'x')):
    if ax == 'y':
        P.append(box('glass', (0.2, 0.03, 0.18), (x, y, Z0 + 0.42), dark, bevel=0))
        for s in (-1, 1):
            P.append(box('shutter', (0.1, 0.03, 0.2), (x + s * 0.16, y + 0.01, Z0 + 0.42), wood))
    else:
        P.append(box('glass', (0.03, 0.2, 0.18), (x, y, Z0 + 0.42), dark, bevel=0))
        for s in (-1, 1):
            P.append(box('shutter', (0.03, 0.1, 0.2), (x - 0.01, y + s * 0.16, Z0 + 0.42), wood))
# yard props: barrel and woodpile
P.append(cyl('barrel', 0.13, 0.13, 0.32, (-0.72, 0.72, 0.34), wood, seg=12))
for z in (0.25, 0.42):
    P.append(cyl('hoop', 0.135, 0.135, 0.03, (-0.72, 0.72, z), iron, seg=12))
for i in range(5):
    P.append(cyl('log', 0.06, 0.06, 0.55, (0.55 + (i % 3) * 0.12 - (i // 3) * 0.06 + 0.06 * (i // 3), 0.78, 0.25 + (i // 3) * 0.1), wood, seg=7, rot=(0, math.pi / 2, 0)))

house = join('house', P)
export(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'public', 'models', 'house.glb'))
