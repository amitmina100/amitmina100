"""The foliage atlas for the trees: leaf clusters, needle sprays and bark in one image.

    python3 art/foliage.py            -> public/textures/foliage.webp, public/textures/crops.webp

Layout (u right, v up, as Blender's UVs):
    v 0.50-1.00   u 0-0.5 broadleaf (oak/beech) cluster    u 0.5-1 birch cluster
    v 0.25-0.50   u 0-0.5 pine spray                      u 0.5-1 spruce spray
    v 0.00-0.25   u 0-0.5 brown bark                      u 0.5-1 birch bark
The trees' leaf cards sample the upper three quarters, their trunks and limbs the bottom quarter
(the game tells leaves from bark by that, for the wind's flutter). Everything is drawn here with
plain shapes, at twice the size and scaled down for clean edges; the colour of every transparent
pixel is filled from the nearest leaf so the edges don't go dark when the image is shrunk.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'textures', 'foliage.webp')
N = 1024          # final size
SS = 2            # supersampling


def rgb(h, s, v):
    """hsv in 0..1 to 0..255 ints"""
    i = int(h * 6) % 6
    f = h * 6 - int(h * 6)
    p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    r, g, b = [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)][i]
    return int(r * 255), int(g * 255), int(b * 255)


def leaf(d, cx, cz, length, width, ang, col, lobes=0):
    """One leaf: a pointed oval (or lobed, like an oak's), with a darker midrib."""
    pts = []
    for k in range(25):
        t = k / 24
        # half width along the leaf: round at the base, pointed at the tip
        w = width * math.sin(math.pi * t) ** 0.85 * (1 - 0.25 * t)
        if lobes:
            w *= 0.82 + 0.18 * abs(math.sin(t * math.pi * lobes))
        pts.append((t * length, w))
    outline = pts + [(x, -y) for x, y in reversed(pts)]
    ca, sa = math.cos(ang), math.sin(ang)
    poly = [(cx + x * ca - y * sa, cz + x * sa + y * ca) for x, y in outline]
    d.polygon(poly, fill=col + (255,))
    dark = tuple(int(c * 0.72) for c in col) + (255,)
    d.line([(cx, cz), (cx + length * 0.9 * ca, cz + length * 0.9 * sa)], fill=dark, width=max(1, int(width * 0.12)))


def cluster(size, seed, hue, sat, val, n, leaf_len, birch=False):
    """A round spray of leaves on a few twigs, denser and darker in the middle."""
    rnd = random.Random(seed)
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size / 2
    # twigs from the bottom middle out into the cluster
    for k in range(6):
        a = -math.pi / 2 + rnd.uniform(-1.1, 1.1)
        r = size * rnd.uniform(0.28, 0.42)
        d.line([(c, size * 0.92), (c + math.cos(a) * r, c + 0.1 * size + math.sin(a) * r)],
               fill=(70, 52, 34, 255) if not birch else (90, 80, 60, 255), width=int(size * 0.012))
    leaves = []
    for _ in range(n):
        # more leaves towards the middle, a ragged round edge
        a = rnd.uniform(0, math.tau)
        rr = size * 0.43 * math.sqrt(rnd.random()) * (0.85 + 0.15 * math.sin(a * 5 + seed))
        x, z = c + math.cos(a) * rr, c + math.sin(a) * rr * 0.92
        depth = 1 - rr / (size * 0.43)          # 1 in the middle (shadowed), 0 at the rim (lit)
        leaves.append((depth, x, z))
    leaves.sort(key=lambda t: -t[0])            # the inside first, the lit rim on top
    for depth, x, z in leaves:
        v = val * (1.0 - 0.38 * depth) * rnd.uniform(0.88, 1.1)
        col = rgb(hue + rnd.uniform(-0.025, 0.025), sat * rnd.uniform(0.85, 1.1), min(1, v))
        L = leaf_len * size * rnd.uniform(0.75, 1.2)
        leaf(d, x, z, L, L * (0.42 if birch else 0.36), rnd.uniform(0, math.tau), col, lobes=0 if birch else 3)
    return im


def spray(w, h, seed, hue, sat, val, needles, droop):
    """A conifer spray filling its card: a twig from the left edge out to the right, with side
    shoots fanning up and down, every one thick with needles; darker towards the twig's base."""
    rnd = random.Random(seed)
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    def twig(x0, y0, length, ang, depth):
        pts = []
        for k in range(25):
            t = k / 24
            a = ang + droop * t
            pts.append((x0 + math.cos(a) * length * t, y0 + math.sin(a) * length * t))
        d.line(pts, fill=(58, 42, 28, 255), width=max(2, int(7 - depth * 2)))
        for k in range(needles):
            t = (k + rnd.random()) / needles
            px, py = pts[int(t * 24)]
            for s in (-1, 1):
                na = ang + droop * t + s * rnd.uniform(0.5, 1.15)
                nl = h * rnd.uniform(0.09, 0.15) * (1.15 - 0.45 * t) * (1 - 0.25 * depth)
                v = val * rnd.uniform(0.78, 1.15) * (0.72 + 0.4 * (t * 0.6 + 0.4 * (x0 / w)))
                d.line([(px, py), (px + math.cos(na) * nl, py + math.sin(na) * nl)],
                       fill=rgb(hue + rnd.uniform(-0.025, 0.025), sat * rnd.uniform(0.9, 1.1), min(1, v)) + (255,), width=max(2, int(h * 0.016)))
        if depth < 2:
            for k in range(6):
                t = 0.12 + 0.13 * k
                px, py = pts[int(t * 24)]
                side = 1 if k % 2 else -1
                twig(px, py, length * (1 - t) * rnd.uniform(0.5, 0.7), ang + droop * t + side * rnd.uniform(0.45, 0.75), depth + 1)

    twig(w * 0.01, h * 0.5, w * 0.97, -droop * 0.35, 0)
    return im


def bark(w, h, seed, base, dark, birch=False):
    """Bark: vertical furrows (brown) or white with black dashes (birch)."""
    rnd = random.Random(seed)
    im = Image.new('RGBA', (w, h), base + (255,))
    d = ImageDraw.Draw(im)
    if birch:
        for _ in range(140):
            x, y = rnd.uniform(0, w), rnd.uniform(0, h)
            L = rnd.uniform(w * 0.03, w * 0.12)
            d.line([(x, y), (x + L, y + rnd.uniform(-2, 2))], fill=dark + (255,), width=int(rnd.uniform(2, 6)))
        for _ in range(300):
            x, y = rnd.uniform(0, w), rnd.uniform(0, h)
            g = rnd.randint(200, 240)
            d.point((x, y), fill=(g, g, g - 8, 255))
    else:
        for _ in range(90):
            x = rnd.uniform(0, w)
            pts = [(x + rnd.uniform(-6, 6), y) for y in range(0, h + 20, 20)]
            d.line(pts, fill=dark + (255,), width=int(rnd.uniform(3, 9)))
        for _ in range(500):
            x, y = rnd.uniform(0, w), rnd.uniform(0, h)
            g = rnd.uniform(0.85, 1.15)
            d.point((x, y), fill=tuple(min(255, int(c * g)) for c in base) + (255,))
    return im.filter(ImageFilter.GaussianBlur(1.2))


def bleed(im):
    """Give transparent pixels the colour of the nearest opaque one (repeated blur and fill)."""
    rgbim = im.convert('RGB')
    alpha = im.getchannel('A')
    filled = Image.new('RGB', im.size, (60, 80, 40))
    filled.paste(rgbim, mask=alpha.point(lambda a: 255 if a > 20 else 0))
    for r in (2, 4, 8, 16, 32):
        blur = filled.filter(ImageFilter.GaussianBlur(r))
        mask = alpha.point(lambda a: 255 if a > 20 else 0)
        blur.paste(filled, mask=mask)
        filled = blur
    out = filled.convert('RGBA')
    out.putalpha(alpha)
    return out


def crops():
    """A tuft of cereal: thin blades fanning up from the soil, ears of grain on the taller stems.
    Drawn in light, nearly neutral tones: the game tints it from lush green to straw as the farm
    is harvested (public/textures/crops.webp, 256 x 256, v up)."""
    S2 = 512
    rnd = random.Random(11)
    im = Image.new('RGBA', (S2, S2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    blades = []
    for _ in range(46):
        x0 = S2 * 0.5 + rnd.uniform(-0.18, 0.18) * S2
        lean = rnd.uniform(-0.5, 0.5)
        h = S2 * rnd.uniform(0.55, 0.95)
        blades.append((rnd.random(), x0, lean, h))
    blades.sort()
    for depth, x0, lean, h in blades:
        pts = []
        for k in range(16):
            t = k / 15
            pts.append((x0 + lean * h * 0.35 * t * t, S2 - t * h))
        v = int(150 + 90 * depth)
        for k in range(15):
            w = max(2, int(7 * (1 - k / 15)))
            g = int(v * (0.72 + 0.28 * k / 15))
            d.line([pts[k], pts[k + 1]], fill=(g, g, int(g * 0.9), 255), width=w)
        if h > S2 * 0.62:
            # a slim ear of grain: small seeds in two rows up the stem's tip, with fine whiskers
            tx, ty = pts[-1]
            for k in range(8):
                t = k / 8
                cx, cy = tx - lean * 8 * t, ty + 34 * t
                g = int(v * 1.08)
                for sd in (-1, 1):
                    d.ellipse([cx + sd * 3 - 3, cy - 5, cx + sd * 3 + 3, cy + 5], fill=(min(255, g), min(255, g), int(g * 0.8), 255))
                    d.line([(cx + sd * 4, cy - 2), (cx + sd * 4 + sd * 10 + lean * 6, cy - 26)], fill=(min(255, g), min(255, g), int(g * 0.8), 200), width=1)
    # broad leaves curling out and down from low on the stems
    for _ in range(16):
        x0 = S2 * 0.5 + rnd.uniform(-0.12, 0.12) * S2
        y0 = S2 - rnd.uniform(0.05, 0.3) * S2
        side = rnd.choice((-1, 1))
        L = S2 * rnd.uniform(0.25, 0.42)
        pts = [(x0 + side * L * t * 0.9, y0 - L * (0.9 * t - 0.7 * t * t)) for t in (k / 12 for k in range(13))]
        v = int(rnd.uniform(150, 215))
        for k in range(12):
            d.line([pts[k], pts[k + 1]], fill=(v, v, int(v * 0.88), 255), width=max(2, int(9 * (1 - k / 12) + 2)))
    out = bleed(im.resize((256, 256), Image.LANCZOS))
    path = os.path.join(ROOT, 'public', 'textures', 'crops.webp')
    out.save(path, 'WEBP', quality=90, method=6)
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')


def main():
    S = N * SS
    atlas = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    half, quarter = S // 2, S // 4
    # PIL's y runs down: v 0.5..1 is the top half of the image
    atlas.paste(cluster(half, 1, 0.25, 0.62, 0.62, 420, 0.075), (0, 0))
    atlas.paste(cluster(half, 2, 0.2, 0.6, 0.78, 380, 0.065, birch=True), (half, 0))
    atlas.paste(spray(half, quarter, 3, 0.29, 0.55, 0.6, 46, 0.25), (0, half))
    atlas.paste(spray(half, quarter, 4, 0.36, 0.5, 0.52, 54, 0.3), (half, half))
    atlas.paste(bark(half, quarter, 5, (104, 82, 62), (54, 40, 28)), (0, half + quarter))
    atlas.paste(bark(half, quarter, 6, (222, 218, 205), (34, 30, 28), birch=True), (half, half + quarter))
    atlas = atlas.resize((N, N), Image.LANCZOS)
    atlas = bleed(atlas)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    atlas.save(OUT, 'WEBP', quality=88, method=6)
    print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')
    crops()


if __name__ == '__main__':
    main()
