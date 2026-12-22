#!/usr/bin/env python3
"""Pack the 28 Time Heist islands for parts/dive.js.

    python3 tools/bake_islands.py DIR        DIR holds KIND.json per island

Each JSON is every building block of one island, as the game's own generator
placed them (tools/lens_parts.luau says how to get them). Nothing is remodelled:
a block is its shape, place, size, turn and colour, 24 bytes. With them goes a
64 x 64 map per island: how far each spot of sea is from land, and how deep in
a hollow each spot of land lies. Writes assets/islands.bin and islands.json.
"""
import json, os, sys
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")
# told apart from the one before: green, rock, snow in turn, the great ones spread out
ORDER = "greenholm jarlskeep snowcap longstrand cinderrock bergfast crookbay bridgehold steading skerry stormcrown driftshore thundershard ringwater clawrock hafnstead sundercleft barstrand wardholm shardskerry stonering watchpost thornrise boneshore splitcrag plankskerry stormrock notchrock".split()
FOAM = 0xEEF8FF
SEA = 1.7      # the game's sea lies this far under the grass, which is at 0
MATS = {"Grass": 1, "Snow": 2, "Ice": 2, "Glacier": 2, "Sand": 3, "Sandstone": 3, "Wood": 4, "WoodPlanks": 4, "Slate": 5, "Rock": 5, "Neon": 6}


def quat(x, y, z):
    m = np.array([x, y, z]).T
    K = np.array([[m[0, 0] - m[1, 1] - m[2, 2], 0, 0, 0], [m[0, 1] + m[1, 0], m[1, 1] - m[0, 0] - m[2, 2], 0, 0],
                  [m[0, 2] + m[2, 0], m[1, 2] + m[2, 1], m[2, 2] - m[0, 0] - m[1, 1], 0],
                  [m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], np.trace(m)]]) / 3
    w, v = np.linalg.eigh(K)
    q = v[:, np.argmax(w)]
    return q * (1 if q[3] >= 0 else -1)


def blur(a, s):
    r = int(3 * s + 1)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2); k /= k.sum()
    f = lambda m: np.apply_along_axis(lambda v: np.convolve(np.pad(v, r, mode="edge"), k, "valid"), 1, m)
    return f(f(a).T).T


def view(g, ix, iz, y):
    """The bearing the pool is seen best from, and how steep the worst thing in
    the way is there (rise over run, a wedge of 30 degrees)."""
    n, best = g.shape[0], (1e9, 0)
    d = np.arange(3, 90)
    rise = []
    for a in np.arange(48) * np.pi / 24:
        x, z = (ix + np.sin(a) * d).astype(int), (iz + np.cos(a) * d).astype(int)
        on = (x >= 0) & (z >= 0) & (x < n) & (z < n)
        rise.append(((g[z[on], x[on]] - y) / d[on]).max() if on.any() else 0)
    wide = [max(rise[(i + k) % 48] for k in range(-2, 3)) for i in range(48)]
    i = min(range(48), key=lambda i: (round(max(wide[i], .3), 2), abs((i - 4 + 24) % 48 - 24)))
    return wide[i], i * np.pi / 24


def crowns(parts, h, n, step):
    """The land with the tree tops, banners and roofs over it that nobody can
    stand on: what a camera meets, where the height map says what a foot meets."""
    H = h.copy()
    for p in parts:
        if p[19] > .8 or p[2] < 1: continue
        ex, ey, ez = (sum(abs(p[7 + 3 * k + i]) * p[4 + k] for k in range(3)) / 2 for i in range(3))
        x0, x1 = (int(np.clip((p[1] + d) / step + n / 2, 0, n)) for d in (-ex, ex)); z0, z1 = (int(np.clip((p[3] + d) / step + n / 2, 0, n)) for d in (-ez, ez))
        if ex * ez < (n * step / 5) ** 2: H[z0:z1 + 1, x0:x1 + 1] = np.maximum(H[z0:z1 + 1, x0:x1 + 1], p[2] + ey)
    return H


