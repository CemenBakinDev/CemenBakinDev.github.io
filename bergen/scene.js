/* Bergen, now. The opening field of alexanderfomin.no.

   start(canvas, options) loads the baked terrain and stars, asks MET Norway
   and NOAA for the conditions, and draws the city at this instant until the
   field leaves the screen. Everything it knows it also reports through
   options.onState, so the page can print what it is showing, and the summit
   positions through options.onLabels.

   It is decoration with a claim attached: the canvas is aria-hidden, the page
   reads the same without it, and a browser without WebGL2 or with reduced
   motion gets a still frame or the poster image. */

import * as A from "./astro.js?v=45";
import * as W from "./weather.js?v=45";
import * as C from "./calendar.js?v=45";
import * as FB from "./floibanen.js?v=45";
import * as O from "./ocean.js?v=45";
import * as RN from "./rain.js?v=45";
import { Renderer, FW_MAX } from "./renderer.js?v=45";

const D2R = Math.PI / 180;
const LAT = 60.3913, LON = 5.3221;

/* Where the camera stands: on Byfjorden, off the end of Nordnes, looking
   south-east into the bowl between the mountains. Grid metres from the
   centre of the baked square; heading is grid azimuth. */
export const CAMERAS = {
  fjord: { x: -1705, z: -1861, y: 22, heading: 140, pitch: 3.2, fov: 62, mesh: [720, 640] },
};

/* ------------------------------------------------------------------ data */

async function bytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + " " + r.status);
  const buf = new Uint8Array(await r.arrayBuffer());
  /* gzip by magic number: if the host already undid our gzip with its own
     content-encoding, the bytes arrive raw and are used as they are. */
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  return buf;
}

export async function load(base) {
  const [scene, terrain, stars, buildings, roads, floibanen] = await Promise.all([
    fetch(base + "scene.json").then((r) => r.json()),
    bytes(base + "terrain.bin"),
    bytes(base + "stars.bin"),
    bytes(base + "buildings.bin"),
    /* Street lights are a layer, not the scene: without them it still draws. */
    bytes(base + "roads.bin").catch(() => null),
    /* So is Fløibanen. */
    fetch(base + "floibanen.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const g = scene.grid, n = g.w * g.h;
  const vlen = new DataView(terrain.buffer, terrain.byteOffset, 4).getUint32(0, true);
  const res = new Int32Array(n);
  for (let i = 0, o = 4; i < n; i++) {
    let v = 0, shift = 0, b;
    do { b = terrain[o++]; v |= (b & 127) << shift; shift += 7; } while (b & 128);
    res[i] = (v >>> 1) ^ -(v & 1);
  }
  const lights = terrain.subarray(4 + vlen, 4 + vlen + n);
  const canopy = terrain.subarray(4 + vlen + n, 4 + vlen + 2 * n);
  /* Undo the 2D predictor: v = p + left + up - upleft. */
  const v = new Int32Array(n);
  for (let r = 0; r < g.h; r++) {
    const o = r * g.w;
    for (let c = 0; c < g.w; c++) {
      const i = o + c;
      const left = c ? v[i - 1] : 0, up = r ? v[i - g.w] : 0, ul = r && c ? v[i - g.w - 1] : 0;
      v[i] = res[i] + left + up - ul;
    }
  }
  /* The surface the eye sees is the ground plus whatever stands on it: the
     laser scan's treetops and roofs. */
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) heights[i] = v[i] * g.quant + g.offset + canopy[i] * 0.5;

  const count = stars.length / 6;
  const dv = new DataView(stars.buffer, stars.byteOffset, stars.byteLength);
  const st = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    const ra = dv.getUint16(i * 6, true) / 65535 * 2 * Math.PI;
    const de = dv.getInt16(i * 6 + 2, true) / 32767 * Math.PI / 2;
    st[i * 5] = Math.cos(de) * Math.cos(ra);
    st[i * 5 + 1] = Math.cos(de) * Math.sin(ra);
    st[i * 5 + 2] = Math.sin(de);
    st[i * 5 + 3] = dv.getUint8(i * 6 + 4) / 30 - 2;
    st[i * 5 + 4] = dv.getInt8(i * 6 + 5) / 60;
  }
  return { ...scene, heights, lights, canopy, stars: st, roads, floibanen, buildings: await buildingMesh(buildings, scene.camera) };
}

/* Long loops at startup stop every 30 ms and let the page answer input. */
const breathe = () => new Promise((r) => setTimeout(r, 0));

/* Outlines to triangles: four vertices per wall so each wall keeps its own
   flat normal, and the roof filled by ear clipping. Interleaved as
   position, normal, (along the wall, up the wall, building id). */
async function buildingMesh(buf, cam) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const verts = [], idx = [], wins = [], sites = [];
  /* What the camera can see of each building, nearest building first: about
     half the walls face away from it for good, and what is hidden behind a
     nearer block should be turned down by the depth test, not painted over.
     The shadow map still takes them all. A face counts as seen while its
     plane is no more than 70 m past the camera, which is farther than the
     camera wanders (frameParams). */
  const seen = [], blocks = [];
  const faces = (px, py, pz, nx, ny, nz) => nx * (cam.x - px) + ny * (cam.y - py) + nz * (cam.z - pz) > -70;
  let o = 0, id = 0, t0 = performance.now();
  await breathe();
  while (o < buf.length) {
    if (performance.now() - t0 > 30) { await breathe(); t0 = performance.now(); }
    const n = dv.getUint8(o);
    let x = dv.getInt16(o + 1, true), z = dv.getInt16(o + 3, true);
    const foot = dv.getInt16(o + 5, true) / 4;
    let height = dv.getUint16(o + 7, true) / 4;
    o += 9;
    const ring = [[x, z]];
    for (let i = 1; i < n; i++) {
      x += dv.getInt8(o); z += dv.getInt8(o + 1); o += 2;
      ring.push([x, z]);
    }
    id++;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % n];
      area += x0 * z1 - x1 * z0;
    }
    if (area < 0) ring.reverse();
    /* The laser grid is 6.25 m, so an outline smaller than a cell, or a
       sliver, takes the height of whatever else is in its cell: a tree, a
       neighbour's roof. The stub that stood in the water off Nordnes was a
       25 m2 bath house given the park's trees, 14 m (2026-12-21). A sliver
       is kept to three times its width, a one-cell outline to three storeys. */
    let span = 0;
    for (const [ax, az] of ring) for (const [bx, bz] of ring) span = Math.max(span, Math.hypot(ax - bx, az - bz));
    height = Math.min(height, Math.max(4, 3 * Math.abs(area) / 2 / Math.max(span, 1)), Math.abs(area) < 80 ? 9 : 1e9);
    const top = foot + height, bottom = foot - 4;
    let sx = 0, sz = 0;
    for (const [rx, rz] of ring) { sx += rx; sz += rz; }
    sites.push(sx / n, sz / n, top);
    const rf = roofOf(ring, area / 2, height, id), wallH = rf ? height - rf.rise : height, eave = foot + wallH;
    let along = 0;
    blocks.push([Math.hypot(sx / n - cam.x, sz / n - cam.z), seen.length]);
    for (let i = 0; i < n; i++) {
      const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % n];
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 1;
      const nx = dz / len, nz = -dx / len;
      const b = verts.length / 9;
      verts.push(x0, bottom, z0, nx, 0, nz, along, -4, id,
                 x1, bottom, z1, nx, 0, nz, along + len, -4, id,
                 x1, eave, z1, nx, 0, nz, along + len, wallH, id,
                 x0, eave, z0, nx, 0, nz, along, wallH, id);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      if (faces(x0, bottom, z0, nx, 0, nz)) seen.push(b, b + 1, b + 2, b, b + 2, b + 3);
      if (rf) {
        /* The roof face over this wall: from the eaves up to the stretch of
           ridge the wall's two ends rise to. Where both rise to one point it
           is a triangle: a hip, or (upright) a gable end. */
        const [a0, c0] = rf.ridge(x0, z0), [a1, c1] = rf.ridge(x1, z1);
        const fx = (a0 + a1) / 2 - x0, fz = (c0 + c1) / 2 - z0, fy = rf.rise;
        let ux = -dz * fy, uy = dz * fx - dx * fz, uz = dx * fy;
        if (uy < -1e-4 || (Math.abs(uy) < 1e-4 && ux * nx + uz * nz < 0)) { ux = -ux; uy = -uy; uz = -uz; }
        const ul = Math.hypot(ux, uy, uz) || 1;
        const t = (ax, az) => along + Math.max(0, Math.min(len, ((ax - x0) * dx + (az - z0) * dz) / len));
        const r = verts.length / 9;
        verts.push(x0, eave, z0, ux / ul, uy / ul, uz / ul, along, wallH, id,
                   x1, eave, z1, ux / ul, uy / ul, uz / ul, along + len, wallH, id,
                   a1, top, c1, ux / ul, uy / ul, uz / ul, t(a1, c1), height, id,
                   a0, top, c0, ux / ul, uy / ul, uz / ul, t(a0, c0), height, id);
        idx.push(r, r + 1, r + 2, r, r + 2, r + 3);
        if (faces(x0, eave, z0, ux / ul, uy / ul, uz / ul)) seen.push(r, r + 1, r + 2, r, r + 2, r + 3);
      }
      /* One point per window, on the same 2.7 m by 3 m grid the wall shader
         draws, so near and far agree on where the windows are. */
      /* A wall the camera can never see from its spot needs no windows. */
      const facing = nx * (cam.x - (x0 + x1) / 2) + nz * (cam.z - (z0 + z1) / 2);
      const per = facing > 0 ? Math.floor(len / 2.7) : 0, floors = Math.floor((wallH - 0.6) / 3);
      for (let k = 0; k < floors; k++)
        for (let j = 0; j < per; j++) {
          const u = (j + 0.5) * 2.7 / len;
          const cell = Math.floor((along + (j + 0.5) * 2.7) / 2.7);
          wins.push(x0 + dx * u + nx * 0.15, foot + k * 3 + 0.6 + 1.6, z0 + dz * u + nz * 0.15, nx, nz, id * 1.37 + cell * 0.013 + k * 0.071);
        }
      along += len;
    }
    if (rf) continue;
    const b = verts.length / 9;
    for (const [rx, rz] of ring) verts.push(rx, top, rz, 0, 1, 0, 0, height, id);
    const flat = top < cam.y + 70;
    for (const t of earclip(ring)) { idx.push(b + t); if (flat) seen.push(b + t); }
  }
  const near = new Uint32Array(seen.length);
  blocks.forEach((b, i) => { b[2] = i + 1 < blocks.length ? blocks[i + 1][1] : seen.length; });
  let at = 0;
  for (const [, from, to] of blocks.sort((a, b) => a[0] - b[0])) for (let i = from; i < to; i++) near[at++] = seen[i];
  return { verts: new Float32Array(verts), idx: new Uint32Array(idx), near, count: id, windows: new Float32Array(wins),
           sites: new Float32Array(sites) };
}

