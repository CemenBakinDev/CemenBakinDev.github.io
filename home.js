/* The opening scene: Bergen, now.

   The page is whole before this runs. The hero ships with four still frames
   rendered by the same code (assets/bergen/poster-*.webp; light.js picks the
   one nearest the light outside) and a caption for each that says so; this
   file swaps in the live renderer once the page is idle, and
   only replaces the caption when it has something true to put there.

   It stays on the still frame when the browser has no WebGL2 or when
   anything at all fails. When the visitor asked for less data (Save-Data),
   or the browser does not use the graphics processor (WebGL drawn in
   software, where one frame takes the main thread for most of a second),
   it stays still and offers the live scene behind a button.
   With reduced motion it renders one frame and redraws it once a minute, so
   the light still follows the clock but nothing moves. */

import { context } from "./bergen/gl.js?v=46";

const hero = document.querySelector(".hero");
/* The caption of the still that is not showing goes, so the readout below
   is the one being read. */
{
  const light = document.documentElement.getAttribute("data-light") || "dusk";
  for (const el of document.querySelectorAll("[data-still]")) if (el.dataset.still !== light) el.remove();
}
const canvas = hero && hero.querySelector("canvas.live");
const peaksEl = hero && hero.querySelector(".peaks");
const readNb = hero && hero.querySelector('[data-readout] [lang="nb"]');
const readEn = hero && hero.querySelector('[data-readout] [lang="en"]');
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------ wording */

const SKY = {
  clearsky: ["klart", "clear"],
  fair: ["lettskyet", "mostly clear"],
  partlycloudy: ["delvis skyet", "partly cloudy"],
  cloudy: ["skyet", "overcast"],
  fog: ["tåke", "fog"],
  lightrain: ["lett regn", "light rain"], rain: ["regn", "rain"], heavyrain: ["kraftig regn", "heavy rain"],
  lightrainshowers: ["lette regnbyger", "light showers"], rainshowers: ["regnbyger", "showers"],
  heavyrainshowers: ["kraftige regnbyger", "heavy showers"],
  lightsleet: ["lett sludd", "light sleet"], sleet: ["sludd", "sleet"], heavysleet: ["kraftig sludd", "heavy sleet"],
  lightsleetshowers: ["sluddbyger", "sleet showers"], sleetshowers: ["sluddbyger", "sleet showers"],
  heavysleetshowers: ["kraftige sluddbyger", "heavy sleet showers"],
  lightsnow: ["lett snø", "light snow"], snow: ["snø", "snow"], heavysnow: ["kraftig snø", "heavy snow"],
  lightsnowshowers: ["lette snøbyger", "light snow showers"], snowshowers: ["snøbyger", "snow showers"],
  heavysnowshowers: ["kraftige snøbyger", "heavy snow showers"],
};
const skyText = (code, i) => {
  if (!code) return null;
  const base = code.replace(/_(day|night|polartwilight)$/, "").replace(/andthunder$/, "");
  const t = SKY[base];
  return t ? t[i] + (code.includes("thunder") ? (i ? " and thunder" : " og torden") : "") : null;
};


/* Where it rains, when the radar says (bergen/rain.js: over). The word is
   for the centre as it is drawn this minute, not for the hour, and the
   places are the ones it rains over, or the one it does not; then the sky
   goes unsaid, since "partly cloudy, rain" reads as two answers.
   What falls is MET's word for the hour, or by the temperature. */
function radarText(s, wx, i) {
  const r = s.rain, code = wx.symbol || "";
  const k = /snow/.test(code) ? 2 : /sleet/.test(code) ? 1 : /rain/.test(code) ? 0 : wx.temperature < 0.8 ? 2 : 0;
  const what = [["regn", "rain"], ["sludd", "sleet"], ["snø", "snow"]][k][i];
  if (r.all) return [SKY[(r.centre < 0.5 ? "light" : r.centre < 4 ? "" : "heavy") + ["rain", "sleet", "snow"][k]][i]];
  const sky = (!/rain|sleet|snow/.test(code) && skyText(code, i)) || cloudText(wx.cloud, i);
  if (r.dry) return [what + (i ? ", but dry " : ", men tørt ") + r.dry[i]];
  if (!r.names.length) return [sky];
  const at = r.names.map((n) => n[i]);
  const list = at.length > 1 ? at.slice(0, -1).join(", ") + (i ? " and " : " og ") + at[at.length - 1] : at[0];
  return [sky, what + " over " + list];
}

