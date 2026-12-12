/* The sky over Bergen, computed.

   Positions of the sun, the moon and the stars for an observer at a given
   latitude and longitude at a given instant. Pure functions, no DOM, so the
   same file runs under node for the accuracy checks in tools/check_astro.mjs,
   which compares it against MET Norway's published sunrise and moonrise and
   against an independent ephemeris.

   Sources: the sun is the NOAA solar calculator's algorithm (Meeus, ch. 25,
   low accuracy); the moon is Meeus ch. 47 with the 30 largest periodic terms
   in longitude and distance and 20 in latitude; sidereal time is IAU 1982;
   precession of the star catalogue is the IAU 1976 rotation; the planets
   are JPL's Keplerian elements for approximate positions (Standish, table 1,
   valid 1800 to 2050) with their brightness from Mallama and Hilton (2018).
   All angles in degrees unless a name says otherwise. */

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const sin = (d) => Math.sin(d * D2R);
const cos = (d) => Math.cos(d * D2R);
const mod = (a, b) => ((a % b) + b) % b;

export function julian(ms) {
  return ms / 86400000 + 2440587.5;
}

/* Terrestrial time runs ahead of UTC by about 69 s in 2026. It matters for the
   moon, which moves its own diameter in an hour: 69 s is 0.01 degrees. */
const DT = 69.2 / 86400;

function centuries(jd) {
  return (jd + DT - 2451545.0) / 36525;
}

function obliquity(T) {
  const e0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  return e0 + 0.00256 * cos(125.04 - 1934.136 * T);
}

function eclToEq(lambda, beta, eps) {
  const ra = Math.atan2(sin(lambda) * cos(eps) - Math.tan(beta * D2R) * sin(eps), cos(lambda)) * R2D;
  const dec = Math.asin(sin(beta) * cos(eps) + cos(beta) * sin(eps) * sin(lambda)) * R2D;
  return { ra: mod(ra, 360), dec };
}

export function sunEquatorial(jd) {
  const T = centuries(jd);
  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T))
          + sin(2 * M) * (0.019993 - 0.000101 * T)
          + sin(3 * M) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * sin(omega);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const v = M + C;
  const dist = (1.000001018 * (1 - e * e)) / (1 + e * cos(v)); /* AU */
  return { ...eclToEq(lambda, 0, obliquity(T)), dist, lambda };
}

/* Meeus table 47.A: multiples of D, M, M', F and the coefficients of the sine
   of longitude (1e-6 deg) and the cosine of distance (1e-3 km). The 30 largest
   terms carry the position to about 0.02 deg. */
const MOON_LR = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111],
  [2, 0, 0, 0, 658314, -2955968], [0, 0, 2, 0, 213618, -569925],
  [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138],
  [2, 0, 1, 0, 53322, -170733], [2, -1, 0, 0, 45758, -204586],
  [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321],
  [0, 0, 1, 2, -12528, 0], [0, 0, 1, -2, 10980, 79661],
  [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208],
  [2, 1, 0, 0, -6766, 30824], [1, 0, -1, 0, -5163, -8379],
  [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650],
  [2, 0, -3, 0, 3665, 14403], [0, 1, -2, 0, -2689, -7003],
  [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056],
];

/* Meeus table 47.B: the 20 largest terms in latitude (1e-6 deg). */
const MOON_B = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693],
  [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271],
  [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266],
  [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463],
  [2, -1, 0, 1, 2211], [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870],
  [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
];

