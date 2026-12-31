#!/usr/bin/env python3
"""
Multicore reconciliation of EVERY PDF under dam_pdf/ against database/pune_dams.db.

Rules:
- Parses every PDF in parallel across all CPU cores (ProcessPoolExecutor) strictly
  using scraper/pdf_parser_v2.py.
- Verifies internal PDF header date == filename date (report_DD-MM-YYYY.pdf).
- Keeps ALL SQLite writes safely in the main process inside one ACID transaction.
- Uses INSERT OR IGNORE so existing rows in dam_daily_logs are NEVER overwritten.
- For 2022-05-03..2023-05-02 derived_yoy: rows, DOES NOT overwrite — reports exact
  differences if any original bulletin PDF exists.
- Logs unmatched/failed rows into ingest_quarantine (deduplicated per report_date, raw_line).
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import os
import re
import sqlite3
import sys
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))
sys.path.insert(0, str(BASE / "scraper"))

import pdf_parser_v2

DB_PATH = BASE / "database" / "pune_dams.db"
PDF_DIR = BASE / "dam_pdf"
REPORT_MD = BASE / "reports" / "pdf_reconciliation_report.md"
DIFF_CSV = BASE / "reports" / "derived_vs_original_pdf_diffs.csv"

_DAM_LOOKUP = None


def _init_worker():
    global _DAM_LOOKUP
    _DAM_LOOKUP = pdf_parser_v2.load_dam_lookup()


def _parse_one(pdf_str: str) -> dict:
    pdf_path = Path(pdf_str)
    rel_pdf = str(pdf_path.relative_to(BASE))
    m = re.search(r"report_(\d{2})-(\d{2})-(\d{4})\.pdf$", pdf_path.name)
    expected_iso = f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else None
    hdr_date, records, errs = pdf_parser_v2.parse_bulletin_pdf(pdf_str, _DAM_LOOKUP)
    if errs:
        return {"ok": False, "kind": "parse_error", "rel_pdf": rel_pdf, "expected": expected_iso or "?", "err": "; ".join(errs)}
    if expected_iso and hdr_date != expected_iso:
        return {"ok": False, "kind": "header_mismatch", "rel_pdf": rel_pdf, "expected": expected_iso, "got": hdr_date or "MISSING"}
    target_date = hdr_date or expected_iso
    if not target_date:
        return {"ok": False, "kind": "no_date", "rel_pdf": rel_pdf, "expected": "?", "err": "No date in filename or header"}
    return {
        "ok": True,
        "rel_pdf": rel_pdf,
        "name": pdf_path.name,
        "target_date": target_date,
        "records": records,
    }


def main():
    t0 = time.time()
    workers = os.cpu_count() or 4
    pdf_files = sorted(str(p) for p in PDF_DIR.rglob("*.pdf"))
    total_pdfs = len(pdf_files)
    print(f"Multicore PDF reconciliation: {total_pdfs} PDFs across {workers} CPU cores...", flush=True)

    dam_lookup = pdf_parser_v2.load_dam_lookup()
    con = sqlite3.connect(str(DB_PATH), timeout=30)
    con.execute("PRAGMA foreign_keys = ON;")

    old_rows = con.execute("SELECT COUNT(*) FROM dam_daily_logs").fetchone()[0]
    slug_to_id = {r[1]: r[0] for r in con.execute("SELECT dam_id, dam_slug FROM dams").fetchall()}
    existing = {}
    for dam_id, rd, lm, pct, src in con.execute(
        "SELECT dam_id, reading_date, live_storage_mcm, storage_pct, source_pdf FROM dam_daily_logs"
    ):
        existing[(dam_id, rd)] = (lm, pct, src or "")
    existing_q = set(con.execute("SELECT report_date, raw_line FROM ingest_quarantine").fetchall())

    stats = Counter()
    header_mismatches = []
    parse_errors = []
    derived_diffs = []
    newly_inserted_dates = {}
    parsed_results = []

    done = 0
    with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker) as pool:
        futs = [pool.submit(_parse_one, p) for p in pdf_files]
        for fut in as_completed(futs):
            res = fut.result()
            parsed_results.append(res)
            done += 1
            if done % 50 == 0 or done == total_pdfs:
                elapsed = time.time() - t0
                rate = done / elapsed if elapsed > 0 else 0
                eta = (total_pdfs - done) / rate if rate > 0 else 0
                print(f"[PARSE {done:4d}/{total_pdfs}] {rate:5.1f} pdf/s | elapsed {elapsed:5.1f}s | ETA {eta:4.1f}s", flush=True)

    # Sort deterministically by date/filename before writing
    parsed_results.sort(key=lambda r: r["rel_pdf"])
    print(f"Parsing done in {time.time() - t0:.1f}s. Reconciling rows into SQLite...", flush=True)

    con.execute("BEGIN TRANSACTION;")
    try:
        for res in parsed_results:
            if not res["ok"]:
                if res["kind"] == "header_mismatch":
                    stats["header_mismatch_pdfs"] += 1
                    header_mismatches.append((res["rel_pdf"], res["expected"], res["got"]))
                else:
                    stats["parse_error_pdfs"] += 1
                    parse_errors.append((res["rel_pdf"], res["expected"], res["err"]))
                continue

            stats["scanned_ok_pdfs"] += 1
            target_date = res["target_date"]
            rel_pdf = res["rel_pdf"]
            inserted_here = 0

            for r in res["records"]:
                slug = r.get("slug")
                raw_line = r.get("raw_line")
                if not slug or slug not in slug_to_id:
                    stats["unmatched_seen"] += 1
                    if (target_date, raw_line) not in existing_q:
                        con.execute(
                            "INSERT INTO ingest_quarantine (report_date, source_pdf, raw_line, parsed_json, reason) "
                            "VALUES (?, ?, ?, ?, 'unmatched_name')",
                            (target_date, rel_pdf, raw_line, json.dumps(r)),
                        )
                        existing_q.add((target_date, raw_line))
                        stats["quarantine_inserted"] += 1
                    continue

                did = slug_to_id[slug]
                des_live = dam_lookup[slug]["live"]
                v_errs = pdf_parser_v2.validate_record(r, des_live)
                if v_errs:
                    stats["quarantined_seen"] += 1
                    if (target_date, raw_line) not in existing_q:
                        con.execute(
                            "INSERT INTO ingest_quarantine (report_date, source_pdf, raw_line, parsed_json, reason) "
                            "VALUES (?, ?, ?, ?, ?)",
                            (target_date, rel_pdf, raw_line, json.dumps(r), ",".join(v_errs)),
                        )
                        existing_q.add((target_date, raw_line))
                        stats["quarantine_inserted"] += 1
                    continue

                live_mcm = float(r["live_storage_mcm"])
                gross_mcm = float(r["gross_storage_mcm"]) if r.get("gross_storage_mcm") is not None else live_mcm
                if gross_mcm < live_mcm:
                    gross_mcm = live_mcm
                pct = round(100.0 * live_mcm / des_live, 2) if des_live > 0 else r.get("storage_pct")
                ly_raw = r.get("last_year_pct")
                ly_val = float(ly_raw) if (ly_raw is not None and float(ly_raw) > 0) else None

                key = (did, target_date)
                if key in existing:
                    prev_lm, prev_pct, prev_src = existing[key]
                    if prev_src.startswith("derived_yoy:"):
                        diff_pp = round(pct - prev_pct, 2)
                        if abs(diff_pp) > 0.05:
                            derived_diffs.append([target_date, slug, prev_pct, pct, diff_pp, prev_src, rel_pdf])
                    stats["already_present_rows"] += 1
                    continue

                cur = con.execute(
                    "INSERT OR IGNORE INTO dam_daily_logs "
                    "(dam_id, reading_date, reading_time, live_storage_mcm, gross_storage_mcm, storage_pct, last_year_pct, source_pdf) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (did, target_date, r.get("reading_time"), live_mcm, gross_mcm, pct, ly_val, rel_pdf),
                )
                if cur.rowcount == 1:
                    existing[key] = (live_mcm, pct, rel_pdf)
                    inserted_here += 1
                    stats["rows_inserted"] += 1

            if inserted_here > 0:
                newly_inserted_dates[target_date] = inserted_here
                total_for_date = sum(1 for (d_id, r_d) in existing if r_d == target_date)
                cal_status = "OK" if total_for_date >= 130 else "PARTIAL"
                con.execute(
                    "INSERT OR REPLACE INTO report_calendar (report_date, status, dams_reported, note) VALUES (?, ?, ?, ?)",
                    (target_date, cal_status, total_for_date,
                     f"reconciled (+{inserted_here} inserted, total {total_for_date}) from {res['name']}"),
                )

        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        new_rows = con.execute("SELECT COUNT(*) FROM dam_daily_logs").fetchone()[0]
        con.close()

    if derived_diffs:
        with DIFF_CSV.open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["date", "dam_slug", "derived_pct", "pdf_pct", "diff_pp", "derived_source", "pdf_path"])
            w.writerows(derived_diffs)

    lines = [
        "# Full PDF vs SQLite Reconciliation Report",
        "",
        f"- **Generated:** `{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S IST')}`",
        f"- **Elapsed:** `{time.time() - t0:.1f}s` (`{workers}` CPU cores)",
        f"- **PDFs found under `dam_pdf/`:** `{total_pdfs}`",
        f"- **PDFs parsed cleanly (header verified):** `{stats['scanned_ok_pdfs']}`",
        f"- **PDFs with header date mismatch:** `{stats['header_mismatch_pdfs']}`",
        f"- **PDFs with parse errors:** `{stats['parse_error_pdfs']}`",
        f"- **DB `dam_daily_logs` before:** `{old_rows:,}`",
        f"- **DB `dam_daily_logs` after:** `{new_rows:,}` (`+{new_rows - old_rows:,}`)",
        f"- **New missing `(dam_id, date)` rows inserted:** `{stats['rows_inserted']:,}` across `{len(newly_inserted_dates)}` dates",
        f"- **New quarantine entries added:** `{stats['quarantine_inserted']:,}`",
        f"- **Derived (`2022-2023`) vs original PDF diffs (>0.05 pp):** `{len(derived_diffs)}`",
        "",
    ]
    if newly_inserted_dates:
        lines.append("## Dates With Newly Filled Missing Dam Rows")
        lines.append("")
        for d, n in sorted(newly_inserted_dates.items()):
            lines.append(f"- `{d}`: `+{n}` rows")
        lines.append("")
    if header_mismatches:
        lines.append("## Header Date Mismatches (Skipped)")
        lines.append("")
        for rel, exp, got in header_mismatches:
            lines.append(f"- `{rel}`: expected `{exp}`, got `{got}`")
        lines.append("")
    if parse_errors:
        lines.append("## Parse Errors (Skipped)")
        lines.append("")
        for rel, exp, err in parse_errors:
            lines.append(f"- `{rel}` (`{exp}`): {err}")
        lines.append("")

    REPORT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\nDONE in {time.time() - t0:.1f}s!")
    print(f"PDFs scanned OK : {stats['scanned_ok_pdfs']}/{total_pdfs} (header_mismatch={stats['header_mismatch_pdfs']}, parse_err={stats['parse_error_pdfs']})")
    print(f"dam_daily_logs  : {old_rows:,} -> {new_rows:,} (+{new_rows - old_rows:,} across {len(newly_inserted_dates)} dates)")
    print(f"New quarantine  : {stats['quarantine_inserted']:,}")
    print(f"Derived diffs   : {len(derived_diffs)}")
    print(f"Report written  : {REPORT_MD}")


if __name__ == "__main__":
    main()
