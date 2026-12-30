/**
 * Search, Registry Table Filtering, Pagination, Exports & Command Palette (Ctrl+K)
 */

import { state, escapeHtml, getDamList, getStatusDetails, formatVolumeNumber } from './state.js';
import { isMarathi, tr, trDiv, trDist, trBasin, getDisplayDamName } from './i18n.js';

let quickSearchResults = [];
let quickSearchSelectedIndex = 0;

export function populateDropdowns() {
  if (!state.latestSnapshot || !state.latestSnapshot.dams) return;

  const dams = getDamList();
  const basinSelect = document.getElementById('basinSelectFilter');
  const districtSelect = document.getElementById('districtSelectFilter');
  const macroSelect = document.getElementById('macroBasinFilter');

  const prevMacro = macroSelect ? macroSelect.value : 'ALL';
  const prevBasin = basinSelect ? basinSelect.value : 'ALL';
  const prevDist = districtSelect ? districtSelect.value : 'ALL';

  if (macroSelect) {
    const macros = [...new Set(dams.map(d => d.macro_basin).filter(Boolean))].sort();
    macroSelect.innerHTML = `<option value="ALL">${isMarathi() ? 'सर्व मुख्य खोरी' : 'All Macro Basins'}</option>` +
      macros.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(trBasin(m))}</option>`).join('');
    if ([...macroSelect.options].some(o => o.value === prevMacro)) macroSelect.value = prevMacro;
  }

  if (basinSelect) {
    const basins = [...new Set(dams.map(d => d.basin).filter(Boolean))].sort();
    let basinOpts = `<option value="ALL">${isMarathi() ? 'सर्व उपखोरी' : 'All River Basins'}</option>`;
    basins.forEach(b => {
      const label = isMarathi() ? `${trBasin(b)} खोरे` : `${b} Basin`;
      basinOpts += `<option value="${escapeHtml(b)}">${escapeHtml(label)}</option>`;
    });
    basinSelect.innerHTML = basinOpts;
    if ([...basinSelect.options].some(o => o.value === prevBasin)) basinSelect.value = prevBasin;
  }

  if (districtSelect) {
    const districts = [...new Set(dams.map(d => d.district).filter(Boolean))].sort();
    let distOpts = `<option value="ALL">${isMarathi() ? 'सर्व जिल्हे' : 'All Districts'}</option>`;
    districts.forEach(d => {
      distOpts += `<option value="${escapeHtml(d)}">${escapeHtml(trDist(d))}</option>`;
    });
    districtSelect.innerHTML = distOpts;
    if ([...districtSelect.options].some(o => o.value === prevDist)) districtSelect.value = prevDist;
  }
}

export function filterTable(onAfterFilter) {
  const usingAll = state.isAllDamsScope && state.allDamsSnapshot?.dams;
  const allDams = usingAll
    ? state.allDamsSnapshot.dams.map(d => ({
        slug: d.slug,
        name_en: d.en || '',
        name_mr: d.mr || '',
        division: d.div || '',
        district: d.dist || '',
        taluka: d.tal || '',
        basin: d.type || 'Reservoir',
        macro_basin: d.type || 'Reservoir',
        live_mcm: Number(d.live) || 0,
        design_live_mcm: Number(d.des_live) || 0,
        pct: Number(d.pct) || 0,
        last_year_pct: (d.ly_mcm && d.des_live) ? (100 * Number(d.ly_mcm) / Number(d.des_live)) : null,
        is_all_scope: true,
      }))
    : getDamList();

  const macroFilter = document.getElementById('macroBasinFilter')?.value || 'ALL';
  const basinFilter = document.getElementById('basinSelectFilter')?.value || 'ALL';
  const districtFilter = document.getElementById('districtSelectFilter')?.value || 'ALL';
  const statusFilter = document.getElementById('statusSelectFilter')?.value || 'ALL';
  const searchTxt = (document.getElementById('tableSearchInput')?.value || '').trim().toLowerCase();

  state.filteredRecords = allDams.filter(dam => {
    if (!usingAll && macroFilter !== 'ALL' && dam.macro_basin !== macroFilter) return false;
    if (!usingAll && basinFilter !== 'ALL' && dam.basin !== basinFilter) return false;
    if (districtFilter !== 'ALL' && dam.district !== districtFilter) return false;

    const pct = Number(dam.pct) || 0;
    if (statusFilter === 'HEALTHY' && pct < 50) return false;
    if (statusFilter === 'MODERATE' && (pct < 25 || pct >= 50)) return false;
    if (statusFilter === 'LOW' && (pct < 10 || pct >= 25)) return false;
    if (statusFilter === 'CRITICAL' && pct >= 10) return false;

    if (searchTxt) {
      const matchEn = dam.name_en && dam.name_en.toLowerCase().includes(searchTxt);
      const matchMr = dam.name_mr && dam.name_mr.toLowerCase().includes(searchTxt);
      const matchDist = dam.district && dam.district.toLowerCase().includes(searchTxt);
      const matchDiv = dam.division && dam.division.toLowerCase().includes(searchTxt);
      const matchBasin = dam.basin && dam.basin.toLowerCase().includes(searchTxt);
      const matchTal = dam.taluka && dam.taluka.toLowerCase().includes(searchTxt);
      if (!matchEn && !matchMr && !matchDist && !matchDiv && !matchBasin && !matchTal) return false;
    }
    return true;
  });

  const badge = document.getElementById('totalRecordsBadge');
  if (badge) badge.innerText = state.filteredRecords.length.toLocaleString();

  state.filteredRecords.sort((a, b) => a.name_en.localeCompare(b.name_en));
  state.currentPage = 1;
  renderTable();
  if (typeof onAfterFilter === 'function') onAfterFilter();
}

export function renderTable() {
  const tbody = document.getElementById('tableBody');
  const countText = document.getElementById('recordsCountText');
  const pageIndicator = document.getElementById('pageIndicator');
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');
  if (!tbody) return;

  const total = state.filteredRecords.length;
  const totalPages = Math.ceil(total / state.pageSize) || 1;
  state.currentPage = Math.min(state.currentPage, totalPages);

  const startIdx = (state.currentPage - 1) * state.pageSize;
  const endIdx = Math.min(startIdx + state.pageSize, total);
  const pageRecords = state.filteredRecords.slice(startIdx, endIdx);

  if (countText) {
    countText.innerText = isMarathi()
      ? (total > 0 ? `${total} पैकी ${startIdx + 1}–${endIdx} धरणे दाखवत आहे` : '० नोंदी आढळल्या')
      : (total > 0 ? `Showing ${startIdx + 1}–${endIdx} of ${total} reservoirs` : '0 records found');
  }
  if (pageIndicator) pageIndicator.innerText = isMarathi() ? `पान ${state.currentPage} / ${totalPages}` : `Page ${state.currentPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = state.currentPage <= 1;
  if (nextBtn) nextBtn.disabled = state.currentPage >= totalPages;

  if (pageRecords.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align: center; padding: 32px; color: var(--text-muted);">${isMarathi() ? 'निवडलेल्या फिल्टरनुसार कोणतीही धरणे आढळली नाहीत.' : 'No reservoirs match the active search criteria.'}</td></tr>`;
    return;
  }

  let html = '';
  pageRecords.forEach(d => {
    const liveMCM = Number(d.live_mcm) || 0;
    const designMCM = Number(d.design_live_mcm) || 0;
    const liveTMC = liveMCM * 0.035315;
    const designTMC = designMCM * 0.035315;
    const pct = Number(d.pct) || 0;
    const lastYearPct = Number(d.last_year_pct) || 0;
    const status = getStatusDetails(pct);
    const hasSlug = Boolean(d.slug);
    const dispName = getDisplayDamName(d);
    const mrSpan = !isMarathi() && d.name_mr && d.name_mr !== d.name_en ? `<span class="table-dam-mr">${escapeHtml(d.name_mr)}</span>` : '';
    const isCmp = hasSlug && state.compareSlugs.includes(d.slug);
    const cmpLabel = isMarathi() ? (isCmp ? '✓ तुलना' : '+ तुलना') : (isCmp ? '✓ Cmp' : '+ Cmp');
    const viewLabel = isMarathi() ? 'पहा >' : 'View &gt;';
    const cmpBtn = hasSlug
      ? `<button class="btn-ghost ${isCmp ? 'cmp-active' : ''}" style="padding:4px 10px;" onclick="toggleCompareDam('${escapeHtml(d.slug)}')" title="${isMarathi() ? 'तुलना करा' : 'Compare'}">${cmpLabel}</button>`
      : '';
    const viewBtn = hasSlug
      ? `<button class="btn-ghost" style="padding:4px 10px;" onclick="openDamPage('${escapeHtml(d.slug)}')">${viewLabel}</button>`
      : `<span class="badge-tag">${escapeHtml(d.taluka || d.basin)}</span>`;

    const mobileMeta = `${escapeHtml(trDist(d.district))} · ${escapeHtml(formatVolumeNumber(liveMCM))}${lastYearPct > 0 ? ` · ${isMarathi() ? 'मा.व. ' : 'LY '}${lastYearPct.toFixed(1)}%` : ''}`;

    html += `
      <tr>
        <td>
          <span class="table-dam-name" ${hasSlug ? `onclick="openDamPage('${escapeHtml(d.slug)}')"` : ''}>${escapeHtml(dispName)}</span>
          ${mrSpan}
          <span class="table-mobile-meta">${mobileMeta}</span>
        </td>
        <td class="text-center">
          <span class="status-word-badge ${status.textClass}">${pct.toFixed(1)}% · ${escapeHtml(status.label)}</span>
        </td>
        <td>${escapeHtml(trDiv(d.division))}</td>
        <td>${escapeHtml(trDist(d.district))}</td>
        <td>${escapeHtml(trBasin(d.macro_basin || d.basin || 'Krishna'))}</td>
        <td class="text-right"><strong>${liveTMC.toFixed(2)}</strong></td>
        <td class="text-right">${liveMCM.toFixed(1)}</td>
        <td class="text-right">${designTMC.toFixed(2)}</td>
        <td class="text-right">${lastYearPct > 0 ? lastYearPct.toFixed(1) + '%' : '—'}</td>
        <td class="text-center" style="white-space:nowrap;">${cmpBtn} ${viewBtn}</td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

export function changePage(delta) {
  state.currentPage += delta;
  renderTable();
}

export function applyThresholdQuickFilter(mode) {
  const sel = document.getElementById('statusSelectFilter');
  if (sel) sel.value = mode === 'spill' ? 'HEALTHY' : 'LOW';
  const allDams = getDamList();
  state.filteredRecords = allDams.filter(d => mode === 'spill' ? Number(d.pct) >= 95 : Number(d.pct) <= 20);
  state.filteredRecords.sort((a, b) => mode === 'spill' ? b.pct - a.pct : a.pct - b.pct);
  state.currentPage = 1;
  renderTable();
  document.querySelector('.table-panel')?.scrollIntoView({ behavior: 'smooth' });
}

export function exportTableToCSV() {
  if (state.filteredRecords.length === 0) {
    alert(isMarathi() ? 'डाउनलोड करण्यासाठी डेटा उपलब्ध नाही.' : 'No data records available to export.');
    return;
  }
  const headers = [
    'Dam Name', 'Marathi Name', 'Division', 'District', 'River Basin',
    'Live Storage (MCM)', 'Live Storage (TMC)', 'Design Live Capacity (MCM)',
    'Storage Percentage (%)', 'Last Year Percentage (%)', 'Status'
  ];
  const rows = state.filteredRecords.map(d => {
    const liveMCM = Number(d.live_mcm) || 0;
    const designMCM = Number(d.design_live_mcm) || 0;
    const liveTMC = (liveMCM * 0.035315).toFixed(2);
    const pct = Number(d.pct) || 0;
    const lastPct = Number(d.last_year_pct) || 0;
    const status = getStatusDetails(pct).label;
    return [
      `"${d.name_en}"`, `"${d.name_mr || d.name_en}"`, `"${d.division}"`,
      `"${d.district}"`, `"${d.basin || 'Krishna'}"`,
      liveMCM.toFixed(2), liveTMC, designMCM.toFixed(2),
      pct.toFixed(2), lastPct.toFixed(2), status
    ].join(',');
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const link = document.createElement('a');
  link.setAttribute('href', encodeURI(csvContent));
  link.setAttribute('download', `maharashtra_dam_storage_${state.latestSnapshot?.batch_date || 'data'}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportTableToJSON() {
  const data = state.filteredRecords.length ? state.filteredRecords : getDamList();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `maharashtra_dams_${state.latestSnapshot?.batch_date || 'latest'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ----------------------------------------------------------------------------
   QUICK SEARCH MODAL (CTRL+K / CMD+K)
   ---------------------------------------------------------------------------- */
export function openQuickSearchModal() {
  const modal = document.getElementById('quickSearchModal');
  const input = document.getElementById('quickSearchModalInput');
  if (!modal || !input) return;
  modal.style.display = 'flex';
  input.value = '';
  quickSearchSelectedIndex = 0;
  onQuickSearchInput('');
  setTimeout(() => input.focus(), 60);
}

export function closeQuickSearchModal() {
  const modal = document.getElementById('quickSearchModal');
  if (modal) modal.style.display = 'none';
}

export function closeQuickSearchOnBackdrop(event) {
  if (event.target && event.target.id === 'quickSearchModal') closeQuickSearchModal();
}

export function onQuickSearchInput(query) {
  const container = document.getElementById('quickSearchResultsList');
  if (!container) return;

  const allDams = getDamList();
  const q = (query || '').trim().toLowerCase();
  let matches = allDams;
  if (q) {
    matches = allDams.filter(d => {
      return (d.name_en && d.name_en.toLowerCase().includes(q)) ||
        (d.name_mr && d.name_mr.toLowerCase().includes(q)) ||
        (d.district && d.district.toLowerCase().includes(q)) ||
        (d.division && d.division.toLowerCase().includes(q)) ||
        (d.basin && d.basin.toLowerCase().includes(q)) ||
        (d.river && d.river.toLowerCase().includes(q));
    });
  }

  matches.sort((a, b) => (Number(b.live_mcm) || 0) - (Number(a.live_mcm) || 0));
  quickSearchResults = matches.slice(0, 20);
  quickSearchSelectedIndex = 0;

  if (quickSearchResults.length === 0) {
    container.innerHTML = `<div class="quick-search-empty">${isMarathi() ? `"<strong>${escapeHtml(query)}</strong>" साठी कोणतेही धरण सापडले नाही.` : `No reservoirs found matching "<strong>${escapeHtml(query)}</strong>". Try searching by district (e.g. Pune, Satara, Nashik).`}</div>`;
    return;
  }
  renderQuickSearchResults();
}

export function renderQuickSearchResults() {
  const container = document.getElementById('quickSearchResultsList');
  if (!container) return;

  let html = '';
  quickSearchResults.forEach((dam, idx) => {
    const pct = Number(dam.pct) || 0;
    const status = getStatusDetails(pct);
    const selectedClass = idx === quickSearchSelectedIndex ? 'selected' : '';
    const primaryName = getDisplayDamName(dam);
    const mrSpan = !isMarathi() && dam.name_mr && dam.name_mr !== dam.name_en ? `<span class="qs-name-mr">${escapeHtml(dam.name_mr)}</span>` : '';
    const riverOrBasin = trBasin(dam.river || dam.basin || 'Krishna');

    html += `
      <div class="quick-search-item ${selectedClass}" onclick="selectQuickSearchResult('${escapeHtml(dam.slug)}')" onmouseenter="setQuickSearchHover(${idx})">
        <div class="qs-left">
          <div class="qs-title-row">
            <span class="qs-name-en">${escapeHtml(primaryName)}</span>
            ${mrSpan}
          </div>
          <div class="qs-meta">${escapeHtml(trDist(dam.district))} · ${escapeHtml(trDiv(dam.division))} · ${escapeHtml(riverOrBasin)}</div>
        </div>
        <div class="qs-right">
          <span class="qs-pct-tag" style="background-color: var(--accent-green-bg); color: ${status.color};">${pct.toFixed(1)}%</span>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;
}

export function setQuickSearchHover(idx) {
  quickSearchSelectedIndex = idx;
  document.querySelectorAll('.quick-search-item').forEach((it, i) => it.classList.toggle('selected', i === idx));
}

export function selectQuickSearchResult(slug) {
  closeQuickSearchModal();
  if (typeof window.openDamPage === 'function') window.openDamPage(slug);
}

export function onQuickSearchKeydown(event) {
  if (event.key === 'Escape') { closeQuickSearchModal(); return; }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (quickSearchResults.length > 0) {
      quickSearchSelectedIndex = (quickSearchSelectedIndex + 1) % quickSearchResults.length;
      renderQuickSearchResults();
      scrollSelectedQuickSearchIntoView();
    }
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (quickSearchResults.length > 0) {
      quickSearchSelectedIndex = (quickSearchSelectedIndex - 1 + quickSearchResults.length) % quickSearchResults.length;
      renderQuickSearchResults();
      scrollSelectedQuickSearchIntoView();
    }
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (quickSearchResults[quickSearchSelectedIndex]) selectQuickSearchResult(quickSearchResults[quickSearchSelectedIndex].slug);
  }
}

export function scrollSelectedQuickSearchIntoView() {
  const container = document.getElementById('quickSearchResultsList');
  const selected = container ? container.querySelector('.quick-search-item.selected') : null;
  if (selected) selected.scrollIntoView({ block: 'nearest' });
}