export function moonEquatorial(jd) {
  const T = centuries(jd);
  const Lp = mod(218.3164477 + T * (481267.88123421 + T * (-0.0015786 + T / 538841)), 360);
  const D = mod(297.8501921 + T * (445267.1114034 + T * (-0.0018819 + T / 545868)), 360);
  const M = mod(357.5291092 + T * (35999.0502909 - 0.0001536 * T), 360);
  const Mp = mod(134.9633964 + T * (477198.8675055 + T * (0.0087414 + T / 69699)), 360);
  const F = mod(93.272095 + T * (483202.0175233 + T * (-0.0036539 - T / 3526000)), 360);
  const A1 = 119.75 + 131.849 * T;
  const A2 = 53.09 + 479264.29 * T;
  const A3 = 313.45 + 481266.484 * T;
  const E = 1 - T * (0.002516 + 0.0000074 * T);

  let sl = 0, sr = 0, sb = 0;
  for (const [d, m, mp, f, l, r] of MOON_LR) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const e = Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1;
    sl += l * e * sin(arg);
    sr += r * e * cos(arg);
  }
  for (const [d, m, mp, f, b] of MOON_B) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const e = Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1;
    sb += b * e * sin(arg);
  }
  sl += 3958 * sin(A1) + 1962 * sin(Lp - F) + 318 * sin(A2);
  sb += -2235 * sin(Lp) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F)
      + 127 * sin(Lp - Mp) - 115 * sin(Lp + Mp);

  /* Nutation in longitude, two terms: enough at this accuracy. */
  const omega = 125.04452 - 1934.136261 * T;
  const dpsi = (-17.2 * sin(omega) - 1.32 * sin(2 * (280.4665 + 36000.7698 * T))) / 3600;

  const lambda = Lp + sl / 1e6 + dpsi;
  const beta = sb / 1e6;
  const dist = 385000.56 + sr / 1000; /* km, centre to centre */
  return { ...eclToEq(lambda, beta, obliquity(T)), dist };
}

/* Greenwich mean sidereal time, degrees. */
export function gmst(jd) {
  const T = (jd - 2451545.0) / 36525;
  return mod(280.46061837 + 360.98564736629 * (jd - 2451545.0)
    + T * T * (0.000387933 - T / 38710000), 360);
}

/* Equatorial to horizontal for an observer. Returns geometric altitude and
   azimuth (from north, clockwise). */
export function toHorizontal(ra, dec, lat, lon, jd) {
  const H = gmst(jd) + lon - ra;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H)) * R2D;
  const az = mod(Math.atan2(sin(H), cos(H) * sin(lat) - Math.tan(dec * D2R) * cos(lat)) * R2D + 180, 360);
  return { alt, az };
}

/* Atmospheric refraction, Saemundsson's formula, for 10 C and 1010 hPa. */
export function refraction(alt) {
  if (alt < -1.9) return 0;
  return 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * D2R) / 60;
}

export function sun(ms, lat, lon) {
  const jd = julian(ms);
  const eq = sunEquatorial(jd);
  const h = toHorizontal(eq.ra, eq.dec, lat, lon, jd);
  return { ...h, apparent: h.alt + refraction(h.alt), ra: eq.ra, dec: eq.dec, dist: eq.dist };
}

export function moon(ms, lat, lon) {
  const jd = julian(ms);
  const eq = moonEquatorial(jd);
  const h = toHorizontal(eq.ra, eq.dec, lat, lon, jd);
  /* Topocentric correction: from the surface the moon sits lower than from the
     centre of the earth, by up to a degree at the horizon. */
  const par = Math.asin(6378.14 / eq.dist) * R2D;
  const alt = h.alt - par * cos(h.alt);
  const s = sunEquatorial(jd);
  const elong = Math.acos(sin(s.dec) * sin(eq.dec) + cos(s.dec) * cos(eq.dec) * cos(s.ra - eq.ra)) * R2D;
  const i = Math.atan2(s.dist * 149597870.7 * sin(elong), eq.dist - s.dist * 149597870.7 * cos(elong)) * R2D;
  const fraction = (1 + cos(i)) / 2;
  /* Age as MET Norway gives it: the angle the moon has moved past the sun in
     ecliptic longitude, 0 new, 180 full. */
  const phase = mod(moonLongitude(jd) - s.lambda, 360);
  return { alt, az: h.az, apparent: alt + refraction(alt), ra: eq.ra, dec: eq.dec,
           dist: eq.dist, fraction, phase };
}

