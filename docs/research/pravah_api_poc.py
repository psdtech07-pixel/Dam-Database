#!/usr/bin/env python3
"""
Standalone proof-of-concept client for the public Pravah-AI WRD API.

Fetches the unauthenticated snapshot endpoint:
    GET https://pravahaimwrd.in/api/v1/public/dams/latest
using gzip compression, matches records against database/dam_registry.json,
and prints a coverage + sample summary without modifying any production files.
"""
import argparse
import gzip
import json
import re
import urllib.request
from pathlib import Path

PUBLIC_DAMS_URL = "https://pravahaimwrd.in/api/v1/public/dams/latest"
DEFAULT_REGISTRY = Path(__file__).resolve().parent.parent.parent / "database" / "dam_registry.json"

# Bridges minor barrage-abbreviation differences between dam_registry.json and Pravah-AI
EXTRA_ALIAS_MAP = {
    "dhanegaon-high-level": "dhanegaon high level barrage",
    "kinwat-mangrul-h": "kinwat mangrul h l b",
    "wanjarkheda-high": "wanjarkheda high level barrage",
}


def normalize_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (name or "").lower()).strip()


def fetch_public_dams(timeout: int = 30) -> dict:
    req = urllib.request.Request(
        PUBLIC_DAMS_URL,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def match_canonical_dams(api_rows: list[dict], registry_path: Path = DEFAULT_REGISTRY) -> tuple[list[dict], list[str]]:
    with open(registry_path, "r", encoding="utf-8") as f:
        registry = [
            d for d in json.load(f)
            if isinstance(d, dict) and d.get("slug") != "tillari-kokan-sindhudurg"
        ]

    by_norm: dict[str, list[dict]] = {}
    for row in api_rows:
        key = normalize_name(row.get("dam_name_en", ""))
        if key:
            by_norm.setdefault(key, []).append(row)

    matched = []
    missing = []
    for entry in registry:
        slug = entry["slug"]
        candidates = [normalize_name(entry["en"])] + [normalize_name(k) for k in entry.get("keys", [])]
        if slug in EXTRA_ALIAS_MAP:
            candidates.insert(0, EXTRA_ALIAS_MAP[slug])

        hit = None
        for cand in candidates:
            if cand in by_norm:
                arr = by_norm[cand]
                majors = [r for r in arr if (r.get("project_type") or "").lower() == "major"]
                hit = majors[0] if majors else arr[0]
                break

        if hit:
            design_live_mcm = float(entry.get("live", 0.0))
            ly_mcm = float(hit["lastyear_storage_mcum"]) if hit.get("lastyear_storage_mcum") is not None else None
            ly_pct = round(100.0 * ly_mcm / design_live_mcm, 2) if (ly_mcm is not None and design_live_mcm > 0) else None
            matched.append({
                "slug": slug,
                "dam_id": hit.get("dam_id"),
                "name_en": hit.get("dam_name_en"),
                "district": hit.get("district"),
                "division": hit.get("revenue_region"),
                "date": hit.get("date"),
                "live_mcm": float(hit["live_storage_mcum"]) if hit.get("live_storage_mcum") is not None else None,
                "gross_mcm": float(hit["gross_storage_mcum"]) if hit.get("gross_storage_mcum") is not None else None,
                "storage_pct": float(hit["storage_percentage"]) if hit.get("storage_percentage") is not None else None,
                "last_year_mcm": ly_mcm,
                "derived_last_year_pct": ly_pct,
            })
        else:
            missing.append(slug)

    return matched, missing


def main() -> None:
    parser = argparse.ArgumentParser(description="PoC client for Pravah-AI public dams API")
    parser.add_argument("--limit", type=int, default=5, help="Number of sample matched dams to display")
    args = parser.parse_args()

    payload = fetch_public_dams()
    rows = payload.get("data", [])
    matched, missing = match_canonical_dams(rows)

    print(f"Endpoint       : {PUBLIC_DAMS_URL}")
    print(f"Batch meta date: {payload.get('date')} | total rows: {len(rows)} | backend ms: {payload.get('execution_time_ms')}")
    print(f"Canonical match: {len(matched)}/138 | missing: {missing}")
    print("-" * 72)
    for rec in matched[: args.limit]:
        print(
            f"{rec['slug']:<22} [{rec['date']}] live={rec['live_mcm']} MCM "
            f"({rec['storage_pct']}%) | last_yr={rec['last_year_mcm']} MCM (~{rec['derived_last_year_pct']}%)"
        )


if __name__ == "__main__":
    main()
