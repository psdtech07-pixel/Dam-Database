# Estimates Table & Backtest Evaluation Report

- **Generated:** `2026-12-31 15:44:28 IST`
- **`dam_daily_logs` untouched check:** `PASS` (`219,671` rows, `1646` dates, `2022-05-03` → `2026-12-30`)
- **`dam_daily_estimates` populated:** `8,686` rows (`next_year_column`: `4,714`, `interpolated`: `3,972`)
- **Flagged for review (rejected, not inserted):** `157` (see `reports/estimate_review_flags.csv`)
- **Left empty (gap > 7 days without valid `next_year_column`):** `1,483` dam-days
- **Left empty (outside dam's observed date range — never extrapolated):** `5,017` dam-days

## 1. Overall Accuracy Against Hidden Real Readings (units: percentage points of capacity)

| Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `next_year_column` (all paired real rows) | 162,229 | 0.38 | 2.92 | 0.00 | 0.85 | 100.00 | +0.12 |
| `interpolated` (all held-out 1–7d blocks) | 963,344 | 1.11 | 4.27 | 0.09 | 5.00 | 100.00 | +0.03 |
| `next_year_column` (same held-out subset) | 697,056 | 0.37 | 2.73 | 0.00 | 0.84 | 100.00 | +0.12 |
| `interpolated` (same held-out subset) | 697,056 | 1.21 | 4.51 | 0.09 | 5.58 | 100.00 | +0.04 |

## 2. Linear Interpolation Error by Gap Length

| Gap Length | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 day | 102,032 | 0.73 | 3.32 | 0.02 | 2.91 | 100.00 | -0.00 |
| 2–3 days | 273,276 | 0.93 | 3.89 | 0.06 | 3.97 | 100.00 | +0.02 |
| 4–7 days | 588,036 | 1.27 | 4.58 | 0.13 | 5.78 | 100.00 | +0.04 |

### Exact Gap Length Breakdown (1–7 days)

| Gap Length | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 day | 102,032 | 0.73 | 3.32 | 0.02 | 2.91 | 100.00 | -0.00 |
| 2 days | 130,909 | 0.87 | 3.75 | 0.05 | 3.68 | 100.00 | +0.03 |
| 3 days | 142,367 | 0.98 | 4.01 | 0.07 | 4.25 | 100.00 | +0.02 |
| 4 days | 146,582 | 1.12 | 4.26 | 0.09 | 5.18 | 100.00 | +0.00 |
| 5 days | 148,237 | 1.22 | 4.49 | 0.12 | 5.44 | 100.00 | +0.06 |
| 6 days | 148,156 | 1.32 | 4.68 | 0.14 | 6.04 | 100.00 | +0.07 |
| 7 days | 145,061 | 1.41 | 4.87 | 0.16 | 6.49 | 100.00 | +0.03 |

## 3. Error by Season & Method

| Season | Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Winter (Dec–Feb) | `next_year_column` | 37,335 | 0.24 | 1.75 | 0.00 | 0.69 | 97.24 | +0.13 |
| Winter (Dec–Feb) | `interpolated` | 228,268 | 0.78 | 3.71 | 0.06 | 2.68 | 96.55 | +0.01 |
| Pre-monsoon (Mar–May) | `next_year_column` | 35,507 | 0.46 | 2.78 | 0.00 | 1.33 | 76.22 | +0.28 |
| Pre-monsoon (Mar–May) | `interpolated` | 212,508 | 0.96 | 4.03 | 0.09 | 3.62 | 91.96 | +0.04 |
| Monsoon (Jun–Sep) | `next_year_column` | 58,764 | 0.55 | 3.96 | 0.00 | 1.21 | 100.00 | +0.06 |
| Monsoon (Jun–Sep) | `interpolated` | 344,131 | 1.57 | 4.94 | 0.19 | 7.51 | 100.00 | +0.04 |
| Post-monsoon (Oct–Nov) | `next_year_column` | 30,623 | 0.15 | 1.47 | 0.00 | 0.39 | 99.95 | +0.03 |
| Post-monsoon (Oct–Nov) | `interpolated` | 178,437 | 0.84 | 3.83 | 0.03 | 3.60 | 100.00 | +0.03 |

## 4. Paired Head-to-Head Comparison (Same Hidden Real Readings)

| Gap Length · Season | Method | N | MAE (pp) | RMSE (pp) | Median |err| | P95 |err| | Max |err| | Bias (pp) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 1 day · Winter (Dec–Feb) | `next_year_column` | 17,444 | 0.24 | 1.66 | 0.00 | 0.69 | 78.34 | +0.12 |
| 1 day · Winter (Dec–Feb) | `interpolated` | 17,444 | 0.54 | 3.08 | 0.00 | 1.51 | 61.67 | -0.07 |
| 1 day · Pre-monsoon (Mar–May) | `next_year_column` | 15,897 | 0.47 | 2.90 | 0.00 | 1.38 | 76.22 | +0.27 |
| 1 day · Pre-monsoon (Mar–May) | `interpolated` | 15,897 | 0.60 | 3.00 | 0.01 | 1.78 | 76.94 | +0.03 |
| 1 day · Monsoon (Jun–Sep) | `next_year_column` | 27,469 | 0.50 | 3.62 | 0.00 | 1.12 | 93.29 | +0.08 |
| 1 day · Monsoon (Jun–Sep) | `interpolated` | 27,469 | 1.12 | 4.03 | 0.09 | 5.39 | 100.00 | +0.01 |
| 1 day · Post-monsoon (Oct–Nov) | `next_year_column` | 14,279 | 0.16 | 1.51 | 0.00 | 0.39 | 99.95 | +0.04 |
| 1 day · Post-monsoon (Oct–Nov) | `interpolated` | 14,279 | 0.64 | 3.31 | 0.00 | 2.52 | 100.00 | +0.01 |
| 2–3 days · Winter (Dec–Feb) | `next_year_column` | 46,923 | 0.25 | 1.86 | 0.00 | 0.69 | 97.24 | +0.13 |
| 2–3 days · Winter (Dec–Feb) | `interpolated` | 46,923 | 0.68 | 3.58 | 0.03 | 2.06 | 96.55 | +0.02 |
| 2–3 days · Pre-monsoon (Mar–May) | `next_year_column` | 41,313 | 0.47 | 2.80 | 0.00 | 1.38 | 76.22 | +0.28 |
| 2–3 days · Pre-monsoon (Mar–May) | `interpolated` | 41,313 | 0.79 | 3.55 | 0.05 | 2.73 | 76.36 | +0.05 |
| 2–3 days · Monsoon (Jun–Sep) | `next_year_column` | 72,880 | 0.51 | 3.64 | 0.00 | 1.17 | 100.00 | +0.07 |
| 2–3 days · Monsoon (Jun–Sep) | `interpolated` | 72,880 | 1.44 | 4.74 | 0.17 | 6.87 | 100.00 | +0.01 |
| 2–3 days · Post-monsoon (Oct–Nov) | `next_year_column` | 38,104 | 0.16 | 1.50 | 0.00 | 0.40 | 99.95 | +0.03 |
| 2–3 days · Post-monsoon (Oct–Nov) | `interpolated` | 38,104 | 0.78 | 3.79 | 0.00 | 3.33 | 99.97 | +0.04 |
| 4–7 days · Winter (Dec–Feb) | `next_year_column` | 100,524 | 0.25 | 1.85 | 0.00 | 0.69 | 97.24 | +0.13 |
| 4–7 days · Winter (Dec–Feb) | `interpolated` | 100,524 | 1.01 | 4.44 | 0.08 | 3.64 | 96.55 | +0.02 |
| 4–7 days · Pre-monsoon (Mar–May) | `next_year_column` | 87,161 | 0.47 | 2.78 | 0.00 | 1.39 | 76.22 | +0.28 |
| 4–7 days · Pre-monsoon (Mar–May) | `interpolated` | 87,161 | 1.11 | 4.26 | 0.12 | 4.59 | 91.96 | +0.06 |
| 4–7 days · Monsoon (Jun–Sep) | `next_year_column` | 152,851 | 0.49 | 3.49 | 0.00 | 1.15 | 100.00 | +0.09 |
| 4–7 days · Monsoon (Jun–Sep) | `interpolated` | 152,851 | 1.97 | 5.61 | 0.33 | 9.30 | 100.00 | +0.08 |
| 4–7 days · Post-monsoon (Oct–Nov) | `next_year_column` | 82,211 | 0.16 | 1.63 | 0.00 | 0.41 | 99.95 | +0.03 |
| 4–7 days · Post-monsoon (Oct–Nov) | `interpolated` | 82,211 | 1.01 | 4.35 | 0.04 | 4.67 | 100.00 | +0.05 |
