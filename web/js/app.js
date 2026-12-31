/**
 * Main Dashboard Entry ES Module
 * Wires state, routing, hero analytics, reservoir cards, analytics sections, lazy map loading, and global inline handlers.
 */

import {
  state, SLUG_ALIASES, escapeHtml, getDamList, getRegionDams,
  getStatusDetails, formatDateDisplay, loadRegionTrends, loadDamHistory,
  ensureAnalyticsLoaded, setActiveUnitState, formatVolumeNumber, formatVolumeAlts
} from './state.js';
import {
  currentLang, setCurrentLang, isMarathi, tr, trDiv, trDist, trCluster,
  getDisplayDamName, applyStaticI18n
} from './i18n.js';
import {
  findSameDateYearEntry, setRegionTrendDays, toggleRegionSeasonalOverlay,
  toggleRegionCompareDivisions, toggleRegionJuneHistory, renderRegionAggregateChart, renderVolumeChart,
  setDamDetailChartDays, toggleDamSeasonalOverlay, toggleDamJuneHistory, refreshChartsForTheme,
  renderDamDetailTrendChart, retryChartById
} from './charts.js';
import {
  setSelectedCity, renderCityWaterSection, copyCityShareText
} from './city_water.js';
import {
  populateDropdowns, filterTable, renderTable, changePage,
  applyThresholdQuickFilter, exportTableToCSV, exportTableToJSON,
  openQuickSearchModal, closeQuickSearchModal, closeQuickSearchOnBackdrop,
  onQuickSearchInput, setQuickSearchHover, selectQuickSearchResult, onQuickSearchKeydown
} from './search.js';
import {
  toggleCompareDam, updateCompareBadge, openCompareModal, closeCompareModal,
  populateCompareSelect, onCompareAddSelected, renderCompareView,
  removeCompareDam, copyCompareShareUrl, openDataApiModal, closeDataApiModal
} from './compare.js';
import { renderDamDetailPage } from './detail.js';

let _mapModule = null;
let _mapModulePromise = null;

async function getMapModule() {
  if (_mapModule) return _mapModule;
  if (!_mapModulePromise) {
    _mapModulePromise = import('./map.js?v=24.0').then(m => {
      _mapModule = m;
      return m;
    });
  }
  return _mapModulePromise;
}

function reloadVendorScript(src) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src + (src.includes('?') ? '&' : '?') + 'retry=' + Date.now();
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

function toggleMobileNavMenu(forceOpen) {
  const nav = document.getElementById('mainNavControls');
  const btn = document.getElementById('mobileMenuBtn');
  if (!nav) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : !nav.classList.contains('mobile-open');
  nav.classList.toggle('mobile-open', open);
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeMobileNavMenu() {
  toggleMobileNavMenu(false);
}

async function retryChartRender(canvasId) {
  if (typeof Chart === 'undefined') await reloadVendorScript('vendor/chart.umd.min.js?v=21.0');
  if (canvasId === 'compareTrendChart') { await renderCompareView(); return; }
  await retryChartById(canvasId);
}

async function retryMapRender(which) {
  if (typeof L === 'undefined') await reloadVendorScript('vendor/leaflet.js?v=21.0');
  const m = await getMapModule();
  if (which === 'detail' && state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
    await m.renderDamDetailLocationMap(state.latestSnapshot.dams[state.currentDamSlug]);
  } else {
    await m.initMaharashtraMap();
  }
}

function syncUnitButtonsUI() {
  document.querySelectorAll('.unit-btn[data-unit]').forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-unit') === state.activeUnit);
  });
}

function setActiveUnit(unit) {
  setActiveUnitState(unit);
  syncUnitButtonsUI();
  updateHeroAnalytics(state.currentActiveRegion);
  renderDamCards(state.currentActiveRegion);
  renderTable();
  renderClusters();
  renderCityWaterSection();
  if (state.activeHomeTab === 'more' && state.activeMoreSubtab === 'volume') {
    renderVolumeChart();
  }
  if (state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
    renderDamDetailPage(state.latestSnapshot.dams[state.currentDamSlug], getMapModule);
  }
  const cmpModal = document.getElementById('compareModal');
  if (cmpModal && cmpModal.style.display === 'flex') {
    renderCompareView();
  }
}

/* ----------------------------------------------------------------------------
   THEME TOGGLE (Dark Mode by default) & ABOUT STATS
   ---------------------------------------------------------------------------- */
function initTheme() {
  const urlTheme = new URLSearchParams(window.location.search).get('theme');
  const saved = localStorage.getItem('theme');
  const theme = (urlTheme === 'dark' || urlTheme === 'light') ? urlTheme : (saved || 'dark');
  document.documentElement.setAttribute('data-theme', theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);

  updateHeroAnalytics(state.currentActiveRegion);
  renderDamCards(state.currentActiveRegion);
  renderTable();
  renderClusters();
  renderCityWaterSection();
  if (state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
    renderDamDetailPage(state.latestSnapshot.dams[state.currentDamSlug], getMapModule);
  }
  refreshChartsForTheme();
  if (_mapModule) _mapModule.refreshMapsForTheme();
}

function updateAboutMetaStats(meta = state.cachedMeta) {
  if (!meta) return;
  state.cachedMeta = meta;
  const damsCount = meta.dams_count ?? meta.dams;
  const divCount = meta.divisions_count ?? meta.divisions;
  const recCount = meta.records_count ?? meta.rows;
  const daysCount = meta.days_count ?? meta.days_covered;

  if (document.getElementById('aboutStatsDams') && damsCount != null) {
    document.getElementById('aboutStatsDams').innerText = Number(damsCount).toLocaleString('en-IN');
  }
  if (document.getElementById('aboutStatsDivisions') && divCount != null) {
    document.getElementById('aboutStatsDivisions').innerText = Number(divCount).toLocaleString('en-IN');
  }
  if (document.getElementById('aboutStatsRecords') && recCount != null) {
    document.getElementById('aboutStatsRecords').innerText = Number(recCount).toLocaleString('en-IN');
  }
  if (document.getElementById('aboutStatsDays') && daysCount != null) {
    document.getElementById('aboutStatsDays').innerText = Number(daysCount).toLocaleString('en-IN');
  }
  const rangeEl = document.getElementById('aboutStatsRange');
  if (rangeEl && meta.first_date && meta.last_date) {
    const startStr = formatDateDisplay(meta.first_date);
    const endStr = formatDateDisplay(meta.last_date);
    rangeEl.innerText = isMarathi()
      ? `नोंदी कालावधी: ${startStr} – ${endStr}`
      : `Archive coverage: ${startStr} – ${endStr}`;
  }
  const startSpan = document.getElementById('aboutArchiveStart');
  if (startSpan && meta.first_date) startSpan.innerText = formatDateDisplay(meta.first_date);
}

/* ----------------------------------------------------------------------------
   SIDEBAR, BOTTOM BAR, TAB ROUTING & BACKWARD COMPATIBILITY
   ---------------------------------------------------------------------------- */
function showOnlyView(activeId) {
  ['overviewView', 'damDetailView', 'aboutView'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const active = id === activeId;
    el.classList.toggle('active', active);
    el.style.display = active ? 'block' : 'none';
  });
}

function applySidebarCollapseUI() {
  const shell = document.getElementById('appShell');
  const collapsed = Boolean(state.sidebarCollapsed);
  if (shell) shell.classList.toggle('sidebar-collapsed', collapsed);
  const lbl = document.getElementById('sidebarCollapseLabel');
  if (lbl) lbl.innerText = tr(collapsed ? 'expandSidebar' : 'collapseSidebar');
  const btn = document.getElementById('sidebarCollapseBtn');
  if (btn) btn.setAttribute('aria-label', tr(collapsed ? 'expandSidebar' : 'collapseSidebar'));
}

function toggleSidebarCollapse() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('sidebar_collapsed', state.sidebarCollapsed ? '1' : '0');
  }
  applySidebarCollapseUI();
  setTimeout(() => {
    if (_mapModule) {
      _mapModule.invalidateMaharashtraMapSize();
      _mapModule.invalidateDetailMapSize();
    }
    if (state.activeHomeTab === 'map' && document.getElementById('regionAggregateChart')) {
      renderRegionAggregateChart(state.currentRegionTrendDays);
    }
    if (state.activeDamTab === 'map' && state.currentDamSlug) {
      renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
    }
  }, 240);
}

function updateDamBackLabel() {
  const backLbl = document.getElementById('damBackLabel');
  if (!backLbl) return;
  const regName = trDiv(state.currentActiveRegion || 'ALL');
  backLbl.innerText = isMarathi() ? `${regName} वर परत जा` : `Back to ${regName}`;
}

function syncChromeForView(mode) {
  const regStrip = document.getElementById('globalRegionStrip');
  const damBack = document.getElementById('damBackStrip');
  const sbHome = document.getElementById('sidebarHomeNav');
  const sbDam = document.getElementById('sidebarDamNav');
  const bbHome = document.getElementById('bottomHomeNav');
  const bbDam = document.getElementById('bottomDamNav');

  const isDam = mode === 'dam';
  if (regStrip) regStrip.style.display = isDam ? 'none' : 'block';
  if (damBack) damBack.style.display = isDam ? 'block' : 'none';
  if (sbHome) sbHome.style.display = isDam ? 'none' : 'flex';
  if (sbDam) sbDam.style.display = isDam ? 'flex' : 'none';
  if (bbHome) bbHome.style.display = isDam ? 'none' : 'grid';
  if (bbDam) bbDam.style.display = isDam ? 'grid' : 'none';
  if (isDam) updateDamBackLabel();
}