function moonLongitude(jd) {
  const eq = moonEquatorial(jd);
  const T = centuries(jd);
  const eps = obliquity(T);
  /* Back from equatorial to ecliptic longitude. */
  return mod(Math.atan2(sin(eq.ra) * cos(eps) + Math.tan(eq.dec * D2R) * sin(eps), cos(eq.ra)) * R2D, 360);
}

/* IAU 1976 precession, J2000 to date, as a 3x3 row-major matrix acting on
   equatorial unit vectors. */
export function precession(jd) {
  const T = (jd - 2451545.0) / 36525;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) / 3600;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) / 3600;
  const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) / 3600;
  const cz = cos(zeta), sz = sin(zeta), cZ = cos(z), sZ = sin(z), ct = cos(th), st = sin(th);
  return [
    cz * ct * cZ - sz * sZ, -sz * ct * cZ - cz * sZ, -st * cZ,
    cz * ct * sZ + sz * cZ, -sz * ct * sZ + cz * cZ, -st * sZ,
    cz * st, -sz * st, ct,
  ];
}

/* The matrix that takes a J2000 equatorial unit vector to the observer's
   east-north-up frame at this instant. Used for the star field. */
export function starMatrix(ms, lat, lon) {
  const jd = julian(ms);
  const P = precession(jd);
  const lst = gmst(jd) + lon;
  const c = cos(lst), s = sin(lst);
  /* Rotate by -LST about the pole: x toward the meridian. */
  const R = [c, s, 0, -s, c, 0, 0, 0, 1];
  /* Equatorial (meridian-aligned) to ENU. */
  const sl = sin(lat), cl = cos(lat);
  const Q = [0, 1, 0, -sl, 0, cl, cl, 0, sl];
  return mul3(Q, mul3(R, P));
}

/* J2000 equatorial to galactic, for placing the Milky Way. */
export const GALACTIC = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];

