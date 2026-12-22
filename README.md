# ხელმისაწვდომი თბილისი · Accessible Tbilisi

A free map of wheelchair-accessible places in Tbilisi: step-free entrances, ramps, elevators and accessible toilets.
Plain HTML, CSS and JavaScript: no build step, no backend, $0 to run on GitHub Pages.
The site is bilingual: Georgian (default) and English.

Live site: https://kinovations.github.io/accessible-tbilisi/

The site launched with OpenStreetMap data only: `data/places.json` starts as an empty list `[]`, and volunteers add
verified places over time. While it is empty, the stats, the "verified only" and "Has elevator" filters and the metro
page invite people to be the first instead of showing zeros.

## Run it locally

```
python -m http.server 8010
```
Then open http://localhost:8010. (Opening `index.html` directly from disk won't work: browsers block `fetch()` of the data files there.)

## Where the data comes from

| Source | File / service | Shown as |
|---|---|---|
| Our volunteers | `data/places.json` | marker with a blue ✓ badge, never grouped into clusters, "✓ Verified by volunteers" in the panel |
| OpenStreetMap | Overpass API, live (`js/osm.js`) | normal markers, grouped into numbered clusters when zoomed out |
| OpenStreetMap, saved copy | `data/osm-snapshot.json` | used only when Overpass is unreachable (see below) |

**Verified places win:** if a verified place is within 40 m of an OSM place with a matching name,
or names it in `"osmId"` (e.g. `"n123456"`, `"w123"`), the OSM copy is hidden.

## Volunteer reports: from the form to the map