function updateRegistryTriggerSummary() {
  const summaryEl = document.getElementById('registryTriggerSummary');
  if (!summaryEl || !state.latestSnapshot) return;
  const total = state.filteredRecords.length || getDamList().length;
  const macro = document.getElementById('macroBasinFilter')?.value || 'ALL';
  const basin = document.getElementById('basinSelectFilter')?.value || 'ALL';
  const dist = document.getElementById('districtSelectFilter')?.value || 'ALL';
  const statusF = document.getElementById('statusSelectFilter')?.value || 'ALL';
  const activeFilters = [macro !== 'ALL', basin !== 'ALL', dist !== 'ALL', statusF !== 'ALL'].filter(Boolean).length;
  if (isMarathi()) {
    summaryEl.innerText = activeFilters > 0
      ? `${total.toLocaleString('en-IN')} धरणे जुळली (${activeFilters} सक्रिय फिल्टर) · तक्ता किंवा कार्ड स्वरूपात पहा.`
      : `${total.toLocaleString('en-IN')} धरणे · खोरे, जिल्हा किंवा स्थितीनुसार शोधा आणि तक्ता किंवा कार्ड स्वरूपात पहा.`;
  } else {
    summaryEl.innerText = activeFilters > 0
      ? `${total.toLocaleString('en-IN')} reservoirs matched (${activeFilters} active filter${activeFilters > 1 ? 's' : ''}) · inspect as Table or Visual Cards.`
      : `${total.toLocaleString('en-IN')} reservoirs monitored · filter by basin, district, or status, then view as Table or Cards.`;
  }
}

function setDamsViewMode(mode = 'table') {
  state.damsViewMode = mode === 'cards' ? 'cards' : 'table';
  const tWrap = document.getElementById('damsTableViewWrap');
  const cWrap = document.getElementById('damsCardsViewWrap');
  const tBtn = document.getElementById('damsModeTableBtn');
  const cBtn = document.getElementById('damsModeCardsBtn');
  const isCards = state.damsViewMode === 'cards';
  if (tWrap) tWrap.style.display = isCards ? 'none' : 'block';
  if (cWrap) cWrap.style.display = isCards ? 'block' : 'none';
  if (tBtn) tBtn.classList.toggle('active', !isCards);
  if (cBtn) cBtn.classList.toggle('active', isCards);

  if (isCards) {
    if (state.currentCardsViewMode === 'collapsed') state.currentCardsViewMode = 'all';
    renderDamCards(state.currentActiveRegion);
  } else {
    filterTable(updateRegistryTriggerSummary);
  }
}

