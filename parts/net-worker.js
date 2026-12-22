/* The learner. 32 fixed random waves of a point's (x, y), as sine and cosine,
   into 64 neurons, into 64 more, into red, green and blue: 8 515 numbers that
   start random. Each step looks at 320 points of the picture, works out which
   way every number should move for the error to fall (backpropagation) and
   moves them a little (Adam). Nothing here is a library. */
const F = 32, H = 64, I = 64, O = 3, B = 320, b1 = I * H, o2 = b1 + H, b2 = o2 + H * H, o3 = b2 + H, b3 = o3 + H * O, N = b3 + O;
let P, G, M, V, W, img, iw, ih, asp, step = 0, hot = 0, id = 0, on = false, edge = [], err = .25, m1 = new Float32Array(H).fill(1), m2 = new Float32Array(H).fill(1);
const g = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.2832 * Math.random());
const x = new Float32Array(I), h1 = new Float32Array(H), h2 = new Float32Array(H), d1 = new Float32Array(H), d2 = new Float32Array(H), e = new Float32Array(O);
function init() {
  P = new Float32Array(N); G = new Float32Array(N); M = new Float32Array(N); V = new Float32Array(N); step = hot = 0; err = .25;
  /* The finest waves start nearly silent: broad shapes first, detail when it is needed. */
  W = new Float32Array(F * 2); for (let i = 0; i < F; i++) { const s = i < 10 ? 3 : i < 21 ? 8 : 16, a = Math.random() * 6.2832, r = s * (.5 + Math.random()); W[i * 2] = Math.cos(a) * r; W[i * 2 + 1] = Math.sin(a) * r; }
  for (let i = 0; i < b1; i++) { const w = i % I % F; P[i] = g() * Math.sqrt(2 / I) * (w < 10 ? 1.4 : w < 21 ? .8 : .3); } for (let i = o2; i < b2; i++) P[i] = g() * Math.sqrt(2 / H); for (let i = o3; i < b3; i++) P[i] = g() * .1;
}
function forward(X, Y) {
  for (let i = 0; i < F; i++) { const a = X * W[i * 2] + Y * W[i * 2 + 1]; x[i] = Math.sin(a); x[i + F] = Math.cos(a); }
  for (let j = 0; j < H; j++) { if (!m1[j]) { h1[j] = 0; continue; } let s = P[b1 + j]; const o = j * I; for (let i = 0; i < I; i++) s += P[o + i] * x[i]; h1[j] = s > 0 ? s : s * .05; }
  for (let j = 0; j < H; j++) { if (!m2[j]) { h2[j] = 0; continue; } let s = P[b2 + j]; const o = o2 + j * H; for (let i = 0; i < H; i++) s += P[o + i] * h1[i]; h2[j] = s > 0 ? s : s * .05; }
}
function learn() {
  G.fill(0); let loss = 0;
  for (let n = 0; n < B; n++) {
    /* Half the points are taken where the picture changes fast: that is where the work is. */
    let u, v; if (n & 1 && edge.length) { const q = edge[Math.random() * edge.length | 0]; u = Math.min(iw - 1, Math.max(0, q % iw + (Math.random() * 5 | 0) - 2)); v = Math.min(ih - 1, Math.max(0, (q / iw | 0) + (Math.random() * 5 | 0) - 2)); } else { u = Math.random() * iw | 0; v = Math.random() * ih | 0; }
    const at = (v * iw + u) * 4; forward(((u + .5) / iw * 2 - 1) * asp, (v + .5) / ih * 2 - 1); d2.fill(0);
    for (let c = 0; c < O; c++) { let y = P[b3 + c]; const o = o3 + c * H; for (let i = 0; i < H; i++) y += P[o + i] * h2[i]; const p = 1 / (1 + Math.exp(-y)); e[c] = p - img[at + c] / 255; if (!(n & 1)) loss += e[c] * e[c]; G[b3 + c] += e[c]; for (let i = 0; i < H; i++) { G[o + i] += e[c] * h2[i]; d2[i] += e[c] * P[o + i]; } }
    d1.fill(0); for (let j = 0; j < H; j++) { if (!m2[j]) continue; const d = d2[j] * (h2[j] > 0 ? 1 : .05), o = o2 + j * H; G[b2 + j] += d; for (let i = 0; i < H; i++) { G[o + i] += d * h1[i]; d1[i] += d * P[o + i]; } }
    for (let j = 0; j < H; j++) { if (!m1[j]) continue; const d = d1[j] * (h1[j] > 0 ? 1 : .05), o = j * I; G[b1 + j] += d; for (let i = 0; i < I; i++) G[o + i] += d * x[i]; }
  }
  step++; hot++; const lr = .006 * Math.max(.05, .5 ** (hot / 1600)), c1 = 1 - .9 ** step, c2 = 1 - .99 ** step, k = 1 / B;
  for (let i = 0; i < N; i++) { const q = G[i] * k; M[i] = .9 * M[i] + .1 * q; V[i] = .99 * V[i] + .01 * q * q; P[i] -= lr * (M[i] / c1) / (Math.sqrt(V[i] / c2) + 1e-7); }
  err += (loss / (B / 2 * O) - err) * (step < 40 ? .3 : .04);
}
const tell = (why) => postMessage({ P: P.slice(), W, step, err, why });
const go = (me) => { if (me !== id || !on || !img) return; const t = performance.now(), slow = step < 160; /* the first steps are the ones worth seeing */ if (slow) for (let i = -1; i < step / 24; i++) learn(); else do learn(); while (performance.now() - t < 14); tell(); setTimeout(() => go(me), slow ? 48 : 2); };
onmessage = ({ data: d }) => {
  if (d.img) { img = d.img; iw = d.w; ih = d.h; asp = d.asp; edge = []; const q = (i) => img[i * 4] * .3 + img[i * 4 + 1] * .6 + img[i * 4 + 2] * .1; for (let v = 1; v < ih - 1; v++) for (let u = 1; u < iw - 1; u++) { const i = v * iw + u; if (Math.abs(q(i + 1) - q(i - 1)) + Math.abs(q(i + iw) - q(i - iw)) > 46) edge.push(i); } }
  if (d.fresh || !P) init(); if (d.img && !d.fresh) hot = Math.min(hot, 300);
  if (d.m1) { m1 = d.m1; m2 = d.m2; hot = Math.min(hot, 1200); }
  if (d.on !== undefined) on = d.on; if (d.step && img) learn(); id++; tell(d.m1 ? "cut" : d.fresh ? "new" : ""); go(id);
};
