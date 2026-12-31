/**
 * Charting Module (Region Trends, Seasonal Overlays, Volume Breakdown, Dam Trend Charts)
 */

import {
  state, DAM_COLORS, getRegionDams, getThemeColors,
  loadRegionTrends, loadRegionCalculated, loadDamHistory, loadDamCalculated, formatVolumeNumber
} from './state.js';
import { isMarathi, tr, trDiv, getDisplayDamName } from './i18n.js';

let volumeChartInstance = null;
let damDetailChartInstance = null;
let regionAggregateChartInstance = null;

export function clearChartError(canvas) {
  const wrap = canvas?.parentElement;
  if (!wrap) return;
  const old = wrap.querySelector('.viz-error-box');
  if (old) old.remove();
}

export function showChartError(canvas) {
  const wrap = canvas?.parentElement;
  if (!wrap) return;
  clearChartError(canvas);
  const box = document.createElement('div');
  box.className = 'viz-error-box';
  box.innerHTML = `<span>${tr('chartLoadErr')}</span><button type="button" class="viz-retry-btn" onclick="retryChartRender('${canvas.id}')">${tr('retryBtn')}</button>`;
  wrap.appendChild(box);
}

export function hasActiveCharts() {
  return Boolean(regionAggregateChartInstance || volumeChartInstance || damDetailChartInstance);
}

export function findSameDateYearEntry(series, targetYear, mmdd) {
  if (!Array.isArray(series) || !series.length || !mmdd) return null;
  const byDate = {};
  series.forEach(p => { if (p && p.d) byDate[p.d] = p.p; });
  const parts = mmdd.split('-');
  const mm = Number(parts[0]);
  const dd = Number(parts[1]);
  if (!mm || !dd) return null;
  for (const off of [0, -1, 1, -2, 2, -3, 3]) {
    const dt = new Date(Date.UTC(targetYear, mm - 1, dd + off));
    const iso = dt.toISOString().slice(0, 10);
    if (byDate[iso] !== undefined && byDate[iso] !== null) {
      return { pct: Number(byDate[iso]), date: iso, exact: off === 0 };
    }
  }
  return null;
}

export function findSameDateYearPct(series, targetYear, mmdd) {
  const entry = findSameDateYearEntry(series, targetYear, mmdd);
  return entry ? entry.pct : null;
}

export function buildSeasonalDatasetsFromSeries(points) {
  const slots = [];
  const d0 = new Date(2024, 0, 1);
  for (let i = 0; i < 366; i++) {
    const dt = new Date(d0.getTime() + i * 86400000);
    slots.push(`${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`);
  }
  const byYear = {};
  (points || []).forEach(pt => {
    const iso = pt.d || pt.date;
    if (!iso || iso.length < 10) return;
    const yr = iso.slice(0, 4);
    const mmdd = iso.slice(5, 10);
    if (!byYear[yr]) byYear[yr] = {};
    byYear[yr][mmdd] = pt.p !== undefined ? pt.p : pt.pct;
  });
  const yearColors = { '2022': '#a855f7', '2023': '#94a3b8', '2024': '#f59e0b', '2025': '#10b981', '2026': '#2563eb', '2027': '#06b6d4' };
  const sortedYears = Object.keys(byYear).sort();
  const latestYr = sortedYears[sortedYears.length - 1];
  const datasets = sortedYears.map(yr => ({
    label: yr,
    data: slots.map(s => byYear[yr][s] !== undefined ? byYear[yr][s] : null),
    borderColor: yearColors[yr] || '#8b5cf6',
    borderWidth: yr === latestYr ? 2.6 : 1.8,
    pointRadius: 0,
    tension: 0.2,
    spanGaps: true,
    fill: false,
  }));
  return { labels: slots.map(s => `${s.slice(3)}/${s.slice(0, 2)}`), datasets };
}