async function openMorePanel(subtab = 'overview', updateHash = true) {
  const valid = ['overview', 'clusters', 'movers', 'volume', 'units'];
  const chosen = valid.includes(subtab) ? subtab : 'overview';
  state.activeMoreSubtab = chosen;

  const grid = document.getElementById('moreHubGrid');
  const backBtn = document.getElementById('moreBackBtn');
  const isOverview = chosen === 'overview';
  if (grid) grid.style.display = isOverview ? 'grid' : 'none';
  if (backBtn) backBtn.style.display = isOverview ? 'none' : 'inline-flex';

  const panelMap = {
    clusters: 'morePanelClusters',
    movers: 'morePanelMovers',
    volume: 'morePanelVolume',
    units: 'morePanelUnits',
  };
  Object.entries(panelMap).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.style.display = k === chosen ? 'block' : 'none';
  });

  if (updateHash) {
    window.location.hash = isOverview ? '#/more' : `#/more/${chosen}`;
  }

  if (chosen === 'clusters') {
    await ensureAnalyticsLoaded();
    renderClusters();
  } else if (chosen === 'movers') {
    await ensureAnalyticsLoaded();
    renderAlertsAndMovers();
  } else if (chosen === 'volume') {
    setTimeout(() => renderVolumeChart(), 40);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchHomeTab(tab = 'overview', updateHash = true) {
  const valid = ['overview', 'map', 'dams', 'my-water', 'more'];
  const chosen = valid.includes(tab) ? tab : 'overview';
  state.activeHomeTab = chosen;
  state.currentDamSlug = null;

  showOnlyView('overviewView');
  syncChromeForView('home');

  const panelMap = {
    overview: 'homeTabOverview',
    map: 'homeTabMap',
    dams: 'homeTabDams',
    'my-water': 'homeTabMyWater',
    more: 'homeTabMore',
  };
  Object.entries(panelMap).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const active = k === chosen;
    el.style.display = active ? 'block' : 'none';
    el.classList.toggle('active', active);
  });

  document.querySelectorAll('[data-hometab]').forEach(btn => {
    const active = btn.getAttribute('data-hometab') === chosen;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  if (updateHash) {
    const targetHash = chosen === 'overview' ? '#/' : `#/${chosen}`;
    if (window.location.hash !== targetHash) {
      history.pushState(null, '', chosen === 'overview' ? (window.location.pathname + window.location.search) : targetHash);
    }
  }

  if (chosen === 'overview') {
    updateHeroAnalytics(state.currentActiveRegion);
  } else if (chosen === 'map') {
    requestAnimationFrame(() => {
      getMapModule().then(m => {
        m.initMaharashtraMap().then(() => {
          m.invalidateMaharashtraMapSize();
          m.refreshMaharashtraMap();
        });
      });
      renderRegionAggregateChart(state.currentRegionTrendDays);
    });
  } else if (chosen === 'dams') {
    setDamsViewMode(state.damsViewMode || 'table');
  } else if (chosen === 'my-water') {
    renderCityWaterSection();
  } else if (chosen === 'more') {
    openMorePanel(state.activeMoreSubtab || 'overview', false);
  }

  window.scrollTo({ top: 0, behavior: 'auto' });
}

function switchDamTab(tab = 'summary', updateHash = true) {
  const valid = ['summary', 'map', 'specs', 'nearby'];
  const chosen = valid.includes(tab) ? tab : 'summary';
  state.activeDamTab = chosen;

  const panelMap = {
    summary: 'damTabSummary',
    map: 'damTabMap',
    specs: 'damTabSpecs',
    nearby: 'damTabNearby',
  };
  Object.entries(panelMap).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const active = k === chosen;
    el.style.display = active ? 'block' : 'none';
    el.classList.toggle('active', active);
  });

  document.querySelectorAll('[data-damtab]').forEach(btn => {
    const active = btn.getAttribute('data-damtab') === chosen;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  if (updateHash && state.currentDamSlug) {
    const targetHash = chosen === 'summary'
      ? `#/dam/${state.currentDamSlug}`
      : `#/dam/${state.currentDamSlug}/${chosen}`;
    if (window.location.hash !== targetHash) history.pushState(null, '', targetHash);
  }

  if (chosen === 'map' && state.currentDamSlug) {
    const dam = getDamList().find(d => d.slug === state.currentDamSlug);
    requestAnimationFrame(() => {
      renderDamDetailTrendChart(state.currentDamSlug, state.currentDamDetailChartDays);
      if (dam) {
        getMapModule().then(m => {
          m.renderDamDetailLocationMap(dam).then(() => m.invalidateDetailMapSize());
        });
      }
    });
  }

  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* Legacy compatibility wrappers */
async function openRegistryModal(tab = 'table') {
  if (tab === 'table') {
    switchHomeTab('dams');
    setDamsViewMode('table');
  } else {
    switchHomeTab('more');
    await openMorePanel(tab);
  }
}

function closeRegistryModal() {
  /* No-op: registry is now inline in the Dams & More tabs */
}

function switchRegistryModalTab(tab = 'table') {
  openRegistryModal(tab);
}

function clearRegistryFilters() {
  ['macroBasinFilter', 'basinSelectFilter', 'districtSelectFilter', 'statusSelectFilter'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = 'ALL';
  });
  const q = document.getElementById('tableSearchInput');
  if (q) q.value = '';
  filterTable(() => {
    updateRegistryTriggerSummary();
    if (_mapModule) _mapModule.refreshMaharashtraMap();
  });
}

function handleHashRouting() {
  const hash = window.location.hash || '';
  if (hash.startsWith('#/dam/')) {
    const rest = hash.replace('#/dam/', '').trim().toLowerCase();
    const parts = rest.split('/').filter(Boolean);
    let slug = parts[0] || '';
    const subtab = parts[1] || 'summary';
    if (SLUG_ALIASES[slug]) {
      slug = SLUG_ALIASES[slug];
      window.location.replace(subtab === 'summary' ? `#/dam/${slug}` : `#/dam/${slug}/${subtab}`);
      return;
    }
    if (slug) {
      openDamPage(slug, false, subtab);
      return;
    }
  } else if (hash === '#/explore' || hash === '#/dams') {
    switchHomeTab('dams', false);
    return;
  } else if (hash === '#/map' || hash === '#maharashtraMapSection') {
    switchHomeTab('map', false);
    return;
  } else if (hash === '#/my-water') {
    switchHomeTab('my-water', false);
    return;
  } else if (hash.startsWith('#/more')) {
    const sub = hash.replace('#/more', '').replace(/^\//, '').trim() || 'overview';
    state.activeMoreSubtab = sub;
    switchHomeTab('more', false);
    openMorePanel(sub, false);
    return;
  } else if (hash === '#/about' || hash === '#/about-project') {
    openAboutPage('project', false);
    return;
  } else if (hash === '#/about-us' || hash === '#/about-developer') {
    openAboutPage('developer', false);
    return;
  }
  switchHomeTab('overview', false);
}

function navigateToOverview(updateHash = true) {
  closeMobileNavMenu();
  switchHomeTab('overview', updateHash);
}

async function openExplorePage(tab = 'table') {
  await openRegistryModal(tab);
}

function openDamPage(slug, updateHash = true, initialTab = 'summary') {
  const dam = getDamList().find(d => d.slug === slug);
  if (!dam) return;

  state.currentDamSlug = slug;
  state.activeDamTab = ['summary', 'map', 'specs', 'nearby'].includes(initialTab) ? initialTab : 'summary';
  showOnlyView('damDetailView');
  syncChromeForView('dam');

  renderDamDetailPage(dam, getMapModule);
  switchDamTab(state.activeDamTab, updateHash);
}

function openAboutPage(targetSection = 'project', updateHash = true) {
  closeMobileNavMenu();
  if (updateHash) window.location.hash = targetSection === 'developer' ? '#/about-us' : '#/about';
  state.currentDamSlug = null;
  showOnlyView('aboutView');
  syncChromeForView('home');
  document.querySelectorAll('[data-hometab]').forEach(btn => {
    btn.classList.remove('active');
    btn.removeAttribute('aria-current');
  });

  if (targetSection === 'developer') {
    const devSection = document.getElementById('aboutDeveloperSection');
    if (devSection) { setTimeout(() => devSection.scrollIntoView({ behavior: 'smooth' }), 50); return; }
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function filterByBreadcrumbDistrict() {
  if (!state.currentDamSlug) return;
  const dam = getDamList().find(d => d.slug === state.currentDamSlug);
  if (dam && dam.district) {
    const distSelect = document.getElementById('districtSelectFilter');
    if (distSelect) distSelect.value = dam.district;
    filterTable(() => {
      updateRegistryTriggerSummary();
      if (_mapModule) _mapModule.refreshMaharashtraMap();
    });
  }
  setDamsViewMode('table');
  switchHomeTab('dams');
}

/* ----------------------------------------------------------------------------
   HEADER & INITIALIZATION
   ---------------------------------------------------------------------------- */
function isDataStaleOverTwoDays(batchIso) {
  if (!batchIso || !/^\d{4}-\d{2}-\d{2}$/.test(batchIso)) return false;
  const [y, m, d] = batchIso.split('-').map(Number);
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const batchUtc = Date.UTC(y, m - 1, d);
  const diffDays = (todayUtc - batchUtc) / 86400000;
  return diffDays > 2;
}

function updateHeaderDateLabels() {
  if (!state.latestSnapshot) return;
  const batchIso = state.latestSnapshot.batch_date;
  const dateFormatted = formatDateDisplay(batchIso);
  const stale = !state.currentSyncedDate && isDataStaleOverTwoDays(batchIso);
  const updEl = document.getElementById('lastUpdatedText');
  let labelStr;
  if (state.currentSyncedDate) {
    labelStr = isMarathi() ? `${dateFormatted} (ऐतिहासिक)` : `${dateFormatted} (Historical)`;
  } else if (stale) {
    labelStr = isMarathi() ? `अखेरचे अद्यतन: ${dateFormatted}` : `Last updated on ${dateFormatted}`;
  } else {
    labelStr = isMarathi() ? `${dateFormatted} (थेट)` : `${dateFormatted} (Live)`;
  }
  if (updEl) updEl.innerText = labelStr;
  const homeUpdEl = document.getElementById('homeUpdatedDateText');
  if (homeUpdEl) homeUpdEl.innerText = labelStr;
  const aboutFreshEl = document.getElementById('aboutFreshnessDate');
  if (aboutFreshEl) aboutFreshEl.innerText = labelStr;

  document.querySelectorAll('#headerDateSync .sync-dot, #homeUpdateChip .sync-dot').forEach(dot => {
    dot.classList.toggle('stale-dot', stale);
  });

  const subEl = document.getElementById('navbarSubtitle');
  if (subEl) {
    subEl.innerText = isMarathi()
      ? `अहवाल दिनांक: ${dateFormatted} • महाराष्ट्र जलसंपदा विभाग`
      : `Report as of ${dateFormatted} • Maharashtra WRD`;
  }
}

function registerPWA() {
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function setupLazyMapObserver() {
  const mapSec = document.getElementById('maharashtraMapSection');
  if (!mapSec) return;
  if ('IntersectionObserver' in window) {
    const obs = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        obs.disconnect();
        getMapModule().then(m => m.initMaharashtraMap());
      }
    }, { rootMargin: '280px 0px' });
    obs.observe(mapSec);
  } else {
    getMapModule().then(m => m.initMaharashtraMap());
  }
}

function updateRegionCounts() {
  const allDams = getDamList();
  document.querySelectorAll('[data-region-count]').forEach(el => {
    const reg = el.getAttribute('data-region-count');
    const cnt = reg === 'ALL' ? allDams.length : allDams.filter(d => d.division === reg).length;
    el.innerText = String(cnt);
  });
}

async function initDashboard() {
  try {
    syncUnitButtonsUI();
    const resp = await fetch('data/latest.json?v=' + Date.now(), { cache: 'no-store' });
    if (!resp.ok) throw new Error('Failed to load latest dam metrics');
    state.latestSnapshot = await resp.json();
    state.originalLatestSnapshot = JSON.parse(JSON.stringify(state.latestSnapshot));

    updateHeaderDateLabels();
    updateRegionCounts();

    if (document.getElementById('totalRecordsBadge')) {
      document.getElementById('totalRecordsBadge').innerText = (state.latestSnapshot.total_dams || Object.keys(state.latestSnapshot.dams || {}).length).toLocaleString();
    }

    fetch('data/meta.json?v=' + Date.now()).then(r => r.json()).then(meta => updateAboutMetaStats(meta)).catch(() => {});
    fetch('data/dates.json?v=' + Date.now()).then(r => r.json()).then(dates => {
      if (Array.isArray(dates) && dates.length > 0) {
        const picker = document.getElementById('syncDatePicker');
        if (picker) { picker.max = dates[0]; picker.min = dates[dates.length - 1]; picker.value = dates[0]; }
      }
    }).catch(() => {});

    populateDropdowns();

    const hash = window.location.hash || '';
    applySidebarCollapseUI();
    selectRegionTab('ALL');
    if (hash && hash !== '#' && hash !== '#/') {
      handleHashRouting();
    } else {
      switchHomeTab('overview', false);
    }

    applyLanguageUI();
    renderCityWaterSection();
    registerPWA();

    await applyUrlQueryParams();
  } catch (err) {
    console.error('Error initializing dashboard:', err);
    if (document.getElementById('lastUpdatedText')) {
      document.getElementById('lastUpdatedText').innerText = isMarathi() ? 'ऑफलाइन स्थिती' : 'Offline Mode';
    }
  }
}

/* ----------------------------------------------------------------------------
   REGION SELECTION, HERO GAUGE, YOY & ADVISORY
   ---------------------------------------------------------------------------- */
function updateRegionTitles(regionName) {
  const headlinesEn = {
    'Pune': 'How full are Pune’s dams today?',
    'Kokan': 'How full are Mumbai & Konkan lakes today?',
    'Nashik': 'How full are Nashik’s reservoirs today?',
    'Chhatrapati Sambhajinagar': 'How full are Marathwada’s reservoirs today?',
    'Amravati': 'How full are Amravati’s reservoirs today?',
    'Nagpur': 'How full are Vidarbha’s reservoirs today?',
    'ALL': 'How full are Maharashtra’s reservoirs today?',
  };
  const headlinesMr = {
    'Pune': 'पुणे विभागातील धरणांमध्ये आज किती पाणीसाठा आहे?',
    'Kokan': 'कोकण आणि मुंबई तलावांमध्ये आज किती पाणीसाठा आहे?',
    'Nashik': 'नाशिक विभागातील धरणांमध्ये आज किती पाणीसाठा आहे?',
    'Chhatrapati Sambhajinagar': 'मराठवाड्यातील धरणांमध्ये आज किती पाणीसाठा आहे?',
    'Amravati': 'अमरावती विभागातील धरणांमध्ये आज किती पाणीसाठा आहे?',
    'Nagpur': 'विदर्भातील धरणांमध्ये आज किती पाणीसाठा आहे?',
    'ALL': 'महाराष्ट्रातील धरणांमध्ये आज किती पाणीसाठा आहे?',
  };
  const gridTitlesEn = {
    'Pune': 'Pune Primary Reservoirs',
    'Kokan': 'Konkan & Mumbai Major Reservoirs',
    'Nashik': 'Nashik Major Reservoirs',
    'Chhatrapati Sambhajinagar': 'Marathwada Major Reservoirs',
    'Amravati': 'Amravati Major Reservoirs',
    'Nagpur': 'Vidarbha Major Reservoirs',
    'ALL': 'All Maharashtra Major Reservoirs',
  };
  const gridTitlesMr = {
    'Pune': 'पुणे विभागातील प्रमुख धरणे',
    'Kokan': 'कोकण व मुंबई प्रमुख धरणे',
    'Nashik': 'नाशिक विभागातील प्रमुख धरणे',
    'Chhatrapati Sambhajinagar': 'मराठवाडा विभागातील प्रमुख धरणे',
    'Amravati': 'अमरावती विभागातील प्रमुख धरणे',
    'Nagpur': 'विदर्भ विभागातील प्रमुख धरणे',
    'ALL': 'महाराष्ट्रातील सर्व प्रमुख धरणे',
  };

  const mapTitlesEn = {
    'Pune': 'Pune Division Reservoir & Water Gradient Map',
    'Kokan': 'Konkan & Mumbai Reservoir & Water Gradient Map',
    'Nashik': 'Nashik Division Reservoir & Water Gradient Map',
    'Chhatrapati Sambhajinagar': 'Marathwada Reservoir & Water Gradient Map',
    'Amravati': 'Amravati Division Reservoir & Water Gradient Map',
    'Nagpur': 'Nagpur Division Reservoir & Water Gradient Map',
    'ALL': 'Maharashtra Reservoir & Water Gradient Map',
  };
  const mapTitlesMr = {
    'Pune': 'पुणे विभाग धरणे व पाणीसाठा नकाशा',
    'Kokan': 'कोकण व मुंबई धरणे व पाणीसाठा नकाशा',
    'Nashik': 'नाशिक विभाग धरणे व पाणीसाठा नकाशा',
    'Chhatrapati Sambhajinagar': 'मराठवाडा धरणे व पाणीसाठा नकाशा',
    'Amravati': 'अमरावती विभाग धरणे व पाणीसाठा नकाशा',
    'Nagpur': 'नागपूर विभाग धरणे व पाणीसाठा नकाशा',
    'ALL': 'महाराष्ट्र धरणे व पाणीसाठा नकाशा (हिटमॅप)',
  };

  const headlineMap = isMarathi() ? headlinesMr : headlinesEn;
  const gridMap = isMarathi() ? gridTitlesMr : gridTitlesEn;
  const mapTitleMap = isMarathi() ? mapTitlesMr : mapTitlesEn;

  const hEl = document.getElementById('heroHeadlineQuestion');
  if (hEl) hEl.innerText = headlineMap[regionName] || headlineMap['ALL'];
  const gEl = document.getElementById('cardsGridTitle');
  if (gEl) gEl.innerText = gridMap[regionName] || gridMap['ALL'];
  const mEl = document.getElementById('mhMapTitle');
  if (mEl) mEl.innerText = mapTitleMap[regionName] || mapTitleMap['ALL'];

  const activeBadge = document.getElementById('activeRegionBadge');
  if (activeBadge) {
    const cnt = getRegionDams(regionName).length;
    activeBadge.innerText = isMarathi()
      ? `${trDiv(regionName)} · ${cnt} धरणे`
      : `${trDiv(regionName)} · ${cnt} dams`;
  }
}

function selectRegionTab(regionName) {
  state.currentActiveRegion = regionName;

  document.querySelectorAll('.region-tab').forEach(t => {
    t.classList.toggle('active', t.getAttribute('data-region') === regionName);
  });
  const regDrop = document.getElementById('regionSelectDropdown');
  if (regDrop && regDrop.value !== regionName) regDrop.value = regionName;

  updateRegionTitles(regionName);

  const distEl = document.getElementById('districtSelectFilter');
  if (distEl && distEl.value !== 'ALL' && regionName !== 'ALL') {
    const hasDist = getRegionDams(regionName).some(d => d.district === distEl.value);
    if (!hasDist) distEl.value = 'ALL';
  }

  state.regionCompareDivsMode = false;
  const cmpDivBtn = document.getElementById('regionCompareDivsBtn');
  if (cmpDivBtn) cmpDivBtn.classList.remove('active');

  updateHeroAnalytics(regionName);
  if (state.currentDamSlug) updateDamBackLabel();
  if (state.activeHomeTab === 'map') {
    renderRegionAggregateChart(state.currentRegionTrendDays);
  }
  if (state.activeHomeTab === 'dams' && state.damsViewMode === 'cards') {
    renderDamCards(regionName);
  }
  renderCityWaterSection();
  if (state.activeHomeTab === 'more' && state.activeMoreSubtab === 'volume') {
    renderVolumeChart();
  }
  filterTable(updateRegistryTriggerSummary);
  if (_mapModule) _mapModule.refreshMaharashtraMap();
}

function computeRegionDelta(dams) {
  let cur = 0, prev = 0, cap = 0, n = 0;
  const dates = {};
  for (const d of dams) {
    if (d.prev_live_mcm == null || d.live_mcm == null || d.design_live_mcm == null) continue;
    cur += Number(d.live_mcm);
    prev += Number(d.prev_live_mcm);
    cap += Number(d.design_live_mcm);
    n++;
    if (d.prev_date) dates[d.prev_date] = (dates[d.prev_date] || 0) + 1;
  }
  if (!n || !cap) return null;
  const dateEntries = Object.entries(dates);
  const prevDate = dateEntries.length > 0 ? dateEntries.sort((a, b) => b[1] - a[1])[0][0] : null;
  return { pp: ((cur - prev) / cap) * 100, ml: (cur - prev) * 1000, prevDate, n, total: dams.length };
}

function updateHeroAnalytics(regionName) {
  const regionDams = getRegionDams(regionName);
  if (!regionDams || regionDams.length === 0) return;

  let totalLive = 0, totalDesign = 0, lyNum = 0, lyDen = 0;
  regionDams.forEach(d => {
    const live = Number(d.live_mcm) || 0;
    const design = Number(d.design_live_mcm) || 0;
    totalLive += live;
    totalDesign += design;
    if (d.last_year_pct != null && d.last_year_pct !== '' && Number(d.last_year_pct) > 0 && design > 0) {
      lyNum += Number(d.last_year_pct) * design;
      lyDen += design;
    }
  });

  const overallPct = totalDesign > 0 ? (totalLive / totalDesign) * 100 : 0;
  const lastYearPct = lyDen > 0 ? (lyNum / lyDen) : null;
  const status = getStatusDetails(overallPct);

  const progressFill = document.getElementById('heroProgressFill');
  const pctNumber = document.getElementById('heroPctNumber');
  const statusPill = document.getElementById('heroStatusPill');

  if (pctNumber) pctNumber.innerText = `${overallPct.toFixed(1)}%`;
  if (statusPill) {
    statusPill.innerText = status.label;
    statusPill.className = `ring-status-pill ${status.textClass}`;
  }
  if (progressFill) {
    progressFill.style.width = `${Math.min(100, Math.max(0, overallPct))}%`;
    progressFill.style.backgroundColor = status.color;
  }

  const deltaText = document.getElementById('heroDeltaText');
  if (deltaText) {
    const delta = computeRegionDelta(regionDams);
    if (!delta) deltaText.innerText = '—';
    else {
      const arrow = delta.pp > 0.005 ? '↗' : (delta.pp < -0.005 ? '↘' : '→');
      const sign = delta.pp > 0.005 ? '+' : '';
      const ppStr = `${sign}${delta.pp.toFixed(2)}%`;
      const volStr = `${sign}${formatVolumeNumber(delta.ml / 1000)}`;
      const dateStr = formatDateDisplay(delta.prevDate);
      let text = isMarathi() ? `${arrow} ${ppStr} · ${volStr} · ${dateStr} पासून` : `${arrow} ${ppStr} · ${volStr} · since ${dateStr}`;
      if (delta.n < delta.total) text += isMarathi() ? ` (${delta.total} पैकी ${delta.n} धरणे)` : ` (${delta.n} of ${delta.total} dams)`;
      deltaText.innerText = text;
    }
  }

  if (document.getElementById('heroStoredPrimary')) document.getElementById('heroStoredPrimary').innerText = formatVolumeNumber(totalLive);
  if (document.getElementById('heroStoredSecondary')) document.getElementById('heroStoredSecondary').innerText = formatVolumeAlts(totalLive);
  if (document.getElementById('heroCapacityPrimary')) document.getElementById('heroCapacityPrimary').innerText = formatVolumeNumber(totalDesign);
  if (document.getElementById('heroCapacitySecondary')) document.getElementById('heroCapacitySecondary').innerText = formatVolumeAlts(totalDesign);

  const curBatchDate = state.latestSnapshot.batch_date || '';
  const parsedYr = curBatchDate ? Number(curBatchDate.slice(0, 4)) : NaN;
  const curYear = Number.isFinite(parsedYr) && parsedYr >= 2022 ? parsedYr : new Date().getFullYear();
  const mmdd = curBatchDate.length >= 10 ? curBatchDate.slice(5, 10) : '';
  const maxYear = Math.max(2026, curYear);
  const years = [];
  for (let y = 2023; y <= maxYear; y++) years.push(y);

  ['regionSeasonalOverlayBtn', 'dpSeasonalOverlayBtn'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.innerText = isMarathi() ? `2022–${maxYear} तुलना` : `2022–${maxYear} Overlay`;
  });

  const shortExactDate = (isoDate) => {
    if (!isoDate || isoDate.length < 10) return isoDate || '—';
    const [yy, mm, dd] = isoDate.split('-').map(Number);
    const dObj = new Date(yy, mm - 1, dd);
    return dObj.toLocaleDateString(isMarathi() ? 'mr-IN' : 'en-GB', { day: 'numeric', month: 'short' }) + ` '${String(yy).slice(-2)}`;
  };

  const fullExactDate = (isoDate) => formatDateDisplay(isoDate);

  const dateFormatted = formatDateDisplay(curBatchDate);
  const yoySub = document.getElementById('yoyCardSub');
  if (yoySub) {
    const firstIso = mmdd ? `${years[0]}-${mmdd}` : String(years[0]);
    yoySub.innerText = isMarathi()
      ? `अचूक समान दिनांक तुलना (${fullExactDate(firstIso)} – ${dateFormatted})`
      : `Exact same-date comparison (${fullExactDate(firstIso)} – ${dateFormatted})`;
  }

  const renderYoyDom = (yearEntryMap) => {
    const barsEl = document.getElementById('yoyBarsContainer');
    const statsEl = document.getElementById('yoyBottomStats');
    if (barsEl) {
      barsEl.innerHTML = years.map(y => {
        const entry = yearEntryMap[y];
        const val = entry ? entry.pct : null;
        const exactDateIso = entry?.date || (mmdd ? `${y}-${mmdd}` : String(y));
        const hasVal = val !== null && val !== undefined && !Number.isNaN(Number(val));
        const pctH = hasVal ? Math.min(100, Math.max(0, Number(val))) : 0;
        const cls = y === curYear ? 'bar-yoy-current' : 'bar-yoy-past';
        const tip = hasVal ? `${fullExactDate(exactDateIso)}: ${Number(val).toFixed(1)}%` : `${fullExactDate(exactDateIso)}: N/A`;
        return `
          <div class="bar-column" style="opacity: ${hasVal ? '1' : '0.35'};">
            <div class="bar-track">
              <div class="bar-fill ${cls}" style="height: ${pctH.toFixed(1)}%;" title="${tip}"></div>
            </div>
            <span class="bar-x-label">${shortExactDate(exactDateIso)}</span>
          </div>
        `;
      }).join('');
    }
    if (statsEl) {
      statsEl.innerHTML = years.map(y => {
        const entry = yearEntryMap[y];
        const val = entry ? entry.pct : null;
        const exactDateIso = entry?.date || (mmdd ? `${y}-${mmdd}` : String(y));
        const hasVal = val !== null && val !== undefined && !Number.isNaN(Number(val));
        const isCur = y === curYear;
        const colorStyle = isCur ? 'style="color: var(--primary-blue);"' : 'style="color: var(--text-muted);"';
        return `
          <div class="yoy-stat-item">
            <span class="yoy-label">${fullExactDate(exactDateIso)}</span>
            <span class="yoy-num" ${colorStyle}>${hasVal ? Number(val).toFixed(1) + '%' : '—'}</span>
          </div>
        `;
      }).join('');
    }
  };

  const initialMap = { [curYear]: { pct: overallPct, date: curBatchDate } };
  if (lastYearPct != null && mmdd) initialMap[curYear - 1] = { pct: lastYearPct, date: `${curYear - 1}-${mmdd}` };

  const yoyFootnote = document.getElementById('yoyFootnoteText');
  if (yoyFootnote) {
    const scopeLabel = regionName === 'ALL' ? (isMarathi() ? 'संपूर्ण महाराष्ट्र' : 'all Maharashtra') : trDiv(regionName);
    yoyFootnote.innerText = isMarathi()
      ? `${scopeLabel} मधील ${regionDams.length} प्रमुख धरणांचा अचूक समान दिनांकाचा साठा (${years[0]}–${years[years.length - 1]}).`
      : `Capacity-weighted exact-date storage (${years[0]}–${years[years.length - 1]}) across ${regionDams.length} major reservoirs in ${scopeLabel}.`;
  }

  const token = ++state.yoyRenderToken;

  const applyYoYAndAdvisory = (yearEntryMap) => {
    renderYoyDom(yearEntryMap);

    const prevEntry = yearEntryMap[curYear - 1];
    const prevPctVal = prevEntry ? prevEntry.pct : null;
    const prevDateLabel = prevEntry?.date ? fullExactDate(prevEntry.date) : String(curYear - 1);
    const hasPrev = prevPctVal !== null && prevPctVal !== undefined && !Number.isNaN(Number(prevPctVal));
    const prevPctNum = hasPrev ? Number(prevPctVal) : null;
    const prevRoundStr = hasPrev ? prevPctNum.toFixed(1) : null;
    const curRoundStr = overallPct.toFixed(1);
    const diffPts = hasPrev ? (overallPct - prevPctNum) : null;
    const absPtsStr = diffPts !== null ? Math.abs(diffPts).toFixed(1) : null;

    const heroYoyLine = document.getElementById('heroYoyStatusLine');
    if (heroYoyLine) {
      if (hasPrev) {
        let cls = 'hero-yoy-status-line';
        if (diffPts <= -5) cls += ' yoy-drop-warn';
        else if (diffPts >= 5) cls += ' yoy-gain-good';
        heroYoyLine.className = cls;
        heroYoyLine.style.display = 'block';

        if (isMarathi()) {
          let cmpTxt = `${prevDateLabel} इतकाच`;
          if (Math.abs(diffPts) >= 0.1) cmpTxt = diffPts < 0 ? `${prevDateLabel} पेक्षा ${absPtsStr} गुणांनी कमी` : `${prevDateLabel} पेक्षा ${absPtsStr} गुणांनी जास्त`;
          heroYoyLine.innerText = `${curRoundStr}% साठा (${status.label}) · ${cmpTxt}`;
        } else {
          let cmpTxt = `same as ${prevDateLabel}`;
          if (Math.abs(diffPts) >= 0.1) cmpTxt = diffPts < 0 ? `${absPtsStr} points lower than ${prevDateLabel}` : `${absPtsStr} points higher than ${prevDateLabel}`;
          heroYoyLine.innerText = `${curRoundStr}% full (${status.label}), ${cmpTxt}`;
        }
      } else {
        heroYoyLine.style.display = 'block';
        heroYoyLine.className = 'hero-yoy-status-line';
        heroYoyLine.innerText = isMarathi() ? `${curRoundStr}% साठा (${status.label})` : `${curRoundStr}% full (${status.label})`;
      }
    }

    const advisoryMain = document.getElementById('advisoryMainText');
    const advisorySub = document.getElementById('advisorySubText');
    const calloutBox = document.getElementById('advisoryCallout');

    if (calloutBox) calloutBox.classList.toggle('warning', (diffPts !== null && diffPts <= -10) || overallPct < 50);

    if (advisoryMain) {
      const regionNamePretty = regionName === 'ALL' ? (isMarathi() ? 'महाराष्ट्र' : 'Maharashtra') : trDiv(regionName);
      if (isMarathi()) {
        let yoyPart = '';
        if (hasPrev) {
          const dirWord = diffPts < -0.05 ? `${absPtsStr} गुणांनी कमी` : (diffPts > 0.05 ? `${absPtsStr} गुणांनी जास्त` : 'जवळपास समान');
          yoyPart = ` — ${prevDateLabel} च्या <strong>${prevRoundStr}%</strong> पेक्षा <strong>${dirWord}</strong>.`;
        }
        advisoryMain.innerHTML = `${regionNamePretty} मधील धरणांमध्ये आज <strong>${curRoundStr}% उपयुक्त साठा</strong> (${status.label})${yoyPart}`;
      } else {
        let yoyPart = '.';
        if (hasPrev) {
          const dirWord = diffPts < -0.05 ? `${absPtsStr} points lower` : (diffPts > 0.05 ? `${absPtsStr} points higher` : 'about the same as');
          yoyPart = diffPts >= -0.05 && diffPts <= 0.05
            ? `, ${dirWord} ${prevDateLabel}’s <strong>${prevRoundStr}%</strong>.`
            : `, <strong>${dirWord}</strong> than ${prevDateLabel}’s <strong>${prevRoundStr}%</strong>.`;
        }
        advisoryMain.innerHTML = `${regionNamePretty}’s reservoirs are <strong>${curRoundStr}% full</strong> (${status.label})${yoyPart}`;
      }
    }
    if (advisorySub) {
      let advice;
      if (isMarathi()) {
        if (diffPts !== null && diffPts <= -10) advice = `सध्याचा साठा ५०% पेक्षा जास्त असला तरी ${prevDateLabel} पेक्षा ${absPtsStr} गुणांनी मोठी घट झाली आहे. पाण्याचा काटकसरीने वापर करा.`;
        else if (overallPct < 25) advice = 'क्षमता लक्षात घेता पाणीसाठा कमी आहे. स्थानिक प्रशासन व जलसंपदा विभागाच्या पाणीबचत सूचनांचे पालन करा.';
        else if (overallPct < 50) advice = 'पाणीसाठा मध्यम आहे. स्थानिक पाणीपुरवठा वेळापत्रक व सिंचन आवर्तनांवर लक्ष ठेवा.';
        else advice = 'प्रमुख धरणांमध्ये पाणीसाठा समाधानकारक आहे. पाण्याचा जबाबदारीने व काटकसरीने वापर करा.';
      } else {
        if (diffPts !== null && diffPts <= -10) advice = `Storage is in the ${status.label.toLowerCase()} band, but sits ${absPtsStr} points below ${prevDateLabel} (${prevRoundStr}%). Plan water use conservatively.`;
        else if (overallPct < 25) advice = 'Storage levels are low compared with capacity. Follow water conservation guidance from local municipal and irrigation authorities.';
        else if (overallPct < 50) advice = 'Storage is moderate. Monitor local municipal water updates and seasonal irrigation rotations.';
        else advice = 'Storage levels are healthy across major reservoirs. Practice responsible water use.';
      }
      advisorySub.innerText = advice;
    }
  };

  const buildFromTrends = (rt) => {
    const series = (rt && (rt[regionName] || rt.ALL)) || [];
    const resolved = {};
    years.forEach(y => {
      if (y === curYear) resolved[y] = { pct: overallPct, date: curBatchDate };
      else {
        const found = findSameDateYearEntry(series, y, mmdd);
        if (found !== null) resolved[y] = found;
        else if (y === curYear - 1 && lastYearPct != null) resolved[y] = { pct: lastYearPct, date: mmdd ? `${y}-${mmdd}` : String(y) };
      }
    });
    return resolved;
  };

  if (state.regionTrendsCache && mmdd) {
    applyYoYAndAdvisory(buildFromTrends(state.regionTrendsCache));
  } else {
    applyYoYAndAdvisory(initialMap);
    if (mmdd) {
      loadRegionTrends().then(rt => {
        if (token !== state.yoyRenderToken || !rt) return;
        applyYoYAndAdvisory(buildFromTrends(rt));
      }).catch(() => {});
    }
  }
}

/* ----------------------------------------------------------------------------
   RESERVOIR CARDS GRID
   ---------------------------------------------------------------------------- */
function _updateCardsToolbarUI(totalCount) {
  const sortLabels = isMarathi()
    ? { storage: 'साठा', pct: 'टक्केवारी', name: 'नाव' }
    : { storage: 'Storage', pct: 'Live %', name: 'Name' };
  const btnIds = { storage: 'sortCardsStorageBtn', pct: 'sortCardsPctBtn', name: 'sortCardsNameBtn' };
  Object.entries(btnIds).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isActive = state.currentCardsSortBy === key;
    el.classList.toggle('active', isActive);
    const arrow = state.currentCardsSortDir === 'asc' ? ' ↑' : ' ↓';
    el.innerText = isActive ? `${sortLabels[key]}${arrow}` : sortLabels[key];
  });

  Object.entries({ collapsed: 'viewCardsCollapsedBtn', minimum: 'viewCardsMinimumBtn', all: 'viewCardsAllBtn' }).forEach(([mode, id]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('active', state.currentCardsViewMode === mode);
  });

  const colBtn = document.getElementById('viewCardsCollapsedBtn');
  if (colBtn) colBtn.innerText = isMarathi() ? 'लपवा' : 'Collapsed';
  const minBtn = document.getElementById('viewCardsMinimumBtn');
  if (minBtn) {
    const minWord = isMarathi() ? 'किमान' : 'Minimum';
    minBtn.innerText = totalCount > state.CARDS_MINIMUM_LIMIT ? `${minWord} (${state.CARDS_MINIMUM_LIMIT})` : `${minWord} (${totalCount})`;
  }
  const allBtn = document.getElementById('viewCardsAllBtn');
  if (allBtn) {
    const allWord = isMarathi() ? 'सर्व' : 'All';
    allBtn.innerText = totalCount ? `${allWord} (${totalCount})` : allWord;
  }
}

