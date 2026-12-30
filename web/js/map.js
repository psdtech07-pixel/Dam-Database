/**
 * Interactive Geospatial Map Module (Lazy-loaded on demand)
 * Renders Maharashtra pins, IDW interpolated water gradient, district choropleth, and Dam Detail location map.
 */

import {
  state, MH_BOUNDS, escapeHtml, getDamList, getRegionDams,
  getStatusDetails, formatDateDisplay, ensureGeoJsonLoaded
} from './state.js';
import { isMarathi, tr, trDiv, trDist, getDisplayDamName } from './i18n.js';

let mhMap = null;
let mhTileLayers = [];
let mhMarkersLayer = null;
let mhDistrictLayer = null;
let mhGradientOverlay = null;
let currentMapMode = 'pins';
let currentGradientInvert = false;

let damDetailMap = null;
let damDetailMapZoomMode = 'district';
let damDetailLayerGroup = null;
let damDetailTileLayers = [];
let monsoonAnimTimer = null;

export function getGradientColor(pct, invert = false) {
  const v = Math.max(0, Math.min(100, invert ? (100 - pct) : pct));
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

export function getActiveMapDams() {
  if (state.isAllDamsScope && state.allDamsSnapshot && Array.isArray(state.allDamsSnapshot.dams)) {
    const region = state.currentActiveRegion;
    const distF = document.getElementById('districtSelectFilter')?.value || 'ALL';
    return state.allDamsSnapshot.dams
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

  const dams = getRegionDams(state.currentActiveRegion);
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

function showMapError(container, which) {
  if (!container) return;
  container.innerHTML = `<div class="viz-error-box"><span>${tr('mapLoadErr')}</span><button type="button" class="viz-retry-btn" onclick="retryMapRender('${which}')">${tr('retryBtn')}</button></div>`;
}

export async function initMaharashtraMap() {
  const container = document.getElementById('maharashtraMap');
  if (!container) return;
  if (typeof L === 'undefined') { showMapError(container, 'main'); return; }
  if (L.Icon?.Default) L.Icon.Default.imagePath = 'vendor/images/';
  try {
    if (!mhMap) {
      container.innerHTML = '';
      mhMap = L.map(container, { center: [19.35, 76.65], zoom: 7, minZoom: 6, maxZoom: 13, scrollWheelZoom: false });
      updateMapTiles(mhMap, 'main');
      mhMarkersLayer = L.layerGroup().addTo(mhMap);
    }
    await ensureGeoJsonLoaded();
    refreshMaharashtraMap();
  } catch (err) {
    console.error('Maharashtra map init error:', err);
    mhMap = null;
    showMapError(container, 'main');
  }
}

export function updateMapTiles(mapObj, which) {
  if (!mapObj || typeof L === 'undefined') return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const baseUrl = isDark
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
    : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  const refUrl = isDark
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
    : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

  const baseLayer = L.tileLayer(baseUrl, { attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap contributors', maxZoom: 16 });
  const refLayer = L.tileLayer(refUrl, { maxZoom: 16, opacity: 0.78 });

  if (which === 'main') {
    mhTileLayers.forEach(l => mhMap.removeLayer(l));
    mhTileLayers = [baseLayer.addTo(mhMap), refLayer.addTo(mhMap)];
  } else {
    damDetailTileLayers.forEach(l => damDetailMap.removeLayer(l));
    damDetailTileLayers = [baseLayer.addTo(damDetailMap), refLayer.addTo(damDetailMap)];
  }
}

export async function setMaharashtraMapMode(mode, btn) {
  currentMapMode = mode;
  document.querySelectorAll('.map-mode-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const gradCtrl = document.getElementById('gradientControlsWrap');
  if (gradCtrl) gradCtrl.style.display = mode === 'gradient' ? 'flex' : 'none';
  if (!mhMap) await initMaharashtraMap();
  else refreshMaharashtraMap();
}

export function toggleGradientInvert() {
  currentGradientInvert = !currentGradientInvert;
  syncMapLanguageLabels();
  refreshMaharashtraMap();
}

export async function setDatasetScope(scope, btn) {
  state.isAllDamsScope = scope === 'all';
  document.querySelectorAll('.scope-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');

  if (state.isAllDamsScope && !state.allDamsSnapshot) {
    const statusEl = document.getElementById('mhMapStatsText');
    if (statusEl) statusEl.innerText = isMarathi() ? '३,०८१ धरणे लोड होत आहेत...' : 'Loading 3,081 statewide reservoirs...';
    try {
      const resp = await fetch('data/all_dams_latest.json?v=' + Date.now());
      if (resp.ok) state.allDamsSnapshot = await resp.json();
    } catch (e) {}
  }

  refreshMaharashtraMap();
  if (typeof window.filterTable === 'function') window.filterTable();
}

export async function refreshMaharashtraMap() {
  if (!mhMap || typeof L === 'undefined') return;
  if (!state.geoJsonData) await ensureGeoJsonLoaded();

  if (mhMarkersLayer) mhMarkersLayer.clearLayers();
  if (mhDistrictLayer) { mhMap.removeLayer(mhDistrictLayer); mhDistrictLayer = null; }
  if (mhGradientOverlay) { mhMap.removeLayer(mhGradientOverlay); mhGradientOverlay = null; }

  const dams = getActiveMapDams();
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const strokeColor = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(71, 85, 105, 0.35)';

  const statsEl = document.getElementById('mhMapStatsText');
  if (statsEl) {
    const avg = dams.length ? (dams.reduce((s, d) => s + Number(d.pct || 0), 0) / dams.length).toFixed(1) : '0.0';
    statsEl.innerText = isMarathi()
      ? `${dams.length.toLocaleString()} धरणे दाखवत आहे · सरासरी साठा ${avg}% · दिनांक: ${formatDateDisplay(state.latestSnapshot?.batch_date)}`
      : `Showing ${dams.length.toLocaleString()} reservoirs · Mean fill ${avg}% · Date: ${state.latestSnapshot?.batch_date || 'Latest'}`;
  }

  let activeDivisionBounds = null;
  if (state.geoJsonData) {
    const distAgg = {};
    const allForDist = state.isAllDamsScope && state.allDamsSnapshot ? getActiveMapDams() : getDamList();
    allForDist.forEach(d => {
      const dist = d.district;
      if (!dist) return;
      if (!distAgg[dist]) distAgg[dist] = { live: 0, des: 0, cnt: 0, sumPct: 0 };
      distAgg[dist].live += Number(d.live_mcm) || 0;
      distAgg[dist].des += Number(d.design_live_mcm) || 0;
      distAgg[dist].sumPct += Number(d.pct) || 0;
      distAgg[dist].cnt += 1;
    });

    const isDivFiltered = state.currentActiveRegion && state.currentActiveRegion !== 'ALL';
    activeDivisionBounds = L.latLngBounds([]);

    mhDistrictLayer = L.geoJSON(state.geoJsonData, {
      style: (feat) => {
        const dname = feat.properties?.district;
        const fdiv = feat.properties?.division || '';
        const inActiveDiv = !isDivFiltered || fdiv === state.currentActiveRegion;
        if (!inActiveDiv) {
          return { color: strokeColor, weight: 0.6, opacity: 0.16, fillColor: isDark ? '#0f172a' : '#cbd5e1', fillOpacity: 0.02 };
        }
        if (currentMapMode === 'choropleth' && distAgg[dname]) {
          const st = distAgg[dname];
          const pct = st.des > 0 ? (100 * st.live / st.des) : (st.sumPct / st.cnt);
          const rgb = getGradientColor(pct, false);
          return { color: isDark ? '#e2e8f0' : '#334155', weight: isDivFiltered ? 1.8 : 1.2, opacity: 0.9, fillColor: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`, fillOpacity: 0.72 };
        }
        return {
          color: isDivFiltered ? (isDark ? '#38bdf8' : '#1d4ed8') : (currentMapMode === 'gradient' ? (isDark ? 'rgba(248,250,252,0.42)' : 'rgba(15,23,42,0.38)') : strokeColor),
          weight: isDivFiltered ? 2.1 : (currentMapMode === 'gradient' ? 1.0 : 0.95),
          opacity: isDivFiltered ? 0.92 : 0.75,
          fillOpacity: currentMapMode === 'gradient' ? 0.0 : (isDivFiltered ? 0.14 : (currentMapMode === 'choropleth' ? 0.12 : 0.0)),
          fillColor: isDivFiltered ? (isDark ? '#38bdf8' : '#3b82f6') : (isDark ? '#1e293b' : '#cbd5e1'),
        };
      },
      onEachFeature: (feat, layer) => {
        const dname = feat.properties?.district || '';
        const fdiv = feat.properties?.division || '';
        const inActiveDiv = !isDivFiltered || fdiv === state.currentActiveRegion;
        if (inActiveDiv && layer.getBounds) activeDivisionBounds.extend(layer.getBounds());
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
            if (typeof window.filterTable === 'function') window.filterTable();
            if (typeof window.setDamsViewMode === 'function') window.setDamsViewMode('table');
            if (typeof window.switchHomeTab === 'function') window.switchHomeTab('dams');
            refreshMaharashtraMap();
          }
        });
      }
    }).addTo(mhMap);

    if (isDivFiltered && activeDivisionBounds.isValid()) mhMap.fitBounds(activeDivisionBounds, { padding: [24, 24], maxZoom: 9 });
    else mhMap.fitBounds(MH_BOUNDS, { padding: [10, 10] });
  }

  if (currentMapMode === 'gradient') {
    const gradUrl = renderMaharashtraGradientCanvas(dams, currentGradientInvert, state.currentActiveRegion);
    if (gradUrl) {
      mhGradientOverlay = L.imageOverlay(gradUrl, MH_BOUNDS, { opacity: 0.78, interactive: false }).addTo(mhMap);
      if (mhDistrictLayer) mhDistrictLayer.bringToFront();
    }
  }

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

export function renderMaharashtraGradientCanvas(dams, invert = false, activeRegion = 'ALL') {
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

  const projectX = lng => ((lng - west) / (east - west)) * W;
  const projectY = lat => ((mercN - _mercY(lat)) / (mercN - mercS)) * H;

  if (state.geoJsonData && state.geoJsonData.features) {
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
    state.geoJsonData.features.forEach(feat => {
      if (isDiv && (feat.properties?.division || '') !== activeRegion) return;
      const geom = feat.geometry;
      if (!geom) return;
      if (geom.type === 'Polygon') geom.coordinates.forEach(traceRing);
      else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(poly => poly.forEach(traceRing));
    });
    ctx.clip();
  }

  const pts = dams.map(d => ({
    px: projectX(d.lng),
    py: projectY(d.lat),
    pct: Number(d.pct) || 0,
    weightScale: Math.max(1.0, Math.min(4.0, Math.sqrt((Number(d.design_live_mcm) || 20) / 50))),
  }));

  const img = ctx.createImageData(W, H);
  const data = img.data;
  const eps = 18.0;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let wSum = 0, vSum = 0;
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

  const tmp = document.createElement('canvas');
  tmp.width = W;
  tmp.height = H;
  tmp.getContext('2d').putImageData(img, 0, 0);
  ctx.drawImage(tmp, 0, 0);
  if (state.geoJsonData && state.geoJsonData.features) ctx.restore();
  return canvas.toDataURL('image/png');
}

export async function toggleMonsoonAnimation() {
  const btn = document.getElementById('monsoonAnimBtn');
  if (monsoonAnimTimer) {
    clearInterval(monsoonAnimTimer);
    monsoonAnimTimer = null;
    if (btn) btn.innerText = isMarathi() ? '▶ मान्सून भरती पहा' : '▶ Play Monsoon Fill';
    return;
  }
  if (currentMapMode !== 'gradient') {
    await setMaharashtraMapMode('gradient', document.getElementById('mapModeGradientBtn'));
  }
  if (btn) btn.innerText = isMarathi() ? '⏹ अ‍ॅनिमेशन थांबवा' : '⏹ Stop Animation';

  let dates = [];
  try {
    dates = await fetch('data/dates.json?v=' + Date.now()).then(r => r.json());
  } catch (e) {}
  if (!Array.isArray(dates) || !dates.length) return;

  const yearDates = dates.filter(d => d >= '2026-06-01').reverse();
  const frames = [];
  for (let i = 0; i < yearDates.length; i += 7) frames.push(yearDates[i]);
  if (yearDates.length) frames.push(yearDates[yearDates.length - 1]);

  let idx = 0;
  monsoonAnimTimer = setInterval(() => {
    if (idx >= frames.length) idx = 0;
    if (typeof window.onDateSyncSelected === 'function') window.onDateSyncSelected(frames[idx]);
    idx++;
  }, 900);
}

export async function setDamDetailMapZoom(mode, btn) {
  damDetailMapZoomMode = mode;
  document.querySelectorAll('.dp-map-zoom-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  if (state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
    await renderDamDetailLocationMap(state.latestSnapshot.dams[state.currentDamSlug]);
  }
}

export async function renderDamDetailLocationMap(dam) {
  const container = document.getElementById('dpLocationMap');
  const coordsEl = document.getElementById('dpMapCoordsText');
  const gmapsEl = document.getElementById('dpGoogleMapsLink');
  const osmEl = document.getElementById('dpOsmLink');
  if (!container) return;
  if (typeof L === 'undefined') { showMapError(container, 'detail'); return; }
  if (L.Icon?.Default) L.Icon.Default.imagePath = 'vendor/images/';

  if (dam.lat == null || dam.lng == null) {
    container.innerHTML = `<div style="padding:36px;text-align:center;color:var(--text-muted);">${isMarathi() ? 'या धरणाचे अक्षांश-रेखांश उपलब्ध नाहीत.' : 'Coordinates unavailable for this reservoir.'}</div>`;
    return;
  }

  try {
    await ensureGeoJsonLoaded();
    const lat = Number(dam.lat);
    const lng = Number(dam.lng);
    if (coordsEl) coordsEl.innerText = `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
    if (gmapsEl) gmapsEl.href = `https://www.google.com/maps?q=${lat},${lng}`;
    if (osmEl) osmEl.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=12/${lat}/${lng}`;

    if (!damDetailMap) {
      container.innerHTML = '';
      damDetailMap = L.map(container, { center: [lat, lng], zoom: 9, scrollWheelZoom: false });
      updateMapTiles(damDetailMap, 'detail');
      damDetailLayerGroup = L.layerGroup().addTo(damDetailMap);
    } else {
      damDetailLayerGroup.clearLayers();
      setTimeout(() => damDetailMap.invalidateSize(), 50);
    }

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (state.geoJsonData) {
      L.geoJSON(state.geoJsonData, {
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
      marker.on('click', () => { if (typeof window.openDamPage === 'function') window.openDamPage(other.slug); });
      marker.addTo(damDetailLayerGroup);
    });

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

    if (damDetailMapZoomMode === 'state') damDetailMap.fitBounds(MH_BOUNDS, { padding: [12, 12] });
    else damDetailMap.setView([lat, lng], 9);
    setTimeout(() => damDetailMap.invalidateSize(), 80);
  } catch (err) {
    console.error('Detail map render error:', err);
    damDetailMap = null;
    showMapError(container, 'detail');
  }
}

export function copyDamCoords() {
  const txt = document.getElementById('dpMapCoordsText')?.innerText;
  if (txt && navigator.clipboard) {
    navigator.clipboard.writeText(txt);
    const btn = document.getElementById('dpCopyCoordsBtn');
    if (btn) { btn.innerText = isMarathi() ? 'कॉपी झाले!' : 'Copied!'; setTimeout(() => { btn.innerText = tr('dpCopyBtn'); }, 1400); }
  }
}

export function refreshMapsForTheme() {
  if (mhMap) { updateMapTiles(mhMap, 'main'); refreshMaharashtraMap(); }
  if (damDetailMap) {
    updateMapTiles(damDetailMap, 'detail');
    if (state.currentDamSlug && state.latestSnapshot?.dams?.[state.currentDamSlug]) {
      renderDamDetailLocationMap(state.latestSnapshot.dams[state.currentDamSlug]);
    }
  }
}

export function invalidateMaharashtraMapSize() {
  if (mhMap) {
    setTimeout(() => {
      mhMap.invalidateSize();
    }, 60);
  }
}

export function invalidateDetailMapSize() {
  if (damDetailMap) setTimeout(() => damDetailMap.invalidateSize(), 80);
}

export function syncMapLanguageLabels() {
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
}

export function getCurrentMapMode() {
  return currentMapMode;
}
