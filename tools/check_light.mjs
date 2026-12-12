// Runs light.js, the front page's choice of still, at a moment every seven
// minutes over two years, and compares its choice with the one bergen/astro.js
// would make. Disagreements should only fall within a degree of a border.
//   node tools/check_light.mjs
import fs from "node:fs";
import vm from "node:vm";
import * as A from "../bergen/astro.js";

const src = fs.readFileSync(new URL("../light.js", import.meta.url), "utf8");
const pick = (a) => (a >= 4 ? "day" : a >= -5 ? "dusk" : a >= -14 ? "blue" : "night");
let n = 0, off = 0, far = 0;
for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 7 * 60000 + 13000) {
  let light;
  const Fixed = class extends Date { constructor(...a) { super(...(a.length ? a : [ms])); } };
  vm.runInNewContext(src, {
    Date: Fixed, Math, Promise, setTimeout: () => 0,
    matchMedia: () => ({ matches: false }),
    Image: class { decode() { return Promise.resolve(); } },
    document: {
      documentElement: { setAttribute: (k, v) => { light = v; }, classList: { add() {} } },
      createElement: () => ({ setAttribute() {} }),
      head: { appendChild() {} },
    },
  });
  const sun = A.sun(ms, 60.3913, 5.3221).apparent;
  n++;
  if (light !== pick(sun)) {
    off++;
    if (![4, -5, -14].some((b) => Math.abs(sun - b) < 1)) { far++; console.log(new Date(ms).toISOString(), sun.toFixed(2), light); }
  }
}
console.log(`${n} moments: ${off} chose another still than astro.js would, ${far} of them more than a degree from a border`);
process.exit(far ? 1 : 0);
