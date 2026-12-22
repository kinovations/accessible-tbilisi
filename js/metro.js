/*
 * Metro accessibility page: every Tbilisi metro station in OpenStreetMap, in line order, with
 *  - its OSM wheelchair tag (if any) and what OSM says about its entrances,
 *  - our volunteers' check, if data/places.json has one,
 *  - "not yet checked" otherwise.
 * Nothing is invented: a station without data shows as "unknown".
 *
 * Data: Overpass (cached 24 h in the browser) with data/metro-snapshot.json as an instant first view / fallback.
 */
(() => {
  "use strict";
  const { t, pick } = I18N;
  const { esc, statusSvg } = SITE;
  const BBOX = "41.62,44.66,41.84,44.98";
  // Keep in step with METRO_QUERY in tools/update_osm_snapshot.py.
  const QUERY =
    `[out:json][timeout:90];` +
    `(nwr["station"="subway"](${BBOX});node["railway"="subway_entrance"](${BBOX}););out center tags;` +
    `rel["route"="subway"](${BBOX})->.r;.r out body;node(r.r:"stop");out skel;`;
  const ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  const CACHE_KEY = "at-metro-v1";
  const MAX_AGE = (((window.AT_CONFIG && AT_CONFIG.osmCacheHours) || 24) * 3600e3);

  const $ = (id) => document.getElementById(id);
  const state = { raw: null, time: 0, source: "", verified: [], verifiedError: false, loading: false, error: false };

  function distanceM(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  const MONTHS = {
    ka: ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"],
    en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  };
  function formatDate(v) {
    const d = new Date(v);
    if (isNaN(d)) return v || "";
    return I18N.lang === "ka" ? `${d.getDate()} ${MONTHS.ka[d.getMonth()]}, ${d.getFullYear()}` : `${d.getDate()} ${MONTHS.en[d.getMonth()]} ${d.getFullYear()}`;
  }
  const lineName = (tags, key) => String(tags[key] || tags.name || "").split(":")[0].trim();

  /** Overpass elements -> [{ name:{ka,en}, colour, stations:[…] }] in line order. */
  function build(raw) {
    const els = raw.elements || [];
    const pos = (e) => (e.lat != null ? { lat: e.lat, lon: e.lon } : e.center ? { lat: e.center.lat, lon: e.center.lon } : null);
    const stations = els.filter((e) => e.tags && e.tags.station === "subway" && pos(e)).map((e) => ({
      id: e.type[0] + e.id, ...pos(e),
      name: { ka: e.tags["name:ka"] || e.tags.name || "", en: e.tags["name:en"] || e.tags.name || "" },
      wheelchair: e.tags.wheelchair || null,
      desc: e.tags["wheelchair:description:" + I18N.lang] || e.tags["wheelchair:description"] || "",
      entrances: { yes: 0, limited: 0, no: 0, untagged: 0 }
    }));
    // Each entrance belongs to the nearest station (within 500 m).
    els.filter((e) => e.tags && e.tags.railway === "subway_entrance" && pos(e)).forEach((e) => {
      const p = pos(e);
      let best = null, bestD = 500;
      for (const s of stations) { const d = distanceM(s, p); if (d < bestD) { best = s; bestD = d; } }
      if (best) best.entrances[["yes", "limited", "no"].includes(e.tags.wheelchair) ? e.tags.wheelchair : "untagged"]++;
    });
    // Line order comes from each route's stop positions, mapped to the nearest station.
    const stopPos = new Map(els.filter((e) => e.type === "node" && !e.tags).map((e) => [e.id, { lat: e.lat, lon: e.lon }]));
    const lines = [], seen = new Set(), used = new Set();
    els.filter((e) => e.type === "relation" && e.tags && e.tags.route === "subway").forEach((r) => {
      const key = lineName(r.tags, "name:en") || r.tags.colour;
      if (seen.has(key)) return;            // each line has two route relations (one per direction): use one
      seen.add(key);
      const ordered = [];
      (r.members || []).filter((m) => m.type === "node" && stopPos.has(m.ref)).forEach((m) => {
        const p = stopPos.get(m.ref);
        let best = null, bestD = 400;
        for (const s of stations) { const d = distanceM(s, p); if (d < bestD) { best = s; bestD = d; } }
        if (best && !ordered.includes(best)) ordered.push(best);
      });
      ordered.forEach((s) => used.add(s));
      // The colour is OSM data that goes into a style attribute: only accept a plain colour value.
      const colour = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(r.tags.colour || "") ? r.tags.colour : "";
      if (ordered.length) lines.push({ name: { ka: lineName(r.tags, "name:ka"), en: lineName(r.tags, "name:en") }, colour, stations: ordered });
    });
    const rest = stations.filter((s) => !used.has(s));
    if (rest.length) lines.push({ name: null, colour: "", stations: rest });
    lines.sort((a, b) => b.stations.length - a.stations.length);
    return { lines, count: stations.length };
  }

  /** A verified metro place for this station: by osmId, or within 250 m. */
  function verifiedFor(st) {
    return state.verified.find((v) => v.osmId === st.id) ||
      state.verified.find((v) => v.category === "metro" && distanceM(st, { lat: v.lat, lon: v.lng }) < 250) || null;
  }

  function entranceText(e) {
    const total = e.yes + e.limited + e.no + e.untagged;
    if (!total) return t("metroNoEntrances");
    const parts = [];
    if (e.yes) parts.push(t("metroEntrYes", { n: e.yes }));
    if (e.limited) parts.push(t("metroEntrLimited", { n: e.limited }));
    if (e.no) parts.push(t("metroEntrNo", { n: e.no }));
    if (e.untagged) parts.push(t("metroEntrUntagged", { n: e.untagged }));
    return t("metroEntrances", { n: total, list: parts.join(", ") });
  }

  function stationHtml(st) {
    const v = verifiedFor(st);
    const status = v ? SITE.statusOfVerified(v) : (SITE.OSM_STATUS[st.wheelchair] || "unknown");
    const name = pick(st.name) || st.name.ka;
    const other = I18N.lang === "ka" ? st.name.en : st.name.ka;
    const report = SITE.reportUrl({ name, ref: "o:" + st.id, lat: st.lat, lng: st.lon });
    const osmUrl = `https://www.openstreetmap.org/${{ n: "node", w: "way", r: "relation" }[st.id[0]]}/${st.id.slice(1)}`;
    const source = v ? t("metroSourceVerified") : st.wheelchair ? t("metroSourceOsm") : t("metroSourceNone");
    return `<li class="station">
      <div class="station__head">${statusSvg(status, 28)}
        <h3 class="station__name">${esc(name)}${other && other !== name ? ` <span class="station__alt" lang="${I18N.lang === "ka" ? "en" : "ka"}">${esc(other)}</span>` : ""}</h3>
      </div>
      <p class="station__status"><strong>${esc(t("status_" + status))}</strong> — ${esc(source)}</p>
      <p class="station__check">${v
        ? `<span class="badge-verified">${esc(t("verifiedBadge"))}</span> ${esc(formatDate(v.verifiedDate))}`
        : `<span class="tag-unchecked">${esc(t("metroNotChecked"))}</span>`}</p>
      <p class="station__entr">${esc(entranceText(st.entrances))}</p>
      ${st.desc ? `<p class="station__desc">${esc(st.desc)}</p>` : ""}
      <p class="station__links">
        <a class="text-link" href="${esc(osmUrl)}" target="_blank" rel="noopener">${esc(t("viewOnOsm"))}<span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>
        ${report ? `<a class="text-link" href="${esc(report)}" target="_blank" rel="noopener">${esc(v ? t("reportChange") : t("metroCheckIt"))}<span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>` : ""}
      </p>
    </li>`;
  }

  function render() {
    I18N.apply();
    const status = $("metro-status");
    if (!state.raw) {
      status.textContent = state.error ? t("metroError") : t("metroLoading");
      $("metro-retry").hidden = !state.error;
      return;
    }
    const { lines, count } = build(state.raw);
    const all = lines.flatMap((l) => l.stations);
    const counts = { full: 0, partial: 0, none: 0, unknown: 0 };
    let checked = 0;
    all.forEach((st) => {
      const v = verifiedFor(st);
      if (v) checked++;
      counts[v ? SITE.statusOfVerified(v) : (SITE.OSM_STATUS[st.wheelchair] || "unknown")]++;
    });
    $("metro-summary").innerHTML = `
      <p><strong>${esc(t("metroCount", { n: count }))}</strong> · ${esc(checked ? t("metroChecked", { n: checked }) : t("metroCheckedNone"))}</p>
      <ul class="stats__status">${Object.entries(counts).map(([s, n]) => `<li>${statusSvg(s, 24)}<span>${esc(t("status_" + s))}</span><span class="stats__num">${n}</span></li>`).join("")}</ul>`;
    $("metro-lines").innerHTML = lines.map((l, i) => `
      <section class="metro-line" aria-labelledby="metro-line-${i}">
        <h2 id="metro-line-${i}">
          ${l.colour ? `<span class="line-swatch" style="background:${esc(l.colour)}" aria-hidden="true"></span>` : ""}
          ${esc(l.name ? pick(l.name) : t("metroOtherStations"))} <span class="metro-line__count">(${esc(t("metroStations", { n: l.stations.length }))})</span>
        </h2>
        <ol class="station-list">${l.stations.map(stationHtml).join("")}</ol>
      </section>`).join("");
    const when = formatDate(state.time);
    status.textContent = state.loading ? t("metroUpdating", { date: when })
      : state.source === "snapshot" || state.error ? t("metroSnapshot", { date: when })
      : t("metroUpdated", { date: when });
    $("metro-retry").hidden = !(state.error && !state.loading);
    if (state.verifiedError) status.textContent += " · " + t("dataError");
  }

  /* ---------- data ---------- */
  function readCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)); } catch (_) { return null; } }
  async function fromOverpass() {
    for (const url of navigator.onLine === false ? [] : ENDPOINTS) {
      try {
        const res = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(QUERY), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const raw = JSON.parse(await res.text());
        if (!Array.isArray(raw.elements) || !raw.elements.some((e) => e.tags && e.tags.station === "subway")) throw new Error("no stations");
        return raw;
      } catch (e) { console.warn("Overpass (metro):", url, e.message); }
    }
    throw new Error("Overpass unavailable");
  }
  async function load(force = false) {
    const cached = readCache();
    if (cached && !force && Date.now() - cached.time < MAX_AGE) {
      Object.assign(state, { raw: cached.raw, time: cached.time, source: "cache" });
      render();
      return;
    }
    // Show something at once (older cache, else the snapshot), then ask Overpass.
    if (cached) Object.assign(state, { raw: cached.raw, time: cached.time, source: "cache" });
    else {
      try {
        const snap = await (await fetch("data/metro-snapshot.json")).json();
        Object.assign(state, { raw: snap, time: Date.parse(snap.osm3s && snap.osm3s.timestamp_osm_base) || 0, source: "snapshot" });
      } catch (_) { /* no snapshot */ }
    }
    state.loading = true; state.error = false;
    render();
    try {
      const raw = await fromOverpass();
      const entry = { time: Date.now(), raw: { elements: raw.elements } };
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(entry)); } catch (_) {}
      Object.assign(state, { raw: entry.raw, time: entry.time, source: "live" });
    } catch (_) {
      state.error = true;
    }
    state.loading = false;
    render();
  }

  async function loadVerified() {
    try {
      const res = await fetch("data/places.json", { cache: "no-cache" });
      state.verified = (await res.json()).filter((p) => p && typeof p.lat === "number");
    } catch (_) { state.verifiedError = true; }
  }

  $("metro-retry").addEventListener("click", () => load(true));
  I18N.onChange(render);
  SITE.initHeader();
  render();
  loadVerified().then(() => load());
})();
