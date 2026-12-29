#!/usr/bin/env python3
"""
Enriches database/dam_registry.json and database/pune_dams.db with verified
coordinates (latitude, longitude) and taluka names from Pravah-AI API, plus
builds simplified web/data/maharashtra_districts.geojson.
"""

import json
import math
import os
import sqlite3
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR / "scraper"))
import pravah_client

REGISTRY_PATH = BASE_DIR / "database" / "dam_registry.json"
DB_PATH = BASE_DIR / "database" / "pune_dams.db"
GEOJSON_OUT = BASE_DIR / "web" / "data" / "maharashtra_districts.geojson"

# Manual verified coordinates for any dam missing lat/lng upstream
MANUAL_COORDS = {
    "lower-wardha": (20.8778, 78.2598, "Arvi"),
}

DISTRICT_RENAMES = {
    "Ahmednagar": "Ahilyanagar",
    "Aurangabad": "Chhatrapati Sambhajinagar",
    "Osmanabad": "Dharashiv",
    "Ahmadnagar": "Ahilyanagar",
    "Buldana": "Buldhana",
    "Gondiya": "Gondia",
    "Raigarh": "Raigad",
    "Bid": "Beed",
}

DISTRICT_DIVISIONS = {
    "Bhandara": "Nagpur", "Nagpur": "Nagpur", "Gondia": "Nagpur",
    "Chandrapur": "Nagpur", "Wardha": "Nagpur", "Gadchiroli": "Nagpur",
    "Akola": "Amravati", "Amravati": "Amravati", "Buldhana": "Amravati",
    "Yavatmal": "Amravati", "Washim": "Amravati",
    "Chhatrapati Sambhajinagar": "Chhatrapati Sambhajinagar", "Beed": "Chhatrapati Sambhajinagar",
    "Hingoli": "Chhatrapati Sambhajinagar", "Nanded": "Chhatrapati Sambhajinagar",
    "Dharashiv": "Chhatrapati Sambhajinagar", "Latur": "Chhatrapati Sambhajinagar",
    "Parbhani": "Chhatrapati Sambhajinagar", "Jalna": "Chhatrapati Sambhajinagar",
    "Ahilyanagar": "Nashik", "Jalgaon": "Nashik", "Nashik": "Nashik",
    "Dhule": "Nashik", "Nandurbar": "Nashik",
    "Kolhapur": "Pune", "Pune": "Pune", "Sangli": "Pune",
    "Satara": "Pune", "Solapur": "Pune",
    "Thane": "Kokan", "Raigad": "Kokan", "Ratnagiri": "Kokan",
    "Palghar": "Kokan", "Sindhudurg": "Kokan", "Mumbai": "Kokan",
}


def _perp_dist(pt, start, end):
    if start == end:
        return math.hypot(pt[0] - start[0], pt[1] - start[1])
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    num = abs(dy * pt[0] - dx * pt[1] + end[0] * start[1] - end[1] * start[0])
    return num / math.hypot(dx, dy)


def _douglas_peucker(pts, tol):
    if len(pts) <= 3:
        return pts
    dmax = 0.0
    idx = 0
    for i in range(1, len(pts) - 1):
        d = _perp_dist(pts[i], pts[0], pts[-1])
        if d > dmax:
            idx = i
            dmax = d
    if dmax > tol:
        left = _douglas_peucker(pts[: idx + 1], tol)
        right = _douglas_peucker(pts[idx:], tol)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def _simplify_ring(ring, tol=0.008):
    if len(ring) <= 6:
        return [[round(x, 4), round(y, 4)] for x, y in ring]
    # Keep closed ring by splitting at midpoint then re-closing
    mid = len(ring) // 2
    first = _douglas_peucker(ring[: mid + 1], tol)
    second = _douglas_peucker(ring[mid:], tol)
    merged = first[:-1] + second
    if len(merged) < 4:
        merged = ring[:4]
    if merged[0] != merged[-1]:
        merged.append(merged[0])
    return [[round(x, 4), round(y, 4)] for x, y in merged]


