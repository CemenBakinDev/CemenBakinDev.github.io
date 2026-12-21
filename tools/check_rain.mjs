/* The rain where the radar has it (bergen/rain.js, weather.js: nowcastFrom):

     the places land where they are named, by OpenStreetMap's own summits;
     rain that is the same everywhere stays the same everywhere;
     rain over one place alone is there, and gone at the next;
     the steps are read straight between, and refused outside the nowcast;
     an answer without radar, or with a hole in it, is refused whole.

     node tools/check_rain.mjs            no network
     node tools/check_rain.mjs --live     and MET's nowcast for the places now */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/* The modules import each other with ?v=, which node reads as a file's
   query and finds all the same. */
const R = await import(pathToFileURL(path.join(root, "bergen/rain.js")));
const W = await import(pathToFileURL(path.join(root, "bergen/weather.js")));
const data = JSON.parse(fs.readFileSync(path.join(root, "assets/bergen/scene.json")));
const pts = R.places(data), n = pts.length, w = R.weights(pts, data.camera);
let bad = 0;
const say = (ok, what) => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", what); };

for (const [name, summit] of [["Ulriken", "Ulriken"], ["Fløyen", "Fløyfjellet"]]) {
  const p = pts.find((q) => q.name && q.name[0] === name), s = data.summits.find((q) => q.name === summit);
  const m = Math.hypot((p.lat - s.lat) * 111412, (p.lon - s.lon) * 111320 * Math.cos(s.lat * Math.PI / 180));
  say(m < 100, `${name}: the place asked for is ${m.toFixed(0)} m from the summit`);
}

const table = new Float32Array(R.W * R.H);
R.field(w, new Float32Array(n).fill(1.7), table);
say(table.every((v) => Math.abs(v - 1.7) < 1e-4), "the same rain everywhere is the same in every cell");

let least = 1, most = 0;
for (let i = 0; i < n; i++) {
  const one = new Float32Array(n); one[i] = 1;
  R.field(w, one, table);
  const at = pts.map((p) => R.rainAt(table, p.az, p.d));
  least = Math.min(least, at[i]);
  most = Math.max(most, ...at.filter((_, j) => j !== i));
}
say(least > 0.7, `rain over one place alone: at least ${(least * 100).toFixed(0)} % of it there`);
say(most < 0.25, `and at most ${(most * 100).toFixed(0)} % of it at any other place`);

const t0 = Date.parse("2026-12-21T16:25:00Z"), step = 300000;
const answer = (rates, over = {}) => ({ properties: { meta: { radar_coverage: "ok", ...over }, timeseries: rates.map((r, k) => ({ time: new Date(t0 + k * step).toISOString(), data: { instant: { details: { precipitation_rate: r } } } })) } });
const now = W.nowcastFrom(pts.map((_, i) => answer([0, i, 2 * i])));
const got = R.ratesAt(now, t0 + 1.5 * step, new Float32Array(n));
say([...got].every((v, i) => Math.abs(v - 1.5 * i) < 1e-5), "half-way between two steps is half-way between their rain");
say(R.ratesAt(now, t0 - 3 * step, new Float32Array(n)) === null && R.ratesAt(now, t0 + 4 * step, new Float32Array(n)) === null, "before and after the nowcast: none");
const late = W.nowcastFrom([answer([0, 1, 2]), (() => { const a = answer([5, 6, 7]); a.properties.timeseries.shift(); return a; })()]);
say(late.from === t0 + step && late.rates[0][0] === 1 && late.rates[1][0] === 6, "answers a run apart are lined up by their times");
const refused = (list) => { try { W.nowcastFrom(list); return false; } catch (e) { return true; } };
say(refused([answer([0, 1]), answer([0, 1], { radar_coverage: "temporarily unavailable" })]), "a place without radar: refused whole");
say(refused([answer([0, 1]), answer([0, undefined])]) && refused([{}]), "a hole or nonsense: refused whole");

const dry = new Float32Array(n), wet = new Float32Array(n).fill(2);
dry[pts.findIndex((p) => p.name && p.name[0] === "Ulriken")] = 1;
const but = wet.slice();
but[0] = 0;
say(R.over(dry).names.map((x) => x[0]).join() === "Ulriken" && !R.over(dry).all, "it says which place it rains over,");
say(R.over(but).dry[0] === "på fjorden" && !R.over(but).names.length, "which one it does not when it is only one,");
say(R.over(wet).all && !R.over(wet).dry && !R.over(wet).names.length && !R.over(new Float32Array(n)).names.length, "and neither when it is all of them or none");

if (process.argv.includes("--live")) {
  const agent = { "User-Agent": "rain-check/1.0 (static site build script)" };
  const got = await Promise.all(pts.map(async (p) => (await fetch(`https://api.met.no/weatherapi/nowcast/2.0/complete?lat=${p.lat}&lon=${p.lon}`, { headers: agent })).json()));
  const live = W.nowcastFrom(got);
  console.log(`\nMET now: ${live.rates[0].length} steps from ${new Date(live.from).toISOString()}`);
  pts.forEach((p, i) => console.log(`${(p.name ? p.name[0] : `${p.az}° ${p.d} m`).padEnd(14)} ${live.rates[i].map((r) => r.toFixed(1)).join(" ")}`));
}
process.exit(bad ? 1 : 0);