/* Most of Bergen's houses, and its older blocks, have pitched roofs, and a
   city of flat lids read as a city of boxes (2026-12-21). The laser grid
   (6.25 m) is too coarse to tell a roof's shape, so it is chosen from the
   outline: one that nearly fills its smallest rectangle, under 900 m2 and
   over 4 m tall, gets a gable or, one in four, a hip, at 30 to 42 degrees
   across the short side. The ridge keeps the height the scan measured and
   the eaves come down to meet it. Large, ragged or low ones stay flat, as
   do one small house in eight and half the larger ones. Returns null for a
   flat roof, or the rise and where a point on the eaves meets the ridge. */
function roofOf(ring, area, height, id) {
  area = Math.abs(area);
  if (area > 900 || height < 4 || C.hash(id, 41) < (area < 400 ? 0.12 : 0.5)) return null;
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1e-6) continue;
    const ax = (x1 - x0) / len, az = (z1 - z0) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ax + z * az, v = z * ax - x * az;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const a = (u1 - u0) * (v1 - v0);
    if (!best || a < best.a) best = { a, ax, az, u0, u1, v0, v1 };
  }
  if (!best || area / best.a < 0.82) return null;
  const { ax, az, u0, u1, v0, v1 } = best, um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  /* The centre back in the plane, and the long axis as the ridge's. */
  const cx = um * ax - vm * az, cz = um * az + vm * ax;
  const long = u1 - u0 >= v1 - v0, rx = long ? ax : -az, rz = long ? az : ax;
  const hl = (long ? u1 - u0 : v1 - v0) / 2, hw = (long ? v1 - v0 : u1 - u0) / 2;
  const rise = Math.min(hw * Math.tan((30 + 12 * C.hash(id, 43)) * D2R), height - 2.8, height * 0.45);
  if (rise < 1) return null;
  const lim = C.hash(id, 47) < 0.25 ? Math.max(0, hl - hw) : hl;
  return { rise, ridge: (x, z) => {
    const u = Math.max(-lim, Math.min(lim, (x - cx) * rx + (z - cz) * rz));
    return [cx + rx * u, cz + rz * u];
  } };
}

/* The surface height at grid point (x, z), bilinear. */
function heightAt(data, x, z) {
  const g = data.grid, H = data.heights;
  const c = (x + g.w * g.res / 2) / g.res - 0.5, r = (z + g.h * g.res / 2) / g.res - 0.5;
  const c0 = Math.max(0, Math.min(g.w - 2, Math.floor(c))), r0 = Math.max(0, Math.min(g.h - 2, Math.floor(r)));
  const fx = Math.min(1, Math.max(0, c - c0)), fy = Math.min(1, Math.max(0, r - r0));
  const i = r0 * g.w + c0;
  return (H[i] * (1 - fx) + H[i + 1] * fx) * (1 - fy) + (H[i + g.w] * (1 - fx) + H[i + g.w + 1] * fx) * fy;
}

/* ------------------------------------------------------- street lights */

/* roads.bin (tools/bake_roads.py) as points: position, colour, the sun's
   height in degrees the lamp comes on below, flux in lit windows. A lamp
   stands on the surface the page draws, at a pole's height for its road;
   on a bridge, at the deck the bake gave it. Main roads get white LED and
   the rest sodium orange: the mix Bergen has, not a record of which lamp
   is which. Their flux, in lit windows, was set by eye against the windows:
   a main road's lamp several times a window, a footpath's under two. */
function streetLamps(data) {
  const raw = data.roads;
  if (!raw || raw.length < 4) return null;
  const n = new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, true);
  const out = new Float32Array(n * 9);
  let o = 4, x = 0, z = 0;
  const read = () => {
    let v = 0, shift = 0, b;
    do { b = raw[o++]; v |= (b & 127) << shift; shift += 7; } while (b & 128);
    return (v >>> 1) ^ -(v & 1);
  };
  const pos = new Int32Array(n * 2);
  for (let i = 0; i < n; i++) { x += read(); z += read(); pos[i * 2] = x; pos[i * 2 + 1] = z; }
  const kinds = raw.subarray(o, o + n), decks = raw.subarray(o + n, o + 2 * n);
  const POLE = [10, 8, 7, 4], FLUX = [7, 6, 4.5, 1.6];
  const SODIUM = [1.0, 0.42, 0.08], LED = [1.0, 0.8, 0.6];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    const k = kinds[i] & 3, white = kinds[i] & 4, px = pos[i * 2], pz = pos[i * 2 + 1];
    const y = decks[i] ? decks[i] + 6 : Math.max(1, heightAt(data, px, pz)) + POLE[k];
    const col = white ? LED : SODIUM, f = FLUX[k] * (0.8 + 0.4 * rnd());
    out.set([px, y, pz, col[0], col[1], col[2], -1.2 + 1.8 * rnd(), f, 0], i * 9);
  }
  return out;
}

/* ------------------------------------------------------------ calendar */

/* December's lights, as points: position, colour, phase, flux, twinkle.
   Flux is in lit windows (see GLOW in shaders.js). A real bulb on a string
   is a fraction of one; these are brighter than life, so that from two
   kilometres a string reads as a thread of light. Not too much brighter:
   Bryggen's gables at half a window a bulb added up to two thousand windows
   in a few pixels, and bloomed into a white blob (2026-12-21); a quarter of
   that keeps the outlines and loses the blob. */
function christmasLights(data, decor) {
  const out = [];
  const warm = [1.0, 0.74, 0.46], gold = [1.0, 0.6, 0.26];
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const put = (x, y, z, col, flux, tw) => out.push(x, y, z, col[0], col[1], col[2], rnd(), flux, tw);
  const line = (a, b, step, col, flux, tw) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.round(L / step));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      put(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, col, flux, tw);
    }
  };
  /* Bryggen: each gable facing the harbour outlined, a triangle on the
     wall from the eaves to the ridge, and the corners down to the street. */
  for (const [x0, z0, x1, z1, foot, top] of decor.facades) {
    const L = Math.hypot(x1 - x0, z1 - z0), nx = (z1 - z0) / L * 0.3, nz = -(x1 - x0) / L * 0.3;
    const eave = foot + (top - foot) * 0.6;
    const A0 = [x0 + nx, eave, z0 + nz], A1 = [x1 + nx, eave, z1 + nz];
    const peak = [(x0 + x1) / 2 + nx, top - 0.3, (z0 + z1) / 2 + nz];
    line(A0, peak, 0.5, warm, 0.15, 0.15);
    line(peak, A1, 0.5, warm, 0.15, 0.15);
    line([x0 + nx, foot + 2.6, z0 + nz], A0, 0.5, warm, 0.15, 0.15);
    line([x1 + nx, foot + 2.6, z1 + nz], A1, 0.5, warm, 0.15, 0.15);
  }
  /* The quay: a garland on posts every 14 m, sagging between them. From
  the boat its bulbs are closer together than a pixel, so whatever their
  colour they add up to one warm thread; what shows is the shimmer. */
  const q = decor.quay;
  let run = 0;
  for (let i = 1; i < q.length; i++) {
    const [ax, az] = q[i - 1], [bx, bz] = q[i];
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.0));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const s = (run + L * t) % 14 / 14;
      const ground = Math.max(1.2, heightAt(data, x, z));
      put(x, ground + 4.2 - 1.1 * Math.sin(Math.PI * s), z, rnd() < 0.2 ? gold : warm, 0.3, 0.5);
    }
    run += L;
  }
  /* Torgallmenningen's tree: a spiral of lights up a cone, a star on top.
     From the boat the whole tree is a pixel or two, so its lights add up:
     at half a window each it was 268 windows in one spot, and it bloomed
     into a white blob mid-city (2026-12-21). Now about 65: the brightest
     point in town, and still a point. */
  const [tx, tz, th] = decor.tree;
  const base = heightAt(data, tx, tz);
  for (let i = 0; i < 520; i++) {
    const t = i / 520, a = t * Math.PI * 2 * 11, r = (1 - t) * 4.6 + 0.25;
    put(tx + r * Math.cos(a), base + 1.2 + t * (th - 2.2), tz + r * Math.sin(a), rnd() < 0.15 ? gold : warm, 0.12, 0.35);
  }
  put(tx, base + th, tz, [1.0, 0.86, 0.6], 2.5, 0.1);
  return new Float32Array(out);
}

