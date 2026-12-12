/* What the calendar adds to the scene, by Bergen's own date and clock.

   Everything else in the picture is measured. This is not: lights along
   Bryggen and around Vågen in December, a tree on Torgallmenningen, flags in
   May, and rockets from New Year's Eve until 5 January. The colophon says
   so. Where they go is real (tools/bake_decor.py); that they are there is
   decoration.

   The fireworks are a schedule, not a simulation of anyone's: a few rockets
   on the last evening of the year, more toward midnight, the sky full for
   the first twenty minutes of the new one with a show over the harbour, then
   stragglers each evening until the fifth. Which rocket goes up when is a
   hash of the second it belongs to, so every visitor sees the same sky and a
   frame can be drawn for any moment without remembering the one before. */

const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Oslo", year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
});

/* Bergen's wall clock at `ms`. */
export function local(ms) {
  const o = {};
  for (const p of parts.formatToParts(ms)) if (p.type !== "literal") o[p.type] = +p.value;
  return { y: o.year, m: o.month, d: o.day, h: o.hour + o.minute / 60 + o.second / 3600 };
}

/* Rockets a minute, city-wide and over the harbour, at Bergen time t. */
export function fireworkRate(t) {
  const { m, d, h } = t;
  if (m === 12 && d === 31) {
    if (h < 16) return { city: 0, harbour: 0 };
    if (h < 23) return { city: 1 + (h - 16) * 1.2, harbour: 0 };
    if (h < 23.9) return { city: 10 + (h - 23) * 40, harbour: 0 };
    return { city: 60 + (h - 23.9) * 3000, harbour: 0 };       /* the last six minutes */
  }
  if (m === 1 && d === 1 && h < 3) {
    /* Midnight: the sky full for twenty minutes, the harbour show for
       twelve, then a long tail. */
    const city = h < 0.33 ? 360 : 360 * Math.exp(-(h - 0.33) / 0.4) + 2;
    const harbour = h < 0.2 ? 70 : 0;
    return { city, harbour };
  }
  if (m === 1 && d <= 5) {
    /* Leftovers, after dark, every evening until the fifth. */
    const evening = h > 16.5 && h < 23.5 ? Math.sin(Math.PI * (h - 16.5) / 7) : 0;
    return { city: evening * (d === 1 ? 2.5 : 1.2), harbour: 0 };
  }
  return { city: 0, harbour: 0 };
}

export function occasions(ms) {
  const t = local(ms);
  const fw = fireworkRate(t);
  return {
    christmas: t.m === 12,
    may: t.m === 5,
    fireworks: fw.city + fw.harbour > 0 ? fw : null,
    local: t,
  };
}

/* A stable random number for (slot, k). */
export function hash(a, b) {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x632be5ab, 0x85ebca77)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
