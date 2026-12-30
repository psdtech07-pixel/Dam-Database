/**
 * Side-by-Side Dam Comparison Modal & Open Data Modal
 */

import {
  state, DAM_COLORS, escapeHtml, getDamList, getStatusDetails,
  getThemeColors, loadDamHistory, ensureAnalyticsLoaded, formatVolumeNumber
} from './state.js';
import { tr, trDist, getDisplayDamName } from './i18n.js';
import { renderTable } from './search.js';
import { showChartError, clearChartError } from './charts.js';

let compareChartInstance = null;

function hexToRgba(hex, alpha) {
  const clean = (hex || '#2563eb').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 37;
  const g = parseInt(clean.slice(2, 4), 16) || 99;
  const b = parseInt(clean.slice(4, 6), 16) || 235;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function toggleCompareDam(slug) {
  const idx = state.compareSlugs.indexOf(slug);
  if (idx >= 0) state.compareSlugs.splice(idx, 1);
  else {
    if (state.compareSlugs.length >= 4) state.compareSlugs.shift();
    state.compareSlugs.push(slug);
  }
  updateCompareBadge();
  renderTable();
}

export function updateCompareBadge() {
  const b = document.getElementById('compareCountBadge');
  if (b) {
    b.innerText = String(state.compareSlugs.length);
    b.style.display = state.compareSlugs.length > 0 ? 'inline-flex' : 'none';
  }
}

export async function openCompareModal() {
  const modal = document.getElementById('compareModal');
  if (!modal) return;
  if (state.compareSlugs.length === 0) {
    state.compareSlugs = ['khadakwasla', 'panshet', 'varasgaon', 'temghar'].filter(s => state.latestSnapshot?.dams?.[s]);
    updateCompareBadge();
  }
  modal.style.display = 'flex';
  await ensureAnalyticsLoaded();
  populateCompareSelect();
  await renderCompareView();
}

export function closeCompareModal() {
  const modal = document.getElementById('compareModal');
  if (modal) modal.style.display = 'none';
}

export function populateCompareSelect() {
  const sel = document.getElementById('compareAddSelect');
  if (!sel) return;
  const dams = getDamList().sort((a, b) => a.name_en.localeCompare(b.name_en));
  sel.innerHTML = `<option value="">${tr('cmpAddOpt')}</option>` +
    dams.map(d => `<option value="${escapeHtml(d.slug)}">${escapeHtml(getDisplayDamName(d))} (${escapeHtml(trDist(d.district))})</option>`).join('');
}

export async function onCompareAddSelected(slug) {
  if (!slug) return;
  if (!state.compareSlugs.includes(slug)) {
    if (state.compareSlugs.length >= 4) state.compareSlugs.shift();
    state.compareSlugs.push(slug);
    state.highlightedCompareIdx = null;
    updateCompareBadge();
    await renderCompareView();
  }
}

export async function renderCompareView() {
  const pillsEl = document.getElementById('compareSelectedPills');
  const tbody = document.getElementById('compareTableBody');
  const canvas = document.getElementById('compareTrendChart');
  const dams = state.compareSlugs.map(s => state.latestSnapshot?.dams?.[s]).filter(Boolean);

  if (pillsEl) {
    pillsEl.innerHTML = dams.map((d, idx) => `
      <span class="compare-chip" style="border-left: 3px solid ${DAM_COLORS[idx % DAM_COLORS.length]};">
        ${escapeHtml(getDisplayDamName(d))}
        <button type="button" onclick="removeCompareDam('${escapeHtml(d.slug)}')">✕</button>
      </span>
    `).join('');
  }

  if (tbody) {
    const ptsWord = tr('pointsWord');
    tbody.innerHTML = dams.map(d => {
      const pa = state.analyticsData?.per_dam?.[d.slug];
      const st = getStatusDetails(Number(d.pct) || 0);
      return `
        <tr>
          <td><a href="javascript:void(0)" onclick="closeCompareModal(); openDamPage('${escapeHtml(d.slug)}')"><strong>${escapeHtml(getDisplayDamName(d))}</strong></a></td>
          <td>${escapeHtml(trDist(d.district))}</td>
          <td class="text-right">${escapeHtml(formatVolumeNumber(d.live_mcm))}</td>
          <td class="text-right">${escapeHtml(formatVolumeNumber(d.design_live_mcm))}</td>
          <td class="text-center"><span class="status-word-badge ${st.textClass}">${Number(d.pct).toFixed(1)}% · ${escapeHtml(st.label)}</span></td>
          <td class="text-right">${d.last_year_pct != null ? Number(d.last_year_pct).toFixed(1) + '%' : '—'}</td>
          <td class="text-right">${pa?.delta_7d_pp != null ? `${pa.delta_7d_pp >= 0 ? '+' : ''}${pa.delta_7d_pp.toFixed(2)} ${ptsWord}` : '—'}</td>
        </tr>
      `;
    }).join('');
  }

  if (canvas && dams.length) {
    if (typeof Chart === 'undefined') { showChartError(canvas); return; }
    clearChartError(canvas);
    try {
      const histories = await Promise.all(dams.map(d => loadDamHistory(d.slug)));
      const dateSet = new Set();
      histories.forEach(h => (h || []).forEach(p => dateSet.add(p.d)));
      const dates = Array.from(dateSet).sort().slice(-365);
      const colors = getThemeColors();
      const hi = state.highlightedCompareIdx;

      const datasets = dams.map((d, idx) => {
        const map = {};
        (histories[idx] || []).forEach(p => { map[p.d] = p.p; });
        const baseCol = DAM_COLORS[idx % DAM_COLORS.length];
        const isHighlighted = hi === null || hi === idx;
        return {
          label: getDisplayDamName(d),
          baseColor: baseCol,
          data: dates.map(dt => map[dt] !== undefined ? map[dt] : null),
          borderColor: isHighlighted ? baseCol : hexToRgba(baseCol, 0.2),
          backgroundColor: baseCol,
          borderWidth: hi === idx ? 4 : (isHighlighted ? 2.4 : 1.4),
          order: hi === idx ? -10 : idx,
          pointRadius: 0,
          spanGaps: true,
          tension: 0.2,
        };
      });

      if (compareChartInstance) compareChartInstance.destroy();
      compareChartInstance = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: { labels: dates.map(d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}`), datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { color: colors.gridColor }, ticks: { color: colors.textColor, maxTicksLimit: 10, font: { family: 'Noto Sans, sans-serif', size: 11 } } },
            y: { min: 0, max: 100, grid: { color: colors.gridColor }, ticks: { color: colors.textColor, callback: v => v + '%', font: { family: 'Noto Sans, sans-serif', size: 11 } } },
          },
          plugins: {
            legend: {
              position: 'top',
              labels: { color: colors.textColor, boxWidth: 14, padding: 14, usePointStyle: true, font: { family: 'Noto Sans, sans-serif', size: 12, weight: '600' } },
              onClick: (e, legendItem, legend) => {
                const clickedIdx = legendItem.datasetIndex;
                state.highlightedCompareIdx = state.highlightedCompareIdx === clickedIdx ? null : clickedIdx;
                const activeHi = state.highlightedCompareIdx;
                legend.chart.data.datasets.forEach((ds, idx) => {
                  const active = activeHi === null || activeHi === idx;
                  ds.borderColor = active ? ds.baseColor : hexToRgba(ds.baseColor, 0.2);
                  ds.borderWidth = activeHi === idx ? 4 : (active ? 2.4 : 1.4);
                  ds.order = activeHi === idx ? -10 : idx;
                });
                legend.chart.update('none');
              }
            },
            tooltip: { backgroundColor: colors.tooltipBg, titleColor: colors.tooltipText, bodyColor: colors.tooltipText }
          }
        }
      });
    } catch (err) {
      console.error('Compare chart render error:', err);
      showChartError(canvas);
    }
  }
}

export async function removeCompareDam(slug) {
  state.compareSlugs = state.compareSlugs.filter(s => s !== slug);
  state.highlightedCompareIdx = null;
  updateCompareBadge();
  await renderCompareView();
}

export function copyCompareShareUrl() {
  const url = `${window.location.origin}${window.location.pathname}?compare=${state.compareSlugs.join(',')}`;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
}

export function openDataApiModal() {
  const m = document.getElementById('dataApiModal');
  if (m) m.style.display = 'flex';
}

export function closeDataApiModal() {
  const m = document.getElementById('dataApiModal');
  if (m) m.style.display = 'none';
}
