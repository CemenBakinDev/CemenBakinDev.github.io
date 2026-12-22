/* The colophon's sunrise check, redone in the reader's browser: today's
   sunrise, sunset, moonrise and moonset from the page's own astronomy
   (bergen/astro.js) beside MET Norway's sunrise service for the same place
   and day. Times are cut to the minute the same way on both sides, as in
   tools/check_astro.mjs. If MET does not answer, the box says so. */

import * as A from "./bergen/astro.js?v=47";

const LAT = 60.3913, LON = 5.3221;
const box = document.querySelector("[data-livecheck]");

const zone = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset",
});
function wall(ms) {
  const o = {};
  for (const p of zone.formatToParts(ms)) o[p.type] = p.value;
  const m = /GMT([+-]\d+)/.exec(o.timeZoneName);
  return { ...o, off: m ? +m[1] : 1 };
}
const hm = (ms) => { if (ms == null) return null; const w = wall(ms); return `${w.hour}:${w.minute}`; };

async function run() {
  const now = wall(Date.now());
  const date = `${now.year}-${now.month}-${now.day}`;
  const off = `${now.off >= 0 ? "+" : "-"}${String(Math.abs(now.off)).padStart(2, "0")}:00`;
  const start = Date.parse(`${date}T00:00:00${off}`);
  const sunAlt = (ms) => A.sun(ms, LAT, LON).alt, moonAlt = (ms) => A.moon(ms, LAT, LON).alt;
  /* MET's day runs from solar midnight to solar midnight (its answer says
     which 24 hours); search the same ones. */
  const find = (f, rising, when) => {
    const [a, b] = when.interval.map(Date.parse);
    const t = A.crossing(f, -0.833, a, rising, 25);
    return t != null && t < b ? t : null;
  };
  const ask = (body) => fetch(`https://api.met.no/weatherapi/sunrise/3.0/${body}?lat=${LAT}&lon=${LON}&date=${date}&offset=${off}`,
    { mode: "cors", credentials: "omit" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  let sun, moon;
  try { [sun, moon] = await Promise.all([ask("sun"), ask("moon")]); }
  catch (e) { box.hidden = false; box.classList.add("failed"); return; }
  const mine = {
    sunrise: find(sunAlt, true, sun.when), sunset: find(sunAlt, false, sun.when),
    moonrise: find(moonAlt, true, moon.when), moonset: find(moonAlt, false, moon.when),
  };
  const met = {
    sunrise: sun.properties.sunrise?.time, sunset: sun.properties.sunset?.time,
    moonrise: moon.properties.moonrise?.time, moonset: moon.properties.moonset?.time,
  };
  const NAMES = { sunrise: ["Soloppgang", "Sunrise"], sunset: ["Solnedgang", "Sunset"],
                  moonrise: ["Måneoppgang", "Moonrise"], moonset: ["Månenedgang", "Moonset"] };
  const rows = box.querySelector("[data-lc-rows]");
  let same = 0, total = 0;
  for (const k of Object.keys(NAMES)) {
    const a = hm(mine[k]), b = met[k] ? met[k].slice(11, 16) : null;
    let diff;
    if (!a && !b) diff = ["ingen i dag, begge steder", "none today, both agree"];
    else if (!a || !b) diff = ["den ene har ingen", "only one has it"];
    else {
      const d = (Math.floor(mine[k] / 60000) * 60000 - Date.parse(met[k].replace(/(\d\d:\d\d)([+-])/, "$1:00$2"))) / 60000;
      diff = d === 0 ? ["0 min", "0 min"] : [`${d > 0 ? "+" : "−"}${Math.abs(d)} min`, `${d > 0 ? "+" : "−"}${Math.abs(d)} min`];
      total++; if (d === 0) same++;
    }
    const tr = document.createElement("tr");
    tr.innerHTML = `<th><span lang="nb"></span><span lang="en"></span></th><td></td><td></td><td><span lang="nb"></span><span lang="en"></span></td>`;
    tr.querySelector("th [lang=nb]").textContent = NAMES[k][0];
    tr.querySelector("th [lang=en]").textContent = NAMES[k][1];
    /* Norwegian writes 09.44, English 09:44. */
    [a, b].forEach((t, i) => {
      if (!t) { tr.children[i + 1].textContent = "–"; return; }
      for (const lang of ["nb", "en"]) {
        const span = document.createElement("span");
        span.lang = lang;
        span.textContent = lang === "nb" ? t.replace(":", ".") : t;
        tr.children[i + 1].append(span);
      }
    });
    tr.querySelector("td:last-child [lang=nb]").textContent = diff[0];
    tr.querySelector("td:last-child [lang=en]").textContent = diff[1];
    rows.appendChild(tr);
  }
  const d = new Date(start + 43200000);
  /* The day and its month stay on one line. */
  const dayMonth = (loc) => new Intl.DateTimeFormat(loc, { timeZone: "Europe/Oslo", day: "numeric", month: "long" }).format(d).replace(" ", "\u00a0");
  box.querySelector("[data-lc-date=nb]").textContent = dayMonth("nb-NO");
  box.querySelector("[data-lc-date=en]").textContent = dayMonth("en-GB");
  box.dataset.same = `${same}/${total}`;
  box.hidden = false;
}

if (box) run();
