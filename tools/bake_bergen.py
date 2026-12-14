#!/usr/bin/env python3
"""Bake the data behind the live opening field.

The opening of the site is Bergen, rendered in the browser from real data. This
script turns three public sources into the two files the page loads:

  Kartverket, NHM DTM 25832  terrain heights           CC BY 4.0
  Kartverket, NHM DOM 25832  treetops and roofs        CC BY 4.0
  OpenStreetMap, Overpass    buildings and summits     ODbL
  Yale Bright Star Catalogue the stars to magnitude 6  public domain
  (MET Norway and NOAA SWPC are read live by the page itself, not baked)

Output, next to the page:

  assets/bergen/terrain.bin   gzip of: u32 length, varint height residuals,
                              uint8 lights, uint8 canopy (0.5 m units)
  assets/bergen/stars.bin     gzip of: the naked-eye stars, six bytes each
  assets/bergen/scene.json    the grid, the quantisation, the summits, cameras

Run it from the repository root:

  python3 -m venv /tmp/gis && /tmp/gis/bin/pip install numpy tifffile pyproj
  /tmp/gis/bin/python tools/bake_bergen.py

Downloads are cached in tools/.cache (gitignored), so a second run is offline.

Why the format is what it is, briefly. Heights are quantised to QUANT metres
and stored as the residual of a 2D predictor (left + up - upleft), zigzagged
into variable-length bytes: on terrain most residuals are small and fit in
one byte, and that gzips a fifth smaller than fixed int16 (measured). Cells no
camera can ever see are flattened to a coarse copy of themselves: they still
exist, so a camera that drifts a little never looks into a hole, but they cost
almost nothing to ship. The page undoes all of this with DecompressionStream
and one cumulative sum, in a few milliseconds.
"""

import gzip
import json
import math
import os
import struct
import sys
import urllib.parse
import urllib.request

import numpy as np
import tifffile
from pyproj import CRS, Transformer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CACHE = os.path.join(HERE, ".cache")
OUT = os.path.join(ROOT, "assets", "bergen")

# The grid, in UTM zone 32N (EPSG:25832), which is the zone Bergen lies in.
# 32 km square around the city centre: the bowl of the seven mountains in the
# middle, Gullfjellet and the Askøy shore at the edges so the horizon is real.
RES = 25.0
E0, E1 = 281400.0, 313400.0
N0, N1 = 6684800.0, 6716800.0
W = int((E1 - E0) / RES)
H = int((N1 - N0) / RES)

# The camera the page opens on. The bake needs it to decide which buildings
# and which cells can ever be seen; bergen/scene.js reads it from scene.json.
CAMERA = {"x": -1705, "z": -1861, "y": 60, "heading": 135, "pitch": 0.5, "fov": 50}

QUANT = 0.25          # metres per step in the stored heights
OFFSET = -16.0        # stored value 0 means this height
SEA_DEPTH = -6.0      # sea cells are pushed this far under the water plane

UA = "terrain-bake/1.0 (static site build script)"

# The summits the page labels. Names and heights are OpenStreetMap's; the page
# also prints the height the terrain grid itself has there, so the two can be
# compared by anyone who opens the colophon.
SUMMITS = [
    "Ulriken", "Fløyfjellet", "Løvstakken", "Lyderhorn", "Damsgårdsfjellet",
    "Sandviksfjellet", "Rundemanen", "Blåmanen", "Gullfjellet",
]


def fetch(url, name, data=None):
    path = os.path.join(CACHE, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path) and os.path.getsize(path) > 1000:
        return path
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
    print("  fetching", name, file=sys.stderr)
    with urllib.request.urlopen(req, timeout=600) as r, open(path, "wb") as f:
        f.write(r.read())
    return path


def overpass(query, name):
    body = urllib.parse.urlencode({"data": query}).encode()
    return fetch("https://overpass-api.de/api/interpreter", name, body)


FINE = 6.25          # the resolution the models are fetched at
TILE = 8000.0        # metres per fetched tile; 1280 x 1280 cells at FINE


