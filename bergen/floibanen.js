/* Fløibanen on its timetable.

   The funicular's two cars hang on one cable: when one leaves the bottom the
   other leaves the top, they pass in the loop halfway, and when either stops
   at a station both stop. So one number says where both are: how far up the
   line the one going up has come.

   The timetable is Fløyen's own (floyen.no/floibanen/apningstider, read
   13 December 2026): from 07:30 on weekdays and 08:00 at weekends and on
   public holidays, until the last departure at midnight; on the hour and the
   half hour before 10:00 and after 19:00, and those stop at the stations on
   the way. Between 10:00 and 19:00 Fløyen says every 10 to 15 minutes, and
   its departure board read 10:00, 10:15 direct, 10:30: so here every quarter
   hour, the ones on the hour and the half hour stopping, the others going
   straight through. From 15 June to 31 August, between 09:00 and 15:00, only
   the ones on the hour stop. The extra trips run when the queue is long are
   in no timetable, so not here either.

   The speed, 4 m/s, and the six minutes of a trip that stops are Fløyen's
   too (floyen.no/floibanen/historie). Starting and stopping at 0.5 m/s² is
   assumed; the time standing at each stop is then whatever makes a stopping
   trip six minutes. Which car goes up is not published: here they take
   turns, counted from the first trip of 2026 with Rødhette going up. */

import { local } from "./calendar.js?v=49";

const V = 4.0, ACC = 0.5, STOPPING = 360;
/* Lit from a few minutes before the first trip until just after the last. */
const LIGHTS_BEFORE = 10 / 60, LIGHTS_AFTER = 5 / 60;

/* Norway's public holidays in year y, as "m-d": the fixed ones and those
   that hang on Easter (Meeus/Jones/Butcher for its date). */
const holidayCache = new Map();
function holidays(y) {
  let s = holidayCache.get(y);
  if (s) return s;
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const em = Math.floor((h + l - 7 * m + 114) / 31), ed = (h + l - 7 * m + 114) % 31 + 1;
  const easter = Date.UTC(y, em - 1, ed);
  const rel = (n) => { const t = new Date(easter + n * 864e5); return `${t.getUTCMonth() + 1}-${t.getUTCDate()}`; };
  s = new Set(["1-1", "5-1", "5-17", "12-25", "12-26", rel(-3), rel(-2), rel(0), rel(1), rel(39), rel(49), rel(50)]);
  holidayCache.set(y, s);
  return s;
}

