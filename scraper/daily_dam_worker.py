import os
import sys
import time
import sqlite3
import argparse
from datetime import datetime, date, timedelta

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE_DIR, 'scraper'))
sys.path.insert(0, os.path.join(BASE_DIR, 'database'))

import pravah_client

DB_PATH = os.path.join(BASE_DIR, 'database', 'pune_dams.db')


def _get_recent_coverage(target_date_str, days):
    """Returns (expected_dams, missing_dates, latest_count) from SQLite."""
    conn = sqlite3.connect(DB_PATH)
    try:
        expected_dams = conn.execute("SELECT COUNT(*) FROM dams;").fetchone()[0]
        target_dt = date.fromisoformat(target_date_str)
        start_dt = target_dt - timedelta(days=max(0, days - 1))
        rows = dict(
            conn.execute(
                """
                SELECT reading_date, COUNT(*)
                FROM dam_daily_logs
                WHERE reading_date BETWEEN ? AND ?
                GROUP BY reading_date;
                """,
                (start_dt.isoformat(), target_dt.isoformat()),
            ).fetchall()
        )
    finally:
        conn.close()

    missing_or_partial = []
    d = start_dt
    while d <= target_dt:
        ds = d.isoformat()
        if rows.get(ds, 0) < expected_dams:
            missing_or_partial.append((ds, rows.get(ds, 0)))
        d += timedelta(days=1)

    return expected_dams, missing_or_partial, rows.get(target_date_str, 0)


