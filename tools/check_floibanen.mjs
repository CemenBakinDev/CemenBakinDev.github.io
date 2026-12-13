/* Runs Fløibanen (bergen/floibanen.js) through a whole year and checks it
   against the rules it was built from.

     node tools/check_floibanen.mjs [year]

   Checks, for every day of the year:
     - departures: first at 07:30 on weekdays, 08:00 at weekends and on
       public holidays, last at midnight; :00 and :30 only before 10:00 and
       after 19:00, every quarter hour between;
     - which trips stop: :00 and :30, and in summer between 09:00 and 15:00
       only :00;
     - a stopping trip takes 360 s, a direct one less;
     - the two cars are always at opposite ends of the cable (shares add up
       to one);
     - no car ever moves when no trip is running, so there is no jump at
       midnight or overnight, when the cars swap which one goes up. */

import fs from "node:fs";
import * as FB from "../bergen/floibanen.js";

const year = +(process.argv[2] || 2027);
const json = JSON.parse(fs.readFileSync(new URL("../assets/bergen/floibanen.json", import.meta.url)));
const ln = FB.line(json);
let fails = 0;
const fail = (msg) => { if (++fails <= 20) console.log("FAIL", msg); };

console.log(`line ${ln.L.toFixed(1)} m, stops at ${ln.halts.map((x) => x.toFixed(0)).join(", ")} m, ` +
  `${ln.dwell.toFixed(1)} s at each, a direct trip ${ln.direct.toFixed(0)} s`);

const holidaysNO = (y) => {
  /* Independent of the module: Easter from the same algorithm, written out. */
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = (h + l - 7 * m + 114) % 31 + 1;
  const E = Date.UTC(y, month - 1, day);
  const s = new Set(["1-1", "5-1", "5-17", "12-25", "12-26"]);
  for (const n of [-3, -2, 0, 1, 39, 49, 50]) { const t = new Date(E + n * 864e5); s.add(`${t.getUTCMonth() + 1}-${t.getUTCDate()}`); }
  return s;
};
const hol = holidaysNO(year);

/* The instant a Bergen wall clock shows y-m-d h:mi. */
const offsetAt = (ms) => {
  const z = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Oslo", timeZoneName: "shortOffset" }).formatToParts(ms).find((p) => p.type === "timeZoneName").value;
  return +/GMT([+-]\d+)/.exec(z)[1] * 60;
};
const bergen = (y, m, d, h, mi = 0, s = 0) => { const wall = Date.UTC(y, m - 1, d, h, mi, s); return wall - offsetAt(wall - 3600000) * 60000; };

let trips = 0, stopping = 0, checked = 0;
for (let day = Date.UTC(year, 0, 1); day < Date.UTC(year + 1, 0, 1); day += 864e5) {
  const t = new Date(day), y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate(), wd = t.getUTCDay();
  const quiet = wd === 0 || wd === 6 || hol.has(`${m}-${d}`);
  const summer = (m === 6 && d >= 15) || m === 7 || m === 8;
  /* The expected departures, written out from the rules. */
  const want = [];
  for (let mins = (quiet ? 480 : 450); mins <= 1440; mins += (mins >= 600 && mins < 1140) ? 15 : 30) {
    const onHour = mins % 60 === 0, half = mins % 30 === 0;
    want.push([mins, half && !(summer && mins >= 540 && mins < 900 && !onHour)]);
  }
  /* What the module does: a trip starts where the car going up was at the
     bottom a moment before and has left it now. */
  for (const [mins, stops] of want) {
    /* Midnight is the next day's 00:00, which is not always 24 hours on:
       the nights the clocks change have 23 and 25. */
    const t0 = mins === 1440 ? bergen(y, m, d + 1, 0) : bergen(y, m, d, Math.floor(mins / 60), mins % 60);
    const st = FB.at(ln, t0 + 1000);
    if (!st.active || Math.abs(st.trip.since - 1) > 0.01 || st.trip.stops !== stops)
      fail(`${y}-${m}-${d} ${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, "0")} expected a ${stops ? "stopping" : "direct"} departure, got ${JSON.stringify(st.trip)}`);
    const dur = stops ? 360 : ln.direct;
    if (Math.abs(st.trip.duration - dur) > 0.01) fail(`duration ${st.trip.duration} != ${dur}`);
    trips++; if (stops) stopping++;
  }
  /* Every 15 s of the day: opposite ends, nothing moves between trips, and
     nothing moves further than 4 m/s takes it. */
  let prev = null;
  for (let s = 0; s < 86400; s += 15) {
    const ms = bergen(y, m, d, 0) + s * 1000;
    const st = FB.at(ln, ms);
    const [a, b] = st.cars.map((c) => c.at);
    if (Math.abs(a + b - 1) > 1e-9) fail(`not opposite at ${new Date(ms).toISOString()}: ${a} + ${b}`);
    if (prev && !st.active && !prev.active && Math.abs(prev.cars[0].at - a) > 1e-9)
      fail(`moved with no trip running at ${new Date(ms).toISOString()}: ${prev.cars[0].at} -> ${a}`);
    if (prev && Math.abs(prev.cars[0].at - a) * ln.L > 4 * 15 + 0.5)
      fail(`jumped at ${new Date(ms).toISOString()}: ${prev.cars[0].at} -> ${a}`);
    prev = st;
    checked++;
  }
}
console.log(`${year}: ${trips} trips (${stopping} stopping), ${checked} instants checked, ${fails} failures`);
process.exit(fails ? 1 : 0);
