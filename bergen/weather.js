/* Live conditions in Bergen, read in the visitor's browser.

   MET Norway's locationforecast for the weather, NOAA SWPC's one-minute
   planetary K index for the aurora. Both send CORS headers, so no server is
   involved. MET asks clients to cache until the Expires header and to send no
   more than four decimals of position; both are honoured here, with the cache
   in localStorage so a visitor who opens three pages asks once.

   Everything degrades to "unknown": if a source fails, the field draws a
   plain overcast day, and the readout says the data is missing instead of
   inventing it. */

const LAT = 60.3913, LON = 5.3221;
const MET = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${LAT}&lon=${LON}`;
const KP = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";

function cached(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v && v.until > Date.now()) return v.data;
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
  return json(MET, "bergen.met.v1", 30 * 60000);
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
