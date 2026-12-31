/**
 * Shared Dashboard State & Data Loaders
 */

import { isMarathi, tr } from './i18n.js';

export const DAM_COLORS = [
  '#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
  '#06b6d4', '#f97316', '#6366f1', '#14b8a6', '#ec4899'
];

export const SLUG_ALIASES = {
  'tillari-kokan-sindhudurg': 'tillari',
  'ujani': 'bhima-ujjani',
  'siddheshwar': 'siddeshwar',
  'dhalegaon-hlb': 'dhalegaon-h-l-b',
  'dhanegaon-hlb': 'dhanegaon-high-level',
  'dongargaon-hlb': 'dongargaon-h-l-b',
  'ghod-chinchani': 'ghod',
  'jayakwadi-paithan': 'jayakwadi',
  'kawdas-weir': 'kawdas-p-u-weir',
  'mulshi-tata': 'mulshi',
  'pujaritola': 'pujaritola-p-u-weir',
  'walwhan-tata': 'walwan-tata',
};

export const MH_BOUNDS = [[15.55, 72.55], [22.15, 80.98]];

export const state = {
  latestSnapshot: null,
  originalLatestSnapshot: null,
  currentSyncedDate: null,
  filteredRecords: [],
  currentPage: 1,
  pageSize: 20,
  currentActiveRegion: 'ALL',
  currentDamSlug: null,
  historyCache: {},
  calculatedCache: {},
  regionTrendsCache: null,
  regionCalculatedCache: null,
  analyticsData: null,
  geoJsonData: null,
  allDamsSnapshot: null,
  isAllDamsScope: false,
  compareSlugs: [],
  cachedMeta: null,
  currentRegionTrendDays: 30,
  currentDamDetailChartDays: 30,
  regionSeasonalMode: false,
  regionCompareDivsMode: false,
  seasonalDamMode: false,
  yoyRenderToken: 0,
  activeMoversWindow: '24h',
  currentCardsSortBy: 'storage',
  currentCardsSortDir: 'desc',
  currentCardsViewMode: 'collapsed',
  CARDS_MINIMUM_LIMIT: 12,
  activeUnit: (typeof localStorage !== 'undefined' && ['TMC', 'MCM', 'ML'].includes(localStorage.getItem('dam_unit')))
    ? localStorage.getItem('dam_unit')
    : 'TMC',
  highlightedCompareIdx: null,
  selectedCityId: (typeof localStorage !== 'undefined' && localStorage.getItem('selected_city_id')) || 'pune',
  selectedDistrictByDiv: (() => {
    try {
      return typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('selected_district_by_div') || '{}') : {};
    } catch (e) {
      return {};
    }
  })(),
  activeRegistryTab: 'table',
  activeHomeTab: 'overview',
  activeDamTab: 'summary',
  damsViewMode: 'table',
  activeMoreSubtab: 'overview',
  sidebarCollapsed: (typeof localStorage !== 'undefined' && localStorage.getItem('sidebar_collapsed') === '1'),
  regionJuneHistoryMode: false,
  damJuneHistoryMode: false,
};

export function setActiveUnitState(unit) {
  state.activeUnit = ['TMC', 'MCM', 'ML'].includes(unit) ? unit : 'TMC';
  if (typeof localStorage !== 'undefined') localStorage.setItem('dam_unit', state.activeUnit);
}

export function formatVolumeNumber(mcm, unit = state.activeUnit) {
  const val = Number(mcm) || 0;
  if (unit === 'TMC') {
    const tmc = val * 0.035315;
    return `${tmc.toLocaleString('en-IN', { minimumFractionDigits: tmc >= 100 ? 1 : 2, maximumFractionDigits: tmc >= 100 ? 1 : 2 })} TMC`;
  }
  if (unit === 'ML') {
    return `${Math.round(val * 1000).toLocaleString('en-IN')} ML`;
  }
  return `${val.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MCM`;
}

