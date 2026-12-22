/* The missing page. A black hole passes over it and bends what is there, the
   sentence too, by the real rule: how far light turns when it passes a mass,
   integrated from the Schwarzschild metric for every distance. It drifts in
   on its own and then goes where the pointer goes. The links are above it
   and stay straight. Without WebGL2 the page is as it was. */

const hero = document.querySelector(".hero"), words = hero && hero.querySelector(".hero-in"), scene = hero && hero.querySelector(".scene");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* u'' = 3/2 u^2 - u, with the hole's radius as the unit. Light that passes
   closer than 2.598 radii (root 27 over 2) falls in. */
const B = Math.sqrt(27) / 2, N = 512;
function bend() {
  const t = new Float32Array(N), f = (u) => 1.5 * u * u - u, h = .006;
  for (let i = 0; i < N; i++) {
    const b = B + .0004 * Math.pow(75000, i / (N - 1)); let u = 1e-4, v = Math.sqrt(1 / (b * b) - u * u + u * u * u), a = 0;
    while (u > 0 && u < 1 && a < 40) { const k1 = f(u), k2 = f(u + v * h / 2), k3 = f(u + v * h / 2 + k1 * h * h / 4), k4 = f(u + v * h + k2 * h * h / 2); u += v * h + (k1 + k2 + k3) * h * h / 6; v += (k1 + 2 * k2 + 2 * k3 + k4) * h / 6; a += h; }
    t[i] = Math.max(0, a - Math.PI + 1e-4 * b);
  }
  return t;
}
const VS = `#version 300 es
out vec2 uv; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; uv = p; gl_Position = vec4(p * 2. - 1., 0, 1); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 uv; out vec4 o; uniform sampler2D page, turn; uniform vec2 at, wh; uniform float span, rs, far;
vec3 look(vec2 w, float l) { vec2 q = (at + w) / wh; return textureLod(page, 1. - abs(1. - mod(q, 2.)), l).rgb; }
vec4 one(vec2 d, float l) {
  float r = length(d), b = r / rs, px = 1. / rs; vec2 n = d / max(r, 1e-4);
  if (b < ${B.toFixed(6)} - px) return vec4(0, 0, 0, 1);
  float x = log(max(b - ${B.toFixed(6)}, .0004) / .0004) / log(75000.), i = clamp(x, 0., 1.) * ${N - 1}.; int k = int(i);
  float a = mix(texelFetch(turn, ivec2(k, 0), 0).r, texelFetch(turn, ivec2(min(k + 1, ${N - 1}), 0), 0).r, fract(i));
  /* Nothing is moved in the rim where the copy fades into the page itself,
     or every letter there would be seen twice. */
  float w = smoothstep(span * .86, span * .36, r); vec3 c = a < 1.45 ? look(n * (r - far * tan(a) * w), l) : look(-n * far * (3. + 9. * fract(a * .7)), l);
  float e = b - ${B.toFixed(6)}; c *= smoothstep(0., .3, e); c += vec3(1., .80, .58) * exp(-abs(e - .07) / .032) * .95;
  c = mix(vec3(0), c, smoothstep(-px, px, e)); float al = smoothstep(span, span * .88, r); return vec4(c * al, al);
}
void main() {
  vec2 d = vec2(uv.x * 2. - 1., 1. - uv.y * 2.) * span; vec2 q = vec2(dFdx(d.x), dFdy(d.y)) / 4.;
  /* Close in, the whole view is squeezed into a few pixels: sixteen looks there. */
  if (length(d) > rs * 7.) { o = one(d, 0.); return; }
  float l = 2. * smoothstep(rs * 7., rs * 3.5, length(d)); o = vec4(0); for (int i = 0; i < 16; i++) o += one(d + q * (vec2(i & 3, i >> 2) - 1.5), l) / 16.;
}`;

