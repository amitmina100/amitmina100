"""Assemble the high-detail Dark Age barracks.

Plan (1 unit = 1 tile, origin = centre of the 3 x 3 footprint, +Y = front, the game camera looks
from the front-left, -X +Y):
  - a long two-storey hall across the back: rubble-stone ground floor, a jettied timber-framed
    upper floor with plaster panels, a steep roof of individual wooden shingles;
  - a gallery along the hall front at upper-floor level on posts and knee braces, reached by a
    steep stair from the yard, joining a fighting walk on top of the left yard wall;
  - a stone-walled drill yard in front, entered through a gateway of two stone piers under a
    small thatched roof, hung with the band's colours;
  - weapon racks, practice posts, straw dummies, an archery butt, barrels, crates, a chest, rope;
  - moss, weeds, grass, pebbles and chips at the wall feet, on an irregular trodden-earth patch.
"""
import math

import numpy as np
from mathutils import Vector

from . import core
from .core import Buf, rnd
from .masonry import create_masonry_wall
from .timber import bracket, create_gable, create_timber_frame, create_weathered_beam
from .shingles import populate_shingle_roof
from .thatch import create_layered_thatch
from .structures import (create_masonry_pillar, create_plank_door, create_stairs, create_wall_walk, create_wooden_balcony,
                         plank_run, railing)
from .props import (archery_butt, barrel, chest, crate, kite_shield, leaning_spears, pell, rope_coil, round_shield,
                    straw_dummy, weapon_rack)
from .banners import create_fabric_banner
from .vegetation import ground_patch, grass_tuft, moss_clump, pebble, scatter_foundation_vegetation, weed

# ---------------------------------------------------------------- dimensions
HX0, HX1 = -0.9, 1.28          # hall, outer faces of the ground floor
HY0, HY1 = -1.24, -0.04
T = 0.2                        # stone wall thickness
GZ = 0.64                      # top of the stone storey
UZ = 1.3                       # top of the timber storey (wall plate)
JET = 0.07                     # upper storey overhang on the front and the camera end
ROOF_H = 0.84
GAL_D = 0.3                    # gallery depth
YW = 1.22                      # yard front wall centre line
XL = -1.3                      # yard left wall centre line
XR = 1.32                      # yard right wall centre line
GX, GW = -0.35, 0.54           # gateway centre and clear width
YARD_H = 0.6


