#!/usr/bin/env python3
"""
Enriches missing engineering metadata (height_m, length_m, year, river, purpose)
across database/dam_registry.json and database/pune_dams.db from the official
NDSA dam.geojson dataset on nwdp.nwic.gov.in.
Preserves existing curated Wikipedia descriptions, images, and non-null fields.
"""

import json
import math
import re
import sqlite3
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
REGISTRY_PATH = BASE_DIR / "database" / "dam_registry.json"
DB_PATH = BASE_DIR / "database" / "pune_dams.db"

MANUAL_NDSA_OVERRIDES = {
    "tillari-kokan": "Tilari Main Dam Dhamane",
    "upper-ghatghar": "Upper Ghatghar",
}


def dms_to_dd(val: str | None) -> float | None:
    if not val:
        return None
    m = re.match(r"\s*(\d+)\D+(\d+)\D+([\d.]+)\D*([NSEW])", str(val))
    if not m:
        return None
    deg = float(m[1]) + float(m[2]) / 60.0 + float(m[3]) / 3600.0
    if m[4] in ("S", "W"):
        deg = -deg
    return round(deg, 4)


def norm_name(s: str | None) -> str:
    if not s:
        return ""
    s = re.sub(
        r"\b(dam|project|reservoir|barrage|weir|tank|m\.?i\.?|h\.?l\.?b\.?|l\.?t\.?b\.?|k\.?t\.?|p\.?u\.?)\b",
        " ",
        s.lower(),
    )
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def main(ndsa_path: Path):
    ndsa = json.loads(ndsa_path.read_text(encoding="utf-8"))
    mh_props = [
        f["properties"]
        for f in ndsa.get("features", [])
        if (f.get("properties", {}).get("state") or "").strip().lower() == "maharashtra"
    ]
    by_exact_name = {p.get("dm_name"): p for p in mh_props if p.get("dm_name")}
    mh_parsed = [
        (p, norm_name(p.get("dm_name")), dms_to_dd(p.get("latitude")), dms_to_dd(p.get("longitude")))
        for p in mh_props
    ]

    raw_reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    enriched = 0
    fields_filled = {"height_m": 0, "length_m": 0, "year": 0, "river": 0, "purpose": 0}
    unmatched = []

    for entry in raw_reg:
        if not isinstance(entry, dict) or "slug" not in entry:
            continue
        slug = entry["slug"]
        if entry.get("height_m") is not None and entry.get("year") is not None:
            continue

        match_p = None
        if slug in MANUAL_NDSA_OVERRIDES:
            match_p = by_exact_name.get(MANUAL_NDSA_OVERRIDES[slug])
        else:
            dlat, dlng = entry.get("latitude"), entry.get("longitude")
            dnorm = norm_name(entry.get("en"))
            dtoks = set(dnorm.split())
            best = None
            best_score = -1.0
            for p, pn, plat, plng in mh_parsed:
                dist_km = 9999.0
                if dlat and dlng and plat and plng:
                    dist_km = math.hypot((dlat - plat) * 111.0, (dlng - plng) * 104.0)
                name_sim = 0.0
                if pn == dnorm and pn:
                    name_sim = 100.0
                elif pn and dnorm and (pn in dnorm or dnorm in pn):
                    name_sim = 70.0
                elif dtoks and (set(pn.split()) & dtoks):
                    name_sim = 40.0 * len(set(pn.split()) & dtoks) / max(len(dtoks), len(set(pn.split())))

                same_dist = (p.get("district") or "").strip().lower() == (entry.get("district") or "").strip().lower()
                score = name_sim + (20.0 if same_dist else 0.0) + (max(0.0, 50.0 - dist_km * 3.0) if dist_km < 15.0 else 0.0)
                if (name_sim >= 60.0 and (same_dist or dist_km < 25.0)) or (dist_km < 4.0 and name_sim >= 20.0) or (dist_km < 1.5):
                    if score > best_score:
                        best_score = score
                        best = p
            match_p = best

        if not match_p:
            unmatched.append(slug)
            continue

        changed = False
        ht = match_p.get("ht_found")
        if entry.get("height_m") is None and ht is not None and float(ht) > 0:
            entry["height_m"] = round(float(ht), 2)
            fields_filled["height_m"] += 1
            changed = True

        ln = match_p.get("dm_length")
        if entry.get("length_m") is None and ln is not None and float(ln) > 0:
            entry["length_m"] = round(float(ln), 1)
            fields_filled["length_m"] += 1
            changed = True

        yr = match_p.get("cmp_year")
        if entry.get("year") is None and yr is not None and 1800 <= int(yr) <= 2026:
            entry["year"] = int(yr)
            fields_filled["year"] += 1
            changed = True

        riv = (match_p.get("river") or "").strip()
        if not entry.get("river") and riv:
            entry["river"] = riv
            fields_filled["river"] += 1
            changed = True

        pur = (match_p.get("purpose") or "").strip()
        if not entry.get("purpose") and pur:
            entry["purpose"] = pur
            fields_filled["purpose"] += 1
            changed = True

        # Fix Upper Ghatghar coordinate if Pravah had wrong Nagpur-area point
        if slug == "upper-ghatghar":
            nlat = dms_to_dd(match_p.get("latitude"))
            nlng = dms_to_dd(match_p.get("longitude"))
            if nlat and nlng:
                entry["latitude"] = nlat
                entry["longitude"] = nlng
                entry["district"] = "Ahilyanagar" if entry.get("district") == "Thane" else entry.get("district")

        if changed:
            enriched += 1

    REGISTRY_PATH.write_text(json.dumps(raw_reg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"✅ Enriched {enriched} dams in dam_registry.json: {fields_filled}")
    print(f"   Unmatched in NDSA ({len(unmatched)}): {unmatched}")

    conn = sqlite3.connect(DB_PATH)
    for entry in raw_reg:
        if not isinstance(entry, dict) or "slug" not in entry:
            continue
        conn.execute(
            """
            UPDATE dams
               SET height_m = COALESCE(height_m, ?),
                   length_m = COALESCE(length_m, ?),
                   completion_year = COALESCE(completion_year, ?),
                   river = COALESCE(river, ?),
                   purpose = COALESCE(purpose, ?),
                   latitude = COALESCE(?, latitude),
                   longitude = COALESCE(?, longitude)
             WHERE dam_slug = ?;
            """,
            (
                entry.get("height_m"),
                entry.get("length_m"),
                entry.get("year"),
                entry.get("river"),
                entry.get("purpose"),
                entry.get("latitude"),
                entry.get("longitude"),
                entry["slug"],
            ),
        )
    conn.commit()
    for col in ("height_m", "length_m", "completion_year", "river", "purpose"):
        cnt = conn.execute(f"SELECT COUNT(*) FROM dams WHERE {col} IS NOT NULL;").fetchone()[0]
        print(f"   SQLite dams.{col}: {cnt}/138 populated")
    conn.close()


if __name__ == "__main__":
    p = Path(sys.argv[1])
    main(p)
