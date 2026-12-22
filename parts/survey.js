/* "Not a video. Not a photograph.": what it is instead, shown. The points
   come down onto the map as the card scrolls into place, and a drag turns
   the city. Nothing moves unless the reader does, and a frame is only drawn
   when something changed, so it costs nothing while it is only looked at.
   A still from this same code is in the page underneath, for whoever has no
   WebGL2, no script or a data saver on. */

const card = document.getElementById("survey");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const saving = navigator.connection && navigator.connection.saveData;

if (card && !saving && window.Worker && window.DecompressionStream) {
  const near = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { near.disconnect(); start().catch(() => {}); } }, { rootMargin: "120% 0px" });
  near.observe(card);
}

const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 c;
uniform vec4 rot; uniform vec4 view; uniform float t, px; out vec3 col;
void main() {
  float h = fract(sin(float(gl_VertexID) * 12.9898) * 43758.5453);
  /* From the middle outwards, each point falls the last stretch and stops. */
  float e = clamp(t * 1.9 - h * .35 - length(p.xz) * .55, 0., 1.); e = 1. - pow(1. - e, 3.);
  vec3 q = vec3(p.x, p.y * 1.35 + (1. - e) * (.5 + h * .7), p.z);
  q = vec3(rot.x * q.x + rot.y * q.z, q.y, rot.x * q.z - rot.y * q.x);
  q = vec3(q.x, rot.z * q.y - rot.w * q.z, rot.w * q.y + rot.z * q.z) * view.z;
  float z = 3.1 - q.z; vec2 s = q.xy * 1.9 / z; s.x /= view.x; s.y += view.y;
  gl_Position = e <= 0. || z < .1 ? vec4(2, 2, 2, 1) : vec4(s, z / 4. - 1., 1);
  gl_PointSize = max(1., px * 3.1 / z);
  float fog = clamp(1.55 - (z - 1.5) * .38, .22, 1.12);
  col = c.rgb * fog * (.35 + .65 * e);
}`;
const FS = `#version 300 es
precision mediump float; in vec3 col; out vec4 o; void main() { o = vec4(col, 1); }`;

async function start() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return;
  const small = innerWidth < 640, want = small ? 130000 : 320000;
  const worker = new Worker(new URL("survey-worker.js?v=47", import.meta.url));
  const got = await new Promise((ok, no) => { worker.onmessage = (e) => (e.data.error ? no(new Error(e.data.error)) : ok(e.data)); worker.onerror = no; worker.postMessage({ base: new URL("../assets/bergen/", import.meta.url).href, count: want }); });
  worker.terminate();

  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
  gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog); const u = (n) => gl.getUniformLocation(prog, n), U = { rot: u("rot"), view: u("view"), t: u("t"), px: u("px") };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, got.points, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, true, 10, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 10, 6);
  gl.enable(gl.DEPTH_TEST); gl.clearColor(10 / 255, 13 / 255, 20 / 255, 1);

  const hold = card.querySelector(".survey-view"); canvas.setAttribute("aria-hidden", "true"); hold.append(canvas); card.classList.add("is-live");
  let turn = 0, tilt = 0, spin = 0, seen = calm.matches ? 1 : 0, raf = 0, last = 0, held = null, dirty = true;
  const size = () => { /* Always twice the points' own grid: they shimmer as they turn otherwise. */ const d = 2; canvas.width = hold.clientWidth * d; canvas.height = hold.clientHeight * d; dirty = true; wake(); };
  /* 0 as the card's top edge enters, 1 when its middle is near the screen's. */
  const goal = () => { if (calm.matches || held || turn) return 1; const r = card.getBoundingClientRect(); return Math.min(1, Math.max(0, (innerHeight * .92 - r.top) / (innerHeight * .4 + r.height * .45))); };
  const frame = (now) => {
    raf = 0; const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    /* What has landed stays: scrolling back up does not lift the city again. */
    const g = Math.max(seen, goal()), step = (g - seen) * (1 - Math.exp(-dt * 6)); if (step > 1e-4) { seen += step; dirty = true; }
    if (!held && Math.abs(spin) > .002) { turn += spin * dt; spin *= Math.exp(-dt * 3.2); dirty = true; }
    if (dirty) {
      dirty = false; const a = 2.5 + turn + (1 - seen) * .5, b = .47 + tilt, w = canvas.width / canvas.height;
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(U.rot, Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)); gl.uniform4f(U.view, w, w < 1.2 ? .14 : .16, w < 1.2 ? 1.95 : Math.min(2.6, 1.32 * w), 0);
      gl.uniform1f(U.t, seen); gl.uniform1f(U.px, canvas.height / 760); gl.drawArrays(gl.POINTS, 0, got.count); wake();
    }
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  size(); new ResizeObserver(size).observe(hold); addEventListener("scroll", () => { if (seen < .999) wake(); }, { passive: true });
  hold.addEventListener("pointerdown", (e) => { if (e.button) return; held = { x: e.clientX, y: e.clientY, t: e.timeStamp }; spin = 0; hold.setPointerCapture(e.pointerId); });
  hold.addEventListener("pointermove", (e) => {
    if (!held) return; const dx = (e.clientX - held.x) / hold.clientWidth * 2.6, dt = Math.max(1, e.timeStamp - held.t) / 1000; turn += dx; spin = Math.max(-3, Math.min(3, spin * .6 + dx / dt * .4));
    if (e.pointerType !== "touch") tilt = Math.max(-.3, Math.min(.75, tilt + (e.clientY - held.y) / hold.clientHeight * 1.2));
    held = { x: e.clientX, y: e.clientY, t: e.timeStamp }; dirty = true; if (Math.abs(dx) > .002) card.classList.add("is-turned"); wake();
  });
  const drop = (e) => { if (held && (calm.matches || e.timeStamp - held.t > 90)) spin = 0; held = null; wake(); };
  hold.addEventListener("pointerup", drop); hold.addEventListener("pointercancel", drop);
  canvas.addEventListener("webglcontextlost", () => { canvas.remove(); card.classList.remove("is-live"); });
}