export function mul3(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

export function transpose3(m) {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/* Find the next time after `from` at which f(ms) crosses `level` going up
   (rise) or down (set), scanning in 10-minute steps and bisecting. */
export function crossing(f, level, from, rising, hours = 26) {
  const step = 600000;
  let t0 = from, v0 = f(t0) - level;
  for (let t = from + step; t <= from + hours * 3600000; t += step) {
    const v = f(t) - level;
    if (rising ? v0 < 0 && v >= 0 : v0 > 0 && v <= 0) {
      let a = t - step, b = t;
      for (let k = 0; k < 30; k++) {
        const m = (a + b) / 2, vm = f(m) - level;
        if (rising ? vm < 0 : vm > 0) a = m; else b = m;
      }
      return (a + b) / 2;
    }
    t0 = t; v0 = v;
  }
  return null;
}

/* ------------------------------------------------------------ planets */

/* JPL, "Keplerian Elements for Approximate Positions of the Major Planets",
   table 1: a (au), e, I, L, longitude of perihelion, longitude of the node,
   each with its rate per Julian century, J2000 ecliptic and equinox. */
const ELEMENTS = {
  Mercury: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593,
            0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  Venus:   [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255,
            0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
  Earth:   [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0,
            0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
  Mars:    [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891,
            0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  Jupiter: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909,
            -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  Saturn:  [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448,
            -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
};

/* Heliocentric position in au, J2000 ecliptic, T in centuries of TT. */
function helio(name, T) {
  const k = ELEMENTS[name];
  const a = k[0] + k[6] * T, e = k[1] + k[7] * T, I = k[2] + k[8] * T;
  const L = k[3] + k[9] * T, peri = k[4] + k[10] * T, node = k[5] + k[11] * T;
  const w = peri - node;
  const M = mod(L - peri + 180, 360) - 180;
  let E = M + R2D * e * sin(M);
  for (let i = 0; i < 8; i++) E -= (E - R2D * e * sin(E) - M) / (1 - e * cos(E));
  const xp = a * (cos(E) - e), yp = a * Math.sqrt(1 - e * e) * sin(E);
  const cw = cos(w), sw = sin(w), cn = cos(node), sn = sin(node), ci = cos(I), si = sin(I);
  return [
    (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
    (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
    sw * si * xp + cw * si * yp,
  ];
}

/* Ecliptic J2000 to equatorial J2000. */
const EPS0 = 23.43928;
const eqJ2000 = ([x, y, z]) => [x, y * cos(EPS0) - z * sin(EPS0), y * sin(EPS0) + z * cos(EPS0)];

/* Saturn's ring pole, J2000 RA 40.589, Dec 83.537 (IAU). */
const RING = [cos(83.537) * cos(40.589), cos(83.537) * sin(40.589), sin(83.537)];

/* V magnitude from distance to the sun r, to the earth d (au), and the
   phase angle i (sun, planet, earth), Mallama and Hilton 2018. */
function magnitude(name, r, d, i, ringTilt) {
  const m5 = 5 * Math.log10(r * d);
  switch (name) {
    case "Mercury": return -0.613 + m5 + i * (6.3280e-2 + i * (-1.6336e-3 + i * (3.3644e-5 + i * (-3.4265e-7 + i * (1.6893e-9 - i * 3.0334e-12)))));
    case "Venus": return i < 163.7
      ? -4.384 + m5 + i * (-1.044e-3 + i * (3.687e-4 + i * (-2.814e-6 + i * 8.938e-9)))
      : 236.05828 + m5 - 2.81914 * i + 8.39034e-3 * i * i;
    case "Mars": return -1.601 + m5 + 2.267e-2 * i - 1.302e-4 * i * i;
    case "Jupiter": return -9.395 + m5 + 3.7e-4 * i + 6.16e-4 * i * i;
    case "Saturn": {
      const sb = Math.abs(Math.sin(ringTilt * D2R));
      return -8.914 + m5 - 1.825 * sb + 0.026 * i - 0.378 * sb * Math.exp(-2.25 * i);
    }
  }
  return 99;
}

/* Colour index B-V of each, for the same colour the stars get. */
const BV = { Mercury: 0.93, Venus: 0.82, Mars: 1.36, Jupiter: 0.83, Saturn: 1.04 };

/* The five bright planets as seen from the earth at ms: a J2000 equatorial
   unit vector (the frame the star catalogue is in, so the star matrix takes
   it to the sky), distance in au, V magnitude, B-V. Corrected for light
   time; aberration and nutation (20 arcseconds each) are not applied. */
export function planets(ms) {
  const T = centuries(julian(ms));
  const earth = helio("Earth", T);
  const out = [];
  for (const name of ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"]) {
    let p = helio(name, T), g, d;
    for (let k = 0; k < 2; k++) {
      g = [p[0] - earth[0], p[1] - earth[1], p[2] - earth[2]];
      d = Math.hypot(g[0], g[1], g[2]);
      p = helio(name, T - d * 0.0057755183 / 36525);
    }
    g = [p[0] - earth[0], p[1] - earth[1], p[2] - earth[2]];
    d = Math.hypot(g[0], g[1], g[2]);
    const r = Math.hypot(p[0], p[1], p[2]), R = Math.hypot(earth[0], earth[1], earth[2]);
    const i = Math.acos(Math.max(-1, Math.min(1, (r * r + d * d - R * R) / (2 * r * d)))) * R2D;
    const dir = eqJ2000(g).map((v) => v / d);
    const tilt = name === "Saturn" ? Math.asin(-(RING[0] * dir[0] + RING[1] * dir[1] + RING[2] * dir[2])) * R2D : 0;
    out.push({ name, dir, dist: d, r, phase: i, mag: magnitude(name, r, d, i, tilt), bv: BV[name], ringTilt: tilt });
  }
  return out;
}
