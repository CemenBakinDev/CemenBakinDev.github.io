"""The calendar's decorations for the opening scene: assets/bergen/decor.json.

    python3 tools/bake_decor.py        # after tools/bake_bergen.py

The scene is measured everywhere except here. In December it hangs lights
along Bryggen's harbour front and the quay around Vågen and stands a tree on
Torgallmenningen; in May it flies flags; from New Year's Eve to 5 January it
fires rockets over the harbour. None of that is data, and the colophon says
so. What is real is where it goes: the facades, the quay and the square are
OpenStreetMap's, and the facade heights are the laser heights the buildings
were already extruded to (read back from buildings.bin, so the lights sit
exactly on the walls the page draws).

Output, all in the scene's grid metres (x east, z south, from the centre of
the baked square):
  facades  [x0, z0, x1, z1, foot, top] for each Bryggen wall that faces the
           harbour, the outward side to the right of (x0,z0) -> (x1,z1)
  quay     [[x, z], ...] the water's edge from Festningskaien round the
           head of Vågen to Strandkaien, every metre or so
  tree     [x, z, height]
  harbour  [[x, z], ...] a 20 m lattice on open water in Vågen, for the
           rockets
"""

import gzip
import json
import math
import os
import struct
import sys

import numpy as np
from pyproj import Transformer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bake_bergen as B  # noqa: E402

CX, CZ = (B.E0 + B.E1) / 2, (B.N0 + B.N1) / 2

# Bergen kommune's tree on Torgallmenningen is 19.5 m (bergen.kommune.no,
# "Bli med når juletreet tennes på Torgallmenningen").
TREE_HEIGHT = 19.5

# Bryggen's listed wharf buildings: OpenStreetMap tags them heritage=yes.
# The box keeps the row along the harbour and leaves out the fortress,
# Mariakirken and the museum behind it.
BRYGGEN = (60.3963, 5.3226, 60.3984, 5.3262)

# The stretch of shore the lights follow, as two ends on it.
QUAY_FROM = (60.39849, 5.31974)    # Festningskaien, north of Bryggen
QUAY_TO = (60.39678, 5.31616)      # Strandkaien's outer end


def grid(to_utm, lon, lat):
    e, n = to_utm.transform(lon, lat)
    return np.array(e) - CX, CZ - np.array(n)


def read_buildings():
    raw = gzip.decompress(open(os.path.join(B.OUT, "buildings.bin"), "rb").read())
    out, o = [], 0
    while o < len(raw):
        n, x, z, foot, h = struct.unpack_from("<BhhhH", raw, o)
        o += 9
        ring = [(x, z)]
        for _ in range(n - 1):
            dx, dz = struct.unpack_from("<bb", raw, o)
            o += 2
            x += dx; z += dz
            ring.append((x, z))
        out.append({"ring": np.array(ring, dtype=float), "foot": foot / 4, "top": foot / 4 + h / 4})
    return out


def chain_coast(ways, to_utm):
    """OpenStreetMap's coastline comes in pieces, each drawn with the land on
    its left; joining end to start gives the shore in one line."""
    segs = []
    for w in ways:
        g = w.get("geometry") or []
        if len(g) >= 2:
            segs.append([(p["lon"], p["lat"]) for p in g])
    lines = []
    while segs:
        line = segs.pop(0)
        grown = True
        while grown:
            grown = False
            for i, s in enumerate(segs):
                if s[0] == line[-1]:
                    line += s[1:]; segs.pop(i); grown = True; break
                if s[-1] == line[0]:
                    line = s + line[1:]; segs.pop(i); grown = True; break
        lines.append(line)
    best = max(lines, key=len)
    x, z = grid(to_utm, [p[0] for p in best], [p[1] for p in best])
    return np.stack([x, z], 1)


def resample(line, step):
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    t = np.arange(0, d[-1], step)
    return np.stack([np.interp(t, d, line[:, 0]), np.interp(t, d, line[:, 1])], 1)


def nearest(line, p):
    return int(np.argmin(np.hypot(line[:, 0] - p[0], line[:, 1] - p[1])))


