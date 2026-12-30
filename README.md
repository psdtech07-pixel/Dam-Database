# Maharashtra Dam Water Storage Analytics System

[![Live Dashboard](https://img.shields.io/badge/Live_Dashboard-GitHub_Pages-0284c7?style=for-the-badge&logo=github&logoColor=white)](https://psdtech07-pixel.github.io/Dam-Database/web/index.html)
[![GitHub Repository](https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/psdtech07-pixel/Dam-Database)
[![Developer LinkedIn](https://img.shields.io/badge/LinkedIn-Parth_Debadwar-0077b5?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/parth-debadwar-005205377)
[![Database](https://img.shields.io/badge/Database-SQLite_3NF-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](database/schema.sql)
[![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white)](scraper/)

An open, bilingual (**English & मराठी**), database-driven civic-tech platform monitoring **138 canonical major dams** (plus **3,081 state reservoirs** in the interactive map view) across all **6 administrative divisions** of Maharashtra.

Daily telemetry is ingested from the **Maharashtra Water Resources Department (WRD)** public bulletins and the unauthenticated **Pravah-AI public API**, validated in a normalized **SQLite 3NF** archive, and served as decoupled static JSON feeds to a fast, offline-ready web dashboard on GitHub Pages.

---

## Live Web Dashboard

- **GitHub Pages:** [https://psdtech07-pixel.github.io/Dam-Database/web/index.html](https://psdtech07-pixel.github.io/Dam-Database/web/index.html)

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/overview-desktop.webp" alt="Overview Dashboard — Live Storage & Exact-Date 2023–2026 Comparison" width="96%" />
  <br />
  <sub><b>Overview Dashboard</b> — Permanent sidebar &amp; region strip, live storage %, TMC/MCM/ML switcher, and exact-date 2023–2026 comparison</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/map-trend-desktop.webp" alt="Maharashtra Reservoir Map and Water Storage Trends" width="100%" />
      <br />
      <sub><b>Map &amp; Trend</b> — Pins, Water Gradient Heatmap, District Gradient (138 / 3,081) &amp; storage trends</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/dam-map-trend-desktop.webp" alt="Khadakwasla Dam Location Map and Historical Trend" width="100%" />
      <br />
      <sub><b>Dam Feed</b> — District pinpoint mini-map, copyable coords &amp; 30D–All / History to June trends</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/dams-registry-desktop.webp" alt="Inline Filters and Full Reservoir Registry" width="100%" />
      <br />
      <sub><b>Dams Registry</b> — Basin/district/status filters, Table &amp; Cards toggle, CSV/JSON exports</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/my-water-desktop.webp" alt="My City's Water and WhatsApp Share Card" width="100%" />
      <br />
      <sub><b>My Water</b> — City/district combined supply &amp; bilingual WhatsApp Share Card</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/overview-mobile-dark.webp" alt="Mobile Dark Mode (English) with Fixed Bottom Bar" width="230" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/overview-mobile-mr-light.webp" alt="Mobile Light Mode (Marathi) with Fixed Bottom Bar" width="230" />
  <br />
  <sub><b>Mobile Ready</b> — Fixed bottom navigation bar · Dark default (EN) &amp; Light mode (मराठी)</sub>
</p>

---

## Current Dataset & Scope

Values sourced directly from [`web/data/meta.json`](web/data/meta.json):

| Metric | Value | Notes |
|---|---|---|
| **Major Dams & Reservoirs** | **138** | Canonical WRD major reservoirs tracked daily |
| **Extended Map Scope** | **3,081** | All reservoirs from `web/data/all_dams_latest.json` |
| **Administrative Divisions** | **6** | Pune, Konkan / Mumbai, Nashik, Chhatrapati Sambhajinagar, Amravati, Nagpur |
| **Districts Covered** | **28** | Canonical districts mapped to revenue divisions |
| **Historical Records** | **186,173** | Verified daily observations in `dam_daily_logs` |
| **Reporting Days** | **1,403** | Continuous archive spanning **3 May 2022 – 30 December 2026** |

---

## Key Features

### App Shell & Navigation
- **Permanent Sticky Header & Region Strip**: Logo, independent global **Search** (`Ctrl/⌘+K`), **EN / मराठी** toggle, and **Dark / Light** toggle (**dark mode by default**). The region strip displays 7 single-row chips with live dam counts on desktop and a full-width dropdown on mobile. On dam detail pages, it swaps cleanly to a contextual **`← Back to [Region]`** bar.
- **Desktop Collapsible Left Sidebar (`>= 1024px`)**: Expands/collapses between `232px` and a `68px` icon rail (saved in `localStorage`) with bottom utility links (`Compare`, `Data / API`, `About`, `Share View`).
- **Mobile Fixed Bottom Navigation Bar (`< 1024px`)**: Thumb-friendly navigation with safe-area padding (`env(safe-area-inset-bottom)`), keeping the global footer cleanly at the bottom of each tab feed.

### Home Feed (5 Focused Tabs)
1. **Overview (`#/`)** — Live aggregate fill percentage, status word (`Healthy ≥50%`, `Moderate 25–50%`, `Low 10–25%`, `Critical <10%`), **TMC-first** unit switcher (`TMC`, `MCM`, `ML`), exact same-date **2023–2026 YoY comparison**, and plain-language *"What it means today"* advisory + color legend.
2. **Map & Trend (`#/map`)** — Interactive Leaflet map with **Major Dams (138)** / **All Reservoirs (3,081)** scope toggle and 3 modes (**Reservoir Pins**, **Water Gradient Heatmap**, **District Gradient**), plus regional storage trends (`30D`, `90D`, `1Y`, `All`, `2022–2026 Overlay`, `History to June`, `All Divisions`).
3. **Dams (`#/dams`)** — Inline filters (Macro Basin, Sub-Basin, District, Status, Search), **`Table | Cards` view toggle**, sorting (`Storage`, `Live %`, `Name`), pagination, and **Export CSV / JSON**. Clicking a district polygon on the map routes straight here pre-filtered.
4. **My Water (`#/my-water`)** — **My City’s Water** (15 curated Maharashtra city presets on All Maharashtra) / **My District’s Water** (division districts when viewing a division), persisted in `localStorage`, paired with a ready-to-share **WhatsApp Share Card** in English or Marathi.
5. **More (`#/more`)** — Hub for **Compare** (up to 4 dams side by side with interactive legend highlighting), **Supply Clusters**, **Movers & Watch** (`24H`/`7D` top gainers/depleters + spill/scarcity alerts), **Volume Breakdown** chart, **Units Guide**, **Data / API**, **About**, and **Share View**.

### Dam Feed (4 Focused Tabs)
When opening any reservoir (`#/dam/{slug}`), both navigation bars switch to:
1. **Summary (`#/dam/{slug}`)** — Plain-language opening sentence, live storage & YoY comparison card, 30D net rate, estimated days to dead storage, season peak, catchment rainfall, and reservoir photo.
2. **Map & Trend (`#/dam/{slug}/map`)** — District / Whole Maharashtra location mini-map with coordinate copy + Google Maps / OSM links and historical trend chart (`30D`–`All`, `2022–2026 Overlay`, `History to June`).
3. **Specs (`#/dam/{slug}/specs`)** — Taluka, nearest city, river, basin, completion year, height/length, dead & gross storage, purpose, description, and Wikipedia link.
4. **Nearby (`#/dam/{slug}/nearby`)** — Quick links to other major dams in the same district/division.

### Reliability, Localization & Offline Support
- **Full English & Marathi (`EN / मराठी`)** parity across all headings, tabs, statuses, table columns, city/district cards, dam pages, WhatsApp share text, and About page.
- **Zero-framework ES modules**: Plain HTML, CSS, and modular JavaScript (`web/js/`) with locally hosted **Chart.js**, **Leaflet**, and **Noto Sans / Noto Sans Devanagari** fonts (`web/vendor/`).
- **PWA / Service Worker** (`web/sw.js`, `mh-dam-portal-v23`) caches shell assets and GeoJSON with graceful retry buttons if charts or maps fail to load.
- **Backward-compatible URLs**: Legacy routes (`#/explore`, `?registry=1`, `?map=`, `?city=`, `?basin=`, `?district=`, `?compare=`, `?date=`, `?theme=`, `?lang=`) continue to work seamlessly.

---

## Architecture & Data Pipeline

```text
[Pravah-AI Public API]  +  [WRD 08:00 AM English PDF Bulletins]
           │                              │
           └──────────────┬───────────────┘
                          ▼
        1. Automated Ingestion (scraper/)
           - pravah_client.py   (unauthenticated gzipped JSON)
           - pdf_parser_v2.py   (column-aware PDF extraction)
           - daily_dam_worker.py (incremental sync & validation)
                          │
                          ▼
        2. SQLite 3NF Database (database/pune_dams.db)
           - divisions, districts, basins, dams, dam_daily_logs
           - ingest_runs, ingest_quarantine, report_calendar
           - Analytical views & strict FK/CHECK constraints
                          │
                          ▼
        3. Static JSON Exports (web/data/)
           - latest.json, all_dams_latest.json, dates.json, meta.json
           - region_trends.json, analytics.json, feed.xml
           - maharashtra_districts.geojson, history/*.json
                          │
                          ▼
        4. Edge-Hosted SPA (web/ on GitHub Pages)
           - Modular ES JS, local Chart.js/Leaflet/fonts, Service Worker
```

### Why Decoupled Static JSON?
Pre-generating compact static JSON files (`latest.json` for instant initial paint, lazy-loaded `history/{slug}.json` for per-dam trends, and `all_dams_latest.json` only when toggling the 3,081-reservoir map) removes runtime database hosting costs and keeps the dashboard fast even during monsoon traffic spikes.

---

## Repository Structure

```text
Dam-Database/
├── database/                      # Relational DBMS Core (SQLite 3NF)
│   ├── pune_dams.db               # Primary SQLite database
│   ├── schema.sql                 # Normalized schema DDL, indexes & views
│   ├── build_db.py                # Database builder/migration script
│   ├── db_manager.py              # Transactional upserts & static JSON exporter
│   └── dam_registry.json          # Master metadata registry (138 canonical dams)
│
├── scraper/                       # Dual-Source Ingestion Engine
│   ├── daily_dam_worker.py        # Incremental daily worker
│   ├── fetch_dam_data.py          # WRD English PDF scraper/backfill
│   ├── pdf_parser_v2.py           # Column-aware PDF parser with quarantine checks
│   └── pravah_client.py           # Public Pravah-AI API client & normalizer
│
├── scripts/                       # Enrichment, Audit & Utility Scripts
│   ├── audit_data.py              # Data integrity & completeness audit
│   ├── audit_registry.py          # Registry consistency checker
│   ├── backfill_yoy_2022.py       # 2022 baseline backfill from YoY column
│   ├── enrich_dam_metadata.py     # Dam descriptions, images, specs & Wikipedia links
│   ├── enrich_from_ndsa.py        # NDSA metadata enrichment
│   ├── enrich_from_pravah.py      # Pravah coordinate & metadata enrichment
│   └── generate_logo.py           # Vector/raster emblem generator
│
├── tests/                         # Automated Unit & Export Tests
│   ├── test_exports.py            # JSON, GeoJSON, analytics & RSS validation
│   ├── test_parser.py             # PDF parser regression tests
│   ├── test_pravah_client.py      # Pravah API normalization & matching tests
│   ├── test_registry.py           # Canonical registry checks
│   └── test_schema.py             # SQLite 3NF constraint tests
│
├── web/                           # Zero-Framework Frontend (GitHub Pages)
│   ├── index.html                 # App shell, Home 5 tabs, Dam 4 tabs, About & modals
│   ├── index.css                  # Light/Dark tokens, sidebar, bottom bar & responsive CSS
│   ├── sw.js                      # Service worker (mh-dam-portal-v23)
│   ├── manifest.json              # PWA manifest
│   ├── js/                        # Modular ES JavaScript
│   │   ├── app.js                 # Shell routing, sidebar/bottom bar, hero, cards & init
│   │   ├── charts.js              # YoY exact-date bars, trend lines, volume & overlays
│   │   ├── city_water.js          # My City's / My District's Water & WhatsApp card
│   │   ├── compare.js             # Side-by-side 4-dam compare & Data/API modal
│   │   ├── detail.js              # Dam Feed summary, specs, extras & nearby grid
│   │   ├── i18n.js                # Unified English & Marathi translation dictionary
│   │   ├── map.js                 # Leaflet pins, gradient heatmap, choropleth & mini-map
│   │   ├── search.js              # Table filtering, pagination, exports & Ctrl+K search
│   │   └── state.js               # Shared state, unit formatting & lazy data loaders
│   ├── vendor/                    # Locally hosted Chart.js, Leaflet & Noto Sans fonts
│   └── data/                      # Generated static JSON, GeoJSON, RSS & history shards
│
├── docs/                          # Project Reports, Presentations, Screenshots & API Research
│   ├── presentation/              # Slides and IEEE report deliverables
│   ├── research/                  # Pravah-AI / WRD API investigation notes & POC
│   └── screenshots/               # Compact WebP screenshots used in README
│
├── .github/workflows/             # GitHub Actions Automation
│   ├── daily_dam_scraper.yml      # Scheduled daily ingestion & export workflow
│   └── backfill_10year_pdfs.yml   # Historical PDF backfill workflow
│
├── systemd/                       # Optional Linux Service & Timer Units
├── pdf_inventory.sh / .txt        # Local WRD PDF archive inventory helper
├── run.sh                         # One-click runner & inspection script
├── CONTRIBUTING.md                # Contribution guidelines
└── README.md                      # Project documentation
```

---

## Local Development & Verification

### 1. Clone & Set Up Python Environment
```bash
git clone https://github.com/psdtech07-pixel/Dam-Database.git
cd Dam-Database

python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### 2. Inspect Database & Run Tests
```bash
./run.sh --inspect
# Run unit & export verification tests
python3 -m unittest -v tests/test_pravah_client.py tests/test_exports.py
# Run pytest suite (requires pytest installed in venv)
pytest -q
# Check frontend ES module syntax
node --check web/js/*.js web/sw.js
```

### 3. Run the Local Web Server
```bash
./run.sh 8000
# or:
python3 -m http.server 8000 --directory web/
```

Direct routes:
- Overview: `http://localhost:8000/#/`
- Map & Trend: `http://localhost:8000/#/map`
- Dams (Table / Cards): `http://localhost:8000/#/dams`
- My Water & WhatsApp Card: `http://localhost:8000/#/my-water`
- More Tools Hub: `http://localhost:8000/#/more`
- Dam Page (Summary / Map / Specs / Nearby): `http://localhost:8000/#/dam/khadakwasla`
- About: `http://localhost:8000/#/about`

### 4. Run Incremental Daily Ingestion
```bash
python3 scraper/daily_dam_worker.py --once --days 3
```

---

## Project Origin & Developer

This project started as a **Database Management Systems (DBMS)** undergraduate course project at **Vishwakarma Institute of Technology (VIT), Pune** and evolved into an open statewide public water-storage platform.

**Parth Sadanand Debadwar**  
*SY B.Tech — Instrumentation and Control Engineering, VIT Pune (2025–2029)*  
- **GitHub:** [@psdtech07-pixel](https://github.com/psdtech07-pixel)
- **LinkedIn:** [linkedin.com/in/parth-debadwar-005205377](https://www.linkedin.com/in/parth-debadwar-005205377)

### Other Projects
- **[Moodify Aura](https://modify-s9hc.onrender.com/)** — Mood-based music recommendation platform using audio analysis and curated playlists.
- **[Arduino Masterclass](https://basics-of-arduino-eftdsakn0-psd-tech.vercel.app/)** — Beginner-friendly guide covering Arduino fundamentals, electronics, sensors, and microcontroller programming.

---

## Contributing

Contributions to data quality, parser resilience, localization, and UI accessibility are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for guidelines.

---

## Data Source & Disclaimer

All hydrological data is compiled from publicly available daily bulletins published by the **Water Resources Department (WRD), Government of Maharashtra** (08:00 AM IST) and the public **Pravah-AI** reservoir endpoint.

> [!NOTE]
> The **Maharashtra Dam Water Storage Analytics System** is an independent civic-tech and educational platform. It is **not** an official Government of Maharashtra website. For official flood discharge alerts, regulatory figures, or emergency advisories, always refer to official WRD communications.

---

*© 2026 Maharashtra Dam Water Storage Analytics System • Designed & Developed by Parth Sadanand Debadwar*
