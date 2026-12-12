/* The planets' brightness in bergen/astro.js against JPL Horizons.

   node tools/check_planet_mags.mjs 2026-12-12 2027-02-15 2027-06-01

   Asks Horizons for the visual magnitude (quantity 9) of each planet as seen
   from the centre of the earth at 00:00 UTC on each date, and prints the
   difference. Horizons is JPL's own ephemeris service; it needs network. */

import * as A from "../bergen/astro.js";

const IDS = { Mercury: 199, Venus: 299, Mars: 499, Jupiter: 599, Saturn: 699 };
const dates = process.argv.slice(2);
if (!dates.length) dates.push(new Date().toISOString().slice(0, 10));

let worst = 0;
for (const d of dates) {
  const mine = A.planets(Date.parse(d + "T00:00:00Z"));
  const row = [];
  for (const q of mine) {
    const url = "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&EPHEM_TYPE='OBSERVER'&CENTER='500@399'"
      + `&COMMAND='${IDS[q.name]}'&START_TIME='${d}'&STOP_TIME='${d} 00:01'&STEP_SIZE='1m'&QUANTITIES='9'`;
    const text = await (await fetch(encodeURI(url))).text();
    const line = text.split("$$SOE")[1].trim().split("\n")[0];
    const ref = parseFloat(line.trim().split(/\s+/)[2]);
    const diff = q.mag - ref;
    worst = Math.max(worst, Math.abs(diff));
    row.push(`${q.name} ${q.mag.toFixed(2)} (JPL ${ref.toFixed(2)})`);
  }
  console.log(d, row.join("  "));
}
console.log("largest difference", worst.toFixed(2), "magnitudes");
