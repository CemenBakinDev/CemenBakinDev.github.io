"""Ulriken and its neighbours in text, for the greeting in the browser's
developer console (main.js). Drawn from assets/bergen/skyline.svg, the
ridge line the bake measured from the camera, so the outline is the real
one, not a drawing.

    python3 tools/console_art.py      rewrites the block between the
                                      console-art markers in main.js
"""
import json, math, os, re

ROOT = os.path.join(os.path.dirname(__file__), "..")
COLS, ROWS = 64, 5
BLOCKS = " ▁▂▃▄▅▆▇█"

svg = open(os.path.join(ROOT, "assets/bergen/skyline.svg")).read()
pts = [(float(x), float(y)) for x, y in re.findall(r"[LQ](?:[\d.]+ [\d.]+ )?([\d.]+) ([\d.]+)", svg)]
pts = [(x, 200 - y) for x, y in pts]          # height above the horizon line, 0..200
scene = json.load(open(os.path.join(ROOT, "assets/bergen/scene.json")))
cam = scene["camera"]

# The middle of the skyline's 110 degrees, where the hero looks: from
# Lyderhorn's side to past Ulriken, 64 columns of 1 degree.
span, step = 110.0, 1.0
first = cam["heading"] - span / 2
lo, hi = cam["heading"] - 32, cam["heading"] + 32
cols = []
for c in range(COLS):
    b0, b1 = lo + c * step, lo + (c + 1) * step
    x0, x1 = (b0 - first) / span * 1600, (b1 - first) / span * 1600
    cols.append(max(h for x, h in pts if x0 <= x <= x1))
top = max(cols)
levels = [round(h / top * ROWS * 8) for h in cols]
lines = []
for r in range(ROWS - 1, -1, -1):
    lines.append("".join(BLOCKS[max(0, min(8, v - r * 8))] for v in levels).rstrip())

# A mark under Ulriken, at its real bearing.
u = next(s for s in scene["summits"] if s["name"] == "Ulriken")
bearing = math.degrees(math.atan2(u["x"] - cam["x"], -(u["z"] - cam["z"])))
col = int((bearing - lo) / step)
lines.append(" " * col + "^ Ulriken, 643 m")
art = "\n".join(lines)

js = open(os.path.join(ROOT, "main.js")).read()
new = "/* console-art:start */\n  var ART = " + json.dumps(art, ensure_ascii=False) + ";\n  /* console-art:end */"
js, n = re.subn(r"/\* console-art:start \*/.*?/\* console-art:end \*/", lambda m: new, js, flags=re.S)
assert n == 1, "markers not found in main.js"
open(os.path.join(ROOT, "main.js"), "w").write(js)
print(art)
