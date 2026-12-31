import sqlite3
import json
import os
import re
from datetime import datetime, date, timedelta
from pathlib import Path

# Paths relative to repository root
BASE_DIR = Path(__file__).resolve().parent.parent
DB_FILE = BASE_DIR / "database" / "pune_dams.db"
SCHEMA_FILE = BASE_DIR / "database" / "schema.sql"
REGISTRY_FILE = BASE_DIR / "database" / "dam_registry.json"
WEB_DATA_DIR = BASE_DIR / "web" / "data"

MIN_VALID_DATE = date(2022, 5, 3)

def is_valid_report_date(d: date) -> bool:
    """Validate report date is within [2022-05-03, tomorrow] (moving window, prevents post-2026 freeze)."""
    return MIN_VALID_DATE <= d <= date.today() + timedelta(days=1)

def get_db_connection():
    """Returns a connection to the SQLite database with Foreign Keys enabled."""
    conn = sqlite3.connect(DB_FILE)
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    """Initializes the 3NF relational database schema and seeds administrative/hydrological master tables."""
    conn = get_db_connection()
    cursor = conn.cursor()

    # Legacy schema migration check
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='dams';")
    if cursor.fetchone():
        cursor.execute("PRAGMA table_info(dams);")
        columns = [row[1] for row in cursor.fetchall()]
        if 'dam_slug' not in columns:
            print("[!] Legacy table schema detected. Dropping legacy tables for 3NF upgrade...")
            cursor.executescript("""
                DROP VIEW IF EXISTS vw_dam_daily_analytics;
                DROP TABLE IF EXISTS dam_daily_logs;
                DROP TABLE IF EXISTS daily_water_levels;
                DROP TABLE IF EXISTS dams;
                DROP TABLE IF EXISTS districts;
                DROP TABLE IF EXISTS divisions;
                DROP TABLE IF EXISTS basins;
            """)

    if SCHEMA_FILE.exists():
        with open(SCHEMA_FILE, 'r', encoding='utf-8') as f:
            cursor.executescript(f.read())

    # Load dam registry
    if REGISTRY_FILE.exists():
        with open(REGISTRY_FILE, 'r', encoding='utf-8') as f:
            raw_data = json.load(f)
        registry = [item for item in raw_data if isinstance(item, dict) and 'slug' in item and 'division' in item]

        # 1. Seed Divisions
        divisions = sorted(list({item['division'] for item in registry}))
        for div in divisions:
            cursor.execute("INSERT OR IGNORE INTO divisions (division_name) VALUES (?);", (div,))

        cursor.execute("SELECT division_id, division_name FROM divisions;")
        div_map = {row['division_name']: row['division_id'] for row in cursor.fetchall()}

        # 2. Seed Districts
        districts = {(item['district'], item['division']) for item in registry}
        for dist_name, div_name in districts:
            div_id = div_map.get(div_name, 1)
            cursor.execute("INSERT OR IGNORE INTO districts (district_name, division_id) VALUES (?, ?);", (dist_name, div_id))

        cursor.execute("SELECT district_id, district_name FROM districts;")
        dist_map = {row['district_name']: row['district_id'] for row in cursor.fetchall()}

        # 3. Seed River Basins
        basins = sorted(list({item['basin'] for item in registry}))
        for bname in basins:
            cursor.execute("INSERT OR IGNORE INTO basins (basin_name) VALUES (?);", (bname,))

        cursor.execute("SELECT basin_id, basin_name FROM basins;")
        basin_map = {row['basin_name']: row['basin_id'] for row in cursor.fetchall()}

        # 4. Seed Dams Metadata
        for item in registry:
            slug = item['slug']
            name_en = item['en']
            name_mr = item['mr']
            dist_id = dist_map.get(item['district'], 1)
            basin_id = basin_map.get(item['basin'], 1)
            ptype = item.get('type', 'MAJOR')
            dead = float(item.get('dead', 0.0))
            live = float(item.get('live', 100.0))
            gross = float(item.get('gross', dead + live))
            wiki_url = item.get('wikipedia_url', '')
            lat = float(item['latitude']) if item.get('latitude') is not None else None
            lng = float(item['longitude']) if item.get('longitude') is not None else None
            taluka = item.get('taluka')
            height_m = float(item['height_m']) if item.get('height_m') is not None else None
            length_m = float(item['length_m']) if item.get('length_m') is not None else None
            comp_year = int(item['year']) if item.get('year') is not None else None
            river = item.get('river')
            purpose = item.get('purpose')
            if gross < live:
                gross = live + dead

            cursor.execute("""
            INSERT INTO dams (
                dam_slug, dam_name_en, dam_name_mr, district_id, basin_id, 
                project_type, dead_storage_mcm, design_live_mcm, design_gross_mcm,
                wikipedia_url, latitude, longitude, taluka,
                height_m, length_m, completion_year, river, purpose
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(dam_slug) DO UPDATE SET
                dam_name_en = excluded.dam_name_en,
                dam_name_mr = excluded.dam_name_mr,
                district_id = excluded.district_id,
                basin_id = excluded.basin_id,
                dead_storage_mcm = excluded.dead_storage_mcm,
                design_live_mcm = excluded.design_live_mcm,
                design_gross_mcm = excluded.design_gross_mcm,
                wikipedia_url = COALESCE(excluded.wikipedia_url, dams.wikipedia_url),
                latitude = COALESCE(excluded.latitude, dams.latitude),
                longitude = COALESCE(excluded.longitude, dams.longitude),
                taluka = COALESCE(excluded.taluka, dams.taluka),
                height_m = COALESCE(dams.height_m, excluded.height_m),
                length_m = COALESCE(dams.length_m, excluded.length_m),
                completion_year = COALESCE(dams.completion_year, excluded.completion_year),
                river = COALESCE(dams.river, excluded.river),
                purpose = COALESCE(dams.purpose, excluded.purpose);
            """, (slug, name_en, name_mr, dist_id, basin_id, ptype, dead, live, gross, wiki_url, lat, lng, taluka, height_m, length_m, comp_year, river, purpose))

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS dam_daily_rainfall (
        dam_id INTEGER NOT NULL REFERENCES dams(dam_id) ON DELETE CASCADE,
        reading_date TEXT NOT NULL CHECK (reading_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        rainfall_mm REAL NOT NULL CHECK (rainfall_mm >= 0),
        PRIMARY KEY (dam_id, reading_date)
    ) STRICT, WITHOUT ROWID;
    """)

    conn.commit()
    conn.close()
    print(f"✅ DBMS Engine ('{DB_FILE}') initialized with 3NF Schema & Master Registries.")

def get_dam_lookup_map():
    """Returns a lookup dictionary mapping raw/damaged dam names to dam_id and metadata."""
    if not REGISTRY_FILE.exists():
        return {}
    with open(REGISTRY_FILE, 'r', encoding='utf-8') as f:
        raw_data = json.load(f)
    registry = [item for item in raw_data if isinstance(item, dict) and 'slug' in item]

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT dam_id, dam_slug FROM dams;")
    slug_to_id = {row['dam_slug']: row['dam_id'] for row in cursor.fetchall()}
    conn.close()

    lookup = {}
    for item in registry:
        did = slug_to_id.get(item['slug'])
        if not did:
            continue
        info = {
            'dam_id': did,
            'slug': item['slug'],
            'en': item['en'],
            'mr': item['mr'],
            'design_live_mcm': float(item.get('live', 100.0)),
            'design_gross_mcm': float(item.get('gross', 110.0))
        }
        lookup[item['slug']] = info
        lookup[item['en'].lower()] = info
        lookup[item['mr'].lower()] = info
        for k in item.get('keys', []):
            lookup[k.lower()] = info

    return lookup

def ingest_records_from_dataframe(df):
    """
    Ingests DataFrame records into dam_daily_logs via ACID-compliant SQLite UPSERT transactions.
    Validates domain assertions and rejects epoch/invalid dates.
    """
    import pandas as pd
    init_db()
    if df.empty:
        print("[!] DataFrame is empty.")
        return 0

    lookup = get_dam_lookup_map()
    conn = get_db_connection()
    cursor = conn.cursor()

    inserted_count = 0

    conn.execute("BEGIN TRANSACTION;")
    try:
        for _, row in df.iterrows():
            slug = str(row.get('dam_slug', '')).strip().lower()
            raw_name = str(row.get('Dam Name', '')).strip()

            info = lookup.get(slug) if slug else None
            if not info and raw_name:
                info = lookup.get(raw_name.lower())
            if not info and 'Dam Name MR' in row:
                info = lookup.get(str(row['Dam Name MR']).strip().lower())
            if not info:
                continue

            dam_id = info['dam_id']
            design_live_mcm = info['design_live_mcm']

            # Date Validation & Epoch Date Elimination
            raw_date = row.get('Report Date') or row.get('reading_date') or row.get('iso_date')
            dt_obj = pd.to_datetime(raw_date, format='%d/%m/%Y', errors='coerce')
            if pd.isnull(dt_obj):
                dt_obj = pd.to_datetime(raw_date, errors='coerce')

            if pd.isnull(dt_obj) or not is_valid_report_date(dt_obj.date()):
                # Reject invalid dates outside valid range [2022-05-03, today+1]
                continue

            reading_date = dt_obj.strftime('%Y-%m-%d')
            reading_time = str(row.get('Report Time', '08:00 AM'))

            # Capacity Domain Validations & Assertions
            try:
                live_mcm = float(row.get('Current Live Storage (MCM)', 0.0))
            except (ValueError, TypeError):
                live_mcm = 0.0

            try:
                gross_mcm = float(row.get('Current Gross Storage (MCM)', live_mcm))
            except (ValueError, TypeError):
                gross_mcm = live_mcm

            # Domain Assertion 1: Avoid inverted capacities
            if gross_mcm < live_mcm:
                gross_mcm = live_mcm

            # Domain Assertion 2: Column realignment check for over-capacity bounds
            if design_live_mcm > 0 and live_mcm > design_live_mcm * 1.5:
                # Potential column index shift anomaly detected - cap or adjust
                live_mcm = min(live_mcm, design_live_mcm)

            # Percentage calculation
            raw_pct = row.get('Current Live Storage (%)')
            if raw_pct is not None and str(raw_pct).strip() != '' and float(raw_pct) > 0:
                storage_pct = float(raw_pct)
            elif design_live_mcm > 0:
                storage_pct = round((live_mcm / design_live_mcm) * 100.0, 2)
            else:
                storage_pct = 0.0

            storage_pct = min(120.0, max(0.0, storage_pct))

            try:
                raw_ly = row.get('Last Year Storage (%)')
                if raw_ly is not None and str(raw_ly).strip() != '' and float(raw_ly) > 0:
                    last_year_pct = min(120.0, float(raw_ly))
                else:
                    last_year_pct = None
            except (ValueError, TypeError):
                last_year_pct = None

            source_pdf = str(row.get('source_pdf') or f"dam_pdf/{dt_obj.strftime('%Y/%m')}/report_{dt_obj.strftime('%d-%m-%Y')}.pdf")

            cursor.execute("""
            INSERT INTO dam_daily_logs (
                dam_id, reading_date, reading_time, live_storage_mcm, 
                gross_storage_mcm, storage_pct, last_year_pct, source_pdf
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(dam_id, reading_date) DO UPDATE SET
                reading_time = excluded.reading_time,
                live_storage_mcm = excluded.live_storage_mcm,
                gross_storage_mcm = excluded.gross_storage_mcm,
                storage_pct = excluded.storage_pct,
                last_year_pct = excluded.last_year_pct,
                source_pdf = excluded.source_pdf;
            """, (dam_id, reading_date, reading_time, live_mcm, gross_mcm, storage_pct, last_year_pct, source_pdf))

            inserted_count += 1

        conn.commit()
    except Exception as e:
        conn.rollback()
        print(f"[!] DBMS Transaction Rollback due to error: {e}")
        raise e
    finally:
        conn.close()

    print(f"✅ Atomic DBMS Ingestion Complete: {inserted_count} records upserted into 'dam_daily_logs'.")
    return inserted_count

def purge_corrupt_logs():
    """Purges corrupt records with invalid dates outside [2022-05-03, tomorrow]."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM dam_daily_logs WHERE reading_date < '2022-05-03' OR reading_date > date('now', '+1 day');")
    purged = cursor.rowcount
    conn.commit()
    conn.close()
    if purged > 0:
        print(f"🧹 Purged {purged} corrupt log records.")
    return purged

def normalize_macro_basin(basin_name: str | None) -> str:
    """Maps detailed sub-basin labels into 5 clean hydrological macro basins."""
    b = (basin_name or "").lower()
    if "godavari" in b or "wainganga" in b or "wardha" in b or "penganga" in b or "pranhita" in b or "manjara" in b or "indravati" in b:
        return "Godavari"
    if "krishna" in b or "bhima" in b or "koyna" in b or "panchganga" in b or "dudhganga" in b or "ghod" in b or "nira" in b or "mutha" in b or "sina" in b:
        return "Krishna"
    if "tapi" in b or "purna" in b or "girna" in b or "panjara" in b or "waghur" in b:
        return "Tapi"
    if "narmada" in b:
        return "Narmada"
    if "west" in b or "kokan" in b or "konkan" in b or "vaitarna" in b or "ulhas" in b or "ambika" in b or "damanganga" in b or "savitri" in b or "kundalika" in b or "tillari" in b:
        return "Konkan / West-Flowing"
    return "Krishna"


def export_decoupled_json():
    """
    Exports 3NF database content into decoupled static JSON files for web serving:
    1. web/data/latest.json: Latest Available Snapshot for all dams (+ coordinates, macro basin, rainfall, source).
    2. web/data/history/{dam_slug}.json: Compact chronological time-series array [{"d", "m", "p", optional "r"}].
    3. web/data/analytics.json: Precomputed movers, depletion forecasts, clusters, and hydrological-year stats.
    4. web/data/feed.xml: Static RSS 2.0 summary and threshold alerts feed.
    """
    init_db()

    WEB_DATA_DIR.mkdir(parents=True, exist_ok=True)
    history_dir = WEB_DATA_DIR / "history"
    history_dir.mkdir(parents=True, exist_ok=True)

    conn = get_db_connection()
    cursor = conn.cursor()

    # Query latest date across all logs
    cursor.execute("SELECT MAX(reading_date) AS max_date FROM dam_daily_logs;")
    max_date_row = cursor.fetchone()
    latest_batch_date = max_date_row['max_date'] if max_date_row and max_date_row['max_date'] else None

    # 1. Generate Latest Snapshot JSON
    sql_latest = """
    SELECT 
        d.dam_id, d.dam_slug, d.dam_name_en, d.dam_name_mr,
        dt.district_name, dv.division_name, b.basin_name,
        d.project_type, d.dead_storage_mcm, d.design_live_mcm, d.design_gross_mcm,
        d.latitude, d.longitude,
        d.taluka, d.nearest_city, d.river, d.completion_year, d.purpose, d.description, d.image_url, d.wikipedia_url, d.height_m, d.length_m,
        l.reading_date, l.reading_time, l.live_storage_mcm, l.gross_storage_mcm,
        l.storage_pct, l.last_year_pct, l.source_pdf,
        rf.rainfall_mm,
        ROUND(d.design_live_mcm - l.live_storage_mcm, 2) AS remaining_capacity_mcm,
        p.reading_date AS prev_date,
        p.live_storage_mcm AS prev_live_mcm
    FROM dams d
    JOIN districts dt ON d.district_id = dt.district_id
    JOIN divisions dv ON dt.division_id = dv.division_id
    JOIN basins b ON d.basin_id = b.basin_id
    LEFT JOIN dam_daily_logs l ON d.dam_id = l.dam_id AND l.reading_date = (
        SELECT MAX(reading_date) FROM dam_daily_logs WHERE dam_id = d.dam_id
    )
    LEFT JOIN dam_daily_logs p ON d.dam_id = p.dam_id AND p.reading_date = (
        SELECT MAX(reading_date) FROM dam_daily_logs WHERE dam_id = d.dam_id AND reading_date < l.reading_date
    )
    LEFT JOIN dam_daily_rainfall rf ON d.dam_id = rf.dam_id AND rf.reading_date = l.reading_date
    ORDER BY d.dam_name_en ASC;
    """
    cursor.execute(sql_latest)
    latest_rows = cursor.fetchall()

    latest_dams = {}
    for r in latest_rows:
        src_pdf = r['source_pdf'] or ''
        source_type = 'api' if src_pdf.startswith('api:') else 'pdf'
        is_stale = bool(r['reading_date'] and latest_batch_date and r['reading_date'] != latest_batch_date)
        latest_dams[r['dam_slug']] = {
            'dam_id': r['dam_id'],
            'slug': r['dam_slug'],
            'name_en': r['dam_name_en'],
            'name_mr': r['dam_name_mr'] or r['dam_name_en'],
            'district': r['district_name'],
            'division': r['division_name'],
            'basin': r['basin_name'],
            'macro_basin': normalize_macro_basin(r['basin_name']),
            'type': r['project_type'],
            'lat': r['latitude'],
            'lng': r['longitude'],
            'taluka': r['taluka'],
            'nearest_city': r['nearest_city'],
            'river': r['river'],
            'year': r['completion_year'],
            'purpose': r['purpose'],
            'description': r['description'],
            'image_url': r['image_url'],
            'wikipedia_url': r['wikipedia_url'],
            'height_m': r['height_m'],
            'length_m': r['length_m'],
            'dead_mcm': r['dead_storage_mcm'],
            'design_live_mcm': r['design_live_mcm'],
            'design_gross_mcm': r['design_gross_mcm'],
            'date': r['reading_date'],
            'time': r['reading_time'] or '08:00 AM',
            'live_mcm': r['live_storage_mcm'] if r['live_storage_mcm'] is not None else 0.0,
            'gross_mcm': r['gross_storage_mcm'] if r['gross_storage_mcm'] is not None else 0.0,
            'pct': r['storage_pct'] if r['storage_pct'] is not None else 0.0,
            'last_year_pct': r['last_year_pct'] if r['last_year_pct'] is not None else None,
            'rainfall_mm': r['rainfall_mm'],
            'source_type': source_type,
            'is_stale': is_stale,
            'remaining_mcm': r['remaining_capacity_mcm'] if r['remaining_capacity_mcm'] is not None else r['design_live_mcm'],
            'prev_date': r['prev_date'],
            'prev_live_mcm': r['prev_live_mcm'] if r['prev_live_mcm'] is not None else None
        }

    snapshot_data = {
        'batch_date': latest_batch_date,
        'total_dams': len(latest_dams),
        'dams': latest_dams
    }

    latest_path = WEB_DATA_DIR / "latest.json"
    with open(latest_path, 'w', encoding='utf-8') as f:
        json.dump(snapshot_data, f, indent=2, ensure_ascii=False)

    # Remove obsolete latest_snapshot.json if exists
    stale_snapshot = WEB_DATA_DIR / "latest_snapshot.json"
    if stale_snapshot.exists():
        stale_snapshot.unlink()

    size_kb = latest_path.stat().st_size / 1024
    print(f"✨ Exported 'web/data/latest.json' ({size_kb:.1f} KB, {len(latest_dams)} dams).")

    # 2. Export list of available distinct dates
    cursor.execute("SELECT DISTINCT reading_date FROM dam_daily_logs WHERE reading_date >= '2022-05-03' ORDER BY reading_date DESC;")
    date_rows = cursor.fetchall()
    available_dates = [r['reading_date'] for r in date_rows if r['reading_date']]
    dates_path = WEB_DATA_DIR / "dates.json"
    with open(dates_path, 'w', encoding='utf-8') as f:
        json.dump(available_dates, f, indent=2, ensure_ascii=False)
    print(f"✨ Exported 'web/data/dates.json' ({len(available_dates)} unique dates).")

    # 3. Export dynamic project metadata (B08.3)
    cursor.execute("SELECT COUNT(*) FROM dams;")
    total_dams = cursor.fetchone()[0]
    cursor.execute("SELECT COUNT(*) FROM divisions;")
    total_divs = cursor.fetchone()[0]
    cursor.execute("SELECT COUNT(*) FROM districts;")
    total_dists = cursor.fetchone()[0]
    cursor.execute("SELECT COUNT(*), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs WHERE reading_date >= '2022-05-03';")
    total_logs, min_d, max_d = cursor.fetchone()

    meta_payload = {
        'dams': total_dams,
        'dams_count': total_dams,
        'divisions': total_divs,
        'divisions_count': total_divs,
        'districts': total_dists,
        'rows': total_logs or 0,
        'records_count': total_logs or 0,
        'days_covered': len(available_dates),
        'days_count': len(available_dates),
        'first_date': min_d,
        'last_date': max_d,
        'generated_at': datetime.now().isoformat()
    }
    meta_path = WEB_DATA_DIR / "meta.json"
    with open(meta_path, 'w', encoding='utf-8') as f:
        json.dump(meta_payload, f, indent=2, ensure_ascii=False)
    print(f"✨ Exported 'web/data/meta.json' ({total_dams} dams, {total_logs:,} rows, {len(available_dates)} days).")

    # 4. Generate per-dam compact history JSON files + analytics payload
    cursor.execute("SELECT dam_id, dam_slug FROM dams;")
    all_dams = cursor.fetchall()

    # Load rainfall map once
    rainfall_map = {}
    for rf_row in cursor.execute("SELECT dam_id, reading_date, rainfall_mm FROM dam_daily_rainfall;").fetchall():
        rainfall_map[(rf_row['dam_id'], rf_row['reading_date'])] = rf_row['rainfall_mm']

    exported_histories = 0
    per_dam_analytics = {}
    movers_24h = []
    movers_7d = []

    # Current hydrological year starts June 1 of latest season
    if latest_batch_date:
        ld_obj = date.fromisoformat(latest_batch_date)
        hydro_start = f"{ld_obj.year if ld_obj.month >= 6 else ld_obj.year - 1}-06-01"
    else:
        hydro_start = "2026-06-01"

    for drow in all_dams:
        did = drow['dam_id']
        slug = drow['dam_slug']

        cursor.execute("""
        SELECT reading_date, live_storage_mcm, gross_storage_mcm, storage_pct, last_year_pct
        FROM dam_daily_logs
        WHERE dam_id = ? AND reading_date >= '2022-05-03'
        ORDER BY reading_date ASC;
        """, (did,))
        hrows = cursor.fetchall()

        history_points = []
        for hr in hrows:
            pt = {
                'd': hr['reading_date'],
                'm': hr['live_storage_mcm'],
                'p': hr['storage_pct']
            }
            rf_val = rainfall_map.get((did, hr['reading_date']))
            if rf_val is not None and rf_val > 0:
                pt['r'] = round(rf_val, 2)
            history_points.append(pt)

        h_path = history_dir / f"{slug}.json"
        with open(h_path, 'w', encoding='utf-8') as f:
            json.dump(history_points, f, separators=(',', ':'), ensure_ascii=False)
        exported_histories += 1

        # Compute per-dam analytics (depletion rates, 7d/24h delta, hydrological year min/max)
        if history_points and slug in latest_dams:
            dmeta = latest_dams[slug]
            cur_pt = history_points[-1]
            cur_dt = date.fromisoformat(cur_pt['d'])
            cur_m = float(cur_pt['m'])
            cur_p = float(cur_pt['p'])

            def _point_near_days_ago(target_days: int):
                target_iso = (cur_dt - timedelta(days=target_days)).isoformat()
                best = None
                for p in reversed(history_points[:-1]):
                    if p['d'] <= target_iso:
                        best = p
                        break
                return best

            p1 = history_points[-2] if len(history_points) >= 2 else None
            p7 = _point_near_days_ago(7)
            p14 = _point_near_days_ago(14)
            p30 = _point_near_days_ago(30)

            d24_m = round(cur_m - float(p1['m']), 2) if p1 else None
            d24_p = round(cur_p - float(p1['p']), 2) if p1 else None
            d7_m = round(cur_m - float(p7['m']), 2) if p7 else None
            d7_p = round(cur_p - float(p7['p']), 2) if p7 else None

            if d24_p is not None and p1['d'] >= (cur_dt - timedelta(days=2)).isoformat():
                movers_24h.append({
                    'slug': slug, 'name': dmeta['name_en'], 'district': dmeta['district'],
                    'pct': cur_p, 'live_mcm': cur_m, 'delta_mcm': d24_m, 'delta_pp': d24_p,
                })
            if d7_p is not None:
                movers_7d.append({
                    'slug': slug, 'name': dmeta['name_en'], 'district': dmeta['district'],
                    'pct': cur_p, 'live_mcm': cur_m, 'delta_mcm': d7_m, 'delta_pp': d7_p,
                })

            def _rate_per_day(anchor_pt):
                if not anchor_pt:
                    return None
                span = (cur_dt - date.fromisoformat(anchor_pt['d'])).days
                if span <= 0:
                    return None
                return round((cur_m - float(anchor_pt['m'])) / span, 3)

            rate_14d = _rate_per_day(p14)
            rate_30d = _rate_per_day(p30)
            active_rate = rate_30d if rate_30d is not None else rate_14d
            days_left = int(round(cur_m / abs(active_rate))) if (active_rate is not None and active_rate < -0.02 and cur_m > 0) else None

            hydro_pts = [p for p in history_points if p['d'] >= hydro_start]
            hydro_min = min(hydro_pts, key=lambda x: x['p']) if hydro_pts else None
            hydro_max = max(hydro_pts, key=lambda x: x['p']) if hydro_pts else None

            per_dam_analytics[slug] = {
                'delta_24h_mcm': d24_m,
                'delta_24h_pp': d24_p,
                'delta_7d_mcm': d7_m,
                'delta_7d_pp': d7_p,
                'rate_14d_mcm': rate_14d,
                'rate_30d_mcm': rate_30d,
                'days_left': days_left,
                'hydro_start': hydro_start,
                'hydro_min_date': hydro_min['d'] if hydro_min else None,
                'hydro_min_pct': hydro_min['p'] if hydro_min else None,
                'hydro_max_date': hydro_max['d'] if hydro_max else None,
                'hydro_max_pct': hydro_max['p'] if hydro_max else None,
            }

    # City Water Supply Clusters
    cluster_defs = [
        ('pune_khadakwasla', 'Pune Water Supply (Khadakwasla Complex)', 'Pune', ['khadakwasla', 'panshet', 'varasgaon', 'temghar']),
        ('mumbai_wrd_lakes', 'Mumbai WRD Supply Lakes (5 Major)', 'Mumbai / Konkan', ['bhatsa', 'middle-vaitarna', 'modak-sagar', 'tansa', 'upper-vaitarna']),
        ('marathwada_lifeline', 'Marathwada Lifeline Cluster', 'Sambhajinagar / Beed', ['jayakwadi', 'majalgaon', 'manjara', 'yeldari', 'siddeshwar']),
        ('nagpur_urban', 'Nagpur Urban Supply Cluster', 'Nagpur', ['totladoh', 'kamthi-khairy', 'wadgaon']),
    ]
    clusters_out = []
    for cid, cname, csub, cslugs in cluster_defs:
        live_sum = 0.0
        des_sum = 0.0
        d7_sum = 0.0
        d7_has = False
        member_items = []
        for s in cslugs:
            dm = latest_dams.get(s)
            if not dm:
                continue
            live_sum += float(dm['live_mcm'] or 0)
            des_sum += float(dm['design_live_mcm'] or 0)
            pa = per_dam_analytics.get(s, {})
            if pa.get('delta_7d_mcm') is not None:
                d7_sum += pa['delta_7d_mcm']
                d7_has = True
            member_items.append({'slug': s, 'name': dm['name_en'], 'pct': dm['pct'], 'live_mcm': dm['live_mcm']})
        pct_agg = round(100.0 * live_sum / des_sum, 2) if des_sum > 0 else 0.0
        clusters_out.append({
            'id': cid,
            'name': cname,
            'subtitle': csub,
            'slugs': cslugs,
            'live_mcm': round(live_sum, 2),
            'design_live_mcm': round(des_sum, 2),
            'pct': pct_agg,
            'delta_7d_pp': round(100.0 * d7_sum / des_sum, 2) if (d7_has and des_sum > 0) else None,
            'dams': member_items,
        })

    spill_watch = sorted(
        [{'slug': s, 'name': d['name_en'], 'district': d['district'], 'pct': d['pct'], 'live_mcm': d['live_mcm']}
         for s, d in latest_dams.items() if float(d['pct'] or 0) >= 95.0],
        key=lambda x: x['pct'], reverse=True
    )
    scarcity_watch = sorted(
        [{'slug': s, 'name': d['name_en'], 'district': d['district'], 'pct': d['pct'], 'live_mcm': d['live_mcm']}
         for s, d in latest_dams.items() if float(d['pct'] or 0) <= 20.0],
        key=lambda x: x['pct']
    )

    analytics_payload = {
        'batch_date': latest_batch_date,
        'hydro_year_start': hydro_start,
        'movers_24h': {
            'gainers': sorted([m for m in movers_24h if m['delta_pp'] > 0], key=lambda x: x['delta_pp'], reverse=True)[:5],
            'losers': sorted([m for m in movers_24h if m['delta_pp'] < 0], key=lambda x: x['delta_pp'])[:5],
        },
        'movers_7d': {
            'gainers': sorted([m for m in movers_7d if m['delta_pp'] > 0], key=lambda x: x['delta_pp'], reverse=True)[:5],
            'losers': sorted([m for m in movers_7d if m['delta_pp'] < 0], key=lambda x: x['delta_pp'])[:5],
        },
        'spill_watch': spill_watch,
        'scarcity_watch': scarcity_watch,
        'clusters': clusters_out,
        'per_dam': per_dam_analytics,
    }
    with open(WEB_DATA_DIR / "analytics.json", 'w', encoding='utf-8') as f:
        json.dump(analytics_payload, f, separators=(',', ':'), ensure_ascii=False)
    print(f"✨ Exported 'web/data/analytics.json' ({len(clusters_out)} clusters, {len(spill_watch)} spill / {len(scarcity_watch)} scarcity alerts).")

    # 4b. Export aggregate storage trends for Total Maharashtra ('ALL') and each of the 6 Divisions
    region_trends = {'ALL': []}
    cursor.execute("""
        SELECT dv.division_name, l.reading_date,
               ROUND(SUM(l.live_storage_mcm), 2) AS live_mcm,
               ROUND(SUM(d.design_live_mcm), 2) AS design_live_mcm,
               COUNT(*) AS dams_reporting
        FROM dam_daily_logs l
        JOIN dams d USING (dam_id)
        JOIN districts dt ON d.district_id = dt.district_id
        JOIN divisions dv ON dt.division_id = dv.division_id
        WHERE l.reading_date >= '2022-05-03'
        GROUP BY dv.division_name, l.reading_date
        ORDER BY l.reading_date ASC;
    """)
    all_agg = {}
    for row in cursor.fetchall():
        div = row['division_name']
        dt_s = row['reading_date']
        live_v = float(row['live_mcm'] or 0.0)
        des_v = float(row['design_live_mcm'] or 0.0)
        n_v = int(row['dams_reporting'] or 0)
        pct_v = round(100.0 * live_v / des_v, 2) if des_v > 0 else 0.0
        region_trends.setdefault(div, []).append({'d': dt_s, 'm': live_v, 'c': des_v, 'p': pct_v, 'n': n_v})
        if dt_s not in all_agg:
            all_agg[dt_s] = [0.0, 0.0, 0]
        all_agg[dt_s][0] += live_v
        all_agg[dt_s][1] += des_v
        all_agg[dt_s][2] += n_v

    for dt_s in sorted(all_agg.keys()):
        lv, dv, nv = all_agg[dt_s]
        region_trends['ALL'].append({
            'd': dt_s,
            'm': round(lv, 2),
            'c': round(dv, 2),
            'p': round(100.0 * lv / dv, 2) if dv > 0 else 0.0,
            'n': nv,
        })

    with open(WEB_DATA_DIR / "region_trends.json", 'w', encoding='utf-8') as f:
        json.dump(region_trends, f, separators=(',', ':'), ensure_ascii=False)
    print(f"✨ Exported 'web/data/region_trends.json' ({len(region_trends)} series, {len(region_trends['ALL'])} days).")

    # 4c. Export dam_daily_calculated separately (NEVER merged into latest.json, history/*.json, or region_trends.json!)
    import shutil
    old_est_dir = WEB_DATA_DIR / "estimates"
    if old_est_dir.exists():
        shutil.rmtree(old_est_dir, ignore_errors=True)
    calc_dir = WEB_DATA_DIR / "calculated"
    calc_dir.mkdir(parents=True, exist_ok=True)
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='dam_daily_calculated';")
    if cursor.fetchone():
        slug_by_id = {drow['dam_id']: drow['dam_slug'] for drow in all_dams}
        calc_by_slug = {slug: [] for slug in slug_by_id.values()}
        calc_rows_all = cursor.execute("""
            SELECT dam_id, date, value, method
            FROM dam_daily_calculated
            WHERE date >= '2022-05-03'
            ORDER BY dam_id, date ASC;
        """).fetchall()
        for cr in calc_rows_all:
            sl = slug_by_id.get(cr['dam_id'])
            if sl:
                calc_by_slug[sl].append({'d': cr['date'], 'p': round(float(cr['value']), 2), 'met': cr['method']})
        for sl, pts in calc_by_slug.items():
            cp = calc_dir / f"{sl}.json"
            if pts:
                with open(cp, 'w', encoding='utf-8') as f:
                    json.dump(pts, f, separators=(',', ':'), ensure_ascii=False)
            elif cp.exists():
                cp.unlink()

        div_caps = {}
        div_of_dam = {}
        cap_of_dam = {}
        for r in cursor.execute("""
            SELECT d.dam_id, dv.division_name, d.design_live_mcm
            FROM dams d
            JOIN districts dt ON d.district_id = dt.district_id
            JOIN divisions dv ON dt.division_id = dv.division_id;
        """).fetchall():
            did_i = r['dam_id']
            dv_n = r['division_name']
            cap_v = float(r['design_live_mcm'] or 0.0)
            div_of_dam[did_i] = dv_n
            cap_of_dam[did_i] = cap_v
            div_caps[dv_n] = div_caps.get(dv_n, 0.0) + cap_v
        div_caps['ALL'] = sum(div_caps.values())

        official_dates_by_key = {k: {p['d'] for p in pts} for k, pts in region_trends.items()}
        calc_dates = sorted({cr['date'] for cr in calc_rows_all})
        region_calculated = {k: [] for k in official_dates_by_key}
        if calc_dates:
            calc_by_date_dam = {}
            for cr in calc_rows_all:
                calc_by_date_dam.setdefault(cr['date'], {})[cr['dam_id']] = float(cr['value'])
            placeholders = ",".join("?" for _ in calc_dates)
            real_on_calc = {}
            for rr in cursor.execute(
                f"SELECT reading_date, dam_id, storage_pct FROM dam_daily_logs WHERE reading_date IN ({placeholders});",
                calc_dates
            ).fetchall():
                real_on_calc.setdefault(rr['reading_date'], {})[rr['dam_id']] = float(rr['storage_pct'])

            for d_s in calc_dates:
                c_map = calc_by_date_dam.get(d_s, {})
                real_map = real_on_calc.get(d_s, {})
                for key in list(region_calculated.keys()):
                    if d_s in official_dates_by_key.get(key, set()):
                        continue
                    live_sum = 0.0
                    cap_sum = 0.0
                    n_calc = 0
                    n_real = 0
                    for did_i, cap_v in cap_of_dam.items():
                        if key != 'ALL' and div_of_dam.get(did_i) != key:
                            continue
                        if did_i in real_map:
                            live_sum += (real_map[did_i] / 100.0) * cap_v
                            cap_sum += cap_v
                            n_real += 1
                        elif did_i in c_map:
                            live_sum += (c_map[did_i] / 100.0) * cap_v
                            cap_sum += cap_v
                            n_calc += 1
                    total_cap = div_caps.get(key, 0.0)
                    if n_calc > 0 and total_cap > 0 and (cap_sum / total_cap) >= 0.80:
                        region_calculated[key].append({
                            'd': d_s,
                            'p': round(100.0 * live_sum / cap_sum, 2),
                            'n_calc': n_calc,
                            'n_real': n_real,
                        })

        with open(calc_dir / "region_calculated.json", 'w', encoding='utf-8') as f:
            json.dump(region_calculated, f, separators=(',', ':'), ensure_ascii=False)
        non_empty_slugs = sum(1 for v in calc_by_slug.values() if v)
        print(f"✨ Exported 'web/data/calculated/' ({len(calc_rows_all):,} calculated rows across {non_empty_slugs} dams, {len(region_calculated['ALL'])} state-gap dates).")

    # 5. Export static RSS 2.0 feed (web/data/feed.xml)
    state_live = sum(float(d['live_mcm'] or 0) for d in latest_dams.values())
    state_des = sum(float(d['design_live_mcm'] or 0) for d in latest_dams.values())
    state_pct = round(100.0 * state_live / state_des, 2) if state_des > 0 else 0.0
    from xml.sax.saxutils import escape as xml_escape
    pub_rfc = datetime.now().strftime("%a, %d %b %Y %H:%M:%S +0530")
    rss_items = [
        f"""    <item>
      <title>{xml_escape(f"Maharashtra Reservoir Summary ({latest_batch_date}): {state_pct}% Full")}</title>
      <link>https://psdtech07-pixel.github.io/Dam-Database/</link>
      <guid isPermaLink="false">summary-{latest_batch_date}</guid>
      <pubDate>{pub_rfc}</pubDate>
      <description>{xml_escape(f"Total Live Storage: {state_live:,.1f} / {state_des:,.1f} MCM ({state_pct}%). Spill watch (>=95%): {len(spill_watch)} dams. Scarcity watch (<=20%): {len(scarcity_watch)} dams.")}</description>
    </item>"""
    ]
    for alert in (spill_watch[:5] + scarcity_watch[:5]):
        kind = "Spill Watch (>=95%)" if alert['pct'] >= 95.0 else "Scarcity Watch (<=20%)"
        rss_items.append(
            f"""    <item>
      <title>{xml_escape(f"{kind}: {alert['name']} ({alert['district']}) at {alert['pct']}%")}</title>
      <link>https://psdtech07-pixel.github.io/Dam-Database/#/dam/{xml_escape(alert['slug'])}</link>
      <guid isPermaLink="false">alert-{latest_batch_date}-{xml_escape(alert['slug'])}</guid>
      <pubDate>{pub_rfc}</pubDate>
      <description>{xml_escape(f"{alert['name']} in {alert['district']} district is at {alert['pct']}% live capacity ({alert['live_mcm']} MCM).")}</description>
    </item>"""
        )
    rss_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0">\n'
        '  <channel>\n'
        '    <title>Maharashtra Dam Water Storage Alerts</title>\n'
        '    <link>https://psdtech07-pixel.github.io/Dam-Database/</link>\n'
        '    <description>Daily reservoir storage summary and threshold alerts for 138 major dams in Maharashtra.</description>\n'
        + "\n".join(rss_items) + "\n"
        '  </channel>\n'
        '</rss>\n'
    )
    (WEB_DATA_DIR / "feed.xml").write_text(rss_xml, encoding='utf-8')
    print("✨ Exported 'web/data/feed.xml' RSS alerts feed.")

    # Clean up orphan history files (B07.3)
    valid_slugs = set(drow['dam_slug'] for drow in all_dams)
    deleted_orphans = 0
    for f in history_dir.glob("*.json"):
        if f.stem not in valid_slugs:
            f.unlink()
            deleted_orphans += 1
    if deleted_orphans > 0:
        print(f"🧹 Cleaned up {deleted_orphans} orphan history files in 'web/data/history/'.")

    conn.close()
    print(f"✨ Exported {exported_histories} decoupled dam time-series files to 'web/data/history/*.json'.")