/* May's flags: one on a pole from each Bryggen gable facing the harbour,
   big ones, 4.4 by 3.2 m, on poles every 22 m along the quay, and across
   the town one in three of the buildings the camera sees within 3.5 km, on
   a pole just above its roof. Real flagpoles mostly stand in gardens; at
   this distance a flag in a garden is hidden by the house in front, so the
   pole is moved up to where it can be seen. Decoration, not a record. */
function mayFlags(data, decor, sites, cam) {
  const verts = [], idx = [];
  const NU = 6, NV = 4;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const flag = (x, y, z, w, h) => {
    const b = verts.length / 9, sd = rnd();
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NU; i++) verts.push(x, y, z, i / NU, j / NV, sd, w, h, 0);
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const a = b + j * (NU + 1) + i;
        idx.push(a, a + 1, a + NU + 1, a + 1, a + NU + 2, a + NU + 1);
      }
  };
  for (const [x0, z0, x1, z1, foot, top] of decor.facades) {
    const L = Math.hypot(x1 - x0, z1 - z0), nx = (z1 - z0) / L, nz = -(x1 - x0) / L;
    flag((x0 + x1) / 2 + nx * 1.4, foot + (top - foot) * 0.72, (z0 + z1) / 2 + nz * 1.4, 2.2, 1.6);
  }
  const q = decor.quay;
  let run = 0, next = 10;
  for (let i = 1; i < q.length; i++) {
    run += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
    if (run < next) continue;
    next += 22;
    const [x, z] = q[i];
    flag(x, Math.max(1.2, heightAt(data, x, z)) + 13, z, 4.4, 3.2);
  }
  for (let i = 0; i < sites.length; i += 3) {
    const x = sites[i], z = sites[i + 1];
    if (Math.hypot(x - cam.x, z - cam.z) > 3500 || C.hash(i, 17) > 0.34) continue;
    flag(x + (C.hash(i, 18) - 0.5) * 6, sites[i + 2] + 6, z + (C.hash(i, 19) - 0.5) * 6, 3.6, 2.6);
  }
  return { verts: new Float32Array(verts), idx: new Uint32Array(idx) };
}

/* The rockets in the air at instant ms: for each quarter second of the last
   six, how many went up is drawn from the schedule's rate and a hash of
   that quarter second, so the sky is the same for everyone and needs no
   memory. Written straight into the renderer's instance layout. */
const FW_SLOT = 0.25, FW_SPAN = 6.0;
const PALETTE = [[1, 0.12, 0.08], [0.2, 1, 0.3], [0.3, 0.45, 1], [1, 0.62, 0.18], [0.78, 0.3, 1], [0.92, 0.92, 1], [1, 0.4, 0.1]];
function rockets(ms, rate, decor, sites, out, flash) {
  const tNow = ms / 1000;
  const s1 = Math.floor(tNow / FW_SLOT), s0 = Math.floor((tNow - FW_SPAN) / FW_SLOT);
  let n = 0;
  flash[0] = flash[1] = flash[2] = 0;
  for (let s = s0; s <= s1 && n < FW_MAX; s++) {
    for (const harbour of [false, true]) {
      const perMin = harbour ? rate.harbour : rate.city;
      if (!perMin) continue;
      const lam = perMin / 60 * FW_SLOT;
      const count = Math.floor(lam) + (C.hash(s, harbour ? 2 : 1) < lam % 1 ? 1 : 0);
      for (let j = 0; j < count && n < FW_MAX; j++) {
        const h = (k) => C.hash(s * 31 + j, k + (harbour ? 100 : 0));
        let x, z, y0, y, speed, rise;
        if (harbour) {
          const p = decor.harbour[Math.floor(h(3) * decor.harbour.length)];
          x = p[0] + (h(4) - 0.5) * 10; z = p[1] + (h(5) - 0.5) * 10; y0 = 0.5;
          y = 170 + h(6) * 120; speed = 42 + h(7) * 22; rise = 2.0 + h(8) * 0.6;
        } else {
          const i = Math.floor(h(3) * (sites.length / 3));
          x = sites[i * 3] + (h(4) - 0.5) * 20; z = sites[i * 3 + 1] + (h(5) - 0.5) * 20; y0 = sites[i * 3 + 2];
          y = y0 + 50 + h(6) * 80; speed = 22 + h(7) * 16; rise = 1.3 + h(8) * 0.6;
        }
        const k = h(9), kind = k < 0.62 ? 0 : k < 0.84 ? 1 : 2;
        const col = kind === 1 ? [1, 0.6, 0.24] : kind === 2 ? [0.95, 0.95, 1] : PALETTE[Math.floor(h(10) * PALETTE.length)];
        const age = tNow - (s * FW_SLOT + h(11) * FW_SLOT + rise);
        const life = kind === 1 ? 3.4 : kind === 2 ? 2.6 : 1.8;
        if (age < -rise || age > life) continue;
        const o = n * 12;
        out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = age;
        out[o + 4] = col[0]; out[o + 5] = col[1]; out[o + 6] = col[2]; out[o + 7] = kind;
        out[o + 8] = y0; out[o + 9] = speed; out[o + 10] = h(12); out[o + 11] = rise;
        n++;
        /* Its light on the cloud and the haze: a big shell over the harbour
           lights the whole deck for a moment, a small rocket barely. */
        if (age > 0) {
          const e = (harbour ? 1 : 0.12) * Math.exp(-age * 2.5) * 6e-6;
          flash[0] += col[0] * e; flash[1] += col[1] * e; flash[2] += col[2] * e;
        }
      }
    }
  }
  return n;
}

/* Ear clipping for a simple counter-clockwise polygon. O(n^2), and the
   polygons here have a dozen corners. */
function earclip(ring) {
  const n = ring.length, out = [];
  const V = [...Array(n).keys()];
  const cross = (a, b, c) => (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0]);
  const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  let guard = 0;
  while (V.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let i = 0; i < V.length; i++) {
      const a = V[(i + V.length - 1) % V.length], b = V[i], c = V[(i + 1) % V.length];
      if (cross(a, b, c) <= 0) continue;
      let ear = true;
      for (const p of V) if (p !== a && p !== b && p !== c && inside(p, a, b, c)) { ear = false; break; }
      if (!ear) continue;
      out.push(a, b, c);
      V.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (V.length === 3) out.push(V[0], V[1], V[2]);
  return out;
}

/* --------------------------------------------------------------- matrices */

function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

function lookDir(eye, d) {
  const up = [0, 1, 0];
  const zx = -d[0], zy = -d[1], zz = -d[2];
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  const xl = Math.hypot(xx, xy, xz); xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
}

