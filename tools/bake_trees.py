#!/usr/bin/env python3
"""The trees that stand near the town, one by one -> assets/bergen/trees.bin

    uv run --with numpy --with pillow --with pyproj --with tifffile --with imagecodecs tools/bake_trees.py

Reads what bake_bergen.py has fetched. A tree is a cell of the 6.25 m laser
scan where the surface is 3 to 28 m over the ground and no building stands
within 2 m (the scan is read at the cell's centre, not averaged over it, so a
garden beside a house still counts). Its height is the scan's; its place is
the centre, moved up to 2.6 m at random as long as that is clear of houses. Farther than REACH from the camera, or
out of its view, the woods stay the terrain's own texture.

Little endian, gzipped: count uint32, then per tree in rows from north to
south: x and z int16 (metres, as differences) and height uint8 (0.125 m), each
field in its own run. A tree stands on the ground the page draws."""
import gzip, json, os, struct, sys
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bake_bergen as B
from pyproj import Transformer

REACH = 3600.0
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:25832", always_xy=True)
ground, surface = B.mosaic("dtm"), B.mosaic("dom")
over = np.clip(surface - ground, 0, 120)
cam = B.CAMERA
H, W = over.shape
cx, cz = (B.E0 + B.E1) / 2, (B.N0 + B.N1) / 2
rr, cc = np.nonzero((over >= 3) & (over <= 28) & (ground > 0.6) & (ground < 230))
x = B.E0 + (cc + 0.5) * B.FINE - cx
z = cz - (B.N1 - (rr + 0.5) * B.FINE)
d = np.hypot(x - cam["x"], z - cam["z"])
a = np.degrees(np.arctan2(x - cam["x"], -(z - cam["z"]))) - cam["heading"]
a = (a + 180) % 360 - 180
ok = (d < REACH) & (np.abs(a) < 34) & (d > 150)
rng = np.random.default_rng(7)
# Every one near by, thinner farther off, where the woods' own texture is
# under them.
keep = rng.random(len(x)) < np.clip(1.3 - d / 4000, 0, 1)
ok &= keep
x, z, rr, cc = x[ok], z[ok], rr[ok], cc[ok]
# The houses at 1.56 m a cell, over the part the camera sees, grown by 2 m.
S, F = REACH * 2 + 200, 4 / B.FINE
x0, z0 = cam["x"] - S / 2, cam["z"] - S / 2
m = Image.new("L", (int(S * F), int(S * F)), 0)
dr = ImageDraw.Draw(m)
for wy in json.load(open(os.path.join(B.CACHE, "buildings_geom.json"), encoding="utf-8"))["elements"]:
    g = wy.get("geometry")
    if not g or len(g) < 4:
        continue
    ex, ny = to_utm.transform([q["lon"] for q in g], [q["lat"] for q in g])
    p = [((e - cx - x0) * F, (cz - q - z0) * F) for e, q in zip(ex, ny)]
    dr.polygon(p, fill=1)
    dr.line(p + [p[0]], fill=1, width=3)
house = np.array(m, dtype=bool)
inside = lambda x, z: house[np.clip(((z - z0) * F).astype(int), 0, house.shape[0] - 1), np.clip(((x - x0) * F).astype(int), 0, house.shape[1] - 1)]
free = ~inside(x, z)
x, z, rr, cc = x[free], z[free], rr[free], cc[free]
nx, nz = x + rng.uniform(-2.6, 2.6, len(x)), z + rng.uniform(-2.6, 2.6, len(z))
hit = inside(nx, nz)
x = np.round(np.where(hit, x, nx)).astype(int)
z = np.round(np.where(hit, z, nz)).astype(int)
tall = np.clip(np.round(over[rr, cc] * 8), 0, 255).astype(np.uint8)
n = len(x)
dx, dz = np.diff(x, prepend=0).astype("<i2"), np.diff(z, prepend=0).astype("<i2")
blob = struct.pack("<I", n) + dx.tobytes() + dz.tobytes() + tall.tobytes()
out = gzip.compress(blob, 9, mtime=0)
with open(os.path.join(B.OUT, "trees.bin"), "wb") as f:
    f.write(out)
print(n, "trees,", len(out), "bytes; within 1200 m:", int((np.hypot(x - cam["x"], z - cam["z"]) < 1200).sum()), "median height", float(np.median(over[rr, cc])))
