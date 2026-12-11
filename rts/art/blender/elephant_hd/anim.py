"""The war elephant's 14 animation clips, keyed through IK and baked to plain FK for export.

Each clip is a function of time returning a pose: bone rotations in model axes (pitch, yaw, roll in
degrees; see rig.world_rot), body offsets on the pelvis, and IK foot targets (offset from rest, foot
flex). Feet are planted through IK, so a foot in stance stays put on the ground. Walk is a four-beat
lateral sequence (left hind, left fore, right hind, right fore, a quarter cycle apart) with a duty
factor of 0.65; in stance each foot moves back at exactly STRIDE / cycle, which is the speed the game
uses to scale the clip (no sliding at any game speed: timeScale = speed / WALK_SPEED).

CLIPS lists each clip's length and, for attacks, the impact time the game syncs damage to.
"""
import math

import bpy
import numpy as np
from mathutils import Quaternion, Vector

from .rig import LEGS, TAIL_N, TRUNK_N, leg_bones, set_loc_world, world_rot

FPS = 24
STRIDE = 1.25            # model units per walk cycle
WALK_T = 1.0             # seconds per cycle at timeScale 1
WALK_SPEED = STRIDE / WALK_T
DUTY = 0.65
PHASE = {'HL': 0.0, 'FL': 0.25, 'HR': 0.5, 'FR': 0.75}

CLIPS = {                 # name: (seconds, impact seconds or None, loops)
    'Idle_01': (4.0, None, True),
    'Idle_02': (4.0, None, True),
    'Idle_03': (4.0, None, True),
    'Walk': (WALK_T, None, True),
    'Turn_Left': (1.5, None, False),
    'Turn_Right': (1.5, None, False),
    'Attack_Thrust': (2.0, 0.95, False),
    'Attack_Sweep': (2.0, 1.0, False),
    'Attack_Structural': (2.4, 1.5, False),
    'Trample': (2.4, 1.32, False),
    'Hit_Reaction_01': (0.8, None, False),
    'Hit_Reaction_02': (0.8, None, False),
    'Trumpet': (2.5, None, False),
    'Death': (3.6, None, False),
}