export function buildToJuneHistoricalDatasets(series, anchorDateIso) {
  const anchor = (anchorDateIso && anchorDateIso.length >= 10) ? anchorDateIso : '2026-12-30';
  const anchorMm = Number(anchor.slice(5, 7));
  const anchorDd = Number(anchor.slice(8, 10));
  const anchorMmDd = anchor.slice(5, 10);
  const crossesYear = anchorMmDd > '06-30';

  const startRef = Date.UTC(2023, anchorMm - 1, anchorDd);
  const endRef = Date.UTC(crossesYear ? 2024 : 2023, 5, 30);
  const totalDays = Math.max(1, Math.round((endRef - startRef) / 86400000) + 1);

  const byDate = {};
  const yearSet = new Set();
  (series || []).forEach(pt => {
    const iso = pt.d || pt.date;
    if (!iso || iso.length < 10) return;
    byDate[iso] = pt.p !== undefined ? pt.p : pt.pct;
    yearSet.add(Number(iso.slice(0, 4)));
  });

  const sortedYears = Array.from(yearSet).sort((a, b) => a - b);
  const labels = [];
  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(startRef + i * 86400000);
    labels.push(`${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  const palette = ['#64748b', '#94a3b8', '#475569', '#1d4ed8', '#047857'];
  const datasets = [];
  sortedYears.forEach((yr) => {
    const endIso = `${crossesYear ? yr + 1 : yr}-06-30`;
    if (endIso > anchor) return; // Strictly completed past seasons only, never a forecast
    const startMs = Date.UTC(yr, anchorMm - 1, anchorDd);
    const data = [];
    let validPts = 0;
    for (let i = 0; i < totalDays; i++) {
      const iso = new Date(startMs + i * 86400000).toISOString().slice(0, 10);
      const val = byDate[iso];
      if (val !== undefined && val !== null) {
        data.push(Number(val));
        validPts++;
      } else {
        data.push(null);
      }
    }
    if (validPts < 5) return;
    const seasonTag = crossesYear ? `${yr}–${String(yr + 1).slice(-2)}` : `${yr}`;
    const col = palette[datasets.length % palette.length];
    datasets.push({
      label: isMarathi() ? `${seasonTag} (इतिहास)` : `${seasonTag} (History)`,
      data,
      borderColor: col,
      backgroundColor: col,
      borderWidth: 2,
      pointRadius: 0,
      tension: 0.2,
      spanGaps: true,
      fill: false,
    });
  });

  return { labels, datasets };
}

export function setRegionTrendDays(days, btnElem) {
  state.currentRegionTrendDays = days;
  state.regionSeasonalMode = false;
  state.regionJuneHistoryMode = false;
  const sBtn = document.getElementById('regionSeasonalOverlayBtn');
  if (sBtn) sBtn.classList.remove('active');
  const jBtn = document.getElementById('regionJuneHistoryBtn');
  if (jBtn) jBtn.classList.remove('active');
  document.querySelectorAll('.region-range-btn').forEach(b => b.classList.remove('active'));
  if (btnElem) btnElem.classList.add('active');
  renderRegionAggregateChart(days);
}

export function toggleRegionSeasonalOverlay(btnElem) {
  state.regionSeasonalMode = !state.regionSeasonalMode;
  if (btnElem) btnElem.classList.toggle('active', state.regionSeasonalMode);
  if (state.regionSeasonalMode) {
    state.regionCompareDivsMode = false;
    state.regionJuneHistoryMode = false;
    const cBtn = document.getElementById('regionCompareDivsBtn');
    if (cBtn) cBtn.classList.remove('active');
    const jBtn = document.getElementById('regionJuneHistoryBtn');
    if (jBtn) jBtn.classList.remove('active');
  }
  renderRegionAggregateChart(state.currentRegionTrendDays);
}

export function toggleRegionCompareDivisions(btnElem) {
  state.regionCompareDivsMode = !state.regionCompareDivsMode;
  if (btnElem) btnElem.classList.toggle('active', state.regionCompareDivsMode);
  if (state.regionCompareDivsMode) {
    state.regionSeasonalMode = false;
    state.regionJuneHistoryMode = false;
    const sBtn = document.getElementById('regionSeasonalOverlayBtn');
    if (sBtn) sBtn.classList.remove('active');
    const jBtn = document.getElementById('regionJuneHistoryBtn');
    if (jBtn) jBtn.classList.remove('active');
  }
  renderRegionAggregateChart(state.currentRegionTrendDays);
}

export function toggleRegionJuneHistory(btnElem) {
  state.regionJuneHistoryMode = !state.regionJuneHistoryMode;
  if (btnElem) btnElem.classList.toggle('active', state.regionJuneHistoryMode);
  if (state.regionJuneHistoryMode) {
    state.regionSeasonalMode = false;
    state.regionCompareDivsMode = false;
    const sBtn = document.getElementById('regionSeasonalOverlayBtn');
    if (sBtn) sBtn.classList.remove('active');
    const cBtn = document.getElementById('regionCompareDivsBtn');
    if (cBtn) cBtn.classList.remove('active');
  }
  renderRegionAggregateChart(state.currentRegionTrendDays);
}

export async function renderRegionAggregateChart(days = state.currentRegionTrendDays) {
  const canvas = document.getElementById('regionAggregateChart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') { showChartError(canvas); return; }
  const rt = await loadRegionTrends();
  if (!rt) { showChartError(canvas); return; }
  clearChartError(canvas);

  const colors = getThemeColors();
  const key = state.currentActiveRegion || 'ALL';
  const regionLabels = {
    'ALL': isMarathi() ? 'महाराष्ट्र' : 'Maharashtra',
    'Pune': isMarathi() ? 'पुणे विभाग' : 'Pune Region',
    'Kokan': isMarathi() ? 'कोकण विभाग' : 'Konkan Division',
    'Nashik': isMarathi() ? 'नाशिक विभाग' : 'Nashik Division',
    'Chhatrapati Sambhajinagar': isMarathi() ? 'मराठवाडा (संभाजीनगर)' : 'Marathwada (Sambhajinagar)',
    'Amravati': isMarathi() ? 'अमरावती विभाग' : 'Amravati Division',
    'Nagpur': isMarathi() ? 'नागपूर विभाग' : 'Nagpur Division',
  };

  const headEl = document.getElementById('regionTrendHeading');
  const subEl = document.getElementById('regionTrendSub');
  const activeRegionTitle = state.regionCompareDivsMode
    ? (isMarathi() ? 'महाराष्ट्र आणि सर्व ६ विभाग' : 'Maharashtra & All 6 Divisions')
    : (regionLabels[key] || trDiv(key));
  if (headEl) {
    headEl.innerHTML = isMarathi()
      ? `<span id="regionTrendTitleName">${activeRegionTitle}</span> — पाणीसाठा कल`
      : `Water Storage Trends for <span id="regionTrendTitleName">${activeRegionTitle}</span>`;
  }

  const regionJuneNotice = document.getElementById('regionJuneDisclaimer');
  if (regionJuneNotice) regionJuneNotice.style.display = state.regionJuneHistoryMode ? 'block' : 'none';

  let labels = [];
  let datasets = [];

  if (state.regionJuneHistoryMode) {
    const series = rt[key] || rt.ALL || [];
    const anchorIso = state.latestSnapshot?.batch_date || (series.length ? series[series.length - 1].d : '2026-12-30');
    const juneHist = buildToJuneHistoricalDatasets(series, anchorIso);
    labels = juneHist.labels;
    datasets = juneHist.datasets;
    if (subEl) subEl.innerText = isMarathi()
      ? `${regionLabels[key] || trDiv(key)} — मागील वर्षांमधील आजच्या दिनांकापासून ३० जूनपर्यंतचा वास्तविक इतिहास (अंदाज नाही)`
      : `${regionLabels[key] || key} — past years from this date through 30 June (historical record, not a forecast)`;
  } else if (state.regionCompareDivsMode) {
    const keys = ['ALL', 'Pune', 'Kokan', 'Nashik', 'Chhatrapati Sambhajinagar', 'Amravati', 'Nagpur'];
    const divShort = isMarathi()
      ? { 'ALL': 'संपूर्ण महाराष्ट्र', 'Pune': 'पुणे', 'Kokan': 'कोकण', 'Nashik': 'नाशिक', 'Chhatrapati Sambhajinagar': 'संभाजीनगर', 'Amravati': 'अमरावती', 'Nagpur': 'नागपूर' }
      : { 'ALL': 'Maharashtra Total', 'Pune': 'Pune', 'Kokan': 'Konkan', 'Nashik': 'Nashik', 'Chhatrapati Sambhajinagar': 'Sambhajinagar', 'Amravati': 'Amravati', 'Nagpur': 'Nagpur' };
    let allDates = (rt.ALL || []).map(p => p.d);
    if (days !== 'all' && typeof days === 'number') allDates = allDates.slice(-days);
    labels = allDates.map(d => `${d.slice(8, 10)}/${d.slice(5, 7)}`);
    datasets = keys.map((k, idx) => {
      const map = {};
      (rt[k] || []).forEach(p => { map[p.d] = p.p; });
      const col = k === 'ALL' ? (colors.isDark ? '#f8fafc' : '#0f172a') : DAM_COLORS[(idx - 1) % DAM_COLORS.length];
      return {
        label: `${divShort[k]} (%)`,
        data: allDates.map(d => map[d] !== undefined ? map[d] : null),
        borderColor: col,
        backgroundColor: col,
        borderWidth: k === 'ALL' ? 2.6 : 1.8,
        borderDash: k === 'ALL' ? [5, 4] : [],
        pointRadius: 0,
        tension: 0.2,
        fill: false,
        spanGaps: true,
      };
    });
    if (subEl) subEl.innerText = isMarathi()
      ? 'संपूर्ण महाराष्ट्र व ६ प्रशासकीय विभागांमधील क्षमतेनुसार एकूण पाणीसाठा (%)'
      : 'Capacity-weighted aggregate fill level (%) across Total Maharashtra & all 6 administrative divisions';
  } else if (state.regionSeasonalMode) {
    const series = rt[key] || rt.ALL || [];
    const seasonal = buildSeasonalDatasetsFromSeries(series);
    labels = seasonal.labels;
    datasets = seasonal.datasets;
    const yrs = datasets.map(d => d.label);
    const yrSpan = yrs.length ? `${yrs[0]}–${yrs[yrs.length - 1]}` : '2022–2026';
    if (subEl) subEl.innerText = isMarathi()
      ? `${regionLabels[key] || trDiv(key)} — ${yrSpan} बहुवार्षिक हंगामी तुलना`
      : `${yrSpan} multi-year seasonal overlay for ${regionLabels[key] || key}`;
  } else {
    let primaryPts = rt[key] || rt.ALL || [];
    if (days !== 'all' && typeof days === 'number') primaryPts = primaryPts.slice(-days);
    const minD = primaryPts.length ? primaryPts[0].d : null;
    const maxD = primaryPts.length ? primaryPts[primaryPts.length - 1].d : null;
    const regCalcAll = await loadRegionCalculated();
    const calcList = (minD && maxD && regCalcAll && Array.isArray(regCalcAll[key]))
      ? regCalcAll[key].filter(p => p && p.d >= minD && p.d <= maxD)
      : [];

    const officialMap = {};
    primaryPts.forEach(p => { officialMap[p.d] = p.p; });
    const calcMap = {};
    calcList.forEach(p => { if (officialMap[p.d] === undefined) calcMap[p.d] = p; });

    const dateSlice = Array.from(new Set([...Object.keys(officialMap), ...Object.keys(calcMap)])).sort();
    labels = dateSlice.map(d => `${d.slice(8, 10)}/${d.slice(5, 7)}`);
    const primaryLabel = key === 'ALL'
      ? (isMarathi() ? 'संपूर्ण महाराष्ट्र (138 प्रमुख धरणे)' : 'Total Maharashtra (138 Major Dams)')
      : (isMarathi() ? `${regionLabels[key] || trDiv(key)} एकूण` : `${regionLabels[key] || key} Total`);
    const fillBg = colors.isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(29, 78, 216, 0.08)';
    const officialColor = colors.isDark ? '#38bdf8' : '#1d4ed8';
    datasets = [{
      label: `${primaryLabel} (%)`,
      data: dateSlice.map(d => officialMap[d] !== undefined ? officialMap[d] : (calcMap[d] !== undefined ? calcMap[d].p : null)),
      borderColor: officialColor,
      backgroundColor: fillBg,
      fill: true,
      borderWidth: 2.5,
      pointRadius: dateSlice.map(d => {
        if (dateSlice.length > 60) return 0;
        return officialMap[d] !== undefined ? 2.5 : 2.2;
      }),
      pointBackgroundColor: dateSlice.map(d => officialMap[d] !== undefined ? officialColor : '#f59e0b'),
      tension: 0.2,
      spanGaps: true,
      segment: {
        borderDash: ctx => {
          const i0 = ctx.p0DataIndex;
          const i1 = ctx.p1DataIndex;
          return (calcMap[dateSlice[i0]] !== undefined || calcMap[dateSlice[i1]] !== undefined) ? [5, 4] : undefined;
        },
        borderColor: ctx => {
          const i0 = ctx.p0DataIndex;
          const i1 = ctx.p1DataIndex;
          return (calcMap[dateSlice[i0]] !== undefined || calcMap[dateSlice[i1]] !== undefined) ? '#f59e0b' : undefined;
        }
      },
      _calcMap: calcMap,
      _dateSlice: dateSlice,
    }];
    if (calcList.length > 0) {
      datasets.push({
        label: tr('estimatedLabel'),
        data: dateSlice.map(() => null),
        borderColor: '#f59e0b',
        backgroundColor: 'transparent',
        borderWidth: 2,
        borderDash: [5, 4],
        pointRadius: 0,
        fill: false,
        _isLegendOnly: true,
      });
    }
    if (key !== 'ALL' && rt.ALL) {
      const mhMap = {};
      rt.ALL.forEach(p => { mhMap[p.d] = p.p; });
      datasets.push({
        label: isMarathi() ? 'संपूर्ण महाराष्ट्र (%)' : 'Total Maharashtra (%)',
        data: dateSlice.map(d => mhMap[d] !== undefined ? mhMap[d] : null),
        borderColor: colors.isDark ? '#94a3b8' : '#64748b',
        borderWidth: 1.8,
        borderDash: [5, 4],
        pointRadius: 0,
        tension: 0.2,
        fill: false,
        spanGaps: true,
      });
    }
    if (subEl) {
      if (isMarathi()) {
        subEl.innerText = key === 'ALL'
          ? 'महाराष्ट्रातील सर्व १३८ प्रमुख धरणांतील ऐतिहासिक उपयुक्त पाणीसाठा (%)'
          : `${regionLabels[key] || trDiv(key)} मधील ऐतिहासिक उपयुक्त पाणीसाठा (%) विरुद्ध महाराष्ट्र सरासरी`;
      } else {
        subEl.innerText = key === 'ALL'
          ? 'Historical capacity-weighted live storage (%) across all 138 major dams in Maharashtra (May 2022–present)'
          : `Historical capacity-weighted live storage (%) for ${regionLabels[key] || key} vs Maharashtra baseline`;
      }
    }
  }

  try {
    if (regionAggregateChartInstance) regionAggregateChartInstance.destroy();
    regionAggregateChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: datasets.length > 1,
            position: 'top',
            align: 'end',
            labels: { boxWidth: 10, usePointStyle: true, color: colors.textColor, font: { family: 'Inter', size: 11, weight: '500' } }
          },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: ctx => {
                if (ctx.dataset._isLegendOnly) return null;
                if (ctx.parsed.y === null || ctx.parsed.y === undefined) return ` ${ctx.dataset.label}: —`;
                if (ctx.dataset._calcMap && ctx.dataset._dateSlice) {
                  const dIso = ctx.dataset._dateSlice[ctx.dataIndex];
                  if (ctx.dataset._calcMap[dIso] !== undefined) {
                    return ` ${tr('estimatedLabel')}: ${ctx.parsed.y.toFixed(2)}%`;
                  }
                }
                return ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}%`;
              }
            }
          }
        },
        scales: {
          x: { grid: { color: colors.gridColor, drawBorder: false }, ticks: { color: colors.textColor, font: { family: 'Inter', size: 10 }, maxTicksLimit: 12 } },
          y: { min: 0, max: 100, grid: { color: colors.gridColor, drawBorder: false }, ticks: { color: colors.textColor, font: { family: 'Inter', size: 10 }, callback: v => v + '%' } }
        }
      }
    });
  } catch (err) {
    console.error('Region chart render error:', err);
    showChartError(canvas);
  }
}

