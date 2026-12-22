/* The Daedalus bar's own colour script (vibe.py), in the browser: measure a
   picture in OKLCH, find the colour the eye goes to, make a bar of it. Same
   steps and constants. Only the random start of the clustering differs, so
   the two can land a few degrees apart (tools/check_colour.mjs compares). */

const lin = (c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4), srgb = (c) => { c = Math.min(1, Math.max(0, c)); return c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), deg = 180 / Math.PI;
const lab = (r, g, b) => { const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b); return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s]; };
const unlab = (L, a, b) => { const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3; return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s]; };
const fits = (c) => c.every((v) => v >= -1e-4 && v <= 1.0001);
/* Lightness and hue are kept; a colour the screen cannot show gives up chroma. */
const lch = (L, C, h) => { const x = Math.cos(h / deg), y = Math.sin(h / deg); let c = unlab(L, C * x, C * y); if (!fits(c)) { let lo = 0, hi = C; c = unlab(L, 0, 0); for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2, t = unlab(L, m * x, m * y); fits(t) ? (lo = m, c = t) : (hi = m); } } return c.map((v) => clamp(v, 0, 1)); };
const lum = (c) => .2126 * c[0] + .7152 * c[1] + .0722 * c[2], ratio = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
export const hex = (c) => "#" + c.map((v) => Math.round(srgb(v) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
const gap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); }, hue = (a, b) => (Math.atan2(b, a) * deg + 360) % 360;
const pct = (v, p) => { const s = Float64Array.from(v).sort(), i = (s.length - 1) * p, k = Math.floor(i); return s[k] + ((s[k + 1] ?? s[k]) - s[k]) * (i - k); };

export function measure(px, W = 320, H = 180) {
  const n = W * H, A = new Float64Array(n * 3), ch = new Float64Array(n), rows = Math.max(1, Math.floor(H * .08)), Y = new Float64Array(rows * W);
  for (let i = 0; i < n; i++) { const r = lin(px[i * 4] / 255), g = lin(px[i * 4 + 1] / 255), b = lin(px[i * 4 + 2] / 255), q = lab(r, g, b); A.set(q, i * 3); ch[i] = Math.hypot(q[1], q[2]); if (i < Y.length) Y[i] = lum([r, g, b]); }
  let fL = 0, fC = 0, fa = 0, fb = 0; for (let i = 0; i < Y.length; i++) { fL += A[i * 3]; fC += ch[i]; fa += A[i * 3 + 1] * ch[i]; fb += A[i * 3 + 2] * ch[i]; } fL /= Y.length; fC /= Y.length; const fh = hue(fa, fb);
  const blocks = []; for (let x = 0; x + 16 <= W; x += 16) { let s = 0; for (let y = 0; y < rows; y++) for (let j = 0; j < 16; j++) s += Y[y * W + x + j]; blocks.push(s / rows / 16); }
  /* sixteen clusters over every third pixel */
  const K = 16, m = Math.floor((n + 2) / 3), P = new Float64Array(m * 3), pc = new Float64Array(m); for (let i = 0; i < m; i++) { P.set(A.subarray(i * 9, i * 9 + 3), i * 3); pc[i] = ch[i * 3]; }
  let s0 = 7; const rnd = () => (s0 = (s0 * 16807) % 2147483647) / 2147483647, dist = (i, c, o) => (P[i * 3] - c[o]) ** 2 + (P[i * 3 + 1] - c[o + 1]) ** 2 + (P[i * 3 + 2] - c[o + 2]) ** 2;
  const C = new Float64Array(K * 3), best = new Float64Array(m).fill(Infinity), id = new Uint8Array(m); C.set(P.subarray(0, 3)); { const i = Math.floor(rnd() * m); C.set(P.subarray(i * 3, i * 3 + 3)); }
  for (let k = 1; k < K; k++) { let sum = 0; for (let i = 0; i < m; i++) { best[i] = Math.min(best[i], dist(i, C, (k - 1) * 3)); sum += best[i]; } let t = rnd() * sum, i = 0; while (i < m - 1 && (t -= best[i]) > 0) i++; C.set(P.subarray(i * 3, i * 3 + 3), k * 3); }
  for (let it = 0; it < 20; it++) { const S = new Float64Array(K * 4); for (let i = 0; i < m; i++) { let b = 0, d = Infinity; for (let k = 0; k < K; k++) { const q = dist(i, C, k * 3); if (q < d) { d = q; b = k; } } id[i] = b; S[b * 4] += P[i * 3]; S[b * 4 + 1] += P[i * 3 + 1]; S[b * 4 + 2] += P[i * 3 + 2]; S[b * 4 + 3]++; } let mv = 0; for (let k = 0; k < K; k++) if (S[k * 4 + 3]) for (let j = 0; j < 3; j++) { const v = S[k * 4 + j] / S[k * 4 + 3]; mv = Math.max(mv, Math.abs(v - C[k * 3 + j])); C[k * 3 + j] = v; } if (mv < 1e-5) break; }
  /* The focal colour: vivid, not necessarily large, and apart from the field. */
  let focal = { L: .7, C: .1, h: 85, share: 0 }, top = -1;
  for (let k = 0; k < K; k++) { const mem = []; for (let i = 0; i < m; i++) if (id[i] === k) mem.push(pc[i]); const share = mem.length / m; if (share < .002) continue; const vivid = pct(mem, .85), L = C[k * 3], h = hue(C[k * 3 + 1], C[k * 3 + 2]), ok = clamp(1 - Math.max(0, .3 - L) * 6 - Math.max(0, L - .9) * 8, .05, 1), score = vivid ** 2 * share ** .25 * ok * (1 + 1.2 * gap(h, fh) / 180 * Math.min(1, fC / .04)); if (score > top) { top = score; focal = { L, C: vivid, h, share }; } }
  return { field: { L: fL, C: fC, h: fh, peak: pct(blocks, .9) }, mood: pct(ch, .9), focal };
}

export function palette({ field, mood, focal }) {
  const gh = field.h, gC = clamp(field.C * .55 + mood * .08, 0, .045), top = lch(.215, gC, gh), bot = lch(.155, gC * .9, gh), text = lch(.955, clamp(gC * .45, .004, .016), gh);
  const yg = lum(bot), yb = Math.max(field.peak, yg), need = (lum(text) * .88 + .05) / 4.5 - .05, a = yb <= need ? 0 : (yb - need) / Math.max(1e-6, yb - yg), ab = clamp(a + .03, .8, .88), at = clamp(ab - .08, .72, .8), C = clamp(focal.C, .045, .165), h = focal.h;
  const css = (c, o) => `rgb(${c.map((v) => Math.round(srgb(v) * 255)).join(" ")} / ${o.toFixed(2)})`, hi = lch(.86, C * .85, h), lo = lch(.72, C, h), ink = lch(.2, clamp(C * .35, 0, .05), h), pill = lch(.92, C * .3, h);
  return { top: css(top, at), bottom: css(bot, ab), text: hex(text), hi: hex(hi), lo: hex(lo), ink: hex(ink), say: hex(lch(.84, clamp(C * .9, .04, .14), h)), pill: css(pill, .065), edge: css(pill, .12), surface: css(lch(.17, gC * 1.1, gh), .96), contrast: ratio(lum(text), ab * yg + (1 - ab) * yb) };
}