def pool(h, H, n, step):
    """The flat, open, high and central circle that will hold the next sea,
    with a free line of sight to it. Where an island has none, the bar for
    flat is lowered until it has."""
    g, G = np.pad(h, 12), np.pad(H, 12)
    yy, xx = np.mgrid[-10:11, -10:11]
    for slack in (0.7, 1.5, 3, 6, 12, 25, 80):
        found = []
        for rad in (9, 7, 5.5, 4.5, 3.5):
            on = np.hypot(yy, xx) <= rad + 1.5      # and a little ground round it
            for iz, ix in zip(*np.nonzero(h > 1.2)):
                w = g[iz + 2:iz + 23, ix + 2:ix + 23][on]
                if np.percentile(w, 8) < 1: continue
                rough = max(w.max() - w.min(), G[iz + 2:iz + 23, ix + 2:ix + 23][on].max() - np.percentile(w, 50))
                if rough > slack: continue
                far = np.hypot(iz - n / 2, ix - n / 2) / (n / 2)
                found.append((rad * 1.1 + 3 * h[iz, ix] / max(h.max(), 1) - 6 * far - 3 * rough / slack, ix, iz, rad, np.percentile(w, 97)))
        best = None
        for s, ix, iz, rad, y in sorted(found, reverse=True)[::7][:120]:
            steep, a = view(H * step ** -1, ix, iz, y / step)
            s -= 14 * max(0, steep - .5)
            if best is None or s > best[0]: best = (s, ix, iz, rad, y, a, steep)
        if best and best[6] < .75: break
    _, ix, iz, rad, y, a, steep = best
    return [(ix + .5 - n / 2) * step, float(y), (iz + .5 - n / 2) * step, rad * step, a]


def main(folder):
    names = dict(l.strip().split("|") for l in open(os.path.join(folder, "list.txt")) if "|" in l)
    assert sorted(names) == sorted(ORDER)
    blob, meta, at = [], [], 0
    for kind in ORDER:
        d = json.load(open(os.path.join(folder, kind + ".json")))
        span, n = d["span"], d["n"]
        for p in d["parts"]: p[2] += SEA
        P = sorted(d["parts"], key=lambda p: (p[0], -(p[4] * p[5] * p[6])))
        pos, size, rot, col = [], [], [], []
        for p in P:
            c = p[16] << 16 | p[17] << 8 | p[18]
            foam = c == FOAM and p[2] < 1.2 + SEA and p[19] > 0.2
            kindof = 7 if foam else MATS.get(p[20].split(".")[-1], 0)
            pos.append(np.clip(np.array(p[1:4]) / span * 16000, -32767, 32767))
            size.append(np.clip(np.array(p[4:7]) / span * 16000, 1, 65535))
            rot.append(quat(p[7:10], p[10:13], p[13:16]) * 32767)
            col.append([p[16], p[17], p[18], p[0] | kindof << 2 | (32 if p[19] > .2 else 0)])
        raw = np.round(pos).astype("<i2").tobytes() + np.round(size).astype("<u2").tobytes() + np.round(rot).astype("<i2").tobytes() + np.array(col, np.uint8).tobytes()
        grid, tint = np.array(d["grid"], float) + SEA, np.array(d["tint"])
        land = (grid > 0.05) & ~((tint == FOAM) & (grid < 1.2 + SEA))
        h = np.where(land, grid, 0)
        # distance to land over a square 1.5 spans to each side, 64 cells
        wide = np.pad(land, n // 4)
        zz, xx = np.nonzero(wide[::2, ::2])
        W = wide.shape[0]
        c = (np.arange(64) + .5) * W / 64
        dist = np.array([[np.sqrt(((zz * 2 - a) ** 2 + (xx * 2 - b) ** 2).min()) for b in c] for a in c]) * d["step"] / span
        deep = np.clip((blur(h, 5) - h) / 14 + (blur(h, 12) - h) / 30, 0, 1)
        deep = np.pad(deep, n // 4)[np.ix_(c.astype(int), c.astype(int))]
        m = np.stack([np.clip(dist * 255 / .5, 0, 255), deep * 255], -1).astype(np.uint8)
        raw += m.tobytes()
        meta.append({"id": kind, "name": names[kind], "n": [sum(p[0] == t for p in P) for t in range(4)], "at": at, "span": round(span, 2), "top": round(float(h.max()), 1), "pool": [round(float(v), 2) for v in pool(h, crowns(P, h, n, d["step"]), n, d["step"])]})
        blob.append(raw); at += len(raw)
        print(kind, len(P), meta[-1]["pool"], meta[-1]["top"])
    open(os.path.join(OUT, "islands.bin"), "wb").write(b"".join(blob))
    json.dump(meta, open(os.path.join(OUT, "islands.json"), "w"), separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1])