def mosaic(kind):
    """The whole square at FINE metres, from 4x4 WCS tiles.

    kind="dtm" is the bare ground; "dom" is the surface the laser scan first
    hit: treetops and roofs. The WCS samples the 1 m model at the cell
    centres rather than averaging it, so a coarse request is speckle: single
    treetops and the odd ship. Fetching fine and averaging here is what turns
    that into forest density."""
    n = int(TILE / FINE)
    tiles_x = int((E1 - E0) / TILE)
    tiles_y = int((N1 - N0) / TILE)
    out = np.zeros((tiles_y * n, tiles_x * n), dtype=np.float32)
    for i in range(tiles_x):
        for j in range(tiles_y):
            e0, n0 = E0 + i * TILE, N0 + j * TILE
            q = urllib.parse.urlencode({
                "service": "WCS", "request": "GetCoverage", "version": "1.0.0",
                "coverage": f"nhm_{kind}_topo_25832", "crs": "EPSG:25832",
                "bbox": f"{e0:.0f},{n0:.0f},{e0 + TILE:.0f},{n0 + TILE:.0f}",
                "width": n, "height": n, "format": "GeoTIFF",
            })
            path = fetch(f"https://wcs.geonorge.no/skwms1/wcs.hoyde-{kind}-nhm-25832?" + q,
                         os.path.join("tiles", f"{kind}_{i}_{j}.tif"))
            a = tifffile.imread(path).astype(np.float32)
            a[~np.isfinite(a)] = 0
            r = (tiles_y - 1 - j) * n
            out[r:r + n, i * n:(i + 1) * n] = a
    return out


