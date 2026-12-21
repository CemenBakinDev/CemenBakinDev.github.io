/* Rain where it is.

   MET Norway's nowcast carries the weather radar's rain forward five minutes
   at a time, for almost two hours, on a grid of about a kilometre. The page
   asks it at eleven places the camera sees (PLACES), and between them the
   rain is a smooth guess: each place counts for the ground around it, less
   the farther off, over about the distance to the next place.

   The scene does not look at the map from above but along lines of sight,
   so the field is laid out as the camera sees it: direction across (AZ
   degrees to either side of where the camera points) and distance up, the
   distance's square root, so the near kilometres get most of the rows. From
   that the graphics processor sums the rain along every line once
   (RAIN_BAKE_FS), and every pixel after that reads the answer. */

const D2R = Math.PI / 180;

/* The table's reach: degrees to each side, metres out, and its size here. */
export const AZ = 60, FAR = 24000, W = 48, H = 48;

/* Where the radar is asked: degrees right of the camera's heading, metres
   out. The named ones are what the page can say it rains over. */
export const PLACES = [
  { az: 0, d: 0, name: ["fjorden", "the fjord"], on: ["på fjorden", "on the fjord"] },
  { az: 2.5, d: 2524, name: ["sentrum", "the centre"], on: ["i sentrum", "in the centre"] },
  { az: -21.5, d: 3255, name: ["Fløyen", "Fløyen"], on: ["på Fløyen", "on Fløyen"] },
  { az: 21, d: 3600 },
  { az: -9, d: 6363, name: ["Ulriken", "Ulriken"], on: ["på Ulriken", "on Ulriken"] },
  { az: 10, d: 6200 },
  { az: -26, d: 7200 },
  { az: 26, d: 7600 },
  { az: -14, d: 11000 },
  { az: 12, d: 11000 },
  { az: 0, d: 17000 },
];
export const CENTRE = 1;

/* The places in the world's metres and as latitude and longitude, four
   decimals, as MET asks. */
export function places(data) {
  const c = data.camera, tn = data.north * D2R;
  return PLACES.map((p) => {
    const a = (c.heading + p.az) * D2R;
    const x = c.x + Math.sin(a) * p.d, z = c.z - Math.cos(a) * p.d;
    /* The grid's axes are turned by `north` from true ones. */
    const e = Math.cos(tn) * x + Math.sin(tn) * z, n = Math.sin(tn) * x - Math.cos(tn) * z;
    const lat = data.centre.lat + n / 111412;
    const lon = data.centre.lon + e / (111320 * Math.cos(data.centre.lat * D2R));
    return { ...p, x, z, lat: +lat.toFixed(4), lon: +lon.toFixed(4) };
  });
}

/* How much each place counts in each cell of the table: a bell as wide as
   half the way to the nearest other place, the lot scaled to add up to one,
   so where every place has the same rain, so has the whole field. */
export function weights(pts, cam) {
  const n = pts.length;
  const s = pts.map((p, i) => 0.45 * Math.min(...pts.map((q, j) => (j === i ? Infinity : Math.hypot(p.x - q.x, p.z - q.z)))));
  const out = new Float32Array(W * H * n), e = new Float64Array(n);
  for (let r = 0; r < H; r++) {
    const d = FAR * ((r + 0.5) / H) ** 2;
    for (let c = 0; c < W; c++) {
      const a = (cam.heading + AZ * (2 * (c + 0.5) / W - 1)) * D2R;
      const x = cam.x + Math.sin(a) * d, z = cam.z - Math.cos(a) * d;
      let low = Infinity, sum = 0;
      for (let i = 0; i < n; i++) { e[i] = ((x - pts[i].x) ** 2 + (z - pts[i].z) ** 2) / (2 * s[i] * s[i]); low = Math.min(low, e[i]); }
      for (let i = 0; i < n; i++) sum += e[i] = Math.exp(low - e[i]);
      for (let i = 0; i < n; i++) out[(r * W + c) * n + i] = e[i] / sum;
    }
  }
  return out;
}

/* Each place's rain, mm/h, at `ms`, straight between the nowcast's five
   minute steps, or null when it does not reach there. */
export function ratesAt(now, ms, out) {
  if (!now) return null;
  const k = (ms - now.from) / now.step, last = now.rates[0].length - 1;
  /* It is made a few minutes before its first step and shown until a new
     one comes: let it stand for one more step at each end. */
  if (k < -2 || k > last + 1) return null;
  const a = Math.min(last, Math.max(0, Math.floor(k))), b = Math.min(last, a + 1), f = Math.min(1, Math.max(0, k - a));
  for (let i = 0; i < out.length; i++) out[i] = now.rates[i][a] * (1 - f) + now.rates[i][b] * f;
  return out;
}

/* The table itself from the places' rain. */
export function field(w, rates, out) {
  const n = rates.length;
  for (let k = 0, o = 0; k < out.length; k++) {
    let v = 0;
    for (let i = 0; i < n; i++) v += w[o++] * rates[i];
    out[k] = v;
  }
  return out;
}

/* The rain, mm/h, `az` degrees right of the heading and `d` metres out. */
export function rainAt(table, az, d) {
  const c = Math.min(W - 1, Math.max(0, Math.floor((az / AZ + 1) / 2 * W)));
  const r = Math.min(H - 1, Math.floor(Math.sqrt(d / FAR) * H));
  return table[r * W + c];
}

/* How much of what stands there comes through the rain on the way, 0 to 1:
   the shader's sum (RAIN_BAKE_FS) without its noise. `k` is what a
   kilometre of 1 mm/h hides. */
export function through(table, az, d, k) {
  let sum = 0;
  for (let i = 0; i < 24; i++) sum += Math.pow(rainAt(table, az, d * (i + 0.5) / 24), 0.63) * d / 24000;
  return Math.exp(-sum * k);
}

/* From here up it is rain; the rest is a trace no one would name. */
export const WET = 0.1;

/* What the page says of it: how much falls over the centre, and whether it
   rains over all the named places, all but one (`dry`) or some (`names`);
   and whether the sky is part shower, part not (`broken`). */
export function over(rates) {
  const named = PLACES.map((p, i) => i).filter((i) => PLACES[i].name);
  const wet = named.filter((i) => rates[i] >= WET), left = named.filter((i) => rates[i] < WET);
  return {
    centre: rates[CENTRE],
    all: !left.length,
    dry: left.length === 1 ? PLACES[left[0]].on : null,
    names: left.length > 1 ? wet.map((i) => PLACES[i].name) : [],
    broken: rates.some((r) => r >= WET) && rates.some((r) => r < WET),
  };
}