function mul4(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

function invert4(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det,
    (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det,
    (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det,
    (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det,
    (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ];
}

const t3 = A.transpose3;

/* ------------------------------------------------------------------ light */

/* Sunlight that reaches the ground, by integrating the same atmosphere the
   sky table uses along the sun's ray. */
function transmittance(altDeg, mie, h0 = 20) {
  const Re = 6360e3, Ra = 6420e3, a = altDeg * D2R;
  const dx = Math.cos(a), dy = Math.sin(a);
  const py = Re + h0;
  const b = py * dy, cg = py * py - Re * Re, disc = b * b - cg;
  if (disc > 0 && -b - Math.sqrt(disc) > 0) return [0, 0, 0];
  const L = -b + Math.sqrt(b * b - (py * py - Ra * Ra));
  let r = 0, m = 0, o = 0;
  const N = 48;
  for (let i = 0; i < N; i++) {
    const s = L * (i + 0.5) / N;
    const x = dx * s, y = py + dy * s;
    const h = Math.hypot(x, y) - Re;
    r += Math.exp(-h / 8000); m += Math.exp(-h / 1200); o += Math.max(0, 1 - Math.abs(h - 25000) / 15000);
  }
  const ds = L / N;
  r *= ds; m *= ds; o *= ds;
  const bR = [5.802e-6, 13.558e-6, 33.1e-6], bO = [0.65e-6, 1.881e-6, 0.085e-6];
  return bR.map((v, i) => Math.exp(-(v * r + mie * 1.11 * m + bO[i] * o)));
}

/* How bright the scene is, as a function of where the sun is: the eye's
   adaptation, in log10 units. Tuned by looking, against photographs of
   Bergen at each light. */
const EXPOSURE = [[12, 0.0], [4, 0.15], [0, 0.6], [-3, 1.25], [-6, 2.0], [-9, 2.75], [-12, 3.3], [-18, 3.75]];
function exposureFor(alt) {
  if (alt >= EXPOSURE[0][0]) return EXPOSURE[0][1];
  for (let i = 1; i < EXPOSURE.length; i++) {
    const [a1, v1] = EXPOSURE[i - 1], [a2, v2] = EXPOSURE[i];
    if (alt >= a2) return v2 + (v1 - v2) * (alt - a2) / (a1 - a2);
  }
  return EXPOSURE[EXPOSURE.length - 1][1];
}

/* How many windows are lit, by the hour in Bergen: most in the evening,
   few at four in the morning. A curve, not a measurement. */
function litShare(ms) {
  const hour = (new Date(ms).getUTCHours() + 1 + new Date(ms).getUTCMinutes() / 60) % 24;
  const H = [0.32, 0.22, 0.14, 0.1, 0.09, 0.12, 0.24, 0.36, 0.3, 0.2, 0.18, 0.18,
             0.18, 0.18, 0.2, 0.28, 0.42, 0.52, 0.56, 0.56, 0.54, 0.5, 0.45, 0.38];
  const i = Math.floor(hour), f = hour - i;
  return H[i] * (1 - f) + H[(i + 1) % 24] * f;
}

/* How green Bergen is, 0 to 1. The birch, the rowan and the grass come into
   leaf over May and turn over October, and in between it is summer: from
   the 10th of May to the 10th of June the green comes, from the 1st of
   October to the 5th of November it goes. By the calendar, not the weather
   of the year: a guess at a usual year. */
function seasonAt(ms) {
  const d = new Date(ms), y0 = Date.UTC(d.getUTCFullYear(), 0, 1), doy = (ms - y0) / 86400000;
  const s = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  return s(129, 160, doy) * (1 - s(273, 308, doy));
}

/* How bright the name's sheet is against the white type it stands behind.
   Full brightness made the reflection compete with the line under the name,
   and at 45 % its ripples still did at night; 32 % was chosen by eye at noon,
   dusk and night on calm water, under a scrim that darkened the water too.
   Since the shade under the name became only as dark as the type needs
   (2026-12-21) the water shows, and the reflection with it: at 32 % its
   columns read as broken type. Three reviews running then called the
   whole name upside down a trick: it is now 15 %, and only the lower half of
   the letters comes back (NAME_FS). The small name of a phone is broken up
   more by the same ripples, so nameAt gives it half as much again. */
const NAME_GAIN = 0.15;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* The eye's white balance, as exposure is its brightness: under a low sun it
   takes part of the sunlight's colour for white. Without it a December noon,
   the sun six degrees up and orange through the haze, came out as one sepia
   murk, the sky's blue gone grey and the water brown (two reviews, 2026-12-21).
   A sun at the horizon is left alone, so sunrise and sunset keep their gold;
   under a deck the light is the cloud's, not the sun's. Gains for red, green
   and blue that leave a grey's luminance as it was. */
function whiteBalance(sunT, alt, cover) {
  const L = 0.2126 * sunT[0] + 0.7152 * sunT[1] + 0.0722 * sunT[2];
  const k = 0.45 * smooth(1.5, 5, alt) * (1 - smooth(0.5, 0.9, cover));
  const g = sunT.map((v) => Math.pow(L / Math.max(v, 1e-6), k));
  const n = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
  return g.map((v) => v / n);
}

/* ------------------------------------------------------------------ start */

export async function start(canvas, opts = {}) {
  const base = opts.base || "assets/bergen/";
  const reduced = !!opts.still;
  const data = await load(base);
  /* The bake chose the camera (it had to, to know what can be seen); the
     page may nudge it, never move it far, or it looks past the data. */
  const cam0 = { ...CAMERAS.fjord, ...data.camera, ...(opts.camera || {}) };
  data.camera = cam0;
  const R = await new Renderer(canvas, data).init();
  if (opts.shade) R.setShade(opts.shade);
  /* How much further down the camera looks, in degrees, where the window is so
     low that the line over the name would lie on the town: white roofs behind
     white type, and the shade went to black trying to save it (1280 x 640,
     2026-12-22). The near shore stands 3.45 degrees under the horizon. Found
     anew when the window changes size, and not when a panel moves the type:
     the picture should not move for that. */
  let lift = 0, liftFor = "";
  function setLift(boxes) {
    const w = canvas.clientWidth, h = canvas.clientHeight, key = w + "x" + h;
    if (!w || !h || !boxes || !boxes.length || key === liftFor) return;
    liftFor = key;
    lift = 0;
    if (w <= h) return;
    const top = Math.max(...boxes.map((b) => b.y1)) + 0.015;
    const half = Math.tan(cam0.fov * D2R / 2) * h / w;
    lift = Math.max(0, Math.min(2.4, cam0.pitch - 1.5 + 3.45 - Math.atan((0.5 - top) * 2 * half) / D2R));
  }
  setLift(opts.shade);
  R.setStreets(streetLamps(data));
  data.roads = null;
  const funicular = data.floibanen ? FB.line(data.floibanen) : null;
  const funOut = {};
  const north = data.north;

  /* The calendar. Its file loads only once a month needs it; the rockets
     go up from roofs the camera can see. */
  const cal = { want: null, set: undefined, decor: null, loading: null, sec: -1, occ: null,
                fw: new Float32Array(FW_MAX * 12), flash: new Float32Array(3), sites: null };
  {
    const all = data.buildings.sites, keep = [], hd = cam0.heading * D2R;
    for (let i = 0; i < all.length; i += 3) {
      const dx = all[i] - cam0.x, dz = all[i + 1] - cam0.z, d = Math.hypot(dx, dz);
      const off = Math.abs(((Math.atan2(dx, -dz) - hd) / D2R + 540) % 360 - 180);
      if (d > 900 && d < 6500 && off < 24) keep.push(all[i], all[i + 1], all[i + 2]);
    }
    cal.sites = new Float32Array(keep);
  }
  function calendar(ms) {
    const sec = Math.floor(ms / 1000);
    if (sec !== cal.sec) { cal.sec = sec; cal.occ = C.occasions(ms); }
    const occ = cal.occ;
    const want = occ.christmas ? "christmas" : occ.fireworks ? "fireworks" : occ.may ? "may" : null;
    if (want && !cal.decor && !cal.loading)
      cal.loading = fetch(base + "decor.json").then((r) => r.json()).then((d) => {
        cal.decor = d;
        /* A still frame was drawn without it; draw it again. */
        if (reduced || slow) api.redraw();
      }).catch(() => {});
    if (cal.decor && cal.set !== want) {
      cal.set = want;
      R.setDecor(want === "christmas" ? christmasLights(data, cal.decor) : null);
      R.setFlags(want === "may" ? mayFlags(data, cal.decor, cal.sites, cam0) : null);
    }
    return occ;
  }

  /* ENU (true) to world (UTM grid, -z north). */
  const tn = north * D2R;
  const WN = [Math.cos(tn), Math.sin(tn), 0, 0, 0, 1, Math.sin(tn), -Math.cos(tn), 0];
  const toWorld = (alt, az) => {
    const a = alt * D2R, z = az * D2R;
    const e = Math.sin(z) * Math.cos(a), n = Math.cos(z) * Math.cos(a), u = Math.sin(a);
    return [WN[0] * e + WN[1] * n, u, WN[6] * e + WN[7] * n];
  };

  let wx = null, fc = null, kpNow = 0, seaFc = null;
  const conditions = { status: "loading", wx: null, kp: null };
  /* The clock. Normally the visitor's; pinned, it runs on from a chosen
     moment, so a preset still moves (the rockets fly, the stars turn). */
  const clock = opts.now || (() => Date.now());
  let pinned = null;
  const now = () => (pinned ? pinned.ms + (performance.now() - pinned.at) : clock());
  /* The time drawn goes to the time chosen instead of leaping there: a pixel
     on the dial is some minutes and a press can be half a day, so the light
     went in steps (2026-12-22). lag is how far behind it still is; leapt,
     when the light last changed faster than the clock. */
  const glide = { lag: 0, last: null, t: 0, leapt: -9 };
  function shown(tSec) {
    const to = now(), dt = Math.min(0.1, Math.max(0, tSec - glide.t));
    if (reduced || slow) glide.lag = 0;
    glide.lag *= Math.exp(-dt / 0.13);
    if (Math.abs(glide.lag) < 1000) glide.lag = 0;
    const ms = to - glide.lag;
    if (glide.last !== null && Math.abs(ms - glide.last - (tSec - glide.t) * 1000) > 5000) glide.leapt = tSec;
    glide.last = ms; glide.t = tSec;
    return ms;
  }
  const refreshWeather = async () => {
    try {
      const f = await W.weather();
      fc = f;
      wx = W.conditionsAt(f, clock());
      conditions.wx = wx;
      conditions.status = wx ? "ok" : "stale";
      conditions.offline = !!f.offline;
    } catch (e) {
      conditions.status = "failed";
    }
    /* The waves follow MET's wave model when it answers, the wind alone
       until then or when it does not; nothing waits for it. */
    W.sea().then((f) => { seaFc = f; conditions.sea = W.seaAt(f, clock()); }, () => { conditions.sea = null; });
    try { const k = await W.kp(); kpNow = k.kp; conditions.kp = k; } catch (e) { /* aurora stays off */ }
  };
  const override = opts.weather || null;
  /* The weather a frame is drawn with, and where it came from: now, MET's
     forecast for a chosen moment within it, or, further off, an ordinary
     day for the month that the readout calls assumed. */
  const fcAt = { key: -1, fc: null, wx: null };
  const sky = { key: -1, list: null, buf: null };
  /* NOAA's aurora oval, asked for only when it could show. */
  const aur = { at: 0, loading: false, on: false, forced: false };
  function aurora(sunAlt, cloud) {
    if (aur.forced) return true;
    const want = !pinned && !override && sunAlt < -6 && kpNow >= 3 && cloud < 0.85;
    if (want && !aur.loading && Date.now() - aur.at > 10 * 60000) {
      aur.loading = true;
      W.auroraSky(LAT, LON).then((a) => { R.setAurora(a.prof); aur.on = true; conditions.aurora = a.time; })
        .catch(() => { aur.on = false; })
        .finally(() => { aur.loading = false; aur.at = Date.now(); });
    }
    return want && aur.on;
  }
  const FALLBACK = { temperature: 6, cloud: 0.85, cloudLow: 0.3, fog: 0, humidity: 0.85, windFrom: 200, wind: 4, rain: 0 };
  let storm = false;
  function weatherAt(ms) {
    if (override) return [override, "override"];
    if (storm) return [{ temperature: -4, cloud: 0.05, cloudLow: 0, fog: 0, humidity: 0.7, windFrom: 90, wind: 2, rain: 0, symbol: null }, "storm"];
    if (!pinned) return [wx || FALLBACK, wx ? "now" : "fallback"];
    const key = Math.floor(ms / 60000);
    if (fcAt.key !== key || fcAt.fc !== fc) { fcAt.key = key; fcAt.fc = fc; fcAt.wx = fc && W.conditionsAt(fc, ms); }
    if (fcAt.wx) return [fcAt.wx, "forecast"];
    const mo = new Date(ms).getUTCMonth();
    const t = [2, 2, 4, 7, 11, 14, 16, 16, 13, 9, 5, 3][mo];
    return [{ temperature: t, cloud: 0.3, cloudLow: 0.05, fog: 0, humidity: 0.75, windFrom: 160, wind: 3, rain: 0, symbol: null }, "assumed"];
  }

  const state = { pointer: [0, 0], pointerS: [0, 0], scroll: 0, running: false, scale: opts.scale || Math.min(window.devicePixelRatio || 1, 1.5), name: null };
  const start0 = performance.now();

  /* Fog follows the forecast's nearest hour, which can go from most of
     the area to none at once: drawn, it rolls in and lifts over some
     seconds instead. MET's traces of a per cent or two are no fog to see. */
  const fogEase = { v: null, t: 0 };
  function fogAt(target, tSec) {
    const want = target < 0.03 ? 0 : target;
    if (fogEase.v === null || reduced) fogEase.v = want;
    else fogEase.v += (want - fogEase.v) * (1 - Math.exp(-Math.max(0, tSec - fogEase.t) / 4));
    fogEase.t = tSec;
    if (Math.abs(fogEase.v - want) < 0.002) fogEase.v = want;
    return fogEase.v;
  }

  /* The sea (ocean.js). Solved again when the wind, its direction or MET's
     waves change, which is hourly, and a moment after a drag on the time
     dial settles rather than on every step of it; drawn eased over some
     seconds, as a sea builds and calms rather than switching. */
  const fetchCache = new Map();
  function fetchAt(from) {
    const key = Math.round(from / D2R) % 360;
    if (!fetchCache.has(key)) fetchCache.set(key, O.fetchFrom(data, cam0.x, cam0.z, key * D2R));
    return fetchCache.get(key);
  }
  const sea = { key: null, next: null, job: null, target: null, cur: null, t: null, gust: [0, 0] };
  const waveMemo = { fc: null, k: null, v: null };
  function waveAt(ms, source) {
    if (source === "override") return opts.sea || null;
    if (source !== "now" && source !== "forecast") return null;
    /* The forecast's steps are an hour apart: look again every ten minutes. */
    const k = Math.floor((source === "now" ? clock() : ms) / 600000);
    if (waveMemo.fc !== seaFc || waveMemo.k !== k) Object.assign(waveMemo, { fc: seaFc, k, v: W.seaAt(seaFc, k * 600000) });
    return waveMemo.v;
  }
  function seaFor(c, wave, tSec) {
    const from = (((c.windFrom + north) % 360) + 360) % 360 * D2R;
    const hs = wave ? wave.height : null;
    const wf = wave && wave.from != null ? (wave.from + north) * D2R : null;
    const key = [Math.round(c.wind * 10), Math.round(from / D2R), hs, wf == null ? "-" : Math.round(wf / D2R)].join();
    /* A new sea state takes some milliseconds of sums (ocean.js), too many
       for one frame: after 150 ms without another change they are done a
       third of a millisecond a frame. The first is done at once, before there is
       anything to stutter. */
    if (key !== sea.key) {
      sea.key = key;
      const args = { U: c.wind, windFrom: from, fetch: fetchAt(from), hs, waveFrom: wf };
      if (!sea.target || reduced) { sea.target = O.uniforms(O.seaState(args)); sea.job = null; }
      else { sea.job = null; sea.next = { args, at: tSec + 0.15 }; }
    }
    if (sea.next && tSec >= sea.next.at) { sea.job = O.seaStateSteps(sea.next.args); sea.next = null; }
    if (sea.job) {
      const t0 = performance.now();
      let r;
      do r = sea.job.next(); while (!r.done && performance.now() - t0 < 0.3);
      if (r.done) { sea.target = O.uniforms(r.value); sea.job = null; }
    }
    const T = sea.target;
    const dt = sea.t == null ? 0 : Math.min(1, Math.max(0, tSec - sea.t));
    sea.t = tSec;
    if (!sea.cur || reduced) sea.cur = { a: T.a.slice(), b: T.b.slice(), tail: T.tail, foamThr: T.foamThr, foamBand: T.foamBand, foamWant: T.foamWant, U: T.U };
    else {
      const k = 1 - Math.exp(-dt / 6), C = sea.cur;
      const lerp = (x, y) => x + (y - x) * k;
      const sys = (cur, want) => {
        /* A system fading out keeps its shape; one fading in takes the new
           shape at once, while it is still too faint to see. */
        if (cur[0] <= 1e-9) { cur[1] = want[1]; cur[2] = want[2]; }
        cur[0] = lerp(cur[0], want[0]);
        if (want[0] > 0) {
          cur[1] = lerp(cur[1], want[1]);
          cur[2] += Math.atan2(Math.sin(want[2] - cur[2]), Math.cos(want[2] - cur[2])) * k;
        }
      };
      sys(C.a, T.a); sys(C.b, T.b);
      C.tail = lerp(C.tail, T.tail); C.foamThr = lerp(C.foamThr, T.foamThr); C.foamBand = lerp(C.foamBand, T.foamBand); C.foamWant = lerp(C.foamWant, T.foamWant); C.U = lerp(C.U, T.U);
    }
    /* The gusts ride the wind at about its speed. */
    const to = from + Math.PI, g = sea.cur.U * 0.8 * dt;
    sea.gust[0] += Math.sin(to) * g; sea.gust[1] -= Math.cos(to) * g;
    return { ...sea.cur, gust: sea.gust, check: opts.seaCheck || null };
  }

  /* The rain (rain.js): the radar's where the moment shown lies within its
     two hours, else the forecast's millimetres falling alike everywhere.
     Drawn, a change eases in over some seconds, as the fog does. */
  const pts = RN.places(data), dry = pts.map(() => 0);
  const rain = { now: null, asked: 0, want: new Float32Array(pts.length), cur: null, shown: null, t: 0,
                 w: null, table: new Float32Array(RN.W * RN.H), ver: 0, u: new Float32Array(4), radar: false };
  /* Asked for while the scene is drawn and only then, every ten minutes:
     a tab nobody looks at asks nothing. */
  function askRadar() {
    if (override || opts.rates || Date.now() - rain.asked < 10 * 60000) return;
    rain.asked = Date.now();
    W.nowcast(pts).then((n) => { rain.now = n; if (reduced || slow) api.redraw(); }, () => { /* the forecast's rain stays */ });
  }
  function rainFor(c, ms, source, sun, tSec) {
    const live = source === "now" || source === "forecast";
    rain.radar = !!opts.rates || !!(live && RN.ratesAt(rain.now, ms, rain.want));
    if (opts.rates) rain.want.set(opts.rates);
    else if (!rain.radar) rain.want.fill(c.rain);
    const k = !rain.cur || reduced ? 1 : 1 - Math.exp(-Math.max(0, tSec - rain.t) / 2.5);
    rain.t = tSec;
    if (!rain.cur) rain.cur = Float32Array.from(dry);
    let most = 0, moved = !rain.shown;
    for (let i = 0; i < pts.length; i++) {
      rain.cur[i] += (rain.want[i] - rain.cur[i]) * k;
      if (Math.abs(rain.want[i] - rain.cur[i]) < 0.005) rain.cur[i] = rain.want[i];
      most = Math.max(most, rain.cur[i]);
      if (rain.shown && Math.abs(rain.cur[i] - rain.shown[i]) > 0.005 + 0.01 * rain.shown[i]) moved = true;
    }
    if (most < 0.03) most = 0;
    if (most > 0 && moved) {
      rain.w ||= RN.weights(pts, cam0);
      RN.field(rain.w, rain.cur, rain.table);
      rain.shown = rain.cur.slice();
      rain.ver++;
    }
    /* How much a kilometre of it hides, at 1 mm/h: about a third of what
       Atlas (1953) measured, so a wet evening still has a town in it. Snow
       hides several times as much for the same water. */
    rain.u[0] = most;
    rain.u[1] = cam0.heading * D2R;
    rain.u[2] = c.temperature < 0.8 ? 0.35 : 0.13;
    /* A bow needs the sun out, and lower than 42 degrees. */
    const cover = Math.max(c.cloud, c.cloudLow);
    rain.u[3] = c.temperature < 0.8 ? 0 : (0.017 + 0.013 * smooth(4, 16, sun)) * smooth(0.9, 0.5, cover) * smooth(0.5, 4, sun) * smooth(42, 38, sun);
    return rain;
  }

  function frameParams(tSec) {
    const ms = shown(tSec);
    const s = A.sun(ms, LAT, LON), m = A.moon(ms, LAT, LON);
    const [c, wxSource] = weatherAt(ms);
    const fog = fogAt(c.fog, tSec);
    const wet = rainFor(c, ms, wxSource, s.apparent, tSec);
    const mie = 3.996e-6 * (1 + 2.5 * Math.pow(c.humidity, 6) + fog);
    const sunT = transmittance(s.apparent, mie);
    const moonT = transmittance(m.apparent, mie);
    /* Allen's phase law: a half moon is not half as bright as a full one,
       it is about a tenth. */
    const phaseAngle = Math.acos(2 * m.fraction - 1) / D2R;
    const moonE = 2.5e-6 * Math.pow(10, -0.4 * (0.026 * phaseAngle + 4e-9 * Math.pow(phaseAngle, 4)));
    const sunDir = toWorld(s.apparent, s.az);
    const moonDir = toWorld(m.apparent, m.az);
    const keyMoon = s.apparent < -3 && m.apparent > 0;
    const night = smooth(-2, -12, s.apparent);
    const occ = calendar(ms);
    const decor = occ.christmas && cal.decor ? smooth(2, -3, s.apparent) : 0;
    let fw = null;
    if (occ.fireworks && cal.decor && s.apparent < -3) {
      const count = rockets(ms, occ.fireworks, cal.decor, cal.sites, cal.fw, cal.flash);
      fw = { data: cal.fw, count };
    }

    /* Camera: a slow breathing drift, the pointer, and the scroll. */
    const drift = reduced ? 0 : tSec;
    state.pointerS[0] += (state.pointer[0] - state.pointerS[0]) * 0.04;
    state.pointerS[1] += (state.pointer[1] - state.pointerS[1]) * 0.04;
    const [w, h] = R.size;
    const aspect = w / h;
    /* The camera looks a little down, a tall screen more: the shore sits
       clear above the text, with less empty sky over the city and more of
       the fjord under the name. It also turns a little left, so Ulriken
       stands whole in the picture and Fløyen closes it. */
    const tall = smooth(0.95, 0.5, aspect);
    const tilt = 1.5 + 5.5 * tall + lift;
    const heading = (cam0.heading - 4.5 * tall + Math.sin(drift * 0.021) * 0.9 + state.pointerS[0] * 1.6) * D2R;
    const pitch = (cam0.pitch - tilt + Math.sin(drift * 0.017) * 0.3 - state.pointerS[1] * 0.8 - state.scroll * 2.5) * D2R;
    const eye = [cam0.x + Math.sin(drift * 0.013) * 40, cam0.y + state.scroll * 60 + Math.sin(drift * 0.03) * 1.5, cam0.z + Math.cos(drift * 0.011) * 30];
    const dir = [Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(heading) * Math.cos(pitch)];
    /* Keep the horizontal view at least as wide as the bowl on a desktop, and
       on a phone let the vertical view widen instead of cropping the peaks. */
    /* cam0.fov is the horizontal view on a landscape screen. A portrait
       screen keeps a sane vertical view and loses the edges instead: the
       middle of the bowl, Ulriken and Fløyen, stays in frame. At 48° the
       city fills a phone's width; wider, it was a thin band under an empty
       sky. */
    const fovY = Math.min(2 * Math.atan(Math.tan(cam0.fov * D2R / 2) / aspect), 48 * D2R);
    /* The terrain fan only needs to cover what this screen can see, plus
       the drift and the pointer's reach. */
    R.setSpan(2 * Math.atan(Math.tan(fovY / 2) * aspect) / D2R + 16 + 9 * tall);
    const proj = perspective(fovY, aspect, 4, 60000);
    const view = lookDir(eye, dir);
    const name = nameAt(eye, dir, fovY, aspect, tSec);
    const vp = mul4(proj, view);

    const M = A.starMatrix(ms, LAT, LON);
    const starW = A.mul3(WN, M);
    /* The planets move a pixel in hours; recompute every ten seconds. */
    const pk = Math.floor(ms / 10000);
    if (pk !== sky.key) {
      sky.key = pk;
      sky.list = A.planets(ms);
      sky.buf = new Float32Array(25);
      sky.list.forEach((q, i) => sky.buf.set([q.dir[0], q.dir[1], q.dir[2], q.mag, q.bv], i * 5));
    }
    const gal = A.mul3(A.GALACTIC, A.mul3(t3(M), t3(WN)));

    const windTo = (c.windFrom + 180 + north) * D2R;
    /* The eye adapts: exposure goes toward what puts the frame's average at a
       target that is mid-grey by day and much darker by night (a night that
       is rendered as grey is not a night). The old curve is the prior and the
       fence: adaptation may move a stop and a half either side of it. */
    const prior = exposureFor(s.apparent);
    /* Mid-grey is what a low sun gives; under a high one a picture exposed for
       it looks like evening, so noon in summer is let up half a stop, and the
       last pass gives it the contrast and colour that would cost. */
    const high = smooth(10, 32, s.apparent);
    /* Under a deck by day there is no bright sky to spare: it takes a little more. */
    const dull = smooth(0.6, 0.95, c.cloud) * smooth(-3, 4, s.apparent);
    const key = Math.log10(0.15 - 0.13 * smooth(1, -12, s.apparent) + 0.09 * high + 0.05 * dull * (1 - high));
    const fence = 0.8 - 0.45 * night;
    const since = state.exT == null || reduced || slow ? 9 : Math.max(0, tSec - state.exT);
    const rate = Math.min(1, since * 1.5);
    /* For a second and a half after a leap the eye follows what it sees
       (ADAPT_FS): up over half a second, down a good deal faster. */
    const cut = since < 9 && tSec - glide.leapt < 1.5 ? [1 - Math.exp(-since / 0.28), 1 - Math.exp(-since / 0.09)] : [0, 0];
    state.exT = tSec;
    return {
      ms, sun: s, moon: m, conditions: c,
      sunDir, moonDir,
      sunCol: sunT.map((v) => v * 20),
      moonCol: moonT.map((v) => v * 20 * moonE),
      moonTr: moonT,
      moonE,
      keyDir: keyMoon ? moonDir : sunDir, keyMoon,
      cam: eye, vp, invVP: invert4(vp), proj, view,
      starMat: t3(starW), starW, gal: t3(gal), starsOn: true, planets: sky.buf, planetList: sky.list,
      wx: [c.cloud, c.cloudLow, fog, wet.cur[0]],
      rain: wet,
      sea: seaFor(c, waveAt(ms, wxSource), tSec),
      wx2: [c.temperature, windTo, c.wind, c.humidity],
      mie, kp: opts.kp ?? kpNow, night, high,
      wb: whiteBalance(sunT, s.apparent, Math.max(c.cloud, c.cloudLow)),
      /* Snow lies above roughly where it would be falling as snow, and in
         Bergen almost never down by the water. A guess, and not claimed. */
      snowLine: Math.max(430, c.temperature / 0.0065 + 160),
      season: seasonAt(ms),
      /* Adapted on the GPU (renderer.measure); this is a manual nudge. */
      exposure: opts.exposure || 1,
      exPrior: prior, exKey: key, exFence: fence, exRate: rate, cut,
      debug: opts.debug || 0,
      pxAngle: fovY / h,
      lit: litShare(ms) * smooth(-1, -8, s.apparent) + 0.08,
      /* In the blue hour the lamps lead: the sky is still bright enough to
         drown them at the strength they have at midnight. */
      winGain: Math.min(40, Math.max(1, Math.pow(10, 3.75 - prior) * 0.5)) * (1 + 2.4 * smooth(-1, -5, s.apparent) * (1 - smooth(-10, -16, s.apparent))),
      time: tSec, lens: reduced ? 0 : 1, px: R.size[0] / canvas.clientWidth,
      aurora: aurora(s.apparent, c.cloud), northRad: north * D2R,
      /* The street lights' sensors see less light under cloud. */
      streetSun: s.apparent - 1.5 * Math.max(c.cloud, c.cloudLow),
      decor, fw, flash: fw ? cal.flash : null, flags: occ.may && !!cal.decor, occasions: occ, wxSource,
      funicular: funicular ? FB.frame(funicular, ms, funOut, smooth(1, -5, s.apparent)) : null,
      name,
    };
  }

  /* Where the name stands for its reflection: a sheet upright on the water,
     square to the camera's heading, its foot where the ray through the
     foot of the type meets the fjord, and its corners where the rays through
     the type's corners meet that sheet. Seen from the camera it then covers
     exactly what the type covers, so the water mirrors it just under the
     type, wherever the camera drifts. None when the type's foot is not over
     the water. */
  function nameAt(eye, d, fovY, aspect, tSec) {
    const nm = state.name;
    if (!nm) return null;
    const ty = Math.tan(fovY / 2), tx = ty * aspect;
    let rx = -d[2], rz = d[0];
    const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
    const ux = -d[1] * rz, uy = d[0] * rz - d[2] * rx, uz = d[1] * rx;
    const ray = (u, v) => {
      const a = (2 * u - 1) * tx, b = (1 - 2 * v) * ty;
      return [d[0] + a * rx + b * ux, d[1] + b * uy, d[2] + a * rz + b * uz];
    };
    const [x0, y0, x1, y1] = nm.box;
    const foot = ray((x0 + x1) / 2, nm.base);
    if (foot[1] > -0.005) return null;
    const t = -eye[1] / foot[1];
    const fl = Math.hypot(d[0], d[2]), nx = d[0] / fl, nz = d[2] / fl;
    const k = (nx * foot[0] + nz * foot[2]) * t;
    [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].forEach(([u, v], i) => {
      const r = ray(u, v), s = k / (nx * r[0] + nz * r[2]);
      nm.corners[i * 3] = eye[0] + r[0] * s;
      nm.corners[i * 3 + 1] = eye[1] + r[1] * s;
      nm.corners[i * 3 + 2] = eye[2] + r[2] * s;
    });
    if (nm.t0 == null) nm.t0 = tSec;
    const fade = reduced || slow ? 1 : smooth(0, 2.5, tSec - nm.t0);
    /* Something stands on the water where it lies: it gives way, and comes
       back, in a third of a second. */
    const want = state.nameHush ? 0 : 1, dt = Math.min(0.1, Math.max(0, tSec - (nm.t1 ?? tSec)));
    nm.t1 = tSec;
    nm.here = reduced || slow ? want : Math.min(1, Math.max(0, (nm.here ?? want) + Math.sign(want - (nm.here ?? want)) * dt * 3));
    return { corners: nm.corners, gain: NAME_GAIN * (1 + 0.5 * smooth(0.95, 0.5, aspect)) * fade * nm.here };
  }

  /* ------------------------------------------------------------- labels */

  /* Where world point p lands on screen (0..1 across and down), bent by
     the earth like the terrain; null when it is behind the camera or off
     the edges. */
  function onScreen(f, p) {
    const v = f.vp;
    const cx = v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12];
    const cy = v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13];
    const cw = v[3] * p[0] + v[7] * p[1] + v[11] * p[2] + v[15];
    if (cw <= 0) return null;
    const x = (cx / cw * 0.5 + 0.5), y = (1 - (cy / cw * 0.5 + 0.5));
    if (x < 0.02 || x > 0.98 || y < 0 || y > 1) return null;
    return { x, y };
  }
  /* Is a point d metres off hidden behind a nearer ridge? March the sight line. */
  function behind(f, p, d) {
    for (let k = 1; k < 120; k++) {
      const t = k / 120;
      if (t > 0.97) break;
      const qx = f.cam[0] + (p[0] - f.cam[0]) * t, qz = f.cam[2] + (p[2] - f.cam[2]) * t;
      const qy = f.cam[1] + (p[1] - f.cam[1]) * t;
      const dd = d * t;
      if (heightAt(data, qx, qz) - dd * dd / (2 * 6371e3 / 0.87) > qy + 3) return true;
    }
    return false;
  }

  /* Is a point y metres up mostly in the low cloud? The same base and
     blend as the terrain's (fogged in shaders.js), so a plaque goes when
     its summit does and never names a patch of grey. */
  function clouded(f, y) {
    const low = f.wx[1], base = 520 - 260 * low, t = Math.min(1, Math.max(0, (y - base) / 180));
    return t * t * (3 - 2 * t) * low > 0.5;
  }

  /* Or behind so much rain that nothing of it is left to name? And, for a
     planet: is there a shower's cloud before it? */
  const wetAz = (x, z) => ((Math.atan2(x, -z) / D2R - cam0.heading + 540) % 360) - 180;
  function rained(f, p, d) {
    return f.rain.u[0] > 0 && RN.through(f.rain.table, wetAz(p[0] - f.cam[0], p[2] - f.cam[2]), d, f.rain.u[2]) < 0.12;
  }

  function labels(f) {
    if (!opts.onLabels) return;
    const out = [];
    for (const s of data.summits) {
      const d = Math.hypot(s.x - f.cam[0], s.z - f.cam[2]);
      const p = [s.x, s.grid - d * d / (2 * 6371e3 / 0.87), s.z, 1];
      const at = onScreen(f, p);
      if (!at) continue;
      out.push({ name: s.name, ele: s.ele, grid: s.grid, lat: s.lat, lon: s.lon, x: at.x, y: at.y, hidden: behind(f, p, d) || clouded(f, s.grid) || rained(f, p, d), dist: d });
    }
    /* Fløibanen: a plaque over its upper station, saying what the cars are
       doing. */
    if (f.funicular) {
      const P = funicular.json.cars[0].path, top = P[P.length - 1];
      const d = Math.hypot(top[0] - f.cam[0], top[2] - f.cam[2]);
      const p = [top[0], top[1] + 6 - d * d / (2 * 6371e3 / 0.87), top[2], 1];
      const at = onScreen(f, p);
      if (at) out.push({ name: "Fløibanen", kind: "funicular", x: at.x, y: at.y, hidden: behind(f, p, d) || clouded(f, top[1]) || rained(f, p, d), dist: d, trip: f.funicular.state });
    }
    /* A planet gets a label when you could see it there: above the hills,
       the sky dark enough for its brightness, and not behind cloud. */
    const sunAlt = f.sun.apparent, cover = Math.min(1, f.wx[0] * 1.1 + f.wx[2]);
    for (const q of f.planetList || []) {
      const W = f.starW, v = q.dir;
      const d = [W[0] * v[0] + W[1] * v[1] + W[2] * v[2], W[3] * v[0] + W[4] * v[1] + W[5] * v[2], W[6] * v[0] + W[7] * v[1] + W[8] * v[2]];
      const alt = Math.asin(d[1]) / D2R;
      const airmass = 1 / (Math.max(d[1], 0) + 0.025 * Math.exp(-11 * Math.max(d[1], 0)));
      const seen = q.mag + 0.18 * airmass;
      /* Naked-eye limit against the twilight: magnitude 1 at the sun 6
         degrees down, 6 in full night, -4 just after sunset. */
      const limit = sunAlt > -2 ? -99 : Math.min(6, -4 + (-2 - sunAlt) * 1.25);
      if (alt < 0.3 || seen > limit || cover > 0.75) continue;
      const p = [f.cam[0] + d[0] * 2e4, f.cam[1] + d[1] * 2e4, f.cam[2] + d[2] * 2e4];
      const at = onScreen(f, p);
      if (!at) continue;
      const { x, y } = at;
      let hidden = f.rain.u[0] > 0 && RN.rainAt(f.rain.table, wetAz(d[0], d[2]), Math.min(RN.FAR, 1340 * Math.hypot(d[0], d[2]) / d[1])) > 0.4;
      const half = data.grid.w * data.grid.res / 2;
      for (let k = 1; k <= 160 && !hidden; k++) {
        const t = 250 * k, qx = f.cam[0] + d[0] * t, qz = f.cam[2] + d[2] * t;
        if (Math.abs(qx) > half || Math.abs(qz) > half) break;
        if (heightAt(data, qx, qz) - t * t / (2 * 6371e3 / 0.87) > f.cam[1] + d[1] * t) hidden = true;
      }
      out.push({ name: q.name, kind: "planet", x, y, hidden, mag: q.mag, lightMin: q.dist * 8.316746 });
    }
    opts.onLabels(out);
  }

  /* --------------------------------------------------------------- loop */

  let raf = 0, lastT = 0, frames = 0, acc = 0, worst = 0, lastScaleChange = 0, lastLabels = 0, first = true;
  /* The first two seconds after the first frame are not judged: shaders
     compile on their first draw and the late data lands, so frames run at
     33-50 ms there on any machine, and a verdict on them dropped the
     resolution on load only to climb back over the next six seconds. */
  let warmUntil = Infinity;
  /* The last two seconds or so of frame times, and the scale that last
     stuttered, which the page stays under for five minutes: what made it
     stutter, fog say, changes by the hour, not by the second. */
  let recent = [], ceiling = Infinity, ceilingUntil = 0;
  /* Frames that missed the display's beat, whatever its rate: the beat is
     read from the frames themselves, so a 50 Hz screen's 20 ms is on time
     and a 120 Hz screen's 17 ms is not. */
  function missed(dts) {
    const s = dts.slice().sort((a, b) => a - b), beat = s[Math.floor(s.length * 0.2)];
    let n = 0;
    for (const d of dts) if (d > beat * 1.5) n++;
    return n;
  }
  /* A device that cannot draw a frame in 50 ms even at the lowest
     resolution gets the scene once a minute instead of a page that stutters
     under every scroll and tap. */
  let slow = false;
  /* A scene that is not looping draws again when the window changes, so a
     turned phone does not show a stretched frame until the next minute. */
  let resized = 0;
  addEventListener("resize", () => {
    if (!(reduced || slow)) return;
    clearTimeout(resized); resized = setTimeout(() => api.redraw(), 150);
  }, { passive: true });
  function size() {
    /* The canvas never has fewer pixels than the page; only the scene behind
       the last pass is drawn with fewer. Until 2026-12-22 the canvas shrank
       with it and the browser stretched the picture, so on a laptop that could
       not hold every pixel it was always a little soft. Above that it follows
       the scene, up to the screen's own density: the last pass at every pixel
       of a dense screen costs more than it shows. */
    const own = Math.min(window.devicePixelRatio || 1, 2);
    const out = opts.scale || Math.min(own, Math.max(1, state.scale));
    const px = (n, s) => Math.max(2, Math.round(n * s));
    const w = px(canvas.clientWidth, out), h = px(canvas.clientHeight, out);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    R.resize(px(canvas.clientWidth, state.scale), px(canvas.clientHeight, state.scale));
  }

  function tick(t) {
    raf = 0;
    if (!state.running) return;
    const dt = lastT ? t - lastT : 16.7;
    lastT = t;
    size();
    const f = frameParams((t - start0) / 1000);
    f.force = first;
    R.render(f);
    if (first) { first = false; warmUntil = t + 2000; opts.onFirstFrame && opts.onFirstFrame(); }
    askRadar();
    if (t - lastLabels > 400) { labels(f); lastLabels = t; opts.onState && opts.onState(stateFor(f)); }

    /* Hold the frame rate by moving the resolution, not by dropping
       frames: the GPU this lands on is unknown. */
    if (!opts.scale && t > warmUntil) {
      acc += dt; frames++; worst = Math.max(worst, dt);
      recent.push(dt);
      /* Judge every 30 frames, or sooner when frames are this slow; and
         leave the worst frame out, so one shader compile is not a verdict. */
      if (frames >= 30 || (frames >= 4 && acc > 1500)) {
        const avg = (acc - worst) / (frames - 1); acc = 0; frames = 0; worst = 0;
        if (t - lastScaleChange > 1200) {
          /* Under one and a half device pixels to the CSS pixel every edge
             is a stair and the far town's windows crawl. There the scene may
             draw up to twice as many rows and columns, for the browser to
             average down, as a high-density screen's does, but only on the
             GPU's own timer: a step up only while it would still take under
             half the beat, and a step back as soon as it takes over two
             thirds. Guessed from the frame rate, it would climb until it
             stuttered. */
          const native = Math.min(window.devicePixelRatio || 1, 2), gpu = R.gpuMs();
          const extra = native < 1.5 && gpu !== null;
          const lim = extra && gpu * 1.13 < avg * 0.5 ? 2 : native;
          if (extra && state.scale > native && gpu > avg * 0.67) {
            state.scale = Math.max(native, state.scale * 0.92); lastScaleChange = t;
          }
          else if (avg > 50 && state.scale > 0.45) { state.scale = 0.45; lastScaleChange = t; }
          else if (avg > 50) {
            slow = true;
            setInterval(() => api.redraw(), 60000);
            opts.onSlow && opts.onSlow(avg);
          }
          /* The GPU's timer says how far over it is, so it goes there in one
             step and not five, a second and more of stutter apart. */
          else if (avg > 21 && state.scale > 0.45) {
            const fit = gpu === null ? 0.82 : Math.min(0.9, Math.max(0.55, Math.sqrt(13 / gpu)));
            state.scale = Math.max(0.45, state.scale * fit); lastScaleChange = t;
          }
          /* Missing one vsync in thirty still averages under 21 ms, and
             is a hitch every half second that anyone sees: step down a
             little, and stay under the scale that stuttered rather than
             climb back into it. A one-off late frame is not this. */
          else if (recent.length >= 120 && missed(recent) > 3 && state.scale > 0.45) {
            ceiling = state.scale; ceilingUntil = t + 300000;
            state.scale *= 0.92; lastScaleChange = t;
          }
          else if (avg < 17.5 && state.scale < lim) {
            const top = t < ceilingUntil ? ceiling * 0.97 : lim;
            /* On the GPU's timer the room left is known, so it goes most of
               the way at once: at six per cent a step the picture took a
               quarter of a minute to become sharp. */
            const room = extra ? Math.min(1.45, Math.max(1.06, 0.94 * Math.sqrt(avg * 0.5 / gpu))) : 1.06;
            if (state.scale < top) { state.scale = Math.min(lim, top, state.scale * room); lastScaleChange = t; }
          }
        }
        if (recent.length >= 120 || lastScaleChange === t) recent = [];
      }
    }
    if (!reduced && !slow) raf = requestAnimationFrame(tick);
  }

  function stateFor(f) {
    return { ms: f.ms, sun: f.sun, moon: f.moon, conditions, kp: conditions.kp, scale: state.scale,
             fps: null, renderer: R, pinned: !!pinned, wx: f.conditions, wxSource: f.wxSource,
             occasions: f.occasions, rain: rain.radar ? RN.over(rain.want) : null, wet: rain.u[0] >= RN.WET };
  }

  const api = {
    play() { if (state.running) return; state.running = true; lastT = 0; raf = requestAnimationFrame(tick); },
    pause() { state.running = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
    redraw() { first = true; if (!raf) { state.running = true; raf = requestAnimationFrame(tick); } },
    pointer(x, y) { state.pointer = [x, y]; },
    /* Show another moment (ms since epoch), or null for now. `jump` cuts
       to it; without, the time drawn glides there. */
    setTime(ms, jump) {
      pinned = ms == null ? null : { ms, at: performance.now() };
      glide.lag = jump || glide.last === null ? 0 : now() - glide.last;
      lastLabels = 0;
      if (reduced || slow) api.redraw();
    },
    get time() { return now(); },
    /* The imagined storm on a clear night, or back to the real sky. */
    storm(on) {
      storm = !!on;
      api.auroraProfile(storm ? W.skyProfile(W.stormOval(), LAT, LON) : null);
    },
    get storming() { return storm; },
    /* Draw a given sky profile as the aurora (null: back to NOAA's). */
    auroraProfile(prof) {
      aur.forced = !!prof;
      if (prof) R.setAurora(prof); else { R.setAurora(null); aur.on = false; aur.at = 0; }
      if (reduced || slow) api.redraw();
    },
    /* A summit's temperature at its own height at the time being shown, or
       null when MET's forecast does not reach that far. */
    async summitTemp(p) {
      const f = await W.summit(p.name, p.lat, p.lon, p.ele);
      const c = W.conditionsAt(f, now());
      return c ? c.temperature : null;
    },
    get pinned() { return !!pinned; },
    /* The name's type (a canvas, white on clear) and where it lies on the
       canvas, as fractions: box [left, top, right, bottom], and its foot
       (the baseline). It is reflected in the fjord. null takes it away. */
    setName(img, box, base) {
      R.setName(img);
      state.name = img ? { box, base, corners: new Float32Array(12), t0: state.name ? state.name.t0 : null, here: state.name ? state.name.here : undefined } : null;
      if (reduced || slow) api.redraw();
    },
    /* Take the reflection away while a panel lies over it, or give it back. */
    hushName(on) { state.nameHush = !!on; if (reduced || slow) api.redraw(); },
    /* Where the page's lines of type lie, for the shade under them
       (renderer.js: setShade). */
    setShade(boxes) { R.setShade(boxes); setLift(boxes); if (reduced || slow) api.redraw(); },
    scroll(p) { state.scroll = p; },
    get scale() { return state.scale; },
    /* Render n frames back to back and wait for the GPU each time: the cost
       of a frame, not the refresh rate. For the colophon's numbers. */
    bench(n = 60, scale, skip = 0) {
      if (scale) state.scale = scale;
      size();
      const gl = R.gl, px = new Uint8Array(4), times = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        const f = frameParams((t0 - start0) / 1000);
        f.skip = skip;
        R.render(f);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      return { w: canvas.width, h: canvas.height, median: times[n >> 1], p90: times[Math.floor(n * 0.9)] };
    },
    renderer: R, data,
  };

  await Promise.race([refreshWeather(), new Promise((r) => setTimeout(r, opts.weatherWait ?? 1500))]);
  setInterval(refreshWeather, 10 * 60000);
  api.play();
  return api;
}