function setCardsSort(sortBy) {
  if (state.currentCardsSortBy === sortBy) state.currentCardsSortDir = state.currentCardsSortDir === 'asc' ? 'desc' : 'asc';
  else {
    state.currentCardsSortBy = sortBy;
    state.currentCardsSortDir = sortBy === 'name' ? 'asc' : 'desc';
  }
  renderDamCards(state.currentActiveRegion);
}

function setCardsViewMode(mode) {
  state.currentCardsViewMode = mode;
  renderDamCards(state.currentActiveRegion);
}

function renderDamCards(regionName) {
  const container = document.getElementById('damCardsGrid');
  if (!container) return;

  const dams = [...getRegionDams(regionName)];
  const totalCount = dams.length;
  _updateCardsToolbarUI(totalCount);

  const dirMul = state.currentCardsSortDir === 'asc' ? 1 : -1;
  dams.sort((a, b) => {
    if (state.currentCardsSortBy === 'name') {
      return getDisplayDamName(a).localeCompare(getDisplayDamName(b), undefined, { sensitivity: 'base' }) * dirMul;
    }
    if (state.currentCardsSortBy === 'pct') {
      const diff = ((Number(a.pct) || 0) - (Number(b.pct) || 0)) * dirMul;
      if (Math.abs(diff) > 1e-6) return diff;
    }
    const storDiff = ((Number(a.live_mcm) || 0) - (Number(b.live_mcm) || 0)) * dirMul;
    if (Math.abs(storDiff) > 1e-6) return storDiff;
    return (a.name_en || '').localeCompare(b.name_en || '');
  });

  const collapsedBanner = document.getElementById('damCardsCollapsedBanner');
  const collapsedText = document.getElementById('damCardsCollapsedText');
  const footerBar = document.getElementById('damCardsFooterBar');
  const footerStatus = document.getElementById('damCardsFooterStatus');
  const expandAllBtn = document.getElementById('damCardsExpandAllBtn');

  if (totalCount === 0) {
    if (collapsedBanner) collapsedBanner.style.display = 'none';
    if (footerBar) footerBar.style.display = 'none';
    container.style.display = '';
    container.innerHTML = `<div style="grid-column: 1/-1; padding: 40px; text-align: center; color: var(--text-muted);">${isMarathi() ? 'या विभागासाठी कोणतीही धरणे आढळली नाहीत.' : 'No reservoirs found for this region.'}</div>`;
    return;
  }

  if (state.currentCardsViewMode === 'collapsed') {
    container.style.display = 'none';
    container.innerHTML = '';
    if (footerBar) footerBar.style.display = 'none';
    if (collapsedBanner) {
      collapsedBanner.style.display = 'flex';
      if (collapsedText) {
        const regionLabel = regionName === 'ALL' ? (isMarathi() ? 'संपूर्ण महाराष्ट्र' : 'All Maharashtra') : trDiv(regionName);
        collapsedText.innerText = isMarathi()
          ? `${regionLabel} मधील ${totalCount} धरणे लपवली आहेत.`
          : `${totalCount} reservoirs in ${regionLabel} collapsed.`;
      }
    }
    return;
  }

  if (collapsedBanner) collapsedBanner.style.display = 'none';
  container.style.display = '';
  const visibleDams = state.currentCardsViewMode === 'minimum' ? dams.slice(0, state.CARDS_MINIMUM_LIMIT) : dams;

  if (footerBar) {
    footerBar.style.display = 'flex';
    if (footerStatus) {
      footerStatus.innerText = isMarathi()
        ? `${totalCount} पैकी ${visibleDams.length} धरणे दाखवत आहे`
        : `Showing ${visibleDams.length} of ${totalCount} reservoirs`;
    }
    if (expandAllBtn) {
      if (state.currentCardsViewMode === 'minimum' && totalCount > state.CARDS_MINIMUM_LIMIT) {
        expandAllBtn.style.display = '';
        expandAllBtn.innerText = isMarathi() ? `सर्व ${totalCount} धरणे दाखवा` : `Show All ${totalCount} Reservoirs`;
      } else {
        expandAllBtn.style.display = 'none';
      }
    }
  }

  let html = '';
  visibleDams.forEach(dam => {
    const pct = Number(dam.pct) || 0;
    const liveMCM = Number(dam.live_mcm) || 0;
    const designMCM = Number(dam.design_live_mcm) || 0;
    const lastYearPct = Number(dam.last_year_pct) || 0;
    const remainingMCM = Math.max(0, designMCM - liveMCM);
    const status = getStatusDetails(pct);

    const yoyDiff = pct - lastYearPct;
    let yoyClass = 'yoy-neutral';
    let yoyText = isMarathi() ? `मागील वर्षी ${lastYearPct.toFixed(1)}%` : `${lastYearPct.toFixed(1)}% Last Year`;
    if (lastYearPct > 0) {
      if (yoyDiff > 0) { yoyClass = 'yoy-up'; yoyText = isMarathi() ? `↑ +${yoyDiff.toFixed(1)} गुण` : `↑ +${yoyDiff.toFixed(1)} points YoY`; }
      else if (yoyDiff < 0) { yoyClass = 'yoy-down'; yoyText = isMarathi() ? `↓ ${yoyDiff.toFixed(1)} गुण` : `↓ ${yoyDiff.toFixed(1)} points YoY`; }
      else { yoyText = isMarathi() ? `= मागील वर्षाएवढाच` : `= Same as Last Year`; }
    }

    const displayTitle = getDisplayDamName(dam);
    const mrTitle = !isMarathi() && dam.name_mr && dam.name_mr !== dam.name_en ? `<span class="dam-title-mr">${escapeHtml(dam.name_mr)}</span>` : '';
    const cardTooltip = isMarathi() ? 'सविस्तर माहिती पाहण्यासाठी क्लिक करा' : 'Click to open dedicated reservoir page';

    html += `
      <div class="reservoir-card" onclick="openDamPage('${escapeHtml(dam.slug)}')" title="${cardTooltip}">
        <div class="card-top">
          <div class="dam-title-group">
            <h3>${escapeHtml(displayTitle)}</h3>
            ${mrTitle}
          </div>
          <div class="card-badges">
            <span class="badge-tag">${escapeHtml(trDist(dam.district))}</span>
          </div>
        </div>
        <div class="card-storage-stat">
          <span class="card-pct ${status.textClass}">${pct.toFixed(1)}% <span class="status-word-badge ${status.textClass}">${escapeHtml(status.label)}</span></span>
          <span class="card-yoy-tag ${yoyClass}">${escapeHtml(yoyText)}</span>
        </div>
        <div class="card-progress-bar">
          <div class="card-progress-fill ${status.textClass}" style="width: ${Math.min(100, pct)}%;"></div>
        </div>
        <div class="card-details-grid">
          <div class="detail-cell">
            <span class="cell-label">${isMarathi() ? 'उपयुक्त साठा' : 'Live Storage'}</span>
            <span class="cell-val">${escapeHtml(formatVolumeNumber(liveMCM))}</span>
            <span class="cell-sub">${escapeHtml(formatVolumeAlts(liveMCM))}</span>
          </div>
          <div class="detail-cell">
            <span class="cell-label">${isMarathi() ? 'उपयुक्त क्षमता' : 'Useful Capacity'}</span>
            <span class="cell-val">${escapeHtml(formatVolumeNumber(designMCM))}</span>
            <span class="cell-sub">${isMarathi() ? `${escapeHtml(formatVolumeNumber(remainingMCM))} शिल्लक` : `${escapeHtml(formatVolumeNumber(remainingMCM))} to fill`}</span>
          </div>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;
}

/* ----------------------------------------------------------------------------
   CITY CLUSTERS & MOVERS / ALERTS
   ---------------------------------------------------------------------------- */
function renderClusters() {
  const grid = document.getElementById('clustersGrid');
  if (!grid || !state.analyticsData || !state.analyticsData.clusters) return;

  const ptsWord = tr('pointsWord');
  grid.innerHTML = state.analyticsData.clusters.map(c => {
    const status = getStatusDetails(c.pct);
    const deltaHtml = c.delta_7d_pp != null
      ? `<span class="cluster-delta ${c.delta_7d_pp >= 0 ? 'pos' : 'neg'}">${c.delta_7d_pp >= 0 ? '↑ +' : '↓ '}${c.delta_7d_pp.toFixed(2)} ${ptsWord} (${isMarathi() ? '७ दिवस' : '7D'})</span>`
      : `<span class="cluster-delta">${isMarathi() ? '७ दिवस उपलब्ध नाही' : '7D N/A'}</span>`;
    const membersHtml = (c.dams || []).map(m => {
      const liveDam = state.latestSnapshot?.dams?.[m.slug];
      const mName = liveDam ? getDisplayDamName(liveDam) : m.name;
      return `<button type="button" class="cluster-chip" onclick="event.stopPropagation(); openDamPage('${escapeHtml(m.slug)}')">${escapeHtml(mName)} <strong>${Number(m.pct).toFixed(0)}%</strong></button>`;
    }).join('');

    const cInfo = trCluster(c);

    return `
      <div class="cluster-card" onclick="openClusterComparison(${JSON.stringify(c.slugs).replace(/"/g, '&quot;')})" title="${isMarathi() ? 'या समूहातील धरणांची तुलना करण्यासाठी क्लिक करा' : 'Click to compare dams in this supply cluster'}">
        <div class="cluster-head">
          <div>
            <h4 class="cluster-name">${escapeHtml(cInfo.name)}</h4>
            <span class="cluster-sub">${escapeHtml(cInfo.subtitle)}</span>
          </div>
          <span class="cluster-pct" style="color:${status.color}">${Number(c.pct).toFixed(1)}% <span class="status-word-badge ${status.textClass}">${escapeHtml(status.label)}</span></span>
        </div>
        <div class="card-progress-bar" style="margin:8px 0;">
          <div class="card-progress-fill ${status.textClass}" style="width:${Math.min(100, c.pct)}%"></div>
        </div>
        <div class="cluster-meta-row">
          <span><strong>${escapeHtml(formatVolumeNumber(c.live_mcm))}</strong> / ${escapeHtml(formatVolumeNumber(c.design_live_mcm))}</span>
          ${deltaHtml}
        </div>
        <div class="cluster-members">${membersHtml}</div>
      </div>
    `;
  }).join('');
}

function openClusterComparison(slugs) {
  state.compareSlugs = (slugs || []).slice(0, 4);
  updateCompareBadge();
  openCompareModal();
}

function setMoversWindow(win, btn) {
  state.activeMoversWindow = win;
  document.querySelectorAll('.movers-win-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderAlertsAndMovers();
}

function renderAlertsAndMovers() {
  if (!state.analyticsData) return;
  const spillBtn = document.getElementById('spillWatchCount');
  const scarcBtn = document.getElementById('scarcityWatchCount');
  const spillN = (state.analyticsData.spill_watch || []).length;
  const scarcN = (state.analyticsData.scarcity_watch || []).length;
  if (spillBtn) spillBtn.innerText = isMarathi() ? `${spillN} धरणे ≥95%` : `${spillN} Dams ≥95%`;
  if (scarcBtn) scarcBtn.innerText = isMarathi() ? `${scarcN} धरणे ≤20%` : `${scarcN} Dams ≤20%`;

  const bucket = state.activeMoversWindow === '7d' ? state.analyticsData.movers_7d : state.analyticsData.movers_24h;
  const gainEl = document.getElementById('moversGainersList');
  const loseEl = document.getElementById('moversLosersList');

  const ptsWord = tr('pointsWord');
  const renderList = (items, isGain) => {
    if (!items || !items.length) return `<span class="mover-empty">${isMarathi() ? 'लक्षणीय बदल नोंदवला नाही' : 'No significant changes recorded'}</span>`;
    return items.map(m => {
      const sign = m.delta_pp >= 0 ? '+' : '';
      const liveDam = state.latestSnapshot?.dams?.[m.slug];
      const mName = liveDam ? getDisplayDamName(liveDam) : m.name;
      return `
        <button type="button" class="mover-pill ${isGain ? 'gain' : 'drop'}" onclick="openDamPage('${escapeHtml(m.slug)}')">
          <span class="mover-name">${escapeHtml(mName)}</span>
          <span class="mover-val">${sign}${Number(m.delta_pp).toFixed(2)} ${ptsWord} (${Number(m.pct).toFixed(1)}%)</span>
        </button>
      `;
    }).join('');
  };

  if (gainEl) gainEl.innerHTML = renderList(bucket?.gainers, true);
  if (loseEl) loseEl.innerHTML = renderList(bucket?.losers, false);
}

/* ----------------------------------------------------------------------------
   LANGUAGE TOGGLE & DATE SYNC & URL PARAMS
   ---------------------------------------------------------------------------- */
function applyLanguageUI() {
  applyStaticI18n();
  applySidebarCollapseUI();
  updateDamBackLabel();
  if (_mapModule) _mapModule.syncMapLanguageLabels();
  const shareBtn = document.getElementById('shareViewBtn');
  if (shareBtn) {
    const lbl = shareBtn.querySelector('.sidebar-item-label');
    if (lbl) lbl.innerText = tr('shareViewBtn');
  }
}

function toggleLanguage() {
  closeMobileNavMenu();
  setCurrentLang(currentLang === 'en' ? 'mr' : 'en');
  applyLanguageUI();

  updateHeaderDateLabels();
  updateAboutMetaStats();
  updateRegionTitles(state.currentActiveRegion);
  populateDropdowns();
  updateHeroAnalytics(state.currentActiveRegion);
  renderRegionAggregateChart(state.currentRegionTrendDays);
  renderVolumeChart();
  renderDamCards(state.currentActiveRegion);
  renderTable();
  renderClusters();
  renderAlertsAndMovers();
  renderCityWaterSection();
  if (_mapModule) _mapModule.refreshMaharashtraMap();

  if (state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
    renderDamDetailPage(state.latestSnapshot.dams[state.currentDamSlug], getMapModule);
  }
  const cmpModal = document.getElementById('compareModal');
  if (cmpModal && cmpModal.style.display === 'flex') {
    populateCompareSelect();
    renderCompareView();
  }
}

function openDateSyncPicker() {
  const picker = document.getElementById('syncDatePicker');
  if (!picker) return;
  if (typeof picker.showPicker === 'function') {
    try { picker.showPicker(); return; } catch (e) {}
  }
  picker.style.pointerEvents = 'auto';
  picker.focus();
  picker.click();
  setTimeout(() => { picker.style.pointerEvents = 'none'; }, 100);
}

async function onDateSyncSelected(isoDate) {
  if (!isoDate) return;
  state.currentSyncedDate = isoDate;
  const resetBtn = document.getElementById('resetDateSyncBtn');
  if (resetBtn) resetBtn.style.display = 'inline-flex';
  updateHeaderDateLabels();

  const allDams = getDamList();
  const updatedDams = {};
  await Promise.all(allDams.map(async dam => {
    const history = await loadDamHistory(dam.slug);
    const point = (history || []).find(pt => (pt.d || pt.date) === isoDate);
    updatedDams[dam.slug] = point
      ? { ...dam, live_mcm: point.m !== undefined ? point.m : point.mcm, pct: point.p !== undefined ? point.p : point.pct, date: isoDate }
      : dam;
  }));

  state.latestSnapshot = { ...state.latestSnapshot, batch_date: isoDate, dams: updatedDams };
  updateHeaderDateLabels();

  updateHeroAnalytics(state.currentActiveRegion);
  renderDamCards(state.currentActiveRegion);
  renderCityWaterSection();
  filterTable();
  if (_mapModule) _mapModule.refreshMaharashtraMap();
  if (state.currentDamSlug && state.latestSnapshot.dams[state.currentDamSlug]) {
    renderDamDetailPage(state.latestSnapshot.dams[state.currentDamSlug], getMapModule);
  }
}

function resetDateSync() {
  state.currentSyncedDate = null;
  state.latestSnapshot = JSON.parse(JSON.stringify(state.originalLatestSnapshot));

  const resetBtn = document.getElementById('resetDateSyncBtn');
  if (resetBtn) resetBtn.style.display = 'none';
  updateHeaderDateLabels();

  const picker = document.getElementById('syncDatePicker');
  if (picker && state.latestSnapshot.batch_date) picker.value = state.latestSnapshot.batch_date;

  updateHeroAnalytics(state.currentActiveRegion);
  renderDamCards(state.currentActiveRegion);
  renderCityWaterSection();
  filterTable();
  if (_mapModule) _mapModule.refreshMaharashtraMap();
  if (state.currentDamSlug && state.latestSnapshot.dams[state.currentDamSlug]) {
    renderDamDetailPage(state.latestSnapshot.dams[state.currentDamSlug], getMapModule);
  }
}

async function applyUrlQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const region = params.get('region');
  const dist = params.get('district');
  const macro = params.get('basin');
  const dt = params.get('date');
  const mapMode = params.get('map');
  const cmp = params.get('compare');
  const city = params.get('city');
  const june = params.get('june');

  if (city) {
    setSelectedCity(city);
    switchHomeTab('my-water', false);
  }
  if (region) selectRegionTab(region);
  if (macro) { const el = document.getElementById('macroBasinFilter'); if (el) el.value = macro; }
  if (dist) { const el = document.getElementById('districtSelectFilter'); if (el) el.value = dist; }
  if (dt) await onDateSyncSelected(dt);
  if (june === '1') {
    switchHomeTab('map', false);
    const jBtn = document.getElementById('regionJuneHistoryBtn');
    toggleRegionJuneHistory(jBtn);
  }
  if (mapMode && ['pins', 'gradient', 'choropleth'].includes(mapMode)) {
    switchHomeTab('map', false);
    const m = await getMapModule();
    await m.initMaharashtraMap();
    const btn = document.getElementById(mapMode === 'gradient' ? 'mapModeGradientBtn' : (mapMode === 'choropleth' ? 'mapModeChoroplethBtn' : 'mapModePinsBtn'));
    await m.setMaharashtraMapMode(mapMode, btn);
  }
  if (macro || dist) {
    filterTable(() => {
      updateRegistryTriggerSummary();
      if (_mapModule) _mapModule.refreshMaharashtraMap();
    });
    setDamsViewMode('table');
    switchHomeTab('dams', false);
  }
  if (params.get('registry') === '1') {
    const regtab = params.get('regtab') || 'table';
    if (regtab === 'table') {
      setDamsViewMode('table');
      switchHomeTab('dams', false);
    } else {
      switchHomeTab('more', false);
      await openMorePanel(regtab, false);
    }
  }
  if (cmp) {
    state.compareSlugs = cmp.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4);
    updateCompareBadge();
    openCompareModal();
  }
}

function copyShareableDashboardUrl() {
  const params = new URLSearchParams();
  params.set('region', state.currentActiveRegion || 'ALL');
  const macro = document.getElementById('macroBasinFilter')?.value;
  if (macro && macro !== 'ALL') params.set('basin', macro);
  const dist = document.getElementById('districtSelectFilter')?.value;
  if (dist && dist !== 'ALL') params.set('district', dist);
  if (state.currentSyncedDate) params.set('date', state.currentSyncedDate);
  if (_mapModule) {
    const mode = _mapModule.getCurrentMapMode();
    if (mode !== 'pins') params.set('map', mode);
  }
  const url = `${window.location.origin}${window.location.pathname}?${params.toString()}${window.location.hash}`;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
  const btn = document.getElementById('shareViewBtn');
  if (btn) {
    const lbl = btn.querySelector('.sidebar-item-label');
    if (lbl) {
      lbl.innerText = isMarathi() ? 'लिंक कॉपी झाली!' : 'Link Copied!';
      setTimeout(() => { lbl.innerText = tr('shareViewBtn'); }, 1600);
    }
  }
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ----------------------------------------------------------------------------
   EXPOSE GLOBAL HANDLERS FOR INLINE HTML EVENTS
   ---------------------------------------------------------------------------- */
Object.assign(window, {
  toggleTheme,
  toggleLanguage,
  toggleMobileNavMenu,
  setActiveUnit,
  retryChartRender,
  retryMapRender,
  navigateToOverview,
  switchHomeTab,
  switchDamTab,
  setDamsViewMode,
  openMorePanel,
  toggleSidebarCollapse,
  openExplorePage,
  openRegistryModal,
  closeRegistryModal,
  switchRegistryModalTab,
  clearRegistryFilters,
  openDamPage,
  openAboutPage,
  filterByBreadcrumbDistrict,
  selectRegionTab,
  setRegionTrendDays,
  toggleRegionSeasonalOverlay,
  toggleRegionCompareDivisions,
  toggleRegionJuneHistory,
  setDamDetailChartDays,
  toggleDamSeasonalOverlay,
  toggleDamJuneHistory,
  setSelectedCity,
  copyCityShareText,
  setCardsSort,
  setCardsViewMode,
  filterTable: () => filterTable(() => {
    updateRegistryTriggerSummary();
    if (_mapModule) _mapModule.refreshMaharashtraMap();
  }),
  changePage,
  exportTableToCSV,
  exportTableToJSON,
  openQuickSearchModal: () => { closeMobileNavMenu(); openQuickSearchModal(); },
  closeQuickSearchModal,
  closeQuickSearchOnBackdrop,
  onQuickSearchInput,
  setQuickSearchHover,
  selectQuickSearchResult,
  onQuickSearchKeydown,
  openCompareModal: () => { closeMobileNavMenu(); openCompareModal(); },
  closeCompareModal,
  onCompareAddSelected,
  removeCompareDam,
  copyCompareShareUrl,
  toggleCompareDam,
  openDataApiModal: () => { closeMobileNavMenu(); openDataApiModal(); },
  closeDataApiModal,
  openClusterComparison,
  setMoversWindow,
  applyThresholdQuickFilter: (mode) => {
    setDamsViewMode('table');
    switchHomeTab('dams');
    applyThresholdQuickFilter(mode);
    updateRegistryTriggerSummary();
  },
  openDateSyncPicker,
  onDateSyncSelected,
  resetDateSync,
  copyShareableDashboardUrl: () => { closeMobileNavMenu(); copyShareableDashboardUrl(); },
  scrollToTop,
  setMaharashtraMapMode: (mode, btn) => getMapModule().then(m => m.setMaharashtraMapMode(mode, btn)),
  toggleGradientInvert: () => getMapModule().then(m => m.toggleGradientInvert()),
  setDatasetScope: (scope, btn) => getMapModule().then(m => m.setDatasetScope(scope, btn)),
  toggleMonsoonAnimation: () => getMapModule().then(m => m.toggleMonsoonAnimation()),
  setDamDetailMapZoom: (mode, btn) => getMapModule().then(m => m.setDamDetailMapZoom(mode, btn)),
  copyDamCoords: () => getMapModule().then(m => m.copyDamCoords()),
});

window.addEventListener('scroll', () => {
  const topBtn = document.getElementById('scrollToTopBtn');
  if (topBtn) topBtn.classList.toggle('visible', window.scrollY > 300);
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault();
    const modal = document.getElementById('quickSearchModal');
    if (modal && modal.style.display === 'flex') closeQuickSearchModal();
    else openQuickSearchModal();
    return;
  }
  if (e.key === 'Escape') {
    closeQuickSearchModal();
    closeRegistryModal();
    closeCompareModal();
    closeDataApiModal();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  applyStaticI18n();
  initDashboard();
  window.addEventListener('hashchange', handleHashRouting);
});
