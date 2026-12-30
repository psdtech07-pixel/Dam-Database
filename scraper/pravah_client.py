"""
Client for the public, unauthenticated Maharashtra WRD Pravah-AI reservoir API.

Endpoint:
    GET https://pravahaimwrd.in/api/v1/public/dams/latest

Important:
    The API's top-level ``date`` field is NOT reliable for individual reservoirs.
    This module always inspects each reservoir object's own ``date`` field and
    only emits records whose date matches the requested ``target_date``.
"""

from __future__ import annotations

import gzip
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from typing import Any

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGISTRY_PATH = os.path.join(BASE_DIR, "database", "dam_registry.json")

PRAVAH_LATEST_URL = "https://pravahaimwrd.in/api/v1/public/dams/latest"
IST = timezone(timedelta(hours=5, minutes=30))
TMC_TO_MCM = 28.316846592
MIN_VALID_DATE = date(2022, 5, 3)

# Canonical slugs whose Pravah API English names include longer barrage suffixes.
# Verified against exact district + designed live storage capacity (MCM).
MANUAL_API_ID_MAP = {
    "dhanegaon-high-level": "5019003",  # Dhanegaon High Level Barrage (10.98 MCM, Beed)
    "kinwat-mangrul-h": "5612075",      # Kinwat ( Mangrul ) H L B (10.57 MCM, Nanded)
    "wanjarkheda-high": "5023000",      # Wanjarkheda High level Barrage (3.60 MCM, Latur)
}


def today_ist() -> str:
    """Returns today's ISO date string (YYYY-MM-DD) in IST (Asia/Kolkata)."""
    return datetime.now(IST).date().isoformat()


def _create_ssl_context() -> ssl.SSLContext:
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _norm_strict(text: str | None) -> str:
    if not text:
        return ""
    return " ".join(re.sub(r"[^a-z0-9\u0900-\u097f]+", " ", str(text).lower()).split())


def _norm_no_paren(text: str | None) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"\(.*?\)", " ", str(text).lower())
    return " ".join(re.sub(r"[^a-z0-9\u0900-\u097f]+", " ", cleaned).split())


def _to_float(value: Any) -> float | None:
    if value is None:
        return None
    s = str(value).strip()
    if not s:
        return None
    try:
        return float(s)
    except (ValueError, TypeError):
        return None


