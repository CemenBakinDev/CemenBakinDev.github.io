#!/usr/bin/env python3
"""Light the Time Heist islands and lay them out for the site.

    python3 tools/light_islands.py DIR          DIR holds KIND.json per island

The JSON is what the game's own headless lens writes (time-heist,
scripts/lens/island.luau): height and material colour per cell. It samples 240
cells across; for these pictures run a copy of it with N = 1440:

    sed 's/^local N = 240 .*/local N = 1440/' scripts/lens/island.luau > scripts/lens/hi.luau
    LENS_ROOT="$PWD" lune run scripts/lens/hi.luau jarlskeep 1 DIR/jarlskeep.json

Nothing here is invented but the light: a low sun from the back left with cast
shadows, the sky's own light in the hollows, and shallows round the coast.
Seen from 52 degrees up. Needs numpy and Pillow.
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")
KINDS = ("jarlskeep", "greenholm", "bridgehold", "longstrand", "bergfast", "cinderrock", "crookbay", "barstrand")
FOAM = 0xEEF8FF                               # shoreFoam in the game's palette.luau
SUN, SKY = np.array([1.0, 0.93, 0.80]), np.array([0.62, 0.76, 1.0])
TILT = np.radians(52)


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)


def blur(a, sigma):
    r = int(3 * sigma + 1)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    a = np.pad(a, r, mode="edge")
    rows = lambda m: np.apply_along_axis(lambda v: np.convolve(v, k, "valid"), 1, m)
    return rows(rows(a).T).T


def distance(land, cap):
    """Cells to the nearest land, by growing it: a cross and a square in turn."""
    d, m = np.where(land, 0, cap).astype(float), land.copy()
    for i in range(1, cap):
        p = np.pad(m, 1)
        q = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
        if i % 2:
            q |= p[:-2, :-2] | p[:-2, 2:] | p[2:, :-2] | p[2:, 2:]
        d[q & ~m] = i
        m = q
    return blur(d, 3)


def draw(path):
    d = json.load(open(path))
    grid, tint, n, step = np.array(d["grid"], float), np.array(d["tint"]), d["n"], d["step"]
    # The surf is thin bars on the water, half transparent in the game: water
    # with foam on it here, not land.
    foam = (tint == FOAM) & (grid < 0)
    land, f = (grid > -9000) & ~foam, n / 720
    h = np.maximum(np.where(land, grid, 0.0), 0) / step
    rgb = linear(np.clip(np.stack([(tint >> 16) & 255, (tint >> 8) & 255, tint & 255], -1) / 255.0, 0, 1))
    rgb[tint < 0] = linear(np.array([0.55, 0.5, 0.38]))

    soft = blur(h, 0.8 * f)
    gx, gz = np.gradient(soft, axis=1), np.gradient(soft, axis=0)
    ln = np.sqrt(gx ** 2 + gz ** 2 + 1)
    sun = np.array([-0.62, 0.60, -0.50])
    sun /= np.linalg.norm(sun)
    facing = np.clip((-gx * sun[0] + sun[1] - gz * sun[2]) / ln, 0, 1)

    # cast shadows: walk towards the sun and see what stands higher
    flat = np.hypot(sun[0], sun[2])
    reach, lit = int(300 * f), np.ones_like(h)
    padded = np.pad(h, reach)
    for k in range(1, reach, max(1, int(2 * f))):
        ox, oz = round(sun[0] / flat * k), round(sun[2] / flat * k)
        over = padded[reach + oz:reach + oz + n, reach + ox:reach + ox + n] - (h + k * sun[1] / flat)
        lit = np.minimum(lit, np.clip(1 - over / (1.2 * f + k * 0.07), 0, 1))
    hollow = np.ones_like(h)
    for sigma, w in ((3, 0.035), (9, 0.02), (24, 0.010)):
        hollow -= np.clip(blur(h, sigma * f) - h, 0, None) * w / f
    hollow = np.clip(hollow, 0.35, 1)[..., None]
    top = rgb * ((facing * lit)[..., None] * SUN * 2.15 + SKY * 0.66 * hollow)
    side = rgb * (SUN * 0.36 + SKY * 0.56)

    away = distance(land, int(160 * f)) * step
    shallow = np.exp(-away / 2.6)[..., None] * 0.34
    # What the sea adds to the ground it is laid on: a shadow, a hint of the
    # shallows, the foam. Nothing else, so no halo whatever that ground is.
    sea, cover = np.zeros((n, n, 3)), np.zeros((n, n, 1))
    for colour, a in ((np.zeros(3), 0.42 * blur(1 - lit, 1.5 * f)[..., None]),
                      (np.array([0.20, 0.46, 0.52]), shallow),
                      (np.array([0.93, 0.97, 1.0]), 0.42 * blur(foam.astype(float), 1.4 * f)[..., None])):
        sea = sea * (1 - a) + linear(colour) * a
        cover = cover * (1 - a) + a
    sea = sea / np.maximum(cover, 1e-4)
    fade = cover[..., 0] * np.clip(1 - away / 40, 0, 1)

    # the sea first, then each cell as a column, back to front
    ct, sn = np.sin(TILT), np.cos(TILT)
    up = int(h.max() * sn) + 4
    height = int(n * ct) + up + 4
    out, alpha = np.zeros((height, n, 3)), np.zeros((height, n))
    for iz in range(n):
        y = int(iz * ct) + up
        for yy in (y, y + 1):
            out[yy] = sea[iz]
            alpha[yy] = np.maximum(alpha[yy], fade[iz])
    xs = np.arange(n)
    for iz in range(n):
        cols = xs[land[iz]]
        if not len(cols):
            continue
        high = np.floor(iz * ct + up - h[iz, cols] * sn).astype(int)
        drop = int(iz * ct) + up + 1 - high
        for dy in range(int(drop.max()) + 1):
            on = dy <= drop
            c, y = cols[on], high[on] + dy
            out[y, c] = top[iz, c] if dy < 2 * f else side[iz, c] * np.clip(1 - 0.35 * dy / (40 * f), 0.6, 1)
            alpha[y, c] = 1

    img = np.clip(out, 0, None)
    img = np.clip(srgb(img * (1 + img / 2.2) / (1 + img) * 1.12), 0, 1)
    pic = Image.fromarray((np.dstack([img, alpha]) * 255).astype(np.uint8), "RGBA")
    pic = pic.crop(Image.fromarray(((alpha > 0.06) * 255).astype(np.uint8)).getbbox())
    return pic.resize((round(pic.width / f), round(pic.height / f)), Image.LANCZOS)


def lay(pics, size, places, name):
    o = Image.new("RGBA", size)
    for kind, cx, cy, w in places:
        im = pics[kind]
        im = im.resize((round(w), round(im.height * w / im.width)), Image.LANCZOS)
        # paste on a sheet of its own first: an island may run over the edge
        sheet = Image.new("RGBA", size)
        sheet.paste(im, (round(cx - im.width / 2), round(cy - im.height / 2)))
        o.alpha_composite(sheet)
    out = os.path.join(ASSETS, name)
    o.save(out, "webp", quality=82, alpha_quality=80, method=6)
    print(name, o.size, os.path.getsize(out) // 1024, "KB")


def main(folder):
    with ProcessPoolExecutor() as ex:
        pics = dict(zip(KINDS, ex.map(draw, [os.path.join(folder, k + ".json") for k in KINDS])))
    # the front page's wide tile, a phone's tile, the write-up, a phone's write-up
    lay(pics, (2480, 940), (("greenholm", 398, 480, 640), ("jarlskeep", 1220, 450, 850), ("longstrand", 2062, 470, 680)), "on-timeheist-s.webp")
    lay(pics, (780, 900), (("jarlskeep", 390, 285, 520), ("greenholm", 200, 700, 340), ("longstrand", 590, 720, 330)), "on-timeheist-xs.webp")
    wide = lambda k: 0.85 if k == "jarlskeep" else 1
    lay(pics, (2464, 1140), [(k, 308 + 616 * (i % 4), 300 + 545 * (i // 4), 540 * wide(k)) for i, k in enumerate(KINDS)], "on-timeheist.webp")
    lay(pics, (780, 1290), [(k, 195 + 390 * (i % 2), 170 + 316 * (i // 2), 340 * wide(k)) for i, k in enumerate(KINDS)], "on-timeheist-m.webp")
    thumb, im = Image.new("RGBA", (280, 184)), pics["jarlskeep"].copy()
    im.thumbnail((190, 180), Image.LANCZOS)
    thumb.alpha_composite(im, ((280 - im.width) // 2, 2))
    thumb.save(os.path.join(ASSETS, "thumb-timeheist.webp"), "webp", quality=90, method=6)


if __name__ == "__main__":
    main(sys.argv[1])
