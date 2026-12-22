/* The renderer. WebGL2, no libraries.

   One frame is five passes:
     0. the waves: a spectrum advanced in time and turned into the surface
        by an FFT (ocean.js, and SPECTRUM_FS and its kin in shaders.js);
     1. the world mirrored in the water plane, at half resolution;
     2. the world itself: water, terrain, then the sky behind them and the
        lights added over it, into a float buffer;
     3. the last frames gathered into one, at the page's resolution
        (RESOLVE_FS), and a bloom chain on that, down and up;
     4. the final pass to the canvas: exposure, tone, rain on the glass.
   Two more run only when something has moved: the sky-view table when the
   sun or moon has, and the shadow field when the key light has.

   The camera sits on a polar grid: rings of vertices around it, spaced
   exponentially outward, so the mesh is dense where the terrain is near and
   sparse where it is far, at about one vertex per data cell on screen. */

import * as S from "./shaders.js?v=55";
import { ATTRS } from "./gl.js?v=55";
import * as O from "./ocean.js?v=55";
import * as RN from "./rain.js?v=55";

const HALF_FLOAT = 0x140b;
const NO_FLASH = new Float32Array(3);
const NO_WB = new Float32Array([1, 1, 1]);
const NO_CARS = new Float32Array(18);
const DRY = new Float32Array(4);
/* Rockets in the air at once, and sparks per rocket. */
export const FW_MAX = 128, FW_SPARKS = 160, FW_TRAIL = 4;
/* Fløibanen: two cars, five faces each (no floor), two triangles a face. */
export const CAR_VERTS = 2 * 5 * 6;

/* Where in its pixel each frame looks: sixteen spots that fill it evenly
   (Halton, bases 2 and 3), as offsets from the middle. */
const JITTER = Array.from({ length: 16 }, (_, i) => [2, 3].map((b) => {
  let v = 0, f = 1 / b;
  for (let n = i + 1; n > 0; n = Math.floor(n / b), f /= b) v += f * (n % b);
  return v - 0.5;
}));

/* How much stronger a lamp shines in the mirror (shaders.js: uColumn): not at
   all on a calm fjord, which shows it as it is, nor under the opening's aurora. */
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function columnGain(f) {
  if (f.storm || !f.sea) return 1;
  /* The more the wind spreads them; on nearly still water they need no help. */
  return 1 + COLUMN * ramp(1.8, 6.5, f.sea.U) * (1 + ramp(3, 12, f.sea.U)) * ramp(0, 0.4, f.night) * (1 + Math.min(1, f.rain ? f.rain.u[0] : 0));
}
const COLUMN = 7;
/* Halvings of the streaks' copies that the water reads. */
const MIPS = 4;

