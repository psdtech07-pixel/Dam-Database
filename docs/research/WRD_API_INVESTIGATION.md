# Maharashtra WRD Pravah API Investigation

**Date:** 2026-12-28  
**Targets Investigated:**
- `https://mwrdpravah.in/damsafety/control/main` (Apache OFBiz Dam Safety portal)
- `https://pravahaimwrd.in/` (Cloudflare-fronted Pravah-AI dashboard)
- Reference PDF: `https://mwrdpravah.in/damsafety/control/pdfLatestReportEng`

---

## 1. Executive Summary

Yes — **Pravah-AI (`https://pravahaimwrd.in`) exposes a fast, unauthenticated, Cloudflare-fronted JSON endpoint (`GET /api/v1/public/dams/latest`)** that returns daily storage telemetry for **3,081 reservoirs** across Maharashtra, including **all 138 canonical major dams** tracked by Dam Database.

Compared directly against the official daily English PDF (`Today's-Storage-ReportEng-28-12-2026.pdf`), all **138/138 major dams** matched with **0.01 MCM** maximum live-storage difference and **0.22 percentage-point** maximum storage-percentage difference.

However, the public API is **snapshot-only** (no historical date queries), omits `dead_storage_mcm` and `designed_gross_storage_mcum`, and relies on an undocumented `/public/` SPA endpoint while all filtered/historical `/api/v1/dams/*` and `/api/v1/query/*` endpoints require authentication (`HTTP 401`). Meanwhile, `mwrdpravah.in` has **no public JSON API**, gates `/damsafety/control/main` and `/damsafety/control/Highimportantdam` behind OFBiz login, and serves PDFs over an **incomplete TLS certificate chain**.

**Final Recommendation:** **Hybrid architecture** — use `https://pravahaimwrd.in/api/v1/public/dams/latest` (with `Accept-Encoding: gzip`) as the primary daily snapshot feed for automated CI, backed by `database/dam_registry.json` for static capacities, while retaining the existing PDF scraper for historical backfills and periodic cross-validation.

---

## 2. Investigation Methodology

> [!NOTE]
> Neither `reverse-api-engineer` nor an active Chrome remote-debugging session (`DevToolsActivePort`) was available in this environment. Instead, live HTTP responses, HTML documents, and the complete production SPA bundle (`https://pravahaimwrd.in/assets/index-CoIemjT5.js`, 4.2 MB) were inspected directly, and **only unauthenticated public endpoints** were queried. No credentials, cookies, tokens, or auth bypasses were used.

1. Probed HTTP headers, TLS behavior, and HTML responses for `mwrdpravah.in` and `pravahaimwrd.in`.
2. Extracted all `fetch()` calls, base URLs, and endpoint definitions from `pravahaimwrd.in/assets/index-CoIemjT5.js`.
3. Tested unauthenticated `GET` access, query parameter handling, compression (`gzip`), and latency on discovered endpoints.
4. Downloaded the official daily English PDF (`Today's-Storage-ReportEng-28-12-2026.pdf`) via `mwrdpravah.in/damsafety/control/pdfLatestReportEng` and validated all 138 canonical dams using `scraper/pdf_parser_v2.py` and `database/dam_registry.json`.

---

## 3. Discovered Endpoints & Auth Requirements

### A. `https://pravahaimwrd.in` (Cloudflare + React SPA + REST Backend)

