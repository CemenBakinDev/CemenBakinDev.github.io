/* Live conditions in Bergen, read in the visitor's browser.

   MET Norway's locationforecast for the weather, its nowcast for where it
   rains and its oceanforecast for the waves, NOAA SWPC's one-minute planetary
   K index for the aurora. All of them send CORS headers, so no server is
   involved. MET asks clients to
   cache until the Expires header and to send no more than four decimals of
   position; both are honoured here, with the cache in localStorage so a
   visitor who opens three pages asks once.

   Everything degrades to "unknown": if a source fails, the field draws a
   plain overcast day, and the readout says the data is missing instead of
   inventing it. The one exception is the forecast without a network: the
   last one this browser saw is used, and dated. */

const LAT = 60.3913, LON = 5.3221;
const MET = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${LAT}&lon=${LON}`;
const KP = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";
/* MET's wave model for the camera's own patch of Byfjorden: its grid point
   is at 60.4082 N 5.2901 E, 20 m from where the camera stands. */
const SEA = "https://api.met.no/weatherapi/oceanforecast/2.0/complete?lat=60.4082&lon=5.2901";

function cached(key, old) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v && (old || v.until > Date.now())) return v.data;
  } catch (e) { /* storage blocked or malformed */ }
  return null;
}

function keep(key, data, until) {
  try { localStorage.setItem(key, JSON.stringify({ data, until })); } catch (e) { /* private mode */ }
}

async function json(url, key, fallbackTtl) {
  const hit = cached(key);
  if (hit) return hit;
  const r = await fetch(url, { mode: "cors", credentials: "omit" });
  if (!r.ok) throw new Error(url + " " + r.status);
  const data = await r.json();
  const exp = Date.parse(r.headers.get("Expires") || "");
  keep(key, data, Number.isFinite(exp) && exp > Date.now() ? exp : Date.now() + fallbackTtl);
  return data;
}

/* The forecast step nearest to `ms`, reduced to what the scene uses. */
export function conditionsAt(forecast, ms) {
  const series = forecast?.properties?.timeseries;
  if (!series?.length) return null;
  let best = series[0], bd = Infinity;
  for (const s of series) {
    const d = Math.abs(Date.parse(s.time) - ms);
    if (d < bd) { bd = d; best = s; }
  }
  if (bd > 3 * 3600000) return null;
  const i = best.data.instant.details;
  const n1 = best.data.next_1_hours;
  return {
    time: best.time,
    temperature: i.air_temperature,
    cloud: (i.cloud_area_fraction ?? 70) / 100,
    cloudLow: (i.cloud_area_fraction_low ?? 0) / 100,
    fog: (i.fog_area_fraction ?? 0) / 100,
    humidity: (i.relative_humidity ?? 80) / 100,
    windFrom: i.wind_from_direction ?? 200,
    wind: i.wind_speed ?? 4,
    rain: n1?.details?.precipitation_amount ?? 0,
    symbol: n1?.summary?.symbol_code ?? null,
    updated: forecast.properties.meta?.updated_at ?? null,
  };
}

export async function weather() {
  try {
    return await json(MET, "bergen.met.v1", 30 * 60000);
  } catch (e) {
    /* No answer (offline, on a plane): the last forecast this browser saw
       still covers the coming days. It is used, marked, and the readout
       says when MET made it. */
    const last = cached("bergen.met.v1", true);
    if (last) return { ...last, offline: true };
    throw e;
  }
}

/* The sea: the wave forecast's step nearest to `ms`, as the scene uses it.
   MET rounds the height to 0.1 m. */
export function seaAt(forecast, ms) {
  const series = forecast?.properties?.timeseries;
  if (!series?.length) return null;
  let best = series[0], bd = Infinity;
  for (const s of series) {
    const d = Math.abs(Date.parse(s.time) - ms);
    if (d < bd) { bd = d; best = s; }
  }
  if (bd > 3 * 3600000) return null;
  const i = best.data.instant.details;
  if (i.sea_surface_wave_height == null) return null;
  return { time: best.time, height: i.sea_surface_wave_height, from: i.sea_surface_wave_from_direction ?? null };
}

export async function sea() {
  try {
    return await json(SEA, "bergen.sea.v1", 30 * 60000);
  } catch (e) {
    const last = cached("bergen.sea.v1", true);
    if (last) return { ...last, offline: true };
    throw e;
  }
}

/* The radar's rain, carried forward (rain.js says why and where): one small
   request a place, 0.5 KB each, three at a time, since MET asks an
   application to stay under twenty a second. Kept together under one key, as
   { from, step, rates[place][k] mm/h, symbol }, until the first of them
   expires. All or nothing: a field with a hole in it is a dry spot nobody
   measured. */
const NOW = "https://api.met.no/weatherapi/nowcast/2.0/complete";
export function nowcastFrom(answers) {
  const steps = answers.map((a) => {
    if (a?.properties?.meta?.radar_coverage !== "ok") throw new Error("nowcast: no radar");
    const t = a.properties.timeseries.map((s) => [Date.parse(s.time), s.data.instant.details.precipitation_rate]);
    if (t.length < 2 || t.some(([ms, r]) => !Number.isFinite(ms) || !Number.isFinite(r))) throw new Error("nowcast: malformed");
    return t;
  });
  /* Two answers may be a run apart: keep the steps they all have. */
  const from = Math.max(...steps.map((t) => t[0][0])), step = steps[0][1][0] - steps[0][0][0];
  const rates = steps.map((t) => t.filter(([ms]) => ms >= from).map(([, r]) => r));
  const n = Math.min(...rates.map((r) => r.length));
  if (n < 2) throw new Error("nowcast: too short");
  return { from, step, rates: rates.map((r) => r.slice(0, n)) };
}

export async function nowcast(points) {
  const key = "bergen.nowcast.v1", hit = cached(key);
  if (hit) return hit;
  const answers = new Array(points.length);
  let next = 0, until = Infinity;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < points.length) {
      const i = next++, p = points[i];
      const r = await fetch(`${NOW}?lat=${p.lat}&lon=${p.lon}`, { mode: "cors", credentials: "omit" });
      if (!r.ok) throw new Error("nowcast " + r.status);
      const exp = Date.parse(r.headers.get("Expires") || "");
      until = Math.min(until, Number.isFinite(exp) ? exp : 0);
      answers[i] = await r.json();
    }
  }));
  const data = nowcastFrom(answers);
  keep(key, data, Math.max(until, Date.now() + 3 * 60000));
  return data;
}

export async function kp() {
  const rows = await json(KP, "bergen.kp.v1", 10 * 60000);
  const last = rows[rows.length - 1];
  return { kp: last.estimated_kp ?? last.kp_index, time: last.time_tag };
}

/* The forecast for a summit at its own height. MET's altitude parameter
   corrects the temperature for height and nothing else (the wind is the
   model's for that spot, whatever the height), so only the temperature is
   used from it. Fetched when someone asks, cached until Expires. */
export async function summit(name, lat, lon, ele) {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&altitude=${Math.round(ele)}`;
  return json(url, "bergen.met.summit." + name, 30 * 60000);
}

