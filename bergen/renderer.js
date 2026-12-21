/* The renderer. WebGL2, no libraries.

   One frame is five passes:
     1. the world mirrored in the water plane, at half resolution;
     2. the world itself: sky, stars, terrain, water, into a float buffer;
     3. a bloom chain, down and up;
     4. the final pass to the canvas: exposure, tone, rain on the glass.
   Two more run only when something has moved: the sky-view table when the
   sun or moon has, and the shadow field when the key light has.

   The camera sits on a polar grid: rings of vertices around it, spaced
   exponentially outward, so the mesh is dense where the terrain is near and
   sparse where it is far, at about one vertex per data cell on screen. */

import * as S from "./shaders.js?v=32";
import { ATTRS } from "./gl.js?v=32";

const HALF_FLOAT = 0x140b;
const NO_FLASH = new Float32Array(3);
const NO_CARS = new Float32Array(18);
/* Rockets in the air at once, and sparks per rocket. */
export const FW_MAX = 128, FW_SPARKS = 160, FW_TRAIL = 4;
/* Fløibanen: two cars, five faces each (no floor), two triangles a face. */
export const CAR_VERTS = 2 * 5 * 6;

export class Renderer {
  constructor(canvas, data) {
    const gl = canvas.getContext("webgl2", ATTRS);
    if (!gl) throw new Error("no webgl2");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("no float render targets");
    this.floatLinear = !!gl.getExtension("OES_texture_float_linear");
    this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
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
      fogBake: this.program(S.FULL_VS, S.FOG_BAKE_FS),
      sky: this.program(S.FULL_VS, S.SKY_FS),
      stars: this.program(S.STAR_VS, S.STAR_FS),
      terrain: this.program(S.TERRAIN_VS, S.TERRAIN_FS),
      water: this.program(S.TERRAIN_VS, S.WATER_FS),
      build: this.program(S.BUILD_VS, S.BUILD_FS),
      lum: this.program(S.FULL_VS, S.LUM_FS),
      adapt: this.program(S.FULL_VS, S.ADAPT_FS),
      win: this.program(S.WIN_VS, S.WIN_FS),
      decor: this.program(S.DECOR_VS, S.GLOW_FS),
      street: this.program(S.STREET_VS, S.GLOW_FS),
      fw: this.program(S.FW_VS, S.GLOW_FS),
      flag: this.program(S.FLAG_VS, S.FLAG_FS),
      car: this.program(S.CAR_VS, S.CAR_FS),
      name: this.program(S.NAME_VS, S.NAME_FS),
      down: this.program(S.FULL_VS, S.DOWN_FS),
      up: this.program(S.FULL_VS, S.UP_FS),
      final: this.program(S.FULL_VS, S.FINAL_FS),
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
    if (depth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error("framebuffer incomplete");
    return { t, fb, rb, w, h };
  }

  free(tg) {
    if (!tg) return;
    const gl = this.gl;
    gl.deleteTexture(tg.t);
    gl.deleteFramebuffer(tg.fb);
    if (tg.rb) gl.deleteRenderbuffer(tg.rb);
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
    this.lum = this.target(64, 32, false);
    gl.bindTexture(gl.TEXTURE_2D, this.lum.t);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    this.lumLevel = Math.log2(64);
    /* The adapted exposure (log10), two 1x1 float targets read and written
       in turn. Full float: in half float an easing step of a few thousandths
       rounds to nothing, and the exposure would stall short of its target. */
    this.exp = [0, 1].map(() => {
      const t = this.tex(1, 1, gl.R32F, gl.RED, gl.FLOAT, null, gl.NEAREST, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { t, fb };
    });
    this.expCur = 0;

    /* The water's normal map: a tiling height field of random waves with
       integer wave numbers, so it repeats seamlessly, differentiated into
       slopes and mipmapped. */
    {
      const N = 256, hgt = new Float32Array(N * N);
      let seed = 7;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      /* sin(X + Y) = sin X cos Y + cos X sin Y: one row and one column of
         sines per wave instead of a sine per texel, 4x faster and the same
         bytes (checked against the per-texel sum). */
      const sx = new Float64Array(N), cx = new Float64Array(N);
      for (let k = 0; k < 90; k++) {
        const kx = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.35)), ky = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.35));
        if (!kx && !ky) continue;
        const amp = 1 / Math.pow(Math.hypot(kx, ky), 1.6), ph = rnd() * 6.283;
        for (let x = 0; x < N; x++) { const a = 6.283 * kx * x / N; sx[x] = Math.sin(a); cx[x] = Math.cos(a); }
        for (let y = 0; y < N; y++) {
          const b = 6.283 * ky * y / N + ph, cs = amp * Math.cos(b), sn = amp * Math.sin(b), row = y * N;
          for (let x = 0; x < N; x++) hgt[row + x] += sx[x] * cs + cx[x] * sn;
        }
      }
      const px = new Uint8Array(N * N * 4);
      let max = 0;
      const gx = new Float32Array(N * N), gy = new Float32Array(N * N);
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const i = y * N + x;
          gx[i] = hgt[y * N + ((x + 1) % N)] - hgt[y * N + ((x + N - 1) % N)];
          gy[i] = hgt[((y + 1) % N) * N + x] - hgt[((y + N - 1) % N) * N + x];
          max = Math.max(max, Math.abs(gx[i]), Math.abs(gy[i]));
        }
      for (let i = 0; i < N * N; i++) {
        px[i * 4] = Math.round((gx[i] / max * 0.5 + 0.5) * 255);
        px[i * 4 + 1] = Math.round((gy[i] / max * 0.5 + 0.5) * 255);
        px[i * 4 + 2] = 128; px[i * 4 + 3] = 255;
      }
      this.tWave = this.tex(N, N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, px, gl.LINEAR, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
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
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, b.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.buildMesh = { vao, count: b.idx.length };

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
    if (u.uFlash) gl.uniform3fv(u.uFlash, f.flash || NO_FLASH);
    this.bind(p, "uSky", this.lut.t, 1);
    this.bind(p, "uNoise", this.tNoise, 2);
    if (u.uFogMap) this.bind(p, "uFogMap", this.fogMap.t, 8);
  }

  /* --------------------------------------------------------------- frame */

  resize(w, h) {
    if (this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    this.free(this.scene); this.free(this.refl);
    (this.bloom || []).forEach((b) => this.free(b));
    this.scene = this.target(w, h, true);
    this.refl = this.target(Math.max(1, w >> 1), Math.max(1, h >> 1), true);
    this.bloom = [];
    let bw = w, bh = h;
    for (let i = 0; i < 5; i++) {
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
      this.bloom.push(this.target(bw, bh, false));
    }
  }

  render(f) {
    if (this.lost) return;
    const gl = this.gl;
    const [w, h] = this.size;

    const moved = (a, b, eps) => !b || Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > eps;
    const lutKey = [f.sunDir[0] + f.moonDir[0] * 0.01, f.sunDir[1] + f.wx2[3] * 0.1, f.sunDir[2] + f.mie * 1e3];
    if (f.force || moved(lutKey, this.lastLUT, 0.0015)) { this.drawLUT(f); this.lastLUT = lutKey; }
    if (f.force || moved(f.keyDir, this.lastShadow, 0.002)) { this.drawShadow(f); this.lastShadow = f.keyDir.slice(); }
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

    /* 1. Reflection. */
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.refl.fb);
    gl.viewport(0, 0, this.refl.w, this.refl.h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (!(f.skip & 1)) this.drawWorld(f, true);

    /* 2. The world. */
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fb);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.drawWorld(f, false);

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vaoEmpty);
    this.measure(f);

    /* 3. Bloom. */
    const down = this.progs.down;
    gl.useProgram(down.p);
    let src = this.scene;
    for (let i = 0; i < this.bloom.length; i++) {
      const dst = this.bloom[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, dst.w, dst.h);
      this.bind(down, "uSrc", src.t, 0);
      gl.uniform2f(down.u.uTexel, 1 / src.w, 1 / src.h);
      gl.uniform1f(down.u.uFirst, i === 0 ? 1 : 0);
      gl.uniform1f(down.u.uExposure, f.exposure);
      this.bind(down, "uExp", this.exp[this.expCur].t, 6);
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
    this.bind(fin, "uScene", this.scene.t, 0);
    this.bind(fin, "uBloom", this.bloom[0].t, 3);
    gl.uniform1f(fin.u.uExposure, f.exposure);
    this.bind(fin, "uExp", this.exp[this.expCur].t, 6);
    gl.uniform1f(fin.u.uTime, f.time);
    gl.uniform2f(fin.u.uView, w, h);
    gl.uniform4fv(fin.u.uWx, f.wx);
    gl.uniform4fv(fin.u.uWx2, f.wx2);
    gl.uniform1f(fin.u.uLens, f.lens);
    gl.uniform1f(fin.u.uNight, f.night);
    gl.uniform1f(fin.u.uHigh, f.high);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  drawWorld(f, mirror) {
    const gl = this.gl;
    const m = mirror ? 1 : 0;
    const view = mirror ? this.refl : this.scene;

    /* Sky, at the far plane. */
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
    gl.depthMask(true);

    /* Terrain. */
    const tp = this.progs.terrain;
    gl.useProgram(tp.p);
    this.common(tp, f);
    gl.uniformMatrix4fv(tp.u.uVP, false, f.vp);
    gl.uniform1f(tp.u.uMirror, m);
    gl.uniform1f(tp.u.uFlat, 0);
    gl.uniform1f(tp.u.uSnowLine, f.snowLine);
    gl.uniform1f(tp.u.uKeyMoon, f.keyMoon ? 1 : 0);
    gl.uniform1f(tp.u.uDebug, f.debug || 0);
    this.bind(tp, "uH", this.tHeight, 0);
    this.bind(tp, "uN", this.normal.t, 3);
    this.bind(tp, "uShadow", this.shadow.t, 4);
    this.bind(tp, "uL", this.tLights, 5);
    this.bind(tp, "uC", this.tCanopy, 6);
    const tm = mirror ? this.terrainMeshCoarse : this.terrainMesh;
    gl.bindVertexArray(tm.vao);
    if (!(f.skip & 2)) gl.drawElements(gl.TRIANGLES, tm.count, gl.UNSIGNED_INT, 0);

    /* Buildings. */
    const bp = this.progs.build;
    gl.useProgram(bp.p);
    this.common(bp, f);
    gl.uniformMatrix4fv(bp.u.uVP, false, f.vp);
    gl.uniform1f(bp.u.uMirror, m);
    gl.uniform1f(bp.u.uLit, f.lit);
    gl.uniform1f(bp.u.uWinGain, f.winGain);
    gl.uniform1f(bp.u.uSnowLine, f.snowLine);
    gl.uniform1f(bp.u.uKeyMoon, f.keyMoon ? 1 : 0);
    this.bind(bp, "uShadow", this.shadow.t, 4);
    gl.bindVertexArray(this.buildMesh.vao);
    if (!(f.skip & 4)) gl.drawElements(gl.TRIANGLES, this.buildMesh.count, gl.UNSIGNED_INT, 0);

    /* Fløibanen. */
    if (f.funicular) {
      const cp = this.progs.car, fb = f.funicular;
      gl.useProgram(cp.p);
      this.common(cp, f);
      gl.uniformMatrix4fv(cp.u.uVP, false, f.vp);
      gl.uniform1f(cp.u.uMirror, m);
      gl.uniform1f(cp.u.uKeyMoon, f.keyMoon ? 1 : 0);
      gl.uniform1f(cp.u.uWinGain, f.winGain);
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

    /* Lit windows, added, depth-tested against the city but not writing. */
    if (f.lit > 0.09 && !(f.skip & 8)) {
      const wp2 = this.progs.win;
      gl.useProgram(wp2.p);
      this.common(wp2, f);
      gl.uniformMatrix4fv(wp2.u.uVP, false, f.vp);
      gl.uniform1f(wp2.u.uMirror, m);
      gl.uniform1f(wp2.u.uLit, f.lit);
      gl.uniform1f(wp2.u.uWinGain, f.winGain);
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

    if (mirror) return;

    /* Water. */
    const wp = this.progs.water;
    gl.useProgram(wp.p);
    this.common(wp, f);
    gl.uniformMatrix4fv(wp.u.uVP, false, f.vp);
    gl.uniform1f(wp.u.uMirror, 0);
    gl.uniform1f(wp.u.uFlat, 1);
    this.bind(wp, "uH", this.tHeight, 0);
    this.bind(wp, "uRefl", this.refl.t, 3);
    this.bind(wp, "uWave", this.tWave, 4);
    this.bind(wp, "uShadow", this.shadow.t, 5);
    gl.uniform1f(wp.u.uKeyMoon, f.keyMoon ? 1 : 0);
    gl.uniform2f(wp.u.uView, view.w, view.h);
    gl.bindVertexArray(this.waterMesh.vao);
    if (!(f.skip & 16)) gl.drawElements(gl.TRIANGLES, this.waterMesh.count, gl.UNSIGNED_INT, 0);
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
