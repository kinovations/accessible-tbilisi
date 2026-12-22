/*
 * Accessible Tbilisi — map, filters, search, list view and place panel.
 * Data: data/places.json (verified by volunteers) + OpenStreetMap via js/osm.js.
 */
(() => {
  "use strict";
  const { t, pick } = I18N;
  const CATEGORIES = ["metro", "cafe", "school", "government", "hospital", "shop", "park", "other"];
  const STATUSES = ["full", "partial", "none", "unknown"];
  const LIST_PAGE = 50;
  const SEARCH_MAX = 8;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (id) => document.getElementById(id);

  const el = {
    map: $("map"), panel: $("panel"), panelTitle: $("panel-title"), panelBody: $("panel-body"), panelClose: $("panel-close"),
    status: $("data-status"), retry: $("osm-retry"),
    filtersToggle: $("filters-toggle"), filtersLabel: $("filters-label"), filters: $("filters"),
    fCategory: $("f-category"), fStepfree: $("f-stepfree"), fToilet: $("f-toilet"), fElevator: $("f-elevator"), fVerified: $("f-verified"),
    legendToggle: $("legend-toggle"), legend: $("legend"), legendList: $("legend-list"),
    listView: $("list-view"), listCount: $("list-count"), placeList: $("place-list"), listMore: $("list-more"),
    searchInput: $("search-input"), searchClear: $("search-clear"), searchPopup: $("search-popup"),
    searchResults: $("search-results"), searchNote: $("search-note")
  };

  const state = {
    verified: [], osm: [], places: [], visible: [],
    osmInfo: null, osmError: false, verifiedError: false,
    view: "map", current: null, opener: null, listLimit: LIST_PAGE,
    search: { results: [], active: -1 }
  };

  /* ---------- helpers ---------- */
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim();
  function distanceM(a, b) {
    const R = 6371000, toRad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toRad, dLng = (b.lng - a.lng) * toRad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  // Month names are spelled out here: many browsers have no Georgian date data and fall back to English.
  const MONTHS = {
    ka: ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"],
    en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  };
  function formatDate(v) {
    const d = new Date(v);
    if (isNaN(d)) return v || "";
    const m = MONTHS[I18N.lang][d.getMonth()];
    return I18N.lang === "ka" ? `${d.getDate()} ${m}, ${d.getFullYear()}` : `${d.getDate()} ${m} ${d.getFullYear()}`;
  }
  const svgUse = SITE.icon;
  // Unnamed OSM places (common for shop entrances, toilets, etc.) are called by their category.
  const placeName = (p) => pick(p.name) ||
    (p.osm && p.osm.toilets ? t("publicToilet") : t("unnamedOf", { category: t("cat_" + p.category) }));

  /* ---------- place model ---------- */
  const { statusOfVerified, OSM_STATUS } = SITE;

  function fromVerified(p) {
    return {
      key: "v:" + p.id, source: "verified", id: p.id, name: p.name, category: CATEGORIES.includes(p.category) ? p.category : "other",
      lat: p.lat, lng: p.lng, status: statusOfVerified(p),
      entrance: p.entrance, elevator: p.elevator, toilet: p.accessibleToilet,
      stepHeightCm: typeof p.stepHeightCm === "number" ? p.stepHeightCm : null,
      doorWidthCm: typeof p.doorWidthCm === "number" ? p.doorWidthCm : null,
      notes: p.notes, photos: Array.isArray(p.photos) ? p.photos : [],
      verifiedBy: p.verifiedBy, verifiedDate: p.verifiedDate, osmId: p.osmId || null
    };
  }
  function fromOsm(o) {
    const name = o.ka || o.en ? { ka: o.ka || o.en, en: o.en || o.ka } : null;
    return {
      key: "o:" + o.id, source: "osm", id: o.id, name, category: o.c, lat: o.lat, lng: o.lng,
      status: OSM_STATUS[o.w] || "unknown", osm: o,
      toilet: o.t === "yes" ? true : o.t === "no" ? false : null
    };
  }

  /**
   * Verified places take priority: an OSM element is hidden when a verified place names it
   * (optional "osmId": "n123") or sits within 40 m with a matching name.
   */
  function merge() {
    const ids = new Set(state.verified.map((v) => v.osmId).filter(Boolean));
    const osm = state.osm.filter((o) => {
      if (ids.has(o.id)) return false;
      if (!o.name) return true;
      const names = [norm(o.name.ka), norm(o.name.en)].filter(Boolean);
      return !state.verified.some((v) => {
        if (distanceM(v, o) > 40) return false;
        const vn = [norm(v.name && v.name.ka), norm(v.name && v.name.en)].filter(Boolean);
        return vn.some((a) => names.some((b) => a.includes(b) || b.includes(a)));
      });
    });
    state.places = state.verified.concat(osm);
  }

  /* ---------- filters ---------- */
  function filters() {
    return {
      category: el.fCategory.value, stepfree: el.fStepfree.checked, toilet: el.fToilet.checked,
      elevator: el.fElevator.checked, verified: el.fVerified.checked
    };
  }
  function matches(p, f) {
    if (f.category && p.category !== f.category) return false;
    if (f.verified && p.source !== "verified") return false;
    if (f.stepfree) {
      const ok = p.source === "verified" ? (p.entrance === "step-free" || p.entrance === "ramp") : p.osm.w === "yes";
      if (!ok) return false;
    }
    if (f.toilet && p.toilet !== true) return false;
    if (f.elevator && p.elevator !== true) return false;
    return true;
  }
  function activeFilterCount(f) {
    return (f.category ? 1 : 0) + [f.stepfree, f.toilet, f.elevator, f.verified].filter(Boolean).length;
  }

  /* ---------- map ---------- */
  const map = L.map(el.map, {
    zoomControl: false,
    minZoom: 11, maxZoom: 19,
    maxBounds: L.latLngBounds([OSM.BBOX[0] - 0.08, OSM.BBOX[1] - 0.12], [OSM.BBOX[2] + 0.08, OSM.BBOX[3] + 0.12]),
    zoomAnimation: !reducedMotion.matches, fadeAnimation: !reducedMotion.matches,
    markerZoomAnimation: !reducedMotion.matches, inertia: !reducedMotion.matches
  }).setView([41.7050, 44.7900], 13);   // central Tbilisi (Rustaveli / Vake / Saburtalo)
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);

  const ZoomCtl = L.Control.Zoom.extend({});
  const zoomCtl = new ZoomCtl({ position: "bottomright" }).addTo(map);
  const LocateCtl = L.Control.extend({
    options: { position: "bottomright" },
    onAdd() {
      const b = L.DomUtil.create("button", "locate-btn");
      b.type = "button";
      b.innerHTML = svgUse("i-locate");
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, "click", locate);
      this.btn = b;
      return b;
    }
  });
  const locateCtl = new LocateCtl().addTo(map);
  let youMarker = null;
  function locate() {
    if (!navigator.geolocation) return announce(t("geoError"));
    navigator.geolocation.getCurrentPosition((pos) => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      if (youMarker) youMarker.remove();
      youMarker = L.circleMarker(ll, { radius: 9, color: "#fff", weight: 3, fillColor: "#1d4ed8", fillOpacity: 1 })
        .addTo(map).bindTooltip(t("youAreHere"));
      map.setView(ll, Math.max(map.getZoom(), 16), { animate: !reducedMotion.matches });
    }, () => announce(t("geoError")), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  function labelControls() {
    const z = zoomCtl.getContainer();
    z.querySelector(".leaflet-control-zoom-in").setAttribute("aria-label", t("zoomIn"));
    z.querySelector(".leaflet-control-zoom-in").title = t("zoomIn");
    z.querySelector(".leaflet-control-zoom-out").setAttribute("aria-label", t("zoomOut"));
    z.querySelector(".leaflet-control-zoom-out").title = t("zoomOut");
    locateCtl.btn.setAttribute("aria-label", t("myLocation"));
    locateCtl.btn.title = t("myLocation");
  }

  const cluster = L.markerClusterGroup({
    chunkedLoading: true,
    showCoverageOnHover: false,
    spiderfyOnMaxZoom: true,
    disableClusteringAtZoom: 18,
    maxClusterRadius: (z) => (z >= 16 ? 50 : 80),
    animate: !reducedMotion.matches,
    iconCreateFunction(c) {
      const n = c.getChildCount();
      const size = n < 10 ? 38 : n < 100 ? 44 : 50;
      return L.divIcon({
        className: "cluster-icon",
        html: `<span aria-hidden="true">${n}</span><span class="visually-hidden">${esc(t("clusterLabel", { count: n }))}</span>`,
        iconSize: [size, size]
      });
    }
  }).addTo(map);
  // Verified places are never clustered: they are the project's own checked data and should always be visible.
  const verifiedLayer = L.layerGroup().addTo(map);

  /*
   * Keyboard use of the map. Leaflet keeps markers just outside the view in the page, and focusing one drags the
   * map to it; so only markers in view are Tab stops. Enter and Space both activate a marker or group.
   */
  let tabStopTimer;
  function updateTabStops() {
    clearTimeout(tabStopTimer);
    tabStopTimer = setTimeout(() => {
      const box = el.map.getBoundingClientRect();
      el.map.querySelectorAll(".leaflet-marker-icon").forEach((m) => {
        const r = m.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        m.tabIndex = x > box.left && x < box.right && y > box.top && y < box.bottom ? 0 : -1;
      });
    }, 350);   // after the zoom / cluster animation
  }
  map.on("moveend zoomend layeradd", updateTabStops);
  el.map.addEventListener("keydown", (e) => {
    const m = e.target.closest(".leaflet-marker-icon");
    if (!m || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    e.stopPropagation();
    const group = m.classList.contains("cluster-icon");
    m.click();
    if (group) el.map.focus({ preventScroll: true });   // the group's marker disappears when it opens
  }, true);

  /* Marker shapes (colour + shape + symbol) live in js/site.js, shared with the other pages. */
  const statusSvg = SITE.statusSvg;

  const markerCache = new Map();
  function markerFor(p) {
    let m = markerCache.get(p.key);
    if (m) return m;
    const verified = p.source === "verified";
    const size = verified ? 40 : 32;
    const label = ` — ${t("status_" + p.status)}${verified ? " — " + t("legendVerified") : ""}`;
    const icon = L.divIcon({
      className: `place-marker place-marker--${p.status}${verified ? " place-marker--verified" : ""}`,
      html: statusSvg(p.status, size) +
        (verified ? `<span class="place-marker__badge" aria-hidden="true">${svgUse("i-check")}</span>` : "") +
        `<span class="visually-hidden"><span${I18N.langAttr(placeName(p))}>${esc(placeName(p))}</span>${esc(label)}</span>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2]
    });
    m = L.marker([p.lat, p.lng], { icon, keyboard: true, riseOnHover: true, zIndexOffset: verified ? 1000 : 0 });
    m.on("click", () => openPlace(p, { opener: m.getElement() }));
    markerCache.set(p.key, m);
    return m;
  }

  function render() {
    const f = filters();
    const list = state.places.filter((p) => matches(p, f));
    state.visible = list;
    cluster.clearLayers();
    verifiedLayer.clearLayers();
    cluster.addLayers(list.filter((p) => p.source !== "verified").map(markerFor));
    list.filter((p) => p.source === "verified").forEach((p) => verifiedLayer.addLayer(markerFor(p)));
    const n = activeFilterCount(f);
    el.filtersLabel.textContent = n ? t("filtersActive", { count: n }) : t("filters");
    if (state.view === "list") renderList();
    renderEmptyNote(f);
    updateStatus();
  }

  /**
   * Nothing to show: say why instead of leaving an empty map. OpenStreetMap has no elevator data for us,
   * so "Has elevator" is empty for the same reason as "verified only" until volunteers check places.
   */
  const emptyNote = $("empty-note"), filterEmpty = $("filter-empty");
  let emptyHtml = "";
  function renderEmptyNote(f) {
    const loading = state.osmInfo === "loading" && !state.osm.length;
    const first = !state.verified.length && !state.verifiedError && (f.verified || f.elevator);
    let html = "";
    if (first) html = `<p class="empty-note__title">${esc(t(f.verified ? "firstTitle" : "firstElevator"))}</p>${SITE.helpLinks()}`;
    else if (!state.visible.length && activeFilterCount(f) && !loading) html = `<p class="empty-note__title">${esc(t("noMatch"))}</p>`;
    if (html) html += `<button type="button" class="btn" data-reset-filters>${esc(t("resetFilters"))}</button>`;
    if (html === emptyHtml) return;     // unchanged: keep keyboard focus where it is
    emptyHtml = html;
    emptyNote.innerHTML = html;
    emptyNote.hidden = !html;
    filterEmpty.innerHTML = first ? `<p class="empty-note__title">${esc(t(f.verified ? "firstTitle" : "firstElevator"))}</p>${SITE.helpLinks()}` : "";
    filterEmpty.hidden = !first;
  }
  emptyNote.addEventListener("click", (e) => {
    if (!e.target.closest("[data-reset-filters]")) return;
    el.filters.reset();
    el.filtersToggle.focus();
  });

  /* ---------- status line ---------- */
  function ageText(time) {
    const min = Math.round((Date.now() - time) / 60000);
    if (min < 2) return t("ageJustNow");
    if (min < 90) return t("ageMinutes", { n: min });
    if (min < 48 * 60) return t("ageHours", { n: Math.round(min / 60) });
    return t("ageDays", { n: Math.round(min / 1440) });
  }
  function updateStatus() {
    const parts = [];
    if (!navigator.onLine && state.osm.length) parts.push(t("osmOffline", { count: state.osm.length }));
    else if (state.osmInfo === "loading" && state.osm.length) parts.push(t("osmUpdating", { count: state.osm.length }));
    else if (state.osmInfo === "loading") parts.push(t("osmLoading"));
    else if (state.osmError) parts.push(t("osmError"));
    else if (state.osmInfo && state.osmInfo.snapshot) {
      parts.push(t("osmSnapshot", { count: state.osm.length, date: formatDate(state.osmInfo.time) }));
    } else if (state.osmInfo && state.osmInfo.stale) {
      parts.push(t("osmStale", { count: state.osm.length, age: ageText(state.osmInfo.time) }));
    } else if (state.osmInfo) {
      parts.push(state.osmInfo.fromCache
        ? t("osmCached", { count: state.osm.length, age: ageText(state.osmInfo.time) })
        : t("osmLoaded", { count: state.osm.length }));
    }
    if (state.verifiedError) parts.push(t("dataError"));
    parts.push(t("shownOnMap", { count: state.visible.length }));
    el.status.textContent = parts.join(" · ");
    el.retry.hidden = !state.osmError && !(state.osmInfo && state.osmInfo.stale);
  }
  let announceTimer;
  function announce(msg) {
    el.status.textContent = msg;
    clearTimeout(announceTimer);
    announceTimer = setTimeout(updateStatus, 5000);
  }

  /* ---------- legend ---------- */
  function renderLegend() {
    const rows = STATUSES.map((s) => `
      <li class="legend__item">${statusSvg(s, 32)}
        <span><strong>${esc(t("status_" + s))}</strong><br><span class="legend__desc">${esc(t("status" + s[0].toUpperCase() + s.slice(1) + "Desc"))}</span></span>
      </li>`);
    rows.push(`
      <li class="legend__item"><span class="legend__verified">${statusSvg("full", 32)}<span class="place-marker__badge" aria-hidden="true">${svgUse("i-check")}</span></span>
        <span><strong>${esc(t("legendVerified"))}</strong><br><span class="legend__desc">${esc(t("legendVerifiedDesc"))}</span></span>
      </li>`);
    rows.push(`
      <li class="legend__item"><span class="cluster-icon cluster-icon--legend" aria-hidden="true"><span>12</span></span>
        <span><strong>${esc(t("legendCluster"))}</strong><br><span class="legend__desc">${esc(t("legendClusterDesc"))}</span></span>
      </li>`);
    rows.push(`
      <li class="legend__item"><span class="legend__osm" aria-hidden="true">OSM</span>
        <span><strong>${esc(t("legendOsm"))}</strong><br><span class="legend__desc">${esc(t("legendOsmDesc"))}</span></span>
      </li>`);
    el.legendList.innerHTML = rows.join("");
  }

  /* ---------- toolbar toggles ---------- */
  function togglePanelSection(btn, section, force) {
    const open = force !== undefined ? force : section.hidden;
    section.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  }
  // Filters, legend and stats drop down from the toolbar; opening one closes the others.
  const statsToggle = $("stats-toggle"), statsSection = $("stats");
  const DROPDOWNS = [[el.filtersToggle, el.filters], [el.legendToggle, el.legend], [statsToggle, statsSection]];
  DROPDOWNS.forEach(([btn, section]) => btn.addEventListener("click", () => {
    togglePanelSection(btn, section);
    if (section.hidden) return;
    DROPDOWNS.forEach(([b, s]) => { if (s !== section) togglePanelSection(b, s, false); });
    if (section === el.filters) el.fCategory.focus();
  }));

  /* ---------- stats (from data/places.json) ---------- */
  function statsData() {
    const v = state.verified;
    const volunteers = new Set(v.map((p) => String(p.verifiedBy || "").trim().toLowerCase()).filter(Boolean));
    const byCat = CATEGORIES.map((c) => [c, v.filter((p) => p.category === c).length]).filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    const byStatus = STATUSES.map((s) => [s, v.filter((p) => p.status === s).length]);
    const dates = v.map((p) => p.verifiedDate).filter(Boolean).sort();
    return { total: v.length, volunteers: volunteers.size, byCat, byStatus, latest: dates[dates.length - 1] };
  }
  function renderStats() {
    if (state.verifiedError) { statsToggle.hidden = true; return; }
    const s = statsData();
    statsToggle.hidden = false;
    if (!s.total) {   // an invitation instead of a column of zeros
      $("stats-summary").textContent = t("firstTitle");
      $("stats-body").innerHTML = `<p>${esc(t("firstText"))}</p>${SITE.helpLinks()}`;
      return;
    }
    $("stats-summary").textContent = t("statsLine", { places: s.total, volunteers: s.volunteers });
    const max = Math.max(1, ...s.byCat.map(([, n]) => n));
    $("stats-body").innerHTML = `
      <dl class="stats__big">
        <div><dt>${esc(t("statsVerified"))}</dt><dd>${s.total}</dd></div>
        <div><dt>${esc(t("statsVolunteers"))}</dt><dd>${s.volunteers}</dd></div>
        ${s.latest ? `<div><dt>${esc(t("statsLatest"))}</dt><dd class="stats__date">${esc(formatDate(s.latest))}</dd></div>` : ""}
      </dl>
      <h3 class="panel__h3">${esc(t("statsByCategory"))}</h3>
      <ul class="stats__bars">${s.byCat.map(([c, n]) => `
        <li><span class="stats__label">${esc(t("cat_" + c))}</span><span class="stats__num">${n}</span>
          <span class="stats__bar" aria-hidden="true"><span style="width:${Math.round((n / max) * 100)}%"></span></span></li>`).join("")}</ul>
      <h3 class="panel__h3">${esc(t("statsByStatus"))}</h3>
      <ul class="stats__status">${s.byStatus.map(([st, n]) => `<li>${statusSvg(st, 24)}<span>${esc(t("status_" + st))}</span><span class="stats__num">${n}</span></li>`).join("")}</ul>`;
  }
  el.filters.addEventListener("change", () => { state.listLimit = LIST_PAGE; render(); });
  el.filters.addEventListener("reset", () => setTimeout(() => { state.listLimit = LIST_PAGE; render(); }, 0));
  el.filters.addEventListener("submit", (e) => e.preventDefault());

  function renderCategoryOptions() {
    const v = el.fCategory.value;
    el.fCategory.innerHTML = `<option value="">${esc(t("allCategories"))}</option>` +
      CATEGORIES.map((c) => `<option value="${c}">${esc(t("cat_" + c))}</option>`).join("");
    el.fCategory.value = v;
  }

  /* ---------- map / list view ---------- */
  const viewToggle = $("view-toggle"), viewToggleLabel = $("view-toggle-label"), viewToggleIcon = $("view-toggle-icon");
  function labelViewToggle() {
    const list = state.view === "list";
    viewToggleLabel.dataset.i18n = list ? "viewMap" : "viewList";
    viewToggleLabel.textContent = t(viewToggleLabel.dataset.i18n);
    viewToggleIcon.setAttribute("href", SITE.SPRITE + (list ? "#i-map" : "#i-list"));
    viewToggle.setAttribute("aria-label", t(list ? "showMap" : "showList"));
  }
  function setView(view) {
    state.view = view;
    labelViewToggle();
    const list = view === "list";
    el.listView.hidden = !list;
    el.map.classList.toggle("is-hidden", list);
    el.map.setAttribute("aria-hidden", String(list));
    if (list) { state.listLimit = LIST_PAGE; renderList(); }
    else map.invalidateSize();
  }
  viewToggle.addEventListener("click", () => setView(state.view === "list" ? "map" : "list"));

  function placeRowHtml(p, i, tag = "button") {
    const verified = p.source === "verified";
    return `<${tag} ${tag === "button" ? 'type="button"' : ""} class="place-row" data-key="${esc(p.key)}" ${tag === "li" ? `role="option" aria-selected="false" id="sr-${i}"` : ""}>
      <span class="place-row__icon">${statusSvg(p.status, 28)}</span>
      <span class="place-row__text">
        <span class="place-row__name"${I18N.langAttr(placeName(p))}>${esc(placeName(p))}</span>
        <span class="place-row__meta">${esc(t("status_" + p.status))} · ${esc(t("cat_" + p.category))}${verified ? ` · <span class="place-row__verified">${esc(t("verifiedBadge"))}</span>` : ""}</span>
      </span></${tag}>`;
  }
  function renderList() {
    const b = map.getBounds();
    const inView = state.visible.filter((p) => b.contains([p.lat, p.lng]))
      .sort((a, c) => (a.source === c.source ? placeName(a).localeCompare(placeName(c), I18N.lang) : a.source === "verified" ? -1 : 1));
    const shown = inView.slice(0, state.listLimit);
    el.listCount.textContent = !inView.length ? t("listEmpty")
      : inView.length > shown.length ? t("listShowing", { shown: shown.length, count: inView.length })
      : t("listCount", { count: inView.length });
    el.placeList.innerHTML = shown.map((p) => `<li>${placeRowHtml(p)}</li>`).join("");
    el.listMore.hidden = inView.length <= shown.length;
  }
  el.placeList.addEventListener("click", (e) => {
    const row = e.target.closest("[data-key]");
    if (row) openPlace(findKey(row.dataset.key), { opener: row, pan: false });
  });
  el.listMore.addEventListener("click", () => {
    const first = state.listLimit;
    state.listLimit += LIST_PAGE;
    renderList();
    const next = el.placeList.querySelectorAll(".place-row")[first];
    if (next) next.focus();
  });
  map.on("moveend", () => { if (state.view === "list") renderList(); });
  const findKey = (key) => state.places.find((p) => p.key === key);

  /* ---------- search (combobox) ---------- */
  // Georgian -> Latin (national romanisation), so "rustaveli" finds "რუსთაველი".
  const GE_LAT = { ა: "a", ბ: "b", გ: "g", დ: "d", ე: "e", ვ: "v", ზ: "z", თ: "t", ი: "i", კ: "k", ლ: "l", მ: "m", ნ: "n", ო: "o", პ: "p", ჟ: "zh", რ: "r", ს: "s", ტ: "t", უ: "u", ფ: "p", ქ: "k", ღ: "gh", ყ: "q", შ: "sh", ჩ: "ch", ც: "ts", ძ: "dz", წ: "ts", ჭ: "ch", ხ: "kh", ჯ: "j", ჰ: "h" };
  const latin = (s) => s.replace(/[\u10D0-\u10F0]/g, (c) => GE_LAT[c] || c);
  function searchNames(p) {
    if (!p._names) {
      const ka = norm(p.name && p.name.ka), en = norm(p.name && p.name.en);
      p._names = [...new Set([ka, en, latin(ka)].filter(Boolean))];
    }
    return p._names;
  }
  function searchFor(q) {
    const n = norm(q);
    if (n.length < 2) return [];
    const scored = [];
    for (const p of state.places) {
      const names = searchNames(p);
      let score = -1;
      for (const s of names) {
        if (!s) continue;
        if (s.startsWith(n)) score = Math.max(score, 3);
        else if (s.includes(" " + n)) score = Math.max(score, 2);
        else if (s.includes(n)) score = Math.max(score, 1);
      }
      if (score < 0 && norm(t("cat_" + p.category)).includes(n) && p.name) score = 0;
      if (score >= 0) scored.push([score + (p.source === "verified" ? 0.5 : 0), p]);
    }
    scored.sort((a, b) => b[0] - a[0] || placeName(a[1]).localeCompare(placeName(b[1])));
    return scored.map((s) => s[1]);
  }
  function renderSearch() {
    const q = el.searchInput.value;
    el.searchClear.hidden = !q;
    const all = searchFor(q);
    state.search.results = all.slice(0, SEARCH_MAX);
    state.search.active = -1;
    el.searchInput.removeAttribute("aria-activedescendant");
    if (norm(q).length < 2) { closeSearch(); return; }
    el.searchResults.innerHTML = state.search.results.map((p, i) => placeRowHtml(p, i, "li")).join("");
    el.searchNote.textContent = !all.length ? t("searchNone")
      : all.length > SEARCH_MAX ? t("searchMore", { count: SEARCH_MAX }) : t("searchResults", { count: all.length });
    $("search-live").textContent = el.searchNote.textContent;   // read out by screen readers
    el.searchPopup.hidden = false;
    el.searchInput.setAttribute("aria-expanded", "true");
  }
  function closeSearch() {
    $("search-live").textContent = "";
    el.searchPopup.hidden = true;
    el.searchInput.setAttribute("aria-expanded", "false");
    el.searchInput.removeAttribute("aria-activedescendant");
  }
  function setActive(i) {
    const items = el.searchResults.querySelectorAll("[role=option]");
    if (!items.length) return;
    state.search.active = (i + items.length) % items.length;
    items.forEach((it, j) => it.setAttribute("aria-selected", String(j === state.search.active)));
    const cur = items[state.search.active];
    el.searchInput.setAttribute("aria-activedescendant", cur.id);
    cur.scrollIntoView({ block: "nearest" });
  }
  function chooseResult(i) {
    const p = state.search.results[i];
    if (!p) return;
    closeSearch();
    openPlace(p, { opener: el.searchInput, ignoreFilters: true });
  }
  let searchTimer;
  el.searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 120); });
  el.searchInput.addEventListener("keydown", (e) => {
    const open = !el.searchPopup.hidden;
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) renderSearch(); setActive(state.search.active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (open) setActive(state.search.active - 1); }
    else if (e.key === "Enter") { if (open) { e.preventDefault(); chooseResult(Math.max(0, state.search.active)); } }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); closeSearch(); } else if (el.searchInput.value) { el.searchInput.value = ""; renderSearch(); } }
  });
  el.searchResults.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input
  el.searchResults.addEventListener("click", (e) => {
    const row = e.target.closest("[role=option]");
    if (row) chooseResult([...el.searchResults.children].indexOf(row));
  });
  el.searchClear.addEventListener("click", () => { el.searchInput.value = ""; renderSearch(); el.searchInput.focus(); });
  document.addEventListener("click", (e) => { if (!e.target.closest("#search")) closeSearch(); });

  /* ---------- place panel ---------- */
  function yesNo(v) {
    if (v === true) return { cls: "yes", icon: "i-check", text: t("yes") };
    if (v === false) return { cls: "no", icon: "i-x", text: t("no") };
    return { cls: "unknown", icon: "i-question", text: t("unknown") };
  }
  function factRow(label, info) {
    return `<div class="fact fact--${info.cls}"><dt>${esc(label)}</dt><dd>${svgUse(info.icon, "fact__icon")}<span>${esc(info.text)}</span></dd></div>`;
  }
  function osmUrl(id) {
    const type = { n: "node", w: "way", r: "relation" }[id[0]];
    return { view: `https://www.openstreetmap.org/${type}/${id.slice(1)}`, edit: `https://www.openstreetmap.org/edit?${type}=${id.slice(1)}` };
  }
  function ext(href, text, cls = "link-btn") {
    return `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}<span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>`;
  }
  // "Report a change": the volunteer form, pre-filled with this place's name, reference and map link.
  // The reference (v:id for verified places, o:n123 for OSM ones) lets tools/import_responses.py match it.
  const reportUrl = (p) => SITE.reportUrl({ name: placeName(p), ref: p.key, lat: p.lat, lng: p.lng });

  function panelHtml(p) {
    const verified = p.source === "verified";
    const parts = [];
    parts.push(`<p class="status-pill status-pill--${p.status}">${statusSvg(p.status, 24)}<span>${esc(t("status_" + p.status))}</span></p>`);
    parts.push(`<p class="panel__cat">${esc(t("cat_" + p.category))}</p>`);
    if (verified) {
      parts.push(`<p class="badge-verified">${esc(t("verifiedBadge"))}</p>`);
      const entr = p.entrance === "steps" ? { cls: "no", icon: "i-x" } : p.entrance ? { cls: "yes", icon: "i-check" } : { cls: "unknown", icon: "i-question" };
      entr.text = p.entrance ? t("entrance_" + p.entrance) : t("unknown");
      const measure = (label, v) => v == null ? "" :
        `<div class="fact fact--measure"><dt>${esc(label)}</dt><dd><span>${esc(t("cm", { n: v }))}</span></dd></div>`;
      parts.push(`<dl class="facts">${factRow(t("entrance"), entr)}${measure(t("stepHeight"), p.stepHeightCm)}${measure(t("doorWidth"), p.doorWidthCm)}` +
        `${factRow(t("elevator"), yesNo(p.elevator))}${factRow(t("accessibleToilet"), yesNo(p.toilet))}</dl>`);
      const notes = pick(p.notes);
      if (notes) parts.push(`<h3 class="panel__h3">${esc(t("notes"))}</h3><p class="panel__notes">${esc(notes)}</p>`);
      if (p.photos.length) {
        parts.push(`<h3 class="panel__h3">${esc(t("photos"))}</h3><ul class="photos">` +
          p.photos.map((src, i) => `<li><img src="${esc(src)}" alt="${esc(t("photoAlt", { n: i + 1, name: placeName(p) }))}" loading="lazy" decoding="async" width="400" height="300"></li>`).join("") +
          `</ul>`);
      }
      if (p.verifiedBy || p.verifiedDate) parts.push(`<p class="panel__verified-on">${esc(t("verifiedOn", { by: p.verifiedBy || "—", date: formatDate(p.verifiedDate) }))}</p>`);
    } else {
      const o = p.osm;
      const w = { yes: { cls: "yes", icon: "i-check" }, limited: { cls: "partial", icon: "i-minus" }, no: { cls: "no", icon: "i-x" } }[o.w] || { cls: "unknown", icon: "i-question" };
      w.text = t("osm_" + o.w);
      parts.push(`<dl class="facts">${factRow(t("osmWheelchair"), w)}${o.t ? factRow(t("osmToilet"), yesNo(p.toilet)) : ""}</dl>`);
      const d = I18N.lang === "ka" ? (o.dka || o.d) : (o.d || o.dka);
      if (d) parts.push(`<h3 class="panel__h3">${esc(t("osmDescription"))}</h3><p class="panel__notes">${esc(d)}</p>`);
      const u = osmUrl(o.id);
      parts.push(`<p class="panel__source">${esc(t("osmSource"))}</p>`);
      parts.push(`<p class="panel__links">${ext(u.view, t("viewOnOsm"), "text-link")}<br>${ext(u.edit, t("editOnOsm"), "text-link")}</p>`);
    }
    const g = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
    const osmDir = `https://www.openstreetmap.org/directions?route=%3B${p.lat}%2C${p.lng}#map=18/${p.lat}/${p.lng}`;
    parts.push(`<h3 class="panel__h3">${svgUse("i-route", "h3-icon")}${esc(t("directions"))}</h3><p class="panel__dir">${ext(g, t("directionsGoogle"))}${ext(osmDir, t("directionsOsm"))}</p>`);
    const r = reportUrl(p);
    if (r) {
      parts.push(`<p class="panel__report"><a class="btn btn--report-change" href="${esc(r)}" target="_blank" rel="noopener">` +
        `${svgUse("i-edit", "btn__svg")}<span>${esc(t("reportChange"))}</span><span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>` +
        `<span class="panel__report-note">${esc(t("reportChangeNote"))}</span></p>`);
    }
    return parts.join("");
  }

  /** Centre the place in the part of the map the panel does not cover (above it on phones, left of it on wide screens). */
  function centreOnPlace(p) {
    const zoom = Math.max(map.getZoom(), 18);   // 18 = clustering off, so the place's own marker shows
    const size = map.getSize();
    const wide = window.matchMedia("(min-width: 768px)").matches;
    const shift = wide ? L.point((el.panel.offsetWidth + 12) / 2, 0) : L.point(0, Math.min(el.panel.offsetHeight, size.y * 0.62) / 2);
    const target = map.unproject(map.project([p.lat, p.lng], zoom).add(shift), zoom);
    map.setView(target, zoom, { animate: !reducedMotion.matches });
  }

  /** Ring around the open place's marker (kept through re-renders via the marker's icon options). */
  function markSelected(on) {
    const p = state.current;
    if (!p) return;
    const m = markerFor(p);
    const icon = m.options.icon;
    icon.options.className = icon.options.className.replace(/ is-selected/g, "") + (on ? " is-selected" : "");
    m.setIcon(icon);
  }

  function setPanelTitle(p) {
    const name = placeName(p);
    el.panelTitle.textContent = name;
    if (I18N.langAttr(name)) el.panelTitle.lang = I18N.lang === "ka" ? "en" : "ka";
    else el.panelTitle.removeAttribute("lang");
  }
  function openPlace(p, { opener = null, pan = true, ignoreFilters = false } = {}) {
    if (!p) return;
    markSelected(false);
    state.current = p;
    markSelected(true);
    state.opener = opener || document.activeElement;
    setPanelTitle(p);
    el.panelBody.innerHTML = panelHtml(p);
    el.panel.hidden = false;
    el.panel.scrollTop = 0;
    document.body.classList.add("panel-open");
    if (pan && state.view === "map") {
      if (ignoreFilters && !state.visible.includes(p)) {
        // A search result hidden by the filters: show it anyway, on its own.
        (p.source === "verified" ? verifiedLayer : cluster).addLayer(markerFor(p));
      }
      centreOnPlace(p);
    }
    el.panelTitle.setAttribute("tabindex", "-1");
    el.panelTitle.focus({ preventScroll: true });
    trackEvent("place/" + p.key, placeName(p));
  }
  function closePanel() {
    if (el.panel.hidden) return;
    el.panel.hidden = true;
    document.body.classList.remove("panel-open");
    const back = state.opener;
    const p = state.current;
    markSelected(false);
    state.current = null;
    state.opener = null;
    // Return focus where the user came from; a marker's element is replaced on re-draw, so look it up again.
    const markerEl = p && markerCache.has(p.key) ? markerCache.get(p.key).getElement() : null;
    if (back && document.contains(back) && back.offsetParent !== null) back.focus();
    else if (markerEl && document.contains(markerEl)) markerEl.focus();
    else el.map.focus();
  }
  el.panelClose.addEventListener("click", closePanel);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const inside = (sel) => e.target instanceof Element && e.target.closest(sel);
    if (!el.panel.hidden && !inside("#search")) { closePanel(); return; }
    if (inside("#site-menu, #menu-toggle")) return;   // the header menu handles its own Escape
    DROPDOWNS.forEach(([btn, section]) => {
      if (!section.hidden) { togglePanelSection(btn, section, false); btn.focus(); }
    });
  });

  /* ---------- data ---------- */
  async function loadVerified() {
    try {
      const res = await fetch("data/places.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(res.status);
      const raw = await res.json();
      state.verified = raw.filter((p) => p && p.id && typeof p.lat === "number" && typeof p.lng === "number").map(fromVerified);
    } catch (e) {
      console.error("places.json:", e);
      state.verifiedError = true;
    }
  }
  async function loadOsm(force = false) {
    state.osmInfo = "loading";
    state.osmError = false;
    updateStatus();
    // Show older data straight away if live data has to come from Overpass (slow); replaced when it arrives.
    let shownEarly = false;
    const early = OSM.quick().then((r) => {
      if (r && state.osmInfo === "loading" && !state.osm.length) {
        state.osm = r.places.map(fromOsm);
        shownEarly = true;
        merge();
        render();
      }
    });
    try {
      const r = await OSM.load({ force });
      state.osm = r.places.map(fromOsm);
      state.osmInfo = r;
    } catch (e) {
      console.warn("Overpass:", e);
      state.osm = [];
      state.osmInfo = null;
      state.osmError = true;
    }
    await early;
    if (shownEarly) markerCache.clear();   // fresh data: rebuild markers
    merge();
    render();
  }
  el.retry.addEventListener("click", () => loadOsm(true));
  window.addEventListener("offline", updateStatus);
  window.addEventListener("online", () => {
    if (state.osmError || (state.osmInfo && state.osmInfo.stale)) loadOsm(); else updateStatus();
  });

  /* ---------- volunteer call-to-action (stays hidden once closed) ---------- */
  const cta = $("cta");
  const CTA_KEY = "at-cta-closed";
  try { cta.hidden = localStorage.getItem(CTA_KEY) === "1"; } catch (_) {}
  $("cta-close").addEventListener("click", () => {
    cta.hidden = true;
    try { localStorage.setItem(CTA_KEY, "1"); } catch (_) {}
    map.invalidateSize();
    $("main").focus();
  });
  // The map's box also changes when the header wraps, the phone turns or text is enlarged.
  if ("ResizeObserver" in window) new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(el.map);

  /* ---------- language ---------- */
  function applyLang() {
    labelViewToggle();
    renderCategoryOptions();
    renderLegend();
    renderStats();
    labelControls();
    markerCache.clear();
    render();
    if (state.current) {
      setPanelTitle(state.current);
      el.panelBody.innerHTML = panelHtml(state.current);
    }
    if (!el.searchPopup.hidden) renderSearch();
  }
  I18N.onChange(applyLang);

  /* ---------- start ---------- */
  I18N.apply();
  SITE.initHeader();
  labelViewToggle();
  renderCategoryOptions();
  renderLegend();
  labelControls();
  (async () => {
    await loadVerified();
    renderStats();
    merge();
    render();          // verified places show at once
    loadOsm();         // OSM data follows (from cache, or Overpass)
  })();
})();