def pool(a, k):
    h, w = a.shape
    return a.reshape(h // k, k, w // k, k).mean(axis=(1, 3))


def lonlat_box():
    inv = Transformer.from_crs(25832, 4326, always_xy=True)
    lo0, la0 = inv.transform(E0, N0)
    lo1, la1 = inv.transform(E1, N1)
    return min(la0, la1), min(lo0, lo1), max(la0, la1), max(lo0, lo1)


def buildings(to_utm):
    s, w, n, e = lonlat_box()
    path = overpass(
        f'[out:csv(::lat,::lon;false)][timeout:300];'
        f'way["building"]({s:.4f},{w:.4f},{n:.4f},{e:.4f});out center qt;',
        "buildings.csv")
    pts = np.loadtxt(path, delimiter="\t", ndmin=2)
    x, y = to_utm.transform(pts[:, 1], pts[:, 0])
    return np.array(x), np.array(y)


def peaks(to_utm):
    s, w, n, e = lonlat_box()
    path = overpass(
        f'[out:json][timeout:60];node["natural"="peak"]({s:.4f},{w:.4f},{n:.4f},{e:.4f});out;',
        "peaks.json")
    return json.load(open(path, encoding="utf-8"))["elements"]


def blur(a, passes):
    """Box blur, separable, edge-clamped. Cheap stand-in for a Gaussian."""
    a = a.astype(np.float64)
    for _ in range(passes):
        p = np.pad(a, 1, mode="edge")
        a = (p[:-2, 1:-1] + p[1:-1, 1:-1] + p[2:, 1:-1]) / 3
        p = np.pad(a, 1, mode="edge")
        a = (p[1:-1, :-2] + p[1:-1, 1:-1] + p[1:-1, 2:]) / 3
    return a


def sea_mask(h):
    """Sea is the low, flat ground connected to the edge of the grid.

    The DTM has no bathymetry: open water reads as a height near zero. Flood
    fill from every low edge cell, so a dock or a low field inland that also
    reads zero is not mistaken for the fjord."""
    low = h <= 0.6
    mask = np.zeros_like(low)
    stack = [(r, c) for r in (0, H - 1) for c in range(W) if low[r, c]]
    stack += [(r, c) for c in (0, W - 1) for r in range(H) if low[r, c]]
    while stack:
        r, c = stack.pop()
        if mask[r, c]:
            continue
        mask[r, c] = True
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < H and 0 <= cc < W and low[rr, cc] and not mask[rr, cc]:
                stack.append((rr, cc))
    return mask


def bake_stars(limit=6.0):
    """The Yale Bright Star Catalogue, 5th edition (Hoffleit & Warren 1991),
    every star to magnitude 6: the naked-eye sky. Packed six bytes a star:
    RA uint16, Dec int16, V magnitude uint8, B-V int8."""
    path = fetch("http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz", "bsc5.dat.gz")
    out = bytearray()
    n = 0
    for line in gzip.open(path, "rt", encoding="latin-1"):
        if len(line) < 114 or not line[75:77].strip() or not line[102:107].strip():
            continue
        v = float(line[102:107])
        if v > limit:
            continue
        ra = (int(line[75:77]) + int(line[77:79]) / 60 + float(line[79:83]) / 3600) * 15
        de = int(line[84:86]) + int(line[86:88]) / 60 + int(line[88:90]) / 3600
        if line[83] == "-":
            de = -de
        bv = float(line[109:114]) if line[109:114].strip() else 0.6
        out += struct.pack("<HhBb",
                           int(round(ra / 360 * 65535)), int(round(de / 90 * 32767)),
                           int(round((v + 2.0) * 30)), int(round(max(-0.5, min(2.0, bv)) * 60)))
        n += 1
    with open(os.path.join(OUT, "stars.bin"), "wb") as f:
        f.write(gzip.compress(bytes(out), 9, mtime=0))
    return n


def simplify(pts, tol):
    """Douglas-Peucker on an open polyline."""
    if len(pts) < 3:
        return pts
    a, b = np.array(pts[0]), np.array(pts[-1])
    ab = b - a
    L = np.hypot(*ab)
    best, idx = 0.0, 0
    for i in range(1, len(pts) - 1):
        p = np.array(pts[i])
        d = abs(ab[0] * (a[1] - p[1]) - ab[1] * (a[0] - p[0])) / L if L > 1e-9 else np.hypot(*(p - a))
        if d > best:
            best, idx = d, i
    if best <= tol:
        return [pts[0], pts[-1]]
    return simplify(pts[:idx + 1], tol)[:-1] + simplify(pts[idx:], tol)


def footprint_mask(to_utm, shape):
    from PIL import Image, ImageDraw
    path = os.path.join(CACHE, "buildings_geom.json")
    if not os.path.exists(path):
        return np.zeros(shape, dtype=bool)
    m = Image.new("L", (shape[1], shape[0]), 0)
    d = ImageDraw.Draw(m)
    for wy in json.load(open(path, encoding="utf-8"))["elements"]:
        g = wy.get("geometry")
        if not g or len(g) < 4:
            continue
        ex, ny = to_utm.transform([q["lon"] for q in g], [q["lat"] for q in g])
        d.polygon([((e - E0) / FINE, (N1 - n) / FINE) for e, n in zip(ex, ny)], fill=1, outline=1)
    a = np.array(m, dtype=bool)
    grown = a.copy()                      # one cell of margin: eaves, walls
    grown[1:] |= a[:-1]; grown[:-1] |= a[1:]; grown[:, 1:] |= a[:, :-1]; grown[:, :-1] |= a[:, 1:]
    return grown


def bake_buildings(to_utm, ground_f, surface_f, cam, reach=5200.0):
    """Every building OpenStreetMap has within `reach` of the camera and
    inside its field, extruded to the height the laser scan measured for it.

    The roof is the 85th percentile of the surface model inside the outline
    and the foot the 15th percentile of the ground model, so a tree over the
    roof or a ramp beside it does not set the height. Outlines are simplified
    to half a metre and stored as 1 m steps: at the nearest building, a
    kilometre off, a metre is under two pixels."""
    from PIL import Image, ImageDraw
    path = os.path.join(CACHE, "buildings_geom.json")
    if not os.path.exists(path):
        s, w, n, e = 60.3593, 5.2366, 60.4307, 5.4173
        overpass(f'[out:json][timeout:300];way["building"]({s},{w},{n},{e});out geom qt;',
                 "buildings_geom.json")
    ways = json.load(open(path, encoding="utf-8"))["elements"]
    cx, cz = (E0 + E1) / 2, (N0 + N1) / 2
    head = math.radians(cam["heading"])
    out = bytearray()
    kept = laser = 0
    skipped_far = skipped_small = 0
    for wy in ways:
        g = wy.get("geometry")
        if not g or len(g) < 4:
            continue
        lon = np.array([q["lon"] for q in g]); lat = np.array([q["lat"] for q in g])
        ex, ny = to_utm.transform(lon, lat)
        x, z = np.array(ex) - cx, cz - np.array(ny)
        if np.hypot(x[0] - x[-1], z[0] - z[-1]) < 0.01:
            x, z = x[:-1], z[:-1]
        mx, mz = x.mean() - cam["x"], z.mean() - cam["z"]
        dist = math.hypot(mx, mz)
        ang = math.atan2(mx, -mz) - head
        ang = (ang + math.pi) % (2 * math.pi) - math.pi
        if dist > reach or abs(ang) > math.radians(70):
            skipped_far += 1
            continue
        area = 0.5 * (np.dot(x, np.roll(z, 1)) - np.dot(z, np.roll(x, 1)))
        if abs(area) < 30:
            skipped_small += 1
            continue
        if area < 0:                      # counter-clockwise seen from above
            x, z = x[::-1], z[::-1]
        ring = list(zip(x.tolist(), z.tolist()))
        ring = simplify(ring + [ring[0]], 0.5)[:-1]
        if len(ring) < 3:
            continue
        # Laser heights inside the outline, on the fine grid.
        cols = (np.array([p[0] for p in ring]) + cx - E0) / FINE
        rows = (np.array([p[1] for p in ring]) + (N1 - cz)) / FINE
        c0, c1 = int(cols.min()), int(cols.max()) + 2
        r0, r1 = int(rows.min()), int(rows.max()) + 2
        roof = foot = None
        if c0 >= 0 and r0 >= 0 and c1 < ground_f.shape[1] and r1 < ground_f.shape[0]:
            m = Image.new("L", (c1 - c0, r1 - r0), 0)
            ImageDraw.Draw(m).polygon([(c - c0, r - r0) for c, r in zip(cols, rows)], fill=1)
            m = np.array(m, dtype=bool)
            if m.sum() == 0:
                m[int(rows.mean()) - r0, int(cols.mean()) - c0] = True
            sf = surface_f[r0:r1, c0:c1][m]
            gf = ground_f[r0:r1, c0:c1][m]
            roof, foot = float(np.percentile(sf, 85)), float(np.percentile(gf, 15))
        tags = wy.get("tags", {})
        height = None
        if roof is not None and roof - foot >= 2.5:
            height = roof - foot
            laser += 1
        else:
            try:
                height = float(tags.get("building:levels")) * 3.0 + 1.5
            except (TypeError, ValueError):
                height = 6.0
        if foot is None:
            foot = 0.0
        height = min(height, 150.0)
        q = [(int(round(px)), int(round(pz))) for px, pz in ring]
        dq = []
        for i, (px, pz) in enumerate(q):
            if i == 0:
                continue
            dq.append((px - q[i - 1][0], pz - q[i - 1][1]))
        if any(abs(a) > 127 or abs(b) > 127 for a, b in dq) or len(q) > 255:
            continue
        out += struct.pack("<BhhhH", len(q), q[0][0], q[0][1], int(round(foot * 4)), int(round(height * 4)))
        for a, b in dq:
            out += struct.pack("<bb", a, b)
        kept += 1
    with open(os.path.join(OUT, "buildings.bin"), "wb") as f:
        f.write(gzip.compress(bytes(out), 9, mtime=0))
    print(f"  buildings: {kept} kept ({laser} with laser heights), {skipped_far} out of view, "
          f"{skipped_small} under 30 m2", file=sys.stderr)
    return kept, laser


def bake_skyline(h, cam, span=110.0, step=0.2):
    """The ridge line as the camera sees it: for each bearing, the highest
    elevation angle along the sight line, earth curvature included. Written
    as an SVG path the page uses as a mask, so it takes the theme's ink."""
    cx, cz = cam["x"], cam["z"]
    eye = cam["y"]
    bearings = np.arange(-span / 2, span / 2 + step, step) + cam["heading"]
    r = np.geomspace(60, 30000, 900)
    pts = []
    for b in bearings:
        a = math.radians(b)
        x = cx + r * math.sin(a); z = cz - r * math.cos(a)
        # Bilinear between cell centres: the nearest cell drew the ridge as
        # a staircase of 25 m steps.
        fc = (x + (E1 - E0) / 2) / RES - 0.5; fr = (z + (N1 - N0) / 2) / RES - 0.5
        c0 = np.floor(fc).astype(int); r0 = np.floor(fr).astype(int)
        tc = fc - c0; tr = fr - r0
        ok = (c0 >= 0) & (c0 < W - 1) & (r0 >= 0) & (r0 < H - 1)
        hh = np.full(r.shape, -10.0)
        c, rr, u, v = c0[ok], r0[ok], tc[ok], tr[ok]
        hh[ok] = (h[rr, c] * (1 - u) * (1 - v) + h[rr, c + 1] * u * (1 - v)
                  + h[rr + 1, c] * (1 - u) * v + h[rr + 1, c + 1] * u * v)
        hh -= r * r / (2 * 6371e3 / 0.87)
        pts.append(math.degrees(np.max(np.arctan2(hh - eye, r))))
    pts = np.array(pts)
    # A light Gaussian (0.3 degrees) over what is left of the grid's grain.
    k = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2); k /= k.sum()
    pts = np.convolve(np.pad(pts, 4, mode="edge"), k, mode="valid")
    # 1600 x 200 box: the horizon (0 degrees) at the bottom edge, the
    # highest ridge a little under the top.
    top = max(pts.max(), 0.5) * 1.08
    X = (bearings - bearings[0]) / (bearings[-1] - bearings[0]) * 1600
    Y = 200 - np.clip(pts, 0, top) / top * 200
    # Every other sample is enough once smoothed; half the bytes.
    X, Y = X[::2], Y[::2]
    # Through the midpoints, each sample a control point: a curve with no
    # corners, so the mask's edge is smooth at any width.
    mx, my = (X[:-1] + X[1:]) / 2, (Y[:-1] + Y[1:]) / 2
    d = (f"M0 200 L{X[0]:.1f} {Y[0]:.1f} L{mx[0]:.1f} {my[0]:.1f} "
         + " ".join(f"Q{X[i]:.1f} {Y[i]:.1f} {mx[i]:.1f} {my[i]:.1f}" for i in range(1, len(mx)))
         + f" L{X[-1]:.1f} {Y[-1]:.1f} L1600 200 Z")
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 200" preserveAspectRatio="none">'
           f'<path d="{d}" fill="#000"/></svg>\n')
    with open(os.path.join(OUT, "skyline.svg"), "w") as f:
        f.write(svg)