/* A day by its number since 1970 (UTC midnight of the Bergen date). */
const dayNo = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 864e5);
function dateOf(n) { const t = new Date(n * 864e5); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
function quiet(n) {
  const [y, m, d] = dateOf(n), wd = new Date(n * 864e5).getUTCDay();
  return wd === 0 || wd === 6 || holidays(y).has(`${m}-${d}`);
}

/* The departures of day n: [hour, stops on the way]. */
const daysCache = new Map();
function departures(n) {
  let list = daysCache.get(n);
  if (list) return list;
  const [, m, d] = dateOf(n);
  const summer = (m === 6 && d >= 15) || m === 7 || m === 8;
  list = [];
  const add = (t) => {
    const onHour = Math.abs(t - Math.round(t)) < 1e-9;
    const half = Math.abs(t * 2 - Math.round(t * 2)) < 1e-9;
    const stops = half && (!summer || t < 9 || t >= 15 || onHour);
    list.push([t, stops]);
  };
  for (let t = quiet(n) ? 8 : 7.5; t < 10; t += 0.5) add(t);
  for (let t = 10; t < 19; t += 0.25) add(t);
  for (let t = 19; t <= 24; t += 0.5) add(t);
  if (daysCache.size > 64) daysCache.clear();
  daysCache.set(n, list);
  return list;
}

/* Whether Rødhette goes up on the first trip of day n: the cars swap ends
   every trip, so it flips with every day that has an odd number of trips. */
const EPOCH = dayNo(2026, 1, 1);
const parityCache = new Map();
function firstUp(n) {
  if (parityCache.has(n)) return parityCache.get(n);
  let p = 0;
  if (n >= EPOCH) for (let k = EPOCH; k < n; k++) p ^= departures(k).length & 1;
  else for (let k = n; k < EPOCH; k++) p ^= departures(k).length & 1;
  if (parityCache.size > 64) parityCache.clear();
  parityCache.set(n, p);
  return p;          /* 0: Rødhette goes up first */
}

/* Distance covered t seconds into a run of length d from rest to rest. */
function runTime(d) { return d >= V * V / ACC ? d / V + V / ACC : 2 * Math.sqrt(d / ACC); }
function runAt(d, t) {
  const T = runTime(d);
  if (t <= 0) return 0;
  if (t >= T) return d;
  const ta = d >= V * V / ACC ? V / ACC : T / 2;
  if (t < ta) return ACC * t * t / 2;
  if (t > T - ta) return d - ACC * (T - t) * (T - t) / 2;
  return ACC * ta * ta / 2 + V * (t - ta);
}

/* The line, from floibanen.json (tools/bake_floibanen.py). */
export function line(json) {
  const L = (json.cars[0].length + json.cars[1].length) / 2;
  /* Where the one going up stops on a trip that stops: at each station on
     the lower half, and wherever it is when the other is at one on the
     upper half. Each station is paired with the stop the other car makes at
     the same moment, and the pair's two shares, which the map puts a few
     metres apart, averaged. */
  const ats = json.stops.map((s) => s.at).filter((a) => a > 0.01 && a < 0.99);
  const low = [];
  for (const a of ats) {
    if (a >= 0.5) continue;
    const mate = ats.reduce((best, b) => (Math.abs(1 - b - a) < Math.abs(1 - best - a) ? b : best), 1);
    low.push((a + 1 - mate) / 2);
  }
  const halts = [...low, ...low.map((a) => 1 - a)].sort((a, b) => a - b).map((a) => a * L);
  const legs = (marks) => {
    const out = [];
    let prev = 0;
    for (const x of [...marks, L]) { out.push(x - prev); prev = x; }
    return out;
  };
  const stopLegs = legs(halts), directLegs = legs([]);
  const moving = stopLegs.reduce((s, d) => s + runTime(d), 0);
  const dwell = (STOPPING - moving) / halts.length;
  return {
    json, L, halts, dwell,
    direct: runTime(L),
    stopping: STOPPING,
    stopLegs, directLegs,
  };
}

/* How far the one going up has come, t seconds after leaving. */
function progress(ln, stops, t) {
  const legs = stops ? ln.stopLegs : ln.directLegs;
  let x = 0;
  for (let i = 0; i < legs.length; i++) {
    const T = runTime(legs[i]);
    if (t < T) return { x: x + runAt(legs[i], t), moving: true };
    t -= T; x += legs[i];
    if (i < legs.length - 1) {
      if (t < ln.dwell) return { x, moving: false };
      t -= ln.dwell;
    }
  }
  return { x: ln.L, moving: false };
}

/* Both cars at instant ms: for each, its share of the way up (0 bottom,
   1 top), whether it is moving, and whether its lights are on. Also the
   next departure, for the page to say. */
export function at(ln, ms) {
  const { y, m, d, h } = local(ms);
  const n = dayNo(y, m, d);
  /* The trip that left last: today's, or yesterday's midnight one. */
  let day = n, hour = h, list = departures(n), i = -1;
  for (let k = 0; k < list.length && list[k][0] <= h; k++) i = k;
  if (i < 0) { day = n - 1; hour = h + 24; list = departures(day); i = list.length - 1; }
  const [t0, stops] = list[i];
  const since = (hour - t0) * 3600;
  const dur = stops ? ln.stopping : ln.direct;
  const p = since < dur ? progress(ln, stops, since) : { x: ln.L, moving: false };
  const up = (firstUp(day) + i) & 1;         /* 0: Rødhette is the one going up */
  const u = p.x / ln.L;
  const today = departures(n);
  /* On from a little before today's first trip; still on after midnight
     until the midnight trip has come in. */
  const lit = h >= today[0][0] - LIGHTS_BEFORE || h < ln.stopping / 3600 + LIGHTS_AFTER;
  /* The next departure; after midnight's, tomorrow's first. */
  const next = today.find((q) => q[0] > h) || departures(n + 1)[0];
  return {
    cars: [
      { name: "Rødhette", at: up === 0 ? u : 1 - u },
      { name: "Blåmann", at: up === 0 ? 1 - u : u },
    ],
    moving: p.moving,
    /* A trip under way, and the car on its way up. */
    active: since < dur,
    up: up === 0 ? "Rødhette" : "Blåmann",
    lit,
    trip: { left: t0, stops, since, duration: dur },
    next: { hour: next[0], stops: next[1], first: next === today[0] },
  };
}

/* A point on car k's path at share a of the way up: position and the
   direction uphill along the rails. */
export function place(ln, k, a) {
  const c = ln.json.cars[k], P = c.path, step = ln.json.step;
  const s = Math.min(c.length, Math.max(0, a * c.length));
  /* A point every `step` metres, and the last wherever the line ends. */
  const i = Math.min(P.length - 2, Math.floor(s / step));
  const seg = i === P.length - 2 ? c.length - i * step : step;
  const f = Math.min(1, (s - i * step) / Math.max(seg, 1e-6));
  const p0 = P[i], p1 = P[i + 1];
  const pos = [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f];
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2], l = Math.hypot(dx, dy, dz) || 1;
  return { pos, dir: [dx / l, dy / l, dz / l], s };
}

