/* bergen/astro.js against MET Norway's sunrise service over a year: 25
   dates a fortnight apart from 12 December 2026, each searched over the
   same 24 hours MET uses (its answer's `when.interval`, solar midnight to
   solar midnight), times cut to the minute on both sides as MET cuts them.

   node tools/check_met_year.mjs        (needs network) */
import * as A from "../bergen/astro.js";
const LAT = 60.3913, LON = 5.3221;
const dates = [];
for (let t = Date.UTC(2026, 11, 12); t < Date.UTC(2027, 11, 12); t += 15 * 86400000) dates.push(new Date(t).toISOString().slice(0, 10));
let same = 0, n = 0, worst = 0, off1 = [];
for (const date of dates) {
  for (const body of ["sun", "moon"]) {
    const r = await (await fetch(`https://api.met.no/weatherapi/sunrise/3.0/${body}?lat=${LAT}&lon=${LON}&date=${date}&offset=+01:00`, { headers: { "User-Agent": "terrain-bake/1.0 (static site build script)" } })).json();
    const f = body === "sun" ? (ms) => A.sun(ms, LAT, LON).alt : (ms) => A.moon(ms, LAT, LON).alt;
    const [a, b] = r.when.interval.map(Date.parse);
    for (const [k, rising] of [[body + "rise", true], [body + "set", false]]) {
      const met = r.properties[k]?.time; let mine = A.crossing(f, -0.833, a, rising, 25); if (mine != null && mine >= b) mine = null;
      if (!met && mine == null) continue;
      n++;
      if (!met || mine == null) { off1.push(`${date} ${k} only ${met ? 'MET' : 'mine'}`); worst = 99; continue; }
      const d = (Math.floor(mine / 60000) * 60000 - Date.parse(met.replace(/(\d\d:\d\d)([+-])/, "$1:00$2"))) / 60000;
      if (d === 0) same++; else off1.push(`${date} ${k} ${d}`); worst = Math.max(worst, Math.abs(d));
    }
  }
}
console.log({ dates: dates.length, events: n, sameMinute: same, worst }, off1);