def build_maharashtra_geojson(raw_path: Path):
    raw = json.loads(raw_path.read_text(encoding="utf-8"))
    features = []
    for feat in raw.get("features", []):
        props = dict(feat.get("properties") or {})
        raw_name = props.get("district", "")
        norm_name = DISTRICT_RENAMES.get(raw_name, raw_name)
        geom = feat.get("geometry") or {}
        gtype = geom.get("type")
        coords = geom.get("coordinates") or []

        if gtype == "Polygon":
            new_coords = [_simplify_ring(r) for r in coords]
        elif gtype == "MultiPolygon":
            new_coords = [[_simplify_ring(r) for r in poly] for poly in coords]
        else:
            new_coords = coords

        features.append({
            "type": "Feature",
            "properties": {
                "district": norm_name,
                "division": DISTRICT_DIVISIONS.get(norm_name, ""),
                "dt_code": props.get("dt_code"),
            },
            "geometry": {
                "type": gtype,
                "coordinates": new_coords,
            },
        })

    out = {"type": "FeatureCollection", "features": features}
    GEOJSON_OUT.parent.mkdir(parents=True, exist_ok=True)
    GEOJSON_OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"✅ Exported simplified GeoJSON ({len(features)} districts, {GEOJSON_OUT.stat().st_size / 1024:.1f} KB) -> {GEOJSON_OUT}")


def enrich_registry_and_db(api_json_path: Path | None = None):
    if api_json_path and api_json_path.exists():
        payload = json.loads(api_json_path.read_text(encoding="utf-8"))
    else:
        payload, _ = pravah_client.fetch_latest_payload()

    raw_reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    canonical = [d for d in raw_reg if isinstance(d, dict) and "slug" in d and d["slug"] != "tillari-kokan-sindhudurg"]
    matched, unmatched = pravah_client.match_canonical_dams(canonical, payload["data"])
    if unmatched:
        raise RuntimeError(f"Unmatched canonical dams: {unmatched}")

    updated = 0
    for entry in raw_reg:
        if not isinstance(entry, dict) or "slug" not in entry:
            continue
        slug = entry["slug"]
        api_row = matched.get(slug)
        lat = None
        lng = None
        taluka = entry.get("taluka")
        if api_row:
            if api_row.get("lat") and api_row.get("lng"):
                lat = round(float(api_row["lat"]), 4)
                lng = round(float(api_row["lng"]), 4)
            if not taluka and api_row.get("taluka"):
                taluka = str(api_row["taluka"]).strip()
        if (lat is None or lng is None) and slug in MANUAL_COORDS:
            lat, lng, m_tal = MANUAL_COORDS[slug]
            if not taluka:
                taluka = m_tal
        if lat is not None and lng is not None:
            entry["latitude"] = lat
            entry["longitude"] = lng
            updated += 1
        if taluka:
            entry["taluka"] = taluka

    REGISTRY_PATH.write_text(json.dumps(raw_reg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"✅ Enriched dam_registry.json: {updated}/138 dams with coordinates.")

    # Sync directly into SQLite dams table
    conn = sqlite3.connect(DB_PATH)
    for entry in raw_reg:
        if not isinstance(entry, dict) or "slug" not in entry:
            continue
        conn.execute(
            """
            UPDATE dams
               SET latitude = COALESCE(?, latitude),
                   longitude = COALESCE(?, longitude),
                   taluka = COALESCE(?, taluka)
             WHERE dam_slug = ?;
            """,
            (entry.get("latitude"), entry.get("longitude"), entry.get("taluka"), entry["slug"]),
        )
    conn.commit()
    with_coords = conn.execute("SELECT COUNT(*) FROM dams WHERE latitude IS NOT NULL AND longitude IS NOT NULL;").fetchone()[0]
    conn.close()
    print(f"✅ Synced SQLite dams table: {with_coords}/138 dams have coordinates.")


if __name__ == "__main__":
    raw_geo = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    api_cache = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if raw_geo and raw_geo.exists():
        build_maharashtra_geojson(raw_geo)
    enrich_registry_and_db(api_cache)