1. Volunteers follow the **Volunteer checklist** (`checklist.html`, prints on one A4 page) and fill in the
   Google Form ("Report a place" in the header, or "Report a change" in a place panel, which pre-fills the
   place's name, reference and location). No sign-in, no e-mail collected; consent to CC BY-SA 4.0 is required.
   - To edit the form, open it from https://docs.google.com/forms while signed in to the owner account.
   - Responses go to the linked Google Sheet; you get an e-mail for each new response.
   - The form was built by `tools/create_volunteer_form.gs` (Apps Script). If you edit the form, keep the
     "ქართული / English" wording: the importer reads the English part of each question and answer.
2. In the Sheet: File → Download → CSV. Then check it (nothing is written):
   ```
   python tools/import_responses.py responses.csv
   ```
   Every row is validated (consent, coordinates inside Tbilisi, entrance type, cm ranges, yes/no/not checked,
   photo links, name, date). Rows with an ERROR are never imported. Short `maps.app.goo.gl` links need
   `--resolve-links`; an address alone needs you to add coordinates in the Sheet.
3. Write the good rows: `python tools/import_responses.py responses.csv --apply`.
   New places are added; a report about an existing place shows a field-by-field diff and is applied only if you
   type `y` (run it in a terminal). A backup `data/places.json.bak` is written first. The private contact
   answer is never copied. Photos on Google Drive often won't display on other sites: download them into
   `photos/` (~1200 px, under ~300 KB) and use those paths.
4. Check the result locally, then commit.

### Adding a verified place by hand

Add an object to `data/places.json`:

```json
{
  "id": "rustaveli-metro",
  "name": { "ka": "…", "en": "…" },
  "category": "metro",
  "lat": 41.7, "lng": 44.79,
  "entrance": "step-free",
  "stepHeightCm": 0,
  "doorWidthCm": 90,
  "elevator": true,
  "accessibleToilet": null,
  "notes": { "ka": "…", "en": "…" },
  "photos": ["photos/rustaveli-1.jpg"],
  "verifiedBy": "Volunteer name or initials",
  "verifiedDate": "2027-01-15",
  "osmId": "n123456"
}
```

- `category`: metro, cafe, school, government, hospital, shop, park, other
- `entrance`: `"step-free"`, `"ramp"`, `"steps"`, or `null` if not checked
- `elevator` / `accessibleToilet`: `true`, `false`, or `null` (unknown or not applicable)
- `stepHeightCm` / `doorWidthCm`: measured numbers in cm, or leave them out
- `osmId` is optional: n = node, w = way, r = relation; the number is in the OSM URL
- Keep photos under ~300 KB (resize to ~1200 px wide)

**How the colour/status is worked out** (`statusOfVerified` in `js/site.js`):

| Status | Rule |
|---|---|
| Fully accessible (green circle ✓) | entrance step-free or ramp **and** accessible toilet **and** elevator not known to be missing |
| Partly accessible (yellow diamond –) | entrance step-free or ramp, but no accessible toilet / no elevator / toilet unknown |
| Not accessible (red square ✕) | entrance has steps without a ramp |
| Unknown (grey triangle ?) | entrance not checked |

For OSM places: `wheelchair=yes` is fully accessible, `limited` is partly accessible, and `no` is not accessible.

## OpenStreetMap / Overpass

- The site sends one query for the whole city to Overpass, then caches the answer in the visitor's browser for 24 h (`osmCacheHours` in `js/config.js`).
- While Overpass is answering (it can take 30+ s), the site already shows the visitor's older cache or the shipped snapshot, then swaps in the fresh data.
- If every Overpass server fails, the site keeps the older data, shows a "Try again" button, and won't ask again for 15 minutes.
- **Snapshots** (`data/osm-snapshot.json` for the map, `data/metro-snapshot.json` for the metro page) are refreshed by
  `python tools/update_osm_snapshot.py`, which rewrites a file only when the data really changed. Once the site is
  on GitHub, `.github/workflows/update-osm-snapshot.yml` runs it every Monday and commits only real changes
  (free; pause it under Actions → the workflow → Disable).
- Credit: the map attribution, the About page and each OSM place panel all say "© OpenStreetMap contributors" (ODbL). Each OSM place links to its page on OpenStreetMap and to the editor, so people can fix wrong data at the source.

## Metro page

`metro.html` lists every station tagged `station=subway` in OpenStreetMap, grouped by line (from the OSM route
relations), with its status: from a volunteer check if there is one, otherwise from OSM's
`wheelchair` tag, otherwise "Unknown". Each station shows "Not yet checked by volunteers" until one exists, and
links straight to the pre-filled form.

## Stats

The home screen's stats line (e.g. "Verified: 5 · Volunteers: 1") opens a breakdown by category and by status. It is
calculated in the browser from `data/places.json`; volunteers are counted by unique `verifiedBy` name.

## Settings: `js/config.js`

| Setting | What it does |
|---|---|
| `reportFormUrl` | The volunteer form's pre-filled link with the answers `PLACE_NAME`, `PLACE_REF`, `PLACE_LOCATION`. Already set. Empty = all report buttons hidden. |
| `goatcounterCode` | GoatCounter site code. Empty = no stats script is loaded at all. |
| `osmCacheHours` | How long the OSM data is kept in the browser (default 24). |

## Text and translations

All visible text is in the `TRANSLATIONS` object in `js/i18n.js` (`ka` and `en`). HTML elements use
`data-i18n="key"`, `data-i18n-aria` and `data-i18n-placeholder`. The chosen language is remembered in `localStorage`; `?lang=en` or `?lang=ka` in the address picks one for a shared link. `data-i18n-html` is only for our own fixed strings with bold/italic.

## Accessibility of the site itself

- Status is shown by **colour + shape + symbol + text**, never colour alone.
- Text contrast is at least 4.5:1, icons and borders at least 3:1, focus outlines are 3 px.
- Tap targets are at least 44 px. (Map markers can overlap when zoomed out; the List view shows the same places.)
- On the map only markers in view are Tab stops; Enter or Space opens a place or a group.
- Works at 200% zoom and down to 320 px wide. Checked with axe-core (WCAG 2.2 AA rules), in both languages.
- **List view** (the "List" button) shows the places in the current map area as a plain list of buttons, for screen-reader and keyboard users.
- Search is an ARIA combobox: use the arrow keys, Enter and Escape. Latin letters find Georgian names ("rustaveli" → "რუსთაველი").
- The place panel moves focus to its title. Escape or the ✕ button closes it and returns focus to where you were.
- With `prefers-reduced-motion`, all map animations are turned off.
- Leaflet markers and clusters are keyboard-focusable and have text labels.

## Offline use, sharing and icons

- `sw.js` (same approach as Old Tbilisi) saves the pages, the data snapshots, Leaflet and the map tiles a visitor has
  actually viewed. Bump `VERSION` in it when you add, rename or remove files in its `APP_SHELL` list. Both sites share the
  kinovations.github.io origin, so cache names here start with `at-` and only those are ever deleted.
- `og-image.png` is the link preview; its source is `tools/share-card.html`.
- `404.html` links back to the map.

## Publishing

GitHub Pages serves the `main` branch, `/ (root)`, of https://github.com/kinovations/accessible-tbilisi.
Commit and push to `main`, and the site updates in a minute or two. Pull first (`git pull`): the weekly
snapshot workflow also commits to `main`.

## Files

```
index.html            map page (with stats)
metro.html            metro station accessibility
checklist.html        volunteer checklist (prints on one A4 page)
about.html            why / how data is collected / how to volunteer / privacy / credits
icons/sprite.svg      all icons
js/site.js            shared header, menu, status shapes, report-link builder
js/metro.js           metro page
css/style.css         all styles (mobile-first)
js/i18n.js            translations + language switching
js/config.js          settings you edit
js/osm.js             Overpass query, caching, snapshot fallback
js/app.js             map, markers, filters, search, list view, place panel
js/about.js           About page
js/sw-register.js     registers the offline service worker
sw.js                 offline support
404.html              page not found
js/analytics.js       GoatCounter loader (off until a code is set)
data/places.json      volunteer-verified places
data/osm-snapshot.json  saved copy of the OSM query (fallback)
data/metro-snapshot.json  saved copy of the metro query (fallback)
tools/update_osm_snapshot.py  refreshes both snapshots
tools/import_responses.py     form CSV -> places.json, with validation and diffs
tools/create_volunteer_form.gs  Apps Script that built the Google Form
.github/workflows/update-osm-snapshot.yml  weekly snapshot refresh (runs once published)
photos/               place photos
```
