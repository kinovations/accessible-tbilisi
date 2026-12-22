"""
Turn volunteer form responses into data/places.json entries.

1. In the responses Google Sheet: File > Download > Comma-separated values (.csv).
2. Check it (nothing is written):
       python tools/import_responses.py path/to/responses.csv
3. Write the good ones:
       python tools/import_responses.py path/to/responses.csv --apply

What it does
- Every row is validated: consent, name, category, coordinates inside Tbilisi, entrance type, step height
  and door width ranges, yes/no/not-checked answers, photo links, volunteer name and date.
  Problems are listed per row. A row with an ERROR is never imported; WARNINGs are imported but shown.
- New places are added. A row that matches an existing place (by the "Place reference" the site fills in,
  by OSM id, or by the same id) is an UPDATE: you always see a field-by-field diff first, and each update
  is applied only if you type "y". Without a terminal (e.g. piped input) updates are skipped.
- The private contact answer is never copied into places.json.
- A backup data/places.json.bak is written before any change.

Options
  --places FILE        places.json to update (default: data/places.json)
  --resolve-links      follow short Google Maps links (maps.app.goo.gl) to read their coordinates
                       (makes one web request per short link; off by default)
"""
import argparse
import csv
import datetime as dt
import json
import pathlib
import re
import shutil
import sys
import unicodedata
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
BBOX = (41.62, 44.66, 41.84, 44.98)  # south, west, north, east (same as js/osm.js)

# Column -> words that identify it in the form's (bilingual) question titles. Matched case-insensitively.
COLUMNS = {
    "timestamp": ["timestamp", "დროის ნიშნული", "დრო"],
    "name": ["place name"],
    "ref": ["place reference"],
    "category": ["category"],
    "location": ["location"],
    "entrance": ["entrance"],
    "step": ["step height"],
    "door": ["door width"],
    "elevator": ["elevator"],
    "toilet": ["accessible toilet"],
    "notes": ["notes"],
    "photos": ["photo links"],
    "volunteer": ["name to credit"],
    "contact": ["contact"],
    "consent": ["consent", "თანხმობა", "i checked this place myself"],
    "date": ["date you checked"],
}
REQUIRED_COLUMNS = ["name", "category", "location", "entrance", "consent"]

CATEGORY_WORDS = [  # (English word in the answer, category)
    ("metro", "metro"), ("café", "cafe"), ("cafe", "cafe"), ("restaurant", "cafe"), ("school", "school"),
    ("university", "school"), ("government", "government"), ("health", "hospital"), ("hospital", "hospital"),
    ("shop", "shop"), ("park", "park"), ("other", "other"),
]
# "Steps, no ramp" contains "ramp", so "steps" must be tested before "ramp".
ENTRANCE_WORDS = [("step-free", "step-free"), ("steps", "steps"), ("ramp", "ramp")]
GE_LAT = dict(zip("აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ",
                  ["a", "b", "g", "d", "e", "v", "z", "t", "i", "k", "l", "m", "n", "o", "p", "zh", "r", "s", "t", "u",
                   "p", "k", "gh", "q", "sh", "ch", "ts", "dz", "ts", "ch", "kh", "j", "h"]))
FIELD_ORDER = ["id", "name", "category", "lat", "lng", "osmId", "entrance", "stepHeightCm", "doorWidthCm", "elevator",
               "accessibleToilet", "notes", "photos", "verifiedBy", "verifiedDate"]


# ---------- small helpers ----------
def has_georgian(s):
    return bool(re.search(r"[\u10A0-\u10FF]", s or ""))


def bilingual(text):
    """Free text from a volunteer goes into the language it is written in; the site falls back to the other."""
    text = (text or "").strip()
    if not text:
        return None
    return {"ka": text} if has_georgian(text) else {"en": text}


def slugify(text):
    text = "".join(GE_LAT.get(c, c) for c in (text or "").lower())
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:50] or "place"


def find_columns(header):
    cols, low = {}, [h.lower() for h in header]
    for key, words in COLUMNS.items():
        for i, h in enumerate(low):
            if any(w in h for w in words) and i not in cols.values():
                cols[key] = i
                break
    return cols


