/*
 * Shared by every page: header menu, "Report a place" links, icons and status shapes.
 * Load after js/config.js and js/i18n.js.
 */
const SITE = (() => {
  const { t } = I18N;
  const CFG = window.AT_CONFIG || {};
  const SPRITE = "icons/sprite.svg";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (id, cls = "") =>
    `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${SPRITE}#${id}"/></svg>`;

  /* Status shapes: colour AND shape AND symbol, so status never depends on colour alone. */
  const SHAPES = {
    full: { path: '<circle cx="16" cy="16" r="13"/>', glyph: "i-check" },
    partial: { path: '<path d="M16 2.5 29.5 16 16 29.5 2.5 16Z"/>', glyph: "i-minus" },
    none: { path: '<rect x="3.5" y="3.5" width="25" height="25" rx="3"/>', glyph: "i-x" },
    unknown: { path: '<path d="M16 3 30 28H2Z"/>', glyph: "i-question", glyphY: 11 }
  };
  function statusSvg(status, size = 32) {
    const s = SHAPES[status] || SHAPES.unknown;
    return `<svg class="shape shape--${status}" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" focusable="false">` +
      `<g class="shape__bg">${s.path}</g>` +
      `<svg x="8" y="${s.glyphY || 8}" width="16" height="16" viewBox="0 0 24 24" class="shape__glyph"><use href="${SPRITE}#${s.glyph}"/></svg></svg>`;
  }

  /*
   * Report form links. AT_CONFIG.reportFormUrl is a Google Forms "pre-filled link" whose answers are the
   * placeholders PLACE_NAME, PLACE_REF and PLACE_LOCATION. For a place they are replaced with its details;
   * for the general "Report a place" button they are removed so the form opens empty.
   */
  const PLACEHOLDERS = ["PLACE_NAME", "PLACE_REF", "PLACE_LOCATION"];
  function reportUrl(place) {
    const base = String(CFG.reportFormUrl || "").trim();
    if (!base) return "";
    let url;
    try { url = new URL(base); } catch (_) { return ""; }
    const values = place ? {
      PLACE_NAME: place.name || "",
      PLACE_REF: place.ref || "",
      PLACE_LOCATION: place.lat != null ? `https://www.google.com/maps?q=${place.lat},${place.lng}` : ""
    } : {};
    for (const [k, v] of [...url.searchParams.entries()]) {
      if (!PLACEHOLDERS.includes(v)) continue;
      if (values[v]) url.searchParams.set(k, values[v]);
      else url.searchParams.delete(k);
    }
    if (![...url.searchParams.keys()].some((k) => k.startsWith("entry."))) url.searchParams.delete("usp");
    return url.toString();
  }

  /** "Report a place" + "How to check a place" links, used wherever we invite people to help. */
  function helpLinks() {
    const url = reportUrl(null);
    return `<p class="help-links">` +
      (url ? `<a class="link-btn" href="${esc(url)}" target="_blank" rel="noopener">${esc(t("reportPlace"))}<span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>` : "") +
      `<a class="link-btn link-btn--light" href="checklist.html">${esc(t("howToCheck"))}</a></p>`;
  }

  /* Header: menu toggle (phones), current page, report link. */
  function initHeader() {
    const toggle = document.getElementById("menu-toggle");
    const menu = document.getElementById("site-menu");
    if (toggle && menu) {
      const setOpen = (open) => {
        toggle.setAttribute("aria-expanded", String(open));
        menu.classList.toggle("is-open", open);
      };
      toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
      document.addEventListener("click", (e) => { if (!e.target.closest(".header-nav")) setOpen(false); });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") { setOpen(false); toggle.focus(); }
      });
      const here = location.pathname.split("/").pop() || "index.html";
      menu.querySelectorAll("a").forEach((a) => {
        const target = a.getAttribute("href").replace("./", "") || "index.html";
        if (target === here) a.setAttribute("aria-current", "page");
      });
    }
    const report = document.getElementById("report-link");
    if (report) {
      const url = reportUrl(null);
      report.hidden = !url;
      if (url) report.href = url;
    }
  }

  /** Status of a volunteer-verified place (data/places.json entry). See README "How the colour/status is worked out". */
  function statusOfVerified(p) {
    if (p.entrance === "steps") return "none";
    if (p.entrance !== "step-free" && p.entrance !== "ramp") return "unknown";
    // An elevator only counts against a place when it is known to be missing (null = not needed / not checked).
    return p.accessibleToilet === true && p.elevator !== false ? "full" : "partial";
  }
  const OSM_STATUS = { yes: "full", limited: "partial", no: "none" };

  return { esc, icon, statusSvg, reportUrl, helpLinks, initHeader, statusOfVerified, OSM_STATUS, SPRITE };
})();
