/*
 * Places with a wheelchair tag from OpenStreetMap, via the free Overpass API.
 *
 * - One query for the whole city, cached in localStorage for AT_CONFIG.osmCacheHours (24 h),
 *   so a visitor asks Overpass at most once a day. Only the fields we show are stored, which
 *   keeps the cache small (a few hundred KB).
 * - If the main Overpass server is busy, a second public instance is tried.
 * - If both fail, an older cached copy is used (even past 24 h) rather than nothing.
 * - With no cache at all (first visit while Overpass is down), data/osm-snapshot.json is used:
 *   a copy of the same query saved by tools/update_osm_snapshot.py. It's real OSM data, just older.
 */
const OSM = (() => {
  // Bump the version when slim()/categoryOf() change, so browsers drop caches made by the old code.
  const CACHE_KEY = "at-osm-v3";
  const FAIL_KEY = "at-osm-failed-at";
  try { localStorage.removeItem("at-osm-v1"); localStorage.removeItem("at-osm-v2"); } catch (_) {}
  // Tbilisi (south, west, north, east): the city and its edges.
  const BBOX = [41.62, 44.66, 41.84, 44.98];
  const ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter"
  ];
  const QUERY =
    `[out:json][timeout:60];` +
    `nwr["wheelchair"~"^(yes|limited|no)$"](${BBOX.join(",")});` +
    `out center tags qt;`;

  /** OSM tags -> one of our categories. */
  function categoryOf(tg) {
    const a = tg.amenity, s = tg.shop, l = tg.leisure;
    if (tg.station === "subway" || tg.subway === "yes" || (tg.railway === "subway_entrance") ||
        (tg.public_transport === "station" && /metro|subway/i.test(tg.network || tg.operator || "")) ||
        /^(მეტრო|metro\b)/i.test(tg.name || "")) return "metro";
    if (/^(cafe|restaurant|fast_food|bar|pub|ice_cream|food_court|biergarten)$/.test(a || "")) return "cafe";
    if (/^(school|university|college|kindergarten|library|language_school|music_school)$/.test(a || "")) return "school";
    if (/^(townhall|courthouse|police|post_office|embassy|public_building|social_facility)$/.test(a || "") ||
        tg.office === "government" || tg.government) return "government";
    if (/^(hospital|clinic|doctors|dentist|pharmacy)$/.test(a || "") || tg.healthcare) return "hospital";
    if (s) return "shop";
    if (/^(park|garden|playground|nature_reserve)$/.test(l || "")) return "park";
    return "other";
  }

  function slim(el) {
    const tg = el.tags || {};
    const lat = el.lat != null ? el.lat : el.center && el.center.lat;
    const lng = el.lon != null ? el.lon : el.center && el.center.lon;
    if (lat == null || lng == null) return null;
    const o = {
      id: el.type[0] + el.id,                     // n123 / w123 / r123
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      w: tg.wheelchair,                           // yes | limited | no
      c: categoryOf(tg)
    };
    if (tg["name:ka"] || tg.name) o.ka = tg["name:ka"] || tg.name;
    if (tg["name:en"]) o.en = tg["name:en"];
    if (tg["toilets:wheelchair"]) o.t = tg["toilets:wheelchair"];
    // A public toilet tagged wheelchair=yes/no IS (or isn't) an accessible toilet.
    else if (tg.amenity === "toilets" && (tg.wheelchair === "yes" || tg.wheelchair === "no")) o.t = tg.wheelchair;
    if (tg.amenity === "toilets") o.toilets = 1;
    const d = tg["wheelchair:description:en"] || tg["wheelchair:description"];
    const dka = tg["wheelchair:description:ka"];
    if (d) o.d = d.slice(0, 300);
    if (dka) o.dka = dka.slice(0, 300);
    return o;
  }

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;          // { time, places }
    } catch (_) { return null; }
  }
  function writeCache(places) {
    const entry = { time: Date.now(), places };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(entry)); }
    catch (_) { /* storage full or disabled: just don't cache */ }
    return entry;
  }

  async function fetchFrom(url, signal) {
    const res = await fetch(url, {
      method: "POST",
      body: "data=" + encodeURIComponent(QUERY),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal
    });
    if (!res.ok) throw new Error("Overpass HTTP " + res.status);
    // Busy servers sometimes answer "200 OK" with an HTML error page, so check it really is data.
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (_) { throw new Error("Overpass sent no JSON"); }
    if (!Array.isArray(json.elements)) throw new Error("Overpass: " + (json.remark || "no elements"));
    if (json.remark && /error|timed out|runtime/i.test(json.remark) && !json.elements.length) throw new Error("Overpass: " + json.remark);
    return json.elements.map(slim).filter(Boolean);
  }

  async function loadSnapshot() {
    const res = await fetch("data/osm-snapshot.json");
    if (!res.ok) throw new Error("no snapshot");
    const json = await res.json();
    const time = Date.parse(json.osm3s && json.osm3s.timestamp_osm_base) || 0;
    return { places: (json.elements || []).map(slim).filter(Boolean), time };
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Returns { places, time, fromCache, stale }. Throws only if there is no data at all.
   * force: ignore a fresh cache (the "try again" button).
   */
  async function load({ force = false } = {}) {
    const maxAge = ((window.AT_CONFIG && AT_CONFIG.osmCacheHours) || 24) * 3600e3;
    const cached = readCache();
    if (!force && cached && Date.now() - cached.time < maxAge) {
      return { places: cached.places, time: cached.time, fromCache: true, stale: false };
    }
    // If every server failed a few minutes ago, don't ask again on each page load (be kind to Overpass).
    let failedAt = 0;
    try { failedAt = Number(localStorage.getItem(FAIL_KEY)) || 0; } catch (_) {}
    const offline = navigator.onLine === false;   // no point asking, and it isn't Overpass's fault
    const backoff = offline || !force && Date.now() - failedAt < 15 * 60e3;
    let lastError = new Error("Overpass failed recently; waiting before asking again");
    // Main server, the backup, then the main server once more after a pause (502/504 are often brief).
    const attempts = [ENDPOINTS[0], ENDPOINTS[1], ENDPOINTS[0]];
    for (let i = 0; i < (backoff ? 0 : attempts.length); i++) {
      if (i === attempts.length - 1) await wait(4000);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 70000);
      try {
        const places = await fetchFrom(attempts[i], ctrl.signal);
        const entry = writeCache(places);
        try { localStorage.removeItem(FAIL_KEY); } catch (_) {}
        return { places, time: entry.time, fromCache: false, stale: false };
      } catch (e) {
        lastError = e;
        console.warn("Overpass attempt failed:", attempts[i], e.message);
      } finally {
        clearTimeout(timer);
      }
    }
    if (!backoff) { try { localStorage.setItem(FAIL_KEY, String(Date.now())); } catch (_) {} }
    if (cached) return { places: cached.places, time: cached.time, fromCache: true, stale: true };
    try {
      const snap = await loadSnapshot();
      if (snap.places.length) return { places: snap.places, time: snap.time, fromCache: true, stale: true, snapshot: true };
    } catch (_) { /* no snapshot shipped */ }
    throw lastError || new Error("Overpass unavailable");
  }

  /**
   * Something to show at once while load() waits for Overpass (which can take 30+ s):
   * the browser's own cache of any age, else the shipped snapshot. Null if neither exists.
   */
  async function quick() {
    const cached = readCache();
    if (cached) return { places: cached.places, time: cached.time, fromCache: true, stale: true };
    try {
      const snap = await loadSnapshot();
      return { places: snap.places, time: snap.time, fromCache: true, stale: true, snapshot: true };
    } catch (_) { return null; }
  }

  return { load, quick, BBOX };
})();
