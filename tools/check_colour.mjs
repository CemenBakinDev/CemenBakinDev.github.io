/* Does parts/colour.js measure what the desktop's own vibe.py measures?
   node tools/check_colour.mjs <vibe.py> picture...
   Needs Pillow (to shrink each picture the way vibe.py does) and python3.
   Prints both answers; fails past 12 degrees of accent hue or .02 of field L. */
import { execFileSync } from "node:child_process";
import { measure } from "../parts/colour.js";
const [vibe, ...pics] = process.argv.slice(2); let bad = 0;
const crop = `import sys
from PIL import Image
im=Image.open(sys.argv[1]).convert("RGB");w,h=im.size;r=16/9
if w/h>r: c=round(h*r); im=im.crop(((w-c)//2,0,(w-c)//2+c,h))
else: c=round(w/r); im=im.crop((0,(h-c)//2,w,(h-c)//2+c))
sys.stdout.buffer.write(im.convert("RGBA").resize((320,180),Image.LANCZOS).tobytes())`;
for (const f of pics) {
  const a = JSON.parse(execFileSync("python3", [vibe, f, "--json"])).analysis, b = measure(execFileSync("python3", ["-c", crop, f], { maxBuffer: 1e8 }));
  const d = Math.abs(((a.focal.h - b.focal.h + 540) % 360) - 180), l = Math.abs(a.field.L - b.field.L), ok = d <= 12 && l <= .02; bad += !ok;
  console.log(ok ? "ok " : "BAD", f.split("/").pop(), `accent C ${a.focal.C.toFixed(3)} h ${a.focal.h.toFixed(0)} / C ${b.focal.C.toFixed(3)} h ${b.focal.h.toFixed(0)}`, `field L ${a.field.L.toFixed(3)} / ${b.field.L.toFixed(3)}`);
}
process.exit(bad ? 1 : 0);
