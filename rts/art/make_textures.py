"""Generate tileable material textures (color + normal map) with numpy.

Run: python art/make_textures.py   (writes art/textures/*.png)
Roof shingles are greyscale so the game can tint them in team colors.
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), 'textures')
N = 512
rng = np.random.default_rng(7)


def noise(scale, octaves=4, seed=0):
    """Tileable value noise in [0, 1]."""
    r = np.random.default_rng(seed)
    out = np.zeros((N, N))
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cells = scale * 2 ** o
        g = r.random((cells, cells))
        g = np.pad(g, ((0, 1), (0, 1)), mode='wrap')
        x = np.linspace(0, cells, N, endpoint=False)
        xi = x.astype(int)
        xf = x - xi
        xf = xf * xf * (3 - 2 * xf)
        a = g[np.ix_(xi, xi)]
        b = g[np.ix_(xi, xi + 1)]
        c = g[np.ix_(xi + 1, xi)]
        d = g[np.ix_(xi + 1, xi + 1)]
        fy, fx = xf[:, None], xf[None, :]
        out += amp * (a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy)
        total += amp
        amp *= 0.5
    return out / total


def normal_from_height(h, strength=4.0):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def save(name, rgb, height, strength=4.0):
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/{name}.png')
    Image.fromarray((normal_from_height(height, strength) * 255).astype(np.uint8)).save(f'{OUT}/{name}_n.png')


def tint(gray, color):
    return gray[..., None] * np.array(color)[None, None, :]


yy, xx = np.mgrid[0:N, 0:N] / N


def shingles():
    rows, cols = 8, 8
    ry = (yy * rows) % 1
    row = (yy * rows).astype(int)
    cx = (xx * cols + (row % 2) * 0.5) % 1
    col = ((xx * cols + (row % 2) * 0.5) % cols).astype(int)
    tone = rng.random((rows, cols + 1))[row, col] * 0.25 + 0.7
    # each tile: lighter top, darker rounded bottom edge, gaps between
    shade = 1.0 - 0.45 * ry ** 3
    edge = np.minimum(cx, 1 - cx)
    gap = np.clip(edge / 0.04, 0, 1)
    round_bottom = np.clip((1 - ry) / 0.06, 0, 1)
    n = noise(16, 3, 1)
    g = tone * shade * (0.55 + 0.45 * gap) * (0.8 + 0.2 * round_bottom) * (0.85 + 0.3 * n)
    h = (ry * 0.6 + gap * 0.4) * round_bottom + n * 0.15
    save('shingles', tint(g, (1, 1, 1)), h, 5)


def plaster():
    n1, n2 = noise(4, 5, 2), noise(24, 3, 3)
    stain = np.clip((noise(3, 4, 4) - 0.55) * 3, 0, 1)
    g = 0.86 + 0.08 * n1 + 0.06 * n2 - 0.16 * stain * (0.5 - 0.5 * np.cos(2 * np.pi * yy))
    rgb = tint(g, (0.95, 0.88, 0.74))
    save('plaster', rgb, n2 * 0.4 + n1 * 0.2, 2)


def wood():
    planks = 4
    px = (xx * planks) % 1
    pid = (xx * planks).astype(int)
    offs = rng.random(planks + 1)[pid]
    grain = np.sin((xx * 60 + noise(6, 3, 5) * 8 + offs * 10) * np.pi) * 0.5 + 0.5
    seam = np.clip(np.minimum(px, 1 - px) / 0.03, 0, 1)
    knots = np.clip((noise(10, 2, 6) - 0.78) * 8, 0, 1)
    g = (0.75 + 0.2 * grain - 0.35 * knots + 0.15 * offs) * (0.55 + 0.45 * seam)
    rgb = tint(g, (0.52, 0.34, 0.2))
    save('wood', rgb, grain * 0.3 + seam * 0.7, 4)


def stone():
    rows = 6
    row = (yy * rows).astype(int)
    ry = (yy * rows) % 1
    widths = rng.random((rows, 12)) * 0.6 + 0.7
    edges = np.cumsum(widths, 1)
    edges = edges / edges[:, -1:] 
    shift = rng.random(rows)[row]
    x = (xx + shift) % 1
    idx = np.zeros_like(x, dtype=int)
    for k in range(11):
        idx += (x > edges[row, k]).astype(int)
    left = np.where(idx == 0, 0, edges[row, np.maximum(idx - 1, 0)])
    right = edges[row, idx]
    ex = np.minimum(x - left, right - x) * 6
    ey = np.minimum(ry, 1 - ry)
    mortar = np.clip(np.minimum(ex, ey) / 0.06, 0, 1)
    tone = rng.random((rows, 12))[row, idx] * 0.25 + 0.65
    n = noise(20, 4, 7)
    bulge = np.sqrt(np.clip(np.minimum(ex, ey) * 4, 0, 1))
    g = tone * (0.8 + 0.25 * n) * (0.45 + 0.55 * mortar)
    rgb = tint(g, (0.78, 0.76, 0.72))
    save('stone', rgb, bulge * 0.8 + n * 0.2, 5)


def thatch():
    n = noise(8, 4, 8)
    strands = np.sin((xx * 140 + noise(5, 2, 9) * 20) * np.pi) * 0.5 + 0.5
    rows = (yy * 10) % 1
    g = (0.6 + 0.25 * strands + 0.15 * n) * (0.75 + 0.25 * (1 - rows ** 2))
    save('thatch', tint(g, (0.86, 0.72, 0.42)), strands * 0.5 + (1 - rows) * 0.5, 3)


for f in (shingles, plaster, wood, stone, thatch):
    f()
print('textures written to', OUT)
