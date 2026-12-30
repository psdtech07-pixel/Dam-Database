/**
 * "My City's Water" Selector & Bilingual WhatsApp Share Card Module
 */

import {
  state, escapeHtml, getStatusDetails, formatDateDisplay,
  formatVolumeNumber, formatVolumeAlts
} from './state.js';
import { isMarathi, tr, getDisplayDamName } from './i18n.js';

export const CITY_SUPPLY_PRESETS = [
  { id: 'pune', name_en: 'Pune', name_mr: 'पुणे', slugs: ['khadakwasla', 'panshet', 'varasgaon', 'temghar'] },
  { id: 'pcmc', name_en: 'Pimpri-Chinchwad', name_mr: 'पिंपरी-चिंचवड', slugs: ['pavana', 'chaskaman'] },
  { id: 'mumbai', name_en: 'Mumbai', name_mr: 'मुंबई', slugs: ['bhatsa', 'middle-vaitarna', 'modak-sagar', 'tansa', 'upper-vaitarna'] },
  { id: 'thane_mmr', name_en: 'Thane & Kalyan-Badlapur', name_mr: 'ठाणे व कल्याण-बदलापूर', slugs: ['barvi', 'bhatsa', 'tansa'] },
  { id: 'nashik', name_en: 'Nashik', name_mr: 'नाशिक', slugs: ['gangapur', 'darna', 'mukane'] },
  { id: 'sambhajinagar', name_en: 'Chhatrapati Sambhajinagar', name_mr: 'छत्रपती संभाजीनगर', slugs: ['jayakwadi'] },
  { id: 'nagpur', name_en: 'Nagpur', name_mr: 'नागपूर', slugs: ['totladoh', 'kamthi-khairy', 'wadgaon'] },
  { id: 'solapur', name_en: 'Solapur', name_mr: 'सोलापूर', slugs: ['bhima-ujjani'] },
  { id: 'kolhapur', name_en: 'Kolhapur', name_mr: 'कोल्हापूर', slugs: ['radhanagari', 'dudhganga'] },
  { id: 'amravati', name_en: 'Amravati', name_mr: 'अमरावती', slugs: ['upper-wardha'] },
  { id: 'jalgaon', name_en: 'Jalgaon', name_mr: 'जळगाव', slugs: ['waghur', 'upper-tapi-hatnur', 'girna'] },
  { id: 'nanded', name_en: 'Nanded', name_mr: 'नांदेड', slugs: ['vishnupuri', 'yeldari'] },
  { id: 'latur', name_en: 'Latur', name_mr: 'लातूर', slugs: ['manjara', 'lower-terna'] },
  { id: 'ahilyanagar', name_en: 'Ahilyanagar', name_mr: 'अहिल्यानगर', slugs: ['mula', 'bhandardara'] },
  { id: 'akola', name_en: 'Akola', name_mr: 'अकोला', slugs: ['katepurna'] },
];

export function getSavedCityId() {
  if (typeof window !== 'undefined') {
    const q = new URLSearchParams(window.location.search).get('city');
    if (q && CITY_SUPPLY_PRESETS.some(c => c.id === q)) return q;
  }
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem('selected_city_id');
    if (saved && CITY_SUPPLY_PRESETS.some(c => c.id === saved)) return saved;
  }
  return 'pune';
}

export function setSelectedCity(cityId) {
  const valid = CITY_SUPPLY_PRESETS.some(c => c.id === cityId) ? cityId : 'pune';
  state.selectedCityId = valid;
  if (typeof localStorage !== 'undefined') localStorage.setItem('selected_city_id', valid);
  renderCityWaterSection();
}

export function getCityDisplayName(city) {
  return isMarathi() ? city.name_mr : city.name_en;
}