def inspect_db():
    """Prints comprehensive database health check and statistics."""
    conn = get_db_connection()
    c = conn.cursor()
    
    c.execute("SELECT count(*) FROM divisions;")
    div_count = c.fetchone()[0]
    c.execute("SELECT count(*) FROM districts;")
    dist_count = c.fetchone()[0]
    c.execute("SELECT count(*) FROM basins;")
    basin_count = c.fetchone()[0]
    c.execute("SELECT count(*) FROM dams;")
    dam_count = c.fetchone()[0]
    c.execute("SELECT count(*), min(reading_date), max(reading_date) FROM dam_daily_logs;")
    log_count, min_date, max_date = c.fetchone()
    c.execute("SELECT count(DISTINCT reading_date) FROM dam_daily_logs;")
    unique_dates = c.fetchone()[0]
    
    print("=" * 60)
    print("📊 3NF RELATIONAL DBMS HEALTH CHECK & SUMMARY")
    print("=" * 60)
    print(f"📁 Database Path       : {DB_FILE}")
    print(f"🏛️  Divisions           : {div_count}")
    print(f"📍 Districts           : {dist_count}")
    print(f"🌊 River Basins        : {basin_count}")
    print(f"🏗️  Monitored Dams      : {dam_count}")
    print(f"📈 Total Daily Logs    : {log_count:,} records")
    print(f"📅 Historical Range    : {min_date} to {max_date} ({unique_dates} unique days)")
    print("-" * 60)
    print("🏆 Top 5 Largest Reservoirs by Live Storage Capacity:")
    c.execute("""
        SELECT d.dam_name_en, dt.district_name, dv.division_name, d.design_live_mcm
        FROM dams d
        JOIN districts dt ON d.district_id = dt.district_id
        JOIN divisions dv ON dt.division_id = dv.division_id
        ORDER BY d.design_live_mcm DESC LIMIT 5;
    """)
    for r in c.fetchall():
        print(f"   • {r['dam_name_en']:<22} ({r['district_name']}, {r['division_name']}): {r['design_live_mcm']:>8.2f} MCM")
    print("-" * 60)
    print("💧 Latest Pune Lifeline Dams Status:")
    c.execute("""
        SELECT d.dam_name_en, l.reading_date, l.live_storage_mcm, d.design_live_mcm, l.storage_pct, l.last_year_pct
        FROM dams d
        JOIN dam_daily_logs l ON d.dam_id = l.dam_id AND l.reading_date = (SELECT max(reading_date) FROM dam_daily_logs WHERE dam_id = d.dam_id)
        WHERE d.dam_slug IN ('khadakwasla', 'panshet', 'varasgaon', 'temghar', 'pavana', 'mulshi', 'mulshi-tata')
        ORDER BY d.dam_name_en;
    """)
    for r in c.fetchall():
        print(f"   • {r['dam_name_en']:<15} [{r['reading_date']}]: {r['live_storage_mcm']:>6.2f} / {r['design_live_mcm']:>6.2f} MCM ({r['storage_pct']:>5.1f}%) YoY={r['last_year_pct'] or 0:>5.1f}%")
    print("=" * 60)
    conn.close()