export class Renderer {
  constructor(canvas, data) {
    const gl = canvas.getContext("webgl2", ATTRS);
    if (!gl) throw new Error("no webgl2");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("no float render targets");
    this.floatLinear = !!gl.getExtension("OES_texture_float_linear");
    /* The GPU's own time for a frame, where the browser gives it (Chrome on
       a desktop does): the scene goes above the screen's resolution on what
       this says, never on a guess (scene.js: the scaler). Read a few frames
       late, never waited for. */
    this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.timing = [];
    this.gpuTimes = [];
    this.gl = gl;
    this.canvas = canvas;
    this.data = data;
    this.lost = false;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });

    const g = data.grid;
    this.grid = [g.w * g.res / 2, g.h * g.res / 2, g.w * g.res, g.h * g.res];

    this.progs = {
      lut: this.program(S.FULL_VS, S.SKY_LUT_FS),
      normal: this.program(S.FULL_VS, S.NORMAL_FS),
      shadow: this.program(S.FULL_VS, S.SHADOW_FS),
      bsh: this.program(S.BSH_VS, S.BSH_FS),
      fogBake: this.program(S.FULL_VS, S.FOG_BAKE_FS),
      rainBake: this.program(S.FULL_VS, S.RAIN_BAKE_FS),
      oceanSpec: this.program(S.FULL_VS, S.SPECTRUM_FS),
      oceanFFT: this.program(S.FULL_VS, S.FFT_FS),
      oceanSurf: this.program(S.FULL_VS, S.SURFACE_FS),
      oceanCtl: this.program(S.FULL_VS, S.FOAM_CTL_FS),
      streak: this.program(S.FULL_VS, S.STREAK_FS),
      half: this.program(S.FULL_VS, S.HALF_FS),
      puff: this.program(S.FULL_VS, S.PUFF_FS),
      cloud: this.program(S.FULL_VS, S.CLOUD_FS),
      sky: this.program(S.FAR_VS, S.SKY_FS),
      stars: this.program(S.STAR_VS, S.STAR_FS),
      curtain: this.program(S.CURTAIN_VS, S.CURTAIN_FS),
      terrain: this.program(S.TERRAIN_VS, S.TERRAIN_FS),
      water: this.program(S.TERRAIN_VS, S.WATER_FS),
      build: this.program(S.BUILD_VS, S.BUILD_FS),
      tree: this.program(S.TREE_VS, S.TREE_FS),
      lum: this.program(S.FULL_VS, S.LUM_FS),
      adapt: this.program(S.FULL_VS, S.ADAPT_FS),
      win: this.program(S.WIN_VS, S.WIN_FS),
      decor: this.program(S.DECOR_VS, S.GLOW_FS),
      street: this.program(S.STREET_VS, S.LAMP_FS),
      fw: this.program(S.FW_VS, S.GLOW_FS),
      flag: this.program(S.FLAG_VS, S.FLAG_FS),
      car: this.program(S.CAR_VS, S.CAR_FS),
      name: this.program(S.NAME_VS, S.NAME_FS),
      resolve: this.program(S.FULL_VS, S.RESOLVE_FS),
      mirror: this.program(S.FULL_VS, S.MIRROR_FS),
      down: this.program(S.FULL_VS, S.DOWN_FS),
      up: this.program(S.FULL_VS, S.UP_FS),
      final: this.program(S.FULL_VS, S.FINAL_FS),
      shadeNeed: this.program(S.FULL_VS, S.SHADE_NEED_FS),
      shadeCount: this.program(S.FULL_VS, S.SHADE_COUNT_FS),
      shadeSolve: this.program(S.FULL_VS, S.SHADE_SOLVE_FS),
      shadePick: this.program(S.FULL_VS, S.SHADE_PICK_FS),
      shade: this.program(S.FULL_VS, S.SHADE_FS),
    };

    this.vaoEmpty = gl.createVertexArray();
    this.decorMesh = null;
    this.streetMesh = null;
    this.flagMesh = null;
    this.size = [0, 0];
    this.lastLUT = null;
    this.lastShadow = null;
  }

  /* The rest of the setup, in pieces with a breath between them, so a tap
     or a scroll while the scene loads is answered within a frame or two
     instead of waiting for all of it. */
  async init() {
    const breathe = () => new Promise((r) => setTimeout(r, 0));
    await breathe();
    this.textures();
    await breathe();
    this.meshes();
    await breathe();
    this.bakeNormals();
    this.fireworksBuffer();
    this.planetBuffer();
    this.carBuffer();
    return this;
  }

  /* ---------------------------------------------------------------- setup */

  program(vs, fs) {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        const lines = src.split("\n").map((l, i) => `${i + 1}: ${l}`);
        const m = /0:(\d+)/.exec(log);
        const at = m ? lines.slice(Math.max(0, +m[1] - 3), +m[1] + 2).join("\n") : "";
        throw new Error("shader: " + log + "\n" + at);
      }
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    /* Fixed attribute slots, so the terrain and water programs can share one
       vertex array. Binding a name a shader does not have is harmless. */
    gl.bindAttribLocation(p, 0, "aXZ");
    gl.bindAttribLocation(p, 0, "aDir");
    gl.bindAttribLocation(p, 1, "aMag");
    gl.bindAttribLocation(p, 0, "aPos");
    gl.bindAttribLocation(p, 1, "aNrm");
    gl.bindAttribLocation(p, 2, "aUV");
    gl.bindAttribLocation(p, 3, "aDim");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  /* The town's light for the fog: the lit-area map averaged into 200 m
     cells and blurred over about half a kilometre, so at night fog glows
     where there are lamps under it and stays dark over the open fjord.
     Scaled so the centre of town reads about 1. */
  glowMap(g, lights) {
    const F = 8, w = Math.ceil(g.w / F), h = Math.ceil(g.h / F);
    let a = new Float32Array(w * h);
    for (let y = 0; y < g.h; y++) {
      const row = ((y / F) | 0) * w;
      for (let x = 0; x < g.w; x++) a[row + ((x / F) | 0)] += lights[y * g.w + x];
    }
    const box = (src, r, dx, dy) => {
      const out = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let sum = 0, n = 0;
        for (let k = -r; k <= r; k++) {
          const xx = x + k * dx, yy = y + k * dy;
          if (xx >= 0 && xx < w && yy >= 0 && yy < h) { sum += src[yy * w + xx]; n++; }
        }
        out[y * w + x] = sum / n;
      }
      return out;
    };
    a = box(box(a, 2, 1, 0), 2, 0, 1);
    const sorted = Float32Array.from(a).sort();
    const ref = sorted[Math.floor(sorted.length * 0.995)] || 1;
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(255 * Math.min(1, a[i] / ref));
    const gl = this.gl;
    return this.tex(w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, out, gl.LINEAR, gl.CLAMP_TO_EDGE);
  }

  tex(w, h, internal, format, type, data, filter, wrap) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }

  target(w, h, depth, internal) {
    const gl = this.gl;
    const internalFormat = internal || gl.RGBA16F;
    const t = this.tex(w, h, internalFormat, internalFormat === gl.R8 ? gl.RED : gl.RGBA,
      internalFormat === gl.RGBA16F ? HALF_FLOAT : gl.UNSIGNED_BYTE, null, gl.LINEAR, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    let rb = null;
    let z = null;
    if (depth === "read") {
      z = this.tex(w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null, gl.NEAREST, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, z, 0);
    } else if (depth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error("framebuffer incomplete");
    return { t, fb, rb, z, w, h };
  }

  free(tg) {
    if (!tg) return;
    const gl = this.gl;
    gl.deleteTexture(tg.t);
    gl.deleteFramebuffer(tg.fb);
    (tg.mips || []).forEach((m) => this.free(m));
    if (tg.rb) gl.deleteRenderbuffer(tg.rb);
    if (tg.z) gl.deleteTexture(tg.z);
  }

  textures() {
    const gl = this.gl, d = this.data, g = d.grid;
    const filt = this.floatLinear ? gl.LINEAR : gl.NEAREST;
    this.tHeight = this.tex(g.w, g.h, gl.R32F, gl.RED, gl.FLOAT, d.heights, filt, gl.CLAMP_TO_EDGE);
    if (!this.floatLinear) {
      /* Half floats filter everywhere WebGL2 runs; half a metre of precision
         at the summits is invisible. */
      const half = new Uint16Array(d.heights.length);
      for (let i = 0; i < half.length; i++) half[i] = toHalf(d.heights[i]);
      gl.deleteTexture(this.tHeight);
      this.tHeight = this.tex(g.w, g.h, gl.R16F, gl.RED, HALF_FLOAT, half, gl.LINEAR, gl.CLAMP_TO_EDGE);
    }
    this.tLights = this.tex(g.w, g.h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, d.lights, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.tCanopy = this.tex(g.w, g.h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, d.canopy, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.tGlow = this.glowMap(g, d.lights);

    const n = new Uint8Array(256 * 256 * 4);
    let s = 1234567;
    for (let i = 0; i < n.length; i++) { s = (s * 1103515245 + 12345) >>> 0; n[i] = s >>> 24; }
    this.tNoise = this.tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, n, gl.LINEAR, gl.REPEAT);

    this.lut = this.target(192, 108, false);
    /* Mirrored past the grid's edge, so the farthest fog has shapes too. */
    this.fogMap = this.target(1024, 1024, false, gl.RGBA8);
    gl.bindTexture(gl.TEXTURE_2D, this.fogMap.t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    this.lastFog = null;
    this.fogJob = null;
    /* The rain as the camera sees it (rain.js), and summed along the lines
       of sight (RAIN_BAKE_FS). */
    this.tRate = this.tex(RN.W, RN.H, gl.R16F, gl.RED, gl.FLOAT, new Float32Array(RN.W * RN.H), gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.rainMap = this.target(512, 96, false);
    this.lastRain = null;
    this.rainJob = null;
    /* The clouds (CLOUD_FS): two maps shown and one being drawn. */
    this.puff = this.puffs(64);
    this.clouds = [0, 1, 2].map(() => this.target(2048, 704, false));
    this.cloudJob = null;
    this.cloudKey = null;
    this.cloudFade = 1;
    this.cloudShow = 0;
    this.lum = this.target(64, 32, false);
    gl.bindTexture(gl.TEXTURE_2D, this.lum.t);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    this.lumLevel = Math.log2(64);
    /* The adapted exposure (log10), two 1x1 float targets read and written
       in turn. Full float: in half float an easing step of a few thousandths
       rounds to nothing, and the exposure would stall short of its target. */
    this.exp = [0, 1].map(() => {
      const t = this.tex(1, 1, gl.RG32F, gl.RG, gl.FLOAT, null, gl.NEAREST, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { t, fb };
    });
    this.expCur = 0;

    this.oceanSetup();
    this.normal = this.target(g.w, g.h, false, gl.RGBA8);
    this.shadow = this.target(g.w / 2, g.h / 2, false, gl.R8);
  }

  meshes() {
    const gl = this.gl;
    const c = this.data.camera;
    this.water = null;
    this.setSpan(110);

    /* Buildings. */
    {
      const b = this.data.buildings;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, b.verts, gl.STATIC_DRAW);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
      }
      const db = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, db);
      gl.bufferData(gl.ARRAY_BUFFER, b.dims, gl.STATIC_DRAW);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, b.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      /* The same vertices with only what the camera sees, nearest first
         (scene.js: buildingMesh). */
      const eye = gl.createVertexArray();
      gl.bindVertexArray(eye);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, db);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.UNSIGNED_SHORT, false, 8, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      const both = new Uint32Array(b.near.length + b.plain.length);
      both.set(b.near); both.set(b.plain, b.near.length);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, both, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.buildMesh = { vao, count: b.idx.length, eye, near: b.near.length, plain: b.plain.length };

      /* The buildings' shadow map (BSH_VS): depth from the key light, 16 bit,
         compared in the lookup so the edge comes out soft. 4096 by 2048
         over the town is about 2 m a texel (16 MB); a phone, whose town is
         a third as wide on screen, gets a quarter of that. */
      const phone = typeof screen !== "undefined" && Math.min(screen.width, screen.height) < 600;
      const big = !phone && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096;
      const bw = big ? 4096 : 2048, bh = bw / 2;
      const bt = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, bt);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, bw, bh);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      const bfb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, bfb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, bt, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      const bok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.bsh = { t: bt, fb: bfb, w: bw, h: bh, ok: bok, on: 0, bias: 0, m: new Float32Array(16) };

      const wv = gl.createVertexArray();
      gl.bindVertexArray(wv);
      const wb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, wb);
      gl.bufferData(gl.ARRAY_BUFFER, b.windows, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindVertexArray(null);
      this.winMesh = { vao: wv, count: b.windows.length / 6 };
    }

    /* Trees, one upright sheet each (TREE_VS). */
    if (this.data.trees) {
      const tv = gl.createVertexArray();
      gl.bindVertexArray(tv);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, this.data.trees, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.bindVertexArray(null);
      this.treeMesh = { vao: tv, count: this.data.trees.length / 4, own: this.data.trees.own };
    }

    /* Stars. */
    const st = this.data.stars;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, st, gl.STATIC_DRAW);
    const aDir = 0, aMag = 1;
    gl.enableVertexAttribArray(aDir);
    gl.vertexAttribPointer(aDir, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(aMag);
    gl.vertexAttribPointer(aMag, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);
    this.starMesh = { vao, count: st.length / 5 };
  }

  /* The terrain fan: spokes every 0.2 degrees across `spanDeg`, rings
     spaced exponentially from 15 m to 34 km. Rebuilt when the screen's field
     of view changes enough to matter, so a phone held upright draws a third
     of what a wide monitor does. The reflection uses every other spoke and
     ring of the same vertices: it is blurred by the waves anyway. */
  setSpan(spanDeg) {
    const gl = this.gl, c = this.data.camera;
    spanDeg = Math.min(160, Math.max(40, Math.ceil(spanDeg / 10) * 10));
    if (this.span === spanDeg) return;
    this.span = spanDeg;
    const span = spanDeg * Math.PI / 180, heading = c.heading * Math.PI / 180;
    const build = (A, R, r0, r1, coarse) => {
      const xz = new Float32Array(A * R * 2);
      let k = 0;
      for (let j = 0; j < R; j++) {
        const r = r0 * Math.pow(r1 / r0, j / (R - 1));
        for (let i = 0; i < A; i++) {
          const a = heading + (i / (A - 1) - 0.5) * span;
          xz[k++] = c.x + r * Math.sin(a);
          xz[k++] = c.z - r * Math.cos(a);
        }
      }
      const grid = (step) => {
        const out = new Uint32Array(Math.floor((R - 1) / step) * Math.floor((A - 1) / step) * 6);
        let k = 0;
        for (let j = 0; j + step < R; j += step)
          for (let i = 0; i + step < A; i += step) {
            const a = j * A + i, b = a + step, cc = a + A * step, dd = cc + step;
            out[k++] = a; out[k++] = cc; out[k++] = b; out[k++] = b; out[k++] = cc; out[k++] = dd;
          }
        return out;
      };
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, xz, gl.STATIC_DRAW);
      const make = (idx) => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vb);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        const ib = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        return { vao, count: idx.length, ib };
      };
      const fine = make(grid(1));
      return { vb, fine, coarse: coarse ? make(grid(2)) : null };
    };
    const old = [this.terrainSet, this.waterSet];
    this.terrainSet = build(Math.ceil(spanDeg * 5), 560, 15, 34000, true);
    this.waterSet = build(Math.ceil(spanDeg * 1.2), 120, 5, 34000, false);
    this.terrainMesh = this.terrainSet.fine;
    this.terrainMeshCoarse = this.terrainSet.coarse;
    this.waterMesh = this.waterSet.fine;
    for (const o of old) {
      if (!o) continue;
      gl.deleteBuffer(o.vb);
      for (const m of [o.fine, o.coarse]) if (m) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.ib); }
    }
  }

  /* The calendar's lights: position, colour, phase, flux, twinkle, nine
     floats a point. Replaced whenever the month brings a new set. */
  setDecor(points) {
    if (this.decorMesh) this.freePoints(this.decorMesh);
    this.decorMesh = this.points(points);
  }

  /* The street lights: position, colour, switch-on height, flux. Two more
     points at the end are Fløibanen's cars, rewritten each frame, so their
     light costs no draw of its own. */
  setStreets(points) {
    if (this.streetMesh) this.freePoints(this.streetMesh);
    const n = points ? points.length / 9 : 0, all = new Float32Array((n + 2) * 9);
    if (points) all.set(points);
    this.streetMesh = this.points(all, this.gl.DYNAMIC_DRAW);
    this.streetMesh.lamps = n;
  }

  freePoints(m) { this.gl.deleteVertexArray(m.vao); this.gl.deleteBuffer(m.vb); }

  /* Nine floats a point: three, four and two, as attributes 0, 1 and 2. */
  points(points, usage) {
    const gl = this.gl;
    if (!points || !points.length) return null;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, points, usage || gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 36, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 36, 28);
    gl.bindVertexArray(null);
    return { vao, vb, count: points.length / 9 };
  }

  /* May's flags: hoist point, (u, v, seed), (width, height) per vertex. */
  setFlags(mesh) {
    const gl = this.gl;
    if (this.flagMesh) { gl.deleteVertexArray(this.flagMesh.vao); gl.deleteBuffer(this.flagMesh.vb); gl.deleteBuffer(this.flagMesh.ib); }
    this.flagMesh = null;
    if (!mesh) return;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
    }
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.flagMesh = { vao, vb, ib, count: mesh.idx.length };
  }

  /* One instance per rocket, rewritten each frame: burst point and age,
     colour and kind, launch height, speed, seed and rise time. */
  /* What the sky shows of NOAA's aurora oval: green and red, by true
     azimuth and elevation (weather.js skyProfile), or null. */
  setAurora(prof, az = 64, el = 32) {
    const gl = this.gl;
    if (!prof) { this.auroraOn = false; return; }
    if (!this.tAurora) {
      this.tAurora = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tAurora);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tAurora);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, az, el, 0, gl.RG, gl.FLOAT, prof);
    this.auroraOn = true;
  }

  /* The five planets, in the star field's layout (J2000 direction, V, B-V),
     rewritten when they have moved. */
  planetBuffer() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, 5 * 20, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);
    this.planetMesh = { vao, vb, data: null };
  }

  /* The name's type, white on clear (a canvas), for its reflection. */
  setName(img) {
    const gl = this.gl;
    if (!img) { if (this.nameTex) gl.deleteTexture(this.nameTex); this.nameTex = null; return; }
    if (!this.nameTex) this.nameTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.nameTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /* Fløibanen: the two cars' faces, rewritten each frame, nine floats a
     vertex: position, normal, (along, up, which car). Their lights ride at
     the end of the street lights (setStreets). */
  carBuffer() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, CAR_VERTS * 36, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
    }
    gl.bindVertexArray(null);
    this.carMesh = { vao, vb };
  }

  fireworksBuffer() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, FW_MAX * 48, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    this.fwMesh = { vao, vb };
  }

  bakeNormals() {
    const gl = this.gl, g = this.data.grid;
    const p = this.progs.normal;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.normal.fb);
    gl.viewport(0, 0, g.w, g.h);
    this.bind(p, "uH", this.tHeight, 0);
    gl.uniform2f(p.u.uTexel, 1 / g.w, 1 / g.h);
    gl.uniform1f(p.u.uRes, g.res);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  bind(p, name, tex, unit) {
    const gl = this.gl;
    if (p.u[name] === undefined) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u[name], unit);
  }

  common(p, f) {
    const gl = this.gl, u = p.u;
    if (u.uSunDir) gl.uniform3fv(u.uSunDir, f.sunDir);
    if (u.uMoonDir) gl.uniform3fv(u.uMoonDir, f.moonDir);
    if (u.uSunCol) gl.uniform3fv(u.uSunCol, f.sunCol);
    if (u.uMoonCol) gl.uniform3fv(u.uMoonCol, f.moonCol);
    if (u.uCam) gl.uniform3fv(u.uCam, f.cam);
    if (u.uGrid) gl.uniform4fv(u.uGrid, this.grid);
    if (u.uWx) gl.uniform4fv(u.uWx, f.wx);
    if (u.uWx2) gl.uniform4fv(u.uWx2, f.wx2);
    if (u.uTime) gl.uniform1f(u.uTime, f.time);
    if (u.uNight) gl.uniform1f(u.uNight, f.night);
    if (u.uStorm) gl.uniform1f(u.uStorm, f.storm ? 1 : 0);
    if (u.uFlash) gl.uniform3fv(u.uFlash, f.flash || NO_FLASH);
    if (u.uRain) gl.uniform4fv(u.uRain, f.rain ? f.rain.u : DRY);
    this.bind(p, "uRainMap", this.rainMap.t, 12);
    this.bind(p, "uSky", this.lut.t, 1);
    this.bind(p, "uNoise", this.tNoise, 2);
    if (u.uFogMap) this.bind(p, "uFogMap", this.fogMap.t, 8);
  }

  /* --------------------------------------------------------------- frame */

  resize(w, h) {
    if (this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    this.gpuTimes = [];
    this.free(this.scene);
    (this.streak || []).forEach((t) => this.free(t));
    (this.bloom || []).forEach((b) => this.free(b));
    this.scene = this.target(w, h, "read");
    this.streakSetup(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.bloom = [];
    let bw = w, bh = h;
    for (let i = 0; i < 5; i++) {
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
      this.bloom.push(this.target(bw, bh, false));
    }
  }

  /* What is gathered (RESOLVE_FS), at the canvas's own size: two, read and
     written in turn. */
  gather() {
    const { width: w, height: h } = this.canvas;
    if (this.hist && this.hist[0].w === w && this.hist[0].h === h) return;
    (this.hist || []).forEach((t) => this.free(t));
    this.hist = [this.target(w, h, false), this.target(w, h, false)];
    this.histCur = 0;
    this.back = null;
  }

  /* This frame moved by its fraction of a pixel. The labels and the name
     keep the camera's own matrices. */
  jittered(f, [w, h] = this.size) {
    const j = JITTER[this.jit % JITTER.length];
    const x = 2 * j[0] / w, y = 2 * j[1] / h, vp = f.vp.slice(), inv = f.invVP.slice();
    for (let c = 0; c < 16; c += 4) { vp[c] += x * vp[c + 3]; vp[c + 1] += y * vp[c + 3]; }
    for (let r = 0; r < 4; r++) inv[12 + r] -= x * inv[r] + y * inv[4 + r];
    return { ...f, vp, invVP: inv, jit: j };
  }

  resolve(f) {
    const gl = this.gl, p = this.progs.resolve;
    this.gather();
    const from = this.hist[this.histCur], to = this.hist[this.histCur = 1 - this.histCur];
    const back = this.backFrom(this.back || f.clear, f.invClear);
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
    gl.viewport(0, 0, to.w, to.h);
    this.bind(p, "uScene", this.scene.t, 0);
    this.bind(p, "uDepth", this.scene.z, 1);
    this.bind(p, "uHist", from.t, 3);
    this.bind(p, "uExp", this.exp[this.expCur].t, 6);
    this.bind(p, "uExpWas", this.exp[1 - this.expCur].t, 7);
    gl.uniform1f(p.u.uExposure, f.exposure);
    gl.uniform2f(p.u.uIn, this.size[0], this.size[1]);
    gl.uniform2f(p.u.uOut, to.w, to.h);
    gl.uniform2f(p.u.uJit, f.jit[0], f.jit[1]);
    gl.uniformMatrix4fv(p.u.uBack, false, back);
    gl.uniform1f(p.u.uKeep, this.back && !f.force ? 1 : 0);
    gl.uniform1f(p.u.uDay, f.night > 0.001 ? 0 : 1);
    /* Two seconds of the scene's clock to a frame is somebody winding it. A
       scrolling reader lifts the camera past the houses, and what one uncovers
       behind another was dragged along in streaks; its slow drift is a
       hundredth of that. */
    const c = f.cam, k = this.wasCam || c, gone = Math.hypot(c[0] - k[0], c[1] - k[1], c[2] - k[2]);
    const turn = this.wasMs != null && Math.abs(f.ms - this.wasMs) > 2000 ? 1 : 0;
    const rockets = f.fw && f.fw.count ? 1 : 0;
    gl.uniform1f(p.u.uTurn, Math.max(turn, rockets, Math.min(1, Math.max(0, (gone - 0.04) / 0.12))));
    gl.uniform1f(p.u.uMost, rockets ? 1.2 : 2.5);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.back = f.clear;
    this.wasMs = f.ms;
    this.wasCam = c;
    return to;
  }

  /* The mirror, half the screen's size, and its streaked copies
     (STREAK_FS). Copies 0, 2, 4, 6, 8 stack up one texture and 1, 3, 5, 7
     another, each starting on a multiple of 16 rows with 32 rows of margin,
     so the mipmaps the water reads (up to the fourth) never mix two copies.
     The mirror itself is copy 0, drawn into the first texture's bottom rows
     (this.refl names that corner), where the texture's edge is its margin. */
  streakSetup(rw, rh) {
    const gl = this.gl, P = 32;
    const lv = [], top = [0, 0];
    for (let k = 0, rows = rh; k <= 8; k++, rows = Math.max(1, Math.ceil(rows / 2))) {
      const tex = k & 1, first = top[tex] === 0 ? 0 : top[tex] + P;
      lv.push({ tex, first, rows });
      top[tex] = Math.ceil((first + rows + P) / 16) * 16;
    }
    this.streak = top.map((h, i) => {
      const tg = this.target(rw, h, false);
      gl.bindTexture(gl.TEXTURE_2D, tg.t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, MIPS);
      gl.generateMipmap(gl.TEXTURE_2D);
      /* Drawn beside it and copied in: drawing into a level while the one above is
         read is refused by some browsers however the levels are fenced off. */
      tg.mips = Array.from({ length: MIPS }, (_, m) => this.target(Math.max(1, rw >> (m + 1)), Math.max(1, h >> (m + 1)), false));
      return tg;
    });
    this.refl = { t: this.streak[0].t, fb: this.streak[0].fb, w: rw, h: rh };
    [this.mirror, ...(this.mhist || [])].forEach((t) => t && this.free(t));
    this.mirror = this.target(rw, rh, "read");
    this.mhist = [this.target(rw, rh, false), this.target(rw, rh, false)];
    this.mcur = 0;
    this.mback = null;
    this.streakLv = lv.slice(1);
    this.streakU = {
      a: new Float32Array(lv.filter((l) => l.tex === 0).flatMap((l) => [l.first, l.rows])),
      b: new Float32Array(lv.filter((l) => l.tex === 1).flatMap((l) => [l.first, l.rows])),
    };
  }

  /* The matrix from this frame's picture to the last one's. */
  backFrom(was, inv) {
    const back = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += was[k * 4 + r] * inv[c * 4 + k];
      back[c * 4 + r] = s;
    }
    return back;
  }

  /* The last frames of the mirror laid over each other (MIRROR_FS), into the
     corner of the streaks' texture. Kept short while the hour is wound, the
     reader scrolls, rockets fly or lightning strikes. */
  gatherMirror(f) {
    const gl = this.gl, p = this.progs.mirror, { w, h } = this.mirror;
    const from = this.mhist[this.mcur], to = this.mhist[this.mcur = 1 - this.mcur];
    const c = f.cam, k = this.mcam || c, gone = Math.hypot(c[0] - k[0], c[1] - k[1], c[2] - k[2]);
    const busy = Math.abs(f.ms - (this.mms ?? f.ms)) > 2000 || (f.fw && f.fw.count) || (f.flash && f.flash.some((x) => x > 0));
    const keep = !this.mback || f.force ? 0 : busy ? 1 : 4 + 14 * (1 - Math.min(1, Math.max(0, (gone - 0.15) / 0.5)));
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vaoEmpty);
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
    gl.viewport(0, 0, w, h);
    this.bind(p, "uScene", this.mirror.t, 0);
    this.bind(p, "uDepth", this.mirror.z, 1);
    this.bind(p, "uHist", from.t, 3);
    gl.uniform2f(p.u.uOut, w, h);
    gl.uniform1f(p.u.uKeep, keep);
    gl.uniformMatrix4fv(p.u.uBack, false, this.backFrom(this.mback || f.clear, f.invClear));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, to.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.refl.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    this.mback = f.clear;
    this.mcam = c;
    this.mms = f.ms;
  }

  drawStreaks() {
    const gl = this.gl, p = this.progs.streak, rw = this.refl.w;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vaoEmpty);
    gl.useProgram(p.p);
    let from = [0, this.refl.h, this.streak[0].h];
    for (const l of this.streakLv) {
      const dst = this.streak[l.tex], src = this.streak[1 - l.tex];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      const y0 = Math.max(0, l.first - 16);
      gl.viewport(0, y0, rw, Math.min(l.first + l.rows + 16, dst.h) - y0);
      this.bind(p, "uSrc", src.t, 0);
      gl.uniform3f(p.u.uFrom, from[0], from[1], from[2]);
      gl.uniform2f(p.u.uTo, l.first, l.rows);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      from = [l.first, l.rows, dst.h];
    }
    const q = this.progs.half;
    gl.useProgram(q.p);
    for (const t of this.streak) {
      t.mips.forEach((m, i) => {
        this.bind(q, "uSrc", i ? t.mips[i - 1].t : t.t, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, m.fb);
        gl.viewport(0, 0, m.w, m.h);
        gl.uniform2f(q.u.uTo, m.w, m.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindTexture(gl.TEXTURE_2D, t.t);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, i + 1, 0, 0, 0, 0, m.w, m.h);
      });
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
  }

  /* Milliseconds of GPU time a frame, the median of the last thirty at this
     size; null where there is no timer or not enough frames yet. */
  gpuMs() {
    if (this.gpuTimes.length < 20) return null;
    const s = this.gpuTimes.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  render(f) {
    if (this.lost) return;
    const gl = this.gl, T = this.timer;
    let q = null;
    if (T && this.timing.length < 4) { q = gl.createQuery(); gl.beginQuery(T.TIME_ELAPSED_EXT, q); }
    this.drawFrame(f);
    if (q) { gl.endQuery(T.TIME_ELAPSED_EXT); this.timing.push([q, this.gpuTimes]); }
    while (this.timing.length && gl.getQueryParameter(this.timing[0][0], gl.QUERY_RESULT_AVAILABLE)) {
      const [done, at] = this.timing.shift(), ns = gl.getQueryParameter(done, gl.QUERY_RESULT);
      gl.deleteQuery(done);
      /* A frame of the size before the last resize says nothing of this one. */
      if (gl.getParameter(T.GPU_DISJOINT_EXT) || at !== this.gpuTimes) continue;
      this.gpuTimes.push(ns / 1e6);
      if (this.gpuTimes.length > 30) this.gpuTimes.shift();
    }
  }

  drawFrame(f0) {
    const gl = this.gl;
    this.jit = (this.jit ?? -1) + 1;
    const f = this.jittered(f0);
    f.clear = f0.vp; f.invClear = f0.invVP;
    const [w, h] = this.size;

    const moved = (a, b, eps) => !b || Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > eps;
    const lutKey = [f.sunDir[0] + f.moonDir[0] * 0.01, f.sunDir[1] + f.wx2[3] * 0.1, f.sunDir[2] + f.mie * 1e3];
    if (f.force || moved(lutKey, this.lastLUT, 0.0015)) { this.drawLUT(f); this.lastLUT = lutKey; }
    if (f.force || moved(f.keyDir, this.lastShadow, 0.002)) { this.drawShadow(f); this.drawBShadow(f); this.lastShadow = f.keyDir.slice(); }
    /* The fog map, redrawn when the fog has drifted 1.5 m or thickened: a
       quarter of it a frame, so no one frame pays for all of it. */
    if (f.wx[2] > 0) {
      const k = f.wx2[2] * 0.35 * f.time, drift = [Math.sin(f.wx2[1]) * k, -Math.cos(f.wx2[1]) * k];
      const last = this.lastFog;
      if (f.force) this.fogJob = null;
      if (!this.fogJob && (f.force || !last || Math.hypot(drift[0] - last[0], drift[1] - last[1]) > 1.5 || Math.abs(f.wx[2] - last[2]) > 0.001))
        this.fogJob = { wx: Array.from(f.wx), drift, row: 0 };
      const j = this.fogJob;
      if (j) {
        const n = f.force || !last ? 4 : 1;
        this.drawFogMap(j.wx, j.drift, j.row, n);
        if ((j.row += n) >= 4) { this.lastFog = [j.drift[0], j.drift[1], j.wx[2]]; this.fogJob = null; }
      }
    }

    /* The rain table likewise, when it rains: again when the rain has
       changed or drifted 5 m, a quarter of it a frame. */
    if (f.rain && f.rain.u[0] > 0) {
      const k = f.wx2[2] * f.time, drift = [-Math.sin(f.wx2[1]) * k, Math.cos(f.wx2[1]) * k];
      const last = this.lastRain;
      if (f.force || !last) this.rainJob = null;
      if (!this.rainJob && (f.force || !last || f.rain.ver !== last.ver || Math.hypot(drift[0] - last.drift[0], drift[1] - last.drift[1]) > 5))
        this.rainJob = { drift, ver: f.rain.ver, table: f.rain.table.slice(), row: 0 };
      const j = this.rainJob;
      if (j) {
        const n = f.force || !last ? 4 : 1;
        this.drawRainMap(f, j, n);
        if ((j.row += n) >= 4) { this.lastRain = j; this.rainJob = null; }
      }
    } else this.lastRain = this.rainJob = null;

    this.drawClouds(f);

    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    /* The planets, when they have moved. */
    if (f.planets && f.planets !== this.planetMesh.data) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.planetMesh.vb);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.planets);
      this.planetMesh.data = f.planets;
    }

    /* Fløibanen's cars where the timetable has them, for both passes. */
    const fb = f.funicular;
    if (fb) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.carMesh.vb);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fb.verts);
    }
    if (this.streetMesh && (fb || this.streetMesh.carsLit)) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.streetMesh.vb);
      gl.bufferSubData(gl.ARRAY_BUFFER, this.streetMesh.lamps * 36, fb ? fb.glow : NO_CARS);
      this.streetMesh.carsLit = !!fb;
    }

    /* This frame's rockets, for both the mirror and the world. */
    if (f.fw && f.fw.count) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.fwMesh.vb);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.fw.data, 0, f.fw.count * 12);
    }

    /* 0. The waves. */
    if (f.sea && !(f.skip & 32)) {
      this.drawOcean(f);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
    }

    /* 1. Reflection, gathered, then streaked: rough water reads it blurred. */
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirror.fb);
    gl.viewport(0, 0, this.mirror.w, this.mirror.h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (!(f.skip & 1)) this.drawWorld({ ...this.jittered(f0, [this.mirror.w, this.mirror.h]), clear: f0.vp, invClear: f0.invVP }, true);
    this.gatherMirror(f);
    this.drawStreaks();

    /* 2. The world. */
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fb);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.drawWorld(f, false);

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vaoEmpty);
    this.measure(f);
    const whole = this.resolve(f);

    /* 3. Bloom. */
    const down = this.progs.down;
    gl.useProgram(down.p);
    let src = whole;
    for (let i = 0; i < this.bloom.length; i++) {
      const dst = this.bloom[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, dst.w, dst.h);
      this.bind(down, "uSrc", src.t, 0);
      gl.uniform2f(down.u.uTexel, 1 / src.w, 1 / src.h);
      gl.uniform1f(down.u.uFirst, i === 0 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    const up = this.progs.up;
    gl.useProgram(up.p);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const s = this.bloom[i], dst = this.bloom[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, dst.w, dst.h);
      this.bind(up, "uSrc", s.t, 0);
      gl.uniform2f(up.u.uTexel, 0.5 / s.w, 0.5 / s.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);

    /* 4. Final. */
    const fin = this.progs.final;
    gl.useProgram(fin.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.bind(fin, "uScene", whole.t, 0);
    this.bind(fin, "uBloom", this.bloom[0].t, 3);
    gl.uniform1f(fin.u.uSharp, (1 - 0.65 * f.night) * Math.min(1.9, 1 + 2 * (whole.h / h - 1)));
    gl.uniform1f(fin.u.uTime, f.time);
    gl.uniform2f(fin.u.uView, w, h);
    gl.uniform4fv(fin.u.uWx, f.wx);
    gl.uniform4fv(fin.u.uWx2, f.wx2);
    gl.uniform1f(fin.u.uLens, f.lens);
    gl.uniform1f(fin.u.uNight, f.night);
    gl.uniform1f(fin.u.uHigh, f.high);
    gl.uniform3fv(fin.u.uWB, f.wb || NO_WB);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    /* 5. The shade under the page's type. */
    if (this.shade) this.drawShade(f);
  }

  /* The shade under the page's type. The page says where its lines of type
     lie on the canvas (0 to 1, from the bottom left) and the brightest grey
     each can stand on (top, sRGB); the scrim under them is then as dark as the frame
     behind them asks, and no darker. It is decided here, on the graphics
     processor, because reading a frame back into the page waits for it:
     4 ms a time, and up to 50, on every browser tried (2026-12-21). Ten times
     a second the finished frame is sampled at 192 x 120 points, SHADE_NEED_FS
     says how much scrim each point behind a line needs, SHADE_COUNT_FS counts
     them row by row, SHADE_SOLVE_FS finds
     for each strength over the name the least at the foot that serves 95 %
     of every line's points, and SHADE_PICK_FS takes the lightest pair and
     eases toward it: up within a fifth of a second, when a glint comes,
     down over a few, so the shade does not breathe with the waves. SHADE_FS
     lays it over every frame. */
  setShade(boxes) {
    const first = !this.shade;
    this.shade = boxes && boxes.length ? boxes.slice(0, 3) : null;
    if (this.shade && first) this.shadeSnap = true;
    this.shadeAt = -1;
  }

  shadeSetup(tall) {
    const gl = this.gl, w = tall ? 120 : 192, h = tall ? 192 : 120;
    const T = this.shadeT;
    if (T) { this.free(T.src); this.free(T.need); this.free(T.count); }
    const out = T ? T.out : [0, 1].map(() => {
      const t = this.tex(1, 1, gl.RGBA32F, gl.RGBA, gl.FLOAT, new Float32Array([0.8, 0.5, 0, 1]), gl.NEAREST, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { t, fb };
    });
    this.shadeT = {
      tall, w, h, out, cur: T ? T.cur : 0,
      src: this.target(w, h, false, gl.RGBA8),
      need: this.target(w, h, false),
      count: this.target(64 * 3, h, false),
      solve: T ? T.solve : this.target(25, 3, false),
    };
  }

  drawShade(f) {
    const gl = this.gl, cw = this.canvas.width, ch = this.canvas.height, tall = ch > cw;
    if (!this.shadeT || this.shadeT.tall !== tall) this.shadeSetup(tall);
    const T = this.shadeT, now = performance.now();
    gl.bindVertexArray(this.vaoEmpty);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    const snap = f.force || this.shadeSnap;
    const reach = Math.max(1, Math.max(...this.shade.map((b) => b.y1)) / 0.45);
    if (snap || this.shadeAt < 0 || now - this.shadeAt >= 100) {
      const dt = this.shadeAt < 0 ? 0.1 : Math.min(1, (now - this.shadeAt) / 1000);
      this.shadeAt = now;
      this.shadeSnap = false;
      const n = this.shade.length, box = new Float32Array(12), top = new Float32Array(3);
      this.shade.forEach((b, i) => {
        const cl = (v, m) => Math.max(0, Math.min(m, v));
        box.set([cl(Math.floor(b.x0 * T.w), T.w), cl(Math.floor(b.y0 * T.h), T.h), cl(Math.ceil(b.x1 * T.w), T.w), cl(Math.ceil(b.y1 * T.h), T.h)], i * 4);
        top[i] = b.top;
      });

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.src.fb);
      gl.blitFramebuffer(0, 0, cw, ch, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

      const pn = this.progs.shadeNeed;
      gl.useProgram(pn.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.need.fb);
      gl.viewport(0, 0, T.w, T.h);
      this.bind(pn, "uSrc", T.src.t, 0);
      gl.uniform4fv(pn.u.uBox, box);
      gl.uniform1fv(pn.u.uTop, top);
      gl.uniform1i(pn.u.uBoxes, n);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const pc = this.progs.shadeCount;
      gl.useProgram(pc.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.count.fb);
      gl.viewport(0, 0, 64 * 3, T.h);
      this.bind(pc, "uNeed", T.need.t, 0);
      gl.uniform4fv(pc.u.uBox, box);
      gl.uniform1i(pc.u.uBoxes, n);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const ps = this.progs.shadeSolve;
      gl.useProgram(ps.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.solve.fb);
      gl.viewport(0, 0, 25, 3);
      this.bind(ps, "uCount", T.count.t, 0);
      gl.uniform4fv(ps.u.uBox, box);
      gl.uniform1i(ps.u.uBoxes, n);
      gl.uniform1f(ps.u.uH, T.h);
      gl.uniform1f(ps.u.uReach, reach);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const pp = this.progs.shadePick;
      gl.useProgram(pp.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.out[1 - T.cur].fb);
      gl.viewport(0, 0, 1, 1);
      this.bind(pp, "uSolve", T.solve.t, 0);
      this.bind(pp, "uPrev", T.out[T.cur].t, 1);
      gl.uniform1i(pp.u.uBoxes, n);
      gl.uniform2f(pp.u.uRate, snap ? 1 : 1 - Math.exp(-dt / 0.06), snap ? 1 : 1 - Math.exp(-dt / 1.6));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      T.cur = 1 - T.cur;
    }

    const pa = this.progs.shade;
    gl.useProgram(pa.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    this.bind(pa, "uShade", T.out[T.cur].t, 0);
    gl.uniform1f(pa.u.uH, ch);
    gl.uniform1f(pa.u.uReach, reach);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  drawWorld(f, mirror) {
    const gl = this.gl;
    const m = mirror ? 1 : 0;
    const view = mirror ? this.mirror : this.scene;
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    /* The buildings, which stand before all the rest, then the water, then the
       land: under the fjord the land goes on as its bed, which must find the
       water there already or be painted for nothing (2.5 ms, 2026-12-22). */
    /* Buildings. */
    const bp = this.progs.build;
    gl.useProgram(bp.p);
    this.common(bp, f);
    gl.uniformMatrix4fv(bp.u.uVP, false, f.vp);
    gl.uniform1f(bp.u.uMirror, m);
    gl.uniform1f(bp.u.uLit, f.lit);
    gl.uniform1f(bp.u.uWinGain, f.winGain);
    if (bp.u.uColumn) gl.uniform1f(bp.u.uColumn, columnGain(f));
    gl.uniform1f(bp.u.uSnowLine, f.snowLine);
    gl.uniform1f(bp.u.uKeyMoon, f.keyMoon ? 1 : 0);
    this.bind(bp, "uShadow", this.shadow.t, 4);
    this.bindBShadow(bp, mirror);
    gl.bindVertexArray(this.buildMesh.eye);
    if (!(f.skip & 4)) {
      const B = this.buildMesh;
      gl.drawElements(gl.TRIANGLES, mirror ? B.plain : B.near, gl.UNSIGNED_INT, mirror ? B.near * 4 : 0);
    }

    /* Trees. */
    if (this.treeMesh && !(f.skip & 64)) {
      const rp = this.progs.tree;
      gl.useProgram(rp.p);
      this.common(rp, f);
      gl.uniformMatrix4fv(rp.u.uVP, false, f.vp);
      gl.uniform1f(rp.u.uMirror, m);
      gl.uniform1f(rp.u.uKeyMoon, f.keyMoon ? 1 : 0);
      gl.uniform1f(rp.u.uSeason, f.season || 0);
      this.bind(rp, "uShadow", this.shadow.t, 4);
      this.bindBShadow(rp, mirror);
      gl.bindVertexArray(this.treeMesh.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, mirror ? this.treeMesh.own : this.treeMesh.count);
    }

    if (!mirror) {
      /* Water. */
      const wp = this.progs.water;
      gl.useProgram(wp.p);
      this.common(wp, f);
      gl.uniformMatrix4fv(wp.u.uVP, false, f.vp);
      gl.uniform1f(wp.u.uMirror, 0);
      gl.uniform1f(wp.u.uFlat, 1);
      this.bind(wp, "uH", this.tHeight, 0);
      this.bind(wp, "uReflA", this.streak[0].t, 3);
      this.bind(wp, "uReflB", this.streak[1].t, 13);
      gl.uniform2fv(wp.u.uLvA, this.streakU.a);
      gl.uniform2fv(wp.u.uLvB, this.streakU.b);
      gl.uniform2f(wp.u.uReflH, this.streak[0].h, this.streak[1].h);
      gl.uniform2f(wp.u.uJit, f.jit[0], f.jit[1]);
      if (f.sea) {
        const o = this.ocean;
        this.bind(wp, "uSurf0", o.surf[0].t[o.surf[0].cur].t, 10);
        this.bind(wp, "uSurf1", o.surf[1].t[o.surf[1].cur].t, 11);
        gl.uniform4f(wp.u.uSea, 1 / O.L0, 1 / O.L1, f.sea.tail, f.sea.U);
        gl.uniform2fv(wp.u.uGust, f.sea.gust);
      }
      gl.uniform1f(wp.u.uPxAngle, f.pxAngle);
      this.bind(wp, "uShadow", this.shadow.t, 5);
      gl.uniform1f(wp.u.uKeyMoon, f.keyMoon ? 1 : 0);
      gl.uniform2f(wp.u.uView, view.w, view.h);
      gl.bindVertexArray(this.waterMesh.vao);
      if (!(f.skip & 16)) gl.drawElements(gl.TRIANGLES, this.waterMesh.count, gl.UNSIGNED_INT, 0);
    }

    /* Terrain. */
    const tp = this.progs.terrain;
    gl.useProgram(tp.p);
    this.common(tp, f);
    gl.uniformMatrix4fv(tp.u.uVP, false, f.vp);
    gl.uniform1f(tp.u.uMirror, m);
    gl.uniform1f(tp.u.uFlat, 0);
    gl.uniform1f(tp.u.uSnowLine, f.snowLine);
    gl.uniform1f(tp.u.uSeason, f.season || 0);
    gl.uniform1f(tp.u.uKeyMoon, f.keyMoon ? 1 : 0);
    gl.uniform1f(tp.u.uDebug, f.debug || 0);
    this.bind(tp, "uH", this.tHeight, 0);
    this.bind(tp, "uN", this.normal.t, 3);
    this.bind(tp, "uShadow", this.shadow.t, 4);
    this.bind(tp, "uL", this.tLights, 5);
    this.bind(tp, "uC", this.tCanopy, 6);
    this.bindBShadow(tp, mirror);
    const tm = mirror ? this.terrainMeshCoarse : this.terrainMesh;
    gl.bindVertexArray(tm.vao);
    if (!(f.skip & 2)) gl.drawElements(gl.TRIANGLES, tm.count, gl.UNSIGNED_INT, 0);

    /* Fløibanen. */
    if (f.funicular) {
      const cp = this.progs.car, fb = f.funicular;
      gl.useProgram(cp.p);
      this.common(cp, f);
      gl.uniformMatrix4fv(cp.u.uVP, false, f.vp);
      gl.uniform1f(cp.u.uMirror, m);
      gl.uniform1f(cp.u.uKeyMoon, f.keyMoon ? 1 : 0);
      gl.uniform1f(cp.u.uWinGain, f.winGain);
      if (cp.u.uColumn) gl.uniform1f(cp.u.uColumn, columnGain(f));
      gl.uniform4fv(cp.u.uTun, fb.tunnels);
      gl.uniform2fv(cp.u.uCarS, fb.s);
      gl.uniform1f(cp.u.uCarLit, fb.lit);
      this.bind(cp, "uShadow", this.shadow.t, 4);
      gl.bindVertexArray(this.carMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, CAR_VERTS);
    }

    /* Flags, in May. */
    if (this.flagMesh && f.flags) {
      const fp = this.progs.flag;
      gl.useProgram(fp.p);
      this.common(fp, f);
      gl.uniformMatrix4fv(fp.u.uVP, false, f.vp);
      gl.uniform1f(fp.u.uMirror, m);
      gl.uniform1f(fp.u.uKeyMoon, f.keyMoon ? 1 : 0);
      this.bind(fp, "uShadow", this.shadow.t, 4);
      gl.bindVertexArray(this.flagMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.flagMesh.count, gl.UNSIGNED_INT, 0);
    }

    /* Sky, at the far plane (FAR_VS): after everything that hides it, so
       none of its work is spent where the land or the water is. */
    const sky = this.progs.sky;
    gl.useProgram(sky.p);
    this.common(sky, f);
    gl.uniformMatrix4fv(sky.u.uInvVP, false, f.invVP);
    gl.uniform1f(sky.u.uMirror, m);
    gl.uniformMatrix3fv(sky.u.uGal, false, f.gal);
    gl.uniform1f(sky.u.uKp, f.kp);
    gl.uniform1f(sky.u.uAuroraOn, this.auroraOn && f.aurora ? 1 : 0);
    gl.uniform1f(sky.u.uNorthRad, f.northRad || 0);
    if (this.tAurora) this.bind(sky, "uAurora", this.tAurora, 7);
    gl.uniform3fv(sky.u.uMoonTr, f.moonTr);
    this.bind(sky, "uCloudA", this.clouds[0].t, 14);
    this.bind(sky, "uCloudB", this.clouds[1].t, 15);
    gl.uniform3f(sky.u.uCloud, this.cloudFade, f.mid, this.cloudShow);
    gl.depthMask(false);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    /* Stars, added on top of the sky. */
    if (f.starsOn) {
      const st = this.progs.stars;
      gl.useProgram(st.p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniformMatrix3fv(st.u.uStar, false, f.starMat);
      gl.uniformMatrix4fv(st.u.uVP, false, f.vp);
      gl.uniform3fv(st.u.uCam, f.cam);
      gl.uniform1f(st.u.uMirror, m);
      gl.uniform1f(st.u.uTime, f.time);
      gl.uniform1f(st.u.uPx, f.px * (mirror ? 0.5 : 1));
      gl.uniform1f(st.u.uCloud, Math.min(1, f.wx[0] * 1.1 + f.wx[2] * 1.5));
      gl.uniform1f(st.u.uSteady, 0);
      gl.uniform4fv(st.u.uRain, f.rain ? f.rain.u : DRY);
      this.bind(st, "uRainMap", this.rainMap.t, 12);
      gl.bindVertexArray(this.starMesh.vao);
      gl.drawArrays(gl.POINTS, 0, this.starMesh.count);
      /* The planets: a disc, not a point, so they hardly twinkle. */
      if (this.planetMesh.data) {
        gl.uniform1f(st.u.uSteady, 1);
        gl.bindVertexArray(this.planetMesh.vao);
        gl.drawArrays(gl.POINTS, 0, 5);
      }
      gl.disable(gl.BLEND);
    }
    if (f.storm) {
      const cp = this.progs.curtain;
      gl.useProgram(cp.p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniformMatrix4fv(cp.u.uVP, false, f.vp);
      gl.uniform3fv(cp.u.uCam, f.cam);
      gl.uniform1f(cp.u.uMirror, m);
      gl.uniform1f(cp.u.uTime, f.time);
      gl.uniform1f(cp.u.uAim, f.rain.u[1]);
      this.bind(cp, "uNoise", this.tNoise, 2);
      gl.bindVertexArray(this.vaoEmpty);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * S.CURTAIN_N + 2, S.CURTAINS);
      gl.disable(gl.BLEND);
    }
    gl.depthMask(true);

    /* Lit windows, added, depth-tested against the city but not writing. */
    if (f.lit > 0.09 && !(f.skip & 8)) {
      const wp2 = this.progs.win;
      gl.useProgram(wp2.p);
      this.common(wp2, f);
      gl.uniformMatrix4fv(wp2.u.uVP, false, f.vp);
      gl.uniform1f(wp2.u.uMirror, m);
      gl.uniform1f(wp2.u.uLit, f.lit);
      gl.uniform1f(wp2.u.uWinGain, f.winGain);
      if (wp2.u.uColumn) gl.uniform1f(wp2.u.uColumn, columnGain(f));
      gl.uniform1f(wp2.u.uPxAngle, f.pxAngle * (mirror ? 2 : 1));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.bindVertexArray(this.winMesh.vao);
      gl.drawArrays(gl.POINTS, 0, this.winMesh.count);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    /* The calendar's lights and the fireworks, added like the windows. */
    const glow = (p) => {
      gl.useProgram(p.p);
      this.common(p, f);
      gl.uniformMatrix4fv(p.u.uVP, false, f.vp);
      gl.uniform1f(p.u.uMirror, m);
      gl.uniform1f(p.u.uWinGain, f.winGain);
      if (p.u.uColumn) gl.uniform1f(p.u.uColumn, columnGain(f));
      gl.uniform1f(p.u.uPxAngle, f.pxAngle * (mirror ? 2 : 1));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
    };
    if (this.streetMesh && f.streetSun < 2) {
      const sp = this.progs.street;
      glow(sp);
      gl.uniform1f(sp.u.uSunDeg, f.streetSun);
      gl.bindVertexArray(this.streetMesh.vao);
      gl.drawArrays(gl.POINTS, 0, this.streetMesh.count);
    }
    if (this.decorMesh && f.decor > 0) {
      const dp = this.progs.decor;
      glow(dp);
      gl.uniform1f(dp.u.uDecor, f.decor);
      gl.bindVertexArray(this.decorMesh.vao);
      gl.drawArrays(gl.POINTS, 0, this.decorMesh.count);
    }
    /* The name, in the mirror only: the water shows its reflection. */
    if (mirror && this.nameTex && f.name) {
      const np = this.progs.name;
      gl.useProgram(np.p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.uniformMatrix4fv(np.u.uVP, false, f.vp);
      gl.uniform3fv(np.u.uCorner, f.name.corners);
      gl.uniform1f(np.u.uGain, f.name.gain);
      gl.uniform1f(np.u.uExposure, f.exposure);
      this.bind(np, "uName", this.nameTex, 3);
      this.bind(np, "uExp", this.exp[this.expCur].t, 6);
      gl.bindVertexArray(this.emptyVAO || (this.emptyVAO = gl.createVertexArray()));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (f.fw && f.fw.count) {
      const fp = this.progs.fw;
      glow(fp);
      gl.uniform1f(fp.u.uSparks, FW_SPARKS);
      gl.bindVertexArray(this.fwMesh.vao);
      gl.drawArraysInstanced(gl.POINTS, 0, FW_SPARKS * FW_TRAIL, f.fw.count);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /* The frame's mean log luminance, a few frames late. */
  measure(f) {
    const gl = this.gl;
    const p = this.progs.lum;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lum.fb);
    gl.viewport(0, 0, 64, 32);
    this.bind(p, "uSrc", this.scene.t, 0);
    gl.uniform2f(p.u.uCell, 1 / 64, 1 / 32);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, this.lum.t);
    gl.generateMipmap(gl.TEXTURE_2D);

    const a = this.progs.adapt;
    const src = this.exp[this.expCur], dst = this.exp[1 - this.expCur];
    gl.useProgram(a.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, 1, 1);
    this.bind(a, "uLum", this.lum.t, 0);
    this.bind(a, "uPrev", src.t, 1);
    gl.uniform1f(a.u.uLevel, this.lumLevel);
    gl.uniform4f(a.u.uEx, f.exPrior, f.exKey, f.exFence, f.exRate);
    gl.uniform2f(a.u.uCut, f.cut[0], f.cut[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.expCur = 1 - this.expCur;
  }

  drawLUT(f) {
    const gl = this.gl, p = this.progs.lut;
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(p.p);
    gl.uniform3fv(p.u.uSunDir, f.sunDir);
    gl.uniform3fv(p.u.uMoonDir, f.moonDir);
    gl.uniform3fv(p.u.uCam, f.cam);
    gl.uniform1f(p.u.uMie, f.mie);
    gl.uniform1f(p.u.uMoonE, f.moonE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lut.fb);
    gl.viewport(0, 0, this.lut.w, this.lut.h);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* Rows row .. row + n of the fog map's four strips. */
  drawFogMap(wx, drift, row, n) {
    const gl = this.gl, p = this.progs.fogBake, { w, h } = this.fogMap;
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(p.p);
    gl.uniform4fv(p.u.uGrid, this.grid);
    gl.uniform4fv(p.u.uWx, wx);
    gl.uniform2fv(p.u.uDrift, drift);
    this.bind(p, "uNoise", this.tNoise, 2);
    this.bind(p, "uGlow", this.tGlow, 9);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fogMap.fb);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, (row * h) >> 2, w, (n * h) >> 2);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }

  /* The cube of noise the clouds are made of (PUFF_FS). */
  puffs(n) {
    const gl = this.gl, p = this.progs.puff, t = gl.createTexture(), fb = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RG8, n, n, n);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    gl.useProgram(p.p);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, n, n);
    gl.bindVertexArray(this.vaoEmpty);
    for (let z = 0; z < n; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z);
      gl.uniform1f(p.u.uZ, (z + 0.5) / n);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    return t;
  }

  /* The clouds, a strip a frame, for as long as there are any. clouds[0]
     fades into clouds[1] while clouds[2] is drawn, and when it is done they
     move up one. Everything a map is made from is held still while it is
     drawn, or its strips would not fit. The first map after a clear sky or a
     leap in time is wanted at once, and comes in a few larger pieces. */
  drawClouds(f) {
    const gl = this.gl, C = this.clouds, STRIPS = 117;
    const cover = Math.max(f.wx[0], f.wx[1]), wet = f.rain && f.rain.u[0] > 0;
    if (f.storm || (cover < 0.02 && !wet)) { this.cloudOn = false; this.cloudJob = null; this.cloudShow = 0; return; }
    const was = this.cloudKey, now = [cover, wet ? f.rain.u[0] : 0, ...f.keyDir];
    /* Another sky altogether, not the same one a little later. */
    const leap = f.force || !this.cloudOn || Math.abs(now[0] - was[0]) > 0.2 || Math.abs(now[1] - was[1]) > 1.5 || Math.hypot(now[2] - was[2], now[3] - was[3], now[4] - was[4]) > 0.12;
    if (f.force || (leap && !(this.cloudJob && this.cloudJob.haste))) this.cloudJob = null;
    if (!this.cloudJob) {
      this.cloudJob = { row: 0, haste: leap, f: { ...f, wx: f.wx.slice(), wx2: f.wx2.slice(), keyDir: f.keyDir.slice(), cam: f.cam.slice() }, rain: wet ? f.rain.u.slice() : DRY, key: now };
    }
    const j = this.cloudJob, n = f.force ? STRIPS : j.haste ? 3 : 1, p = this.progs.cloud, { w, h } = C[2];
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(p.p);
    this.common(p, { ...j.f, rain: { u: j.rain } });
    gl.uniform1f(p.u.uMid, f.mid);
    gl.uniform3fv(p.u.uKey, j.f.keyDir);
    gl.activeTexture(gl.TEXTURE0 + 5);
    gl.bindTexture(gl.TEXTURE_3D, this.puff);
    gl.uniform1i(p.u.uPuff, 5);
    gl.bindFramebuffer(gl.FRAMEBUFFER, C[2].fb);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    const y0 = Math.floor(j.row * h / STRIPS), y1 = Math.floor(Math.min(STRIPS, j.row + n) * h / STRIPS);
    gl.scissor(0, y0, w, y1 - y0);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    j.row += n;
    if (j.row >= STRIPS) {
      this.clouds = [C[1], C[2], C[0]];
      /* The first of all has nothing to fade from, and comes up by itself. */
      this.cloudAlone = !this.cloudOn || f.force;
      this.cloudOn = true;
      this.cloudKey = j.key;
      this.cloudJob = null;
    }
    this.cloudFade = this.cloudAlone ? 1 : this.cloudJob ? j.row / STRIPS : 0;
    if (this.cloudOn) this.cloudShow = f.force ? 1 : Math.min(1, this.cloudShow + 0.06);
  }

  /* Rows j.row .. j.row + n of the rain table's four strips. */
  drawRainMap(f, j, n) {
    const gl = this.gl, p = this.progs.rainBake, { w, h } = this.rainMap;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    if (j.row === 0) {
      gl.bindTexture(gl.TEXTURE_2D, this.tRate);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RN.W, RN.H, gl.RED, gl.FLOAT, j.table);
    }
    gl.useProgram(p.p);
    gl.uniform3fv(p.u.uCam, f.cam);
    gl.uniform4fv(p.u.uRain, f.rain.u);
    gl.uniform2fv(p.u.uDrift, j.drift);
    this.bind(p, "uNoise", this.tNoise, 2);
    this.bind(p, "uRate", this.tRate, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rainMap.fb);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, (j.row * h) >> 2, w, (n * h) >> 2);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }

  /* The waves' textures: the Gaussian draws, two float targets the FFT
     goes back and forth between, and for each patch two surfaces (this
     frame's and the last, for the foam), mipmapped and tiling. */
  oceanSetup() {
    const gl = this.gl, n = O.N;
    const g = new Float32Array(2 * n * n * 2);
    let seed = 20261220;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) + 0.5) / 2147483647;
    /* Each wave gets its exact share of the energy and a random phase: a
       Gaussian amplitude as well would make one draw of a few thousand
       waves miss its height by several per cent. */
    for (let i = 0; i < g.length; i += 2) {
      const a = 2 * Math.PI * rnd();
      g[i] = Math.SQRT2 * Math.cos(a); g[i + 1] = Math.SQRT2 * Math.sin(a);
    }
    const fb = (t) => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) throw new Error("ocean framebuffer incomplete");
      return { t, fb: f };
    };
    const fft = () => fb(this.tex(2 * n, n, gl.RGBA32F, gl.RGBA, gl.FLOAT, null, gl.NEAREST, gl.CLAMP_TO_EDGE));
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    const surf = () => {
      const t = this.tex(n, n, gl.RGBA16F, gl.RGBA, HALF_FLOAT, null, gl.LINEAR, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.generateMipmap(gl.TEXTURE_2D);
      return fb(t);
    };
    /* The long patch's surfaces carry a second target, the foam as it is
       (SURFACE_FS), for the next step to read. */
    const withFoam = (s) => {
      s.foam = this.tex(n, n, gl.R16F, gl.RED, HALF_FLOAT, null, gl.NEAREST, gl.REPEAT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, s.foam, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) throw new Error("ocean foam framebuffer incomplete");
      return s;
    };
    this.ocean = {
      gauss: this.tex(2 * n, n, gl.RG32F, gl.RG, gl.FLOAT, g, gl.NEAREST, gl.CLAMP_TO_EDGE),
      fft: [fft(), fft()], fftCur: 0,
      surf: [{ t: [withFoam(surf()), withFoam(surf())], cur: 0 }, { t: [surf(), surf()], cur: 0 }],
      ctl: [0, 1].map(() => fb(this.tex(1, 1, gl.RGBA32F, gl.RGBA, gl.FLOAT, new Float32Array(4), gl.NEAREST, gl.CLAMP_TO_EDGE))), ctlCur: 0,
      lastT: null,
    };
  }

  /* This frame's waves. After a jump in time (the first frame, a still, a
     pinned moment) the last twelve seconds are run first, half a second a
     step, so the foam a crest leaves behind is there too. */
  drawOcean(f) {
    const gl = this.gl, o = this.ocean, sea = f.sea;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vaoEmpty);
    const gap = o.lastT == null ? Infinity : f.time - o.lastT;
    if (f.force || !(gap >= 0 && gap < 2)) {
      for (let i = 24; i >= 0; i--) this.oceanStep(sea, f.time - i * 0.5, 0.5, i === 24);
    } else if (gap > 0 || f.sea.check) {
      this.oceanStep(sea, f.time, gap, false);
    }
    o.lastT = f.time;
  }

  oceanStep(sea, t, dt, clear) {
    const gl = this.gl, o = this.ocean, n = O.N;
    let p = this.progs.oceanSpec;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.fft[0].fb);
    gl.viewport(0, 0, 2 * n, n);
    gl.uniform4fv(p.u.uSeaA, sea.a);
    gl.uniform4fv(p.u.uSeaB, sea.b);
    gl.uniform3f(p.u.uPatch, O.L0, O.L1, O.KSPLIT);
    gl.uniform1f(p.u.uT, ((t % O.LOOP) + O.LOOP) % O.LOOP);
    gl.uniform1f(p.u.uLoop, O.LOOP);
    gl.uniform1f(p.u.uHeight, sea.check === "height" ? 1 : 0);
    this.bind(p, "uGauss", o.gauss, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    p = this.progs.oceanFFT;
    gl.useProgram(p.p);
    let cur = 0;
    for (let vert = 0; vert < 2; vert++)
      for (const [radix, ns] of [[8, 1], [16, 8]]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, o.fft[1 - cur].fb);
        this.bind(p, "uIn", o.fft[cur].t, 0);
        gl.uniform1i(p.u.uNs, ns);
        gl.uniform1i(p.u.uR, radix);
        gl.uniform1i(p.u.uVert, vert);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        cur = 1 - cur;
      }
    o.fftCur = cur;
    p = this.progs.oceanSurf;
    gl.useProgram(p.p);
    gl.viewport(0, 0, n, n);
    for (let c = 0; c < 2; c++) {
      const s = o.surf[c], next = s.cur ^ 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.t[next].fb);
      this.bind(p, "uFFT", o.fft[cur].t, 0);
      this.bind(p, "uPrev", s.t[s.cur].foam || s.t[s.cur].t, 1);
      this.bind(p, "uCtl", o.ctl[o.ctlCur].t, 2);
      gl.uniform1i(p.u.uC, c);
      gl.uniform4f(p.u.uFoam, sea.foamThr, clear ? 0 : Math.exp(-dt / O.FOAM_TAU), sea.foamThr > -0.5 ? sea.foamBand : 0, Math.min(1, dt * O.FOAM_SPREAD));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      s.cur = next;
      gl.bindTexture(gl.TEXTURE_2D, s.t[next].t);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    /* The foam's share, measured, moves the threshold (FOAM_CTL_FS). */
    p = this.progs.oceanCtl;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.ctl[1 - o.ctlCur].fb);
    gl.viewport(0, 0, 1, 1);
    this.bind(p, "uSurf", o.surf[0].t[o.surf[0].cur].t, 0);
    this.bind(p, "uCtl", o.ctl[o.ctlCur].t, 1);
    gl.uniform3f(p.u.uWant, sea.foamThr > -0.5 ? sea.foamWant : 0, O.FOAM_GAIN * Math.min(dt, 0.5), sea.resetFoam ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    o.ctlCur = 1 - o.ctlCur;
  }

  /* The buildings seen from the key light, depth only. The light's frame is
     fitted to the buildings as it sees them: their sites, a footprint's
     reach round each, from the ground to the roof. */
  drawBShadow(f) {
    const gl = this.gl, B = this.bsh, k = f.keyDir;
    if (!B) return;
    B.on = 0;
    if (!B.ok || !this.buildMesh || k[1] < 0.03) return;
    const fw = [-k[0], -k[1], -k[2]];
    const rl = Math.hypot(fw[2], fw[0]) || 1, r = [-fw[2] / rl, 0, fw[0] / rl];
    const up = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
    const st = this.data.buildings.sites;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity, d0 = Infinity, d1 = -Infinity;
    for (let i = 0; i < st.length; i += 3) {
      const x = st[i], z = st[i + 1];
      const a = x * r[0] + z * r[2], bh = x * up[0] + z * up[2], dh = x * fw[0] + z * fw[2];
      if (a < a0) a0 = a; if (a > a1) a1 = a;
      for (let j = 0; j < 2; j++) {
        const y = j ? st[i + 2] : -12, b = bh + y * up[1], d = dh + y * fw[1];
        if (b < b0) b0 = b; if (b > b1) b1 = b; if (d < d0) d0 = d; if (d > d1) d1 = d;
      }
    }
    if (!(a1 > a0)) return;
    const M = 90;
    a0 -= M; a1 += M; b0 -= M; b1 += M; d0 -= M; d1 += M;
    const sa = 2 / (a1 - a0), sb = 2 / (b1 - b0), sd = 2 / (d1 - d0), m = B.m;
    m[0] = r[0] * sa;  m[4] = r[1] * sa;  m[8] = r[2] * sa;   m[12] = -(a0 + a1) / 2 * sa;
    m[1] = up[0] * sb; m[5] = up[1] * sb; m[9] = up[2] * sb;  m[13] = -(b0 + b1) / 2 * sb;
    m[2] = fw[0] * sd; m[6] = fw[1] * sd; m[10] = fw[2] * sd; m[14] = -(d0 + d1) / 2 * sd;
    m[3] = 0; m[7] = 0; m[11] = 0; m[15] = 1;
    B.bias = 0.6 / (d1 - d0);
    const p = this.progs.bsh;
    gl.bindFramebuffer(gl.FRAMEBUFFER, B.fb);
    gl.viewport(0, 0, B.w, B.h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2.0);
    gl.useProgram(p.p);
    gl.uniform3fv(p.u.uCam, f.cam);
    gl.uniformMatrix4fv(p.u.uVP, false, m);
    gl.bindVertexArray(this.buildMesh.vao);
    gl.drawElements(gl.TRIANGLES, this.buildMesh.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    B.on = 1;
  }

  /* Not in the mirror: a shadowed street is not to be told apart in the
     ripples, and the lookup there cost a third of its price. */
  bindBShadow(p, mirror) {
    const gl = this.gl, B = this.bsh;
    if (!B || p.u.uBShadow === undefined) return;
    this.bind(p, "uBShadow", B.t, 13);   /* its own unit: a sampler2D left on a depth texture fails the draw */
    gl.uniformMatrix4fv(p.u.uBVP, false, B.m);
    gl.uniform2f(p.u.uBOn, mirror ? 0 : B.on, B.bias);
  }

  drawShadow(f) {
    const gl = this.gl, p = this.progs.shadow;
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(p.p);
    gl.uniform4fv(p.u.uGrid, this.grid);
    gl.uniform3fv(p.u.uKey, f.keyDir);
    this.bind(p, "uH", this.tHeight, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fb);
    gl.viewport(0, 0, this.shadow.w, this.shadow.h);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

function toHalf(v) {
  const f = new Float32Array([v]), i = new Uint32Array(f.buffer)[0];
  const s = (i >>> 16) & 0x8000, e = ((i >>> 23) & 0xff) - 112, m = i & 0x7fffff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7c00;
  return s | (e << 10) | (m >>> 13);
}
