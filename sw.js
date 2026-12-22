/*
 * Service worker: makes the site work offline after the first visit.
 *
 * Strategy
 *  - Site files + data (places.json, OSM snapshots): network first (always fresh when online),
 *    falling back to the saved copy when offline or the network is very slow.
 *  - Leaflet: served from the saved copy, refreshed in the background.
 *  - Photos: saved the first time a place is opened, never in bulk.
 *  - Map tiles: only the tiles a visitor actually viewed, capped, never prefetched
 *    (OpenStreetMap's tile policy forbids bulk downloading).
 *
 *  - Live Overpass requests (POST) are left alone; js/osm.js falls back to the saved copy.
 *
 * kinovations.github.io/old-tbilisi shares this origin and its caches storage, so every cache here is
 * named "at-…" and only "at-…" caches are ever deleted.
 *
 * Bump VERSION if you rename or remove files in APP_SHELL.
 * If you replace a photo, give the new file a new name (photos are cached for good).
 */
const VERSION = "v1";
const SHELL_CACHE = `at-shell-${VERSION}`;
const LIB_CACHE = "at-libs";
const PHOTO_CACHE = "at-photos";
const TILE_CACHE = "at-tiles";
const KNOWN_CACHES = [SHELL_CACHE, LIB_CACHE, PHOTO_CACHE, TILE_CACHE];

const MAX_PHOTOS = 120;
const MAX_TILES = 500;
const NETWORK_TIMEOUT_MS = 4000;

const APP_SHELL = [
  "./",
  "index.html",
  "about.html",
  "checklist.html",
  "metro.html",
  "css/style.css",
  "js/config.js",
  "js/i18n.js",
  "js/site.js",
  "js/osm.js",
  "js/app.js",
  "js/metro.js",
  "js/about.js",
  "js/analytics.js",
  "js/sw-register.js",
  "data/places.json",
  "data/osm-snapshot.json",
  "data/metro-snapshot.json",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/sprite.svg",
  "icons/favicon-32.png",
  "icons/icon-192.png"
];

const LIBS = [
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css",
  "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"
];

const LIB_HOSTS = ["unpkg.com"];
const TILE_HOST = "tile.openstreetmap.org";

/* ------------------------------------------------------------- lifecycle */

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(APP_SHELL);
    const libs = await caches.open(LIB_CACHE);
    await Promise.all(LIBS.map(async (url) => {
      try {
        const res = await fetch(url, { mode: "cors" });
        if (res.ok) await libs.put(url, res);
      } catch (_) { /* cached later at runtime */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((n) => n.startsWith("at-") && !KNOWN_CACHES.includes(n))
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

/* ----------------------------------------------------------------- fetch */

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.includes("/tools/")) return;
    if (req.destination === "image" && url.pathname.includes("/photos/")) {
      event.respondWith(cacheFirst(req, PHOTO_CACHE, MAX_PHOTOS));
    } else {
      // Links with ?lang=… are all the same page: store it once.
      const key = req.mode === "navigate" && url.search ? url.origin + url.pathname : req;
      event.respondWith(networkFirst(req, SHELL_CACHE, undefined, key));
    }
    return;
  }

  if (url.hostname === TILE_HOST) {
    event.respondWith(networkFirst(req, TILE_CACHE, MAX_TILES));
    return;
  }

  if (LIB_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req, LIB_CACHE));
    return;
  }

  // Photos hosted on other sites (e.g. Wikimedia Commons).
  if (req.destination === "image") {
    event.respondWith(cacheFirst(req, PHOTO_CACHE, MAX_PHOTOS));
  }
  // Everything else (e.g. visitor stats) goes straight to the network, untouched.
});

/* ------------------------------------------------------------ strategies */

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function findCached(cache, req) {
  const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
  if (hit) return hit;
  // Offline navigation to "/repo/?something" or an unknown page: show the map page.
  if (req.mode === "navigate") return cache.match("index.html");
  return undefined;
}

async function networkFirst(req, cacheName, maxEntries, cacheKey = req) {
  const cache = await caches.open(cacheName);
  const network = fetch(req).then(async (res) => {
    if (res.ok) {
      await cache.put(cacheKey, res.clone());
      if (maxEntries) trimCache(cacheName, maxEntries);
    }
    return res;
  });
  try {
    return await Promise.race([network, timeout(NETWORK_TIMEOUT_MS)]);
  } catch (_) {
    const cached = await findCached(cache, req);
    return cached || network; // nothing saved: keep waiting for the network (or fail)
  }
}

async function cacheFirst(req, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  // res.ok is false for cross-origin "opaque" images; status 0 means opaque but usable.
  if (res.ok || res.type === "opaque") {
    await cache.put(req, res.clone());
    trimCache(cacheName, maxEntries);
  }
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  const network = fetch(req).then(async (res) => {
    if (res.ok) await cache.put(req, res.clone());
    return res;
  }).catch(() => undefined);
  if (cached) return cached;
  const res = await network;
  return res || Response.error();
}

/** Delete the oldest entries (caches keep insertion order) above the limit. */
async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - maxEntries; i++) {
    await cache.delete(keys[i]);
  }
}