def parse_number(text, lo, hi, label, problems):
    text = (text or "").strip()
    if not text:
        return None
    m = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*(cm|სმ)?\s*", text, re.I)
    if not m:
        problems.append(("ERROR", f"{label}: '{text}' is not a number in cm"))
        return None
    value = float(m.group(1).replace(",", "."))
    if not lo <= value <= hi:
        problems.append(("ERROR", f"{label}: {value} cm is outside the plausible range {lo}-{hi} cm"))
        return None
    return int(value) if value.is_integer() else value


def parse_yes_no(text, label, problems):
    t = (text or "").strip().lower()
    if not t or "not checked" in t or "არ შემიმოწმ" in t:
        return None
    if re.search(r"\byes\b", t) or t.startswith("კი"):
        return True
    if re.search(r"\bno\b", t) or t.startswith("არა"):
        return False
    problems.append(("ERROR", f"{label}: unexpected answer '{text}'"))
    return None


COORD_PATTERNS = [
    r"@(-?\d+\.\d+),(-?\d+\.\d+)",                       # google.com/maps/@41.7,44.8,17z
    r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)",                   # google.com/maps/place/...!3d41.7!4d44.8
    r"[?&](?:q|query|destination|ll)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)",
    r"[?&]mlat=(-?\d+\.\d+)&mlon=(-?\d+\.\d+)",          # openstreetmap.org/?mlat=..&mlon=..
    r"#map=\d+/(-?\d+\.\d+)/(-?\d+\.\d+)",               # openstreetmap.org/#map=18/41.7/44.8
    r"^\s*(-?\d{2}\.\d+)\s*[,;\s]\s*(-?\d{2}\.\d+)\s*$",  # plain "41.7151, 44.8271"
]


def coords_from_text(text):
    for pat in COORD_PATTERNS:
        m = re.search(pat, text)
        if m:
            return float(m.group(1)), float(m.group(2))
    return None


def resolve_short_link(url):
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": "accessible-tbilisi-import/1.0"})
    with urllib.request.urlopen(req, timeout=20) as res:  # follows redirects
        return res.geturl()


def parse_location(text, problems, resolve):
    text = (text or "").strip()
    if not text:
        problems.append(("ERROR", "location is empty"))
        return None
    found = coords_from_text(urllib.parse.unquote(text))
    if not found and re.match(r"https?://(maps\.app\.goo\.gl|goo\.gl/maps)/", text):
        if resolve:
            try:
                found = coords_from_text(urllib.parse.unquote(resolve_short_link(text)))
            except Exception as e:  # noqa: BLE001
                problems.append(("ERROR", f"location: couldn't open short link ({e})"))
                return None
        else:
            problems.append(("ERROR", "location is a short Google Maps link: run again with --resolve-links, "
                                      "or replace it with coordinates"))
            return None
    if not found:
        problems.append(("ERROR", f"location has no coordinates ('{text[:60]}'): look it up and put "
                                  "'lat, lng' or a full Google Maps link in the sheet"))
        return None
    lat, lng = found
    s, w, n, e = BBOX
    if not (s <= lat <= n and w <= lng <= e):
        problems.append(("ERROR", f"location {lat}, {lng} is outside Tbilisi"))
        return None
    return round(lat, 6), round(lng, 6)


def parse_photos(text, problems):
    out = []
    for url in re.split(r"[\s,]+", (text or "").strip()):
        if not url:
            continue
        if not re.match(r"https?://", url):
            problems.append(("WARNING", f"photo '{url[:50]}' is not a link, skipped"))
            continue
        host = urllib.parse.urlparse(url).netloc.lower()
        if "dropbox.com" in host:
            url = re.sub(r"([?&])dl=0", r"\1raw=1", url)
            if "raw=1" not in url:
                url += ("&" if "?" in url else "?") + "raw=1"
        elif "drive.google.com" in host:
            m = re.search(r"/d/([\w-]{10,})|[?&]id=([\w-]{10,})", url)
            if m:
                url = f"https://drive.google.com/uc?export=view&id={m.group(1) or m.group(2)}"
            problems.append(("WARNING", "Google Drive photo: Drive often blocks showing images on other sites. "
                                        "Best: download it into photos/ (small, ~1200 px) and use that path."))
        else:
            problems.append(("WARNING", f"photo from {host}: check it opens without signing in"))
        out.append(url)
    return out


def parse_date(text):
    text = (text or "").strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%d.%m.%Y", "%m/%d/%Y %H:%M:%S", "%d.%m.%Y %H:%M:%S",
                "%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M:%S"):
        try:
            return dt.datetime.strptime(text, fmt).date()
        except ValueError:
            pass
    return None


