/* The city as the points it was measured in, from the same two files the
   opening is drawn from: they are already in the browser's cache when the
   reader gets here, so this costs no second download. Decodes them as
   bergen/scene.js does, scatters points over the ground and the buildings,
   and hands back ten bytes a point: x, y, z as int16 and r, g, b, 0. */

const R = 5200;            /* metres from the centre of the square to the rim */

async function bytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + " " + r.status);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/* Seeded, so the city is the same one every time. */
let seed = 20261222;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

onmessage = async ({ data: { base, count } }) => {
  try {
    const [scene, ter, bld] = await Promise.all([fetch(base + "scene.json").then((r) => r.json()), bytes(base + "terrain.bin"), bytes(base + "buildings.bin")]);
    const g = scene.grid, n = g.w * g.h, h = new Float32Array(n), v = new Int32Array(n);
    const canopyAt = 4 + new DataView(ter.buffer, ter.byteOffset, 4).getUint32(0, true) + n;
    for (let i = 0, o = 4; i < n; i++) {
      let q = 0, s = 0, b;
      do { b = ter[o++]; q |= (b & 127) << s; s += 7; } while (b & 128);
      const c = i % g.w, left = c ? v[i - 1] : 0, up = i >= g.w ? v[i - g.w] : 0, ul = c && i >= g.w ? v[i - g.w - 1] : 0;
      v[i] = ((q >>> 1) ^ -(q & 1)) + left + up - ul;
      h[i] = v[i] * g.quant + g.offset;
    }
    const out = new ArrayBuffer(count * 10), p = new Int16Array(out), c = new Uint8Array(out);
    let k = 0;
    const put = (x, y, z, r, gg, b) => { const a = k * 5, d = k * 10 + 6; p[a] = x / R * 32000; p[a + 1] = y / R * 32000; p[a + 2] = z / R * 32000; c[d] = r; c[d + 1] = gg; c[d + 2] = b; k++; };
    /* The rim thins out instead of ending. */
    const kept = (x, z) => rnd() < Math.min(1, (R - Math.hypot(x, z)) / 1500);

    /* Buildings: along the walls and round the eaves, more on a bigger one. */
    const dv = new DataView(bld.buffer, bld.byteOffset, bld.byteLength), all = [];
    for (let o = 0; o < bld.length;) {
      const m = dv.getUint8(o); let x = dv.getInt16(o + 1, true), z = dv.getInt16(o + 3, true);
      const foot = dv.getInt16(o + 5, true) / 4, high = dv.getUint16(o + 7, true) / 4, ring = [x, z]; o += 9;
      for (let i = 1; i < m; i++, o += 2) { x += dv.getInt8(o); z += dv.getInt8(o + 1); ring.push(x, z); }
      let per = 0; for (let i = 0; i < m; i++) { const j = (i + 1) % m; per += Math.hypot(ring[j * 2] - ring[i * 2], ring[j * 2 + 1] - ring[i * 2 + 1]); }
      if (Math.hypot(ring[0], ring[1]) < R) all.push({ ring, foot, high, per, w: 3 + Math.min(60, per * high / 90) });
    }
    const share = count * .42 / all.reduce((a, b) => a + b.w, 0);
    for (const b of all) {
      const m = b.ring.length / 2, tone = rnd();
      for (let q = b.w * share + rnd(); q >= 1 && k < count; q--) {
        let t = rnd() * b.per, i = 0, l;
        for (; ; i = (i + 1) % m) { const j = (i + 1) % m; l = Math.hypot(b.ring[j * 2] - b.ring[i * 2], b.ring[j * 2 + 1] - b.ring[i * 2 + 1]); if (t <= l || i === m - 1) break; t -= l; }
        const j = (i + 1) % m, f = l ? Math.min(1, t / l) : 0, x = b.ring[i * 2] + (b.ring[j * 2] - b.ring[i * 2]) * f, z = b.ring[i * 2 + 1] + (b.ring[j * 2 + 1] - b.ring[i * 2 + 1]) * f;
        if (!kept(x, z)) continue;
        const up = rnd() < .5 ? 1 : rnd(), s = .5 + .5 * up;
        tone < .5 ? put(x, b.foot + b.high * up, z, 255 * s, 214 * s, 158 * s) : tone < .88 ? put(x, b.foot + b.high * up, z, 250 * s, 240 * s, 224 * s) : put(x, b.foot + b.high * up, z, 255 * s, 156 * s, 104 * s);
      }
    }
    /* Ground: evenly by area, lit from the north-west as a map is. */
    const at = (x, z) => { const a = Math.min(g.w - 2, Math.max(1, (x / g.res + g.w / 2) | 0)), b = Math.min(g.h - 2, Math.max(1, (z / g.res + g.h / 2) | 0)); return b * g.w + a; };
    for (let tries = 0; k < count && tries < count * 12; tries++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * R, x = Math.cos(a) * r, z = Math.sin(a) * r, i = at(x, z), y = h[i];
      if (!kept(x, z)) continue;
      if (y < .6) { if (rnd() < .11) put(x, 0, z, 44, 88, 150); continue; }
      const lit = Math.min(1.5, Math.max(.28, .78 - (h[i + 1] - h[i - 1]) / (2 * g.res) * 1.1 - (h[i + g.w] - h[i - g.w]) / (2 * g.res) * 1.1));
      const t = Math.min(1, y / 420), snow = Math.max(0, Math.min(1, (y - 380) / 220));
      put(x, y + ter[canopyAt + i] * .5 * rnd(), z, Math.min(255, (78 + 84 * t + 110 * snow) * lit), Math.min(255, (128 + 52 * t + 80 * snow) * lit), Math.min(255, (152 + 52 * t + 60 * snow) * lit));
    }
    postMessage({ points: out.slice(0, k * 10), count: k }, []);
  } catch (e) { postMessage({ error: String(e) }); }
};