def ss(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def bump(t, a, b, c, d):
    """0 before a, up to 1 by b, held to c, down to 0 by d (smoothstep edges)."""
    if t <= a or t >= d:
        return 0.0
    if t < b:
        return ss((t - a) / (b - a))
    if t <= c:
        return 1.0
    return 1.0 - ss((t - c) / (d - c))


def S(x):
    return math.sin(2 * math.pi * x)


class Pose(dict):
    """bone -> [pitch, yaw, roll]; plus loc[bone] -> model offset; feet[key] -> (dx, dy, dz, flex)."""

    def __init__(self):
        super().__init__()
        self.loc = {}
        self.feet = {k: [0.0, 0.0, 0.0, 0.0] for k in LEGS}

    def rot(self, bone, pitch=0.0, yaw=0.0, roll=0.0):
        r = self.setdefault(bone, [0.0, 0.0, 0.0])
        r[0] += pitch
        r[1] += yaw
        r[2] += roll

    def move(self, bone, d):
        o = self.loc.setdefault(bone, np.zeros(3))
        self.loc[bone] = o + np.array(d, float)

    def trunk(self, curl=0.0, sway=0.0, phase=0.0, wave=0.0, base=1.0, tip=1.0):
        """curl: degrees of forward-up curl per bone (more toward the tip); sway: a travelling side
        wave of `wave` cycles along the trunk, starting at `phase`."""
        for i in range(TRUNK_N):
            f = i / (TRUNK_N - 1)
            amp = base + (tip - base) * f
            self.rot(f'trunk_{i + 1:02d}', pitch=curl * amp, yaw=sway * (0.4 + 0.6 * f) * math.sin(2 * math.pi * (phase - wave * f)))

    def tail(self, swish=0.0, phase=0.0, lift=0.0):
        for i in range(TAIL_N):
            f = i / (TAIL_N - 1)
            self.rot(f'tail_{i + 1:02d}', pitch=lift * (1 - f), yaw=swish * (0.3 + 0.7 * f) * math.sin(2 * math.pi * (phase - 0.35 * f)))

    def ears(self, out=0.0, flap=0.0):
        for s, side in ((1, 'L'), (-1, 'R')):
            self.rot(f'ear_01.{side}', yaw=s * (out + flap))
            self.rot(f'ear_02.{side}', yaw=s * (out * 0.5 + flap * 0.6))

    def foot(self, key, dx=0.0, dy=0.0, dz=0.0, flex=0.0):
        f = self.feet[key]
        f[0] += dx
        f[1] += dy
        f[2] += dz
        f[3] += flex


# --------------------------------------------------------------------------- gait
def gait(p, t, stride, lift=0.14, duty=DUTY, period=1.0, flex_f=38, flex_h=18):
    """Four-beat walk for all feet at time t (seconds) with the given stride per period."""
    for key, ph in PHASE.items():
        tau = ((t / period) - ph) % 1.0
        front = key[0] == 'F'
        if tau < duty:
            dy = -stride / 2 + stride * tau / duty
            dz, flex = 0.0, 0.0
        else:
            s = (tau - duty) / (1 - duty)
            dy = stride / 2 - stride * (3 * s * s - 2 * s ** 3)
            dz = lift * math.sin(math.pi * s) ** 1.2
            flex = -(flex_f if front else flex_h) * math.sin(math.pi * s) ** 0.8
        p.foot(key, dy=dy, dz=dz, flex=flex)


def breathe(p, t, k=1.0):
    p.move('spine', (0, 0, 0.004 * k * S(t / 3.2)))
    p.move('chest', (0, 0, 0.003 * k * S(t / 3.2 - 0.1)))


def riders_follow(p, t, k=1.0):
    p.rot('mahout', pitch=2.0 * k * S(t * 2 - 0.15), roll=1.2 * k * S(t - 0.1))
    p.rot('archer', pitch=1.2 * k * S(t * 2 - 0.2))
    p.rot('spearman', pitch=1.2 * k * S(t * 2 - 0.25))
    for s, side in ((1, 'L'), (-1, 'R')):
        p.rot(f'banner.{side}', pitch=-2 * k * S(t * 2 - 0.3), roll=s * 2 * k * S(t - 0.2))
    p.rot('plume', pitch=-4 * k * S(t * 2 - 0.3))


# --------------------------------------------------------------------------- clips
def idle_01(t):
    p = Pose()
    T = 4.0
    breathe(p, t)
    p.rot('pelvis', roll=0.8 * S(t / T))
    p.rot('head', pitch=1.5 * S(t / T + 0.2), yaw=1.2 * S(t / T))
    p.trunk(curl=0.6 * S(t / T), sway=5, phase=t / T, wave=0.6, base=0.5)
    p.ears(flap=7 * max(0.0, S(t / 2.0)) ** 2)
    p.tail(swish=14, phase=t / 2.0)
    riders_follow(p, t, 0.4)
    return p


def idle_02(t):
    """Sniffing: the trunk curls up and forward, then lowers."""
    p = Pose()
    breathe(p, t)
    k = bump(t, 0.4, 1.4, 2.4, 3.5)
    p.rot('head', pitch=6 * k)
    p.trunk(curl=9 * k, sway=3 + 4 * k, phase=t / 2.0, wave=0.5, base=0.25, tip=1.6)
    p.rot('jaw', pitch=-4 * k)
    p.ears(out=6 * k, flap=4 * max(0.0, S(t / 1.3)) ** 2)
    p.tail(swish=10, phase=t / 2.0)
    riders_follow(p, t, 0.4)
    return p


def idle_03(t):
    """Weight shift and a head shake with flapping ears."""
    p = Pose()
    breathe(p, t)
    shift = bump(t, 0.2, 1.0, 3.0, 3.8)
    p.move('pelvis', (0.025 * shift, 0, -0.008 * shift))
    p.rot('pelvis', roll=-1.5 * shift)
    shake = bump(t, 1.2, 1.5, 2.5, 2.9)
    p.rot('head', yaw=9 * shake * math.sin(2 * math.pi * 2.5 * t), pitch=2 * shake)
    p.rot('neck', yaw=3 * shake * math.sin(2 * math.pi * 2.5 * t - 0.4))
    p.ears(out=10 * shake, flap=14 * shake * max(0.0, math.sin(2 * math.pi * 2.5 * t - 0.6)))
    p.trunk(sway=6 + 10 * shake, phase=2.5 * t * shake + t / 4, wave=0.7, base=0.4)
    p.tail(swish=12, phase=t / 1.6)
    riders_follow(p, t, 0.5 + shake)
    return p


def walk(t):
    p = Pose()
    c = t / WALK_T
    gait(p, t, STRIDE, period=WALK_T)
    # the body rides over the planted feet: two dips per cycle, rolling toward the supporting side
    p.move('pelvis', (0.006 * S(c), 0, -0.012 * (0.5 + 0.5 * math.cos(4 * math.pi * c))))
    p.rot('pelvis', roll=1.6 * S(c), yaw=1.0 * S(c))
    p.rot('chest', roll=-1.0 * S(c - 0.25), yaw=-0.8 * S(c - 0.25))
    p.rot('neck', pitch=1.2 * S(2 * c - 0.2))
    p.rot('head', pitch=1.5 * S(2 * c - 0.35), yaw=-1.5 * S(c - 0.3))
    p.trunk(curl=-0.5, sway=6, phase=c - 0.3, wave=0.55, base=0.4)
    p.ears(flap=5 * S(c - 0.1))
    p.tail(swish=12, phase=c - 0.2)
    riders_follow(p, t, 1.0)
    return p


def turn(t, sign):
    """Turning on the spot: the head and shoulders lead, the feet step round in place."""
    p = Pose()
    k = bump(t, 0.0, 0.45, 1.0, 1.5)
    p.rot('chest', yaw=sign * 8 * k)
    p.rot('neck', yaw=sign * 6 * k)
    p.rot('head', yaw=sign * 7 * k)
    p.rot('pelvis', yaw=-sign * 4 * k)
    p.trunk(sway=6 * k, phase=t, wave=0.4)
    for i, key in enumerate(('FL', 'FR', 'HL', 'HR') if sign > 0 else ('FR', 'FL', 'HR', 'HL')):
        s0 = 0.15 + i * 0.25
        st = bump(t, s0, s0 + 0.15, s0 + 0.15, s0 + 0.32)
        front = key[0] == 'F'
        lat = sign * (0.07 if front else -0.05)
        settle = ss((t - s0) / 0.32) * bump(t, 0.0, 0.1, 1.1, 1.5)
        p.foot(key, dx=lat * settle, dz=0.09 * st, flex=-20 * st)
    p.ears(flap=6 * k)
    p.tail(swish=10, phase=t)
    riders_follow(p, t, 0.6)
    return p


def attack_thrust(t):
    """Wind up (head high, weight back), drive the tusks forward and down; impact at 0.95 s."""
    p = Pose()
    wind = bump(t, 0.0, 0.6, 0.65, 0.85)
    hit = bump(t, 0.7, 0.95, 1.05, 1.7)
    p.move('pelvis', (0, 0.05 * wind - 0.09 * hit, 0.01 * wind - 0.025 * hit))
    p.rot('chest', pitch=4 * wind - 5 * hit)
    p.rot('neck', pitch=8 * wind - 10 * hit)
    p.rot('head', pitch=10 * wind - 16 * hit)
    p.trunk(curl=6 * wind + 5 * hit, base=0.3, tip=1.4, sway=3, phase=t)
    p.ears(out=22 * max(wind, hit))
    p.foot('FL', dy=-0.12 * hit, dz=0.06 * bump(t, 0.6, 0.75, 0.75, 0.95), flex=-15 * bump(t, 0.6, 0.75, 0.75, 0.95))
    p.foot('FR', dy=-0.04 * hit)
    p.tail(swish=8, lift=12 * max(wind, hit), phase=t)
    p.rot('mahout', pitch=-5 * wind + 6 * hit)
    p.rot('mahout_arm', pitch=25 * wind - 20 * hit)
    p.rot('spear_arm', pitch=-20 * wind + 35 * hit)
    riders_follow(p, t, 0.5)
    return p


def attack_sweep(t):
    """A sideways tusk sweep, right to left; impact at 1.0 s."""
    p = Pose()
    wind = bump(t, 0.0, 0.55, 0.6, 0.8)
    sweep = bump(t, 0.6, 1.0, 1.1, 1.8)
    yaw = -22 * wind + 30 * sweep
    p.rot('chest', yaw=0.25 * yaw)
    p.rot('neck', yaw=0.35 * yaw, pitch=-4 * sweep)
    p.rot('head', yaw=0.5 * yaw, pitch=-8 * sweep, roll=-0.3 * yaw)
    p.move('pelvis', (0, -0.04 * sweep, -0.01 * sweep))
    p.trunk(sway=10 + 10 * sweep, phase=t * 0.9, wave=0.6, curl=3 * wind)
    p.ears(out=18 * max(wind, sweep))
    p.foot('FL', dx=0.05 * sweep, dz=0.05 * bump(t, 0.6, 0.75, 0.75, 0.95))
    p.tail(swish=14, phase=t, lift=8 * sweep)
    p.rot('mahout', yaw=0.1 * yaw)
    p.rot('spear_arm', pitch=30 * sweep)
    riders_follow(p, t, 0.5)
    return p


def attack_structural(t):
    """Against a building: rear onto the hind legs, then come down with the forefeet and drive the
    forehead into the wall; impact (feet landing, head striking) at 1.5 s."""
    p = Pose()
    rear = bump(t, 0.1, 0.95, 1.15, 1.5)
    push = bump(t, 1.3, 1.5, 1.7, 2.3)
    p.move('pelvis', (0, 0.07 * rear - 0.1 * push, -0.05 * rear - 0.03 * push))
    p.rot('pelvis', pitch=7 * rear)
    p.rot('spine', pitch=6 * rear)
    p.rot('chest', pitch=6 * rear - 4 * push)
    p.rot('neck', pitch=4 * rear - 8 * push)
    p.rot('head', pitch=8 * rear - 14 * push)
    for key in ('FL', 'FR'):
        p.foot(key, dy=-0.12 * rear - 0.08 * push, dz=0.34 * rear, flex=-40 * rear)
    for key in ('HL', 'HR'):
        p.foot(key, dy=-0.04 * rear)
    p.trunk(curl=10 * rear + 4 * push, base=0.3, tip=1.6, sway=4, phase=t)
    p.ears(out=26 * max(rear, push))
    p.rot('jaw', pitch=-10 * rear)
    p.tail(lift=18 * rear, swish=6, phase=t)
    p.rot('mahout', pitch=-10 * rear + 6 * push)
    p.rot('howdah', pitch=-2 * rear)
    riders_follow(p, t, 0.3)
    return p


def trample(t):
    """Rearing and stamping with alternate forefeet; the heavy stamp lands at 1.32 s."""
    p = Pose()
    rear = bump(t, 0.1, 0.6, 1.1, 1.35)
    p.move('pelvis', (0, 0.04 * rear, -0.03 * rear))
    p.rot('pelvis', pitch=4 * rear)
    p.rot('chest', pitch=5 * rear)
    p.rot('head', pitch=8 * rear)
    a = bump(t, 0.2, 0.5, 0.55, 0.8)        # left forefoot paws
    b = bump(t, 0.8, 1.1, 1.15, 1.32)        # right forefoot comes down hard
    c = bump(t, 1.4, 1.65, 1.7, 1.95)
    p.foot('FL', dy=-0.08 * a, dz=0.26 * a + 0.12 * c, flex=-35 * a - 20 * c)
    p.foot('FR', dy=-0.1 * b, dz=0.32 * b, flex=-40 * b)
    land = bump(t, 1.3, 1.34, 1.4, 1.7)
    p.move('chest', (0, 0, -0.025 * land))
    p.rot('head', pitch=-6 * land)
    p.trunk(curl=8 * rear, base=0.3, tip=1.5, sway=6, phase=t)
    p.ears(out=24 * rear + 10 * land)
    p.rot('jaw', pitch=-8 * rear)
    p.tail(lift=14 * rear, swish=10, phase=t)
    riders_follow(p, t, 0.8)
    return p


def hit_reaction(t, variant):
    p = Pose()
    k = bump(t, 0.0, 0.1, 0.18, 0.8)
    if variant == 1:
        p.move('pelvis', (0, 0.035 * k, 0))
        p.rot('chest', pitch=3 * k)
        p.rot('head', pitch=7 * k, yaw=5 * k)
        p.trunk(curl=5 * k, sway=6 * k, phase=t * 2)
    else:
        p.move('pelvis', (-0.03 * k, 0, 0))
        p.rot('pelvis', roll=-2.5 * k)
        p.rot('chest', yaw=-6 * k)
        p.rot('head', yaw=-9 * k, pitch=3 * k)
        p.trunk(sway=10 * k, phase=t * 2, wave=0.5)
    p.ears(out=18 * k)
    p.tail(swish=10 * k, phase=t * 2, lift=8 * k)
    p.rot('mahout', pitch=-6 * k)
    riders_follow(p, t, 0.5)
    return p


def trumpet(t):
    """Head up, trunk raised and curled, ears spread, mouth open."""
    p = Pose()
    k = bump(t, 0.0, 0.6, 1.8, 2.5)
    blast = bump(t, 0.6, 0.75, 1.6, 1.9)
    p.rot('neck', pitch=8 * k)
    p.rot('head', pitch=16 * k + 2 * blast * math.sin(2 * math.pi * 9 * t))
    p.rot('chest', pitch=2 * k)
    p.trunk(curl=13 * k, base=0.5, tip=1.5, sway=3 * blast, phase=t * 6)
    p.rot('jaw', pitch=-12 * k)
    p.ears(out=34 * k, flap=4 * blast * math.sin(2 * math.pi * 6 * t))
    p.tail(lift=20 * k, swish=6, phase=t)
    riders_follow(p, t, 0.4)
    return p


def death(t):
    """Stagger, the forelegs buckle, the body rolls onto its left side and settles (3.6 s)."""
    p = Pose()
    stagger = bump(t, 0.0, 0.3, 0.6, 0.9)
    buckle = ss((t - 0.7) / 1.0)
    roll = ss((t - 1.6) / 1.2)
    settle = bump(t, 2.7, 2.9, 2.9, 3.3)
    p.rot('head', pitch=6 * stagger - 18 * buckle + 10 * roll, yaw=8 * stagger)
    p.rot('neck', pitch=-10 * buckle)
    p.move('pelvis', (0.02 * stagger, 0.02 * stagger, -0.16 * buckle))
    p.rot('chest', pitch=-14 * buckle)
    for key in ('FL', 'FR'):
        p.foot(key, dy=0.22 * buckle, dz=0.08 * buckle, flex=-60 * buckle)
    for key in ('HL', 'HR'):
        p.foot(key, dy=-0.08 * buckle, dz=0.02 * buckle)
    p.foot('FR', dx=0.12 * roll, dz=0.25 * roll)
    p.foot('HR', dx=0.1 * roll, dz=0.2 * roll)
    p.trunk(curl=-4 * buckle - 3 * roll, sway=8 * (1 - roll), phase=t)
    p.ears(out=20 * stagger - 10 * roll)
    p.tail(swish=8 * (1 - roll), phase=t, lift=-6 * roll)
    # roll onto the left side about a pivot on the ground under the left feet
    ang = 80 * roll - 3 * settle
    p.root_roll = (ang, (0.42, 0.0, 0.0))
    p.move('pelvis', (0, 0, -0.04 * roll))
    p.rot('mahout', pitch=-10 * stagger, roll=20 * roll)
    p.rot('archer', roll=-12 * roll)
    p.rot('spearman', roll=-15 * roll)
    return p


BUILDERS = {
    'Idle_01': idle_01, 'Idle_02': idle_02, 'Idle_03': idle_03, 'Walk': walk,
    'Turn_Left': lambda t: turn(t, 1), 'Turn_Right': lambda t: turn(t, -1),
    'Attack_Thrust': attack_thrust, 'Attack_Sweep': attack_sweep, 'Attack_Structural': attack_structural,
    'Trample': trample, 'Hit_Reaction_01': lambda t: hit_reaction(t, 1), 'Hit_Reaction_02': lambda t: hit_reaction(t, 2),
    'Trumpet': trumpet, 'Death': death,
}


# --------------------------------------------------------------------------- keying and baking
def apply_pose(rig, p):
    pb = rig.pose.bones
    for b in pb:
        b.rotation_quaternion = (1, 0, 0, 0)
        b.location = (0, 0, 0)
    for bone, (pitch, yaw, roll) in p.items():
        if bone in pb:
            pb[bone].rotation_quaternion = world_rot(rig, bone, pitch, yaw, roll)
    for bone, off in p.loc.items():
        if bone in pb:
            pb[bone].location = set_loc_world(rig, bone, off)
    for key, (dx, dy, dz, flex) in p.feet.items():
        b = f'ik_foot.{key}'
        pb[b].location = set_loc_world(rig, b, (dx, dy, dz))
        pb[b].rotation_quaternion = world_rot(rig, b, pitch=flex)
    rr = getattr(p, 'root_roll', None)
    if rr:
        ang, piv = rr
        q = Quaternion((0, 1, 0), math.radians(ang))
        pv = Vector(piv)
        pb['root'].rotation_quaternion = world_rot(rig, 'root', roll=ang)
        pb['root'].location = set_loc_world(rig, 'root', pv - q @ pv)


def author(rig, names=None):
    """Key every clip through IK, bake each to visual FK keys, drop the authoring actions."""
    sc = bpy.context.scene
    sc.render.fps = FPS
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='POSE')
    rig.animation_data_create()
    baked = []
    for name in (names or list(CLIPS)):
        secs = CLIPS[name][0]
        frames = int(round(secs * FPS))
        src = bpy.data.actions.new(name + '_src')
        rig.animation_data.action = src
        fn = BUILDERS[name]
        for f in range(frames + 1):
            apply_pose(rig, fn(f / FPS))
            for b in rig.pose.bones:
                b.keyframe_insert('rotation_quaternion', frame=f)
                b.keyframe_insert('location', frame=f)
        sc.frame_start, sc.frame_end = 0, frames
        bpy.ops.pose.select_all(action='SELECT')
        bpy.ops.nla.bake(frame_start=0, frame_end=frames, step=1, only_selected=False, visual_keying=True,
                         clear_constraints=False, clear_parents=False, use_current_action=False, bake_types={'POSE'})
        act = rig.animation_data.action
        act.name = name
        act.use_fake_user = True
        act['impact'] = CLIPS[name][1] or -1.0
        bpy.data.actions.remove(src)
        baked.append(act)
    rig.animation_data.action = None
    for b in rig.pose.bones:
        b.rotation_quaternion = (1, 0, 0, 0)
        b.location = (0, 0, 0)
    bpy.ops.object.mode_set(mode='OBJECT')
    return baked


def strip_controls(rig):
    """After baking: remove the IK/copy constraints so the exported skeleton is plain FK."""
    for b in rig.pose.bones:
        for c in list(b.constraints):
            b.constraints.remove(c)