def pick_option(text, words):
    t = (text or "").lower()
    for word, value in words:
        if word in t:
            return value
    return None


# ---------- one response row -> entry ----------
def row_to_entry(row, cols, resolve):
    problems = []
    get = lambda k: row[cols[k]].strip() if k in cols and cols[k] < len(row) else ""  # noqa: E731

    if not get("consent"):
        problems.append(("ERROR", "consent box not ticked: cannot publish"))
    name = get("name")
    if not name:
        problems.append(("ERROR", "place name is empty"))
    elif len(name) > 120:
        problems.append(("ERROR", "place name is longer than 120 characters"))
    category = pick_option(get("category"), CATEGORY_WORDS)
    if not category:
        problems.append(("ERROR", f"unknown category '{get('category')}'"))
    loc = parse_location(get("location"), problems, resolve)
    entrance = pick_option(get("entrance"), ENTRANCE_WORDS)
    if not entrance:
        problems.append(("ERROR", f"unknown entrance type '{get('entrance')}'"))
    step = parse_number(get("step"), 0, 100, "step height", problems)
    door = parse_number(get("door"), 30, 400, "door width", problems)
    if entrance == "step-free" and step is not None and step > 1.3:
        problems.append(("WARNING", f"entrance says step-free but the step is {step} cm (checklist: max 1.3 cm)"))
    if entrance == "steps" and step == 0:
        problems.append(("WARNING", "entrance says steps but the step height is 0 cm"))
    if door is not None and door < 81.5:
        problems.append(("WARNING", f"door is {door} cm, narrower than 81.5 cm (published as measured)"))
    elevator = parse_yes_no(get("elevator"), "elevator", problems)
    toilet = parse_yes_no(get("toilet"), "accessible toilet", problems)
    volunteer = get("volunteer")
    if not volunteer:
        problems.append(("ERROR", "volunteer name to credit is empty"))
    elif len(volunteer) > 80:
        problems.append(("ERROR", "volunteer name is longer than 80 characters"))
    when = parse_date(get("date")) or parse_date(get("timestamp"))
    if not when:
        problems.append(("ERROR", f"no valid date (date '{get('date')}', timestamp '{get('timestamp')}')"))
    elif when > dt.date.today():
        problems.append(("ERROR", f"date {when} is in the future"))
    notes = get("notes")
    if len(notes) > 2000:
        problems.append(("WARNING", "notes are longer than 2000 characters, cut"))
        notes = notes[:2000]
    photos = parse_photos(get("photos"), problems)

    entry = {
        "name": {"ka": name, "en": name} if name else None,
        "category": category,
        "lat": loc[0] if loc else None, "lng": loc[1] if loc else None,
        "entrance": entrance, "stepHeightCm": step, "doorWidthCm": door,
        "elevator": elevator, "accessibleToilet": toilet,
        "notes": bilingual(notes), "photos": photos,
        "verifiedBy": volunteer, "verifiedDate": when.isoformat() if when else None,
    }
    entry = {k: v for k, v in entry.items() if v is not None and v != []}
    return entry, problems, get("ref"), bool(get("contact")), when


def match_existing(places, ref, entry):
    """Index of an existing place this response is about, or None."""
    if ref.startswith("v:"):
        for i, p in enumerate(places):
            if p.get("id") == ref[2:]:
                return i
    if ref.startswith("o:"):
        for i, p in enumerate(places):
            if p.get("osmId") == ref[2:]:
                return i
    return None


def diff(old, new):
    lines = []
    for k in FIELD_ORDER:
        if k in new and old.get(k) != new[k]:
            lines.append(f"    {k}: {json.dumps(old.get(k), ensure_ascii=False)}\n"
                         f"      -> {json.dumps(new[k], ensure_ascii=False)}")
    return lines


