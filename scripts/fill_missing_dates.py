#!/usr/bin/env python3
"""
Fast two-phase multithreaded backfill for missing WRD dam storage bulletin dates.

Phase 1 (Probe, ~30-60s):
  - Resumes any previously confirmed 'not_published' dates from report_calendar.
  - Fast 1-byte Range probe across remaining missing dates using live IPv4 pinning
    (auto-skips dead round-robin IPs). Immediately marks confirmed HTTP 404 as
    'not_published' in reports/missing_dates_checklist.md.

Phase 2 (Download & Ingest):
  - Downloads every available PDF using parallel HTTP byte-range chunking
    (64 KB / 128 KB chunks with forward-progress resume) so WRD's ~3.6 KB/s
    per-connection throttle cannot stall downloads.
  - Parses strictly with scraper/pdf_parser_v2.py, checks internal PDF header date
    == requested date, validates every row, quarantines failures, and inserts ONLY
    missing rows using INSERT OR IGNORE.
  - Updates reports/missing_dates_checklist.md live after EVERY date!
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))
sys.path.insert(0, str(BASE / "scraper"))

import pdf_parser_v2

DB_PATH = BASE / "database" / "pune_dams.db"
PDF_DIR = BASE / "dam_pdf"
MISSING_CSV = BASE / "reports" / "missing_dates.csv"
CHECKLIST_MD = BASE / "reports" / "missing_dates_checklist.md"
RESULTS_CSV = BASE / "reports" / "missing_dates_results.csv"

BASE_HOST = "wrd.maharashtra.gov.in"
BASE_URL = f"https://{BASE_HOST}/Upload/PDF/"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
PATTERNS = [
    "Today's-Storage-ReportEng-{date}.pdf",
    "Today's Storage ReportEng-{date}.pdf",
]
WORKING_IPS: list[str | None] = []


def discover_working_ips() -> list[str | None]:
    try:
        ips = sorted({x[4][0] for x in socket.getaddrinfo(BASE_HOST, 443, socket.AF_INET)})
    except Exception:
        return [None]
    probe_url = BASE_URL + urllib.parse.quote("Today's-Storage-ReportEng-27-12-2026.pdf")
    good = []
    for ip in ips:
        r = subprocess.run(
            ["curl", "-4", "-sS", "-o", "/dev/null", "-r", "0-0",
             "--connect-timeout", "5", "--max-time", "10",
             "--resolve", f"{BASE_HOST}:443:{ip}", "-A", UA, "-w", "%{http_code}", probe_url],
            capture_output=True, text=True,
        )
        code = (r.stdout or "").strip()
        if code in ("200", "206", "404"):
            good.append(ip)
            print(f"[NET] Live WRD IP: {ip} (HTTP {code})", flush=True)
        else:
            print(f"[NET] Dead WRD IP skipped: {ip} (rc={r.returncode})", flush=True)
    return good or ips or [None]


def is_valid_pdf(path: Path) -> bool:
    if not path.exists() or path.stat().st_size < 2000:
        return False
    try:
        with path.open("rb") as f:
            return f.read(5) == b"%PDF-"
    except OSError:
        return False


def _probe_url(url: str, ip: str | None, allow_insecure: bool = False) -> tuple[str, int | None, int, str]:
    cmd = [
        "curl", "-4", "-sS", "-D", "-", "-o", "/dev/null",
        "--connect-timeout", "8", "--max-time", "15",
        "-r", "0-0", "-A", UA, "-w", "%{http_code}",
    ]
    if ip:
        cmd.extend(["--resolve", f"{BASE_HOST}:443:{ip}"])
    if allow_insecure:
        cmd.append("-k")
    cmd.append(url)
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=22)
    except subprocess.TimeoutExpired:
        return "", None, 28, "probe_timeout"
    lines = (res.stdout or "").splitlines()
    code = lines[-1].strip() if lines else ""
    total_size = None
    m = re.search(r"Content-Range:\s*bytes\s+\d+-\d+/(\d+)", res.stdout or "", re.IGNORECASE)
    if m:
        total_size = int(m.group(1))
    return code, total_size, res.returncode, (res.stderr or "").strip().replace("\n", " ")[:70]


def probe_date(iso_date: str, max_retries: int = 2) -> dict:
    """Fast probe determining whether a PDF exists, is HTTP 404, or timed out."""
    d_obj = dt.date.fromisoformat(iso_date)
    dmy = d_obj.strftime("%d-%m-%Y")
    dest_path = PDF_DIR / f"{d_obj.year:04d}" / f"{d_obj.month:02d}" / f"report_{dmy}.pdf"
    if is_valid_pdf(dest_path):
        return {"date": iso_date, "probe": "EXISTS", "url": "", "fname": dest_path.name,
                "size": dest_path.stat().st_size, "ip": WORKING_IPS[0], "insecure": False, "dest": dest_path}

    saw_404 = 0
    last_err = ""
    for pat in PATTERNS:
        fname = pat.format(date=dmy)
        url = BASE_URL + urllib.parse.quote(fname)
        for attempt in range(1, max_retries + 1):
            ip = WORKING_IPS[0] if WORKING_IPS else None
            insecure = False
            code, total_size, rc, err = _probe_url(url, ip, False)
            if rc in (35, 60):
                insecure = True
                code, total_size, rc, err = _probe_url(url, ip, True)
            if code == "404":
                saw_404 += 1
                break
            if code in ("200", "206"):
                return {"date": iso_date, "probe": "AVAILABLE", "url": url, "fname": fname,
                        "code": code, "size": total_size, "ip": ip, "insecure": insecure, "dest": dest_path}
            last_err = f"HTTP_{code}" if code else (err or f"curl_exit_{rc}")
            if attempt < max_retries:
                time.sleep(1.0 * attempt)

    if saw_404 == len(PATTERNS):
        return {"date": iso_date, "probe": "NOT_PUBLISHED", "detail": f"HTTP 404 across {len(PATTERNS)} official URL patterns"}
    return {"date": iso_date, "probe": "PROBE_FAILED", "detail": last_err or f"partial_404({saw_404}/{len(PATTERNS)})"}


def _fetch_chunk(url: str, ip: str | None, insecure: bool, start: int, end: int, chunk_path: Path, timeout: int = 45) -> bool:
    expected = end - start + 1
    part = chunk_path.with_suffix(".part")
    for attempt in range(4):
        got = chunk_path.stat().st_size if chunk_path.exists() else 0
        if got >= expected:
            return True
        cur_start = start + got
        cmd = [
            "curl", "-4", "-sS",
            "--connect-timeout", "8", "--max-time", str(timeout),
            "-r", f"{cur_start}-{end}", "-A", UA,
            "-w", "%{http_code}", "-o", str(part),
        ]
        if ip:
            cmd.extend(["--resolve", f"{BASE_HOST}:443:{ip}"])
        if insecure:
            cmd.append("-k")
        cmd.append(url)
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 10)
            code = (res.stdout or "").strip()
        except subprocess.TimeoutExpired:
            code = ""
        if part.exists():
            psz = part.stat().st_size
            if code in ("200", "206") and psz > 0:
                with chunk_path.open("ab") as dst, part.open("rb") as src:
                    dst.write(src.read())
            part.unlink(missing_ok=True)
        new_got = chunk_path.stat().st_size if chunk_path.exists() else 0
        if new_got >= expected:
            return True
        if new_got == got:
            time.sleep(0.8 * (attempt + 1))
    return chunk_path.exists() and chunk_path.stat().st_size >= expected


def download_available_pdf(info: dict, chunk_workers: int = 12, chunk_size: int = 65536) -> tuple[bool, str]:
    dest: Path = info["dest"]
    dest.parent.mkdir(parents=True, exist_ok=True)
    if is_valid_pdf(dest):
        return True, "already_exists"

    url = info["url"]
    ip = info["ip"]
    insecure = info["insecure"]
    total_size = info.get("size")

    # Parallel byte-range download when server supports 206 + Content-Range
    if info.get("code") == "206" and total_size and total_size > 2000:
        cdir = dest.with_suffix(dest.suffix + ".chunks")
        cdir.mkdir(parents=True, exist_ok=True)
        ranges = [(i, s, min(s + chunk_size - 1, total_size - 1)) for i, s in enumerate(range(0, total_size, chunk_size))]
        ok_all = True
        with ThreadPoolExecutor(max_workers=chunk_workers) as pool:
            futs = [pool.submit(_fetch_chunk, url, ip, insecure, s, e, cdir / f"c_{i:04d}.bin") for i, s, e in ranges]
            for fut in as_completed(futs):
                if not fut.result():
                    ok_all = False
        if ok_all:
            tmp = dest.with_suffix(".pdf.tmp")
            with tmp.open("wb") as out:
                for i, _, _ in ranges:
                    out.write((cdir / f"c_{i:04d}.bin").read_bytes())
            if tmp.stat().st_size == total_size and is_valid_pdf(tmp):
                os.replace(tmp, dest)
                shutil.rmtree(cdir, ignore_errors=True)
                return True, f"downloaded_parallel ({total_size // 1024} KB)"
            tmp.unlink(missing_ok=True)
        shutil.rmtree(cdir, ignore_errors=True)
        return False, f"parallel_range_incomplete ({total_size // 1024} KB)"

    # Fallback single stream (e.g., HTTP 200 without Content-Range)
    tmp = dest.with_suffix(".pdf.tmp")
    cmd = ["curl", "-4", "-sS", "-L", "--connect-timeout", "10", "--max-time", "120", "-A", UA, "-w", "%{http_code}", "-o", str(tmp)]
    if ip:
        cmd.extend(["--resolve", f"{BASE_HOST}:443:{ip}"])
    if insecure:
        cmd.append("-k")
    cmd.append(url)
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=135)
        code = (res.stdout or "").strip()
        if res.returncode == 0 and code in ("200", "206") and is_valid_pdf(tmp):
            os.replace(tmp, dest)
            return True, f"downloaded_stream ({dest.stat().st_size // 1024} KB)"
        err = (res.stderr or "").strip().replace("\n", " ")[:80] or f"HTTP_{code}_rc_{res.returncode}"
    except subprocess.TimeoutExpired:
        err = "stream_timeout"
    tmp.unlink(missing_ok=True)
    return False, err


def ingest_pdf_for_date(iso_date: str, pdf_path: Path, dam_lookup: dict, slug_to_id: dict[str, int], db_lock: threading.Lock) -> dict:
    rel_pdf = str(pdf_path.relative_to(BASE))
    hdr_date, records, errs = pdf_parser_v2.parse_bulletin_pdf(str(pdf_path), dam_lookup)
    if errs:
        return {"status": "parse_failed", "detail": "; ".join(errs), "pdf_path": rel_pdf,
                "hdr_date": hdr_date or "", "rows_parsed": 0, "rows_inserted": 0, "rows_quarantined": 0, "rows_unmatched": 0}
    if hdr_date != iso_date:
        return {"status": "parse_failed", "detail": f"PDF header date '{hdr_date}' != requested '{iso_date}'",
                "pdf_path": rel_pdf, "hdr_date": hdr_date or "", "rows_parsed": len(records), "rows_inserted": 0, "rows_quarantined": 0, "rows_unmatched": 0}
    if not records:
        return {"status": "parse_failed", "detail": "0 rows parsed", "pdf_path": rel_pdf,
                "hdr_date": hdr_date or "", "rows_parsed": 0, "rows_inserted": 0, "rows_quarantined": 0, "rows_unmatched": 0}

    rows_inserted = rows_quarantined = rows_unmatched = 0
    with db_lock:
        con = sqlite3.connect(str(DB_PATH), timeout=30)
        con.execute("PRAGMA foreign_keys = ON;")
        try:
            con.execute("BEGIN TRANSACTION;")
            existing_q = {r[0] for r in con.execute("SELECT raw_line FROM ingest_quarantine WHERE report_date = ?", (iso_date,)).fetchall()}
            for r in records:
                slug = r.get("slug")
                raw_line = r.get("raw_line")
                if not slug or slug not in slug_to_id:
                    rows_unmatched += 1
                    if raw_line not in existing_q:
                        con.execute("INSERT INTO ingest_quarantine (report_date, source_pdf, raw_line, parsed_json, reason) VALUES (?, ?, ?, ?, 'unmatched_name')",
                                    (iso_date, rel_pdf, raw_line, json.dumps(r)))
                        existing_q.add(raw_line)
                    continue
                des_live = dam_lookup[slug]["live"]
                v_errs = pdf_parser_v2.validate_record(r, des_live)
                if v_errs:
                    rows_quarantined += 1
                    if raw_line not in existing_q:
                        con.execute("INSERT INTO ingest_quarantine (report_date, source_pdf, raw_line, parsed_json, reason) VALUES (?, ?, ?, ?, ?)",
                                    (iso_date, rel_pdf, raw_line, json.dumps(r), ",".join(v_errs)))
                        existing_q.add(raw_line)
                    continue
                live_mcm = float(r["live_storage_mcm"])
                gross_mcm = float(r["gross_storage_mcm"]) if r.get("gross_storage_mcm") is not None else live_mcm
                if gross_mcm < live_mcm:
                    gross_mcm = live_mcm
                pct = round(100.0 * live_mcm / des_live, 2) if des_live > 0 else r.get("storage_pct")
                ly_raw = r.get("last_year_pct")
                ly_val = float(ly_raw) if (ly_raw is not None and float(ly_raw) > 0) else None
                cur = con.execute(
                    "INSERT OR IGNORE INTO dam_daily_logs (dam_id, reading_date, reading_time, live_storage_mcm, gross_storage_mcm, storage_pct, last_year_pct, source_pdf) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (slug_to_id[slug], iso_date, r.get("reading_time"), live_mcm, gross_mcm, pct, ly_val, rel_pdf),
                )
                if cur.rowcount == 1:
                    rows_inserted += 1

            cal_status = "OK" if rows_inserted >= 130 else ("PARTIAL" if rows_inserted > 0 else "PARSE_FAILED")
            con.execute(
                "INSERT OR REPLACE INTO report_calendar (report_date, status, dams_reported, note) VALUES (?, ?, ?, ?)",
                (iso_date, cal_status, rows_inserted,
                 f"filled ({rows_inserted} inserted, {rows_quarantined} quarantined, {rows_unmatched} unmatched) from {pdf_path.name}"),
            )
            con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()

    if rows_inserted > 0:
        return {"status": "filled",
                "detail": f"{rows_inserted} inserted, {rows_quarantined} quarantined, {rows_unmatched} unmatched · {rel_pdf}",
                "pdf_path": rel_pdf, "hdr_date": hdr_date or "", "rows_parsed": len(records),
                "rows_inserted": rows_inserted, "rows_quarantined": rows_quarantined, "rows_unmatched": rows_unmatched}
    return {"status": "parse_failed",
            "detail": f"0 valid rows inserted ({rows_quarantined} quarantined, {rows_unmatched} unmatched)",
            "pdf_path": rel_pdf, "hdr_date": hdr_date or "", "rows_parsed": len(records),
            "rows_inserted": 0, "rows_quarantined": rows_quarantined, "rows_unmatched": rows_unmatched}


def write_checklist(dates: list[str], state_map: dict[str, dict], phase_note: str) -> None:
    counts = Counter(v["status"] for v in state_map.values())
    done_n = sum(counts[k] for k in ("filled", "not_published", "download_failed", "parse_failed"))
    total_inserted = sum(v.get("rows_inserted", 0) for v in state_map.values())
    now = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S IST")

    lines = [
        "# Missing WRD Bulletin Dates — Download & Backfill Checklist",
        "",
        f"- **Updated:** `{now}`",
        f"- **Phase:** {phase_note}",
        f"- **Progress:** `{done_n} / {len(dates)}` finalized | `{counts['available']}` queued to download",
        f"- **Filled (`[x]`):** `{counts['filled']}` (`{total_inserted:,}` new rows inserted)",
        f"- **Not published (verified HTTP 404):** `{counts['not_published']}`",
        f"- **Download failed (timeout/network/5xx):** `{counts['download_failed']}`",
        f"- **Parse failed (bad PDF / date mismatch / 0 valid rows):** `{counts['parse_failed']}`",
        f"- **Pending:** `{counts['pending']}`",
        "",
        "---",
        "",
    ]
    cur_yr = None
    for ds in dates:
        yr = ds[:4]
        if yr != cur_yr:
            cur_yr = yr
            lines.append(f"## {yr}")
            lines.append("")
        e = state_map[ds]
        st = e["status"]
        det = e.get("detail", "")
        if st == "filled":
            lines.append(f"- [x] **`{ds}`** — `filled` ({det})")
        elif st == "available":
            lines.append(f"- [ ] `{ds}` — `downloading` ({det})")
        elif st == "pending":
            lines.append(f"- [ ] `{ds}` — pending")
        else:
            lines.append(f"- [ ] `{ds}` — `{st}` ({det})")
    CHECKLIST_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe-workers", type=int, default=12)
    ap.add_argument("--dl-workers", type=int, default=2)
    ap.add_argument("--chunk-workers", type=int, default=10)
    ap.add_argument("--resume", action="store_true", default=True)
    args = ap.parse_args()

    global WORKING_IPS
    WORKING_IPS = discover_working_ips()

    with MISSING_CSV.open("r", encoding="utf-8") as f:
        dates = [r["date"].strip() for r in csv.DictReader(f) if r.get("issue_type") == "missing"]

    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    old_rows = con.execute("SELECT COUNT(*) FROM dam_daily_logs").fetchone()[0]
    slug_to_id = {r[1]: r[0] for r in con.execute("SELECT dam_id, dam_slug FROM dams").fetchall()}
    already_filled = {}
    already_404 = set()
    if args.resume:
        in_db = dict(con.execute("SELECT reading_date, COUNT(*) FROM dam_daily_logs GROUP BY reading_date").fetchall())
        rc_notes = dict(con.execute("SELECT report_date, note FROM report_calendar").fetchall())
        for ds in dates:
            if in_db.get(ds, 0) > 0:
                note = rc_notes.get(ds) or f"{in_db[ds]} rows in DB"
                already_filled[ds] = (in_db[ds], note)
            elif (rc_notes.get(ds) or "").startswith("not_published:"):
                already_404.add(ds)
    con.close()

    # Preserve existing checklist detail lines for already-filled dates if present
    prev_details = {}
    if args.resume and CHECKLIST_MD.exists():
        for line in CHECKLIST_MD.read_text(encoding="utf-8").splitlines():
            m = re.match(r"^- \[x\] \*\*`(\d{4}-\d{2}-\d{2})`\*\* — `filled` \((.+)\)$", line)
            if m:
                prev_details[m.group(1)] = m.group(2)

    state_map = {ds: {"status": "pending", "detail": "", "rows_inserted": 0} for ds in dates}
    to_probe = []
    for ds in dates:
        if ds in already_filled:
            cnt_db, note = already_filled[ds]
            det = prev_details.get(ds, note)
            state_map[ds] = {"status": "filled", "detail": det, "rows_inserted": cnt_db}
        elif ds in already_404:
            state_map[ds] = {"status": "not_published", "detail": "HTTP 404 (verified earlier)", "rows_inserted": 0}
        else:
            to_probe.append(ds)

    ui_lock = threading.Lock()
    db_lock = threading.Lock()
    print(f"Total missing dates: {len(dates)} | resumed filled: {len(already_filled)} | resumed HTTP 404: {len(already_404)} | probing now: {len(to_probe)}", flush=True)
    write_checklist(dates, state_map, f"Phase 1: Fast-probing {len(to_probe)} remaining dates ({args.probe_workers} workers)")

    available_infos = []
    probed = 0
    with ThreadPoolExecutor(max_workers=args.probe_workers) as pool:
        futs = {pool.submit(probe_date, ds): ds for ds in to_probe}
        for fut in as_completed(futs):
            ds = futs[fut]
            p = fut.result()
            with ui_lock:
                probed += 1
                if p["probe"] == "NOT_PUBLISHED":
                    state_map[ds] = {"status": "not_published", "detail": p["detail"], "rows_inserted": 0}
                    with db_lock:
                        con = sqlite3.connect(str(DB_PATH), timeout=30)
                        try:
                            con.execute("INSERT OR REPLACE INTO report_calendar (report_date, status, dams_reported, note) VALUES (?, 'NOT_PUBLISHED', 0, ?)",
                                        (ds, f"not_published: {p['detail']}"))
                            con.commit()
                        finally:
                            con.close()
                elif p["probe"] == "PROBE_FAILED":
                    state_map[ds] = {"status": "download_failed", "detail": p["detail"], "rows_inserted": 0}
                else:
                    sz = f"{p['size'] // 1024} KB" if p.get("size") else "size?"
                    state_map[ds] = {"status": "available", "detail": f"PDF found ({sz}) — queued", "rows_inserted": 0}
                    available_infos.append(p)
                if probed % 10 == 0 or probed == len(to_probe) or p["probe"] in ("AVAILABLE", "EXISTS"):
                    write_checklist(dates, state_map, f"Phase 1: Probed {probed}/{len(to_probe)} ({len(available_infos)} PDFs found!)")
                print(f"[PROBE {probed:3d}/{len(to_probe)}] {ds} -> {p['probe']}" + (f" ({p.get('size', 0)//1024} KB)" if p.get("size") else ""), flush=True)

    available_infos.sort(key=lambda x: x["date"])
    print(f"\n=== PHASE 1 DONE: {len(available_infos)} downloadable PDFs found! Starting Phase 2 (parallel byte-range downloads) ===", flush=True)
    write_checklist(dates, state_map, f"Phase 2: Downloading & ingesting {len(available_infos)} available PDFs")

    dam_lookup = pdf_parser_v2.load_dam_lookup()
    dl_done = 0

    def _dl_and_ingest(info: dict) -> dict:
        ok, dl_detail = download_available_pdf(info, chunk_workers=args.chunk_workers)
        if not ok:
            return {"status": "download_failed", "detail": dl_detail, "pdf_path": "",
                    "hdr_date": "", "rows_parsed": 0, "rows_inserted": 0, "rows_quarantined": 0, "rows_unmatched": 0}
        return ingest_pdf_for_date(info["date"], info["dest"], dam_lookup, slug_to_id, db_lock)

    with ThreadPoolExecutor(max_workers=args.dl_workers) as pool:
        futs = {pool.submit(_dl_and_ingest, info): info["date"] for info in available_infos}
        for fut in as_completed(futs):
            ds = futs[fut]
            try:
                res = fut.result()
            except Exception as exc:
                res = {"status": "download_failed", "detail": f"worker_error: {exc}", "pdf_path": "",
                       "hdr_date": "", "rows_parsed": 0, "rows_inserted": 0, "rows_quarantined": 0, "rows_unmatched": 0}
            with ui_lock:
                dl_done += 1
                state_map[ds] = res
                write_checklist(dates, state_map, f"Phase 2: Downloaded {dl_done}/{len(available_infos)} PDFs")
                sym = "[x]" if res["status"] == "filled" else "[ ]"
                print(f"[DL {dl_done:3d}/{len(available_infos)}] {sym} {ds} -> {res['status']} | {res['detail']}", flush=True)

    # Final results CSV & checklist
    with RESULTS_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["date", "status", "rows_parsed", "rows_inserted", "rows_quarantined", "rows_unmatched", "pdf_header_date", "pdf_path", "detail"])
        for ds in dates:
            r = state_map[ds]
            w.writerow([ds, r["status"], r.get("rows_parsed", 0), r.get("rows_inserted", 0),
                        r.get("rows_quarantined", 0), r.get("rows_unmatched", 0),
                        r.get("hdr_date", ""), r.get("pdf_path", ""), r.get("detail", "")])

    write_checklist(dates, state_map, "COMPLETE")
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    new_rows = con.execute("SELECT COUNT(*) FROM dam_daily_logs").fetchone()[0]
    con.close()
    cnt = Counter(v["status"] for v in state_map.values())
    print("\n=== FINAL SUMMARY ===")
    print(f"Old dam_daily_logs rows : {old_rows:,}")
    print(f"New dam_daily_logs rows : {new_rows:,} (+{new_rows - old_rows:,})")
    print(f"Status counts           : {dict(cnt)}")


if __name__ == "__main__":
    main()