def build(seed=21, parts=('all',), drop=()):
    core.seed(seed)
    B = Buf(drop)
    want = lambda p: 'all' in parts or p in parts  # noqa: E731
    # ---------------------------------------------------------- hall: stone storey
    c0, c1 = HX0 + T / 2, HX1 - T / 2
    d0, d1 = HY0 + T / 2, HY1 - T / 2
    # walls counter-clockwise so 'out' (right of a->b) is outside; each runs past the corners
    walls = [((c0 - T / 2, d0), (c1 + T / 2, d0), 'back'), ((c1, d0 - T / 2), (c1, d1 + T / 2), 'right'),
             ((c1 + T / 2, d1), (c0 - T / 2, d1), 'front'), ((c0, d1 + T / 2), (c0, d0 - T / 2), 'left')]
    holes = {
        'front': [(HX1 - (-0.35) - 0.17, HX1 - (-0.35) + 0.17, 0.0, 0.5),      # door at x -0.35 (u runs from the +X end)
                  (HX1 - 0.25 - 0.08, HX1 - 0.25 + 0.08, 0.26, 0.44)],          # window at x 0.25
        'back': [(0.55, 0.71, 0.26, 0.44), (1.55, 1.71, 0.26, 0.44)],
        'left': [(0.52, 0.68, 0.26, 0.44)],
        'right': [(0.52, 0.68, 0.26, 0.44)],
    }
    if want('hall'):
        for a, b, name in walls:
            create_masonry_wall(B, a, b, 0.0, GZ, thick=T, holes=holes[name], quoins=(True, True), quoin_mat='stone_dressed')
        # a dark floor inside, so openings never show the ground through
        core.box_at(B, 'interior', (HX1 - HX0 - 0.2, HY1 - HY0 - 0.2, 0.02), ((HX0 + HX1) / 2, (HY0 + HY1) / 2, 0.01))
        Mf = core.frame((HX1, HY1, 0), (-1, 0, 0))
        create_plank_door(B, Mf, 1 if Mf.col[1].xyz.y > 0 else -1, holes['front'][0][0] / 2 + holes['front'][0][1] / 2, 0.3, 0.48, 0.0, depth=0.12, swing=0.35, hinge=-1)
        # windows in the stone storey: recess, lintel (from the wall), shutters
        from .timber import create_recessed_window
        for a, b, name in walls:
            M = core.frame((*a, 0), (b[0] - a[0], b[1] - a[1], 0))
            nrm = Vector((b[1] - a[1], -(b[0] - a[0]), 0)).normalized()
            sgn = 1 if nrm.dot(M.col[1].xyz) > 0 else -1
            M = M @ core.rot(at=(0, sgn * T / 2, 0))
            for (u0, u1, zb, zt) in holes[name]:
                if zb > 0.01:
                    create_recessed_window(B, M, sgn, (u0 + u1) / 2, u1 - u0, zb, zt, depth=0.14, lit=(name == 'front'))
    # ---------------------------------------------------------- hall: timber storey
    fx0, fx1 = HX0 - JET, HX1          # timber frame outer lines (jetty on front and -X end)
    fy0, fy1 = HY0, HY1 + JET
    t = 0.075
    if want('hall'):
        # floor joists running front-back, their ends showing under the front jetty
        for x in np.linspace(HX0 + 0.06, HX1 - 0.06, 9):
            create_weathered_beam(B, (x, HY1 - 0.25, GZ - 0.035), (x, fy1 + 0.035, GZ - 0.035), 0.06, 0.07, 'timber', wear=0.1)
        for y in np.linspace(HY0 + 0.08, HY1 - 0.08, 5):
            create_weathered_beam(B, (HX0 + 0.25, y, GZ - 0.035), (fx0 - 0.035, y, GZ - 0.035), 0.06, 0.07, 'timber', wear=0.1)
        win = {'front': [(0.35, 0.17, GZ + 0.2, GZ + 0.42), (1.15, 0.17, GZ + 0.2, GZ + 0.42), (1.95, 0.17, GZ + 0.2, GZ + 0.42)],
               'back': [(0.6, 0.17, GZ + 0.2, GZ + 0.42), (1.6, 0.17, GZ + 0.2, GZ + 0.42)],
               'left': [(0.64, 0.17, GZ + 0.2, GZ + 0.42)], 'right': [(0.6, 0.17, GZ + 0.2, GZ + 0.42)]}
        for (a, b, out, name, glow) in (((fx1, fy1), (fx0, fy1), (0, 1), 'front', (1,)), ((fx0, fy0), (fx1, fy0), (0, -1), 'back', ()),
                                        ((fx0, fy1), (fx0, fy0), (-1, 0), 'left', ()), ((fx1, fy0), (fx1, fy1), (1, 0), 'right', ())):
            create_timber_frame(B, a, b, GZ, UZ, out, t=t, stud=0.32, rail=0.5, windows=win[name], glow=glow)
        # knee brackets under the jetty
        for x in np.linspace(HX0 + 0.15, HX1 - 0.15, 5):
            bracket(B, (x, fy1 - 0.02, GZ - 0.07), (x, HY1 + 0.01, GZ - 0.07), down=0.2, t=0.045)
        for y in np.linspace(HY0 + 0.25, HY1 - 0.25, 3):
            bracket(B, (fx0 + 0.02, y, GZ - 0.07), (HX0 - 0.01, y, GZ - 0.07), down=0.2, t=0.045)
    # ---------------------------------------------------------- roof and gables
    roof = None
    if want('roof'):
        roof = populate_shingle_roof(B, (fx0 + fx1) / 2, (fy0 + fy1) / 2, fx1 - fx0, fy1 - fy0, UZ, ROOF_H, over=0.1, gable_over=0.1,
                                     moss_rows=(0, 1, 2))
    if want('hall'):
        for x, s in ((fx0, -1), (fx1, 1)):
            create_gable(B, x, fy0, fy1, UZ, ROOF_H - 0.03, s)
    # ---------------------------------------------------------- gallery and stair
    gx0, gx1 = XL + 0.18, 0.5
    if want('gallery'):
        create_wooden_balcony(B, gx0, gx1, fy1 - 0.02, GAL_D, GZ + 0.02, rail_sides=('front', 'right'), post_every=0.5)
        create_stairs(B, (1.1, fy1 + 0.16, 0.0), (gx1 + 0.02, fy1 + 0.16, GZ - 0.01), width=0.22)
        # a short landing at the stair head where the rail is open
        create_wall_walk(B, (XL, fy1 + 0.02), (XL, YW - 0.12), GZ + 0.02, (1, 0), width=0.3)
    # ---------------------------------------------------------- yard walls and gateway
    if want('yard'):
        gl, gr = GX - GW / 2 - 0.13, GX + GW / 2 + 0.13      # pillar centres
        create_masonry_wall(B, (XL, HY0 - 0.05), (XL, YW + T / 2), 0.0, YARD_H, thick=T, faces=('out', 'in'), out_dir=(-1, 0), quoins=(False, True),
                            quoin_mat='stone_dressed')
        create_masonry_wall(B, (XL - T / 2, YW), (gl - 0.13, YW), 0.0, YARD_H, thick=T, faces=('out', 'in'), out_dir=(0, 1), quoins=(True, False),
                            quoin_mat='stone_dressed')
        create_masonry_wall(B, (gr + 0.13, YW), (XR + T / 2, YW), 0.0, YARD_H - 0.18, thick=T, faces=('out', 'in'), out_dir=(0, 1), cap=True,
                            quoin_mat='stone_dressed')
        create_masonry_wall(B, (XR, YW - T / 2), (XR, fy1 + 0.02), 0.0, YARD_H - 0.18, thick=T, faces=('out', 'in'), out_dir=(1, 0), cap=True,
                            quoins=(False, False))
        create_wall_walk(B, (XL - T / 2 + 0.02, YW), (gl - 0.15, YW), GZ + 0.02, (0, -1), width=0.3)
        for x in (gl, gr):
            create_masonry_pillar(B, x, YW, 0.26, 0.3, 0.0, 1.0, mat='stone_dressed')
        # gateway timbers: a pair of lintels on the piers, tie beams, the thatched roof
        for y in (YW - 0.11, YW + 0.11):
            create_weathered_beam(B, (gl - 0.17, y, 1.1), (gr + 0.17, y, 1.1), 0.09, 0.1, 'timber', pegs=(0.08, 0.92), wear=0.1)
        for x in (gl, GX, gr):
            create_weathered_beam(B, (x, YW - 0.2, 1.17), (x, YW + 0.2, 1.17), 0.06, 0.06, 'timber')
        create_layered_thatch(B, GX, YW, gr - gl + 0.3, 0.42, 1.2, 0.3, over=0.08, gable_over=0.06)
        # gate leaves standing open into the yard
        for side in (-1, 1):
            hx = GX + side * GW / 2
            Mh = core.frame((hx, YW - 0.08, 0), (-side, 0, 0))
            create_plank_door(B, Mh, -side, GW / 4, GW / 2 - 0.01, 0.84, 0.03, depth=0.0, swing=-1.2, hinge=-1, recess=False)
    # ---------------------------------------------------------- the band's colours
    if want('banners'):
        gl, gr = GX - GW / 2 - 0.13, GX + GW / 2 + 0.13
        for x in (gl, gr):
            create_fabric_banner(B, (x, YW + 0.15, 0.97), (0, 1), w=0.21, h=0.6)
        create_fabric_banner(B, (0.72, fy1 + 0.04, UZ - 0.04), (0, 1), w=0.2, h=0.5)
        create_fabric_banner(B, (fx0 - 0.04, -0.9, UZ - 0.04), (-1, 0), w=0.16, h=0.4)
        create_fabric_banner(B, (XL - T / 2, 0.55, YARD_H - 0.02), (-1, 0), w=0.16, h=0.38, wall_gap=0.02)
    # ---------------------------------------------------------- yard props
    if want('props'):
        weapon_rack(B, (-0.95, 0.72, 0), yaw=math.pi / 2, w=0.6)
        straw_dummy(B, (0.18, 0.72, 0), yaw=0.4)
        straw_dummy(B, (0.6, 0.5, 0), yaw=-0.3)
        pell(B, (0.95, 0.88, 0))
        archery_butt(B, (1.12, 0.52, 0), (-1, 0.3))
        for (x, y, r, h) in ((1.15, 0.05, 0.085, 0.24), (1.08, -0.02 + 0.2, 0.075, 0.22)):
            barrel(B, (x, y + 0.08, 0), r=r, h=h)
        barrel(B, (-1.0, 0.12, 0), r=0.08, h=0.22, lying=True, yaw=0.2)
        crate(B, (-0.72, 0.13, 0), s=0.18, yaw=0.15)
        crate(B, (-0.7, 0.14, 0.16), s=0.14, yaw=-0.2, lid=False)
        chest(B, (0.08, 0.14, 0), yaw=0.05)
        rope_coil(B, (-0.35, 0.16, GZ + 0.045), r=0.07)
        barrel(B, (-1.3, 1.0, GZ + 0.045), r=0.07, h=0.18)
        leaning_spears(B, (GX + GW / 2 + 0.01, YW - 0.2, 0), (0, -1), n=3)
        for x in (-0.9, -0.55, -0.2):
            round_shield(B, (x, fy1 + GAL_D - 0.05, GZ + 0.2), (0.0, 1.0, -0.15), r=0.11)
        kite_shield(B, (-1.22, YW - 0.35, 0.3), (1, -0.1, 0.2), h=0.3, w=0.18)
        # crates and firewood in the alley between the hall and the yard wall
        crate(B, (-1.07, -0.9, 0), s=0.2, yaw=0.1)
        crate(B, (-1.08, -0.6, 0), s=0.17, yaw=-0.25)
        barrel(B, (-1.06, -0.32, 0), r=0.08, h=0.22)
    # ---------------------------------------------------------- ground and vegetation
    if want('ground'):
        def outline(a):
            base = Vector((math.cos(a) * 1.62, math.sin(a) * 1.58))
            wob = 1 + 0.06 * math.sin(a * 3 + 1.0) + 0.04 * math.sin(a * 7 + 2.0)
            return (base.x * wob, base.y * wob + 0.04)
        ground_patch(B, outline)
        # a worn path in through the gate and on to the hall door
        from .vegetation import path_strip
        path_strip(B, [(GX + rnd(-0.03, 0.03), 1.62 - k * 0.11) for k in range(14)])
        lines = [((XL - T / 2, HY0 - 0.05), (XL - T / 2, YW + T / 2), (-1, 0)), ((XL - T / 2, YW + T / 2), (XR + T / 2, YW + T / 2), (0, 1)),
                 ((XR + T / 2, YW + T / 2), (XR + T / 2, -0.0), (1, 0)), ((HX1, HY1), (HX1, HY0), (1, 0)), ((HX0, HY0), (HX1, HY0), (0, -1)),
                 ((XL + T / 2, 0.1), (XL + T / 2, YW - T / 2), (1, 0)), ((XL + T / 2, YW - T / 2), (XR - T / 2, YW - T / 2), (0, -1)),
                 ((HX0, HY1 + 0.0), (HX1, HY1 + 0.0), (0, 1)), ((XR - T / 2, 0.0), (XR - T / 2, YW - T / 2), (-1, 0))]
        scatter_foundation_vegetation(B, lines, density=1.6, avoid=lambda x, y: abs(x - GX) < GW / 2 + 0.02 and y > YW - 0.3)
        from .vegetation import ivy_patch
        # ivy on the outer faces of the yard walls and up a gate pier, as on old walls
        ivy_patch(B, (XL - T / 2, HY0), (XL - T / 2, YW), (-1, 0), 0.55, 0.42, 0.55)
        ivy_patch(B, (XL - T / 2, HY0), (XL - T / 2, YW), (-1, 0), 2.05, 0.3, 0.45, density=0.8)
        ivy_patch(B, (XL, YW + T / 2), (XR, YW + T / 2), (0, 1), 0.18, 0.3, 0.5)
        ivy_patch(B, (XL, YW + T / 2), (XR, YW + T / 2), (0, 1), 2.25, 0.4, 0.38)
        ivy_patch(B, (GX - GW / 2 - 0.26, YW + 0.151), (GX - GW / 2, YW + 0.151), (0, 1), 0.06, 0.14, 0.75, density=0.9)
        ivy_patch(B, (HX0, HY0 - 0.0), (HX0, HY1), (-1, 0), 0.25, 0.35, 0.5)
        ivy_patch(B, (HX1, HY1), (HX1, HY0), (1, 0), 0.4, 0.5, 0.55)
        for k in range(40):  # tufts out in the open ground near the edge of the patch
            a = rnd(0, math.tau)
            r = rnd(1.35, 1.6)
            p = (math.cos(a) * r, math.sin(a) * r, 0)
            if max(abs(p[0]), abs(p[1])) < 1.42:
                grass_tuft(B, p, h=rnd(0.05, 0.1))
    return B, roof