def main():
    to_utm = Transformer.from_crs(4326, 25832, always_xy=True)
    osm = json.load(open(B.overpass(
        '[out:json][timeout:60];(way["natural"="coastline"](60.3905,5.3090,60.4030,5.3330);'
        'way["name"="Torgallmenningen"](60.390,5.318,60.396,5.330);'
        'way["man_made"="pier"](60.3905,5.3090,60.4030,5.3330););out geom qt;', "vagen.json"),
        encoding="utf-8"))["elements"]

    # The shore, from Festningskaien round the head of the harbour.
    coast = chain_coast([e for e in osm if e.get("tags", {}).get("natural") == "coastline"], to_utm)
    a = nearest(coast, grid(to_utm, QUAY_FROM[1], QUAY_FROM[0]))
    b = nearest(coast, grid(to_utm, QUAY_TO[1], QUAY_TO[0]))
    quay = coast[min(a, b):max(a, b) + 1]
    if a > b:
        quay = quay[::-1]
    quay = resample(quay, 1.0)
    length = float(np.sum(np.hypot(*np.diff(quay, axis=0).T)))

    # Open water in Vågen: the quay closed across the harbour's mouth is
    # the harbour; a 20 m lattice inside it, kept 40 m clear of any shore.
    xs = np.arange(quay[:, 0].min(), quay[:, 0].max(), 20.0)
    zs = np.arange(quay[:, 1].min(), quay[:, 1].max(), 20.0)
    harbour = np.array([(x, z) for x in xs for z in zs
                        if inside(quay, (x, z))
                        and np.min(np.hypot(coast[:, 0] - x, coast[:, 1] - z)) > 40])

    # Bryggen's walls that face the harbour.
    built = read_buildings()
    cents = np.array([bd["ring"].mean(0) for bd in built])
    s, w, n, e = BRYGGEN
    ways = json.load(open(os.path.join(B.CACHE, "buildings_geom.json"), encoding="utf-8"))["elements"]
    facades, matched = [], 0
    for wy in ways:
        t = wy.get("tags", {})
        g = wy.get("geometry") or []
        if t.get("heritage") != "yes" or len(g) < 4:
            continue
        lat = sum(p["lat"] for p in g) / len(g); lon = sum(p["lon"] for p in g) / len(g)
        if not (s < lat < n and w < lon < e):
            continue
        x, z = grid(to_utm, [p["lon"] for p in g], [p["lat"] for p in g])
        c = np.array([x[:-1].mean(), z[:-1].mean()])
        k = int(np.argmin(np.hypot(*(cents - c).T)))
        if np.hypot(*(cents[k] - c)) > 4:
            continue
        matched += 1
        bd = built[k]
        ring = bd["ring"]
        area = 0.5 * np.sum(ring[:, 0] * np.roll(ring[:, 1], -1) - np.roll(ring[:, 0], -1) * ring[:, 1])
        if area < 0:
            ring = ring[::-1]
        for i in range(len(ring)):
            p0, p1 = ring[i], ring[(i + 1) % len(ring)]
            d = p1 - p0
            L = float(np.hypot(*d))
            if L < 3:
                continue
            nrm = np.array([d[1], -d[0]]) / L          # the same outward normal scene.js uses
            mid = (p0 + p1) / 2
            j = nearest(quay, mid)
            to_q = quay[j] - mid
            dist = float(np.hypot(*to_q))
            if dist > 45 or np.dot(nrm, to_q / dist) < 0.75:
                continue
            # Nothing else of Bryggen between this wall and the water.
            blocked = False
            for step in np.arange(2.0, dist, 2.0):
                q = mid + nrm * step
                for kk in np.where(np.hypot(*(cents - q).T) < 30)[0]:
                    if kk != k and inside(built[kk]["ring"], q):
                        blocked = True; break
                if blocked:
                    break
            if not blocked:
                facades.append([round(float(v), 1) for v in (*p0, *p1)] + [bd["foot"], bd["top"]])

    # The tree: the middle of Torgallmenningen's pedestrian part.
    sq = [e for e in osm if e.get("tags", {}).get("name") == "Torgallmenningen"
          and e.get("tags", {}).get("highway") == "pedestrian"]
    pts = [(p["lon"], p["lat"]) for wy in sq for p in wy["geometry"]]
    tx, tz = grid(to_utm, [p[0] for p in pts], [p[1] for p in pts])
    tree = [round(float(np.mean(tx)), 1), round(float(np.mean(tz)), 1), TREE_HEIGHT]

    out = {
        "note": "Decoration, not data: see tools/bake_decor.py",
        "source": "OpenStreetMap contributors, ODbL",
        "facades": facades,
        "quay": [[round(float(x), 1), round(float(z), 1)] for x, z in quay[::2]],
        "tree": tree,
        "harbour": [[round(float(x), 1), round(float(z), 1)] for x, z in harbour],
    }
    path = os.path.join(B.OUT, "decor.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"decor.json {os.path.getsize(path) / 1024:.1f} KB: {matched} Bryggen buildings, "
          f"{len(facades)} harbour walls, quay {length:.0f} m, {len(harbour)} harbour points, "
          f"tree at {tree[:2]}", file=sys.stderr)


def inside(ring, p):
    x, z = p
    c = False
    for i in range(len(ring)):
        x0, z0 = ring[i]; x1, z1 = ring[(i + 1) % len(ring)]
        if (z0 > z) != (z1 > z) and x < (x1 - x0) * (z - z0) / (z1 - z0) + x0:
            c = not c
    return c


if __name__ == "__main__":
    main()