/* Rounded first, and + 0 turns the -0 that -0.4 rounds to into 0: Intl
   writes it as "−0 °C", which is no temperature anyone reports. */
const num = (v, i, digits = 0) =>
  new Intl.NumberFormat(i ? "en-GB" : "nb-NO", { maximumFractionDigits: digits, minimumFractionDigits: digits })
    .format(Number(v.toFixed(digits)) + 0).replace("-", "−");

/* Norwegian writes the time with a full stop (kl. 20.17), English with a
   colon; built from parts so every browser writes it the same, whatever its
   own locale data says. */
const clock = (ms, i) => {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms)) p[x.type] = x.value;
  return p.hour + (i ? ":" : ".") + p.minute;
};

const dateText = (ms, i) =>
  new Intl.DateTimeFormat(i ? "en-GB" : "nb-NO", { timeZone: "Europe/Oslo", day: "numeric", month: "long", year: "numeric" }).format(ms);

/* Without a network the weather is the last forecast this browser saw;
   say when MET made it. */
function ago(updated, i) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(updated)) / 60000));
  if (!Number.isFinite(m)) return i ? "no network: as last forecast" : "uten nett: som sist varslet";
  const h = Math.round(m / 60), d = Math.round(m / 1440);
  const span = m < 60 ? (i ? `${m} min` : `${m} min`)
    : h < 48 ? (i ? `${h} hour${h === 1 ? "" : "s"}` : `${h} time${h === 1 ? "" : "r"}`)
    : (i ? `${d} days` : `${d} dager`);
  return i ? `no network: as forecast ${span} ago` : `uten nett: som varslet for ${span} siden`;
}

/* A forecast says what the sky is; an assumed day only has its cloud. */
const cloudText = (c, i) => c < 0.2 ? (i ? "clear" : "klart") : c < 0.6 ? (i ? "partly cloudy" : "delvis skyet") : (i ? "overcast" : "skyet");

/* Parts marked minor (the sun's height) are left out on a phone, where
   the line has the least room. */
const minor = (t) => ({ t, minor: true });

/* The line along the foot says what this is and what it shows: what kind
   of picture and the moment, then the weather and the sky. */
function line(s, i) {
  const src0 = s.wxSource;
  const storm = src0 === "storm";
  const when = s.pinned
    ? (i ? "Bergen, " : "Bergen ") + dateText(s.ms, i) + (i ? ", " : " kl. ") + clock(s.ms, i)
    : (i ? "Bergen at " : "Bergen kl. ") + clock(s.ms, i);
  const head = storm ? (i ? "An imagined aurora: " : "Et tenkt nordlys: ")
    : s.pinned ? (i ? "A moment other than now: " : "Et annet øyeblikk: ")
    : (i ? "Not a picture: " : "Ikke et bilde: ");
  const parts = [{ pre: head, t: when }];
  const wx = s.pinned ? s.wx : s.conditions.wx;
  const src = src0 === "storm" ? "storm" : s.pinned ? s.wxSource : (wx ? "now" : null);
  if (src === "storm") {
    parts.push(i ? "a clear night and a Kp 9 storm, not the real sky" : "klar natt og nordlysstorm på Kp 9, ikke den virkelige himmelen");
    parts.push(i ? "type aurora again or press Esc to go back" : "skriv nordlys igjen eller trykk Esc for å gå tilbake");
  } else if (src === "assumed") {
    /* No forecast reaches this far, so no numbers: only what is drawn. */
    parts.push(i ? "weather assumed, " + cloudText(wx.cloud, 1) : "tenkt vær, " + cloudText(wx.cloud, 0));
  } else if (wx && src !== "fallback") {
    parts.push(num(Math.round(wx.temperature), i) + "\u00a0°C");
    if (s.rain && !/thunder/.test(wx.symbol)) parts.push(...radarText(s, wx, i));
    else parts.push(skyText(wx.symbol, i) || cloudText(wx.cloud, i));
    if (src === "forecast") parts.push(i ? "as forecast" : "som varslet");
    else if (s.conditions.offline) parts.push(ago(wx.updated, i));
  } else if (s.conditions.status === "failed") {
    parts.push(i ? "weather unavailable, drawn as overcast" : "fikk ikke hentet været, tegnet som overskyet");
  }
  const alt = s.sun.apparent;
  /* Now, the moment and its weather are enough. A moment chosen on the
     timeline also says where the sun is, which is what the scrubbing moves. */
  if (s.pinned) {
    const a = num(Math.abs(alt), i, Math.abs(alt) < 10 ? 1 : 0) + "°";
    parts.push(minor(alt >= 0 ? (i ? `sun ${a} up` : `sola ${a} over horisonten`)
                              : (i ? `sun ${a} below the horizon` : `sola ${a} under horisonten`)));
  }
  const kp = s.kp && s.kp.kp;
  if (!s.pinned && src !== "storm" && kp >= 4 && alt < -8) parts.push(i ? `aurora possible, Kp ${num(kp, 1, 1)}` : `nordlys mulig, Kp ${num(kp, 0, 1)}`);
  return parts;
}