export function renderVolumeChart() {
  const canvas = document.getElementById('volumeChart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') { showChartError(canvas); return; }

  const regionDams = getRegionDams(state.currentActiveRegion);
  const colors = getThemeColors();

  const sorted = [...regionDams]
    .sort((a, b) => (Number(b.design_live_mcm) || 0) - (Number(a.design_live_mcm) || 0))
    .slice(0, 7);

  if (sorted.length === 0) return;

  const unit = state.activeUnit || 'TMC';
  const mult = unit === 'TMC' ? 0.035315 : (unit === 'ML' ? 1000 : 1);
  const labels = sorted.map(d => getDisplayDamName(d));
  const storedData = sorted.map(d => (Number(d.live_mcm) || 0) * mult);
  const remainingData = sorted.map(d => Math.max(0, (Number(d.design_live_mcm) || 0) - (Number(d.live_mcm) || 0)) * mult);

  clearChartError(canvas);
  try {
    if (volumeChartInstance) volumeChartInstance.destroy();

    volumeChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: isMarathi() ? `उपलब्ध साठा (${unit})` : `Stored Water (${unit})`, data: storedData, backgroundColor: colors.isDark ? '#38bdf8' : '#1d4ed8', borderRadius: 4 },
          { label: isMarathi() ? `शिल्लक क्षमता (${unit})` : `Remaining Capacity (${unit})`, data: remainingData, backgroundColor: colors.isDark ? '#334155' : '#cbd5e1', borderRadius: 4 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { color: colors.textColor, font: { family: 'Noto Sans, sans-serif', size: 11 }, maxRotation: 30 } },
          y: { stacked: true, grid: { color: colors.gridColor, drawBorder: false }, ticks: { color: colors.textColor, font: { family: 'Noto Sans, sans-serif', size: 11 } } },
        },
        plugins: {
          legend: { position: 'top', align: 'end', labels: { boxWidth: 10, color: colors.textColor, font: { family: 'Noto Sans, sans-serif', size: 12 } } },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: ctx => ` ${ctx.dataset.label}: ${formatVolumeNumber((Number(ctx.parsed.y) || 0) / mult, unit)}`
            }
          }
        }
      }
    });
  } catch (err) {
    console.error('Volume chart render error:', err);
    showChartError(canvas);
  }
}