/* NOAA's OVATION model: the chance of aurora overhead on a 1 degree grid of
   the whole earth, for half an hour ahead. 155 KB compressed, so it is only
   asked for when it can show (dark, Kp 3 or more, not overcast), and only
   what Bergen's sky makes of it is kept. */
const OVATION = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";
export const AURORA_AZ = 64, AURORA_EL = 32;

export async function auroraSky(lat, lon) {
  const hit = cached("bergen.aurora.v1");
  if (hit) return { time: hit.time, prof: new Float32Array(hit.prof) };
  const r = await fetch(OVATION, { mode: "cors", credentials: "omit" });
  if (!r.ok) throw new Error("ovation " + r.status);
  const d = await r.json();
  const prof = skyProfile(d.coordinates, lat, lon);
  keep("bergen.aurora.v1", { time: d["Forecast Time"], prof: Array.from(prof, (v) => Math.round(v * 1e4) / 1e4) },
       Date.now() + 10 * 60000);
  return { time: d["Forecast Time"], prof };
}

/* From a grid of overhead chances to what an observer at lat, lon sees:
   for each direction (64 azimuths from true north, 32 elevations from the
   horizon to the zenith) the sum, along the line of sight, of the aurora it
   passes through. The light comes from 100 to 300 km up: oxygen's green
   below about 180 km, its red above, the two channels of the result. */