/* Writes the line: the moment, then the conditions as separate facts
   (first.css sets the dots between them). A fact marked minor is left out on
   a phone. Short facts do not break inside. Rewritten only when it changed. */
function writeLine(el, parts) {
  const key = parts.map((p) => (p.pre || "") + (p.t || p)).join(" · ");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.textContent = "";
  const lead = document.createElement("span");
  lead.className = "rd-lead";
  if (parts[0].pre) {
    const pre = document.createElement("span");
    pre.className = "rd-pre";
    pre.textContent = parts[0].pre;
    lead.append(pre);
  }
  lead.append(parts[0].t || parts[0]);
  el.append(lead);
  if (parts.length < 2) return;
  const clip = document.createElement("span"), row = document.createElement("span");
  clip.className = "rd-clip";
  row.className = "rd-facts";
  for (const p of parts.slice(1)) {
    const f = document.createElement("span"), t = p.t || p;
    f.textContent = t;
    f.className = (p.minor ? "minor " : "") + (t.length <= 32 ? "nw" : "");
    row.append(f);
  }
  clip.append(row);
  el.append(clip);
}

/* ------------------------------------------------------------ summits */

let bergenApi = null, lastSun = 0;
/* Point at a summit, or tap it, and it says how cold it is up there. */
function summitWeather(el, p) {
  const em = el.lastChild;
  const ask = async () => {
    if (!bergenApi || el.classList.contains("asked")) return;
    el.classList.add("asked", "open");
    try {
      const t = await bergenApi.summitTemp(p);
      if (t == null) { el.classList.remove("open"); return; }
      em.firstChild.textContent = num(Math.round(t), 0) + "\u00a0°C på toppen";
      em.lastChild.textContent = num(Math.round(t), 1) + "\u00a0°C on top";
    } catch (e) { el.classList.remove("open"); }
    setTimeout(() => el.classList.remove("asked"), 60000);
  };
  el.addEventListener("pointerenter", ask);
  el.addEventListener("click", ask);
  el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") el.classList.remove("open"); });
}
const marks = new Map();
const PLANET_NB = { Mercury: "Merkur" };
function placePeaks(list) {
  const dpr = devicePixelRatio || 1, snap = (v) => Math.round(v * dpr) / dpr;
  const w = hero.clientWidth;
  for (const p of list) {
    let el = marks.get(p.name);
    if (!el) {
      el = document.createElement("span");
      el.className = p.kind === "planet" ? "peak planet" : "peak";
      if (p.kind === "funicular") {
        /* Fløibanen: what the cars are doing, by Fløyen's timetable. */
        el.className = "peak funicular";
        el.innerHTML = `<b></b><i><span lang="nb"></span><span lang="en"></span></i>`;
        el.firstChild.textContent = p.name;
      } else if (p.kind === "planet") {
        /* A planet: its name, and how long its light took to get here. */
        el.innerHTML = `<b><span lang="nb"></span><span lang="en"></span></b><i><span lang="nb"></span><span lang="en"></span></i>`;
        el.firstChild.firstChild.textContent = PLANET_NB[p.name] || p.name;
        el.firstChild.lastChild.textContent = p.name;
      } else {
        el.innerHTML = `<b></b><i></i><em><span lang="nb"></span><span lang="en"></span></em>`;
        el.firstChild.textContent = p.name;
        el.children[1].textContent = num(p.ele, 0) + "\u00a0m";
        summitWeather(el, p);
      }
      peaksEl.appendChild(el);
      marks.set(p.name, el);
    }
    if (p.kind === "funicular") {
      const t = p.trip, hm = (h, i) => {
        const m = Math.round(h * 60) % 1440;
        return String(Math.floor(m / 60)).padStart(2, "0") + (i ? ":" : ".") + String(m % 60).padStart(2, "0");
      };
      const nb = t.active ? `${t.up} på vei opp` : `${t.next.first ? "Første" : "Neste"} avgang ${hm(t.next.hour, 0)}`;
      const en = t.active ? `${t.up} on the way up` : `${t.next.first ? "First" : "Next"} departure ${hm(t.next.hour, 1)}`;
      if (el.dataset.say !== nb) {
        el.dataset.say = nb;
        el.lastChild.firstChild.textContent = nb;
        el.lastChild.lastChild.textContent = en;
      }
    } else if (p.kind === "planet") {
      const m = Math.round(p.lightMin);
      if (el.dataset.lm !== String(m)) {
        el.dataset.lm = String(m);
        el.lastChild.firstChild.textContent = m + " lysminutter unna";
        el.lastChild.lastChild.textContent = m + " light-minutes away";
      }
    }
  }

  /* Where each shown plaque's text runs. Near an edge of a narrow screen a
     centred plaque would not fit: it becomes a flag instead, its text set
     from the hairline inward, so the line still stands at the text's edge
     on the spot it names rather than somewhere under the middle. */
  /* In a very low window a summit can stand so high that its plaque would lie
     on the top bar: 104 px is the bar and the plaque over its hairline. */
  const top = Math.max(0.08, 104 / hero.clientHeight);
  const shown = list.filter((p) => !p.hidden && p.y > top).sort((a, b) => a.x - b.x);
  const span = new Map();
  for (const p of shown) {
    const px = p.x * w, half = marks.get(p.name).offsetWidth / 2;
    const flag = px - half < 8 ? "l" : px + half > w - 8 ? "r" : "";
    const nudge = flag === "l" ? half : flag === "r" ? -half : 0;
    span.set(p.name, { px, nudge, flag, l: px + nudge - half, r: px + nudge + half });
  }
  /* Two plaques closer than a plaque's width stagger onto two rows. The one
     lifted is the one whose hairline then runs clear of the other's text. */
  let lastX = -1e9, row = 0, prev = null;
  const rows = new Map();
  for (const p of shown) {
    const px = p.x * w;
    row = px - lastX < 120 ? 1 - row : 0;
    rows.set(p.name, row);
    if (row && prev && rows.get(prev.name) === 0) {
      const a = span.get(prev.name), b = span.get(p.name);
      if (b.px > a.l && b.px < a.r && !(a.px > b.l && a.px < b.r)) { rows.set(prev.name, 1); rows.set(p.name, 0); row = 0; }
    }
    lastX = px; prev = p;
  }
  /* A phone has no room for a second row: there the plaque that would be
     lifted is left out, rather than stacked over the other with a long
     hairline running past it. */
  if (w < 640) for (const [name, r] of rows) if (r) rows.delete(name);
  /* A lifted plaque whose text runs over the one below it rises clear of
     that one's text, not just a row. */
  const lift = new Map(), h = peaksEl.clientHeight;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const textH = (el) => [...el.children].reduce((sum, c) => sum + c.offsetHeight, 0);
  shown.forEach((p, i) => {
    if (!rows.get(p.name)) return;
    const a = span.get(p.name);
    let px = 3.4 * rem;
    for (const q of [shown[i - 1], shown[i + 1]]) {
      if (!q || rows.get(q.name)) continue;
      const b = span.get(q.name);
      if (a.l < b.r + 8 && b.l < a.r + 8)
        px = Math.max(px, (p.y - q.y) * h + 1.6 * rem + textH(marks.get(q.name)) + 6);
    }
    lift.set(p.name, px.toFixed(1) + "px");
  });
  for (const p of list) {
    const el = marks.get(p.name);
    const on = rows.has(p.name);
    el.classList.toggle("on", on);
    if (on) {
      const { nudge, flag } = span.get(p.name);
      if ((el.dataset.flag || "") !== flag) el.dataset.flag = flag;
      el.style.setProperty("--lift", lift.get(p.name) || "1.6rem");
      /* On whole device pixels: a plaque between pixels is drawn soft, and
         the drift moves it less than a pixel a second. */
      const x = snap(p.x * w + nudge - el.offsetWidth / 2), y = snap(p.y * h - el.offsetHeight);
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }
  for (const [name, el] of marks) if (!list.some((p) => p.name === name)) el.classList.remove("on");
}

/* ---------------------------------------------------------- the bar's ink */

/* Over the scene the bar has no pane: its type is dark over a bright sky and
   light over a dark one, each over a faint veil (first.css). Once the eye
   has adapted, the sky under the bar is brighter than the middle from about
   the moment the sun is 4.5 degrees below the horizon, whatever the weather:
   measured on renders of December and June mornings and evenings, clear,
   broken and raining, where the bar's second ink then held at least 4.9:1
   either way. Rain takes light out of the sky, so then it changes a degree
   earlier: dark type on mid blue passes on paper and still reads as weak.
   Within half a degree of the line the ink holds, so a sun on it does not
   flicker it. Before the scene is live the still decides.
   The summit plaques below the bar take the same ink, and under a dark sky
   the name gets a soft shade behind it (first.css). */
const topbar = document.querySelector(".topbar");
const INK_SUN = -4.5, INK_HOLD = 0.5;
function setInk(sun, wet, broken) {
  if (wet) sun -= 1;
  const light = document.documentElement.dataset.light;
  const now = topbar.dataset.ink || (light === "blue" || light === "night" ? "light" : "dark");
  const next = now === "dark" ? (sun < INK_SUN - INK_HOLD ? "light" : "dark") : (sun > INK_SUN + INK_HOLD ? "dark" : "light");
  for (const el of [topbar, peaksEl, hero]) if (el && el.dataset.ink !== next) el.dataset.ink = next;
  /* A shower at dusk leaves holes of bright sky, and one may lie behind the
     light type: the veil is thicker then (first.css). */
  topbar.classList.toggle("is-broken", !!broken);
}

/* ---------------------------------------------- the shade under the type */

/* The scrim under the name (first.css: .scene::after) was as dark as the
   brightest moment of the year needs, the sun's path on the water right
   behind the name in May, so on every other day the water went nearly black.
   The live scene now lays its own, as dark as the frame behind each line of
   type asks (renderer.js: drawShade): large type at 3:1 and small type at
   4.5:1, each with a little margin, against the type's own colour. This says
   where the lines are on the canvas and how bright the picture may be behind
   each; first.css hides its own scrim once the scene is live. */
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/* The brightest grey (sRGB, 0 to 1) a line in this colour can stand on at
   this contrast. The line over the scene's foot is white at 82 %, so the
   grey shows through it and takes some of its contrast. */
function brightestUnder(color, ratio) {
  const m = color.match(/[\d.]+/g) || ["255", "255", "255"], a = m[3] === undefined ? 1 : +m[3];
  if (a < 0.05) return 1;
  const c = m.slice(0, 3).map((v) => +v / 255);
  const ok = (v) => {
    const t = c.map((x) => a * x + (1 - a) * v);
    return (0.2126 * lin(t[0]) + 0.7152 * lin(t[1]) + 0.0722 * lin(t[2]) + 0.05) / (lin(v) + 0.05) >= ratio;
  };
  if (!ok(0)) return 0;
  let lo = 0, hi = 1;
  for (let k = 0; k < 14; k++) { const v = (lo + hi) / 2; if (ok(v)) lo = v; else hi = v; }
  return lo;
}
function shadeBoxes() {
  const cv = canvas.getBoundingClientRect(), out = [];
  if (!cv.width || !cv.height) return out;
  const sub = [...hero.querySelectorAll(".affil")].find((e) => e.offsetWidth);
  for (const el of [hero.querySelector("h1"), sub, hero.querySelector(".readout")]) {
    if (!el) continue;
    const r = document.createRange();
    r.selectNodeContents(el);
    const b = r.getBoundingClientRect();
    if (!b.width) continue;
    const cs = getComputedStyle(el), px = parseFloat(cs.fontSize);
    /* WCAG's large text: 24 px, or 18.66 px in bold (700). */
    const large = px >= 23.99 || (px >= 18.66 && +cs.fontWeight >= 700);
    out.push({
      x0: (b.left - cv.left) / cv.width, x1: (b.right - cv.left) / cv.width,
      y0: (cv.bottom - b.bottom) / cv.height, y1: (cv.bottom - b.top) / cv.height,
      top: brightestUnder(cs.color, large ? 3.3 : 4.9),
    });
  }
  return out;
}
/* Tells the scene again when a line has moved or changed its length. */
function shadeSync(api) {
  let last = "";
  return () => {
    const b = shadeBoxes(), key = b.map((o) => [o.x0, o.y0, o.x1, o.y1, o.top].map((v) => v.toFixed(3)).join()).join(";");
    if (key !== last) { last = key; api.setShade(b); }
  };
}

/* -------------------------------------------------------------- clock */

/* Bergen's offset from UTC at ms, in minutes: 60 in winter, 120 in summer. */
function offsetAt(ms) {
  const z = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Oslo", timeZoneName: "shortOffset" })
    .formatToParts(ms).find((p) => p.type === "timeZoneName").value;
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(z);
  return m ? +m[1] * 60 + Math.sign(+m[1]) * (+m[2] || 0) : 60;
}
/* The instant a Bergen wall clock shows y-mo-d h:mi:s. */
function bergenTime(y, mo, d, h, mi = 0, sec = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec);
  return wall - offsetAt(wall - 3600000) * 60000;
}
function wallClock(ms) {
  const o = {};
  for (const p of new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(ms))
    if (p.type !== "literal") o[p.type] = +p.value;
  return o;
}
/* The next time each moment comes round (or this one, if it is today). */
function moment(name) {
  const t = wallClock(Date.now()), y = t.year;
  const next = (mo, d, h, mi, sec = 0) => {
    const ms = bergenTime(y, mo, d, h, mi, sec);
    return ms > Date.now() - 20 * 3600000 ? ms : bergenTime(y + 1, mo, d, h, mi, sec);
  };
  switch (name) {
    /* Twenty seconds to midnight, so the last of the old year is seen too. */
    case "newyear": return bergenTime(Date.now() < bergenTime(y, 1, 1, 1, 0) ? y : y + 1, 1, 1, 0, 0) - 20000;
    case "christmas": return next(12, 24, 17, 0);
    case "darkest": return next(12, 21, 12, 40);
    case "may17": return next(5, 17, 11, 0);
    case "midsummer": return next(6, 21, 1, 30);
    default: return null;
  }
}

