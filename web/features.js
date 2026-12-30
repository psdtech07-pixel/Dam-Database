/**
 * Extended Geospatial, Multi-Year Analytics, Comparison, Bilingual & PWA Features
 * Works alongside web/app.js without altering core dashboard contracts.
 */

let analyticsData = null;
let geoJsonData = null;
let allDamsSnapshot = null;
let isAllDamsScope = false;

let mhMap = null;
let mhTileLayers = [];
let mhMarkersLayer = null;
let mhDistrictLayer = null;
let mhGradientOverlay = null;
let currentMapMode = 'pins'; // 'pins' | 'gradient' | 'choropleth'
let currentGradientInvert = false; // false = Availability (0 red -> 100 blue), true = Scarcity (0 blue -> 100 red)

let damDetailMap = null;
let damDetailMapZoomMode = 'district'; // 'district' | 'state'
let damDetailLayerGroup = null;
let damDetailTileLayers = [];

let compareSlugs = [];
let compareChartInstance = null;
let seasonalOverviewMode = false;
let seasonalDamMode = false;
let monsoonAnimTimer = null;
let activeMoversWindow = '24h';

const MH_BOUNDS = [[15.55, 72.55], [22.15, 80.98]]; // [south, west], [north, east]

/* ----------------------------------------------------------------------------
   INITIALIZATION HOOKS
   ---------------------------------------------------------------------------- */