export function setDamDetailChartDays(days, btnElem) {
  state.currentDamDetailChartDays = days;
  state.seasonalDamMode = false;
  state.damJuneHistoryMode = false;
  const sBtn = document.getElementById('dpSeasonalOverlayBtn');
  if (sBtn) sBtn.classList.remove('active');
  const jBtn = document.getElementById('dpJuneHistoryBtn');
  if (jBtn) jBtn.classList.remove('active');
  document.querySelectorAll('.dam-chart-header .range-btn').forEach(b => b.classList.remove('active'));
  if (btnElem) btnElem.classList.add('active');
  if (state.currentDamSlug) renderDamDetailTrendChart(state.currentDamSlug, days);
}

export async function renderDamDetailTrendChart(slug, days = state.currentDamDetailChartDays) {
  const dpJuneNotice = document.getElementById('dpJuneDisclaimer');
  if (dpJuneNotice) dpJuneNotice.style.display = 'none';
  const canvas = document.getElementById('damDetailTrendChart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') { showChartError(canvas); return; }

  const [history, calculated] = await Promise.all([loadDamHistory(slug), loadDamCalculated(slug)]);
  if (!history || !history.length) { showChartError(canvas); return; }
  clearChartError(canvas);
  const colors = getThemeColors();
  let filtered = [...history];
  if (days !== 'all' && typeof days === 'number') filtered = filtered.slice(-days);

  const minD = filtered[0].d || filtered[0].date;
  const maxD = filtered[filtered.length - 1].d || filtered[filtered.length - 1].date;
  const officialMap = {};
  filtered.forEach(pt => {
    const dt = pt.d || pt.date;
    officialMap[dt] = { p: pt.p !== undefined ? pt.p : pt.pct, r: pt.r !== undefined ? Number(pt.r) : 0 };
  });
  const calcMap = {};
  (calculated || []).forEach(cp => {
    if (cp && cp.d >= minD && cp.d <= maxD && officialMap[cp.d] === undefined) {
      calcMap[cp.d] = cp;
    }
  });
  const hasCalc = Object.keys(calcMap).length > 0;
  const allDates = Array.from(new Set([...Object.keys(officialMap), ...Object.keys(calcMap)])).sort();

  const labels = allDates.map(dt => {
    const parts = dt.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : dt;
  });
  const dataPoints = allDates.map(dt => officialMap[dt] !== undefined ? officialMap[dt].p : Number(calcMap[dt].p));
  const rainPoints = allDates.map(dt => officialMap[dt] !== undefined ? officialMap[dt].r : 0);
  const hasRain = rainPoints.some(v => v > 0);

  if (damDetailChartInstance) damDetailChartInstance.destroy();

  const datasets = [{
    label: isMarathi() ? 'पाणीसाठा पातळी (%)' : 'Storage Level (%)',
    data: dataPoints,
    borderColor: '#10b981',
    backgroundColor: colors.isDark ? 'rgba(16, 185, 129, 0.15)' : 'rgba(16, 185, 129, 0.08)',
    fill: true,
    borderWidth: 2.5,
    pointRadius: allDates.length > 60 ? 0 : 2.5,
    pointBackgroundColor: allDates.map(dt => officialMap[dt] !== undefined ? '#10b981' : '#f59e0b'),
    tension: 0.2,
    spanGaps: true,
    yAxisID: 'y',
    segment: {
      borderDash: ctx => (calcMap[allDates[ctx.p0DataIndex]] !== undefined || calcMap[allDates[ctx.p1DataIndex]] !== undefined) ? [5, 4] : undefined,
      borderColor: ctx => (calcMap[allDates[ctx.p0DataIndex]] !== undefined || calcMap[allDates[ctx.p1DataIndex]] !== undefined) ? '#f59e0b' : undefined,
    },
    _calcMap: calcMap,
    _allDates: allDates,
  }];
  if (hasCalc) {
    datasets.push({
      label: tr('estimatedLabel'),
      data: allDates.map(() => null),
      borderColor: '#f59e0b',
      backgroundColor: 'transparent',
      borderWidth: 2,
      borderDash: [5, 4],
      pointRadius: 0,
      fill: false,
      yAxisID: 'y',
      _isLegendOnly: true,
    });
  }
  if (hasRain) {
    datasets.push({
      type: 'bar',
      label: isMarathi() ? 'पाणलोट पाऊस (mm)' : 'Catchment Rainfall (mm)',
      data: rainPoints,
      backgroundColor: 'rgba(59, 130, 246, 0.45)',
      borderRadius: 2,
      yAxisID: 'yRain',
    });
  }

  const scales = {
    x: { grid: { color: colors.gridColor, drawBorder: false }, ticks: { color: colors.textColor, font: { family: 'Inter', size: 10 }, maxTicksLimit: 12 } },
    y: { min: 0, max: 100, grid: { color: colors.gridColor, drawBorder: false }, ticks: { color: colors.textColor, font: { family: 'Inter', size: 10 }, callback: v => v + '%' } }
  };
  if (hasRain) {
    scales.yRain = {
      position: 'right',
      min: 0,
      grid: { display: false },
      ticks: { color: '#3b82f6', font: { family: 'Inter', size: 10 }, callback: v => v + ' mm' }
    };
  }

  const methodLabel = met => {
    if (met === 'pdf_revised_capacity') return tr('estMethodPdfRev');
    if (met === 'next_year_column') return tr('estMethodNextYear');
    if (met === 'interpolated') return tr('estMethodInterp');
    return tr('estMethodApprox');
  };

  try {
    damDetailChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales,
        plugins: {
          legend: { display: hasRain || hasCalc, labels: { color: colors.textColor, boxWidth: 12 } },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: ctx => {
                if (ctx.dataset._isLegendOnly) return null;
                if (ctx.parsed.y === null || ctx.parsed.y === undefined) return null;
                if (ctx.dataset._calcMap && ctx.dataset._allDates) {
                  const dtIso = ctx.dataset._allDates[ctx.dataIndex];
                  if (ctx.dataset._calcMap[dtIso] !== undefined) {
                    return ` ${tr('estimatedLabel')}: ${ctx.parsed.y.toFixed(2)}% (${methodLabel(ctx.dataset._calcMap[dtIso].met)})`;
                  }
                }
                return ctx.dataset.yAxisID === 'yRain'
                  ? ` ${isMarathi() ? 'पाऊस' : 'Rainfall'}: ${ctx.parsed.y.toFixed(1)} mm`
                  : ` ${isMarathi() ? 'साठा' : 'Storage'}: ${ctx.parsed.y.toFixed(2)}%`;
              }
            }
          }
        }
      }
    });
  } catch (err) {
    console.error('Dam chart render error:', err);
    showChartError(canvas);
  }
}