async function start() {
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", { alpha: true, antialias: false }); if (!gl) return;
  const url = getComputedStyle(scene.querySelector(".poster")).backgroundImage.slice(5, -2), still = new Image(); still.src = url; await Promise.all([still.decode(), document.fonts.ready]);
  const prog = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(prog, x); }
  gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return; gl.useProgram(prog);
  const U = {}; for (const n of ["page", "turn", "at", "wh", "span", "rs", "far"]) U[n] = gl.getUniformLocation(prog, n);
  const set = (min) => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); };
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, N, 1, 0, gl.RED, gl.FLOAT, bend()); set(gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.uniform1i(U.turn, 1);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.uniform1i(U.page, 0);

  let W, H, S, span;
  /* The opening as it stands: the still, the shade from first.css, and the
     sentence line for line where the browser put it. */
  const copy = () => {
    W = hero.clientWidth; H = hero.clientHeight; const d = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(W, H)), k = document.createElement("canvas"), x = k.getContext("2d"); k.width = W * d; k.height = H * d; x.scale(d, d);
    const q = Math.max(W / still.naturalWidth, H / still.naturalHeight); x.imageSmoothingQuality = "high"; const low = parseFloat(getComputedStyle(scene.querySelector(".poster")).backgroundPositionY) / 100;   /* a low window shows its foot */ x.drawImage(still, (W - still.naturalWidth * q) / 2, (H - still.naturalHeight * q) * low, still.naturalWidth * q, still.naturalHeight * q);
    const g = x.createLinearGradient(0, H, 0, 0), shade = getComputedStyle(scene, "::after").backgroundImage.match(/rgba?\([^)]*\) [\d.]+%/g) || []; for (const s of shade) { const m = s.match(/(rgba?\([^)]*\)) ([\d.]+)%/); g.addColorStop(m[2] / 100, m[1]); } if (shade.length) { x.fillStyle = g; x.fillRect(0, 0, W, H); }
    const O = hero.getBoundingClientRect(), walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT), r = document.createRange();
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || !n.parentElement.offsetParent) continue; const s = getComputedStyle(n.parentElement); x.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; x.letterSpacing = s.letterSpacing === "normal" ? "0px" : s.letterSpacing; x.fillStyle = s.color; x.shadowColor = "rgb(0 0 0 / .28)"; x.shadowBlur = 24 * d; x.shadowOffsetY = d;
      const m = x.measureText("x"), up = m.fontBoundingBoxAscent, dn = m.fontBoundingBoxDescent; let from = 0, box = null; const line = (to) => { const t = n.data.slice(from, to).replace(/\s+/g, " ").trimEnd(); if (box && t) x.fillText(t, box.left - O.left, (box.top + box.bottom) / 2 - O.top + (up - dn) / 2); };
      for (let i = 0; i < n.data.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getClientRects()[0]; if (!c || !c.width) continue; if (!box || Math.abs(c.top - box.top) > 4) { line(i); from = i; box = c; } } line(n.data.length);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, k); gl.generateMipmap(gl.TEXTURE_2D); set(gl.LINEAR_MIPMAP_LINEAR);
    S = Math.max(9, Math.min(24, Math.min(W, H) * .026)); span = Math.round(Math.min(S * 24, W * .9)); const cd = Math.min(devicePixelRatio || 1, 2, 1400 / (span * 2)); canvas.width = canvas.height = span * 2 * cd; canvas.style.width = canvas.style.height = span * 2 + "px";
  };
  canvas.className = "hole"; canvas.setAttribute("aria-hidden", "true"); copy(); hero.insertBefore(canvas, hero.querySelector(".hero-foot"));
  const p = { x: W * 1.05, y: H * .16, u: 0, v: 0 }; let goal = null, mass = calm ? 1 : 0, last = 0, raf = 0, t0 = 0; if (calm) { p.x = W * .74; p.y = H * .36; }
  /* On whole pixels, so what is not bent is as sharp as the page under it. */
  const draw = () => { const q = devicePixelRatio || 1, X = Math.round((p.x - span) * q) / q, Y = Math.round((p.y - span) * q) / q; canvas.style.transform = `translate(${X}px,${Y}px)`; gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(U.at, X + span, Y + span); gl.uniform2f(U.wh, W, H); gl.uniform1f(U.span, span); gl.uniform1f(U.rs, Math.max(.5, S * mass)); gl.uniform1f(U.far, S * mass * 13); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  const tick = (now) => {
    raf = 0; if (document.hidden) return; raf = requestAnimationFrame(tick); const dt = Math.min(.04, (now - last) / 1000 || .016); last = now; t0 ||= now; const t = (now - t0) / 1000;
    const g = goal || { x: W * (.71 + .07 * Math.sin(t * .3)), y: H * (.44 + .06 * Math.sin(t * .43)) }, k = goal ? 30 : 1.6, z = goal ? 10 : 2.4;
    p.u += ((g.x - p.x) * k - p.u * z) * dt; p.v += ((g.y - p.y) * k - p.v * z) * dt; p.x += p.u * dt; p.y += p.v * dt; mass += (1 - mass) * (1 - Math.exp(-dt * 1.8)); draw();
  };
  const wake = () => { if (!raf && !calm) { last = 0; raf = requestAnimationFrame(tick); } };
  const point = (e) => { const b = hero.getBoundingClientRect(); goal = { x: e.clientX - b.left, y: e.clientY - b.top }; if (calm) { p.x = goal.x; p.y = goal.y; draw(); } };
  hero.addEventListener("pointermove", point); hero.addEventListener("pointerdown", point); document.addEventListener("visibilitychange", wake);
  let wait; const again = () => { clearTimeout(wait); wait = setTimeout(() => { copy(); draw(); }, 60); }; addEventListener("resize", again); new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
  canvas.addEventListener("webglcontextlost", () => { cancelAnimationFrame(raf); canvas.remove(); });
  calm ? draw() : wake();
}
/* After the page has come to rest: the copy must match what is standing. */
if (hero && words) addEventListener("load", () => setTimeout(() => start().catch(() => {}), 650));