def skyline_only():
    """`--skyline`: redraw only the ridge line, from the cached terrain."""
    h = pool(mosaic("dtm"), int(RES / FINE)).astype(np.float64)
    h = np.where(sea_mask(h), SEA_DEPTH, h)
    bake_skyline(h, CAMERA)


def main():
    if "--skyline" in sys.argv:
        return skyline_only()
    utm = CRS.from_epsg(25832)
    to_utm = Transformer.from_crs(4326, 25832, always_xy=True)
    to_geo = Transformer.from_crs(25832, 4326, always_xy=True)

    print("terrain", file=sys.stderr)
    k = int(RES / FINE)
    ground_f = mosaic("dtm")
    surface_f = mosaic("dom")
    canopy_f = np.clip(surface_f - ground_f, 0, 120)
    h = pool(ground_f, k).astype(np.float64)
    raw_max = float(ground_f.max())

    sea = sea_mask(h)
    # Push the sea under the water plane and slope the shore into it, so the
    # waterline is a clean intersection rather than two coplanar surfaces.
    shore = blur(sea.astype(np.float64), 2)
    h = np.where(sea, SEA_DEPTH, h)
    h = np.where(~sea & (shore > 0.5) & (h < 1.0), 0.15, h)

    print("surface", file=sys.stderr)
    # Where buildings are drawn as buildings, they must not also be in the
    # canopy layer, or the ground under them rises into a lump.
    canopy_f[footprint_mask(to_utm, ground_f.shape)] = 0
    # Mean height of whatever stands on the ground in each cell: a full
    # spruce stand reads 15-20 m, an open hillside 0, a birch slope between.
    canopy = pool(canopy_f, k)
    canopy[sea] = 0
    canopy8 = np.round(canopy * 2).astype(np.uint8)   # half-metre steps

    print("lights", file=sys.stderr)
    bx, by = buildings(to_utm)
    cols = ((bx - E0) / RES).astype(int)
    rows = ((N1 - by) / RES).astype(int)
    ok = (cols >= 0) & (cols < W) & (rows >= 0) & (rows < H)
    count = np.zeros((H, W))
    np.add.at(count, (rows[ok], cols[ok]), 1.0)
    # Count per cell, lightly spread so a street reads as a line of light
    # rather than single pixels, then a log curve: the centre has dozens of
    # buildings a cell and the suburbs one or two, and both should glow.
    glow = blur(count, 1)
    lights = np.clip(np.log1p(glow * 3.0) / np.log1p(18.0), 0, 1)
    lights[sea] = 0
    lights8 = np.round(lights * 255).astype(np.uint8)

    print("summits", file=sys.stderr)
    found = {}
    for p in peaks(to_utm):
        name = p.get("tags", {}).get("name", "")
        key = next((s for s in SUMMITS if name == s or name.endswith(" - " + s)), None)
        if key is None:
            continue
        ele = p["tags"].get("ele")
        try:
            ele = float(ele)
        except (TypeError, ValueError):
            continue
        if key in found and found[key]["ele"] >= ele:
            continue
        x, y = to_utm.transform(p["lon"], p["lat"])
        # The highest fine cell within 25 m of the summit node.
        ci, ri = int((x - E0) / FINE), int((N1 - y) / FINE)
        win = ground_f[max(ri - 4, 0):ri + 5, max(ci - 4, 0):ci + 5]
        found[key] = {
            "name": key, "ele": ele, "lat": round(p["lat"], 6), "lon": round(p["lon"], 6),
            "x": round(x - (E0 + E1) / 2, 1), "z": round((N0 + N1) / 2 - y, 1),
            "grid": round(float(win.max()), 1),
        }
    # OpenStreetMap has no node on Gullfjellet's top (Gullfjellstoppen); the
    # one it names is Midtfjellet, 914 m, a shoulder 2 km away. The label goes
    # on the highest ground within 3 km instead, and says the height is the
    # terrain model's own.
    if "Gullfjellet" in found:
        g = found["Gullfjellet"]
        gx, gy = g["x"] + (E0 + E1) / 2, (N0 + N1) / 2 - g["z"]
        ci, ri = int((gx - E0) / FINE), int((N1 - gy) / FINE)
        rad = int(3000 / FINE)
        r0, c0 = max(ri - rad, 0), max(ci - rad, 0)
        win = ground_f[r0:ri + rad, c0:ci + rad]
        rr, cc = np.unravel_index(np.argmax(win), win.shape)
        x = E0 + (c0 + cc + 0.5) * FINE
        y = N1 - (r0 + rr + 0.5) * FINE
        lon, lat = to_utm.transform(x, y, direction="INVERSE")
        found["Gullfjellet"] = {
            "name": "Gullfjellet", "ele": round(float(win.max())), "eleFrom": "terrain",
            "lat": round(lat, 6), "lon": round(lon, 6),
            "x": round(x - (E0 + E1) / 2, 1), "z": round((N0 + N1) / 2 - y, 1),
            "grid": round(float(win.max()), 1),
            "osm": {"name": "Midtfjellet - Gullfjellet", "ele": g["ele"]},
        }
    # How far the highest ground near Damsgårdsfjellet's node is, for the
    # colophon's note on why the two heights differ.
    if "Damsgårdsfjellet" in found:
        g = found["Damsgårdsfjellet"]
        gx, gy = g["x"] + (E0 + E1) / 2, (N0 + N1) / 2 - g["z"]
        ci, ri = int((gx - E0) / FINE), int((N1 - gy) / FINE)
        rad = int(400 / FINE)
        win = ground_f[ri - rad:ri + rad, ci - rad:ci + rad]
        rr, cc = np.unravel_index(np.argmax(win), win.shape)
        print(f"  Damsgårdsfjellet: highest ground within 400 m is {win.max():.1f} m, "
              f"{math.hypot((rr - rad) * FINE, (cc - rad) * FINE):.0f} m from the node", file=sys.stderr)
    missing = [s for s in SUMMITS if s not in found]
    if missing:
        print("  not found in OSM:", missing, file=sys.stderr)

    bake_skyline(h, CAMERA)

    # Cells the camera can never see keep a 100 m copy of themselves: they
    # still exist, cast the long winter shadows into the frame and catch
    # nothing odd at the edges, but they cost almost nothing to ship. The
    # widest view any screen gets is 50 degrees across; the wedge is that
    # plus the drift, the pointer and a margin.
    rows_i, cols_i = np.mgrid[0:H, 0:W]
    wx = E0 + (cols_i + 0.5) * RES - (E0 + E1) / 2 - CAMERA["x"]
    wz = (N1 - (rows_i + 0.5) * RES) * -1 + (N0 + N1) / 2 - CAMERA["z"]
    bearing = np.degrees(np.arctan2(wx, -wz))
    off = (bearing - CAMERA["heading"] + 180) % 360 - 180
    seen = (np.abs(off) < 42) | (np.hypot(wx, wz) < 400)
    coarse = lambda a, k: np.kron(pool(a, k), np.ones((k, k)))
    smooth_h = blur(coarse(h, 4), 3)
    # Beyond 9 km a 25 m cell is a few pixels wide and behind haze: 50 m.
    far = seen & (np.hypot(wx, wz) > 9000)
    half_h = blur(coarse(h, 2), 1)
    h = np.where(far & ~sea, np.maximum(half_h, 0.15), h)
    h = np.where(seen, h, np.where(sea, SEA_DEPTH, np.maximum(smooth_h, 0.15)))
    canopy = np.where(seen, canopy, 0)
    lights = np.where(seen, lights, 0)
    lights8 = np.round(lights * 255).astype(np.uint8)
    canopy8 = (np.round(canopy) * 2).astype(np.uint8)     # whole metres
    print(f"  {seen.mean() * 100:.0f}% of cells in view, {far.mean() * 100:.0f}% of them at 50 m", file=sys.stderr)

    # Quantise and predict.
    v = np.round((h - OFFSET) / QUANT).astype(np.int64)
    assert v.min() >= 0 and v.max() < 32767, (v.min(), v.max())
    p = v.copy()
    p[1:, 1:] = v[1:, 1:] - v[1:, :-1] - v[:-1, 1:] + v[:-1, :-1]
    p[0, 1:] = v[0, 1:] - v[0, :-1]
    p[1:, 0] = v[1:, 0] - v[:-1, 0]
    # Zigzag and variable-length bytes: most residuals fit in one.
    z = np.where(p >= 0, 2 * p, -2 * p - 1).ravel()
    var = bytearray()
    for val in z.tolist():
        while val >= 128:
            var.append((val & 127) | 128)
            val >>= 7
        var.append(val)
    blob = struct.pack("<I", len(var)) + bytes(var) + lights8.tobytes() + canopy8.tobytes()
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "terrain.bin"), "wb") as f:
        f.write(gzip.compress(blob, 9, mtime=0))

    # UTM grid north is not true north this far west of the zone's central
    # meridian, and the sun is placed by true azimuth. Measured by projecting a
    # step due north, not taken from a sign convention.
    clon, clat = to_geo.transform((E0 + E1) / 2, (N0 + N1) / 2)
    ea, na = to_utm.transform(clon, clat)
    eb, nb = to_utm.transform(clon, clat + 0.01)
    north = math.degrees(math.atan2(eb - ea, nb - na))

    stars = bake_stars()
    nb, nlaser = bake_buildings(to_utm, ground_f, surface_f, CAMERA)

    scene = {
        "source": {
            "terrain": "Kartverket, NHM DTM (hoydedata.no), CC BY 4.0",
            "buildings": "OpenStreetMap contributors, ODbL",
            "summits": "OpenStreetMap contributors, ODbL",
        },
        "grid": {"w": W, "h": H, "res": RES, "e0": E0, "n1": N1,
                 "quant": QUANT, "offset": OFFSET, "sea": SEA_DEPTH},
        "centre": {"lat": round(clat, 6), "lon": round(clon, 6)},
        "north": round(north, 4),
        "stars": stars,
        "max": round(raw_max, 1),
        "buildings": int(ok.sum()),
        "extruded": nb,
        "laserHeights": nlaser,
        "camera": CAMERA,
        "summits": [found[s] for s in SUMMITS if s in found],
    }
    with open(os.path.join(OUT, "scene.json"), "w", encoding="utf-8") as f:
        json.dump(scene, f, ensure_ascii=False, indent=1)

    size = os.path.getsize(os.path.join(OUT, "terrain.bin"))
    print(f"terrain.bin {size / 1024:.0f} KB, {W}x{H} at {RES:g} m, "
          f"max {raw_max:.1f} m, {int(ok.sum())} buildings, "
          f"true north at grid azimuth {north:.3f} deg, {stars} stars", file=sys.stderr)


if __name__ == "__main__":
    main()