export async function toggleDamSeasonalOverlay(btn) {
  state.seasonalDamMode = !state.seasonalDamMode;
  if (btn) btn.classList.toggle('active', state.seasonalDamMode);
  if (state.seasonalDamMode) {
    state.damJuneHistoryMode = false;
    const jBtn = document.getElementById('dpJuneHistoryBtn');
    if (jBtn) jBtn.classList.remove('active');
  }
  if (state.currentDamSlug) {
    if (state.seasonalDamMode) await renderDamSeasonalOverlayChart(state.currentDamSlug);
    else if (state.damJuneHistoryMode) await renderDamJuneHistoryChart(state.currentDamSlug);
    else await renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
  }
}

export async function toggleDamJuneHistory(btn) {
  state.damJuneHistoryMode = !state.damJuneHistoryMode;
  if (btn) btn.classList.toggle('active', state.damJuneHistoryMode);
  if (state.damJuneHistoryMode) {
    state.seasonalDamMode = false;
    const sBtn = document.getElementById('dpSeasonalOverlayBtn');
    if (sBtn) sBtn.classList.remove('active');
  }
  if (state.currentDamSlug) {
    if (state.damJuneHistoryMode) await renderDamJuneHistoryChart(state.currentDamSlug);
    else await renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
  }
}

