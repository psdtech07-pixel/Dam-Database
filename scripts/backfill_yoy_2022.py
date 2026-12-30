"""Derive 2022-05-03 to 2023-05-02 daily readings from WRD's official last_year_pct column.

Every WRD daily report between 2023-05-03 and 2024-05-02 includes an official
'Last Year (%)' (`last_year_pct`) column for each reservoir. Shifting those
exact observations back one calendar year reconstructs daily reservoir levels
for 2022-05-03..2023-05-02 without fabricating data.

Derived rows are inserted via `INSERT OR IGNORE` (never overwriting direct
PDF/API readings) and tagged with `source_pdf = 'derived_yoy:' + <source_pdf>`.
Leap day 2024-02-29 is skipped because 2023-02-29 does not exist.
"""

from __future__ import annotations

import os
import sqlite3
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from database import db_manager


def backfill_from_last_year_pct(db_path: str | None = None) -> dict:
    conn = sqlite3.connect(db_path) if db_path else db_manager.get_db_connection()
    conn.execute("PRAGMA foreign_keys = ON;")
    cur = conn.cursor()

    before_total, before_min, before_max = cur.execute(
        "SELECT COUNT(*), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs;"
    ).fetchone()

    rows = cur.execute(
        """
        SELECT l.dam_id, l.reading_date, l.last_year_pct, l.source_pdf,
               d.design_live_mcm, COALESCE(d.dead_storage_mcm, 0.0)
        FROM dam_daily_logs l
        JOIN dams d ON l.dam_id = d.dam_id
        WHERE l.reading_date BETWEEN '2023-05-03' AND '2024-05-02'
          AND l.last_year_pct IS NOT NULL
          AND l.last_year_pct > 0
          AND d.design_live_mcm > 0
        ORDER BY l.reading_date ASC, l.dam_id ASC
        """
    ).fetchall()

    to_insert = []
    skipped_leap = 0
    touched_dates: set[str] = set()

    for dam_id, reading_date, ly_pct, source_pdf, design_live, dead_mcm in rows:
        d = date.fromisoformat(reading_date)
        if d.month == 2 and d.day == 29:
            skipped_leap += 1
            continue
        prev_d = date(d.year - 1, d.month, d.day).isoformat()
        if not ("2022-05-03" <= prev_d <= "2023-05-02"):
            continue
        pct = round(float(ly_pct), 2)
        live = round(float(design_live) * float(ly_pct) / 100.0, 2)
        gross = round(live + float(dead_mcm), 2)
        src = source_pdf if (source_pdf or "").startswith("derived_yoy:") else f"derived_yoy:{source_pdf or 'wrd'}"
        to_insert.append((dam_id, prev_d, None, live, gross, pct, None, src))
        touched_dates.add(prev_d)

    changes_before = conn.total_changes
    cur.executemany(
        """
        INSERT OR IGNORE INTO dam_daily_logs (
            dam_id, reading_date, reading_time,
            live_storage_mcm, gross_storage_mcm, storage_pct,
            last_year_pct, source_pdf
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        to_insert,
    )
    inserted = conn.total_changes - changes_before

    for dt_str in sorted(touched_dates):
        cnt = cur.execute(
            "SELECT COUNT(*) FROM dam_daily_logs WHERE reading_date = ?;", (dt_str,)
        ).fetchone()[0]
        status = "OK" if cnt >= 130 else "PARTIAL"
        cur.execute(
            """
            INSERT OR REPLACE INTO report_calendar (report_date, status, dams_reported, note)
            VALUES (?, ?, ?, ?)
            """,
            (dt_str, status, cnt, "Derived from WRD next-year official last_year_pct column"),
        )

    conn.commit()
    after_total, after_min, after_max = cur.execute(
        "SELECT COUNT(*), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs;"
    ).fetchone()
    conn.close()

    return {
        "candidates": len(rows),
        "prepared": len(to_insert),
        "skipped_leap_day": skipped_leap,
        "inserted": inserted,
        "dates_touched": len(touched_dates),
        "before": {"count": before_total, "min_date": before_min, "max_date": before_max},
        "after": {"count": after_total, "min_date": after_min, "max_date": after_max},
    }


if __name__ == "__main__":
    summary = backfill_from_last_year_pct()
    print("2022-2023 YoY Backfill Summary:", summary)
    print("Re-exporting web/data JSON bundles...")
    db_manager.export_decoupled_json()
    print("Done.")