| Endpoint | Method | Auth Required | Observed Status | Purpose & Notes |
|---|---|---|---|---|
| `/api/v1/public/dams/latest` | `GET` | **No** | `200 OK` | Full statewide snapshot (`3,081` dams; ~2.0 MB raw / `201,450` B gzipped). Ignores query params. |
| `/api/v1/public/landing-notice` | `GET` | **No** | `200 OK` | Public banner status (`{"enabled":false,...}`). |
| `/api/v1/public/chat` | `POST` | Public in SPA | Not tested | Public AI chat endpoint referenced in SPA bundle. |
| `/api/v1/dams/latest` | `GET` | **Yes (Bearer JWT)** | `401 Unauthorized` | Filtered/paginated dam telemetry (`?limit=`, `?district=`, `?revenue_region=`). |
| `/api/v1/dams/latest/counts` | `GET` | **Yes (Bearer JWT)** | `401 Unauthorized` | Aggregated counts by project type / district / region. |
| `/api/v1/dams/analytics-summary` | `GET` | **Yes (Bearer JWT)** | `401 Unauthorized` | Dashboard analytics summary. |
| `/api/v1/dams/param-options` | `GET` | **Yes (Bearer JWT)** | `401 Unauthorized` | Dropdown filter metadata (`?field=revenue_region`). |
| `/api/v1/dams/search` | `GET` | **Yes (Bearer JWT)** | Protected | Dam search (`?q=...&limit=...`). |
| `/api/v1/gis/maharashtra/districts` | `GET` | **Yes (Bearer JWT)** | `401 Unauthorized` | District GIS polygons. |
| `/api/v1/gis/maharashtra/talukas` | `GET` | **Yes (Bearer JWT)** | Protected | Taluka GIS polygons. |
| `/api/v1/gis/boundary` | `GET` | **Yes (Bearer JWT)** | Protected | Boundary GeoJSON. |
| `/api/v1/query/page`, `/api/v1/query/parameterized` | `POST` | **Yes (Bearer JWT)** | Protected | Parameterized / date-range (`start_date`, `end_date`) queries. |
| `/api/v1/auth/*`, `/api/v1/ai/*`, `/api/v1/reports/*`, `/api/v1/admin/*`, `/api/v1/system/*` | Various | **Yes (Bearer JWT)** | Protected | Login, AI sessions, saved reports, admin & SMTP config. |

### B. `https://mwrdpravah.in` (Apache OFBiz on `Apache/2.4.52 (Ubuntu)`)

| Endpoint | Method | Auth / TLS Notes | Observed Output |
|---|---|---|---|
| `/damsafety/control/main` | `GET` | Incomplete TLS chain (`curl 60`); renders OFBiz login form | Login page (`POST /damsafety/control/login`) |
| `/damsafety/control/Highimportantdam` | `GET` | Incomplete TLS chain; redirects/renders OFBiz login form | Login-gated |
| `/damsafety/control/home` | `GET` | Public HTML (incomplete TLS chain) | Server-rendered Highcharts region totals & dam counts |
| `/damsafety/control/pdfLatestReportEng` | `GET` | Public PDF (incomplete TLS chain) | `Today's-Storage-ReportEng-28-12-2026.pdf` (1.9 MB in ~11s) |
| `/damsafety/control/pdfLatestReportMar` | `GET` | Public PDF (incomplete TLS chain) | Daily Marathi storage report PDF |
| `/damsafety/control/viewdistrictPDF` | `GET` | Public PDF (incomplete TLS chain) | `Districtwise-MCM-28-12-2026.pdf` |
| `/damsafety/control/viewdistrictWiseTMCPDF` | `GET` | Public PDF (incomplete TLS chain) | `Districtwise-TMC-28-12-2026.pdf` |

> [!WARNING]
> `mwrdpravah.in` fails strict TLS verification (`curl: (60) SSL certificate problem: unable to get local issuer certificate`) due to an incomplete intermediate certificate chain. By contrast, `pravahaimwrd.in` terminates TLS cleanly through Cloudflare with valid certificates and HTTP/2 + HSTS.

---

## 4. Sample Sanitized Response (`GET /api/v1/public/dams/latest`)

Response headers (`Accept-Encoding: gzip`):
```http
HTTP/2 200
content-type: application/json
content-encoding: gzip
content-length: 201450
server: cloudflare
cf-cache-status: DYNAMIC
strict-transport-security: max-age=31536000; includeSubDomains
```

Sanitized JSON payload structure:
```json
{
  "data": [
    {
      "dam_id": "5576001",
      "dam_name_en": "Aadale M.I.",
      "dam_name_mr": "आडाळे ल पा तलाव",
      "district": "Pune",
      "taluka": "Mawal",
      "revenue_region": "Pune",
      "revenue_region_mr": "पुणे",
      "date": "2026-12-26",
      "level_rl": null,
      "live_storage_mcum": "0.38",
      "gross_storage_mcum": "0.68",
      "live_storage_tmc": "0.01328",
      "designed_live_storage_tmc": "0.03425",
      "storage_percentage": "38.76",
      "rainfall_mm": "0",
      "project_type": "Minor",
      "corporation_name": "Executive Director, Maharashtra Krishna Valley Development Corporation - Pune (M Corp.)",
      "lastyear_storage_mcum": "0.82",
      "lastyear_storage_tmc": "0.02882",
      "lat": "18.66",
      "lng": "73.63"
    }
  ],
  "columns": [
    "dam_id", "dam_name_en", "dam_name_mr", "district", "taluka",
    "revenue_region", "revenue_region_mr", "date", "level_rl",
    "live_storage_mcum", "gross_storage_mcum", "live_storage_tmc",
    "designed_live_storage_tmc", "storage_percentage", "rainfall_mm",
    "project_type", "corporation_name", "lastyear_storage_mcum",
    "lastyear_storage_tmc", "lat", "lng"
  ],
  "row_count": 3081,
  "truncated": false,
  "execution_time_ms": 91.61,
  "date": "2026-12-26",
  "total": 3081
}
```

