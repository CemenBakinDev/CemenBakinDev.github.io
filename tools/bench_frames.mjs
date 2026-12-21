/* The frame times the colophon quotes, measured the way it says: the real
   renderer in Chromium through Playwright, frames drawn back to back with a
   wait for the GPU after each (the scene API's bench()), 250 frames after
   40 to warm up, the median of three rounds. Every moment has fixed weather,
   so a later run measures the same scene:

     day, night         12 December at 12:30 and 21:30, a few clouds, 4 m/s
     day fog, night fog the same with fog over 70 % of the area
     day rain, night rain  the same under a full deck in 2 mm/h
     christmas          24 December at 17:00, the lights on
     newyear            twenty seconds to midnight, 1 January 2027
     may17              17 May 2027 at 11:00, the flags out
     june               21 June 2027 at 12:00, none of it

   (Norwegian time.)

     node tools/bench_frames.mjs                    1440 x 900
     node tools/bench_frames.mjs 1920x1080
     node tools/bench_frames.mjs 1440x900 ../old    and another copy of the site,
                                                    round for round, to compare
     node tools/bench_frames.mjs 1440x900 "" "day,day rain"    only these

   CHROME and PLAYWRIGHT as in tools/check_ocean.mjs. The numbers are this
   machine's; the colophon's are the laptop it names. */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [size = "1440x900", other, only] = process.argv.slice(2);
const [W, H] = size.split("x").map(Number);
const roots = { site: here };
if (other) roots.other = path.resolve(other);

const winter = { cloud: 0.2, cloudLow: 0.05, fog: 0, rain: 0, temperature: 4, humidity: 0.95, windFrom: 300, wind: 4 };
const summer = { ...winter, temperature: 15, humidity: 0.7 };
const moments = {
  day: ["2026-12-12T11:30:00Z", winter],
  night: ["2026-12-12T20:30:00Z", winter],
  "day fog": ["2026-12-12T11:30:00Z", { ...winter, fog: 0.7 }],
  "night fog": ["2026-12-12T20:30:00Z", { ...winter, fog: 0.7 }],
  "day rain": ["2026-12-12T11:30:00Z", { ...winter, cloud: 1, cloudLow: 0.4, rain: 2 }],
  "night rain": ["2026-12-12T20:30:00Z", { ...winter, cloud: 1, cloudLow: 0.4, rain: 2 }],
  christmas: ["2026-12-24T16:00:00Z", winter],
  newyear: ["2026-12-31T22:59:40Z", winter],
  may17: ["2027-05-17T09:00:00Z", summer],
  june: ["2027-06-21T10:00:00Z", summer],
};

if (only) for (const k of Object.keys(moments)) if (!only.split(",").includes(k)) delete moments[k];

const page = `<!doctype html><style>html,body{margin:0;height:100%;background:#000}canvas{display:block;width:100vw;height:100vh}</style>
<canvas id=c></canvas>
<script type=module>
import { start } from "./bergen/scene.js";
const q = new URLSearchParams(location.search), t0 = Date.parse(q.get("t"));
start(document.getElementById("c"), { scale: 1, now: () => t0, weather: JSON.parse(q.get("wx")) })
  .then((a) => { window.api = a; }).catch((e) => { window.err = e.message; });
</script>`;
const types = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html", ".bin": "application/octet-stream", ".svg": "image/svg+xml", ".webp": "image/webp" };
const serve = (root) => new Promise((done) => {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    if (url === "/__bench.html") { res.writeHead(200, { "content-type": "text/html" }); res.end(page); return; }
    const file = path.join(root, url);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0, "127.0.0.1", () => done(server));
});
const servers = {};
for (const [k, r] of Object.entries(roots)) servers[k] = await serve(r);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ["--use-angle=vulkan", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const tab = await browser.newPage({ viewport: { width: W, height: H } });
const res = {};
for (let round = 0; round < 3; round++)
  for (const [k, server] of Object.entries(servers))
    for (const [name, [t, wx]] of Object.entries(moments)) {
      const url = `http://127.0.0.1:${server.address().port}/__bench.html?t=${t}&wx=${encodeURIComponent(JSON.stringify(wx))}`;
      await tab.goto(url);
      await tab.waitForFunction(() => window.api || window.err, null, { timeout: 60000 });
      const err = await tab.evaluate(() => window.err);
      if (err) throw new Error(`${k} ${name}: ${err}`);
      const ms = await tab.evaluate(() => { window.api.bench(40, 1); return window.api.bench(250, 1).median; });
      ((res[name] ||= {})[k] ||= []).push(ms);
    }
await browser.close();
for (const s of Object.values(servers)) s.close();

const med = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
console.log(`${W} x ${H}, ms a frame, median of three rounds${other ? `; other = ${other}` : ""}`);
for (const [name, by] of Object.entries(res))
  console.log(name.padEnd(11), Object.entries(by).map(([k, v]) => `${k} ${med(v).toFixed(1)}`).join("   "));
