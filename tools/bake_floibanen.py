"""Fløibanen's track for the opening scene: assets/bergen/floibanen.json.

    python3 tools/bake_floibanen.py        # after tools/bake_bergen.py

The funicular's line is OpenStreetMap's: the ways tagged railway=funicular
and named Fløibanen, which run from the lower station at Vetrlidsallmenningen
through a tunnel to Promsgate, up the open hillside past Fjellveien, through
the passing loop (its upper half in a tunnel), past Skansemyren to Fløyen.
The loop has two tracks, and with the Abt system each car always takes the
same one: Rødhette the left looking uphill and Blåmann the right, as photos
of the 5th generation cars passing there show.

The height of the rails is Kartverket's terrain model sampled along the
line (the 6.25 m samples of the 1 m model that tools/bake_bergen.py
fetched), which in a cutting or on the bed is the track itself; inside the
tunnels it is the hill above, so there the rails run straight from portal to
portal. A light smoothing takes out the odd wall or bush the model kept.

Output, in grid metres (x east, y up, z south, from the centre of the baked
square), each car's whole path from the bottom to the top, a point every
STEP metres along the rails, and where along it the tunnels and the stops
are. The page (bergen/floibanen.js) runs the timetable on it.
"""

import json
import math
import os
import sys

import numpy as np
from pyproj import Transformer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bake_bergen as B  # noqa: E402

CX, CZ = (B.E0 + B.E1) / 2, (B.N0 + B.N1) / 2
STEP = 4.0
# The lower station's rails: Fløyen gives the top station as 320 m above the
# sea and the climb as 302 m (floyen.no/floibanen/historie). The station sits
# under buildings, where the terrain model is the street outside.
BOTTOM = 320.0 - 302.0
SOURCE = ("OpenStreetMap contributors (ODbL): the line, tunnels and stops; "
          "Kartverket NHM DTM (CC BY 4.0): the rails' height")


def osm():
    q = ('[out:json][timeout:120];('
         'way["railway"="funicular"]["name"="Fløibanen"](60.392,5.326,60.399,5.346);'
         'node["railway"~"^(station|halt|stop)$"](60.392,5.326,60.399,5.346);'
         ');out geom qt;')
    return json.load(open(B.overpass(q, "floibanen_osm.json")))


def dtm():
    """Kartverket's terrain model as tools/bake_bergen.py fetched it: 6.25 m
    cells, each a sample of the 1 m model at its centre (cached in
    tools/.cache/tiles, so this needs no network)."""
    a = B.mosaic("dtm").astype(np.float64)
    h, w = a.shape

    def at(e, n):
        c = np.clip((np.asarray(e) - B.E0) / B.FINE - 0.5, 0, w - 1.001)
        r = np.clip((B.N1 - np.asarray(n)) / B.FINE - 0.5, 0, h - 1.001)
        c0, r0 = c.astype(int), r.astype(int)
        fx, fy = c - c0, r - r0
        return ((a[r0, c0] * (1 - fx) + a[r0, c0 + 1] * fx) * (1 - fy)
                + (a[r0 + 1, c0] * (1 - fx) + a[r0 + 1, c0 + 1] * fx) * fy)
    return at


def paths(ways):
    """Every way's node chain, joined into the simple paths from one end of
    the line to the other: two, one through each side of the loop."""
    adj = {}
    for w in ways:
        nd, tun = w["nodes"], w["tags"].get("tunnel") == "yes"
        for a, b in zip(nd, nd[1:]):
            adj.setdefault(a, []).append((b, tun))
            adj.setdefault(b, []).append((a, tun))
    ends = [n for n, v in adj.items() if len(v) == 1]
    assert len(ends) == 2, ends
    out = []

    def walk(node, seen, chain):
        if node in ends and len(chain) > 1:
            out.append(chain)
            return
        for nxt, tun in adj[node]:
            if nxt not in seen:
                walk(nxt, seen | {nxt}, chain + [(nxt, tun)])
    walk(ends[0], {ends[0]}, [(ends[0], False)])
    return ends, out


def smooth(y, k):
    pad = np.pad(y, k, mode="edge")
    med = np.array([np.median(pad[i:i + 2 * k + 1]) for i in range(len(y))])
    pad = np.pad(med, k, mode="edge")
    return np.convolve(pad, np.ones(2 * k + 1) / (2 * k + 1), mode="valid")