async function initExtendedFeatures() {
  applyLanguageUI();
  registerPWA();

  try {
    const [anRes, geoRes] = await Promise.all([
      fetch('data/analytics.json?v=' + Date.now()).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch('data/maharashtra_districts.geojson?v=' + Date.now()).then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    analyticsData = anRes;
    geoJsonData = geoRes;
  } catch (e) {}

  renderClusters();
  renderAlertsAndMovers();
  initMaharashtraMap();
  applyUrlQueryParams();
}

function registerPWA() {
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

/* ----------------------------------------------------------------------------
   BILINGUAL TOGGLE (EN | मराठी) — RE-RENDERS FULL WEBSITE CLEANLY
   ---------------------------------------------------------------------------- */
function toggleLanguage() {
  currentLang = currentLang === 'en' ? 'mr' : 'en';
  localStorage.setItem('lang', currentLang);
  applyLanguageUI();

  if (typeof updateHeaderDateLabels === 'function') updateHeaderDateLabels();
  if (typeof updateAboutMetaStats === 'function') updateAboutMetaStats();
  if (typeof updateRegionTitles === 'function') updateRegionTitles(currentActiveRegion);
  if (typeof populateDropdowns === 'function') populateDropdowns();
  if (typeof updateHeroAnalytics === 'function') updateHeroAnalytics(currentActiveRegion);
  if (typeof renderRegionAggregateChart === 'function') renderRegionAggregateChart(currentRegionTrendDays);
  if (typeof renderVolumeChart === 'function') renderVolumeChart();
  if (typeof renderDamCards === 'function') renderDamCards(currentActiveRegion);
  if (typeof renderTable === 'function') renderTable();
  if (typeof renderClusters === 'function') renderClusters();
  if (typeof renderAlertsAndMovers === 'function') renderAlertsAndMovers();
  if (typeof refreshMaharashtraMap === 'function') refreshMaharashtraMap();

  if (currentDamSlug && latestSnapshot?.dams?.[currentDamSlug]) {
    if (typeof renderDamDetailPage === 'function') renderDamDetailPage(latestSnapshot.dams[currentDamSlug]);
    else renderDamDetailExtras(latestSnapshot.dams[currentDamSlug]);
  }
  const cmpModal = document.getElementById('compareModal');
  if (cmpModal && cmpModal.style.display === 'flex') {
    populateCompareSelect();
    renderCompareView();
  }
}

function getDisplayDamName(dam) {
  if (isMarathi() && dam && (dam.name_mr || dam.mr)) return dam.name_mr || dam.mr;
  return (dam && (dam.name_en || dam.en)) || '';
}

function applyLanguageUI() {
  if (typeof applyStaticI18n === 'function') applyStaticI18n();
  const invBtn = document.getElementById('gradientInvertBtn');
  if (invBtn) {
    invBtn.innerText = currentGradientInvert
      ? (isMarathi() ? 'स्थिती: पाणीटंचाई ताण' : 'Mode: Scarcity Stress')
      : (isMarathi() ? 'स्थिती: पाणी उपलब्धता' : 'Mode: Water Availability');
  }
  const monBtn = document.getElementById('monsoonAnimBtn');
  if (monBtn && !monsoonAnimTimer) {
    monBtn.innerText = isMarathi() ? '▶ मान्सून भरती पहा' : '▶ Play Monsoon Fill';
  }
  const shareBtn = document.getElementById('shareViewBtn');
  if (shareBtn) shareBtn.innerText = tr('shareViewBtn');
}

/* ----------------------------------------------------------------------------
   CITY WATER SUPPLY CLUSTERS & MOVERS / ALERTS
   ---------------------------------------------------------------------------- */
function renderClusters() {
  const grid = document.getElementById('clustersGrid');
  if (!grid || !analyticsData || !analyticsData.clusters) return;

  grid.innerHTML = analyticsData.clusters.map(c => {
    const status = getStatusDetails(c.pct);
    const deltaHtml = c.delta_7d_pp != null
      ? `<span class="cluster-delta ${c.delta_7d_pp >= 0 ? 'pos' : 'neg'}">${c.delta_7d_pp >= 0 ? '↑ +' : '↓ '}${c.delta_7d_pp.toFixed(2)} pp (${isMarathi() ? '७ दिवस' : '7D'})</span>`
      : `<span class="cluster-delta">${isMarathi() ? '७ दिवस उपलब्ध नाही' : '7D N/A'}</span>`;
    const membersHtml = (c.dams || []).map(m => {
      const liveDam = latestSnapshot?.dams?.[m.slug];
      const mName = liveDam ? getDisplayDamName(liveDam) : m.name;
      return `<button type="button" class="cluster-chip" onclick="event.stopPropagation(); openDamPage('${escapeHtml(m.slug)}')">${escapeHtml(mName)} <strong>${Number(m.pct).toFixed(0)}%</strong></button>`;
    }).join('');

    return `
      <div class="cluster-card" onclick="openClusterComparison(${JSON.stringify(c.slugs).replace(/"/g, '&quot;')})" title="Click to compare dams in this supply cluster">
        <div class="cluster-head">
          <div>
            <h4 class="cluster-name">${escapeHtml(c.name)}</h4>
            <span class="cluster-sub">${escapeHtml(c.subtitle)}</span>
          </div>
          <span class="cluster-pct" style="color:${status.color}">${Number(c.pct).toFixed(1)}%</span>
        </div>
        <div class="card-progress-bar" style="margin:8px 0;">
          <div class="card-progress-fill ${status.textClass}" style="width:${Math.min(100, c.pct)}%"></div>
        </div>
        <div class="cluster-meta-row">
          <span><strong>${Number(c.live_mcm).toLocaleString('en-IN', {maximumFractionDigits:1})}</strong> / ${Number(c.design_live_mcm).toLocaleString('en-IN', {maximumFractionDigits:1})} MCM</span>
          ${deltaHtml}
        </div>
        <div class="cluster-members">${membersHtml}</div>
      </div>
    `;
  }).join('');
}

function openClusterComparison(slugs) {
  compareSlugs = (slugs || []).slice(0, 4);
  updateCompareBadge();
  openCompareModal();
}

function setMoversWindow(win, btn) {
  activeMoversWindow = win;
  document.querySelectorAll('.movers-win-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderAlertsAndMovers();
}

function renderAlertsAndMovers() {
  if (!analyticsData) return;
  const spillBtn = document.getElementById('spillWatchCount');
  const scarcBtn = document.getElementById('scarcityWatchCount');
  const spillN = (analyticsData.spill_watch || []).length;
  const scarcN = (analyticsData.scarcity_watch || []).length;
  if (spillBtn) spillBtn.innerText = isMarathi() ? `${spillN} धरणे ≥95%` : `${spillN} Dams ≥95%`;
  if (scarcBtn) scarcBtn.innerText = isMarathi() ? `${scarcN} धरणे ≤20%` : `${scarcN} Dams ≤20%`;

  const bucket = activeMoversWindow === '7d' ? analyticsData.movers_7d : analyticsData.movers_24h;
  const gainEl = document.getElementById('moversGainersList');
  const loseEl = document.getElementById('moversLosersList');

  const renderList = (items, isGain) => {
    if (!items || !items.length) return `<span class="mover-empty">${isMarathi() ? 'लक्षणीय बदल नोंदवला नाही' : 'No significant changes recorded'}</span>`;
    return items.map(m => {
      const sign = m.delta_pp >= 0 ? '+' : '';
      const liveDam = latestSnapshot?.dams?.[m.slug];
      const mName = liveDam ? getDisplayDamName(liveDam) : m.name;
      return `
        <button type="button" class="mover-pill ${isGain ? 'gain' : 'drop'}" onclick="openDamPage('${escapeHtml(m.slug)}')">
          <span class="mover-name">${escapeHtml(mName)}</span>
          <span class="mover-val">${sign}${Number(m.delta_pp).toFixed(2)} pp (${Number(m.pct).toFixed(1)}%)</span>
        </button>
      `;
    }).join('');
  };

  if (gainEl) gainEl.innerHTML = renderList(bucket?.gainers, true);
  if (loseEl) loseEl.innerHTML = renderList(bucket?.losers, false);
}

function applyThresholdQuickFilter(mode) {
  const sel = document.getElementById('statusSelectFilter');
  if (sel) {
    sel.value = mode === 'spill' ? 'HEALTHY' : 'LOW';
  }
  const allDams = getDamList();
  filteredRecords = allDams.filter(d => mode === 'spill' ? Number(d.pct) >= 95 : Number(d.pct) <= 20);
  filteredRecords.sort((a, b) => mode === 'spill' ? b.pct - a.pct : a.pct - b.pct);
  currentPage = 1;
  renderTable();
  document.querySelector('.table-panel')?.scrollIntoView({ behavior: 'smooth' });
}

/* ----------------------------------------------------------------------------
   INTERACTIVE MAHARASHTRA MAP + WATER GRADIENT HEATMAP + CHOROPLETH
   ---------------------------------------------------------------------------- */
function getGradientColor(pct, invert = false) {
  const v = Math.max(0, Math.min(100, invert ? (100 - pct) : pct));
  // 0%: crimson (#dc2626) -> 25%: amber (#f59e0b) -> 50%: emerald (#10b981) -> 75%: cyan (#06b6d4) -> 100%: deep blue (#1d4ed8)
  const stops = [
    [0,   [220, 38, 38]],
    [25,  [245, 158, 11]],
    [50,  [16, 185, 129]],
    [75,  [6, 182, 212]],
    [100, [29, 78, 216]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i];
    const [p1, c1] = stops[i + 1];
    if (v >= p0 && v <= p1) {
      const f = (v - p0) / (p1 - p0);
      return [
        Math.round(c0[0] + f * (c1[0] - c0[0])),
        Math.round(c0[1] + f * (c1[1] - c0[1])),
        Math.round(c0[2] + f * (c1[2] - c0[2])),
      ];
    }
  }
  return stops[4][1];
}

function getActiveMapDams() {
  if (isAllDamsScope && allDamsSnapshot && Array.isArray(allDamsSnapshot.dams)) {
    const region = currentActiveRegion;
    const basinF = document.getElementById('basinSelectFilter')?.value || 'ALL';
    const distF = document.getElementById('districtSelectFilter')?.value || 'ALL';
    return allDamsSnapshot.dams
      .filter(d => d.lat != null && d.lng != null && d.pct != null)
      .filter(d => region === 'ALL' || d.div === region)
      .filter(d => distF === 'ALL' || d.dist === distF)
      .map(d => ({
        slug: d.slug,
        id: d.id,
        name_en: d.en,
        name_mr: d.mr,
        district: d.dist,
        division: d.div,
        taluka: d.tal,
        type: d.type,
        date: d.date,
        live_mcm: Number(d.live) || 0,
        design_live_mcm: Number(d.des_live) || 0,
        pct: Number(d.pct) || 0,
        rainfall_mm: d.rain,
        lat: Number(d.lat),
        lng: Number(d.lng),
        source_type: 'api',
        is_all_scope: true,
      }));
  }

  let dams = typeof getRegionDams === 'function' ? getRegionDams(currentActiveRegion) : getDamList();
  const macroF = document.getElementById('macroBasinFilter')?.value || 'ALL';
  const distF = document.getElementById('districtSelectFilter')?.value || 'ALL';
  const statusF = document.getElementById('statusSelectFilter')?.value || 'ALL';

  return dams.filter(d => {
    if (d.lat == null || d.lng == null) return false;
    if (macroF !== 'ALL' && d.macro_basin !== macroF) return false;
    if (distF !== 'ALL' && d.district !== distF) return false;
    const pct = Number(d.pct) || 0;
    if (statusF === 'HEALTHY' && pct < 50) return false;
    if (statusF === 'MODERATE' && (pct < 25 || pct >= 50)) return false;
    if (statusF === 'LOW' && (pct < 10 || pct >= 25)) return false;
    if (statusF === 'CRITICAL' && pct >= 10) return false;
    return true;
  });
}

function initMaharashtraMap() {
  const container = document.getElementById('maharashtraMap');
  if (!container || typeof L === 'undefined') return;

  mhMap = L.map(container, {
    center: [19.35, 76.65],
    zoom: 7,
    minZoom: 6,
    maxZoom: 13,
    scrollWheelZoom: false,
  });

  updateMapTiles(mhMap, 'main');
  mhMarkersLayer = L.layerGroup().addTo(mhMap);
  refreshMaharashtraMap();
}

function updateMapTiles(mapObj, which) {
  if (!mapObj || typeof L === 'undefined') return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  // Key-free Esri Gray Canvas + Reference labels (replaces Carto basemaps requiring API keys)
  const baseUrl = isDark
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
    : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  const refUrl = isDark
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
    : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

  const baseLayer = L.tileLayer(baseUrl, {
    attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap contributors',
    maxZoom: 16,
  });
  const refLayer = L.tileLayer(refUrl, {
    maxZoom: 16,
    opacity: 0.78,
  });

  if (which === 'main') {
    mhTileLayers.forEach(l => mhMap.removeLayer(l));
    mhTileLayers = [baseLayer.addTo(mhMap), refLayer.addTo(mhMap)];
  } else {
    damDetailTileLayers.forEach(l => damDetailMap.removeLayer(l));
    damDetailTileLayers = [baseLayer.addTo(damDetailMap), refLayer.addTo(damDetailMap)];
  }
}

function setMaharashtraMapMode(mode, btn) {
  currentMapMode = mode;
  document.querySelectorAll('.map-mode-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const gradCtrl = document.getElementById('gradientControlsWrap');
  if (gradCtrl) gradCtrl.style.display = mode === 'gradient' ? 'flex' : 'none';
  refreshMaharashtraMap();
}

function toggleGradientInvert() {
  currentGradientInvert = !currentGradientInvert;
  const btn = document.getElementById('gradientInvertBtn');
  if (btn) {
    btn.innerText = currentGradientInvert
      ? (isMarathi() ? 'स्थिती: पाणीटंचाई ताण' : 'Mode: Scarcity Stress')
      : (isMarathi() ? 'स्थिती: पाणी उपलब्धता' : 'Mode: Water Availability');
  }
  refreshMaharashtraMap();
}

async function setDatasetScope(scope, btn) {
  isAllDamsScope = scope === 'all';
  document.querySelectorAll('.scope-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');

  if (isAllDamsScope && !allDamsSnapshot) {
    const statusEl = document.getElementById('mhMapStatsText');
    if (statusEl) statusEl.innerText = 'Loading 3,081 statewide reservoirs...';
    try {
      const resp = await fetch('data/all_dams_latest.json?v=' + Date.now());
      if (resp.ok) allDamsSnapshot = await resp.json();
    } catch (e) {}
  }

  refreshMaharashtraMap();
  filterTable();
}

function refreshMaharashtraMap() {
  if (!mhMap || typeof L === 'undefined') return;

  if (mhMarkersLayer) mhMarkersLayer.clearLayers();
  if (mhDistrictLayer) { mhMap.removeLayer(mhDistrictLayer); mhDistrictLayer = null; }
  if (mhGradientOverlay) { mhMap.removeLayer(mhGradientOverlay); mhGradientOverlay = null; }

  const dams = getActiveMapDams();
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const strokeColor = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(71, 85, 105, 0.35)';

  const statsEl = document.getElementById('mhMapStatsText');
  if (statsEl) {
    const avg = dams.length
      ? (dams.reduce((s, d) => s + Number(d.pct || 0), 0) / dams.length).toFixed(1)
      : '0.0';
    statsEl.innerText = isMarathi()
      ? `${dams.length.toLocaleString()} धरणे दाखवत आहे · सरासरी साठा ${avg}% · दिनांक: ${formatDateDisplay(latestSnapshot?.batch_date)}`
      : `Showing ${dams.length.toLocaleString()} reservoirs · Mean fill ${avg}% · Date: ${latestSnapshot?.batch_date || 'Latest'}`;
  }

  // 1. District Polygons: highlight ONLY active division's districts (or all 35 when 'ALL')
  let activeDivisionBounds = null;
  if (geoJsonData) {
    const distAgg = {};
    const allForDist = isAllDamsScope && allDamsSnapshot ? getActiveMapDams() : getDamList();
    allForDist.forEach(d => {
      const dist = d.district;
      if (!dist) return;
      if (!distAgg[dist]) distAgg[dist] = { live: 0, des: 0, cnt: 0, sumPct: 0 };
      distAgg[dist].live += Number(d.live_mcm) || 0;
      distAgg[dist].des += Number(d.design_live_mcm) || 0;
      distAgg[dist].sumPct += Number(d.pct) || 0;
      distAgg[dist].cnt += 1;
    });

    const isDivFiltered = currentActiveRegion && currentActiveRegion !== 'ALL';
    activeDivisionBounds = L.latLngBounds([]);

    mhDistrictLayer = L.geoJSON(geoJsonData, {
      style: (feat) => {
        const dname = feat.properties?.district;
        const fdiv = feat.properties?.division || '';
        const inActiveDiv = !isDivFiltered || fdiv === currentActiveRegion;

        if (!inActiveDiv) {
          return {
            color: strokeColor,
            weight: 0.6,
            opacity: 0.16,
            fillColor: isDark ? '#0f172a' : '#cbd5e1',
            fillOpacity: 0.02,
          };
        }

        if (currentMapMode === 'choropleth' && distAgg[dname]) {
          const st = distAgg[dname];
          const pct = st.des > 0 ? (100 * st.live / st.des) : (st.sumPct / st.cnt);
          const rgb = getGradientColor(pct, false);
          return {
            color: isDark ? '#e2e8f0' : '#334155',
            weight: isDivFiltered ? 1.8 : 1.2,
            opacity: 0.9,
            fillColor: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
            fillOpacity: 0.72,
          };
        }
        return {
          color: isDivFiltered
            ? (isDark ? '#38bdf8' : '#1d4ed8')
            : (currentMapMode === 'gradient' ? (isDark ? 'rgba(248,250,252,0.42)' : 'rgba(15,23,42,0.38)') : strokeColor),
          weight: isDivFiltered ? 2.1 : (currentMapMode === 'gradient' ? 1.0 : 0.95),
          opacity: isDivFiltered ? 0.92 : 0.75,
          fillOpacity: currentMapMode === 'gradient' ? 0.0 : (isDivFiltered ? 0.14 : (currentMapMode === 'choropleth' ? 0.12 : 0.0)),
          fillColor: isDivFiltered ? (isDark ? '#38bdf8' : '#3b82f6') : (isDark ? '#1e293b' : '#cbd5e1'),
        };
      },
      onEachFeature: (feat, layer) => {
        const dname = feat.properties?.district || '';
        const fdiv = feat.properties?.division || '';
        const inActiveDiv = !isDivFiltered || fdiv === currentActiveRegion;
        if (inActiveDiv && layer.getBounds) {
          activeDivisionBounds.extend(layer.getBounds());
        }
        if (!inActiveDiv) return;

        const st = distAgg[dname];
        const dDisp = trDist(dname);
        if (st) {
          const pct = st.des > 0 ? (100 * st.live / st.des) : (st.sumPct / st.cnt);
          layer.bindTooltip(
            `<strong>${escapeHtml(dDisp)}</strong> (${st.cnt} ${isMarathi() ? 'धरणे' : 'dams'})<br/>${isMarathi() ? 'सरासरी साठा' : 'Aggregate Fill'}: <strong>${pct.toFixed(1)}%</strong> (${st.live.toFixed(1)} / ${st.des.toFixed(1)} MCM)`,
            { sticky: true }
          );
        } else {
          layer.bindTooltip(`<strong>${escapeHtml(dDisp)}</strong> (${escapeHtml(trDiv(fdiv))})`, { sticky: true });
        }
        layer.on('click', () => {
          const sel = document.getElementById('districtSelectFilter');
          if (sel && Array.from(sel.options).some(o => o.value === dname)) {
            sel.value = dname;
            filterTable();
            refreshMaharashtraMap();
          }
        });
      }
    }).addTo(mhMap);

    if (isDivFiltered && activeDivisionBounds.isValid()) {
      mhMap.fitBounds(activeDivisionBounds, { padding: [24, 24], maxZoom: 9 });
    } else {
      mhMap.fitBounds(MH_BOUNDS, { padding: [10, 10] });
    }
  }

  // 2. Whole-Maharashtra (or Active Division) Clipped IDW Spatial Water Gradient (Heatmap)
  if (currentMapMode === 'gradient') {
    const gradUrl = renderMaharashtraGradientCanvas(dams, currentGradientInvert, currentActiveRegion);
    if (gradUrl) {
      mhGradientOverlay = L.imageOverlay(gradUrl, MH_BOUNDS, { opacity: 0.78, interactive: false }).addTo(mhMap);
      if (mhDistrictLayer) mhDistrictLayer.bringToFront();
    }
  }

  // 3. Reservoir Markers
  const showMarkers = currentMapMode === 'pins' || dams.length <= 200;
  if (showMarkers && mhMarkersLayer) {
    dams.forEach(d => {
      const pct = Number(d.pct) || 0;
      const status = getStatusDetails(pct);
      const isGrad = currentMapMode === 'gradient';
      const baseR = d.is_all_scope
        ? (d.type === 'Major' ? 6 : (d.type === 'Medium' ? 4 : 2.5))
        : Math.max(4.5, Math.min(13, 3.8 + Math.sqrt(Number(d.design_live_mcm) || 10) * 0.23));

      const marker = L.circleMarker([d.lat, d.lng], {
        radius: isGrad ? Math.max(2.5, baseR * 0.55) : baseR,
        color: isGrad ? '#ffffff' : (isDark ? '#0f172a' : '#ffffff'),
        weight: isGrad ? 0.8 : 1.2,
        fillColor: status.color,
        fillOpacity: isGrad ? 0.75 : 0.88,
      });

      const title = escapeHtml(getDisplayDamName(d));
      const detailLink = d.slug
        ? `<br/><a href="javascript:void(0)" onclick="openDamPage('${escapeHtml(d.slug)}')" style="color:#2563eb;font-weight:600;">${isMarathi() ? 'धरणाची माहिती पहा →' : 'Open Reservoir Page →'}</a>`
        : `<br/><span style="font-size:11px;color:#64748b;">${escapeHtml(d.type || 'Reservoir')} · ${escapeHtml(d.taluka || trDist(d.district))}</span>`;

      marker.bindPopup(`
        <div style="min-width:185px;font-family:Inter,sans-serif;font-size:12.5px;">
          <strong style="font-size:13.5px;">${title}</strong><br/>
          <span style="color:#64748b;">${escapeHtml(trDist(d.district))}${d.taluka ? ' / ' + escapeHtml(d.taluka) : ''}</span>
          <div style="margin:6px 0;padding:5px 8px;border-radius:6px;background:rgba(16,185,129,0.1);display:flex;justify-content:space-between;">
            <span>${isMarathi() ? 'साठा' : 'Fill'}: <strong style="color:${status.color}">${pct.toFixed(1)}%</strong></span>
            <span><strong>${Number(d.live_mcm).toFixed(1)}</strong> MCM</span>
          </div>
          <span style="font-size:11px;color:#64748b;">${isMarathi() ? 'दिनांक' : 'Date'}: ${escapeHtml(d.date || '')}${d.rainfall_mm != null && d.rainfall_mm > 0 ? ` · ${isMarathi() ? 'पाऊस' : 'Rain'}: ` + d.rainfall_mm + ' mm' : ''}</span>
          ${detailLink}
        </div>
      `);
      marker.addTo(mhMarkersLayer);
    });
    if (mhMarkersLayer.bringToFront) mhMarkersLayer.bringToFront();
  }
}

function _mercY(lat) {
  const rad = (lat * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

function renderMaharashtraGradientCanvas(dams, invert = false, activeRegion = 'ALL') {
  if (!dams || dams.length === 0) return null;
  const [[south, west], [north, east]] = MH_BOUNDS;
  const mercN = _mercY(north);
  const mercS = _mercY(south);
  const W = 240;
  const H = 190;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const projectX = (lng) => ((lng - west) / (east - west)) * W;
  const projectY = (lat) => ((mercN - _mercY(lat)) / (mercN - mercS)) * H;

  // Clip strictly to active division's district polygons (or all 35 districts when 'ALL')
  if (geoJsonData && geoJsonData.features) {
    ctx.save();
    ctx.beginPath();

    const traceRing = (ring) => {
      ring.forEach((pt, idx) => {
        const x = projectX(pt[0]);
        const y = projectY(pt[1]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    };

    const isDiv = activeRegion && activeRegion !== 'ALL';
    geoJsonData.features.forEach(feat => {
      if (isDiv && (feat.properties?.division || '') !== activeRegion) return;
      const geom = feat.geometry;
      if (!geom) return;
      if (geom.type === 'Polygon') {
        geom.coordinates.forEach(traceRing);
      } else if (geom.type === 'MultiPolygon') {
        geom.coordinates.forEach(poly => poly.forEach(traceRing));
      }
    });
    ctx.clip();
  }

  // Precompute dam Web Mercator pixel coords for fast IDW
  const pts = dams.map(d => ({
    px: projectX(d.lng),
    py: projectY(d.lat),
    pct: Number(d.pct) || 0,
    weightScale: Math.max(1.0, Math.min(4.0, Math.sqrt((Number(d.design_live_mcm) || 20) / 50))),
  }));

  const img = ctx.createImageData(W, H);
  const data = img.data;
  const eps = 18.0; // smooth spatial kernel in grid pixels

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let wSum = 0;
      let vSum = 0;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].px;
        const dy = y - pts[i].py;
        const d2 = dx * dx + dy * dy + eps;
        const w = pts[i].weightScale / (d2 * Math.sqrt(d2));
        wSum += w;
        vSum += w * pts[i].pct;
      }
      const val = wSum > 0 ? (vSum / wSum) : 50;
      const rgb = getGradientColor(val, invert);
      const idx = (y * W + x) * 4;
      data[idx] = rgb[0];
      data[idx + 1] = rgb[1];
      data[idx + 2] = rgb[2];
      data[idx + 3] = 220;
    }
  }

  // Paint IDW into offscreen temp canvas then draw clipped into main canvas
  const tmp = document.createElement('canvas');
  tmp.width = W;
  tmp.height = H;
  tmp.getContext('2d').putImageData(img, 0, 0);
  ctx.drawImage(tmp, 0, 0);
  if (geoJsonData && geoJsonData.features) ctx.restore();
  return canvas.toDataURL('image/png');
}

async function toggleMonsoonAnimation() {
  const btn = document.getElementById('monsoonAnimBtn');
  if (monsoonAnimTimer) {
    clearInterval(monsoonAnimTimer);
    monsoonAnimTimer = null;
    if (btn) btn.innerText = isMarathi() ? '▶ मान्सून भरती पहा' : '▶ Play Monsoon Fill';
    return;
  }
  if (currentMapMode !== 'gradient') {
    setMaharashtraMapMode('gradient', document.getElementById('mapModeGradientBtn'));
  }
  if (btn) btn.innerText = isMarathi() ? '⏹ अ‍ॅनिमेशन थांबवा' : '⏹ Stop Animation';

  // Fetch weekly sample dates from latest year
  let dates = [];
  try {
    dates = await fetch('data/dates.json?v=' + Date.now()).then(r => r.json());
  } catch (e) {}
  if (!Array.isArray(dates) || !dates.length) return;

  const yearDates = dates.filter(d => d >= '2026-06-01').reverse();
  const frames = [];
  for (let i = 0; i < yearDates.length; i += 7) frames.push(yearDates[i]);
  if (yearDates.length) frames.push(yearDates[yearDates.length - 1]);

  // Preload histories once
  await Promise.all(getDamList().map(d => loadDamHistory(d.slug)));

  let idx = 0;
  monsoonAnimTimer = setInterval(() => {
    if (idx >= frames.length) idx = 0;
    onDateSyncSelected(frames[idx]);
    idx++;
  }, 900);
}

/* ----------------------------------------------------------------------------
   DEDICATED DAM DETAIL PAGE: LOCATION MAP + EXTRAS + SEASONAL OVERLAY
   ---------------------------------------------------------------------------- */
function renderDamDetailExtras(dam) {
  if (!dam) return;

  // Source & Stale telemetry badge
  const srcBadge = document.getElementById('dpSourceBadge');
  if (srcBadge) {
    const srcLabel = dam.source_type === 'api'
      ? (isMarathi() ? 'प्रवाह-AI थेट' : 'Pravah-AI Live')
      : (isMarathi() ? 'WRD अधिकृत अहवाल' : 'WRD Official PDF');
    const staleTag = dam.is_stale
      ? (isMarathi() ? ` · मागील नोंद (${formatDateDisplay(dam.date)})` : ` · Stale telemetry (${formatDateDisplay(dam.date)})`)
      : '';
    srcBadge.innerText = `${srcLabel}${staleTag}`;
    srcBadge.className = `source-pill ${dam.is_stale ? 'stale' : (dam.source_type === 'api' ? 'api' : 'pdf')}`;
  }

  // Depletion forecast & Hydrological-year peak/low
  const pa = analyticsData?.per_dam?.[dam.slug];
  const rateEl = document.getElementById('dpRateVal');
  const daysEl = document.getElementById('dpDaysLeftVal');
  const peakEl = document.getElementById('dpHydroPeakVal');
  const rainEl = document.getElementById('dpRainVal');

  if (rateEl) {
    const r = pa?.rate_30d_mcm ?? pa?.rate_14d_mcm;
    rateEl.innerText = r != null ? `${r >= 0 ? '+' : ''}${r.toFixed(2)} ${isMarathi() ? 'MCM/दिवस' : 'MCM/day'}` : '—';
    rateEl.style.color = r != null ? (r >= 0 ? 'var(--accent-green-text)' : 'var(--accent-amber-text)') : 'var(--text-main)';
  }
  if (daysEl) {
    if (pa?.days_left != null) {
      daysEl.innerText = isMarathi() ? `~${pa.days_left.toLocaleString()} दिवस` : `~${pa.days_left.toLocaleString()} days`;
      daysEl.title = isMarathi()
        ? 'मागील ३० दिवसांच्या निव्वळ घट दरावर आधारित मृत साठ्यापर्यंतचा अंदाजे कालावधी'
        : 'Estimated days to dead storage at trailing 30D net outflow rate (zero inflow assumed)';
    } else {
      daysEl.innerText = (pa?.rate_30d_mcm ?? 0) >= 0 ? (isMarathi() ? 'स्थिर / आवक सुरू' : 'Stable / Net Inflow') : '—';
    }
  }
  if (peakEl) {
    peakEl.innerText = pa?.hydro_max_pct != null
      ? `${pa.hydro_max_pct.toFixed(1)}% (${formatDateDisplay(pa.hydro_max_date)})`
      : '—';
  }
  if (rainEl) {
    rainEl.innerText = dam.rainfall_mm != null ? `${Number(dam.rainfall_mm).toFixed(1)} mm` : '—';
  }

  // Render Dam Location Map inside Dam Detail Page
  renderDamDetailLocationMap(dam);
}

function setDamDetailMapZoom(mode, btn) {
  damDetailMapZoomMode = mode;
  document.querySelectorAll('.dp-map-zoom-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  if (currentDamSlug && latestSnapshot?.dams?.[currentDamSlug]) {
    renderDamDetailLocationMap(latestSnapshot.dams[currentDamSlug]);
  }
}

function renderDamDetailLocationMap(dam) {
  const container = document.getElementById('dpLocationMap');
  const coordsEl = document.getElementById('dpMapCoordsText');
  const gmapsEl = document.getElementById('dpGoogleMapsLink');
  const osmEl = document.getElementById('dpOsmLink');
  if (!container || typeof L === 'undefined') return;

  if (dam.lat == null || dam.lng == null) {
    container.innerHTML = '<div style="padding:36px;text-align:center;color:var(--text-muted);">Coordinates unavailable for this reservoir.</div>';
    return;
  }

  const lat = Number(dam.lat);
  const lng = Number(dam.lng);
  if (coordsEl) coordsEl.innerText = `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
  if (gmapsEl) gmapsEl.href = `https://www.google.com/maps?q=${lat},${lng}`;
  if (osmEl) osmEl.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=12/${lat}/${lng}`;

  if (!damDetailMap) {
    damDetailMap = L.map(container, {
      center: [lat, lng],
      zoom: 9,
      scrollWheelZoom: false,
    });
    updateMapTiles(damDetailMap, 'detail');
    damDetailLayerGroup = L.layerGroup().addTo(damDetailMap);
  } else {
    damDetailLayerGroup.clearLayers();
    setTimeout(() => damDetailMap.invalidateSize(), 50);
  }

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

  // Highlight Maharashtra district polygon + state context
  if (geoJsonData) {
    L.geoJSON(geoJsonData, {
      style: (feat) => {
        const isCurrentDist = feat.properties?.district === dam.district;
        return {
          color: isCurrentDist ? '#2563eb' : (isDark ? '#334155' : '#94a3b8'),
          weight: isCurrentDist ? 2.2 : 0.8,
          fillColor: isCurrentDist ? '#3b82f6' : 'transparent',
          fillOpacity: isCurrentDist ? 0.14 : 0.0,
        };
      },
    }).addTo(damDetailLayerGroup);
  }

  // Neighboring major dams in Maharashtra (faded context)
  getDamList().forEach(other => {
    if (other.slug === dam.slug || other.lat == null || other.lng == null) return;
    const sameDist = other.district === dam.district;
    const marker = L.circleMarker([other.lat, other.lng], {
      radius: sameDist ? 5.5 : 3.5,
      color: isDark ? '#475569' : '#64748b',
      weight: 1,
      fillColor: getStatusDetails(Number(other.pct) || 0).color,
      fillOpacity: sameDist ? 0.65 : 0.35,
    });
    marker.bindTooltip(`${escapeHtml(getDisplayDamName(other))} (${Number(other.pct).toFixed(1)}%)`);
    marker.on('click', () => openDamPage(other.slug));
    marker.addTo(damDetailLayerGroup);
  });

  // Active reservoir pulsing highlight marker
  const status = getStatusDetails(Number(dam.pct) || 0);
  const pulseIcon = L.divIcon({
    className: 'dam-pulse-wrapper',
    html: `<div class="dam-pulse-ring" style="border-color:${status.color}"></div><div class="dam-pulse-dot" style="background:${status.color}"></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  L.marker([lat, lng], { icon: pulseIcon, zIndexOffset: 1000 })
    .bindTooltip(`<strong>${escapeHtml(getDisplayDamName(dam))}</strong> · ${Number(dam.pct).toFixed(1)}%`, { permanent: true, direction: 'top', offset: [0, -10] })
    .addTo(damDetailLayerGroup);

  if (damDetailMapZoomMode === 'state') {
    damDetailMap.fitBounds(MH_BOUNDS, { padding: [12, 12] });
  } else {
    damDetailMap.setView([lat, lng], 9);
  }
  setTimeout(() => damDetailMap.invalidateSize(), 80);
}

function copyDamCoords() {
  const txt = document.getElementById('dpMapCoordsText')?.innerText;
  if (txt && navigator.clipboard) {
    navigator.clipboard.writeText(txt);
    const btn = document.getElementById('dpCopyCoordsBtn');
    if (btn) { btn.innerText = isMarathi() ? 'कॉपी झाले!' : 'Copied!'; setTimeout(() => { btn.innerText = tr('dpCopyBtn'); }, 1400); }
  }
}

/* ----------------------------------------------------------------------------
   SEASONAL OVERLAY (2023-2026) FOR DAM DETAIL CHART
   ---------------------------------------------------------------------------- */
async function toggleDamSeasonalOverlay(btn) {
  seasonalDamMode = !seasonalDamMode;
  if (btn) btn.classList.toggle('active', seasonalDamMode);
  if (currentDamSlug) {
    if (seasonalDamMode) {
      await renderDamSeasonalOverlayChart(currentDamSlug);
    } else {
      await renderDamDetailTrendChart(currentDamSlug, currentDamDetailChartDays);
    }
  }
}

async function renderDamSeasonalOverlayChart(slug) {
  const canvas = document.getElementById('damDetailTrendChart');
  if (!canvas) return;
  const history = await loadDamHistory(slug);
  const colors = getThemeColors();

  // Build 366 MM-DD slots using 2024 leap calendar
  const slots = [];
  const d0 = new Date(2024, 0, 1);
  for (let i = 0; i < 366; i++) {
    const dt = new Date(d0.getTime() + i * 86400000);
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    slots.push(`${mm}-${dd}`);
  }

  const byYear = {};
  (history || []).forEach(pt => {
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

  if (damDetailChartInstance) damDetailChartInstance.destroy();
  damDetailChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels: slots.map(s => s.slice(3) + '/' + s.slice(0, 2)), datasets },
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
          backgroundColor: colors.tooltipBg, titleColor: colors.tooltipText, bodyColor: colors.tooltipText,
          borderColor: colors.tooltipBorder, borderWidth: 1,
          callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y != null ? ctx.parsed.y.toFixed(1) + '%' : '—'}` }
        }
      }
    }
  });
}

/* ----------------------------------------------------------------------------
   SIDE-BY-SIDE DAM COMPARISON MODAL
   ---------------------------------------------------------------------------- */
function toggleCompareDam(slug) {
  const idx = compareSlugs.indexOf(slug);
  if (idx >= 0) {
    compareSlugs.splice(idx, 1);
  } else {
    if (compareSlugs.length >= 4) compareSlugs.shift();
    compareSlugs.push(slug);
  }
  updateCompareBadge();
  if (typeof renderTable === 'function') renderTable();
}

function updateCompareBadge() {
  const b = document.getElementById('compareCountBadge');
  if (b) {
    b.innerText = String(compareSlugs.length);
    b.style.display = compareSlugs.length > 0 ? 'inline-flex' : 'none';
  }
}

async function openCompareModal() {
  const modal = document.getElementById('compareModal');
  if (!modal) return;
  if (compareSlugs.length === 0) {
    compareSlugs = ['khadakwasla', 'panshet', 'varasgaon', 'temghar'].filter(s => latestSnapshot?.dams?.[s]);
    updateCompareBadge();
  }
  modal.style.display = 'flex';
  populateCompareSelect();
  await renderCompareView();
}

function closeCompareModal() {
  const modal = document.getElementById('compareModal');
  if (modal) modal.style.display = 'none';
}

function populateCompareSelect() {
  const sel = document.getElementById('compareAddSelect');
  if (!sel) return;
  const dams = getDamList().sort((a, b) => a.name_en.localeCompare(b.name_en));
  sel.innerHTML = `<option value="">${tr('cmpAddOpt')}</option>` +
    dams.map(d => `<option value="${escapeHtml(d.slug)}">${escapeHtml(getDisplayDamName(d))} (${escapeHtml(trDist(d.district))})</option>`).join('');
}

async function onCompareAddSelected(slug) {
  if (!slug) return;
  if (!compareSlugs.includes(slug)) {
    if (compareSlugs.length >= 4) compareSlugs.shift();
    compareSlugs.push(slug);
    updateCompareBadge();
    await renderCompareView();
  }
}

async function renderCompareView() {
  const pillsEl = document.getElementById('compareSelectedPills');
  const tbody = document.getElementById('compareTableBody');
  const canvas = document.getElementById('compareTrendChart');
  const dams = compareSlugs.map(s => latestSnapshot?.dams?.[s]).filter(Boolean);

  if (pillsEl) {
    pillsEl.innerHTML = dams.map((d, idx) => `
      <span class="compare-chip" style="border-left: 3px solid ${DAM_COLORS[idx % DAM_COLORS.length]};">
        ${escapeHtml(getDisplayDamName(d))}
        <button type="button" onclick="removeCompareDam('${escapeHtml(d.slug)}')">✕</button>
      </span>
    `).join('');
  }

  if (tbody) {
    tbody.innerHTML = dams.map(d => {
      const pa = analyticsData?.per_dam?.[d.slug];
      const st = getStatusDetails(Number(d.pct) || 0);
      return `
        <tr>
          <td><a href="javascript:void(0)" onclick="closeCompareModal(); openDamPage('${escapeHtml(d.slug)}')"><strong>${escapeHtml(getDisplayDamName(d))}</strong></a></td>
          <td>${escapeHtml(trDist(d.district))}</td>
          <td class="text-right">${Number(d.live_mcm).toFixed(1)}</td>
          <td class="text-right">${Number(d.design_live_mcm).toFixed(1)}</td>
          <td class="text-center"><strong style="color:${st.color}">${Number(d.pct).toFixed(1)}%</strong></td>
          <td class="text-right">${d.last_year_pct != null ? Number(d.last_year_pct).toFixed(1) + '%' : '—'}</td>
          <td class="text-right">${pa?.delta_7d_pp != null ? (pa.delta_7d_pp >= 0 ? '+' : '') + pa.delta_7d_pp.toFixed(2) + ' pp' : '—'}</td>
        </tr>
      `;
    }).join('');
  }

  if (canvas && dams.length) {
    const histories = await Promise.all(dams.map(d => loadDamHistory(d.slug)));
    const dateSet = new Set();
    histories.forEach(h => (h || []).forEach(p => dateSet.add(p.d)));
    const dates = Array.from(dateSet).sort().slice(-365);
    const colors = getThemeColors();

    const datasets = dams.map((d, idx) => {
      const map = {};
      (histories[idx] || []).forEach(p => { map[p.d] = p.p; });
      const col = DAM_COLORS[idx % DAM_COLORS.length];
      return {
        label: getDisplayDamName(d),
        data: dates.map(dt => map[dt] !== undefined ? map[dt] : null),
        borderColor: col,
        borderWidth: 2,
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
          x: { grid: { color: colors.gridColor }, ticks: { color: colors.textColor, maxTicksLimit: 10, font: { size: 10 } } },
          y: { min: 0, max: 100, grid: { color: colors.gridColor }, ticks: { color: colors.textColor, callback: v => v + '%', font: { size: 10 } } },
        },
        plugins: {
          legend: { position: 'top', labels: { color: colors.textColor, boxWidth: 10 } },
          tooltip: { backgroundColor: colors.tooltipBg, titleColor: colors.tooltipText, bodyColor: colors.tooltipText }
        }
      }
    });
  }
}

async function removeCompareDam(slug) {
  compareSlugs = compareSlugs.filter(s => s !== slug);
  updateCompareBadge();
  await renderCompareView();
}

function copyCompareShareUrl() {
  const url = `${window.location.origin}${window.location.pathname}?compare=${compareSlugs.join(',')}`;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
}

/* ----------------------------------------------------------------------------
   OPEN DATA / STATIC JSON API MODAL & JSON EXPORT
   ---------------------------------------------------------------------------- */
function openDataApiModal() {
  const m = document.getElementById('dataApiModal');
  if (m) m.style.display = 'flex';
}
function closeDataApiModal() {
  const m = document.getElementById('dataApiModal');
  if (m) m.style.display = 'none';
}

function exportTableToJSON() {
  const data = typeof filteredRecords !== 'undefined' && filteredRecords.length ? filteredRecords : getDamList();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `maharashtra_dams_${latestSnapshot?.batch_date || 'latest'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ----------------------------------------------------------------------------
   SHAREABLE URL QUERY PARAMS
   ---------------------------------------------------------------------------- */
function applyUrlQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const region = params.get('region');
  const dist = params.get('district');
  const macro = params.get('basin');
  const dt = params.get('date');
  const mapMode = params.get('map');
  const cmp = params.get('compare');

  if (region && typeof selectRegionTab === 'function') selectRegionTab(region);
  if (macro) {
    const el = document.getElementById('macroBasinFilter');
    if (el) el.value = macro;
  }
  if (dist) {
    const el = document.getElementById('districtSelectFilter');
    if (el) el.value = dist;
  }
  if (dt && typeof onDateSyncSelected === 'function') onDateSyncSelected(dt);
  if (mapMode && ['pins', 'gradient', 'choropleth'].includes(mapMode)) {
    const btn = document.getElementById(mapMode === 'gradient' ? 'mapModeGradientBtn' : (mapMode === 'choropleth' ? 'mapModeChoroplethBtn' : 'mapModePinsBtn'));
    setMaharashtraMapMode(mapMode, btn);
  }
  if (cmp) {
    compareSlugs = cmp.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4);
    updateCompareBadge();
    openCompareModal();
  }
  if (macro || dist) {
    filterTable();
    refreshMaharashtraMap();
  }
}

function copyShareableDashboardUrl() {
  const params = new URLSearchParams();
  params.set('region', currentActiveRegion || 'ALL');
  const macro = document.getElementById('macroBasinFilter')?.value;
  if (macro && macro !== 'ALL') params.set('basin', macro);
  const dist = document.getElementById('districtSelectFilter')?.value;
  if (dist && dist !== 'ALL') params.set('district', dist);
  if (currentSyncedDate) params.set('date', currentSyncedDate);
  if (currentMapMode !== 'pins') params.set('map', currentMapMode);
  const url = `${window.location.origin}${window.location.pathname}?${params.toString()}${window.location.hash}`;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
  const btn = document.getElementById('shareViewBtn');
  if (btn) {
    btn.innerText = isMarathi() ? 'लिंक कॉपी झाली!' : 'Link Copied!';
    setTimeout(() => { btn.innerText = tr('shareViewBtn'); }, 1600);
  }
}
