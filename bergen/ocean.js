/* The fjord's waves: built the way film and games build an ocean, and sized
   by the real sea.

   The surface is a sum of many thousands of waves with random phases whose
   heights follow a measured spectrum, added up by an FFT on the graphics
   processor every frame (Tessendorf, "Simulating Ocean Water", 2001). Two
   square patches are summed: 61 m for the waves longer than 2 m, 7.9 m for
   the ripples down to 12 cm, the sizes chosen so their repeats never line
   up. This file decides what goes into them.

   The spectrum is JONSWAP, measured on the North Sea (Hasselmann et al.
   1973): for a wind speed U blowing over a fetch F of open water it gives
   the energy at each frequency, and with it how high and how long the waves
   are. Directions spread around the wind after Donelan, Hamilton and Hui
   (1985). Two numbers come from MET Norway: the wind (locationforecast) and
   the significant wave height from its wave model (oceanforecast), whose
   grid point lies 20 m from the camera. The wind sets the shape; the fetch
   is then the one at which the spectrum is as high as MET's waves, so the
   sea is as high as the forecast says and as long and steep as a sea that
   wind would raise. MET rounds the height to 0.1 m, so within that rounding
   the fetch measured on the map decides; a forecast higher than the wind
   could raise is the rest of an earlier sea, added as a second, longer
   system from MET's wave direction.

   What the patches cannot hold, ripples shorter than 12 cm, goes into the
   light instead (Bruneton, Neyret and Holzschuch 2010): their slopes are
   added as a spread to the sun's glitter, sized so that the surface's total
   mean square slope is what Cox and Munk (1954) measured from photographs of
   the sun's glitter: 0.003 + 0.00512 U. Whitecaps break where the surface
   folds, on the patch's crests, with the threshold set so that the share of
   water under foam is Monahan and O'Muircheartaigh's (1980) 3.84e-6 U^3.41. */

export const N = 128;          /* waves a side in each patch */
export const L0 = 61, L1 = 7.9; /* patch sizes, metres */
export const KSPLIT = Math.PI; /* the long patch holds k < pi (2 m), the short one the rest */
export const LOOP = 200;       /* seconds; frequencies are rounded to repeat on it */
const G = 9.81;
const CHI_FD = 1.72e4;         /* dimensionless fetch of a fully grown sea (Pierson-Moskowitz) */

/* JONSWAP for wind U (m/s) over fetch F (m): alpha and the peak frequency. */
export function jonswap(U, F) {
  const u = Math.max(U, 0.3);
  const chi = Math.min(Math.max(G * F / (u * u), 1e-3), CHI_FD);
  return { alpha: 0.076 * Math.pow(chi, -0.22), wp: 22 * (G / u) * Math.pow(chi, -1 / 3), chi };
}

/* The same formulas as SPECTRUM in shaders.js: the energy per square
   wavenumber at (kx, kz) for one wave system (alpha, peak, direction). */