def _insert_api_records(records):
    """
    Appends validated Pravah API records into dam_daily_logs using INSERT OR IGNORE
    so existing historical readings are never overwritten and duplicates are prevented.
    Also records non-null catchment rainfall_mm into dam_daily_rainfall.
    """
    if not records:
        return 0, 0

    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys = ON;")
    inserted = 0
    skipped = 0
    try:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS dam_daily_rainfall (
            dam_id INTEGER NOT NULL REFERENCES dams(dam_id) ON DELETE CASCADE,
            reading_date TEXT NOT NULL CHECK (reading_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
            rainfall_mm REAL NOT NULL CHECK (rainfall_mm >= 0),
            PRIMARY KEY (dam_id, reading_date)
        ) STRICT, WITHOUT ROWID;
        """)
        slug_to_id = {
            row[1]: row[0]
            for row in conn.execute("SELECT dam_id, dam_slug FROM dams;").fetchall()
        }
        conn.execute("BEGIN TRANSACTION;")
        for rec in records:
            dam_id = slug_to_id.get(rec['dam_slug'])
            if not dam_id:
                skipped += 1
                continue
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO dam_daily_logs (
                    dam_id, reading_date, reading_time,
                    live_storage_mcm, gross_storage_mcm,
                    storage_pct, last_year_pct, source_pdf
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    dam_id,
                    rec['reading_date'],
                    rec.get('reading_time'),
                    rec['live_storage_mcm'],
                    rec['gross_storage_mcm'],
                    rec['storage_pct'],
                    rec.get('last_year_pct'),
                    rec['source_pdf'],
                ),
            )
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1

            rain_val = rec.get('rainfall_mm')
            if rain_val is not None and rain_val >= 0:
                conn.execute(
                    "INSERT OR REPLACE INTO dam_daily_rainfall (dam_id, reading_date, rainfall_mm) VALUES (?, ?, ?);",
                    (dam_id, rec['reading_date'], float(rain_val)),
                )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return inserted, skipped


def _insert_pdf_gaps_only(df):
    """
    Inserts records parsed from WRD PDFs using INSERT OR IGNORE so verified
    Pravah API readings for today and existing historical rows are preserved.
    """
    if df is None or df.empty:
        return 0

    import db_manager

    lookup = db_manager.get_dam_lookup_map()
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys = ON;")
    inserted = 0
    try:
        conn.execute("BEGIN TRANSACTION;")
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

            raw_date = str(row.get('Report Date') or row.get('reading_date') or '').strip()
            try:
                dt_obj = datetime.strptime(raw_date, '%Y-%m-%d').date()
            except ValueError:
                try:
                    dt_obj = datetime.strptime(raw_date, '%d/%m/%Y').date()
                except ValueError:
                    continue
            if not db_manager.is_valid_report_date(dt_obj):
                continue

            reading_date = dt_obj.isoformat()
            reading_time = str(row.get('Report Time', '08:00 AM'))
            design_live = info['design_live_mcm']

            try:
                live_mcm = float(row.get('Current Live Storage (MCM)', 0.0))
            except (ValueError, TypeError):
                continue
            try:
                gross_mcm = float(row.get('Current Gross Storage (MCM)', live_mcm))
            except (ValueError, TypeError):
                gross_mcm = live_mcm
            if gross_mcm < live_mcm:
                gross_mcm = live_mcm

            raw_pct = row.get('Current Live Storage (%)')
            try:
                storage_pct = float(raw_pct) if raw_pct is not None and str(raw_pct).strip() != '' else None
            except (ValueError, TypeError):
                storage_pct = None
            if storage_pct is None or storage_pct == 0.0:
                storage_pct = round((live_mcm / design_live) * 100.0, 2) if design_live > 0 else 0.0
            storage_pct = min(120.0, max(0.0, storage_pct))

            try:
                raw_ly = row.get('Last Year Storage (%)')
                last_year_pct = min(120.0, float(raw_ly)) if raw_ly is not None and str(raw_ly).strip() != '' and float(raw_ly) > 0 else None
            except (ValueError, TypeError):
                last_year_pct = None

            source_pdf = str(row.get('source_pdf') or f"dam_pdf/{dt_obj.strftime('%Y/%m')}/report_{dt_obj.strftime('%d-%m-%Y')}.pdf")
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO dam_daily_logs (
                    dam_id, reading_date, reading_time,
                    live_storage_mcm, gross_storage_mcm,
                    storage_pct, last_year_pct, source_pdf
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (info['dam_id'], reading_date, reading_time, live_mcm, gross_mcm, storage_pct, last_year_pct, source_pdf),
            )
            if cur.rowcount == 1:
                inserted += 1
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return inserted


def _export_web_json():
    import db_manager
    db_manager.export_decoupled_json()


def run_daily_job(days=5, use_api=True, pdf_fallback=True, target_date=None):
    target = target_date or pravah_client.today_ist()
    now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    print(f"[{now_str}] 🚀 Starting daily dam data collection (target={target}, days={days}, use_api={use_api})...")

    api_ok = False
    api_inserted = 0
    pdf_inserted = 0
    any_succeeded = False

    try:
        # 1. Primary path: Pravah-AI public API (fast gzip JSON, ~2s)
        all_snapshot_out = os.path.join(BASE_DIR, 'web', 'data', 'all_dams_latest.json')
        if use_api:
            try:
                fresh_recs, stale_recs, meta = pravah_client.fetch_pravah_records(
                    target_date=target,
                    all_snapshot_out=all_snapshot_out,
                )
                print(
                    f"[*] Pravah API: HTTP {meta['http_status']} in {meta['elapsed_ms']}ms "
                    f"({meta['content_encoding']}, {meta['compressed_bytes']}B) | "
                    f"top_date={meta['top_level_date']} (ignored) | "
                    f"total={meta['total_rows']} | matched={meta['matched_count']}/{meta['canonical_count']} | "
                    f"fresh({target})={meta['fresh_count']} | stale={meta['stale_count']} | "
                    f"rejected={meta['rejected_count']}"
                )
                if meta['unmatched_slugs']:
                    print(f"[WARN] Unmatched canonical dams in Pravah API: {meta['unmatched_slugs']}", file=sys.stderr)
                if meta['rejected']:
                    print(f"[WARN] Rejected Pravah API records: {meta['rejected']}", file=sys.stderr)
                if stale_recs:
                    sample_stale = [f"{r['dam_slug']}({r['api_date']})" for r in stale_recs[:8]]
                    print(f"[*] Stale API dams skipped ({len(stale_recs)}): {', '.join(sample_stale)}")

                api_inserted, api_skipped = _insert_api_records(fresh_recs)
                print(f"[*] Pravah API DB insert: {api_inserted} inserted, {api_skipped} already present.")
                api_ok = meta['fresh_count'] > 0
                if api_ok:
                    any_succeeded = True
            except Exception as api_err:
                print(f"[WARN] Pravah API failed: {api_err}", file=sys.stderr)

        # 2. Check recent window coverage; invoke WRD PDF fallback only if needed
        expected_dams, missing_or_partial, today_count = _get_recent_coverage(target, days)
        need_pdf = (not use_api) or (not api_ok) or bool(missing_or_partial)

        if need_pdf and pdf_fallback:
            reasons = []
            if not use_api:
                reasons.append("pdf-only mode")
            elif not api_ok:
                reasons.append("API unavailable or 0 fresh records")
            if missing_or_partial:
                desc = ", ".join(f"{d}({c}/{expected_dams})" for d, c in missing_or_partial)
                reasons.append(f"gaps in recent window: {desc}")
            print(f"[*] Running WRD PDF fallback ({'; '.join(reasons)})...")

            import fetch_dam_data
            df = fetch_dam_data.fetch_multi_dam_data(days=days)
            if df.empty:
                print("[WARN] No dam records extracted from WRD PDF bulletins in fallback run.", file=sys.stderr)
            else:
                print(f"[*] Extracted {len(df)} dam reading rows from WRD PDF bulletins.")
                if use_api and api_ok:
                    # Preserve fresh verified Pravah API records for today and existing history
                    pdf_inserted = _insert_pdf_gaps_only(df)
                    print(f"[*] PDF fallback gap-fill: {pdf_inserted} missing records inserted (existing/API rows preserved).")
                else:
                    # Pure PDF mode or full API outage: keep legacy save behavior via gap-safe upsert
                    pdf_inserted = _insert_pdf_gaps_only(df)
                    print(f"[*] PDF ingestion complete: {pdf_inserted} records inserted.")
                any_succeeded = True
        elif need_pdf and not pdf_fallback:
            print(
                f"[*] Skipping PDF fallback (--no-pdf-fallback). "
                f"Coverage on {target}: {today_count}/{expected_dams}.",
            )
        else:
            print(f"[*] Complete {expected_dams}/{expected_dams} coverage across last {days} days — PDF download skipped.")

        if not any_succeeded:
            print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] ❌ Neither Pravah API nor WRD PDF fallback succeeded.", file=sys.stderr)
            return False

        # 3. Export decoupled web JSON snapshots
        _export_web_json()
        print(
            f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] ✅ Daily dam data job finished "
            f"(api_inserted={api_inserted}, pdf_inserted={pdf_inserted})."
        )
        return True
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] ❌ Daily job encountered error: {e}", file=sys.stderr)
        return False


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description="Daily Dam Data Worker for Maharashtra Reservoirs")
    parser.add_argument('--once', action='store_true', help="Run job once and exit (ideal for cron / CI)")
    parser.add_argument('--days', type=int, default=5, help="Number of recent days to check/reconcile (default: 5)")
    parser.add_argument('--date', type=str, default=None, help="Target date YYYY-MM-DD (default: today IST)")
    parser.add_argument('--pdf-only', action='store_true', help="Skip Pravah API and run WRD PDF scraper only")
    parser.add_argument('--no-pdf-fallback', action='store_true', help="Disable automatic WRD PDF fallback")
    args = parser.parse_args()

    job_kwargs = dict(
        days=args.days,
        use_api=not args.pdf_only,
        pdf_fallback=not args.no_pdf_fallback,
        target_date=args.date,
    )

    if args.once:
        success = run_daily_job(**job_kwargs)
        if not success:
            sys.exit(1)
    else:
        success = run_daily_job(**job_kwargs)
        if not success:
            print("[!] Initial daily run encountered issues. Waiting for next scheduled trigger...", file=sys.stderr)
        try:
            import schedule
            schedule.every().day.at("08:30").do(run_daily_job, **job_kwargs)
            schedule.every().day.at("14:30").do(run_daily_job, **job_kwargs)
            print("[*] Worker daemon running. Scheduled daily at 08:30 AM and 02:30 PM. Press Ctrl+C to stop.")
            while True:
                schedule.run_pending()
                time.sleep(60)
        except ImportError:
            print("[!] 'schedule' library not installed for daemon mode. Run with '--once' or install schedule: 'pip install schedule'")