function timeControl(api) {
  const toggle = hero.querySelector("[data-time-toggle]");
  const panel = hero.querySelector("[data-time-panel]");
  const range = hero.querySelector("[data-time-range]");
  const out = hero.querySelector("[data-time-out]");
  const back = hero.querySelector("[data-time-back]");
  if (!toggle || !panel || !range) return () => {};
  toggle.hidden = false;
  const open = (on) => { panel.hidden = !on; toggle.setAttribute("aria-expanded", String(on)); if (api.hushName) api.hushName(on); };
  toggle.addEventListener("click", () => open(panel.hidden));
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { open(false); toggle.focus(); } });

  const picks = [...panel.querySelectorAll("[data-moment]")];
  const show = (ms, jump, pick) => {
    api.setTime(ms, jump);
    if (ms == null) pick = "now";
    for (const b of picks) b.setAttribute("aria-pressed", String(b.dataset.moment === pick));
    /* A summit's temperature was for the time it was asked at. */
    for (const el of hero.querySelectorAll(".peak.open, .peak.asked")) el.classList.remove("open", "asked");
    hero.classList.toggle("is-pinned", ms != null);
    sync();
  };
  /* The dial is the time of day on the date being shown. */
  range.addEventListener("input", () => {
    const t = wallClock(api.time), v = +range.value;
    show(bergenTime(t.year, t.month, t.day, Math.floor(v / 60), v % 60), false);
  });
  for (const b of picks) {
    b.setAttribute("aria-pressed", String(b.dataset.moment === "now"));
    b.addEventListener("click", () => show(moment(b.dataset.moment), true, b.dataset.moment));
  }
  if (back) back.addEventListener("click", () => { api.storm(false); show(null, true); });

  /* Type "nordlys" (or "aurora") anywhere for an imagined storm; again to
     end it. It needs a dark sky, so by day it moves to tonight at ten. */
  let typed = "";
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, [contenteditable]")) return;
    if (e.key === "Escape" && api.storming) { api.storm(false); show(null, true); return; }
    if (e.key.length !== 1) return;
    typed = (typed + e.key.toLowerCase()).slice(-7);
    if (!/(nordlys|aurora)$/.test(typed)) return;
    typed = "";
    if (api.storming) { api.storm(false); show(null, true); return; }
    api.storm(true);
    const t = wallClock(api.time);
    show(lastSun < -10 ? (api.pinned ? api.time : null) : bergenTime(t.year, t.month, t.day, 23, 0), true);
  });

  /* Or drag sideways across the sky: the width of the screen is a day. */
  let drag = null;
  hero.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("a, button, input, label, .hero-in, .hero-foot, .time-panel, .peak")) return;
    drag = { x: e.clientX, y: e.clientY, t0: api.time, id: e.pointerId, on: false };
  });
  hero.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      if (Math.abs(dx) < 8) return;
      drag.on = true;
      hero.setPointerCapture(e.pointerId);
      hero.classList.add("is-scrubbing");
    }
    show(drag.t0 + dx / hero.clientWidth * 86400000, false);
  });
  const end = () => { drag = null; hero.classList.remove("is-scrubbing"); };
  hero.addEventListener("pointerup", end);
  hero.addEventListener("pointercancel", end);

  /* Keeps the dial and its clock on the time being drawn. */
  function sync() {
    const t = wallClock(api.time);
    if (document.activeElement !== range) range.value = String(t.hour * 60 + t.minute - (t.minute % 5));
    range.style.setProperty("--at", (range.value / range.max * 100).toFixed(1) + "%");
    if (out) out.textContent = String(t.hour).padStart(2, "0") + (document.documentElement.dataset.lang === "en" ? ":" : ".") + String(t.minute).padStart(2, "0");
    for (const el of hero.querySelectorAll("[data-live]"))
      el.textContent = api.storming ? el.dataset.storm : api.pinned ? el.dataset.pinned : el.dataset.live;
    if (back) back.hidden = !api.pinned && !api.storming;
    hero.classList.toggle("is-storm", api.storming);
  }
  sync();
  return sync;
}

