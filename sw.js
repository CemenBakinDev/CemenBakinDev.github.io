/* Keeps what this browser has already loaded from this site, so the site
   opens without a network: on a plane, the front page draws Bergen with
   the sun, moon and stars where they are now, and the last forecast it saw,
   which the readout then dates.

   Nothing is fetched for the cache alone. The page sends the list of what
   it loaded before this worker was running (main.js), and from then on
   every same-origin file the page asks for is kept as it passes. Other
   sites (MET, NOAA) are left alone: the page asks them itself.

   Pages: the network first, the kept copy when there is no answer in four
   seconds or none at all. Files with ?v= never change under one version:
   the kept copy first. Other files (the scene, screenshots): the kept copy
   first, refreshed in the background. */

const VERSION = "?v=24";
const CACHE = "alexanderfomin";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    /* Files from an older version of the scripts and styles go. */
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) {
      const v = new URL(req.url).searchParams.get("v");
      if (v && "?v=" + v !== VERSION) await cache.delete(req);
    }
    await self.clients.claim();
  })());
});

/* What the page loaded before this worker took over. */
self.addEventListener("message", (e) => {
  const urls = (e.data && e.data.keep) || [];
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const u of urls) {
      const url = new URL(u, self.location.origin);
      if (url.origin !== self.location.origin) continue;
      const key = keyFor(url, u === e.data.page);
      if (await cache.match(key)) continue;
      try {
        /* From the browser's own cache when it has it: no second download. */
        const res = await fetch(url.href, { cache: "force-cache" });
        if (res.ok && !res.redirected) await cache.put(key, res);
      } catch (err) { /* offline already, or gone */ }
    }
  })());
});

/* A page is kept under its path alone, so /?from=x and / are one page. */
function keyFor(url, isPage) {
  if (!isPage) return url.href;
  const u = new URL(url.href); u.search = ""; u.hash = "";
  return u.href;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") e.respondWith(page(req, url, e));
  else e.respondWith(file(req, url, e));
});

async function page(req, url, e) {
  const cache = await caches.open(CACHE);
  const key = keyFor(url, true);
  const net = fetch(req).then((res) => {
    if (res.ok && !res.redirected) e.waitUntil(cache.put(key, res.clone()));
    return res;
  });
  const kept = await cache.match(key);
  /* A page this browser never opened is not here: the browser says it is offline. */
  if (!kept) return net;
  const late = new Promise((r) => setTimeout(() => r(kept), 4000));
  return Promise.race([net.then((res) => (res.ok ? res : kept), () => kept), late]);
}

async function file(req, url, e) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(req);
  const fresh = () => fetch(req).then((res) => {
    if (res.status === 200 && res.type === "basic" && !res.redirected) e.waitUntil(cache.put(req, res.clone()));
    return res;
  });
  if (kept) {
    if (!url.searchParams.has("v")) e.waitUntil(fresh().catch(() => {}));
    return kept;
  }
  return fresh();
}
