/* Which houses the opening can ever show -> assets/bergen/seen.bin

     python3 -m http.server 8791 --bind 127.0.0.1     (in the site's folder)
     PLAYWRIGHT=/path/to/playwright-core node tools/bake_seen.mjs

   From just over the fjord the front rows hide most of the town. This draws
   every house in a colour of its own, 4096 pixels wide over a field a good
   deal wider than any screen's, from the corners and the middle of the space
   the camera drifts and scrolls in, and from the same places under the water
   for the mirror, and keeps each house that shows six pixels in any of them (fewer is a chip of
   roof in a gap). One
   bit a house, in buildings.bin's order; run it again when that file, the
   terrain, the roofs (scene.js) or the camera change. A file of another
   length is ignored by the page, which then draws them all. */
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright-core").then((m) => m.default || m);
const b = await chromium.launch({ executablePath: process.env.CHROME || homedir() + "/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome",
  args: ["--use-angle=vulkan", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1280, height: 640 } });
await p.goto("http://127.0.0.1:8791/_lab.html?still&clean&scale=1&wx=0,0,0,0&all");
await p.waitForFunction(() => window.__api, null, { timeout: 60000 });
const bits = await p.evaluate(async () => {
  __api.pause();
  const R = __api.renderer, gl = R.gl, B = R.data.buildings, n = B.count;
  let f = null;
  const real = R.render;
  R.render = (x) => { f = x; };
  __api.bench(1);
  R.render = real;
  const W = 4096, H = 1536;
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
  const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
  const HEAD = `#version 300 es
precision highp float;`;
  const id = R.program(`${HEAD}
in vec3 aPos; in vec3 aUV; uniform mat4 uVP; uniform vec3 uCam; uniform float uM; flat out float vI;
void main() { float r = length(aPos.xz - uCam.xz); vec3 p = aPos; p.y = (p.y - r * r / (2.0 * 6371e3 / 0.87)) * uM; vI = mod(floor(aUV.z / 8.0), 16384.0); gl_Position = uVP * vec4(p, 1.0); }`,
  `${HEAD}
flat in float vI; out vec4 o; void main() { o = vec4(mod(vI, 256.0), floor(vI / 256.0), 0.0, 255.0) / 255.0; }`);
  const seen = new Uint8Array(n + 1), px = new Uint8Array(W * H * 4), counts = [];
  /* The field: 90 degrees across. */
  const aspect = 1280 / 640, kx = 1 / (f.proj[0] * Math.tan(45 * Math.PI / 180)), ky = kx * (W / H) / aspect;
  for (const dy of [-3, 25, 62]) for (const [dx, dz] of [[0, 0], [45, 35], [45, -35], [-45, 35], [-45, -35]]) for (const m of [1, -1]) {
    const vp = Array.from(f.vp), cam = [f.cam[0] + dx, f.cam[1] + dy, f.cam[2] + dz];
    for (let r = 0; r < 4; r++) vp[12 + r] -= vp[r] * dx + vp[4 + r] * dy + vp[8 + r] * dz;
    for (let c = 0; c < 16; c += 4) { vp[c] *= kx; vp[c + 1] *= ky; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const T = R.progs.terrain;
    gl.colorMask(false, false, false, false);
    gl.useProgram(T.p); R.common(T, { ...f, cam }); gl.uniformMatrix4fv(T.u.uVP, false, vp); gl.uniform1f(T.u.uMirror, m < 0 ? 1 : 0); gl.uniform1f(T.u.uFlat, 0);
    R.bind(T, "uH", R.tHeight, 0); R.bind(T, "uN", R.normal.t, 3); R.bind(T, "uShadow", R.shadow.t, 4); R.bind(T, "uL", R.tLights, 5); R.bind(T, "uC", R.tCanopy, 6); R.bindBShadow(T, true);
    /* The coarse mesh dips under the fine one here and there: a house it lets
       show is only one drawn for nothing. */
    gl.bindVertexArray(R.terrainMesh.vao); gl.drawElements(gl.TRIANGLES, R.terrainMesh.count, gl.UNSIGNED_INT, 0);
    gl.colorMask(true, true, true, true);
    gl.useProgram(id.p); gl.uniformMatrix4fv(id.u.uVP, false, vp); gl.uniform3fv(id.u.uCam, cam); gl.uniform1f(id.u.uM, m);
    gl.bindVertexArray(R.buildMesh.vao); gl.enableVertexAttribArray(2);
    gl.drawElements(gl.TRIANGLES, R.buildMesh.count, gl.UNSIGNED_INT, 0);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let k = 0;
    const area = new Uint32Array(n + 1);
    for (let i = 0; i < px.length; i += 4) if (px[i + 3]) area[px[i] + 256 * px[i + 1]]++;
    for (let j = 1; j <= n; j++) if (area[j] >= 6 && !seen[j]) { seen[j] = 1; k++; }
    counts.push(k);
  }
  const out = new Uint8Array(Math.ceil(n / 8));
  let sum = 0;
  for (let j = 1; j <= n; j++) if (seen[j]) { out[(j - 1) >> 3] |= 1 << ((j - 1) & 7); sum++; }
  return { out: [...out], sum, n, counts, err: gl.getError() };
});
await b.close();
if (bits.err || !bits.sum) throw new Error("nothing drawn: " + JSON.stringify(bits.err));
writeFileSync(new URL("../assets/bergen/seen.bin", import.meta.url), Buffer.from(bits.out));
console.log(`${bits.sum} of ${bits.n} houses can be seen; new ones a view: ${bits.counts}`);
