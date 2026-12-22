/* About page: translations, the legend (same shapes as the map) and the volunteer form button. */
(() => {
  const { t } = I18N;
  const { esc, statusSvg } = SITE;

  function render() {
    I18N.apply();
    const rows = ["full", "partial", "none", "unknown"].map((s) =>
      `<li class="legend__item place-marker">${statusSvg(s, 32)}<span><strong>${esc(t("status_" + s))}</strong><br><span class="legend__desc">${esc(t("status" + s[0].toUpperCase() + s.slice(1) + "Desc"))}</span></span></li>`);
    rows.push(`<li class="legend__item"><span class="badge-verified" aria-hidden="true">✓</span><span><strong>${esc(t("legendVerified"))}</strong><br><span class="legend__desc">${esc(t("legendVerifiedDesc"))}</span></span></li>`);
    rows.push(`<li class="legend__item"><span class="legend__osm" aria-hidden="true">OSM</span><span><strong>${esc(t("legendOsm"))}</strong><br><span class="legend__desc">${esc(t("legendOsmDesc"))}</span></span></li>`);
    document.getElementById("legend-list").innerHTML = rows.join("");

    document.getElementById("cta-links").innerHTML = SITE.helpLinks();
    const url = SITE.reportUrl(null);
    document.getElementById("vol-form-wrap").innerHTML = url
      ? `<a class="link-btn" href="${esc(url)}" target="_blank" rel="noopener">${esc(t("about_volForm"))}<span class="visually-hidden"> ${esc(t("opensNewTab"))}</span></a>`
      : `<em>${esc(t("about_volFormSoon"))}</em>`;
  }
  I18N.onChange(render);
  render();
  SITE.initHeader();
})();
