/**
 * Dedicated Dam Detail Page Module
 */

import {
  state, escapeHtml, getDamList, getStatusDetails,
  formatDateDisplay, ensureAnalyticsLoaded, formatVolumeNumber, formatVolumeAlts
} from './state.js';
import { isMarathi, tr, trDist, trBasin, trDamType, getDisplayDamName } from './i18n.js';
import { renderDamDetailTrendChart } from './charts.js';

export function renderDamDetailPage(dam, getMapModuleFn) {
  const pct = Number(dam.pct) || 0;
  const liveMCM = Number(dam.live_mcm) || 0;
  const designMCM = Number(dam.design_live_mcm) || 0;
  const lastYearPct = Number(dam.last_year_pct) || 0;
  const remainingMCM = Math.max(0, designMCM - liveMCM);
  const status = getStatusDetails(pct);

  const damDispName = getDisplayDamName(dam);
  const distDispName = trDist(dam.district);

  document.getElementById('breadDistrictLink').innerText = distDispName;
  document.getElementById('breadDamName').innerText = damDispName;
  document.getElementById('dpTitle').innerText = damDispName;
  const backDamName = document.getElementById('damBackCurrentName');
  if (backDamName) backDamName.innerText = damDispName;
  const talukaText = isMarathi() ? distDispName : (dam.taluka || dam.district);
  document.getElementById('dpSubtitle').innerText = isMarathi()
    ? `${talukaText} · ${trDamType(dam.type)} · महाराष्ट्र जलसंपदा विभाग थेट पाणीसाठा`
    : `${dam.taluka || dam.district} · ${trDamType(dam.type)} · Maharashtra WRD live storage`;

  const plainEl = document.getElementById('dpPlainSummary');
  if (plainEl) {
    const pctOne = pct.toFixed(1);
    if (lastYearPct > 0) {
      const diffPts = pct - lastYearPct;
      const absPts = Math.abs(diffPts).toFixed(1);
      if (isMarathi()) {
        const cmpPart = Math.abs(diffPts) < 0.1
          ? 'मागील वर्षीच्या तुलनेत जवळपास समान आहे'
          : (diffPts < 0 ? `मागील वर्षीपेक्षा ${absPts} गुणांनी कमी आहे` : `मागील वर्षीपेक्षा ${absPts} गुणांनी जास्त आहे`);
        plainEl.innerText = `${damDispName} धरण आज ${pctOne}% भरलेले आहे (${status.label}), आणि पाणीसाठा ${cmpPart}.`;
      } else {
        const cmpPart = Math.abs(diffPts) < 0.1
          ? 'about the same as last year'
          : (diffPts < 0 ? `${absPts} points lower than last year` : `${absPts} points higher than last year`);
        plainEl.innerText = `${damDispName} is ${pctOne}% full (${status.label}), ${cmpPart}.`;
      }
    } else {
      plainEl.innerText = isMarathi()
        ? `${damDispName} धरण आज ${pctOne}% भरलेले आहे (${status.label}).`
        : `${damDispName} is ${pctOne}% full (${status.label}).`;
    }
  }

  document.getElementById('dpCardDamName').innerText = damDispName;
  const pctElem = document.getElementById('dpCardPct');
  pctElem.innerText = `${pct.toFixed(2)}%`;
  pctElem.style.color = status.color;

  const fillBar = document.getElementById('dpCardProgressFill');
  fillBar.style.width = `${Math.min(100, pct)}%`;
  fillBar.style.backgroundColor = status.color;

  document.getElementById('dpCardStoredML').innerText = formatVolumeNumber(liveMCM);
  document.getElementById('dpCardStoredMCM').innerText = formatVolumeAlts(liveMCM);
  document.getElementById('dpCardCapacityML').innerText = formatVolumeNumber(designMCM);
  document.getElementById('dpCardCapacityMCM').innerText = formatVolumeAlts(designMCM);

  document.getElementById('dpCardTodayPct').innerText = `${pct.toFixed(2)}%`;
  document.getElementById('dpCardRemainingMCM').innerText = isMarathi()
    ? `पूर्ण भरण्यास ${formatVolumeNumber(remainingMCM)} शिल्लक`
    : `${formatVolumeNumber(remainingMCM)} to fill`;

  document.getElementById('dpCardLastYearPct').innerText = lastYearPct > 0 ? `${lastYearPct.toFixed(2)}%` : '—';
  const yoyDiffPP = pct - lastYearPct;
  const yoyPPElem = document.getElementById('dpCardYoYpp');
  const ptsWord = tr('pointsWord');
  if (lastYearPct > 0) {
    const sign = yoyDiffPP >= 0 ? '+' : '';
    const desc = isMarathi()
      ? (yoyDiffPP >= 0 ? 'मागील वर्षीपेक्षा जास्त' : 'मागील वर्षीपेक्षा कमी')
      : (yoyDiffPP >= 0 ? 'Higher YoY' : 'Lower YoY');
    yoyPPElem.innerText = `${sign}${yoyDiffPP.toFixed(2)} ${ptsWord} (${desc})`;
    yoyPPElem.style.color = yoyDiffPP >= 0 ? 'var(--accent-green-text)' : 'var(--accent-red-text)';
  } else {
    yoyPPElem.innerText = isMarathi() ? 'मागील वर्षाची तुलना उपलब्ध नाही' : 'Same-date comparison unavailable';
    yoyPPElem.style.color = 'var(--text-muted)';
  }

  const statusTag = document.getElementById('dpCardStatusTag');
  statusTag.innerText = isMarathi() ? status.label : status.label.toUpperCase();
  statusTag.className = `metric-status-tag ${status.textClass}`;
  statusTag.style.color = status.color;

  const dateFormatted = formatDateDisplay(dam.date || state.latestSnapshot.batch_date);
  document.getElementById('dpCardDateStamp').innerText = isMarathi()
    ? `दिनांक ${dateFormatted} पर्यंतची स्थिती`
    : `Data as of ${dateFormatted}`;

  document.getElementById('dpViewDistrictLink').innerText = isMarathi()
    ? `${distDispName} जिल्ह्यातील सर्व धरणे पहा >`
    : `View all ${dam.district} district dams >`;

  const photo = document.getElementById('dpImage');
  const svgPlaceholder = "data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22800%22%20height%3D%22500%22%20viewBox%3D%220%200%20800%20500%22%3E%3Crect%20width%3D%22100%25%22%20height%3D%22100%25%22%20fill%3D%22%23e2e8f0%22%2F%3E%3Cpath%20d%3D%22M360%20210h80v80h-80z%22%20fill%3D%22%2394a3b8%22%2F%3E%3Cpolygon%20points%3D%22400%2C170%20340%2C210%20460%2C210%22%20fill%3D%22%2364748b%22%2F%3E%3Ctext%20x%3D%22400%22%20y%3D%22320%22%20font-family%3D%22system-ui%2C%20sans-serif%22%20font-size%3D%2218%22%20font-weight%3D%22500%22%20fill%3D%22%23475569%22%20text-anchor%3D%22middle%22%3EPhoto%20not%20available%3C%2Ftext%3E%3Ctext%20x%3D%22400%22%20y%3D%22345%22%20font-family%3D%22system-ui%2C%20sans-serif%22%20font-size%3D%2213%22%20fill%3D%22%2394a3b8%22%20text-anchor%3D%22middle%22%3EAwaiting%20verified%20reservoir%20photography%3C%2Ftext%3E%3C%2Fsvg%3E";

  if (dam.image_url && dam.image_url.trim().length > 0) {
    photo.src = dam.image_url.trim();
    photo.alt = `${damDispName} Reservoir in ${distDispName} district, Maharashtra`;
    document.getElementById('dpPhotoCaption').innerText = isMarathi()
      ? `${damDispName} धरण (${dam.name_en}), ${distDispName}, महाराष्ट्र`
      : `${dam.name_en} Reservoir (${dam.name_mr || dam.name_en}), ${dam.district}, Maharashtra`;
  } else {
    photo.src = svgPlaceholder;
    photo.alt = isMarathi() ? `${damDispName} धरणाचे छायाचित्र उपलब्ध नाही` : `Photo not available for ${dam.name_en}`;
    document.getElementById('dpPhotoCaption').innerText = isMarathi()
      ? `छायाचित्र उपलब्ध नाही · ${damDispName} (${distDispName})`
      : `Photo not available · ${dam.name_en} (${dam.district})`;
  }

  const descElem = document.getElementById('dpDescription');
  if (dam.description && dam.description.trim().length > 0) {
    descElem.innerText = dam.description.trim();
    descElem.style.display = 'block';
  } else {
    descElem.innerText = '';
    descElem.style.display = 'none';
  }

  document.getElementById('dpSpecLocation').innerText = dam.taluka ? `${trDist(dam.district)} / ${dam.taluka}` : (trDist(dam.district) || '—');
  document.getElementById('dpSpecCity').innerText = dam.nearest_city || '—';
  document.getElementById('dpSpecRiver').innerText = dam.river ? (dam.river.toLowerCase().includes('river') ? dam.river : `${dam.river} ${isMarathi() ? 'नदी' : 'River'}`) : '—';
  document.getElementById('dpSpecBasin').innerText = dam.basin ? (isMarathi() ? `${trBasin(dam.basin)} नदी खोरे` : (dam.basin.toLowerCase().includes('basin') ? dam.basin : `${dam.basin} River Basin`)) : '—';
  document.getElementById('dpSpecYear').innerText = dam.year ? String(dam.year) : '—';

  if (dam.height_m && dam.length_m) document.getElementById('dpSpecDimensions').innerText = `${dam.height_m} m / ${Number(dam.length_m).toLocaleString('en-IN')} m`;
  else if (dam.height_m) document.getElementById('dpSpecDimensions').innerText = `${dam.height_m} m`;
  else if (dam.length_m) document.getElementById('dpSpecDimensions').innerText = `${Number(dam.length_m).toLocaleString('en-IN')} m`;
  else document.getElementById('dpSpecDimensions').innerText = '—';

  document.getElementById('dpSpecDead').innerText = dam.dead_mcm != null ? formatVolumeNumber(dam.dead_mcm) : '—';
  document.getElementById('dpSpecGross').innerText = dam.design_gross_mcm != null
    ? formatVolumeNumber(dam.design_gross_mcm)
    : (designMCM > 0 ? `${formatVolumeNumber(designMCM)} (${isMarathi() ? 'उपयुक्त' : 'Live'})` : '—');
  document.getElementById('dpSpecPurpose').innerText = dam.purpose || '—';

  const wikiWrap = document.getElementById('dpWikiLinkWrap');
  const wikiLink = document.getElementById('dpWikiLink');
  if (wikiWrap && wikiLink) {
    if (dam.wikipedia_url && dam.wikipedia_url.trim().length > 0) {
      wikiLink.href = dam.wikipedia_url.trim();
      wikiWrap.style.display = 'block';
    } else {
      wikiWrap.style.display = 'none';
    }
  }

  const dpChartHead = document.getElementById('dpChartHeading');
  if (dpChartHead) {
    dpChartHead.innerHTML = isMarathi()
      ? `<span id="dpChartDamName">${escapeHtml(damDispName)}</span> — पाणीसाठा कल`
      : `Water Storage Trends for <span id="dpChartDamName">${escapeHtml(damDispName)}</span>`;
  }
  state.seasonalDamMode = false;
  const sBtn = document.getElementById('dpSeasonalOverlayBtn');
  if (sBtn) sBtn.classList.remove('active');
  renderDamDetailTrendChart(dam.slug, state.currentDamDetailChartDays);

  renderDamDetailExtras(dam, getMapModuleFn);
  renderOtherDamsGrid(dam);
}