### Dataset Breakdown (`row_count = 3081`)
- **By `project_type`**: `Minor` = 2,662 | `Medium` = 272 | `Major` = 143 | `null` = 4
- **By `revenue_region`**: `Chhatrapati Sambhajinagar` = 945 | `Pune` = 734 | `Nashik` = 548 | `Nagpur` = 389 | `Amravati` = 289 | `Kokan` = 174 | `null` = 2
- **Note on the 143 `Major` rows**: 138 match the canonical major dams in `database/dam_registry.json` with valid readings and dates; the extra 5 (`Erai Dam` id `10321`, `Jihe Kathapur Barrage`, `MAREGAON (SAKUR)  HIGH LEVEL BARRAGE`, `MOHAPUR  HIGH LEVEL BARRAGE`, `NANDUR MADHMESHWAR PICKUP WEIR`) have `date: null` and `0.00` storage.

---

## 5. Validation & Comparison Against Official English PDF

Reference PDF: `Today's-Storage-ReportEng-28-12-2026.pdf` downloaded from `https://mwrdpravah.in/damsafety/control/pdfLatestReportEng` and parsed via `scraper/pdf_parser_v2.py` (`138/138` dams parsed, `0` parser errors).

### Accuracy & Coverage Results

| Metric | Result (API vs. PDF) | Notes |
|---|---|---|
| **Major-dam coverage** | **138 / 138 (100%)** | 133 matched directly via `dam_registry.json` keys; 5 matched after whitespace normalization / `"Barrage"` suffix (`Dhanegaon High Level Barrage`, `Roshanpuri  H L B`, `Kinwat ( Mangrul ) H L B`, `Wanjarkheda High level Barrage`, `Tillari  (Dhamne)`). |
| **Live storage (`live_storage_mcum`)** | **Max diff: `0.0100 MCM`** | Exact match within 2-decimal rounding across all 138 dams. |
| **Storage percentage (`storage_percentage`)** | **Max diff: `0.2200 pp`** | Matches PDF `TODAY` % across all 138 dams. |
| **Designed live capacity** | **0 diffs > 1.0 MCM** | Derived from `designed_live_storage_tmc * 28.3168466`; `dead_storage_mcm` and `designed_gross_storage_mcum` are **not** included in the API. |
| **Previous-year comparison** | **Max diff: `0.6883 pp`** | API provides `lastyear_storage_mcum` & `lastyear_storage_tmc` (volume) rather than `last_year_pct`; `%` is derivable using `design_live_mcm`. |
| **Reporting date alignment** | **135 / 138 exact match** | API `Major` dates: `2026-12-28` (123), `2026-12-27` (12), `2026-12-26` (1), `2026-12-25` (1), `2026-12-22` (1). 3 dams (`apegaon-hlb`, `hiradpuri-h-l-b`, `panshet`) had `2026-12-27` in API vs `2026-12-28` in PDF despite identical numeric readings. |
| **Null values in matched majors** | **0** | All 138 canonical dams had non-null `live_storage_mcum` and `storage_percentage`. |

### Reliability, Rate Limits & Limitations

1. **Historical Data**: **Not available publicly.** Query parameters (`?date=2026-12-20`, `?project_type=Major`, `?limit=2`) are all ignored by `/api/v1/public/dams/latest`; it always returns the latest snapshot (`3,081` rows). Historical date-range queries (`start_date`, `end_date`) live behind authenticated endpoints (`/api/v1/query/parameterized`).
2. **Compression is Mandatory for Speed**: Uncompressed (`~2.0 MB`), requests frequently timed out at 20s from the test environment; with `Accept-Encoding: gzip` (`201,450` bytes), three consecutive requests completed cleanly in **`1.85s`**, **`2.25s`**, and **`1.96s`** (`HTTP 200`).
3. **Rate Limits & Caching**: `cf-cache-status: DYNAMIC` (each request hits origin in ~92 ms backend execution time). No `Retry-After` or `X-RateLimit-*` headers were returned across 3 back-to-back requests, though scheduled daily polling (1–2 requests/day) is strongly recommended.
4. **Top-Level Date Quirk**: Payload top-level `"date"` reported `"2026-12-26"` even when individual `Major` rows contained `"2026-12-28"` readings—consumers must read each row's `date` field rather than top-level `payload["date"]`.
5. **Cloudflare Accessibility**: Because `pravahaimwrd.in` sits behind Cloudflare edge (`AMS`, `CDG`, etc.), it is directly reachable without the Azure US TCP geo-block affecting `wrd.maharashtra.gov.in`.

