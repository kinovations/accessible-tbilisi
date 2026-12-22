/*
 * Visitor stats with GoatCounter (no cookies, no personal data).
 * Set goatcounterCode in js/config.js; while it is empty nothing is loaded.
 * GoatCounter ignores visits from localhost, so local testing is never counted.
 */
(function () {
  const code = (window.AT_CONFIG && window.AT_CONFIG.goatcounterCode) || "";
  if (!code) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://gc.zgo.at/count.js";
  s.dataset.goatcounter = `https://${code}.goatcounter.com/count`;
  document.head.append(s);
})();

/** Count a custom event. Safe to call when stats are off, blocked or offline. */
function trackEvent(path, title) {
  try {
    if (window.goatcounter && typeof window.goatcounter.count === "function") {
      window.goatcounter.count({ path, title, event: true });
    }
  } catch (_) { /* never let stats break the site */ }
}