/* ------------------------------------------------------- the reflection */

/* The fjord mirrors the name. bergen/scene.js stands a sheet of light on the
   water exactly behind the h1; this draws that sheet: the same words in the
   same type, white on clear, placed where the h1 sets them, and says where
   that is on the canvas. It is drawn again whenever the type moves against
   the canvas (a new window size, a caption that changed its height). */
function nameSheet(api) {
  const h1 = hero.querySelector("h1"), node = h1 && h1.firstChild;
  let last = "", ready = false;
  const draw = () => {
    if (!ready) return;
    const cv = canvas.getBoundingClientRect(), hr = h1.getBoundingClientRect();
    const key = [hr.left - cv.left, hr.top - cv.top, hr.width, hr.height, cv.width, cv.height].map(Math.round).join();
    if (key === last || !cv.width || !cv.height) return;
    last = key;
    const cs = getComputedStyle(h1), size = parseFloat(cs.fontSize);
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const c = document.createElement("canvas"), g = c.getContext("2d");
    const type = () => { g.font = font; if ("letterSpacing" in g) g.letterSpacing = cs.letterSpacing; };
    type();
    const asc = g.measureText(node.data).fontBoundingBoxAscent;
    const words = [...node.data.matchAll(/\S+/g)].map((m) => {
      const r = document.createRange();
      r.setStart(node, m.index);
      r.setEnd(node, m.index + m[0].length);
      return [m[0], r.getBoundingClientRect()];
    });
    if (!words.length) return;
    /* Water is never a perfect mirror: the sheet's edges are softened a
       little, so the columns the ripples make are light, not cut type. */
    const soft = size * 0.025, pad = Math.ceil(soft * 2) + 2;
    const left = Math.min(...words.map(([, r]) => r.left)) - pad;
    const right = Math.max(...words.map(([, r]) => r.right)) + pad;
    const top = Math.min(...words.map(([, r]) => r.top)) - pad;
    const base = Math.max(...words.map(([, r]) => r.top + asc));
    c.width = Math.ceil(right - left);
    c.height = Math.ceil(base + size * 0.04 + pad - top);
    type();
    g.filter = `blur(${soft.toFixed(1)}px)`;
    g.fillStyle = "#fff";
    for (const [w, r] of words) {
      g.save();
      g.translate(r.left - left, r.top + asc - top);
      g.scale(r.width / g.measureText(w).width, 1);
      g.fillText(w, 0, 0);
      g.restore();
    }
    const X = (x) => (x - cv.left) / cv.width, Y = (y) => (y - cv.top) / cv.height;
    api.setName(c, [X(left), Y(top), X(left + c.width), Y(top + c.height)], Y(base));
  };
  if (!node || node.nodeType !== 3) return () => {};
  /* After the type has arrived (its font, and its slide in). */
  const anims = hero.querySelector(".hero-in").getAnimations().map((a) => a.finished.catch(() => {}));
  Promise.all([document.fonts ? document.fonts.ready : null, ...anims]).then(() => { ready = true; draw(); });
  return draw;
}