export function formatVolumeAlts(mcm, primaryUnit = state.activeUnit) {
  const units = ['TMC', 'MCM', 'ML'].filter(u => u !== primaryUnit);
  return units.map(u => formatVolumeNumber(mcm, u)).join(' · ');
}

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function getDamList() {
  if (!state.latestSnapshot || !state.latestSnapshot.dams) return [];
  return Object.values(state.latestSnapshot.dams);
}

export function getRegionDams(regionName) {
  const allDams = getDamList();
  if (regionName === 'ALL') return allDams;
  return allDams.filter(d => d.division === regionName);
}

export function getStatusDetails(pct) {
  const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
  if (pct >= 50) return { key: 'healthy', label: tr('statusHealthy'), color: isDark ? '#34d399' : '#047857', textClass: 'healthy' };
  if (pct >= 25) return { key: 'moderate', label: tr('statusModerate'), color: isDark ? '#fbbf24' : '#b45309', textClass: 'moderate' };
  if (pct >= 10) return { key: 'low', label: tr('statusLow'), color: isDark ? '#fb923c' : '#c2410c', textClass: 'low' };
  return { key: 'critical', label: tr('statusCritical'), color: isDark ? '#f87171' : '#b91c1c', textClass: 'critical' };
}

export function getThemeColors() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  return {
    isDark,
    gridColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
    textColor: isDark ? '#94a3b8' : '#64748b',
    tooltipBg: isDark ? '#1e293b' : '#ffffff',
    tooltipText: isDark ? '#f8fafc' : '#0f172a',
    tooltipBorder: isDark ? '#334155' : '#e2e8f0',
  };
}

export function formatDateDisplay(isoDateStr) {
  if (!isoDateStr) return isMarathi() ? 'ताजा' : 'Latest';
  try {
    const parts = isoDateStr.split('-');
    if (parts.length === 3) {
      const date = new Date(parts[0], parts[1] - 1, parts[2]);
      return date.toLocaleDateString(isMarathi() ? 'mr-IN' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    }
  } catch (e) {}
  return isoDateStr;
}

export async function loadRegionTrends() {
  if (state.regionTrendsCache) return state.regionTrendsCache;
  try {
    const resp = await fetch('data/region_trends.json?v=' + Date.now());
    if (resp.ok) {
      state.regionTrendsCache = await resp.json();
      return state.regionTrendsCache;
    }
  } catch (err) {}
  return null;
}

export async function loadDamHistory(slug) {
  if (state.historyCache[slug]) return state.historyCache[slug];
  try {
    const resp = await fetch(`data/history/${slug}.json?v=` + Date.now());
    if (resp.ok) {
      const data = await resp.json();
      state.historyCache[slug] = data;
      return data;
    }
  } catch (err) {}
  return [];
}

export async function loadDamCalculated(slug) {
  if (state.calculatedCache[slug]) return state.calculatedCache[slug];
  try {
    const resp = await fetch(`data/calculated/${slug}.json?v=` + Date.now());
    if (resp.ok) {
      const data = await resp.json();
      state.calculatedCache[slug] = Array.isArray(data) ? data : [];
      return state.calculatedCache[slug];
    }
  } catch (err) {}
  state.calculatedCache[slug] = [];
  return [];
}

export async function loadRegionCalculated() {
  if (state.regionCalculatedCache) return state.regionCalculatedCache;
  try {
    const resp = await fetch('data/calculated/region_calculated.json?v=' + Date.now());
    if (resp.ok) {
      state.regionCalculatedCache = await resp.json();
      return state.regionCalculatedCache;
    }
  } catch (err) {}
  state.regionCalculatedCache = {};
  return state.regionCalculatedCache;
}

export async function ensureAnalyticsLoaded() {
  if (state.analyticsData) return state.analyticsData;
  try {
    const resp = await fetch('data/analytics.json?v=' + Date.now());
    if (resp.ok) state.analyticsData = await resp.json();
  } catch (e) {}
  return state.analyticsData;
}

export async function ensureGeoJsonLoaded() {
  if (state.geoJsonData) return state.geoJsonData;
  try {
    const resp = await fetch('data/maharashtra_districts.geojson?v=' + Date.now());
    if (resp.ok) state.geoJsonData = await resp.json();
  } catch (e) {}
  return state.geoJsonData;
}