export function computeCityWaterSummary(cityId = state.selectedCityId || getSavedCityId()) {
  const city = CITY_SUPPLY_PRESETS.find(c => c.id === cityId) || CITY_SUPPLY_PRESETS[0];
  const damMap = state.latestSnapshot?.dams || {};
  const dams = city.slugs.map(s => damMap[s]).filter(Boolean);

  let liveMCM = 0;
  let designMCM = 0;
  let lyNum = 0;
  let lyDen = 0;

  dams.forEach(d => {
    const live = Number(d.live_mcm) || 0;
    const des = Number(d.design_live_mcm) || 0;
    liveMCM += live;
    designMCM += des;
    if (d.last_year_pct != null && Number(d.last_year_pct) > 0 && des > 0) {
      lyNum += Number(d.last_year_pct) * des;
      lyDen += des;
    }
  });

  const pct = designMCM > 0 ? (liveMCM / designMCM) * 100 : 0;
  const lastYearPct = lyDen > 0 ? (lyNum / lyDen) : null;
  const diffPoints = lastYearPct !== null ? (pct - lastYearPct) : null;
  const status = getStatusDetails(pct);
  const reportIso = state.latestSnapshot?.batch_date || '';
  const reportDate = formatDateDisplay(reportIso);

  return { city, dams, liveMCM, designMCM, pct, lastYearPct, diffPoints, status, reportDate };
}