export async function renderDamJuneHistoryChart(slug) {
  const dpJuneNotice = document.getElementById('dpJuneDisclaimer');
  if (dpJuneNotice) dpJuneNotice.style.display = 'block';
  const canvas = document.getElementById('damDetailTrendChart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') { showChartError(canvas); return; }
  const history = await loadDamHistory(slug);
  if (!history || !history.length) { showChartError(canvas); return; }
  clearChartError(canvas);
  const colors = getThemeColors();
  const anchorIso = state.latestSnapshot?.batch_date || history[history.length - 1].d || '2026-12-30';
  const { labels, datasets } = buildToJuneHistoricalDatasets(history, anchorIso);

  try {
    if (damDetailChartInstance) damDetailChartInstance.destroy();
    damDetailChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { color: colors.gridColor }, ticks: { color: colors.textColor, maxTicksLimit: 12, font: { size: 11 } } },
          y: { min: 0, max: 100, grid: { color: colors.gridColor }, ticks: { color: colors.textColor, callback: v => v + '%', font: { size: 11 } } },
        },
        plugins: {
          legend: { position: 'top', labels: { color: colors.textColor, boxWidth: 12 } },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y != null ? ctx.parsed.y.toFixed(1) + '%' : '—'}` }
          }
        }
      }
    });
  } catch (err) {
    console.error('Dam June history chart render error:', err);
    showChartError(canvas);
  }
}

export async function renderDamSeasonalOverlayChart(slug) {
  const dpJuneNotice = document.getElementById('dpJuneDisclaimer');
  if (dpJuneNotice) dpJuneNotice.style.display = 'none';
  const canvas = document.getElementById('damDetailTrendChart');
  if (!canvas) return;
  if (typeof Chart === 'undefined') { showChartError(canvas); return; }
  const history = await loadDamHistory(slug);
  if (!history || !history.length) { showChartError(canvas); return; }
  clearChartError(canvas);
  const colors = getThemeColors();
  const { labels, datasets } = buildSeasonalDatasetsFromSeries(history);

  try {
    if (damDetailChartInstance) damDetailChartInstance.destroy();
    damDetailChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { color: colors.gridColor }, ticks: { color: colors.textColor, maxTicksLimit: 12, font: { size: 10 } } },
          y: { min: 0, max: 100, grid: { color: colors.gridColor }, ticks: { color: colors.textColor, callback: v => v + '%', font: { size: 10 } } },
        },
        plugins: {
          legend: { position: 'top', labels: { color: colors.textColor, boxWidth: 12 } },
          tooltip: {
            backgroundColor: colors.tooltipBg,
            titleColor: colors.tooltipText,
            bodyColor: colors.tooltipText,
            borderColor: colors.tooltipBorder,
            borderWidth: 1,
            callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y != null ? ctx.parsed.y.toFixed(1) + '%' : '—'}` }
          }
        }
      }
    });
  } catch (err) {
    console.error('Dam seasonal chart render error:', err);
    showChartError(canvas);
  }
}

export async function retryChartById(canvasId) {
  if (canvasId === 'regionAggregateChart') await renderRegionAggregateChart(state.currentRegionTrendDays);
  else if (canvasId === 'volumeChart') renderVolumeChart();
  else if (canvasId === 'damDetailTrendChart' && state.currentDamSlug) {
    if (state.damJuneHistoryMode) await renderDamJuneHistoryChart(state.currentDamSlug);
    else if (state.seasonalDamMode) await renderDamSeasonalOverlayChart(state.currentDamSlug);
    else await renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
  }
}

export function refreshChartsForTheme() {
  if (regionAggregateChartInstance || document.getElementById('regionAggregateChart')) renderRegionAggregateChart(state.currentRegionTrendDays);
  if (volumeChartInstance) renderVolumeChart();
  if (damDetailChartInstance && state.currentDamSlug) {
    if (state.damJuneHistoryMode) renderDamJuneHistoryChart(state.currentDamSlug);
    else if (state.seasonalDamMode) renderDamSeasonalOverlayChart(state.currentDamSlug);
    else renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
  }
}
