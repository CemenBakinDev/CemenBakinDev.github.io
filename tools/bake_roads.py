"""Bergen's street lights for the opening scene: assets/bergen/roads.bin.

    python3 tools/bake_roads.py        # after tools/bake_bergen.py

The classic view of Bergen after dark is lines of light running up the
hillsides: the roads. OpenStreetMap has the roads, and 2 258 of the lamps
themselves, but hardly ever says whether a road is lit (one way in ten
carries a lit tag at all). So:

  car roads are lit where they run through built-up land (two buildings or
    more in the surrounding 100 m square), or where OpenStreetMap says so,
    and not where it says they are not;
  footways, cycleways, steps and service roads are lit only where
    OpenStreetMap says so;
  tunnels and covered ways are left out;
  a lamp OpenStreetMap maps is used where it stands, and replaces the
    placed lamps within 20 m of it;
  elsewhere a lamp is placed every 40 m on main roads, 35 m on the other
    through roads, 30 m on side streets and 25 m on paths, typical spacings
    for the pole heights those roads have, not the actual ones.

Only lamps the opening's camera can see are kept: inside its widest view,
within 15 km, and not behind the terrain from anywhere the camera drifts to
(the page draws them depth-tested, so buildings hide them there).

Output, gzipped, little-endian, in whole grid metres (x east, z south, from
the centre of the baked square), the lamps in the order they run along the
roads so consecutive ones are close:
  u32 count
  count x (zigzag varint dx, zigzag varint dz)   from the previous lamp
  count x u8 kind      bits 0-1: 0 main road, 1 other through road,
                       2 side street, 3 path; bit 2: white (LED);
                       bit 3: a lamp OpenStreetMap maps
  count x u8 deck      0 on the ground; else metres above the sea, for a
                       lamp on a bridge (the bridge's ends, interpolated)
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

MAIN = {"motorway", "trunk", "primary", "motorway_link", "trunk_link", "primary_link"}
THROUGH = {"secondary", "tertiary", "secondary_link", "tertiary_link"}
SIDE = {"unclassified", "residential", "living_street", "pedestrian"}
PATHS = {"service", "footway", "cycleway", "steps", "path", "track"}
SPACING = {0: 40.0, 1: 35.0, 2: 30.0, 3: 25.0}     # by tier below
POLE = {0: 10.0, 1: 8.0, 2: 7.0, 3: 4.0}           # for the sight test

# The page's camera (bergen/scene.js CAMERAS.fjord) and how far it moves:
# the drift, and the scroll lifting it 60 m.
CAM = {"x": -1705.0, "z": -1861.0, "y": 22.0, "heading": 140.0, "fov": 62.0}
EYES = [(CAM["x"] + dx, CAM["y"] + dy, CAM["z"] + dz)
        for dx in (-40, 40) for dz in (-30, 30) for dy in (0, 60)]
WEDGE = CAM["fov"] / 2 + 7.0      # half the view, the pointer and drift
FAR = 15000.0
EARTH = 2 * 6371e3 / 0.87          # the renderer's curvature with refraction


def roads_json():
    s, w, n, e = B.lonlat_box()
    bb = f"{s:.4f},{w:.4f},{n:.4f},{e:.4f}"
    q = (f'[out:json][timeout:600];('
         f'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|'
         f'living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|pedestrian|'
         f'service|footway|cycleway|path|steps|track)$"]({bb});'
         f'node["highway"="street_lamp"]({bb});'
         f');out geom qt;')
    return json.load(open(B.overpass(q, "roads.json")))


def surface():
    """The heights the page draws (ground plus trees), decoded from
    terrain.bin exactly as bergen/scene.js decodes it."""
    scene = json.load(open(os.path.join(B.OUT, "scene.json")))
    g = scene["grid"]
    raw = open(os.path.join(B.OUT, "terrain.bin"), "rb").read()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    n = g["w"] * g["h"]
    vlen = struct.unpack_from("<I", raw, 0)[0]
    res = np.empty(n, dtype=np.int64)
    o, i = 4, 0
    data = raw
    while i < n:
        v = shift = 0
        while True:
            b = data[o]; o += 1
            v |= (b & 127) << shift; shift += 7
            if not b & 128:
                break
        res[i] = (v >> 1) ^ -(v & 1)
        i += 1
    canopy = np.frombuffer(raw, dtype=np.uint8, count=n, offset=4 + vlen + n).astype(np.float64)
    res = res.reshape(g["h"], g["w"])
    v = np.cumsum(np.cumsum(res, axis=0), axis=1)   # undoes the 2D predictor
    ground = v * g["quant"] + g["offset"]
    return g, ground, ground + canopy.reshape(g["h"], g["w"]) * 0.5


def sampler(g, H):
    half_w, half_h = g["w"] * g["res"] / 2, g["h"] * g["res"] / 2

    def at(x, z):
        c = (np.asarray(x) + half_w) / g["res"] - 0.5
        r = (np.asarray(z) + half_h) / g["res"] - 0.5
        c0 = np.clip(np.floor(c).astype(int), 0, g["w"] - 2)
        r0 = np.clip(np.floor(r).astype(int), 0, g["h"] - 2)
        fx = np.clip(c - c0, 0, 1); fy = np.clip(r - r0, 0, 1)
        return ((H[r0, c0] * (1 - fx) + H[r0, c0 + 1] * fx) * (1 - fy)
                + (H[r0 + 1, c0] * (1 - fx) + H[r0 + 1, c0 + 1] * fx) * fy)
    return at


def tier(h):
    return 0 if h in MAIN else 1 if h in THROUGH else 2 if h in SIDE else 3


def place(x, z, step):
    """Points every `step` metres along a polyline, the first half a step in."""
    seg = np.hypot(np.diff(x), np.diff(z))
    s = np.concatenate([[0], np.cumsum(seg)])
    if s[-1] < step * 0.5:
        return np.empty(0), np.empty(0), np.empty(0)
    at = np.arange(step * 0.5, s[-1], step)
    return np.interp(at, s, x), np.interp(at, s, z), at / max(s[-1], 1e-9)


def main():
    to_utm = Transformer.from_crs(4326, 25832, always_xy=True)
    d = roads_json()
    g, ground, surf = surface()
    h_at = sampler(g, surf)
    g_at = sampler(g, ground)

    # Built-up land: buildings per 100 m square, the square and its neighbours.
    bx, by = B.buildings(to_utm)
    k = 100.0
    nw, nh = int((B.E1 - B.E0) / k), int((B.N1 - B.N0) / k)
    cols = ((bx - B.E0) / k).astype(int); rows = ((B.N1 - by) / k).astype(int)
    ok = (cols >= 0) & (cols < nw) & (rows >= 0) & (rows < nh)
    dens = np.zeros((nh, nw)); np.add.at(dens, (rows[ok], cols[ok]), 1.0)

    def built(e, n):
        c = np.clip(((e - B.E0) / k).astype(int), 0, nw - 1)
        r = np.clip(((B.N1 - n) / k).astype(int), 0, nh - 1)
        return dens[r, c] >= 2

    lamps = []          # (x, z, kind, deck)
    mapped = []
    stats = {"ways": 0, "tunnel": 0, "unlit": 0}
    for el in d["elements"]:
        if el["type"] == "node":
            e, n = to_utm.transform(el["lon"], el["lat"])
            mapped.append((e - CX, CZ - n))
            continue
        t = el.get("tags", {})
        hw = t.get("highway")
        if t.get("tunnel") in ("yes", "building_passage", "culvert") or t.get("covered") == "yes" \
                or t.get("indoor") == "yes" or t.get("location") == "underground" or t.get("layer", "0").startswith("-"):
            stats["tunnel"] += 1
            continue
        tr = tier(hw)
        if t.get("lit") == "no" or (tr == 3 and t.get("lit") != "yes"):
            stats["unlit"] += 1
            continue
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        e, n = to_utm.transform([p["lon"] for p in geom], [p["lat"] for p in geom])
        e, n = np.array(e), np.array(n)
        x, z = e - CX, CZ - n
        px, pz, frac = place(x, z, SPACING[tr])
        if not len(px):
            continue
        pe, pn = px + CX, CZ - pz
        keep = np.ones(len(px), bool) if t.get("lit") == "yes" else built(pe, pn)
        white = tr == 0
        bridge = t.get("bridge") not in (None, "no")
        if bridge:
            # The deck runs between the ground at the bridge's two ends.
            a, b = float(g_at(x[0], z[0])), float(g_at(x[-1], z[-1]))
            deck = np.maximum(a + (b - a) * frac, 3.0)
        for i in np.nonzero(keep)[0]:
            dk = int(min(250, round(deck[i]))) if bridge else 0
            lamps.append((px[i], pz[i], tr | (4 if white else 0), dk))
        stats["ways"] += 1

    lamps = np.array(lamps, dtype=np.float64)
    mapped = np.array(mapped, dtype=np.float64)
    print(f"  {stats['ways']} lit ways, {stats['tunnel']} tunnels left out, "
          f"{stats['unlit']} unlit, {len(lamps)} placed lamps, {len(mapped)} mapped", file=sys.stderr)

    # Mapped lamps replace placed ones near them.
    if len(mapped):
        cell = 20.0
        grid = {}
        for i, (x, z) in enumerate(mapped):
            grid.setdefault((int(x // cell), int(z // cell)), []).append(i)
        drop = np.zeros(len(lamps), bool)
        for j, (x, z, _, _) in enumerate(lamps):
            cx, cz = int(x // cell), int(z // cell)
            for dx in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for i in grid.get((cx + dx, cz + dz), ()):
                        if (mapped[i, 0] - x) ** 2 + (mapped[i, 1] - z) ** 2 < cell * cell:
                            drop[j] = True
        lamps = lamps[~drop]
        # A mapped lamp is drawn as a side street's: its road is not known.
        lamps = np.concatenate([lamps, np.column_stack([mapped, np.full(len(mapped), 2 | 8), np.zeros(len(mapped))])])
        print(f"  {drop.sum()} placed lamps replaced by mapped ones", file=sys.stderr)

    # Two ways meeting put two lamps in one place: keep one within 6 m.
    q = np.round(lamps[:, :2] / 6.0).astype(np.int64)
    _, first = np.unique(q[:, 0] * 100000 + q[:, 1], return_index=True)
    lamps = lamps[np.sort(first)]

    # Inside the view, near enough, and in sight of the camera.
    vx, vz = lamps[:, 0] - CAM["x"], lamps[:, 1] - CAM["z"]
    dist = np.hypot(vx, vz)
    bearing = np.degrees(np.arctan2(vx, -vz))
    off = (bearing - CAM["heading"] + 180) % 360 - 180
    inview = (np.abs(off) < WEDGE) & (dist < FAR) & (dist > 30)
    lamps = lamps[inview]
    pole = np.array([POLE[int(k) & 3] for k in lamps[:, 2]])
    top = np.where(lamps[:, 3] > 0, lamps[:, 3] + 6.0, h_at(lamps[:, 0], lamps[:, 1]) + pole)
    seen = np.zeros(len(lamps), bool)
    for ex, ey, ez in EYES:
        dx, dz = lamps[:, 0] - ex, lamps[:, 1] - ez
        dd = np.hypot(dx, dz)
        aim = top - dd * dd / EARTH         # the lamp, bent down like the ground
        clear = np.ones(len(lamps), bool)
        steps = np.maximum(8, (dd / 25.0).astype(int))
        n_max = steps.max()
        for s in range(1, n_max):
            t = s / steps
            act = t < 0.985
            if not act.any():
                break
            qx, qz = ex + dx * t, ez + dz * t
            qy = ey + (aim - ey) * t
            dq = dd * t
            hy = h_at(qx, qz) - dq * dq / EARTH
            clear &= ~(act & (hy > qy + 3.0))
        seen |= clear
    lamps = lamps[seen]
    print(f"  {inview.sum()} in the view, {len(lamps)} in sight of the camera", file=sys.stderr)

    # Encode: zigzag varint deltas, then the kinds and decks.
    xi = np.round(lamps[:, 0]).astype(np.int64)
    zi = np.round(lamps[:, 1]).astype(np.int64)
    out = bytearray(struct.pack("<I", len(lamps)))
    px = pz = 0

    def varint(v):
        v = 2 * v if v >= 0 else -2 * v - 1
        while v >= 128:
            out.append((v & 127) | 128)
            v >>= 7
        out.append(v)
    for x, z in zip(xi.tolist(), zi.tolist()):
        varint(x - px); varint(z - pz)
        px, pz = x, z
    out += bytes(lamps[:, 2].astype(np.uint8))
    out += bytes(lamps[:, 3].astype(np.uint8))
    blob = gzip.compress(bytes(out), 9, mtime=0)
    path = os.path.join(B.OUT, "roads.bin")
    open(path, "wb").write(blob)
    kinds = np.bincount(lamps[:, 2].astype(int) & 3, minlength=4)
    nmap = int(((lamps[:, 2].astype(int) & 8) > 0).sum())
    print(f"  roads.bin: {len(lamps)} lamps ({kinds[0]} main road, {kinds[1]} through road, "
          f"{kinds[2]} side street, {kinds[3]} path; {nmap} of them mapped), "
          f"{int((lamps[:, 3] > 0).sum())} on bridges, {len(blob)} bytes", file=sys.stderr)


if __name__ == "__main__":
    main()
