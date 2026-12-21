/* Measures the rendered sea against the numbers it claims (bergen/ocean.js):

     height  the significant wave height of the field the GPU computes, from
             its own FFT output, against the height the spectrum was scaled
             to (MET's, or the wind's own);
     slopes  the mean square slope the water shader works with (both
             patches' slopes as written, plus the ripples too short for them)
             against Cox and Munk's 0.003 + 0.00512 U;
     foam    the share of the long patch under visible foam, averaged over
             twenty seconds of sea after a minute to settle, against Monahan and
             O'Muircheartaigh's 3.84e-6 U^3.41.

   It drives the real renderer in Chromium through Playwright, stepping the
   sea at 60 steps a second of simulated time, and reads the textures back.

     node tools/check_ocean.mjs            all winds, exit 1 if any is off
     CHROME=/path/to/chrome node ...       a Chromium other than Playwright's

   Playwright is not a dependency of the site: PLAYWRIGHT=/path/to/
   node_modules/playwright points at an installed copy. */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html", ".bin": "application/octet-stream" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/__check.html") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><canvas id=c width=320 height=200 style="width:320px;height:200px"></canvas>
<script type=module>
import { start } from "./bergen/scene.js";
import * as O from "./bergen/ocean.js";
window.O = O;
start(document.getElementById("c"), { still: true, scale: 1, weather: { cloud: 0.2, cloudLow: 0, fog: 0, rain: 0, temperature: 5, humidity: 0.8, windFrom: 300, wind: 6 } })
  .then((a) => { window.api = a; }).catch((e) => { window.err = e.message; });
</script>`);
    return;
  }
  const file = path.join(root, url);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ["--use-angle=vulkan", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/__check.html`);
await page.waitForFunction(() => window.api || window.err, null, { timeout: 60000 });
const err = await page.evaluate(() => window.err);
if (err) { console.error(err); process.exit(2); }

const winds = [0.5, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
const rows = await page.evaluate(async (winds) => {
  const R = window.api.renderer, gl = R.gl, o = R.ocean, O = window.O, n = O.N;
  const read = (fb, w, h, att = gl.COLOR_ATTACHMENT0, type = gl.FLOAT) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.readBuffer(att);
    const px = type === gl.FLOAT ? new Float32Array(w * h * 4) : new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, type, px);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  };
  const D = Math.PI / 180, out = [];
  for (const U of winds) {
    for (const [from, fetch, hs] of [[300, 2420, null], [150, 1110, null]]) {
      const st = O.seaState({ U, windFrom: from * D, fetch, hs });
      const sea = O.uniforms(st);
      /* Height: the spectrum's own field, both patches. */
      R.oceanStep({ ...sea, check: "height" }, 37.0, 0, true);
      const px = read(o.fft[o.fftCur].fb, 2 * n, n);
      let v = [0, 0];
      for (let y = 0; y < n; y++) for (let x = 0; x < 2 * n; x++) v[x < n ? 0 : 1] += px[(y * 2 * n + x) * 4] ** 2;
      const hsGPU = 4 * Math.sqrt((v[0] + v[1]) / (n * n));
      /* Slopes and foam: from no foam and no correction, a minute to
      settle, then twenty seconds measured. */
      let mss = 0, cover = 0, k = 0;
      for (let i = 0; i < 4800; i++) {
        R.oceanStep({ ...sea, resetFoam: i === 0 }, 100 + i / 60, 1 / 60, i === 0);
        if (i >= 3600 && i % 30 === 0) {
          const s0 = o.surf[0].t[o.surf[0].cur], s1 = o.surf[1].t[o.surf[1].cur];
          const a = read(s0.fb, n, n), b = read(s1.fb, n, n);
          let m = 0, c = 0;
          for (let j = 0; j < n * n; j++) { m += a[j * 4 + 2] + b[j * 4 + 2]; c += a[j * 4 + 3]; }
          mss += m / (n * n) + sea.tail; cover += c / (n * n); k++;
        }
      }
      out.push({ U, from, fetch, target: st.target, hsCPU: st.height, hsGPU, mss: mss / k, cm: O.coxMunk(U), cover: cover / k, monahan: O.monahan(U) });
    }
  }
  return out;
}, winds);

let bad = 0;
const pct = (x) => (x * 100).toFixed(2) + " %";
console.log("U m/s  fetch    Hs target  Hs GPU   | mss      Cox-Munk | foam      Monahan");
for (const r of rows) {
  const hOk = Math.abs(r.hsGPU - r.target) <= Math.max(0.005, 0.03 * r.target);
  const sOk = Math.abs(r.mss - r.cm) <= 0.004;
  const fOk = r.monahan < 2e-4 ? r.cover < 5e-4 : Math.abs(r.cover - r.monahan) <= 0.25 * r.monahan;
  if (!hOk || !sOk || !fOk) bad++;
  console.log(`${String(r.U).padStart(4)}  ${String(r.fetch).padStart(5)} m   ${r.target.toFixed(3)} m  ${r.hsGPU.toFixed(3)} m ${hOk ? " " : "!"}| ${r.mss.toFixed(4)}   ${r.cm.toFixed(4)} ${sOk ? " " : "!"} | ${pct(r.cover).padStart(8)}  ${pct(r.monahan).padStart(8)} ${fOk ? "" : "!"}`);
}
console.log(bad ? `${bad} rows off (marked !)` : "all within: height 3 %, slopes 0.004 (Cox and Munk's own scatter), foam 25 %");
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
