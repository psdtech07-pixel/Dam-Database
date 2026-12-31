#!/usr/bin/env python3
"""
Populate dam_daily_estimates WITHOUT modifying dam_daily_logs, and evaluate both
estimation methods against hidden real readings.

Table schema:
  dam_daily_estimates(dam_id, date, value, method, source, created_at)
  method IN ('next_year_column', 'interpolated')

Rules:
1. Never alter dam_daily_logs.
2. Method 1 ('next_year_column'):
   - Use next year's bulletin last_year_pct for the exact same calendar date (d + 1 yr).
   - Skip Feb 29 -> next non-leap year (no exact same calendar date).
   - Validate 0 <= value <= 100 AND sudden-jump check against nearest real neighbors.
   - Flag out-of-range or sudden-jump candidates into reports/estimate_review_flags.csv
     instead of accepting them into dam_daily_estimates!
3. Method 2 ('interpolated'):
   - Linear interpolation strictly for contiguous gaps of <= 7 days bounded by real
     readings on BOTH sides. Never extrapolate; leave longer gaps empty.
   - Skip dates already filled by accepted next_year_column or flagged for review.
4. Backtest:
   - Hide real readings from dam_daily_logs and report MAE, RMSE, median |err|, P95 |err|,
     max |err|, and bias broken down by method, gap length (1d, 2-3d, 4-7d), and season
     (Winter Dec-Feb, Pre-monsoon Mar-May, Monsoon Jun-Sep, Post-monsoon Oct-Nov).
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import sqlite3
import statistics
from bisect import bisect_left
from collections import defaultdict
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DB_PATH = BASE / "database" / "pune_dams.db"
FLAGS_CSV = BASE / "reports" / "estimate_review_flags.csv"
BACKTEST_MD = BASE / "reports" / "estimates_backtest.md"
BACKTEST_JSON = BASE / "reports" / "estimates_backtest.json"


def season_of(d: dt.date) -> str:
    m = d.month
    if m in (12, 1, 2):
        return "Winter (Dec–Feb)"
    if m in (3, 4, 5):
        return "Pre-monsoon (Mar–May)"
    if m in (6, 7, 8, 9):
        return "Monsoon (Jun–Sep)"
    return "Post-monsoon (Oct–Nov)"


def next_year_same_date(d: dt.date) -> dt.date | None:
    try:
        return d.replace(year=d.year + 1)
    except ValueError:
        # Feb 29 in a leap year has no exact same date next year
        return None


def is_sudden_jump(
    d: dt.date,
    val: float,
    prev_pair: tuple[dt.date, float] | None,
    next_pair: tuple[dt.date, float] | None,
) -> str | None:
    """Return descriptive reason if candidate exhibits a sudden jump vs neighboring real readings."""
    if val < 0.0 or val > 100.0:
        return f"out_of_range({val:.2f})"

    is_monsoon = d.month in (6, 7, 8, 9, 10)
    # Absolute cliff threshold relative to immediate neighbors (<= 3 days away)
    abs_cliff = 25.0 if is_monsoon else 15.0
    # Rate threshold (pp/day) when neighbor is within 14 days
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

    # If tightly bracketed (total span <= 7d), flag large excursion from linear bracket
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


def calc_metrics(errors: list[float]) -> dict:
    if not errors:
        return {"n": 0, "mae": None, "rmse": None, "median_ae": None, "p95_ae": None, "max_ae": None, "bias": None}
    abs_e = sorted(abs(e) for e in errors)
    n = len(abs_e)
    p95_idx = min(n - 1, int(math.floor(0.95 * (n - 1))))
    return {
        "n": n,
        "mae": round(sum(abs_e) / n, 3),
        "rmse": round(math.sqrt(sum(e * e for e in errors) / n), 3),
        "median_ae": round(statistics.median(abs_e), 3),
        "p95_ae": round(abs_e[p95_idx], 3),
        "max_ae": round(abs_e[-1], 3),
        "bias": round(sum(errors) / n, 3),
    }


def ensure_estimates_table(con: sqlite3.Connection) -> None:
    con.execute("DROP TABLE IF EXISTS dam_daily_estimates;")
    con.execute(
        """
        CREATE TABLE dam_daily_estimates (
            dam_id     INTEGER NOT NULL REFERENCES dams(dam_id) ON DELETE CASCADE,
            date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
            value      REAL NOT NULL CHECK (value >= 0 AND value <= 100),
            method     TEXT NOT NULL CHECK (method IN ('next_year_column', 'interpolated')),
            source     TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (dam_id, date)
        ) STRICT, WITHOUT ROWID;
        """
    )
    con.execute("CREATE INDEX IF NOT EXISTS idx_estimates_date ON dam_daily_estimates(date);")


def run_backtest(real_by_dam: dict[int, dict[dt.date, tuple[float, float | None, str]]]) -> dict:
    """
    Evaluate BOTH methods honestly against hidden real readings from dam_daily_logs.
    - Method 1 ('next_year_column'): every real observation (dam_id, d) that has a real
      last_year_pct in dam_daily_logs on d + 1 year.
    - Method 2 ('interpolated'): hide contiguous blocks of length 1, 2, 3, 4, 5, 6, 7
      strictly bounded by real readings immediately adjacent to the hidden block.
      Uses deterministic striding across ALL 138 dams and ALL 4 seasons.
    """
    ny_all_errors = []
    ny_by_season = defaultdict(list)

    interp_by_gap_bucket = defaultdict(list)
    interp_by_gap_exact = defaultdict(list)
    interp_by_season = defaultdict(list)
    interp_all_errors = []

    # Paired subset where BOTH methods exist on the exact same hidden real reading
    paired_ny = defaultdict(list)
    paired_interp = defaultdict(list)
    paired_ny_all = []
    paired_interp_all = []

    def gap_bucket(L: int) -> str:
        if L == 1:
            return "1 day"
        if L <= 3:
            return "2–3 days"
        return "4–7 days"

    # Build fast lookup of next-year column
    for did, obs in real_by_dam.items():
        dates_sorted = sorted(obs.keys())
        date_set = set(dates_sorted)

        # 1. next_year_column across ALL eligible real readings
        for d in dates_sorted:
            nd = next_year_same_date(d)
            if nd is None or nd not in obs:
                continue
            ly_val = obs[nd][1]
            if ly_val is None or ly_val < 0 or ly_val > 100:
                continue
            true_pct = obs[d][0]
            if true_pct > 100.0 or true_pct < 0.0:
                continue
            err = ly_val - true_pct
            s = season_of(d)
            ny_all_errors.append(err)
            ny_by_season[s].append(err)

        # 2. interpolated across hidden blocks of lengths 1..7 (deterministic stride to keep runtime snappy & balanced)
        for L in (1, 2, 3, 4, 5, 6, 7):
            step = max(2, L + 1)
            for idx in range(0, len(dates_sorted), step):
                d_start = dates_sorted[idx]
                d_left = d_start - dt.timedelta(days=1)
                d_right = d_start + dt.timedelta(days=L)
                if d_left not in date_set or d_right not in date_set:
                    continue
                # Ensure every day in hidden block actually has a real reading
                block = [d_start + dt.timedelta(days=k) for k in range(L)]
                if not all(bd in date_set for bd in block):
                    continue
                lv = obs[d_left][0]
                rv = obs[d_right][0]
                span = (d_right - d_left).days  # L + 1
                gb = gap_bucket(L)
                for k, bd in enumerate(block, 1):
                    tv = obs[bd][0]
                    if tv < 0 or tv > 100:
                        continue
                    pred = lv + (k / span) * (rv - lv)
                    err = pred - tv
                    s = season_of(bd)
                    interp_all_errors.append(err)
                    interp_by_gap_exact[L].append(err)
                    interp_by_gap_bucket[gb].append(err)
                    interp_by_season[s].append(err)

                    # Paired check when next_year_column also exists on exact same reading
                    nd = next_year_same_date(bd)
                    if nd is not None and nd in obs and obs[nd][1] is not None:
                        ly_v = obs[nd][1]
                        if 0.0 <= ly_v <= 100.0:
                            err_ny = ly_v - tv
                            paired_ny_all.append(err_ny)
                            paired_interp_all.append(err)
                            paired_ny[(gb, s)].append(err_ny)
                            paired_interp[(gb, s)].append(err)

    seasons = ["Winter (Dec–Feb)", "Pre-monsoon (Mar–May)", "Monsoon (Jun–Sep)", "Post-monsoon (Oct–Nov)"]
    result = {
        "overall": {
            "next_year_column": calc_metrics(ny_all_errors),
            "interpolated": calc_metrics(interp_all_errors),
            "paired_next_year_column": calc_metrics(paired_ny_all),
            "paired_interpolated": calc_metrics(paired_interp_all),
        },
        "interpolated_by_gap_bucket": {k: calc_metrics(interp_by_gap_bucket[k]) for k in ("1 day", "2–3 days", "4–7 days")},
        "interpolated_by_gap_exact": {str(L): calc_metrics(interp_by_gap_exact[L]) for L in range(1, 8)},
        "by_season": {
            s: {
                "next_year_column": calc_metrics(ny_by_season[s]),
                "interpolated": calc_metrics(interp_by_season[s]),
            }
            for s in seasons
        },
        "paired_by_gap_and_season": {
            f"{gb} | {s}": {
                "next_year_column": calc_metrics(paired_ny[(gb, s)]),
                "interpolated": calc_metrics(paired_interp[(gb, s)]),
            }
            for gb in ("1 day", "2–3 days", "4–7 days")
            for s in seasons
        },
    }
    return result


def fmt_row(label: str, m: dict) -> str:
    if m["n"] == 0:
        return f"| {label} | 0 | — | — | — | — | — | — |"
    return (
        f"| {label} | {m['n']:,} | {m['mae']:.2f} | {m['rmse']:.2f} | "
        f"{m['median_ae']:.2f} | {m['p95_ae']:.2f} | {m['max_ae']:.2f} | {m['bias']:+.2f} |"
    )


def main():
    con = sqlite3.connect(str(DB_PATH), timeout=30)
    con.execute("PRAGMA foreign_keys = ON;")

    # Verify dam_daily_logs checksum before touching anything
    before_logs = con.execute("SELECT COUNT(*), COUNT(DISTINCT reading_date), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs").fetchone()
    print(f"dam_daily_logs BEFORE (untouched): {before_logs}", flush=True)

    dams = con.execute("SELECT dam_id, dam_slug FROM dams ORDER BY dam_id").fetchall()
    slug_map = dict(dams)

    # Load all real observations into memory: real_by_dam[dam_id][date] = (pct, last_year_pct, source_pdf)
    real_by_dam: dict[int, dict[dt.date, tuple[float, float | None, str]]] = defaultdict(dict)
    for did, rd, pct, ly_pct, src in con.execute(
        "SELECT dam_id, reading_date, storage_pct, last_year_pct, source_pdf FROM dam_daily_logs ORDER BY dam_id, reading_date"
    ):
        real_by_dam[did][dt.date.fromisoformat(rd)] = (float(pct), float(ly_pct) if ly_pct is not None else None, src or "")

    # Pre-build sorted date lists
    sorted_dates_by_dam = {did: sorted(obs.keys()) for did, obs in real_by_dam.items()}

    # Global archive window
    global_min = dt.date.fromisoformat(before_logs[2])
    global_max = dt.date.fromisoformat(before_logs[3])

    ensure_estimates_table(con)

    ny_inserted = 0
    interp_inserted = 0
    flagged_rows = []
    skipped_long_gap = 0
    skipped_outside_dam_range = 0
    skipped_endpoint_oor = 0
    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def get_neighbors(dates_sorted: list[dt.date], obs: dict, target: dt.date):
        pos = bisect_left(dates_sorted, target)
        prev_pair = (dates_sorted[pos - 1], obs[dates_sorted[pos - 1]][0]) if pos > 0 else None
        next_pair = (dates_sorted[pos], obs[dates_sorted[pos]][0]) if pos < len(dates_sorted) else None
        return prev_pair, next_pair

    inserts = []
    flagged_keys = set()

    for did, slug in dams:
        obs = real_by_dam.get(did, {})
        if not obs:
            continue
        dsorted = sorted_dates_by_dam[did]
        dam_min, dam_max = dsorted[0], dsorted[-1]

        # Build list of all missing dates for this dam inside [global_min, global_max]
        cur = global_min
        missing_dates = []
        while cur <= global_max:
            if cur not in obs:
                missing_dates.append(cur)
            cur += dt.timedelta(days=1)

        accepted_ny_dates = set()

        # Pass 1: Method 1 = next_year_column
        for d in missing_dates:
            nd = next_year_same_date(d)
            if nd is None or nd not in obs:
                continue
            ly_val = obs[nd][1]
            if ly_val is None:
                continue
            ny_src = obs[nd][2] or f"dam_daily_logs:{nd.isoformat()}"
            prev_pair, next_pair = get_neighbors(dsorted, obs, d)
            flag_reason = is_sudden_jump(d, ly_val, prev_pair, next_pair)
            if flag_reason:
                flagged_keys.add((did, d))
                flagged_rows.append([
                    did, slug, d.isoformat(), round(ly_val, 2),
                    prev_pair[0].isoformat() if prev_pair else "",
                    round(prev_pair[1], 2) if prev_pair else "",
                    next_pair[0].isoformat() if next_pair else "",
                    round(next_pair[1], 2) if next_pair else "",
                    f"next_year_bulletin:{ny_src}#last_year_pct",
                    flag_reason,
                ])
                continue
            inserts.append((
                did, d.isoformat(), round(ly_val, 2), "next_year_column",
                f"next_year_bulletin:{ny_src}#last_year_pct", now_iso,
            ))
            accepted_ny_dates.add(d)
            ny_inserted += 1

        # Pass 2: Method 2 = linear interpolation strictly for gaps <= 7 days, bounded on BOTH sides
        # Identify contiguous gaps between consecutive real observations
        for d_left, d_right in zip(dsorted, dsorted[1:]):
            gap_len = (d_right - d_left).days - 1
            if gap_len <= 0:
                continue
            lv = obs[d_left][0]
            rv = obs[d_right][0]
            if gap_len > 7:
                for k in range(1, gap_len + 1):
                    gd = d_left + dt.timedelta(days=k)
                    if gd not in accepted_ny_dates and (did, gd) not in flagged_keys:
                        skipped_long_gap += 1
                continue
            # Gap <= 7 days
            span = (d_right - d_left).days
            for k in range(1, gap_len + 1):
                gd = d_left + dt.timedelta(days=k)
                if gd in accepted_ny_dates or (did, gd) in flagged_keys:
                    continue
                val = round(lv + (k / span) * (rv - lv), 2)
                if val < 0.0 or val > 100.0:
                    skipped_endpoint_oor += 1
                    flagged_rows.append([
                        did, slug, gd.isoformat(), val,
                        d_left.isoformat(), round(lv, 2),
                        d_right.isoformat(), round(rv, 2),
                        f"linear:{d_left.isoformat()}..{d_right.isoformat()}",
                        f"out_of_range({val:.2f})",
                    ])
                    continue
                inserts.append((
                    did, gd.isoformat(), val, "interpolated",
                    f"linear:{d_left.isoformat()}..{d_right.isoformat()}(gap={gap_len}d)", now_iso,
                ))
                interp_inserted += 1

        # Count missing dates strictly outside [dam_min, dam_max] (never extrapolated!)
        for d in missing_dates:
            if d < dam_min or d > dam_max:
                if d not in accepted_ny_dates and (did, d) not in flagged_keys:
                    skipped_outside_dam_range += 1

    con.execute("BEGIN TRANSACTION;")
    con.executemany(
        "INSERT INTO dam_daily_estimates (dam_id, date, value, method, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        inserts,
    )
    con.commit()

    after_logs = con.execute("SELECT COUNT(*), COUNT(DISTINCT reading_date), MIN(reading_date), MAX(reading_date) FROM dam_daily_logs").fetchone()
    assert before_logs == after_logs, f"SAFETY VIOLATION: dam_daily_logs changed! {before_logs} != {after_logs}"

    est_stats = con.execute("SELECT method, COUNT(*), COUNT(DISTINCT date), MIN(date), MAX(date) FROM dam_daily_estimates GROUP BY method").fetchall()
    con.close()

    # Write review flags CSV
    with FLAGS_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["dam_id", "dam_slug", "date", "candidate_value", "prev_date", "prev_value", "next_date", "next_value", "source", "reason"])
        w.writerows(flagged_rows)

    print(f"\nEstimates inserted: total={len(inserts):,} (next_year_column={ny_inserted:,}, interpolated={interp_inserted:,})")
    print(f"Flagged for review (NOT accepted): {len(flagged_rows):,} -> {FLAGS_CSV}")
    print(f"Left empty (gap > 7d, no valid next_year_column): {skipped_long_gap:,}")
    print(f"Left empty (outside dam range, never extrapolated): {skipped_outside_dam_range:,}")
    print(f"By method in DB: {est_stats}")

    # Run backtest against hidden real readings
    print("\nRunning backtest against hidden real readings...", flush=True)
    bt = run_backtest(real_by_dam)
    BACKTEST_JSON.write_text(json.dumps(bt, indent=2), encoding="utf-8")

    md = [
        "# Estimates Table & Backtest Evaluation Report",
        "",
        f"- **Generated:** `{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S IST')}`",
        f"- **`dam_daily_logs` untouched check:** `PASS` (`{after_logs[0]:,}` rows, `{after_logs[1]}` dates, `{after_logs[2]}` → `{after_logs[3]}`)",
        f"- **`dam_daily_estimates` populated:** `{len(inserts):,}` rows (`next_year_column`: `{ny_inserted:,}`, `interpolated`: `{interp_inserted:,}`)",
        f"- **Flagged for review (rejected, not inserted):** `{len(flagged_rows):,}` (see `reports/estimate_review_flags.csv`)",
        f"- **Left empty (gap > 7 days without valid `next_year_column`):** `{skipped_long_gap:,}` dam-days",
        f"- **Left empty (outside dam's observed date range — never extrapolated):** `{skipped_outside_dam_range:,}` dam-days",
        "",
        "## 1. Overall Accuracy Against Hidden Real Readings (units: percentage points of capacity)",
        "",
        "| Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
        fmt_row("`next_year_column` (all paired real rows)", bt["overall"]["next_year_column"]),
        fmt_row("`interpolated` (all held-out 1–7d blocks)", bt["overall"]["interpolated"]),
        fmt_row("`next_year_column` (same held-out subset)", bt["overall"]["paired_next_year_column"]),
        fmt_row("`interpolated` (same held-out subset)", bt["overall"]["paired_interpolated"]),
        "",
        "## 2. Linear Interpolation Error by Gap Length",
        "",
        "| Gap Length | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for gb in ("1 day", "2–3 days", "4–7 days"):
        md.append(fmt_row(gb, bt["interpolated_by_gap_bucket"][gb]))
    md.append("")
    md.append("### Exact Gap Length Breakdown (1–7 days)")
    md.append("")
    md.append("| Gap Length | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |")
    md.append("|---|---:|---:|---:|---:|---:|---:|---:|")
    for L in range(1, 8):
        md.append(fmt_row(f"{L} day{'s' if L > 1 else ''}", bt["interpolated_by_gap_exact"][str(L)]))

    md.append("")
    md.append("## 3. Error by Season & Method")
    md.append("")
    md.append("| Season | Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |")
    md.append("|---|---|---:|---:|---:|---:|---:|---:|---:|")
    for s in ("Winter (Dec–Feb)", "Pre-monsoon (Mar–May)", "Monsoon (Jun–Sep)", "Post-monsoon (Oct–Nov)"):
        m_ny = bt["by_season"][s]["next_year_column"]
        m_in = bt["by_season"][s]["interpolated"]
        md.append(f"| {s} | `next_year_column` | {m_ny['n']:,} | {m_ny['mae']:.2f} | {m_ny['rmse']:.2f} | {m_ny['median_ae']:.2f} | {m_ny['p95_ae']:.2f} | {m_ny['max_ae']:.2f} | {m_ny['bias']:+.2f} |" if m_ny["n"] else f"| {s} | `next_year_column` | 0 | — | — | — | — | — | — |")
        md.append(f"| {s} | `interpolated` | {m_in['n']:,} | {m_in['mae']:.2f} | {m_in['rmse']:.2f} | {m_in['median_ae']:.2f} | {m_in['p95_ae']:.2f} | {m_in['max_ae']:.2f} | {m_in['bias']:+.2f} |" if m_in["n"] else f"| {s} | `interpolated` | 0 | — | — | — | — | — | — |")

    md.append("")
    md.append("## 4. Paired Head-to-Head Comparison (Same Hidden Real Readings)")
    md.append("")
    md.append("| Gap Length · Season | Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |")
    md.append("|---|---|---:|---:|---:|---:|---:|---:|---:|")
    for gb in ("1 day", "2–3 days", "4–7 days"):
        for s in ("Winter (Dec–Feb)", "Pre-monsoon (Mar–May)", "Monsoon (Jun–Sep)", "Post-monsoon (Oct–Nov)"):
            pair = bt["paired_by_gap_and_season"][f"{gb} | {s}"]
            for meth in ("next_year_column", "interpolated"):
                m = pair[meth]
                if m["n"] == 0:
                    continue
                md.append(f"| {gb} · {s} | `{meth}` | {m['n']:,} | {m['mae']:.2f} | {m['rmse']:.2f} | {m['median_ae']:.2f} | {m['p95_ae']:.2f} | {m['max_ae']:.2f} | {m['bias']:+.2f} |")

    BACKTEST_MD.write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"Backtest report written to {BACKTEST_MD}")


if __name__ == "__main__":
    main()