def ordered(entry):
    return {k: entry[k] for k in FIELD_ORDER if k in entry} | {k: v for k, v in entry.items() if k not in FIELD_ORDER}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv")
    ap.add_argument("--places", default=str(ROOT / "data" / "places.json"))
    ap.add_argument("--apply", action="store_true", help="write the changes (after asking about updates)")
    ap.add_argument("--resolve-links", action="store_true", help="follow short Google Maps links")
    args = ap.parse_args()

    places_path = pathlib.Path(args.places)
    places = json.loads(places_path.read_text(encoding="utf-8"))
    with open(args.csv, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    if not rows:
        sys.exit("The CSV file is empty.")
    cols = find_columns(rows[0])
    missing = [c for c in REQUIRED_COLUMNS if c not in cols]
    if missing:
        sys.exit(f"Can't find these columns in the CSV header: {', '.join(missing)}.\nHeader: {rows[0]}")

    # Parse every row; for the same place keep the most recent response.
    parsed, n_err = [], 0
    for line_no, row in enumerate(rows[1:], start=2):
        if not any(c.strip() for c in row):
            continue
        entry, problems, ref, has_contact, when = row_to_entry(row, cols, args.resolve_links)
        label = (entry.get("name") or {}).get("ka") or "(no name)"
        print(f"\nRow {line_no}: {label}")
        for level, msg in problems:
            print(f"  {level}: {msg}")
        if has_contact:
            print("  note: contact details given (private, not imported)")
        if any(level == "ERROR" for level, _ in problems):
            print("  -> NOT imported (fix the errors in the sheet and run again)")
            n_err += 1
            continue
        parsed.append((line_no, entry, ref, when))

    latest = {}
    for line_no, entry, ref, when in parsed:
        key = ref or f"{entry['name']['ka'].lower()}|{entry['lat']:.4f}|{entry['lng']:.4f}"
        if key in latest:
            print(f"\nRow {line_no} and row {latest[key][0]} describe the same place: using the more recent one.")
            if latest[key][3] and when and when < latest[key][3]:
                continue
        latest[key] = (line_no, entry, ref, when)

    new_entries, updates = [], []
    used_ids = {p.get("id") for p in places}
    for line_no, entry, ref, _ in latest.values():
        idx = match_existing(places, ref, entry)
        if idx is None:
            if ref.startswith("o:"):
                entry["osmId"] = ref[2:]
            base = slugify(entry["name"]["ka"])
            new_id, n = base, 2
            while new_id in used_ids:
                new_id, n = f"{base}-{n}", n + 1
            used_ids.add(new_id)
            entry["id"] = new_id
            new_entries.append((line_no, ordered(entry)))
        else:
            old = places[idx]
            merged = dict(old)
            if old.get("name"):  # keep the existing (bilingual) name; the form only has the volunteer's spelling
                entry.pop("name", None)
            merged.update(entry)
            changes = diff(old, merged)
            if changes:
                updates.append((line_no, idx, ordered(merged), changes))
            else:
                print(f"\nRow {line_no}: same as existing '{old.get('id')}', nothing to change.")

    print("\n" + "=" * 60)
    print(f"{len(new_entries)} new, {len(updates)} updates, {n_err} rows with errors (not imported).")
    for line_no, e in new_entries:
        print(f"\nNEW (row {line_no}): {e['id']}")
        print("  " + json.dumps(e, ensure_ascii=False))
    for line_no, idx, merged, changes in updates:
        print(f"\nUPDATE (row {line_no}) of existing '{places[idx].get('id')}':")
        print("\n".join(changes))

    if not args.apply:
        print("\nDry run: nothing written. Add --apply to write the new places (updates will be asked one by one).")
        return
    if not new_entries and not updates:
        print("\nNothing to write.")
        return

    accepted = []
    if updates:
        if not sys.stdin.isatty():
            print("\nNo terminal to ask about updates: all updates SKIPPED. Run it in a terminal to review them.")
        else:
            for line_no, idx, merged, changes in updates:
                print(f"\nUpdate '{places[idx].get('id')}' (row {line_no})?")
                print("\n".join(changes))
                if input("  Apply this change? [y/N] ").strip().lower() == "y":
                    accepted.append((idx, merged))
                else:
                    print("  skipped")

    if not new_entries and not accepted:
        print("\nNothing to write.")
        return
    shutil.copyfile(places_path, places_path.with_suffix(".json.bak"))
    for idx, merged in accepted:
        places[idx] = merged
    places.extend(e for _, e in new_entries)
    places_path.write_text(json.dumps(places, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nWrote {places_path}: {len(new_entries)} added, {len(accepted)} updated. Backup: {places_path.with_suffix('.json.bak').name}")
    print("Check the result on the local site before you commit it.")


if __name__ == "__main__":
    main()