/* -------------------------------------------------------------- start */

async function go(gl) {
  if (!gl.ok) { hero.classList.add("is-still"); return; }
  hero.classList.add("is-loading");
  let api, syncClock = () => {}, syncName = () => {}, syncShade = () => {};
  try {
    const { start } = await import("./bergen/scene.js?v=46");
    api = await start(canvas, {
      still: reduced,
      shade: shadeBoxes(),
      onFirstFrame() {
        hero.classList.remove("is-loading");
        hero.classList.add("is-live");
        /* Only now is "not a picture" true. */
        for (const el of hero.querySelectorAll("[data-live]")) el.textContent = el.dataset.live;
      },
      onLabels: placePeaks,
      onSlow(ms) { console.info(`Bergen is drawn once a minute: this device took ${Math.round(ms)} ms a frame.`); },
      onState(s) {
        setInk(s.sun.apparent, s.wet, s.rain && s.rain.broken);
        syncName();
        syncShade();
        lastSun = s.sun.apparent;
        if (readNb) writeLine(readNb, line(s, 0));
        if (readEn) writeLine(readEn, line(s, 1));
        syncClock();
      },
    });
  } catch (e) {
    hero.classList.remove("is-loading");
    hero.classList.add("is-still");
    console.info("Bergen stays a still frame:", e && e.message);
    return;
  }
  window.__bergen = api;
  bergenApi = api;
  syncClock = timeControl(api);
  syncName = nameSheet(api);
  syncShade = shadeSync(api);

  if (reduced) { setInterval(() => api.redraw(), 60000); return; }

  /* Only draw while the scene is on screen and the tab is visible. */
  let inView = true;
  const sync = () => (inView && !document.hidden ? api.play() : api.pause());
  new IntersectionObserver(([e]) => { inView = e.isIntersecting; sync(); }, { threshold: 0 }).observe(hero);
  document.addEventListener("visibilitychange", sync);

  hero.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const r = hero.getBoundingClientRect();
    api.pointer((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1);
  }, { passive: true });
  hero.addEventListener("pointerleave", () => api.pointer(0, 0));
  addEventListener("scroll", () => api.scroll(Math.min(1, scrollY / innerHeight)), { passive: true });
}

