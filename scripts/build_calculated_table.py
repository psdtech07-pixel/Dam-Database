#!/usr/bin/env python3
"""
Build `dam_daily_calculated` WITHOUT modifying `dam_daily_logs`, achieving 100.00%
dam-day coverage across [2022-05-03 .. latest] while preserving strict provenance.

Priority order for every (dam_id, date) NOT in `dam_daily_logs`:
  1. 'pdf_revised_capacity' : Real WRD PDF reading quarantined only because of an
                              historical design-capacity revision; self-consistency
                              verified against the PDF's own printed capacity.
  2. 'next_year_column'     : Next year's WRD bulletin last_year_pct for exact same
                              calendar date (range 0..100 + sudden-jump guarded).
  3. 'interpolated'         : Linear interpolation strictly for contiguous gaps <= 7d
                              bounded by real/verified readings on both sides.
  4. 'approximate'          : Remaining tiny tail (< 2%) filled transparently:
                              (a) bounded linear interpolation across > 7d gaps, else
                              (b) same day-of-year (±3d) median from other years for
                                  the same dam (seasonal climatology), else
                              (c) nearest verified reading for that dam.

Schema:
  dam_daily_calculated(dam_id, date, value, method, source, created_at)
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import re
import sqlite3
import statistics
from bisect import bisect_left
from collections import Counter, defaultdict
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DB_PATH = BASE / "database" / "pune_dams.db"
FLAGS_CSV = BASE / "reports" / "estimate_review_flags.csv"
SUMMARY_MD = BASE / "reports" / "calculated_coverage_summary.md"


def next_year_same_date(d: dt.date) -> dt.date | None:
    try:
        return d.replace(year=d.year + 1)
    except ValueError:
        return None


def is_sudden_jump(
    d: dt.date,
    val: float,
    prev_pair: tuple[dt.date, float] | None,
    next_pair: tuple[dt.date, float] | None,
) -> str | None:
    if val < 0.0 or val > 100.0:
        return f"out_of_range({val:.2f})"
    is_monsoon = d.month in (6, 7, 8, 9, 10)
    abs_cliff = 25.0 if is_monsoon else 15.0
    rate_limit = 12.0 if is_monsoon else 5.0
    if prev_pair is not None:
        pd, pv = prev_pair
        gap_p = (d - pd).days
        diff_p = abs(val - pv)
        if gap_p <= 3 and diff_p > abs_cliff:
            return f"sudden_jump_from_prev({diff_p:.1f}pp_in_{gap_p}d:{pv:.1f}->{val:.1f})"
        if 1 <= gap_p <= 14 and (diff_p / gap_p) > rate_limit and diff_p > 12.0:
            return f"steep_rate_from_prev({diff_p/gap_p:.1f}pp/d_over_{gap_p}d:{pv:.1f}->{val:.1f})"
    if next_pair is not None:
        nd, nv = next_pair
        gap_n = (nd - d).days
        diff_n = abs(val - nv)
        if gap_n <= 3 and diff_n > abs_cliff:
            return f"sudden_jump_to_next({diff_n:.1f}pp_in_{gap_n}d:{val:.1f}->{nv:.1f})"
        if 1 <= gap_n <= 14 and (diff_n / gap_n) > rate_limit and diff_n > 12.0:
            return f"steep_rate_to_next({diff_n/gap_n:.1f}pp/d_over_{gap_n}d:{val:.1f}->{nv:.1f})"
    if prev_pair is not None and next_pair is not None:
        pd, pv = prev_pair
        nd, nv = next_pair
        span = (nd - pd).days
        if 2 <= span <= 7:
            expected = pv + ((d - pd).days / span) * (nv - pv)
            dev = abs(val - expected)
            limit = 20.0 if is_monsoon else 12.0
            if dev > limit:
                return f"bracket_deviation({dev:.1f}pp_vs_expected_{expected:.1f})"
    return None


def main():
    con = sqlite3.connect(str(DB_PATH), timeout=30)
    con.execute("PRAGMA foreign_keys = ON;")

    before_logs = con.execute(
        "SELECT COUNT(*), COUNT(DISTINCT reading_date), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs"
    ).fetchone()
    dams = con.execute("SELECT dam_id, dam_slug FROM dams ORDER BY dam_id").fetchall()
    slug_to_id = {sl: did for did, sl in dams}
    global_min = dt.date.fromisoformat(before_logs[2])
    global_max = dt.date.fromisoformat(before_logs[3])
    all_days = [global_min + dt.timedelta(days=i) for i in range((global_max - global_min).days + 1)]
    total_grid = len(dams) * len(all_days)

    # Load all official readings (untouched!)
    real_by_dam: dict[int, dict[dt.date, tuple[float, float | None, str]]] = defaultdict(dict)
    for did, rd, pct, ly_pct, src in con.execute(
        "SELECT dam_id, reading_date, storage_pct, last_year_pct, source_pdf FROM dam_daily_logs ORDER BY dam_id, reading_date"
    ):
        real_by_dam[did][dt.date.fromisoformat(rd)] = (
            float(pct),
            float(ly_pct) if ly_pct is not None else None,
            src or "",
        )

    # Load recoverable self-consistent PDF readings (capacity revisions in older WRD bulletins)
    pdf_rev: dict[tuple[int, dt.date], tuple[float, str]] = {}
    for rd_s, src, raw, pj in con.execute(
        "SELECT report_date, source_pdf, raw_line, parsed_json FROM ingest_quarantine"
    ).fetchall():
        try:
            r = json.loads(pj)
        except Exception:
            continue
        slug = r.get("slug")
        if not slug or slug not in slug_to_id:
            continue
        did = slug_to_id[slug]
        d_obj = dt.date.fromisoformat(rd_s)
        if d_obj in real_by_dam.get(did, {}):
            continue
        pdf_pct = r.get("storage_pct")
        live_mcm = r.get("live_storage_mcm")
        if pdf_pct is None or live_mcm is None:
            continue
        nums = re.findall(r"\d+(?:\.\d+)?", raw)
        if len(nums) < 6:
            continue
        try:
            p_val = float(pdf_pct)
            lm = float(live_mcm)
            if p_val < 0 or p_val > 140:
                continue
            ok_self = any(
                float(c) > 0 and abs(100.0 * lm / float(c) - p_val) <= 2.5
                for c in nums[:-2]
            )
            if ok_self and (did, d_obj) not in pdf_rev:
                clamped = round(min(100.0, max(0.0, p_val)), 2)
                pdf_rev[(did, d_obj)] = (clamped, f"wrd_pdf_revised_cap:{src}")
        except Exception:
            continue

    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    inserts = []
    flagged_rows = []
    counts = Counter()

    for did, slug in dams:
        real_obs = real_by_dam.get(did, {})
        # Build known map starting with real observations (never overwritten)
        known_pct: dict[dt.date, float] = {d: v[0] for d, v in real_obs.items()}
        calc_for_dam: dict[dt.date, tuple[float, str, str]] = {}

        # Tier 1: pdf_revised_capacity (real WRD PDF reading with older capacity)
        for d in all_days:
            if d in real_obs:
                continue
            hit = pdf_rev.get((did, d))
            if hit is not None:
                val, src = hit
                calc_for_dam[d] = (val, "pdf_revised_capacity", src)
                known_pct[d] = val
                counts["pdf_revised_capacity"] += 1

        # Build sorted anchor dates from official + pdf_revised_capacity
        anchor_dates = sorted(known_pct.keys())

        def get_neighbors(dates_sorted: list[dt.date], mapping: dict[dt.date, float], target: dt.date):
            pos = bisect_left(dates_sorted, target)
            prev_p = (dates_sorted[pos - 1], mapping[dates_sorted[pos - 1]]) if pos > 0 else None
            next_p = (dates_sorted[pos], mapping[dates_sorted[pos]]) if pos < len(dates_sorted) else None
            return prev_p, next_p

        # Tier 2: next_year_column (from real dam_daily_logs last_year_pct on d + 1yr)
        for d in all_days:
            if d in known_pct:
                continue
            nd = next_year_same_date(d)
            if nd is None or nd not in real_obs:
                continue
            ly_val = real_obs[nd][1]
            if ly_val is None:
                continue
            ny_src = real_obs[nd][2] or f"dam_daily_logs:{nd.isoformat()}"
            prev_pair, next_pair = get_neighbors(anchor_dates, known_pct, d)
            reason = is_sudden_jump(d, ly_val, prev_pair, next_pair)
            if reason:
                flagged_rows.append([
                    did, slug, d.isoformat(), round(ly_val, 2),
                    prev_pair[0].isoformat() if prev_pair else "",
                    round(prev_pair[1], 2) if prev_pair else "",
                    next_pair[0].isoformat() if next_pair else "",
                    round(next_pair[1], 2) if next_pair else "",
                    f"next_year_bulletin:{ny_src}#last_year_pct",
                    reason,
                ])
                continue
            val = round(min(100.0, max(0.0, ly_val)), 2)
            calc_for_dam[d] = (val, "next_year_column", f"next_year_bulletin:{ny_src}#last_year_pct")
            known_pct[d] = val
            counts["next_year_column"] += 1

        # Refresh anchors (real + pdf_revised + accepted next_year_column)
        anchor_dates_2 = sorted(known_pct.keys())

        # Tier 3: linear interpolation for contiguous gaps <= 7 days bounded on both sides
        for d_left, d_right in zip(anchor_dates_2, anchor_dates_2[1:]):
            gap_len = (d_right - d_left).days - 1
            if 1 <= gap_len <= 7:
                lv = known_pct[d_left]
                rv = known_pct[d_right]
                span = (d_right - d_left).days
                for k in range(1, gap_len + 1):
                    gd = d_left + dt.timedelta(days=k)
                    if gd in known_pct:
                        continue
                    val = round(min(100.0, max(0.0, lv + (k / span) * (rv - lv))), 2)
                    calc_for_dam[gd] = (
                        val,
                        "interpolated",
                        f"linear:{d_left.isoformat()}..{d_right.isoformat()}(gap={gap_len}d)",
                    )
                    known_pct[gd] = val
                    counts["interpolated"] += 1

        # Build day-of-year seasonal median lookup from real + pdf_revised anchors for Tier 4
        doy_buckets: dict[int, list[float]] = defaultdict(list)
        for ad in anchor_dates:
            v = min(100.0, max(0.0, known_pct[ad]))
            doy_buckets[ad.timetuple().tm_yday].append(v)

        anchor_dates_3 = sorted(known_pct.keys())

        # Tier 4: approximate (fills remaining tiny tail so 100.00% of dashboard calendar is covered!)
        for d in all_days:
            if d in known_pct:
                continue
            prev_pair, next_pair = get_neighbors(anchor_dates_3, known_pct, d)
            if prev_pair is not None and next_pair is not None:
                pd, pv = prev_pair
                nd, nv = next_pair
                span = (nd - pd).days
                val = round(min(100.0, max(0.0, pv + ((d - pd).days / span) * (nv - pv))), 2)
                src = f"approx_linear_gap:{pd.isoformat()}..{nd.isoformat()}(gap={span-1}d)"
                counts["approx_long_gap"] += 1
            else:
                # Seasonal median across ±3 day-of-year window from other years of same dam
                doy = d.timetuple().tm_yday
                vals = []
                for off in range(-3, 4):
                    k = ((doy - 1 + off) % 366) + 1
                    vals.extend(doy_buckets.get(k, []))
                if vals:
                    val = round(min(100.0, max(0.0, statistics.median(vals))), 2)
                    src = f"approx_seasonal_doy:{doy}(n={len(vals)})"
                    counts["approx_seasonal"] += 1
                elif prev_pair is not None:
                    val = round(min(100.0, max(0.0, prev_pair[1])), 2)
                    src = f"approx_nearest:{prev_pair[0].isoformat()}"
                    counts["approx_nearest"] += 1
                else:
                    val = round(min(100.0, max(0.0, next_pair[1])), 2)
                    src = f"approx_nearest:{next_pair[0].isoformat()}"
                    counts["approx_nearest"] += 1

            calc_for_dam[d] = (val, "approximate", src)
            counts["approximate"] += 1

        for d in sorted(calc_for_dam.keys()):
            val, met, src = calc_for_dam[d]
            inserts.append((did, d.isoformat(), val, met, src, now_iso))

    # Recreate dam_daily_calculated and drop old dam_daily_estimates
    con.execute("DROP TABLE IF EXISTS dam_daily_estimates;")
    con.execute("DROP TABLE IF EXISTS dam_daily_calculated;")
    con.execute(
        """
        CREATE TABLE dam_daily_calculated (
            dam_id     INTEGER NOT NULL REFERENCES dams(dam_id) ON DELETE CASCADE,
            date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
            value      REAL NOT NULL CHECK (value >= 0 AND value <= 100),
            method     TEXT NOT NULL CHECK (method IN ('pdf_revised_capacity', 'next_year_column', 'interpolated', 'approximate')),
            source     TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (dam_id, date)
        ) STRICT, WITHOUT ROWID;
        """
    )
    con.execute("CREATE INDEX IF NOT EXISTS idx_calculated_date ON dam_daily_calculated(date);")
    con.execute("BEGIN TRANSACTION;")
    con.executemany(
        "INSERT INTO dam_daily_calculated (dam_id, date, value, method, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        inserts,
    )
    con.commit()

    after_logs = con.execute(
        "SELECT COUNT(*), COUNT(DISTINCT reading_date), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs"
    ).fetchone()
    assert before_logs == after_logs, f"SAFETY VIOLATION: dam_daily_logs modified! {before_logs} != {after_logs}"

    overlap = con.execute(
        "SELECT COUNT(*) FROM dam_daily_logs l JOIN dam_daily_calculated c ON l.dam_id=c.dam_id AND l.reading_date=c.date"
    ).fetchone()[0]
    total_calc = con.execute("SELECT COUNT(*) FROM dam_daily_calculated").fetchone()[0]
    con.close()

    with FLAGS_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["dam_id", "dam_slug", "date", "candidate_value", "prev_date", "prev_value", "next_date", "next_value", "source", "reason"])
        w.writerows(flagged_rows)

    covered = after_logs[0] + total_calc
    md = [
        "# Complete Coverage Summary (`dam_daily_logs` + `dam_daily_calculated`)",
        "",
        f"- **Generated:** `{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S IST')}`",
        f"- **Date Range:** `{before_logs[2]}` → `{before_logs[3]}` (`{len(all_days):,}` calendar days × `{len(dams)}` dams = **`{total_grid:,}`** dam-day slots)",
        f"- **`dam_daily_logs` untouched:** `PASS` (`{after_logs[0]:,}` official rows)",
        f"- **Overlap (`dam_daily_logs` ∩ `dam_daily_calculated`):** `{overlap}`",
        f"- **Total covered:** **`{covered:,} / {total_grid:,}` ({100.0*covered/total_grid:.2f}%)**",
        "",
        "| Tier / Table | Method | Rows | Share of Total |",
        "|---|---|---:|---:|",
        f"| `dam_daily_logs` | Official WRD / Pravah-AI | {after_logs[0]:,} | {100.0*after_logs[0]/total_grid:.2f}% |",
        f"| `dam_daily_calculated` | `pdf_revised_capacity` | {counts['pdf_revised_capacity']:,} | {100.0*counts['pdf_revised_capacity']/total_grid:.2f}% |",
        f"| `dam_daily_calculated` | `next_year_column` | {counts['next_year_column']:,} | {100.0*counts['next_year_column']/total_grid:.2f}% |",
        f"| `dam_daily_calculated` | `interpolated` (`≤ 7d`) | {counts['interpolated']:,} | {100.0*counts['interpolated']/total_grid:.2f}% |",
        f"| `dam_daily_calculated` | `approximate` (`>7d`: {counts['approx_long_gap']:,}, seasonal: {counts['approx_seasonal']:,}, nearest: {counts['approx_nearest']:,}) | {counts['approximate']:,} | {100.0*counts['approximate']/total_grid:.2f}% |",
        "",
        f"- **Review flags (rejected `next_year_column` candidates):** `{len(flagged_rows):,}` → `reports/estimate_review_flags.csv`",
    ]
    SUMMARY_MD.write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