export function skyProfile(coords, lat, lon) {
  const P = new Float32Array(360 * 181);
  for (const [lo, la, v] of coords) P[(((lo % 360) + 360) % 360) * 181 + la + 90] = v;
  const at = (la, lo) => {
    lo = ((lo % 360) + 360) % 360;
    const x0 = Math.floor(lo), y0 = Math.max(0, Math.min(179, Math.floor(la + 90)));
    const fx = lo - x0, fy = Math.max(0, Math.min(1, la + 90 - y0)), x1 = (x0 + 1) % 360;
    return (P[x0 * 181 + y0] * (1 - fx) + P[x1 * 181 + y0] * fx) * (1 - fy)
         + (P[x0 * 181 + y0 + 1] * (1 - fx) + P[x1 * 181 + y0 + 1] * fx) * fy;
  };
  const D = Math.PI / 180, R = 6371, STEP = 0.125;
  const out = new Float32Array(AURORA_AZ * AURORA_EL * 2);
  const f1 = lat * D, l1 = lon * D;
  const elev = (dl, h) => Math.atan2(Math.cos(dl) - R / (R + h), Math.sin(dl)) / D;
  for (let a = 0; a < AURORA_AZ; a++) {
    const th = (a + 0.5) / AURORA_AZ * 2 * Math.PI;
    for (let k = 0; k <= 120; k++) {
      const dl = k * STEP * D;
      const f2 = Math.asin(Math.sin(f1) * Math.cos(dl) + Math.cos(f1) * Math.sin(dl) * Math.cos(th));
      const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(dl) * Math.cos(f1), Math.cos(dl) - Math.sin(f1) * Math.sin(f2));
      /* NOAA draws its "view line" near 10 %; below that, nothing a
         camera would show. */
      const p = at(f2 / D, l2 / D) / 100 - 0.1;
      if (p <= 0) continue;
      const w = STEP * D * R;   /* the ground cell's width, km */
      [[100, 180, 0], [180, 300, 1]].forEach(([h0, h1, ch]) => {
        const e0 = Math.max(0, elev(dl, h0)), e1 = Math.min(90, elev(dl, h1));
        for (let e = Math.floor(e0 / 90 * AURORA_EL); e <= Math.min(AURORA_EL - 1, Math.floor(e1 / 90 * AURORA_EL)); e++) {
          const ec = (e + 0.5) / AURORA_EL * 90;
          if (ec < e0 || ec > e1) continue;
          out[(e * AURORA_AZ + a) * 2 + ch] += p * w * Math.min(6, 1 / Math.cos(ec * D)) / 100;
        }
      });
    }
  }
  return out;
}

/* An imagined Kp 9 storm, for the "nordlys" key: the oval drawn by hand as
   a ring around the geomagnetic pole (80.8 N, 72.7 W), brightest at 58
   degrees magnetic latitude so that it stands over Bergen. Not data; the
   readout says so while it is on. */
export function stormOval() {
  const D = Math.PI / 180, pl = 80.8 * D, pn = -72.7 * D, out = [];
  for (let lo = 0; lo < 360; lo++)
    for (let la = -90; la <= 90; la++) {
      const m = Math.asin(Math.sin(la * D) * Math.sin(pl) + Math.cos(la * D) * Math.cos(pl) * Math.cos(lo * D - pn)) / D;
      out.push([lo, la, Math.round(95 * Math.exp(-(((m - 58) / 4.5) ** 2)))]);
    }
  return out;
}