def load_canonical_registry(registry_path: str = REGISTRY_PATH) -> list[dict[str, Any]]:
    """Loads the 138 canonical major dams from database/dam_registry.json."""
    with open(registry_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return [
        entry for entry in data
        if isinstance(entry, dict)
        and "slug" in entry
        and entry["slug"] != "tillari-kokan-sindhudurg"
    ]


def fetch_latest_payload(
    url: str = PRAVAH_LATEST_URL,
    timeout: int = 30,
    retries: int = 3,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Fetches and gzip-decompresses the Pravah-AI latest reservoir snapshot.
    Returns ``(payload_dict, meta_dict)``.
    """
    headers = {
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
        "User-Agent": "Dam-Database-Monitor/1.0 (+https://github.com/psdtech07-pixel/Dam-Database)",
    }
    ctx = _create_ssl_context()
    last_err: Exception | None = None

    for attempt in range(1, retries + 1):
        req = urllib.request.Request(url, headers=headers, method="GET")
        t0 = time.monotonic()
        try:
            with urllib.request.urlopen(req, context=ctx, timeout=timeout) as resp:
                status = resp.status
                encoding = (resp.headers.get("Content-Encoding") or "").lower()
                raw = resp.read()
                elapsed_ms = round((time.monotonic() - t0) * 1000.0, 1)

                if status != 200:
                    raise RuntimeError(f"Unexpected HTTP status {status} from Pravah API")

                compressed_bytes = len(raw)
                body = gzip.decompress(raw) if "gzip" in encoding or raw[:2] == b"\x1f\x8b" else raw
                payload = json.loads(body.decode("utf-8"))
                if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
                    raise ValueError("Pravah API response missing top-level 'data' list")

                meta = {
                    "url": url,
                    "http_status": status,
                    "content_encoding": encoding or "identity",
                    "compressed_bytes": compressed_bytes,
                    "uncompressed_bytes": len(body),
                    "elapsed_ms": elapsed_ms,
                    "top_level_date": payload.get("date"),
                    "total_rows": len(payload["data"]),
                    "attempt": attempt,
                }
                return payload, meta
        except (urllib.error.URLError, urllib.error.HTTPError, OSError, ValueError, RuntimeError) as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(1.5 * attempt)

    raise RuntimeError(f"Pravah API request failed after {retries} attempts: {last_err}")


def match_canonical_dams(
    registry: list[dict[str, Any]],
    api_rows: list[dict[str, Any]],
    manual_id_map: dict[str, str] | None = None,
) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """
    Matches canonical dams from dam_registry.json against Pravah API reservoir records.
    Returns ``(matched_by_slug, unmatched_slugs)``.
    """
    id_map = MANUAL_API_ID_MAP if manual_id_map is None else manual_id_map
    by_id: dict[str, dict[str, Any]] = {}
    by_en: dict[str, list[dict[str, Any]]] = {}
    by_mr: dict[str, list[dict[str, Any]]] = {}

    for row in api_rows:
        if not isinstance(row, dict):
            continue
        api_id = str(row.get("dam_id") or "").strip()
        if api_id:
            by_id[api_id] = row
        for key in (_norm_strict(row.get("dam_name_en")), _norm_no_paren(row.get("dam_name_en"))):
            if key:
                by_en.setdefault(key, []).append(row)
        mr_key = _norm_strict(row.get("dam_name_mr"))
        if mr_key:
            by_mr.setdefault(mr_key, []).append(row)

    matched: dict[str, dict[str, Any]] = {}
    unmatched: list[str] = []

    for entry in registry:
        slug = entry["slug"]
        reg_live = float(entry.get("live") or entry.get("design_live_mcm") or 0.0)
        reg_dist = (entry.get("district") or "").strip().lower()

        if slug in id_map and id_map[slug] in by_id:
            matched[slug] = by_id[id_map[slug]]
            continue

        candidates: dict[str, dict[str, Any]] = {}
        en_keys = [entry.get("en", ""), slug.replace("-", " ")]
        en_keys.extend(k for k in entry.get("keys", []) if re.search(r"[a-zA-Z]", str(k)))
        mr_keys = []
        if entry.get("mr"):
            mr_keys.append(entry["mr"])
        mr_keys.extend(entry.get("aliases_mr", []))
        mr_keys.extend(k for k in entry.get("keys", []) if not re.search(r"[a-zA-Z]", str(k)))

        for k in en_keys:
            for nk in (_norm_strict(k), _norm_no_paren(k)):
                for cand in by_en.get(nk, []):
                    cid = str(cand.get("dam_id") or id(cand))
                    candidates[cid] = cand
        for k in mr_keys:
            nk = _norm_strict(k)
            for cand in by_mr.get(nk, []):
                cid = str(cand.get("dam_id") or id(cand))
                candidates[cid] = cand

        if not candidates:
            unmatched.append(slug)
            continue

        def _score(cand: dict[str, Any]) -> tuple[int, int, float]:
            is_major = 0 if str(cand.get("project_type") or "").strip().lower() == "major" else 1
            same_dist = 0 if str(cand.get("district") or "").strip().lower() == reg_dist else 1
            des_tmc = _to_float(cand.get("designed_live_storage_tmc"))
            des_mcm = (des_tmc * TMC_TO_MCM) if des_tmc is not None else 0.0
            cap_diff = abs(des_mcm - reg_live) if des_mcm > 0 and reg_live > 0 else 1e9
            return (is_major, same_dist, cap_diff)

        best = sorted(candidates.values(), key=_score)[0]
        matched[slug] = best

    return matched, unmatched


def validate_and_normalize_record(
    entry: dict[str, Any],
    api_row: dict[str, Any],
    tol_pp: float = 2.0,
) -> tuple[dict[str, Any] | None, list[str]]:
    """
    Validates a single Pravah API record against registry metadata and hydrological bounds.
    Returns ``(normalized_record, errors)``.
    """
    errors: list[str] = []
    slug = entry["slug"]
    design_live = float(entry.get("live") or entry.get("design_live_mcm") or 0.0)
    if design_live <= 0:
        return None, ["invalid_design_live"]

    row_date_raw = str(api_row.get("date") or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", row_date_raw):
        return None, ["invalid_or_missing_date"]

    try:
        row_date_obj = date.fromisoformat(row_date_raw)
    except ValueError:
        return None, ["invalid_date_value"]

    max_allowed = datetime.now(IST).date() + timedelta(days=1)
    if not (MIN_VALID_DATE <= row_date_obj <= max_allowed):
        return None, ["date_out_of_range"]

    live = _to_float(api_row.get("live_storage_mcum"))
    if live is None:
        return None, ["live_missing"]
    if live < 0 or live > design_live * 1.15:
        errors.append("live_out_of_range")

    gross = _to_float(api_row.get("gross_storage_mcum"))
    if gross is None:
        dead = float(entry.get("dead") or 0.0)
        gross = round(live + max(0.0, dead), 2)
    elif gross < live:
        errors.append("gross_lt_live")

    pct = _to_float(api_row.get("storage_percentage"))
    calc_pct = 100.0 * live / design_live
    if pct is None:
        pct = round(min(120.0, max(0.0, calc_pct)), 2)
    else:
        overflow_capped = calc_pct >= 100.0 and pct == 100.0 and calc_pct <= 115.0
        if not overflow_capped and abs(calc_pct - pct) > tol_pp:
            errors.append("pct_mismatch")
        if pct < 0 or pct > 120.0:
            errors.append("pct_out_of_range")

    # Guard against accidental design-capacity mismatch when matching by name
    des_tmc = _to_float(api_row.get("designed_live_storage_tmc"))
    if des_tmc is not None and des_tmc > 0:
        api_des_live = des_tmc * TMC_TO_MCM
        if abs(api_des_live - design_live) > max(2.0, design_live * 0.05):
            errors.append("design_capacity_mismatch")

    if errors:
        return None, errors

    ly_mcm = _to_float(api_row.get("lastyear_storage_mcum"))
    if ly_mcm is not None and ly_mcm > 0:
        last_year_pct: float | None = round(min(120.0, 100.0 * ly_mcm / design_live), 2)
    else:
        last_year_pct = None

    api_id = str(api_row.get("dam_id") or "").strip()
    source_tag = f"api:pravahaimwrd.in/api/v1/public/dams/latest (dam_id={api_id})"
    rain_raw = _to_float(api_row.get("rainfall_mm"))
    rainfall_mm = round(rain_raw, 2) if (rain_raw is not None and rain_raw >= 0) else None

    return {
        "dam_slug": slug,
        "reading_date": row_date_raw,
        "reading_time": None,
        "live_storage_mcm": round(live, 2),
        "gross_storage_mcm": round(gross, 2),
        "storage_pct": round(pct, 2),
        "last_year_pct": last_year_pct,
        "rainfall_mm": rainfall_mm,
        "source_pdf": source_tag,
        "api_dam_id": api_id,
    }, []


def export_all_dams_snapshot(
    payload: dict[str, Any],
    out_path: str,
    matched_by_slug: dict[str, dict[str, Any]] | None = None,
) -> int:
    """
    Exports compact statewide reservoir snapshot (Major + Medium + Minor, ~3,081 dams)
    from Pravah-AI JSON for the frontend All-Maharashtra explorer and map layers.
    """
    api_id_to_slug = {}
    if matched_by_slug:
        for slug, row in matched_by_slug.items():
            did = str(row.get("dam_id") or "").strip()
            if did:
                api_id_to_slug[did] = slug

    items = []
    for row in payload.get("data", []):
        if not isinstance(row, dict):
            continue
        did = str(row.get("dam_id") or "").strip()
        live = _to_float(row.get("live_storage_mcum"))
        gross = _to_float(row.get("gross_storage_mcum"))
        des_tmc = _to_float(row.get("designed_live_storage_tmc"))
        des_live = round(des_tmc * TMC_TO_MCM, 2) if des_tmc is not None else None
        pct = _to_float(row.get("storage_percentage"))
        rain = _to_float(row.get("rainfall_mm"))
        ly_mcm = _to_float(row.get("lastyear_storage_mcum"))
        lat = _to_float(row.get("lat"))
        lng = _to_float(row.get("lng"))
        items.append({
            "id": did,
            "slug": api_id_to_slug.get(did),
            "en": row.get("dam_name_en"),
            "mr": row.get("dam_name_mr"),
            "dist": row.get("district"),
            "div": row.get("revenue_region"),
            "tal": row.get("taluka"),
            "type": row.get("project_type") or "Unknown",
            "date": row.get("date"),
            "live": round(live, 2) if live is not None else None,
            "gross": round(gross, 2) if gross is not None else None,
            "des_live": des_live,
            "pct": round(pct, 2) if pct is not None else None,
            "rain": round(rain, 2) if (rain is not None and rain >= 0) else None,
            "ly_mcm": round(ly_mcm, 2) if ly_mcm is not None else None,
            "lat": round(lat, 4) if lat is not None else None,
            "lng": round(lng, 4) if lng is not None else None,
            "corp": row.get("corporation_name"),
        })

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out_payload = {
        "source": "pravahaimwrd.in/api/v1/public/dams/latest",
        "batch_date": payload.get("date"),
        "total": len(items),
        "dams": items,
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out_payload, f, separators=(",", ":"), ensure_ascii=False)
    return len(items)


def fetch_pravah_records(
    target_date: str | None = None,
    registry_path: str = REGISTRY_PATH,
    url: str = PRAVAH_LATEST_URL,
    timeout: int = 30,
    all_snapshot_out: str | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    """
    Fetches Pravah-AI latest data, matches canonical dams, and partitions into:
        fresh_records: validated records whose individual ``date == target_date``
        stale_records: matched dams whose individual ``date != target_date``
        summary_meta: HTTP metadata, match counts, rejected records, and unmatched slugs
    """
    target = target_date or today_ist()
    registry = load_canonical_registry(registry_path)
    reg_by_slug = {e["slug"]: e for e in registry}

    payload, meta = fetch_latest_payload(url=url, timeout=timeout)
    matched, unmatched = match_canonical_dams(registry, payload["data"])
    if all_snapshot_out:
        export_all_dams_snapshot(payload, all_snapshot_out, matched_by_slug=matched)

    fresh_records: list[dict[str, Any]] = []
    stale_records: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    for slug, api_row in sorted(matched.items()):
        entry = reg_by_slug[slug]
        row_date = str(api_row.get("date") or "").strip() or None
        if row_date != target:
            stale_records.append({
                "dam_slug": slug,
                "api_dam_id": str(api_row.get("dam_id") or ""),
                "api_date": row_date,
                "live_storage_mcum": api_row.get("live_storage_mcum"),
            })
            continue

        norm_rec, errs = validate_and_normalize_record(entry, api_row)
        if norm_rec is not None:
            fresh_records.append(norm_rec)
        else:
            rejected.append({
                "dam_slug": slug,
                "api_dam_id": str(api_row.get("dam_id") or ""),
                "api_date": row_date,
                "errors": errs,
            })

    summary = {
        **meta,
        "target_date": target,
        "canonical_count": len(registry),
        "matched_count": len(matched),
        "unmatched_slugs": unmatched,
        "fresh_count": len(fresh_records),
        "stale_count": len(stale_records),
        "rejected_count": len(rejected),
        "rejected": rejected,
    }
    return fresh_records, stale_records, summary


if __name__ == "__main__":
    target_arg = sys.argv[1] if len(sys.argv) > 1 else None
    fresh, stale, info = fetch_pravah_records(target_date=target_arg)
    print(json.dumps({
        "target_date": info["target_date"],
        "http_status": info["http_status"],
        "elapsed_ms": info["elapsed_ms"],
        "content_encoding": info["content_encoding"],
        "compressed_bytes": info["compressed_bytes"],
        "top_level_date": info["top_level_date"],
        "total_rows": info["total_rows"],
        "matched": f"{info['matched_count']}/{info['canonical_count']}",
        "fresh": info["fresh_count"],
        "stale": info["stale_count"],
        "rejected": info["rejected_count"],
        "unmatched_slugs": info["unmatched_slugs"],
    }, indent=2))