def generate_report():
    """Prints recent ingest runs and quarantine counts by reason (B09)."""
    conn = get_db_connection()
    c = conn.cursor()

    print("=" * 65)
    print("📋 RECENT INGEST RUNS (LAST 7)")
    print("=" * 65)
    c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='ingest_runs';")
    if not c.fetchone():
        print("Table 'ingest_runs' does not exist in this database.")
    else:
        c.execute("""
            SELECT run_id, report_date, source_pdf, rows_parsed, rows_ingested,
                   rows_quarantined, rows_unmatched, status, finished_at
            FROM ingest_runs ORDER BY run_id DESC LIMIT 7;
        """)
        runs = c.fetchall()
        for r in runs:
            print(f"Run #{r['run_id']} | Date: {r['report_date']} | Status: {r['status']} | Ingested: {r['rows_ingested']}/{r['rows_parsed']} | Quarantined: {r['rows_quarantined']} | Finished: {r['finished_at']}")

    print("\n" + "=" * 65)
    print("⚠️ INGEST QUARANTINE COUNTS BY REASON")
    print("=" * 65)
    c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='ingest_quarantine';")
    if not c.fetchone():
        print("Table 'ingest_quarantine' does not exist in this database.")
    else:
        c.execute("""
            SELECT reason, COUNT(*) as cnt
            FROM ingest_quarantine
            GROUP BY reason
            ORDER BY cnt DESC;
        """)
        reasons = c.fetchall()
        for row in reasons:
            print(f"  • {row['reason']:<25}: {row['cnt']} records")

    print("=" * 65)
    conn.close()

if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == '--inspect':
        inspect_db()
    elif len(sys.argv) > 1 and sys.argv[1] == '--report':
        generate_report()
    else:
        init_db()
        export_decoupled_json()