/* The caption under the name changes when the live scene takes over, and
   often gets shorter; the name above it must not drop when it does. The
   foot keeps the height it was first laid out with (measured again only
   when the window changes size). */
function holdFoot() {
  const foot = hero.querySelector(".hero-foot");
  if (!foot) return;
  const hold = () => { foot.style.minHeight = ""; foot.style.minHeight = foot.getBoundingClientRect().height + "px"; };
  hold();
  let w = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== w) { w = innerWidth; hold(); } }, { passive: true });
  document.fonts && document.fonts.ready.then(hold);
}

if (hero && canvas) {
  holdFoot();
  const saveData = navigator.connection && navigator.connection.saveData;
  /* Offer the scene instead of loading it. */
  const offer = (gl) => {
    const btn = hero.querySelector("[data-golive]");
    if (btn) {
      if (gl.soft) for (const el of btn.querySelectorAll("[data-soft]")) el.textContent = el.dataset.soft;
      btn.hidden = false;
      btn.addEventListener("click", () => { btn.hidden = true; go(gl); }, { once: true });
    }
    hero.classList.add("is-still");
  };
  if (saveData) {
    const gl = context(canvas);
    if (gl.ok) offer(gl); else hero.classList.add("is-still");
  }
  else {
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
    const begin = () => {
      const gl = context(canvas);
      if (gl.ok && gl.soft) {
        console.info("Bergen stays a still frame until asked: WebGL is drawn in software here (" + gl.name + ").");
        offer(gl);
      } else go(gl);
    };
    const kick = () => idle(begin, { timeout: 1200 });
    if (document.readyState === "complete") kick(); else addEventListener("load", kick, { once: true });
  }
}