export function buildCityWhatsAppShareText(summary) {
  const cityName = getCityDisplayName(summary.city);
  const pctStr = `${summary.pct.toFixed(1)}%`;
  const ptsWord = tr('pointsWord');
  const damNames = summary.dams.map(d => getDisplayDamName(d)).join(', ');
  const storedStr = formatVolumeNumber(summary.liveMCM);
  const capStr = formatVolumeNumber(summary.designMCM);
  const shareUrl = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}?city=${summary.city.id}`
    : '';

  let changeLine;
  if (summary.diffPoints === null) {
    changeLine = isMarathi() ? 'मागील वर्षाचा डेटा उपलब्ध नाही' : 'Last-year baseline unavailable';
  } else if (Math.abs(summary.diffPoints) < 0.1) {
    changeLine = isMarathi() ? 'मागील वर्षाइतकाच साठा' : 'About the same as last year';
  } else {
    const absPts = Math.abs(summary.diffPoints).toFixed(1);
    changeLine = isMarathi()
      ? (summary.diffPoints < 0 ? `मागील वर्षीपेक्षा ${absPts} ${ptsWord} कमी` : `मागील वर्षीपेक्षा ${absPts} ${ptsWord} जास्त`)
      : (summary.diffPoints < 0 ? `${absPts} ${ptsWord} lower than last year` : `${absPts} ${ptsWord} higher than last year`);
  }

  if (isMarathi()) {
    return [
      `माझ्या शहराचा पाणीसाठा — ${cityName}`,
      `• एकत्रित साठा: ${pctStr} (${summary.status.label})`,
      `• मागील वर्षीशी तुलना: ${changeLine}`,
      `• उपलब्ध पाणी: ${storedStr} (क्षमता: ${capStr})`,
      `• मुख्य धरणे: ${damNames}`,
      `• अहवाल दिनांक: ${summary.reportDate}`,
      shareUrl ? `थेट डॅशबोर्ड: ${shareUrl}` : ''
    ].filter(Boolean).join('\n');
  }

  return [
    `${cityName} Water Storage Update`,
    `• Combined Storage: ${pctStr} full (${summary.status.label})`,
    `• Year-on-Year Change: ${changeLine}`,
    `• Stored Water: ${storedStr} (Capacity: ${capStr})`,
    `• Supply Dams: ${damNames}`,
    `• Report Date: ${summary.reportDate}`,
    shareUrl ? `Live Dashboard: ${shareUrl}` : ''
  ].filter(Boolean).join('\n');
}

export function populateCityWaterSelect() {
  const sel = document.getElementById('myCitySelect');
  if (!sel) return;
  const currentId = state.selectedCityId || getSavedCityId();
  state.selectedCityId = currentId;
  sel.innerHTML = CITY_SUPPLY_PRESETS.map(c =>
    `<option value="${c.id}" ${c.id === currentId ? 'selected' : ''}>${escapeHtml(getCityDisplayName(c))}</option>`
  ).join('');
  sel.value = currentId;
}

export function renderCityWaterSection() {
  populateCityWaterSelect();
  const bodyEl = document.getElementById('cityWaterCardBody');
  const sharePreviewEl = document.getElementById('cityShareCardPreview');
  const waLinkEl = document.getElementById('cityWhatsappShareLink');
  if (!bodyEl || !state.latestSnapshot) return;

  const summary = computeCityWaterSummary(state.selectedCityId);
  const { city, dams, liveMCM, designMCM, pct, diffPoints, status, reportDate } = summary;
  const cityName = getCityDisplayName(city);
  const ptsWord = tr('pointsWord');

  let yoyLine;
  let yoyCls = 'yoy-neutral';
  if (diffPoints === null) {
    yoyLine = isMarathi() ? 'मागील वर्षाची तुलना उपलब्ध नाही' : 'Last-year comparison unavailable';
  } else if (Math.abs(diffPoints) < 0.1) {
    yoyLine = isMarathi() ? 'मागील वर्षाएवढाच साठा' : 'Same as last year';
  } else {
    const absPts = Math.abs(diffPoints).toFixed(1);
    yoyCls = diffPoints < 0 ? 'yoy-down' : 'yoy-up';
    yoyLine = isMarathi()
      ? (diffPoints < 0 ? `मागील वर्षीपेक्षा ${absPts} ${ptsWord} कमी` : `मागील वर्षीपेक्षा ${absPts} ${ptsWord} जास्त`)
      : (diffPoints < 0 ? `${absPts} ${ptsWord} lower than last year` : `${absPts} ${ptsWord} higher than last year`);
  }

  const chipsHtml = dams.map(d => {
    const st = getStatusDetails(Number(d.pct) || 0);
    return `<button type="button" class="cluster-chip" onclick="openDamPage('${escapeHtml(d.slug)}')">${escapeHtml(getDisplayDamName(d))} <strong style="color:${st.color};">${Number(d.pct).toFixed(0)}%</strong></button>`;
  }).join('');

  bodyEl.innerHTML = `
    <div class="city-metric-head">
      <div>
        <h3 class="city-card-title">${escapeHtml(cityName)}</h3>
        <span class="city-report-date">${isMarathi() ? 'अहवाल दिनांक:' : 'Report date:'} ${escapeHtml(reportDate)}</span>
      </div>
      <div class="city-pct-wrap">
        <span class="city-big-pct" style="color:${status.color};">${pct.toFixed(1)}%</span>
        <span class="status-word-badge ${status.textClass}">${escapeHtml(status.label)}</span>
      </div>
    </div>
    <div class="card-progress-bar" style="margin: 12px 0;">
      <div class="card-progress-fill ${status.textClass}" style="width:${Math.min(100, pct)}%;"></div>
    </div>
    <div class="city-yoy-row ${yoyCls}">${escapeHtml(yoyLine)}</div>
    <div class="city-vol-row">
      <span><strong>${escapeHtml(formatVolumeNumber(liveMCM))}</strong> / ${escapeHtml(formatVolumeNumber(designMCM))}</span>
      <span class="city-vol-alts">${escapeHtml(formatVolumeAlts(liveMCM))}</span>
    </div>
    <div class="city-dams-label">${isMarathi() ? 'पुरवठा धरणे:' : 'Combined supply dams:'}</div>
    <div class="cluster-members">${chipsHtml}</div>
  `;

  const msg = buildCityWhatsAppShareText(summary);
  if (sharePreviewEl) {
    sharePreviewEl.innerText = msg;
  }
  if (waLinkEl) {
    waLinkEl.href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }
}

export function copyCityShareText() {
  const summary = computeCityWaterSummary(state.selectedCityId);
  const msg = buildCityWhatsAppShareText(summary);
  if (navigator.clipboard) navigator.clipboard.writeText(msg);
  const btn = document.getElementById('cityCopyShareBtn');
  if (btn) {
    btn.innerText = isMarathi() ? 'कॉपी झाले!' : 'Copied!';
    setTimeout(() => { btn.innerText = tr('cityCopyShareBtn'); }, 1500);
  }
}