function energy(kx, kz, alpha, wp, dir) {
  const k = Math.hypot(kx, kz);
  if (k < 1e-6 || alpha <= 0) return 0;
  const w = Math.sqrt(G * k);
  const s = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp));
  const S = alpha * G * G / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(3.3, r);
  let th = Math.atan2(kz, kx) - dir;
  th = ((th + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const x = w / wp;
  const b = x < 0.95 ? 2.61 * x ** 1.3 : x < 1.6 ? 2.28 * x ** -1.3 : 10 ** (-0.4 + 0.8393 * Math.exp(-0.567 * Math.log(x * x)));
  const c = Math.cosh(Math.min(b * th, 80));
  return S * b / (2 * Math.tanh(b * Math.PI)) / (c * c) * G / (2 * w) / k;
}

/* Sums over the two patches exactly as the GPU will hold them, for one
   system of waves: the height's variance (m0), the slopes' (resolved mean
   square slope), and the long patch's alone, which sets how often its
   crests fold. All three are in proportion to the system's alpha and add
   up across systems, so a sea state needs only one sum per system. A
   generator, yielding every 16 rows, so the page can spread a new sea
   state over frames (seaStateSteps). */
function* momentSteps(s) {
  let m0 = 0, mss = 0, mss0 = 0;
  for (let c = 0; c < 2; c++) {
    const L = c ? L1 : L0, dk = 2 * Math.PI / L, dk2 = dk * dk;
    for (let j = 0; j < N; j++) {
      const kz = (j < N / 2 ? j : j - N) * dk;
      for (let i = 0; i < N; i++) {
        const kx = (i < N / 2 ? i : i - N) * dk, k = Math.hypot(kx, kz);
        if ((c === 0) !== (k < KSPLIT) || k === 0) continue;
        const e = energy(kx, kz, s.alpha, s.wp, s.dir) * dk2;
        m0 += e; mss += e * k * k;
        if (!c) mss0 += e * k * k;
      }
      if ((j & 15) === 15) yield;
    }
  }
  return { m0, mss, mss0 };
}
const run = (g) => { let r; while (!(r = g.next()).done); return r.value; };
const scaled = (m, f) => ({ m0: m.m0 * f, mss: m.mss * f, mss0: m.mss0 * f });
export function moments(systems) {
  const ms = systems.map((s) => run(momentSteps(s)));
  return ms.reduce((a, b) => ({ m0: a.m0 + b.m0, mss: a.mss + b.mss, mss0: a.mss0 + b.mss0 }), { m0: 0, mss: 0, mss0: 0 });
}

/* Upwind from (x, z) on the grid until land: the fetch, metres. `from` is
   the grid azimuth the wind comes from (0 north, pi/2 east). */
export function fetchFrom(data, x, z, from) {
  const g = data.grid, H = data.heights;
  const dx = Math.sin(from), dz = -Math.cos(from);
  for (let d = 0; d < 40000; d += 10) {
    const c = Math.floor((x + dx * d + g.w * g.res / 2) / g.res), r = Math.floor((z + dz * d + g.h * g.res / 2) / g.res);
    if (c < 0 || r < 0 || c >= g.w || r >= g.h) return d;
    if (H[r * g.w + c] > g.sea + 0.5) return d;
  }
  return 40000;
}

/* Abramowitz and Stegun 26.2.23: the normal quantile, error under 4.5e-4. */
function quantile(p) {
  const q = Math.min(Math.max(p, 1e-12), 0.5), t = Math.sqrt(-2 * Math.log(q));
  const z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
  return p < 0.5 ? -z : z;
}

export const coxMunk = (U) => 0.003 + 0.00512 * U;
export const monahan = (U) => 3.84e-6 * Math.pow(Math.max(U, 0), 3.41);
/* The share of the surface breaking at any moment, as a part of Monahan's
   total, to start from; how long foam lasts; and how fast the threshold
   moves to hold the share measured on the GPU at Monahan's (FOAM_CTL_FS),
   per second and per unit of log error. tools/check_ocean.mjs measures it. */
export const FOAM_FRESH = 0.22, FOAM_TAU = 1.6, FOAM_GAIN = 0.05;
/* How fast foam spreads, per second: the share of a texel's foam that
   evens out with its neighbours'. Over a whitecap's few seconds that is a
   patch a couple of metres across. */
export const FOAM_SPREAD = 0.6;

/* The sea for a wind U (m/s) from grid azimuth `windFrom`, over fetch
   `fetch` (m, measured at the camera), and MET's wave height and direction
   (hs in m, or null when the forecast has none). Directions are angles in
   the grid's x-z plane, the way the waves travel. */
export function seaState(args) { return run(seaStateSteps(args)); }

export function* seaStateSteps({ U, windFrom, fetch, hs = null, waveFrom = null }) {
  const toDir = (from) => Math.atan2(-Math.cos(from + Math.PI), Math.sin(from + Math.PI));
  const dir = toDir(windFrom);
  const wind = (F) => { const j = jonswap(U, F); return { alpha: j.alpha, wp: j.wp, dir, chi: j.chi }; };

  const Ffd = CHI_FD * Math.max(U, 0.3) ** 2 / G;
  const own = 4 * Math.sqrt((yield* momentSteps(wind(fetch))).m0);
  const want = hs == null ? own : Math.min(Math.max(own, hs - 0.05, 0), hs + 0.05);

  /* Hs grows close to the square root of the fetch: one step there, then
     the energy scaled so the height is exactly the target. */
  let F = Math.min(Math.max(fetch * (want / Math.max(own, 1e-4)) ** 2, 10), Ffd);
  let sea = wind(F);
  let mW = yield* momentSteps(sea);
  const hW = 4 * Math.sqrt(mW.m0);
  let swell = null, m = mW;
  if (want > hW && F >= Ffd - 1) {
    /* More sea than this wind can raise: the rest is an older sea, as long
       as a fully grown one of that height, from MET's direction. */
    const hS = Math.sqrt(want * want - hW * hW);
    const Ueq = Math.sqrt(hS * G / 0.21);
    const j = jonswap(Ueq, CHI_FD * Ueq * Ueq / G);
    swell = { alpha: j.alpha, wp: j.wp, dir: waveFrom == null ? dir : toDir(waveFrom) };
    const mS = yield* momentSteps(swell);
    const f = (hS / (4 * Math.sqrt(mS.m0))) ** 2;
    swell.alpha *= f;
    m = { m0: mW.m0 + mS.m0 * f, mss: mW.mss + mS.mss * f, mss0: mW.mss0 + mS.mss0 * f };
  } else if (hW > 0) {
    const f = (want / hW) ** 2;
    sea.alpha *= f;
    m = scaled(mW, f);
  }
  const systems = swell ? [sea, swell] : [sea];

  /* Ripples shorter than the short patch holds, as a spread of slopes in
     the light: whatever Cox and Munk's total leaves over. */
  const tail = Math.max(0, coxMunk(U) - m.mss);
  /* Fresh foam where the long patch folds: J = 1 + div D is normal with a
     standard deviation of sqrt(mss0), so the threshold for a share w is a
     quantile. */
  /* No foam under 3.4 m/s, where Beaufort's scale has crests that "do not
     break"; the step from foam to none is a third of J's spread wide. */
  const w = monahan(U) * FOAM_FRESH;
  const sdJ = Math.sqrt(m.mss0);
  const foamThr = U >= 3.4 ? 1 + sdJ * quantile(w) : -1;

  return {
    U, fetch, F, hs, target: want, height: 4 * Math.sqrt(m.m0), mss: m.mss, tail, foamThr, foamBand: sdJ / 3, foamWant: monahan(U),
    windSea: sea, swell, systems,
  };
}

/* A sea state as the shaders read it: wind sea and the older sea, each
   (alpha, peak, direction, 0). */
export function uniforms(s) {
  const a = s.windSea, b = s.swell || { alpha: 0, wp: 1, dir: 0 };
  return { a: [a.alpha, a.wp, a.dir, 0], b: [b.alpha, b.wp, b.dir, 0], tail: s.tail, foamThr: s.foamThr, foamBand: s.foamBand, foamWant: s.foamWant, U: s.U };
}