export async function renderDamDetailExtras(dam, getMapModuleFn) {
  if (!dam) return;
  await ensureAnalyticsLoaded();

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

  const pa = state.analyticsData?.per_dam?.[dam.slug];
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
    peakEl.innerText = pa?.hydro_max_pct != null ? `${pa.hydro_max_pct.toFixed(1)}% (${formatDateDisplay(pa.hydro_max_date)})` : '—';
  }
  if (rainEl) {
    rainEl.innerText = dam.rainfall_mm != null ? `${Number(dam.rainfall_mm).toFixed(1)} mm` : '—';
  }

  if (state.activeDamTab === 'map' && typeof getMapModuleFn === 'function') {
    const mapMod = await getMapModuleFn();
    await mapMod.renderDamDetailLocationMap(dam);
  }
}

export function renderOtherDamsGrid(activeDam) {
  const container = document.getElementById('dpOtherDamsGrid');
  const title = document.getElementById('dpOtherDamsTitle');
  if (!container || !title) return;

  title.innerText = isMarathi()
    ? `${trDist(activeDam.district)} जिल्ह्यातील इतर प्रमुख धरणे`
    : `Other major dams in ${activeDam.district}`;

  const allDams = getDamList();
  let others = allDams.filter(d => d.district === activeDam.district && d.slug !== activeDam.slug);
  if (others.length < 4) {
    const divOthers = allDams.filter(d => d.division === activeDam.division && d.slug !== activeDam.slug && !others.includes(d));
    others = [...others, ...divOthers];
  }
  others.sort((a, b) => (Number(b.live_mcm) || 0) - (Number(a.live_mcm) || 0));

  if (others.length === 0) {
    container.innerHTML = `<div style="grid-column: 1/-1; color: var(--text-muted);">${isMarathi() ? 'या जिल्ह्यात इतर प्रमुख धरणे नाहीत.' : 'No other major dams in this district.'}</div>`;
    return;
  }

  let html = '';
  others.forEach(d => {
    const pct = Number(d.pct) || 0;
    const status = getStatusDetails(pct);
    const dispName = getDisplayDamName(d);
    const mrSpan = !isMarathi() && d.name_mr && d.name_mr !== d.name_en ? `<span class="other-dam-mr">${escapeHtml(d.name_mr)}</span>` : '';
    html += `
      <div class="other-dam-pill" onclick="openDamPage('${escapeHtml(d.slug)}')">
        <div>
          <span class="other-dam-name">${escapeHtml(dispName)}</span>
          ${mrSpan}
        </div>
        <span class="other-dam-pct ${status.textClass}">${pct.toFixed(2)}%</span>
      </div>
    `;
  });
  container.innerHTML = html;
}