def main():
    to_utm = Transformer.from_crs(4326, 25832, always_xy=True)
    d = osm()
    ways = [e for e in d["elements"] if e["type"] == "way"]
    coord = {}
    for w in ways:
        for nid, p in zip(w["nodes"], w["geometry"]):
            coord[nid] = to_utm.transform(p["lon"], p["lat"])
    stops = [(e["id"], e.get("tags", {}).get("name"), to_utm.transform(e["lon"], e["lat"]))
             for e in d["elements"] if e["type"] == "node"]

    at = dtm()

    ends, chains = paths(ways)
    assert len(chains) == 2, len(chains)
    if at(*coord[ends[0]]) > at(*coord[ends[1]]):          # bottom first
        chains = [[(n, t) for n, t in reversed(c)] for c in chains]
        chains = [[(c[i][0], c[i - 1][1] if i else False) for i in range(len(c))] for c in chains]

    cars = []
    for chain in chains:
        # Densify at 1 m in plan; a point inherits the tunnel flag of the
        # segment it lies on.
        P, T = [], []
        for (a, _), (b, tun) in zip(chain, chain[1:]):
            (e0, n0), (e1, n1) = coord[a], coord[b]
            k = max(1, int(math.ceil(math.hypot(e1 - e0, n1 - n0))))
            for i in range(k):
                P.append((e0 + (e1 - e0) * i / k, n0 + (n1 - n0) * i / k)); T.append(tun)
        P.append(coord[chain[-1][0]]); T.append(T[-1])
        P, T = np.array(P), np.array(T)
        y = at(P[:, 0], P[:, 1])
        # Inside a tunnel the model is the hill above: run straight between portals.
        i = 0
        while i < len(T):
            if T[i]:
                j = i
                while j < len(T) and T[j]:
                    j += 1
                a, b = max(i - 1, 0), min(j, len(T) - 1)
                if a == 0:      # from the lower station, under a roof
                    y[a:b + 1] = np.linspace(BOTTOM, y[b], b - a + 1)
                else:
                    y[a:b + 1] = np.linspace(y[a], y[b], b - a + 1)
                i = j
            i += 1
        y = smooth(y, 6)
        seg = np.hypot(np.hypot(np.diff(P[:, 0]), np.diff(P[:, 1])), np.diff(y))
        s = np.concatenate([[0], np.cumsum(seg)])
        cars.append({"P": P, "y": y, "s": s, "T": T, "nodes": [n for n, _ in chain]})

    # Which side of the loop is which: Rødhette left looking uphill.
    def side(i):
        """> 0 when car path i is the left track looking uphill: measured in
        the middle of the stretch where the two paths are apart."""
        P, Q = cars[i]["P"], cars[1 - i]["P"]
        gap = np.array([np.min(np.hypot(Q[:, 0] - p[0], Q[:, 1] - p[1])) for p in P])
        apart = np.nonzero(gap > 1.0)[0]
        mid = int(apart[len(apart) // 2])
        k = int(np.argmin(np.hypot(Q[:, 0] - P[mid, 0], Q[:, 1] - P[mid, 1])))
        up = P[min(mid + 5, len(P) - 1)] - P[max(mid - 5, 0)]
        off = P[mid] - Q[k]
        return up[0] * off[1] - up[1] * off[0]
    a, b = cars if side(0) > 0 else cars[::-1]
    named = [("Rødhette", a), ("Blåmann", b)]

    out = {"source": SOURCE, "step": STEP, "cars": [], "stops": []}
    for name, c in named:
        L = c["s"][-1]
        at_s = np.arange(0, L + 1e-6, STEP)
        if at_s[-1] < L - 0.01:
            at_s = np.append(at_s, L)
        x = np.interp(at_s, c["s"], c["P"][:, 0]) - CX
        z = CZ - np.interp(at_s, c["s"], c["P"][:, 1])
        yy = np.interp(at_s, c["s"], c["y"])
        tun, i = [], 0
        while i < len(c["T"]):
            if c["T"][i]:
                j = i
                while j < len(c["T"]) and c["T"][j]:
                    j += 1
                tun.append([round(float(c["s"][max(i - 1, 0)]), 1), round(float(c["s"][min(j, len(c["s"]) - 1)]), 1)])
                i = j
            i += 1
        out["cars"].append({
            "name": name, "length": round(float(L), 1), "tunnels": tun,
            "path": [[round(float(p), 1) for p in q] for q in zip(x, yy, z)],
        })
        c["L"] = L

    # Stops: each onto Rødhette's path, as a share of its length, which is
    # how the page places them (the two paths differ by a metre in the loop).
    ref = named[0][1]
    for nid, nm, (e, n) in stops:
        dist = np.hypot(ref["P"][:, 0] - e, ref["P"][:, 1] - n)
        k = int(np.argmin(dist))
        if dist[k] > 25:
            continue
        out["stops"].append({"osm": nid, "name": nm, "at": round(float(ref["s"][k] / ref["L"]), 4),
                             "off": round(float(dist[k]), 1)})
    out["stops"].sort(key=lambda q: q["at"])

    path = os.path.join(B.OUT, "floibanen.json")
    with open(path, "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"wrote {path}: {os.path.getsize(path)} bytes", file=sys.stderr)
    for name, c in named:
        g = np.degrees(np.arctan2(np.diff(c["y"]), np.hypot(np.diff(c["P"][:, 0]), np.diff(c["P"][:, 1]))))
        print(f"{name}: {c['L']:.1f} m along the rails, {c['y'][0]:.1f} -> {c['y'][-1]:.1f} m "
              f"({c['y'][-1] - c['y'][0]:.1f} m up), gradient {np.percentile(g, 5):.1f} to {np.percentile(g, 95):.1f} deg",
              file=sys.stderr)
    for q in out["stops"]:
        print(f"  {q['at']:.4f}  {q['at'] * named[0][1]['L']:6.1f} m  {q['name']}  ({q['off']} m off the line)", file=sys.stderr)
    for name, _ in named:
        print(name, "tunnels", next(c for c in out["cars"] if c["name"] == name)["tunnels"], file=sys.stderr)


if __name__ == "__main__":
    main()
