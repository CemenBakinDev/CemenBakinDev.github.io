/* The page about the net (nett.html): what the learner in net-worker.js knows,
   drawn by the graphics card. The whole net is run for every pixel shown, so
   the picture, the neurons and what lies outside the frame are never stored
   anywhere: they are the 8 515 numbers, asked. */
const F = 32, H = 64, O = 3, NP = 64 * 64 + 64 + 64 * 64 + 64 + 64 * 3 + 3, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = $("#net"), calm = matchMedia("(prefers-reduced-motion: reduce)").matches, small = matchMedia("(max-width: 40rem)").matches;
const nb = () => document.documentElement.dataset.lang !== "en", t = (n, e) => (nb() ? n : e), num = (v, d = 0) => { const s = v.toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0"); return nb() ? s.replace(".", ",") : s; };

const VEC = Math.ceil(NP / 4), HEAD = `#version 300 es
precision highp float; precision highp int; layout(std140) uniform Net{ vec4 p[${VEC}]; }; layout(std140) uniform Off{ vec4 m[32]; }; uniform vec2 w[${F}]; uniform float asp; uniform vec4 win; in vec2 uv; out vec4 o;
vec4 S(vec4 v){ return max(v,v*.05); }
vec4 h[16], g[16]; float W3(int i){ return p[i>>2][i&3]; }
void net(vec2 q, bool deep){ q=(q*2.-1.)*vec2(asp,1.); vec4 x[16]; for(int i=0;i<8;i++){ vec4 a=vec4(dot(q,w[i*4]),dot(q,w[i*4+1]),dot(q,w[i*4+2]),dot(q,w[i*4+3])); x[i]=sin(a); x[i+8]=cos(a); }
 for(int j=0;j<16;j++){ vec4 s=p[1024+j]; for(int i=0;i<16;i++){ vec4 v=x[i]; int k=j*64+i; s+=vec4(dot(p[k],v),dot(p[k+16],v),dot(p[k+32],v),dot(p[k+48],v)); } h[j]=S(s)*m[j]; } if(!deep) return;
 for(int j=0;j<16;j++){ vec4 s=p[2064+j]; for(int i=0;i<16;i++){ vec4 v=h[i]; int k=1040+j*64+i; s+=vec4(dot(p[k],v),dot(p[k+16],v),dot(p[k+32],v),dot(p[k+48],v)); } g[j]=S(s)*m[16+j]; } }
`;
const VS = `#version 300 es
out vec2 uv; void main(){ vec2 a=vec2(gl_VertexID&1,gl_VertexID>>1)*2.; uv=vec2(a.x,1.-a.y); gl_Position=vec4(a*2.-1.,0,1); }`;
const PIC = HEAD + `void main(){ net(uv*win.zw+win.xy,true); vec3 y=vec3(p[2128].xyz); for(int i=0;i<16;i++) y+=vec3(dot(p[2080+i],g[i]),dot(p[2096+i],g[i]),dot(p[2112+i],g[i])); o=vec4(1./(1.+exp(-y)),1); }`;
/* Every neuron's own picture: blue where it is silent, warm where it answers. */
const CELL = HEAD + `uniform vec2 grid; uniform float deep; uniform float top[64]; void main(){ vec2 c=floor(uv*grid), q=fract(uv*grid); int id=int(c.x+c.y*grid.x); if(id>63){ o=vec4(0); return; } net(q,deep>.5); float v=deep>.5?g[id>>2][id&3]:h[id>>2][id&3]; v/=top[id]; vec3 a=vec3(.055,.09,.17), b=vec3(.16,.33,.62), d=vec3(1.,.70,.33), e=vec3(1.,.95,.84); float k=clamp(v,0.,1.); vec3 z=k<.35?mix(a,b,k/.35):k<.75?mix(b,d,(k-.35)/.4):mix(d,e,(k-.75)/.25); o=vec4(z,1); }`;

function start() {
  const cv = document.createElement("canvas"), gl = cv.getContext("webgl2", { alpha: true, antialias: false, preserveDrawingBuffer: true }); if (!gl || !window.Worker) throw new Error("no WebGL2");
  const prog = (fs) => { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(k); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.linkProgram(p); gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "Net"), 0); gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "Off"), 1); return { p, u: (k) => gl.getUniformLocation(p, k) }; };
  const pic = prog(PIC), cell = prog(CELL), ubo = (i, n) => { const b = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, b); gl.bufferData(gl.UNIFORM_BUFFER, n, gl.DYNAMIC_DRAW); gl.bindBufferBase(gl.UNIFORM_BUFFER, i, b); return b; }, bp = ubo(0, VEC * 16), bm = ubo(1, 32 * 16); gl.bindVertexArray(gl.createVertexArray());
  const m1 = new Float32Array(H).fill(1), m2 = new Float32Array(H).fill(1), pad = new Float32Array(VEC * 4);
  const view = $(".net-view"), main = $(".net-pic"), mx = main.getContext("2d"), tiles = $(".net-cells canvas"), tx = tiles.getContext("2d"), out = $(".net-out canvas"), ox = out.getContext("2d"), lines = $$(".net-line"), zoom = $("#net-far"), buttons = $(".net-cells .net-hit");
  const asp = small ? 1 : 16 / 9, GW = 8, GH = 8, LW = small ? 420 : 640, LH = Math.round(LW / asp); let net = null, fresh = false, on = !calm, layer = 2, probe = null, pics = 0, hist = [], marks = [], fall = null, seen = new Map(), lesson = null;
  const wk = new Worker("parts/net-worker.js?v=47");
  wk.onerror = () => root.classList.add("is-bad");
  wk.onmessage = ({ data }) => { const was = net; net = data; fresh = true; if (data.why === "new") { hist = []; marks = []; fall = null; } if (data.why === "cut" && was) { marks.push(data.step); fall = null; } if (!hist.length || data.step > hist.at(-1)[0]) hist.push([data.step, data.err]); if (hist.length > 900) hist = hist.filter((_, i) => i % 2 || i > 600); wake(); };

  /* ---- what the net shows */
  function ask(p, w, h, win = [0, 0, 1, 1]) { if (cv.width < w || cv.height < h) { cv.width = Math.max(cv.width, w); cv.height = Math.max(cv.height, h); } gl.viewport(0, cv.height - h, w, h); gl.useProgram(p.p); gl.uniform2fv(p.u("w"), net.W); gl.uniform1f(p.u("asp"), asp); gl.uniform4f(p.u("win"), ...win); }
  const bank = () => { pad.set(net.P); gl.bindBuffer(gl.UNIFORM_BUFFER, bp); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, pad); gl.bindBuffer(gl.UNIFORM_BUFFER, bm); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, new Float32Array([...m1, ...m2])); };
  /* What one drawing costs decides how sharp and how often: a card that needs
     longer gets fewer pixels and more rest, and the page stays free to scroll. */
  let q = .3, cost = 0; const dot1 = new Uint8Array(4);
  const pace = (t0) => { gl.readPixels(0, cv.height - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot1); const ms = performance.now() - t0; cost = ms; q = Math.max(.12, Math.min(1, q * Math.max(.4, Math.min(1.5, Math.sqrt(18 / Math.max(ms, 1)))))); };
  const fit = (c, w) => { w = Math.max(64, Math.round(w * Math.ceil(q * 8) / 8)); const h = Math.round(w / (c.clientWidth / c.clientHeight)); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return [c.width, c.height]; };
  /* The same sums in plain numbers, for one point. */
  const fire = (u, v) => { const P = net.P, W = net.W, X = (u * 2 - 1) * asp, Y = v * 2 - 1, x = new Float32Array(64), a = new Float32Array(H), b = new Float32Array(H), S = (s) => (s > 0 ? s : s * .05); for (let i = 0; i < F; i++) { const q = X * W[i * 2] + Y * W[i * 2 + 1]; x[i] = Math.sin(q); x[i + F] = Math.cos(q); } for (let j = 0; j < H; j++) { let s = P[4096 + j]; for (let i = 0; i < 64; i++) s += P[j * 64 + i] * x[i]; a[j] = S(s) * m1[j]; } for (let j = 0; j < H; j++) { let s = P[8256 + j]; for (let i = 0; i < 64; i++) s += P[4160 + j * 64 + i] * a[i]; b[j] = S(s) * m2[j]; } return [a, b]; };
  const tops = () => { const a = new Float32Array(H).fill(.05), b = new Float32Array(H).fill(.05); for (let i = 0; i < 60; i++) { const [p, q] = fire((i * .6180339) % 1, (i + .5) / 60); for (let j = 0; j < H; j++) { a[j] = Math.max(a[j], p[j]); b[j] = Math.max(b[j], q[j]); } } return [a, b]; };
  function paintMain() { const [w, h] = fit(main, Math.min(small ? 520 : 960, Math.round(main.clientWidth * Math.min(devicePixelRatio || 1, 2)))); ask(pic, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); mx.drawImage(cv, 0, 0, w, h, 0, 0, w, h); }
  function paintCells() { const [w, h] = fit(tiles, Math.min(1280, Math.round(tiles.clientWidth * Math.min(devicePixelRatio || 1, 2)))), k = small ? 1 : .75, W = Math.round(w * k), Hh = Math.round(h * k); ask(cell, W, Hh); gl.uniform2f(cell.u("grid"), GW, GH); gl.uniform1f(cell.u("deep"), layer - 1); gl.uniform1fv(cell.u("top"), tops()[layer - 1]); gl.drawArrays(gl.TRIANGLES, 0, 3);
    tx.clearRect(0, 0, w, h); tx.imageSmoothingQuality = "high"; const cw = w / GW, ch = h / GH, G = Math.max(2, w * .0035), off = layer === 1 ? m1 : m2, hit = probe && fire(...probe)[layer - 1], tp = hit && tops()[layer - 1];
    for (let i = 0; i < 64; i++) { const c = i % GW, r = Math.floor(i / GW), x = c * cw + G, y = r * ch + G, a = cw - 2 * G, b = ch - 2 * G; tx.save(); tx.beginPath(); tx.roundRect(x, y, a, b, G * 2.6); if (!off[i]) { tx.fillStyle = "rgb(255 255 255 / .07)"; tx.fill(); tx.strokeStyle = "rgb(255 255 255 / .45)"; tx.lineWidth = Math.max(1.5, G * .6); tx.beginPath(); tx.moveTo(x + a * .4, y + b * .36); tx.lineTo(x + a * .6, y + b * .64); tx.moveTo(x + a * .6, y + b * .36); tx.lineTo(x + a * .4, y + b * .64); tx.stroke(); tx.restore(); continue; } tx.clip(); const f = hit ? Math.max(0, Math.min(1, hit[i] / tp[i])) : 1; tx.globalAlpha = hit ? .22 + .78 * f : 1; tx.drawImage(cv, x * k, y * k, a * k, b * k, x, y, a, b); tx.globalAlpha = 1; if (hit) { tx.fillStyle = "#fff"; tx.beginPath(); tx.arc(x + probe[0] * a, y + probe[1] * b, G * (.7 + f), 0, 7); tx.fill(); } tx.restore(); }
    if (hit) $(".net-probe").textContent = t(`${[...hit].filter((v, i) => v > tp[i] * .15).length} av 64 svarer i punktet du peker på.`, `${[...hit].filter((v, i) => v > tp[i] * .15).length} of 64 answer at the point you are on.`); }
  function paintOut() { const [w, h] = fit(out, Math.min(small ? 420 : 820, Math.round(out.clientWidth * Math.min(devicePixelRatio || 1, 2)))), z = +zoom.value, a = (out.clientWidth / out.clientHeight) / asp, sx = z * Math.max(1, a), sy = z * Math.max(1, 1 / a); ask(pic, w, h, [.5 - sx / 2, .5 - sy / 2, sx, sy]); gl.drawArrays(gl.TRIANGLES, 0, 3); ox.drawImage(cv, 0, 0, w, h, 0, 0, w, h); const fw = w / sx, fh = h / sy; if (z > 1.02) { ox.strokeStyle = "rgb(255 255 255 / .9)"; ox.lineWidth = Math.max(2, w / 420); ox.beginPath(); ox.roundRect((w - fw) / 2, (h - fh) / 2, fw, fh, w / 90); ox.stroke(); } }
  const paintLine = () => lines.forEach(drawLine);
  function drawLine(line) { const lx = line.getContext("2d"), r = Math.min(devicePixelRatio || 1, 2), w = line.clientWidth, h = line.clientHeight; if (!w) return; if (line.width !== Math.round(w * r)) { line.width = w * r; line.height = h * r; } lx.setTransform(r, 0, 0, r, 0, 0); lx.clearRect(0, 0, w, h); const c = getComputedStyle(line), n = Math.max(200, hist.at(-1)?.[0] || 1), X = (s) => 2 + s / n * (w - 8), es = hist.map((q) => q[1]), lo = Math.log(Math.min(.02, ...es) * .9), hi = Math.log(Math.max(.03, ...es)), Y = (e) => 4 + (1 - (Math.log(e) - lo) / (hi - lo)) * (h - 8); lx.strokeStyle = c.getPropertyValue("--ink-3"); lx.setLineDash([2, 4]); lx.lineWidth = 1; for (const m of marks) { lx.beginPath(); lx.moveTo(X(m), 2); lx.lineTo(X(m), h - 2); lx.stroke(); } lx.setLineDash([]); lx.strokeStyle = c.getPropertyValue("--fill"); lx.lineWidth = 2.25; lx.lineJoin = "round"; lx.beginPath(); for (const [s, e] of hist) lx.lineTo(X(s), Y(e)); lx.stroke(); }

  const vis = (e) => seen.get(e) !== false && seen.has(e); let id = 0, when = 0, words = "";
  function tick(now) {
    id = 0; if (document.hidden || !net || gl.isContextLost()) return; const early = net.step < 400, gap = Math.max(early ? 60 : 125, cost * 6);
    if (!fresh) return; if (now - when < gap) { wake(); return; } when = now; fresh = false; const t0 = performance.now(); bank(); const n = pics++;
    if (vis(view)) { paintMain(); paintLine(); } if (vis(tiles)) { copy(); paintLine(); } if (vis(tiles) && (n % 2 === 0 || probe || !on)) paintCells(); if (vis(out)) paintOut(); pace(t0); say(); if (!on && q < 1 && cost < 20) again();
  }
  const wake = () => { id ||= requestAnimationFrame(tick); }, again = () => { fresh = true; when = 0; wake(); };
  function say() { const a = `${t("Steg", "Step")} ${num(net.step)}`, b = `${t("feil", "error")} ${num(Math.sqrt(net.err) * 100, 1)} %`; if (words !== a + b) { words = a + b; $(".net-step").textContent = a; $(".net-err").textContent = b; } }

  /* ---- what it is taught */
  const img = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  const sheet = () => { const c = document.createElement("canvas"); c.width = LW; c.height = LH; return c; };
  const cover = (x, im) => { const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, k = Math.max(LW / w, LH / h); x.imageSmoothingQuality = "high"; x.drawImage(im, (LW - w * k) / 2, (LH - h * k) / 2, w * k, h * k); };
  const LESSON = {
    async name(x) { await Promise.race([document.fonts.load("600 80px Inter", "Alexander Fomin"), new Promise((r) => setTimeout(r, 2500))]); const g = x.createLinearGradient(0, 0, LW, LH); g.addColorStop(0, "#0b2347"); g.addColorStop(.55, "#2b5fa8"); g.addColorStop(1, "#f0a35e"); x.fillStyle = g; x.fillRect(0, 0, LW, LH); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "alphabetic"; const s = LW * .2; x.font = `600 ${s}px Inter, sans-serif`; if ("letterSpacing" in x) x.letterSpacing = -s * .035 + "px"; x.fillText("Alexander", LW / 2, LH / 2 - s * .1); x.fillText("Fomin", LW / 2, LH / 2 + s * .86); },
    async bergen(x) { cover(x, await img("assets/bergen/poster-dusk-wide.webp")); }, async monet(x) { cover(x, await img("assets/wall-monet.webp")); },
    async own(x) { cover(x, lesson); }, async draw(x) { x.drawImage(ink, 0, 0, LW, LH); },
  };
  let turn = 0; async function teach(what, anew) { const me = ++turn, c = sheet(), x = c.getContext("2d", { willReadFrequently: true }); try { await LESSON[what](x); } catch (e) { root.classList.add("is-bad"); return; } if (me !== turn) return; root.classList.remove("is-bad"); const d = x.getImageData(0, 0, LW, LH); if (anew) { m1.fill(1); m2.fill(1); } wk.postMessage({ img: new Uint8Array(d.data.buffer), w: LW, h: LH, asp, fresh: anew, on, ...(anew ? { m1: m1.slice(), m2: m2.slice() } : {}) }); marks = anew ? [] : [...marks, net?.step || 0]; hits(); }
  let what = "name"; const radios = $$("input[name=lesson]"); radios.forEach((r) => r.addEventListener("change", () => { if (!r.checked) return; stopDraw(); file.value = ""; $(".net-file").classList.remove("is-own"); what = r.value; what === "draw" ? startDraw() : teach(what, false); }));
  const file = $(".net-file input"); file.addEventListener("change", async () => { const f = file.files[0]; if (!f) return; try { lesson = await createImageBitmap(f); } catch (e) { root.classList.add("is-bad"); return; } stopDraw(); radios.forEach((r) => (r.checked = false)); what = "own"; $(".net-file").classList.add("is-own"); teach("own", false); });

  /* ---- drawing on it */
  const paper = $(".net-paper"), px = paper.getContext("2d"); let ink = sheet(), pen = null, idle = 0, colour = "#1c5fc9";
  function startDraw() { ink = sheet(); const x = ink.getContext("2d"); x.fillStyle = "#fbf6ea"; x.fillRect(0, 0, LW, LH); paper.width = LW; paper.height = LH; px.drawImage(ink, 0, 0); root.classList.add("is-drawing"); }
  function stopDraw() { clearTimeout(idle); root.classList.remove("is-drawing"); }
  const spot = (e) => { const r = paper.getBoundingClientRect(); return [(e.clientX - r.x) / r.width * LW, (e.clientY - r.y) / r.height * LH]; }, stroke = (e) => { const q = spot(e); for (const x of [px, ink.getContext("2d")]) { x.strokeStyle = colour; x.lineWidth = LH * .06; x.lineCap = x.lineJoin = "round"; x.beginPath(); x.moveTo(...pen); x.lineTo(q[0] + .01, q[1]); x.stroke(); } pen = q; };
  paper.addEventListener("pointerdown", (e) => { paper.setPointerCapture(e.pointerId); pen = spot(e); stroke(e); clearTimeout(idle); }); paper.addEventListener("pointermove", (e) => pen && stroke(e)); for (const n of ["pointerup", "pointercancel"]) paper.addEventListener(n, () => { pen = null; clearTimeout(idle); idle = setTimeout(() => teach("draw", false), 500); });
  $$(".net-inks button").forEach((b) => b.addEventListener("click", () => { colour = b.value; $$(".net-inks button").forEach((q) => q.setAttribute("aria-pressed", q === b)); }));
  $(".net-done").onclick = () => { stopDraw(); teach("draw", false); };

  /* ---- hands on it */
  const play = $(".net-play"), label = () => { play.innerHTML = on ? t("Pause", "Pause") : t("La det lære", "Let it learn"); }; play.onclick = () => { on = !on; wk.postMessage({ on }); label(); };
  $(".net-new").onclick = () => { if (!on) { on = true; label(); } teach(what, true); };
  function hits() { const off = layer === 1 ? m1 : m2; $$("button", buttons).forEach((b, i) => { b.setAttribute("aria-pressed", !off[i]); b.setAttribute("aria-label", t(`Nevron ${i + 1}, ${off[i] ? "på" : "av"}`, `Neuron ${i + 1}, ${off[i] ? "on" : "off"}`)); }); const n = [...m1, ...m2].filter((v) => !v).length; $(".net-heal").disabled = !n; $(".net-count").textContent = n ? t(`${n} av 128 er slått av.`, `${n} of 128 are off.`) : ""; }
  const cutSend = () => { if (net) fall = { at: net.step, from: net.err }; wk.postMessage({ m1: m1.slice(), m2: m2.slice() }); hits(); again(); };
  buttons.style.gridTemplateColumns = `repeat(${GW}, 1fr)`; buttons.innerHTML = Array.from({ length: 64 }, (_, i) => `<button type="button" data-i="${i}" tabindex="${i ? -1 : 0}"></button>`).join("");
  buttons.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; const off = layer === 1 ? m1 : m2; off[b.dataset.i] = off[b.dataset.i] ? 0 : 1; cutSend(); });
  buttons.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: GW, ArrowUp: -GW }[e.key], i = +e.target.dataset.i + d; if (!d || i < 0 || i > 63) return; e.preventDefault(); e.target.tabIndex = -1; const n = buttons.children[i]; n.tabIndex = 0; n.focus(); });
  $(".net-hurt").onclick = () => { const live = []; for (const [k, m] of [[1, m1], [2, m2]]) m.forEach((v, i) => v && live.push([m, i])); for (let n = 0; n < 24 && live.length > 24; n++) { const [m, i] = live.splice(Math.random() * live.length | 0, 1)[0]; m[i] = 0; } cutSend(); }; $(".net-heal").onclick = () => { m1.fill(1); m2.fill(1); cutSend(); };
  $$("input[name=layer]").forEach((r) => r.addEventListener("change", () => { if (r.checked) { layer = +r.value; hits(); again(); } }));
  const point = (e, box) => { const r = box.getBoundingClientRect(); probe = [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height]; if (probe.some((v) => v < 0 || v > 1)) probe = null; mark(); again(); }, clear = () => { probe = null; $(".net-probe").textContent = ""; mark(); again(); }, dot = $(".net-dot"), mark = () => { dot.hidden = !probe; if (probe) dot.style.cssText = `left:${probe[0] * 100}%;top:${probe[1] * 100}%`; };
  const mini = $(".net-mini"); mini.addEventListener("pointermove", (e) => point(e, mini)); mini.addEventListener("pointerdown", (e) => point(e, mini)); mini.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && clear());
  zoom.addEventListener("input", () => { zoom.style.setProperty("--at", (zoom.value - 1) / 4 * 100 + "%"); again(); }); zoom.style.setProperty("--at", (zoom.value - 1) / 4 * 100 + "%");

  const io = new IntersectionObserver((es) => { es.forEach((e) => seen.set(e.target, e.isIntersecting)); const any = [...seen.values()].some(Boolean); if (on) wk.postMessage({ on: any && !document.hidden }); again(); }, { rootMargin: "20% 0px" }); for (const e of [view, tiles, out]) io.observe(e); document.addEventListener("visibilitychange", () => { if (on) wk.postMessage({ on: !document.hidden }); if (!document.hidden) again(); });
  new ResizeObserver(again).observe(main); new MutationObserver(() => { label(); hits(); words = ""; again(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang", "data-theme"] });
  /* The small copy of the picture beside the neurons is the picture itself. */
  const cx = mini.querySelector("canvas").getContext("2d"), copy = () => { const c = cx.canvas; if (main.width) { if (c.width !== 480) { c.width = 480; c.height = Math.round(480 / asp); } if (!vis(view)) paintMain(); cx.drawImage(main, 0, 0, c.width, c.height); } };
  root.style.setProperty("--asp", asp); root.classList.add("is-on"); label(); hits(); if (calm) { on = false; label(); } teach("name", true);
  window.__net = { get net() { return net; }, m1, m2, teach, cutSend, get hist() { return hist; }, sheet: async (w) => { const c = sheet(); await LESSON[w](c.getContext("2d")); return c; }, main };
}
if (root) try { start(); } catch (e) { root.classList.remove("is-on"); console.info("The net does not run here:", e.message); }
