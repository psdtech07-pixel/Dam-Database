# Complete Coverage Summary (`dam_daily_logs` + `dam_daily_calculated`)

- **Generated:** `2026-12-31 16:00:01 IST`
- **Date Range:** `2022-05-03` → `2026-12-31` (`1,704` calendar days × `138` dams = **`235,152`** dam-day slots)
- **`dam_daily_logs` untouched:** `PASS` (`219,796` official rows)
- **Overlap (`dam_daily_logs` ∩ `dam_daily_calculated`):** `0`
- **Total covered:** **`235,152 / 235,152` (100.00%)**

| Tier / Table | Method | Rows | Share of Total |
|---|---|---:|---:|
| `dam_daily_logs` | Official WRD / Pravah-AI | 219,796 | 93.47% |
| `dam_daily_calculated` | `pdf_revised_capacity` | 3,562 | 1.51% |
| `dam_daily_calculated` | `next_year_column` | 3,754 | 1.60% |
| `dam_daily_calculated` | `interpolated` (`≤ 7d`) | 4,217 | 1.79% |
| `dam_daily_calculated` | `approximate` (`>7d`: 1,113, seasonal: 2,710, nearest: 0) | 3,823 | 1.63% |

- **Review flags (rejected `next_year_column` candidates):** `141` → `reports/estimate_review_flags.csv`
