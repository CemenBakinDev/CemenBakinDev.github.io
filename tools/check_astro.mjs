/* Accuracy check for bergen/astro.js.

   1. Against MET Norway's sunrise API for Bergen on a given day: sunrise,
      sunset, solar noon elevation, moonrise, moonset, moon phase.
   2. Prints positions for a set of instants as JSON, for
      tools/check_astro.py to compare with astropy.

   node tools/check_astro.mjs 2026-12-12        (MET comparison, needs network)
   node tools/check_astro.mjs --dump > /tmp/a.json                            */

import * as A from "../bergen/astro.js";

const LAT = 60.39, LON = 5.32;
const arg = process.argv[2] || new Date().toISOString().slice(0, 10);

if (arg === "--dump") {
  const out = [];
  let seed = 12345;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const t0 = Date.UTC(2026, 0, 1), t1 = Date.UTC(2028, 0, 1);
  /* A handful of bright stars, J2000 RA/Dec in degrees, to check the
     precession and the sidereal matrix the star field uses. */
  const STARS = { Polaris: [37.95456, 89.26411], Vega: [279.23473, 38.78369],
    Sirius: [101.28716, -16.71612], Betelgeuse: [88.79294, 7.40706],
    Capella: [79.17233, 45.99799], Deneb: [310.35798, 45.28034] };
  for (let i = 0; i < 400; i++) {
    const ms = t0 + rnd() * (t1 - t0);
    const s = A.sun(ms, LAT, LON), m = A.moon(ms, LAT, LON);
    const M = A.starMatrix(ms, LAT, LON);
    const stars = {};
    for (const [n, [ra, de]] of Object.entries(STARS)) {
      const r = ra * Math.PI / 180, d = de * Math.PI / 180;
      const v = [Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)];
      const e = M[0] * v[0] + M[1] * v[1] + M[2] * v[2];
      const nn = M[3] * v[0] + M[4] * v[1] + M[5] * v[2];
      const u = M[6] * v[0] + M[7] * v[1] + M[8] * v[2];
      stars[n] = [Math.asin(u) * 180 / Math.PI, ((Math.atan2(e, nn) * 180 / Math.PI) + 360) % 360];
    }
    const pl = {};
    for (const q of A.planets(ms)) {
      const v = q.dir;
      const e = M[0] * v[0] + M[1] * v[1] + M[2] * v[2];
      const nn = M[3] * v[0] + M[4] * v[1] + M[5] * v[2];
      const u = M[6] * v[0] + M[7] * v[1] + M[8] * v[2];
      pl[q.name] = [Math.asin(u) * 180 / Math.PI, ((Math.atan2(e, nn) * 180 / Math.PI) + 360) % 360, q.mag, q.dist];
    }
    out.push({ ms, sun: [s.alt, s.az], moon: [m.alt, m.az], fraction: m.fraction, stars, planets: pl });
  }
  console.log(JSON.stringify(out));
  process.exit(0);
}

const day = new Date(arg + "T00:00:00+01:00").getTime();
const fmt = (ms) => ms == null ? "none" : new Date(ms).toLocaleTimeString("nb-NO", { timeZone: "Etc/GMT-1", hour: "2-digit", minute: "2-digit" });
const sunAlt = (ms) => A.sun(ms, LAT, LON).alt;
const moonAlt = (ms) => A.moon(ms, LAT, LON).alt;

const get = async (body) => (await (await fetch(
  `https://api.met.no/weatherapi/sunrise/3.0/${body}?lat=${LAT}&lon=${LON}&date=${arg}&offset=+01:00`,
  { headers: { "User-Agent": "alexanderfomin.no astro check" } })).json()).properties;

const ms = await get("sun"), mm = await get("moon");
const rise = A.crossing(sunAlt, -0.833, day, true), set = A.crossing(sunAlt, -0.833, day, false);
let noon = day, best = -99;
for (let t = day; t < day + 86400000; t += 60000) { const a = sunAlt(t); if (a > best) { best = a; noon = t; } }
const mrise = A.crossing(moonAlt, -0.833, day, true, 24), mset = A.crossing(moonAlt, -0.833, day, false, 24);

const row = (what, mine, met) => console.log(what.padEnd(22), String(mine).padEnd(10), "MET:", met);
const hm = (s) => s ? s.slice(11, 16) : "none";
row("sunrise", fmt(rise), hm(ms.sunrise?.time));
row("sunset", fmt(set), hm(ms.sunset?.time));
row("solar noon", fmt(noon), hm(ms.solarnoon?.time));
row("noon elevation", best.toFixed(2), ms.solarnoon?.disc_centre_elevation);
row("sunrise azimuth", A.sun(rise, LAT, LON).az.toFixed(2), ms.sunrise?.azimuth);
row("moonrise", fmt(mrise), hm(mm.moonrise?.time));
row("moonset", fmt(mset), hm(mm.moonset?.time));
row("moon phase (deg)", A.moon(day, LAT, LON).phase.toFixed(2), mm.moonphase);
