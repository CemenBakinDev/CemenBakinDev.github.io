"""The mountains at the foot of every page, as lines: assets/bergen/ridges.svg.

The same view as skyline.svg (same camera, bearings and box), cut into slices
by distance. Each line is the land's height along one ring round the camera,
drawn only where nothing nearer hides it. Reads the terrain the site ships,
so it needs no download:  python3 tools/bake_ridges.py
"""
import gzip, json, math, os, struct
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "bergen")
sc = json.load(open(os.path.join(OUT, "scene.json"))); g = sc["grid"]; W = g["w"]; n = W * W
raw = gzip.open(os.path.join(OUT, "terrain.bin")).read()
v = np.frombuffer(raw[4:4 + struct.unpack("<I", raw[:4])[0]], np.uint8)
end = np.flatnonzero(v < 128); start = np.r_[0, end[:-1] + 1]; val = np.zeros(n, np.int64)
for k in range(int((end - start).max()) + 1):
    i = start + k; ok = i <= end; val[ok] |= (v[i[ok]].astype(np.int64) & 127) << (7 * k)
h = ((val >> 1) ^ -(val & 1)).reshape(W, W).cumsum(0).cumsum(1) * g["quant"] + g["offset"]

cam = sc["camera"]; SPAN = 110.0
b = np.arange(-SPAN / 2, SPAN / 2 + .2, .2); a = np.radians(b + cam["heading"])
def angle(r):
    fc = (cam["x"] + r * np.sin(a)) / g["res"] + W / 2 - .5; fr = (cam["z"] - r * np.cos(a)) / g["res"] + W / 2 - .5
    c, q = np.clip(np.floor(fc).astype(int), 0, W - 2), np.clip(np.floor(fr).astype(int), 0, W - 2); t, u = np.clip(fc - c, 0, 1), np.clip(fr - q, 0, 1)
    z = h[q, c] * (1 - t) * (1 - u) + h[q, c + 1] * t * (1 - u) + h[q + 1, c] * (1 - t) * u + h[q + 1, c + 1] * t * u
    return np.degrees(np.arctan2(np.where(z < 0, -40, z) - r * r / (2 * 6371e3 / .87) - cam["y"], r))
ker = np.exp(-.5 * (np.arange(-5, 6) / 1.9) ** 2); ker /= ker.sum()
soft = lambda y: np.convolve(np.pad(y, 5, mode="edge"), ker, mode="valid")
fine = np.geomspace(60, 30000, 900); every = np.array([angle(r) for r in fine]); crest = soft(every.max(0)); top = max(crest.max(), .5) * 1.08
X = (b - b[0]) / SPAN * 1600; Y = lambda y: 200 - y / top * 200
d = [[] for _ in range(5)]
def put(k, s, y):
    if len(s) > 1: d[k].append(f"M{X[s[0]]:.0f} {Y(y[s[0]]):.1f}" + "".join(f"L{X[m]:.0f} {Y(y[m]):.1f}" for m in s[1:]))
rings = np.geomspace(700, 16000, 64); near = np.full(b.shape, 0.12)
for r in rings:
    before = soft(every[fine < r * .985].max(0)); y = soft(angle(r)); seen = (y > np.maximum(before, near) + .02) & (y < crest - .06)
    i = 0
    while i < len(b):
        if not seen[i]: i += 1; continue
        j = i
        while j < len(b) and seen[j]: j += 1
        if j - i >= 22:
            # Both ends fade over sixteen samples, so a line passes behind the land
            # instead of stopping: a run of short pieces, each fainter than the last.
            f = min(16, (j - i) // 3); ends = [i + f * k // 4 for k in range(4)], [j - 1 - f * k // 4 for k in range(4)]
            for k in range(4):
                for p, q in ((ends[0][k], i + f * (k + 1) // 4), (j - 1 - f * (k + 1) // 4, ends[1][k])):
                    if k < 3 or q > p: put(k, list(range(p, q + 1)), y)
            s = list(range(i + f, j - f, 3)); s = s if s[-1] == j - 1 - f else s + [j - 1 - f]; put(4, s, y)
        i = j
    near = np.maximum(near, np.where(seen, y, near))
svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 200" preserveAspectRatio="none"><g fill="none" stroke="#000" stroke-width="1" stroke-linejoin="round">{"".join(f'<path opacity="{(.12, .34, .56, .78, 1)[k]}" d="{"".join(p)}" vector-effect="non-scaling-stroke"/>' for k, p in enumerate(d))}</g></svg>\n'
open(os.path.join(OUT, "ridges.svg"), "w").write(svg); print(len(d[4]), "lines", len(svg), "bytes,", len(gzip.compress(svg.encode())), "gzipped")
