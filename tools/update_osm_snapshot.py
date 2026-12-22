"""
Save fresh copies of the OpenStreetMap data the site uses:

  data/osm-snapshot.json    places with a wheelchair tag (fallback for the map)
  data/metro-snapshot.json  metro stations, entrances and lines (fallback for metro.html)

The site normally asks Overpass itself and caches the answer for 24 h in each visitor's browser.
These snapshots are only used when Overpass is unreachable. A file is rewritten only when the OSM
data in it actually changed (the timestamp alone doesn't count), so a scheduled run that finds
nothing new makes no commit.

    python tools/update_osm_snapshot.py

Exit code: 0 = done (changed or not), 1 = Overpass failed for every attempt.
Data © OpenStreetMap contributors, ODbL.
"""
import argparse
import json
import re
import pathlib
import sys
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
BBOX = "41.62,44.66,41.84,44.98"  # keep in step with OSM.BBOX in js/osm.js and BBOX in js/metro.js
ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
             "https://overpass.private.coffee/api/interpreter"]

PLACES_QUERY = f'[out:json][timeout:90];nwr["wheelchair"~"^(yes|limited|no)$"]({BBOX});out center tags qt;'
# Keep in step with QUERY in js/metro.js.
METRO_QUERY = (
    f'[out:json][timeout:90];'
    f'(nwr["station"="subway"]({BBOX});node["railway"="subway_entrance"]({BBOX}););out center tags;'
    f'rel["route"="subway"]({BBOX})->.r;.r out body;node(r.r:"stop");out skel;'
)

PLACE_TAGS = {
    "name", "name:ka", "name:en", "wheelchair", "toilets:wheelchair",
    "wheelchair:description", "wheelchair:description:en", "wheelchair:description:ka",
    "amenity", "shop", "leisure", "office", "government", "healthcare",
    "station", "subway", "railway", "public_transport", "network", "operator",
}
METRO_TAGS = {
    "name", "name:ka", "name:en", "wheelchair", "wheelchair:description", "wheelchair:description:en",
    "wheelchair:description:ka", "station", "railway", "elevator", "ramp", "ramp:wheelchair",
    "colour", "ref", "route",
}


def fetch(query, deadline):
    """Ask the servers in turn, with growing pauses, until one answers or the time is up."""
    data = urllib.parse.urlencode({"data": query}).encode()
    attempt = 0
    while True:
        url = ENDPOINTS[attempt % len(ENDPOINTS)]
        print(f"  asking {url} ...")
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "accessible-tbilisi-snapshot/1.0"})
            with urllib.request.urlopen(req, timeout=120) as res:
                body = res.read().decode("utf-8", "replace")
            if not body.lstrip().startswith("{"):   # an overloaded server sends an error page with status 200
                text = " ".join(re.sub(r"<[^>]+>", " ", body).split())
                raise ValueError("error page: " + text[-200:])
            raw = json.loads(body)
            if not isinstance(raw.get("elements"), list) or not raw["elements"]:
                raise ValueError(raw.get("remark") or "no elements")
            return raw
        except Exception as e:  # noqa: BLE001 - report and try the next server
            print(f"    failed: {e}")
            attempt += 1
            # A quick round through all servers, then longer pauses.
            pause = 5 if attempt % len(ENDPOINTS) else min(120, 20 * attempt)
            if time.monotonic() + pause > deadline:
                raise RuntimeError(f"no OpenStreetMap server answered in time; last error: {e}") from e
            time.sleep(pause)


def slim(el, keep):
    out = {"type": el["type"], "id": el["id"]}
    if "lat" in el:
        out["lat"], out["lon"] = el["lat"], el["lon"]
    elif "center" in el:
        out["center"] = el["center"]
    if el.get("tags"):
        out["tags"] = {k: v for k, v in el["tags"].items() if k in keep}
    if el["type"] == "relation":
        out["members"] = [{"type": m["type"], "ref": m["ref"], "role": m["role"]} for m in el.get("members", [])
                          if m.get("role") == "stop"]
    return out


def save(path, raw, keep):
    elements = [slim(el, keep) for el in raw["elements"]]
    elements = [e for e in elements if e["type"] == "relation" or "lat" in e or "center" in e]
    elements.sort(key=lambda e: (e["type"], e["id"]))
    try:
        old = json.loads(path.read_text(encoding="utf-8"))
        if old.get("elements") == elements:
            print(f"  {path.name}: unchanged ({len(elements)} elements), not rewritten")
            return False
        # A busy server can return a cut-off answer; never replace good data with that.
        if len(elements) < 0.7 * len(old.get("elements", [])):
            raise RuntimeError(f"{path.name}: only {len(elements)} elements, had {len(old['elements'])}; keeping the old file")
    except (FileNotFoundError, ValueError):
        pass
    out = {
        "note": "Snapshot of OpenStreetMap data © OpenStreetMap contributors, ODbL. Made by tools/update_osm_snapshot.py",
        "osm3s": {"timestamp_osm_base": raw.get("osm3s", {}).get("timestamp_osm_base")},
        "elements": elements,
    }
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  {path.name}: saved {len(elements)} elements ({path.stat().st_size // 1024} KB)")
    return True


def main():
    sys.stdout.reconfigure(line_buffering=True)
    parser = argparse.ArgumentParser(description="Refresh the OpenStreetMap snapshots in data/.")
    parser.add_argument("--minutes", type=float, default=2, help="how long to keep trying for each file (default 2)")
    limit = parser.parse_args().minutes * 60
    ok = True
    for name, query, keep in (("osm-snapshot.json", PLACES_QUERY, PLACE_TAGS), ("metro-snapshot.json", METRO_QUERY, METRO_TAGS)):
        print(name)
        try:
            save(ROOT / "data" / name, fetch(query, time.monotonic() + limit), keep)
        except RuntimeError as e:
            print(f"  {e}")
            ok = False
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