---

## 6. Standalone Proof of Concept

A self-contained stdlib-only PoC client is saved at [docs/research/pravah_api_poc.py](pravah_api_poc.py). It fetches `GET /api/v1/public/dams/latest` with `gzip`, resolves all 138 canonical major dams against `database/dam_registry.json`, and derives `last_year_pct` without touching any production files.

Verified output (`python3 docs/research/pravah_api_poc.py --limit 8`):
```text
Endpoint       : https://pravahaimwrd.in/api/v1/public/dams/latest
Batch meta date: 2026-12-26 | total rows: 3081 | backend ms: 91.61
Canonical match: 138/138 | missing: []
------------------------------------------------------------------------
bawanthadi             [2026-12-28] live=39.37 MCM (15.46%) | last_yr=246.03 MCM (~96.6%)
gosikhurd              [2026-12-28] live=728.86 MCM (98.47%) | last_yr=683.6 MCM (~92.36%)
asolamendha            [2026-12-28] live=31.53 MCM (60.25%) | last_yr=41.87 MCM (~80.01%)
dina                   [2026-12-28] live=15.23 MCM (22.54%) | last_yr=43.03 MCM (~63.71%)
dhapewada              [2026-12-28] live=44.05 MCM (100.0%) | last_yr=44.05 MCM (~100.0%)
itiadoh                [2026-12-28] live=274.51 MCM (86.36%) | last_yr=316.9 MCM (~99.69%)
kalisarar              [2026-12-28] live=12.7 MCM (48.78%) | last_yr=25.77 MCM (~98.96%)
pujaritola-p-u-weir    [2026-12-28] live=24.55 MCM (56.41%) | last_yr=40.2 MCM (~92.35%)
```

---

## 7. Final Recommendation: Hybrid Architecture

| Architecture | Pros | Cons | Verdict |
|---|---|---|---|
| **API Primary Only** | Fast (~2s gzipped), Cloudflare-fronted (works in GitHub Actions), zero PDF parsing fragility, includes lat/lng & 2,900+ medium/minor dams | Snapshot-only (no public historical backfill if a day is missed); lacks `dead_storage_mcm` & `designed_gross_storage_mcum`; undocumented `/public/` endpoint could change | Insufficient alone |
| **PDF Primary Only** | Authoritative government record with full design capacities (`dead`, `live`, `gross`) and historical archives (`wrd.maharashtra.gov.in`) | `wrd.maharashtra.gov.in` blocks GitHub Actions Azure IPs and throttles streams (~2.5 KB/s); `mwrdpravah.in` only serves *latest* PDF and has an incomplete TLS cert chain | Fails automated CI |
| **Hybrid (Recommended)** | **API (`pravahaimwrd.in`) as primary daily snapshot** in GitHub Actions (~2s, bypasses Azure geo-block) + **`dam_registry.json` for static capacities** + **PDF scraper retained** for historical backfills & cross-verification | Requires maintaining a small alias bridge (`4` barrage names + `Tillari (Dhamne)`) and guarding against API `date` lag (`3` dams lagged 1 day) | **Best fit** |

### Practical Next Steps (When Ready to Integrate)
1. Add an API ingestion adapter alongside (not replacing) `scraper/fetch_dam_data.py` that fetches `/api/v1/public/dams/latest` (`gzip`), maps the 138 canonical slugs (including the 5 normalized alias strings), and populates `dam_daily_logs` using `dam_registry.json` capacities.
2. Keep the PDF scraper in `scraper/` for historical date-range backfills (from India) and `mwrdpravah.in/damsafety/control/pdfLatestReportEng` as a secondary PDF source if needed.
3. Enforce strict per-row `date` validation (ignoring top-level `payload["date"]` and skipping the 5 extra `date: null` major entries).