/* The cars as the renderer draws them. Fløyen gives their length, 16.49 m;
   width and height are not published, so these are a funicular car's usual. */
const CAR = { length: 16.49, width: 2.6, height: 3.3, floor: 0.4 };
const WHITE = [1.0, 0.9, 0.78];

/* Fills `out` for instant ms: the faces of both cars (nine floats a vertex,
   see renderer.carBuffer), a point of light for each, where the tunnels are
   along each car's rails, and where its middle is. `dark` (0 by day, 1 at
   night) is how much the lights inside show from the fjord. */
export function frame(ln, ms, out, dark) {
  if (!out.verts) {
    out.verts = new Float32Array(60 * 9);
    out.glow = new Float32Array(2 * 9);
    out.tunnels = new Float32Array(8);
    out.s = new Float32Array(2);
  }
  const st = at(ln, ms);
  const half = CAR.length / 2, w = CAR.width / 2, H = CAR.height, f0 = CAR.floor;
  let o = 0;
  const put = (p, n, a, c, k) => {
    out.verts.set([p[0], p[1], p[2], n[0], n[1], n[2], a, c, k], o);
    o += 9;
  };
  for (let k = 0; k < 2; k++) {
    const car = ln.json.cars[k];
    const pl = place(ln, k, st.cars[k].at);
    const [dx, dy, dz] = pl.dir;
    const hl = Math.hypot(dx, dz) || 1;
    const side = [-dz / hl, 0, dx / hl], flat = [dx / hl, 0, dz / hl];
    let roof = [side[1] * dz - side[2] * dy, side[2] * dx - side[0] * dz, side[0] * dy - side[1] * dx];
    if (roof[1] < 0) roof = roof.map((v) => -v);
    const P = (a, b, c) => [pl.pos[0] + dx * a + side[0] * b, pl.pos[1] + dy * a + f0 + c, pl.pos[2] + dz * a + side[2] * b];
    const quad = (A, B, C, D, n, uv) => {
      for (const [p, i] of [[A, 0], [B, 1], [C, 2], [A, 0], [C, 2], [D, 3]]) put(p, n, uv[i][0], uv[i][1], k);
    };
    const neg = (v) => v.map((x) => -x);
    quad(P(-half, -w, H), P(half, -w, H), P(half, w, H), P(-half, w, H), roof, [[-half, H], [half, H], [half, H], [-half, H]]);
    quad(P(-half, w, 0), P(half, w, 0), P(half, w, H), P(-half, w, H), side, [[-half, 0], [half, 0], [half, H], [-half, H]]);
    quad(P(-half, -w, 0), P(half, -w, 0), P(half, -w, H), P(-half, -w, H), neg(side), [[-half, 0], [half, 0], [half, H], [-half, H]]);
    quad(P(half, -w, 0), P(half, w, 0), P(half, w, H), P(half, -w, H), flat, [[half, 0], [half, 0], [half, H], [half, H]]);
    quad(P(-half, -w, 0), P(-half, w, 0), P(-half, w, H), P(-half, -w, H), neg(flat), [[-half, 0], [-half, 0], [-half, H], [-half, H]]);
    out.tunnels.set([car.tunnels[0][0], car.tunnels[0][1], car.tunnels[1][0], car.tunnels[1][1]], k * 4);
    out.s[k] = pl.s;
    /* The share of the car out in the open, for its light. */
    let open = CAR.length;
    for (const [t0, t1] of car.tunnels) open -= Math.max(0, Math.min(t1, pl.s + half) - Math.max(t0, pl.s - half));
    const flux = st.lit ? 3.5 * dark * Math.max(0, open) / CAR.length : 0;
    const g = P(0, 0, H * 0.55);
    out.glow.set([g[0], g[1], g[2], WHITE[0], WHITE[1], WHITE[2], 1000, flux, 0], k * 9);
  }
  out.lit = st.lit ? 1 : 0;
  out.state = st;
  return out;
}
