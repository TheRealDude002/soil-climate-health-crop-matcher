// UI wiring: map + GPS, soil test form, results rendering.

import { CROPS, ZONES, MONTHS_LONG, cropById } from './crops.js';
import { rankCrops, scoreCrop, rainOnsetMonth, PARAM_INFO } from './scoring.js';
import { recommend, windowText } from './recommendations.js';
import { loadConditions, SOURCES, SOIL_KEYS } from './data.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (key, v) => (v == null ? '—' : Number(v).toFixed(PARAM_INFO[key].digits));

const state = { lat: null, lon: null, cond: null, ranking: null, manual: null };

/* ---------- Map and location ---------- */

const NIGERIA = [9.08, 8.68];
const map = L.map('map', { zoomControl: true, attributionControl: true }).setView(NIGERIA, 6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '© OpenStreetMap',
}).addTo(map);
let marker = null;

function setPin(lat, lon, zoom) {
  state.lat = lat;
  state.lon = lon;
  if (!marker) {
    marker = L.marker([lat, lon], { draggable: true, keyboard: true, title: 'Your farm' }).addTo(map);
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      setPin(p.lat, p.lng);
    });
  } else {
    marker.setLatLng([lat, lon]);
  }
  if (zoom) map.setView([lat, lon], zoom);
  $('pin-text').textContent = `Pin is at ${lat.toFixed(4)}, ${lon.toFixed(4)}. Drag it or tap the map if your field is somewhere else.`;
  $('check').disabled = false;
  try { localStorage.setItem('lastPin', JSON.stringify([lat, lon])); } catch { /* ignore */ }
}

map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));

$('gps').addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    setStatus('This phone cannot share its location. Tap the map to place the pin instead.', true);
    return;
  }
  const btn = $('gps');
  btn.disabled = true;
  btn.textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btn.disabled = false;
      btn.textContent = 'Use my location';
      setPin(pos.coords.latitude, pos.coords.longitude, 15);
      setStatus('');
    },
    (err) => {
      btn.disabled = false;
      btn.textContent = 'Use my location';
      const why = err.code === 1
        ? 'Location permission was blocked. Allow location for this site in your browser settings, or tap the map instead.'
        : 'Could not find your location. Move outside or tap the map to place the pin instead.';
      setStatus(why, true);
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
  );
});

try {
  const last = JSON.parse(localStorage.getItem('lastPin') || 'null');
  if (Array.isArray(last)) setPin(last[0], last[1], 13);
} catch { /* ignore */ }

function setStatus(msg, isError = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
}

/* ---------- Soil test form ---------- */

// Lab reports usually give N and OC in %, K in cmol/kg. Convert to the
// model's units: g/kg and mg/kg.
const SOIL_FIELDS = {
  ph: { min: 3, max: 10, toModel: (v) => v },
  n: { min: 0, max: 2, toModel: (v) => v * 10 },
  oc: { min: 0, max: 15, toModel: (v) => v * 10 },
  p: { min: 0, max: 500, toModel: (v) => v },
  k: { min: 0, max: 10, toModel: (v) => v * 391 },
};

function readSoilForm() {
  const form = $('soil-form');
  const manual = {};
  let any = false;
  let bad = [];
  for (const [key, f] of Object.entries(SOIL_FIELDS)) {
    const input = form.elements[key];
    const raw = input.value.trim().replace(',', '.');
    input.removeAttribute('aria-invalid');
    if (!raw) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < f.min || v > f.max) {
      input.setAttribute('aria-invalid', 'true');
      bad.push(input.closest('label').firstChild.textContent.trim());
      continue;
    }
    manual[key] = f.toModel(v);
    any = true;
  }
  const msg = $('soil-form-msg');
  if (bad.length) {
    msg.textContent = `Check these numbers: ${bad.join(', ')}. They look outside the usual range.`;
    msg.classList.add('is-error');
  } else {
    msg.textContent = any ? 'Your soil test will be used instead of the map estimate.' : '';
    msg.classList.remove('is-error');
  }
  return any ? manual : null;
}

function saveSoilForm() {
  const form = $('soil-form');
  const raw = {};
  for (const key of Object.keys(SOIL_FIELDS)) raw[key] = form.elements[key].value;
  try { localStorage.setItem('soilTestRaw', JSON.stringify(raw)); } catch { /* ignore */ }
}

(function restoreSoilForm() {
  try {
    const raw = JSON.parse(localStorage.getItem('soilTestRaw') || 'null');
    if (!raw) return;
    const form = $('soil-form');
    let any = false;
    for (const key of Object.keys(SOIL_FIELDS)) {
      if (raw[key]) { form.elements[key].value = raw[key]; any = true; }
    }
    if (any) $('soiltest').open = true;
    state.manual = readSoilForm();
  } catch { /* ignore */ }
})();

let rescoreTimer = null;
$('soil-form').addEventListener('input', () => {
  state.manual = readSoilForm();
  saveSoilForm();
  if (state.cond) {
    clearTimeout(rescoreTimer);
    rescoreTimer = setTimeout(runCheck, 700);
  }
});
$('soil-form').addEventListener('submit', (e) => e.preventDefault());
$('soil-clear').addEventListener('click', () => {
  $('soil-form').reset();
  state.manual = readSoilForm();
  saveSoilForm();
  if (state.cond) runCheck();
});

/* ---------- Check ---------- */

$('check').addEventListener('click', runCheck);

let checking = false;
async function runCheck() {
  if (state.lat == null || checking) return;
  checking = true;
  const btn = $('check');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  setStatus('Getting rainfall, temperature and soil for this spot…');
  try {
    const cond = await loadConditions(state.lat, state.lon, state.manual);
    state.cond = cond;
    state.ranking = rankCrops(cond);
    render();
    setStatus('');
    if (!$('results').dataset.shown) {
      $('results').dataset.shown = '1';
      $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    console.error(err);
    setStatus('Could not get rainfall and temperature for this spot. Check your internet connection and tap "Check this farm" again.', true);
  } finally {
    checking = false;
    btn.disabled = false;
    btn.textContent = 'Check this farm';
  }
}

/* ---------- Rendering ---------- */

function render() {
  $('results').hidden = false;
  renderFarm();
  renderList($('ranked'), state.ranking.rainfed, 'No rain-fed crops to show.');
  renderList($('irrigated'), state.ranking.irrigated, 'No dry-season crops for this zone.');
  renderOne();
}

function renderFarm() {
  const { climate, zone, soil, soilInfo } = state.cond;
  const onset = rainOnsetMonth(climate.rainMm);
  const soilFacts = SOIL_KEYS.map((k) => {
    const unit = PARAM_INFO[k].unit ? ` <small>${esc(PARAM_INFO[k].unit)}</small>` : '';
    return `<div><dt>${esc(PARAM_INFO[k].label)}</dt><dd>${fmt(k, soil[k])}${soil[k] != null ? unit : ''}</dd></div>`;
  }).join('');

  const bySource = {};
  for (const k of SOIL_KEYS) {
    const s = soilInfo.sources[k];
    if (s) (bySource[s] ||= []).push(k === 'ph' ? 'pH' : PARAM_INFO[k].label.toLowerCase());
  }
  const usedAll = soilInfo.used.length === 1 && Object.keys(soilInfo.sources).length === 5;
  let sourceText;
  let warn = false;
  if (!soilInfo.used.length) {
    sourceText = 'No soil data was found for this spot, so crops are scored on climate only. Enter a soil test above for a full result.';
    warn = true;
  } else if (usedAll) {
    const s = SOURCES[soilInfo.used[0]];
    sourceText = `Soil: ${s.label} — ${s.detail}.`;
  } else {
    sourceText = 'Soil: ' + soilInfo.used.map((id) => `${SOURCES[id].label} (${bySource[id].join(', ')})`).join('; ') + '.';
  }
  if (soilInfo.used.includes('regional') || soilInfo.used.includes('grid')) warn = true;
  if (soilInfo.primary !== 'test' && soilInfo.used.length) sourceText += ' This is a modelled estimate, not a lab test of your field.';

  $('farm').innerHTML = `
    <h2>Your farm</h2>
    <dl class="facts">
      <div><dt>Zone</dt><dd class="zone">${esc(ZONES[zone].name)}</dd></div>
      <div><dt>Rains usually start</dt><dd>${onset ? esc(MONTHS_LONG[onset - 1]) : '—'}</dd></div>
      <div><dt>Rain per year</dt><dd>${Math.round(climate.annualRain).toLocaleString()} <small>mm</small></dd></div>
      <div><dt>Average temperature</dt><dd>${climate.meanTemp.toFixed(1)} <small>°C</small></dd></div>
      ${soilFacts}
    </dl>
    <p class="source${warn ? ' is-warn' : ''}">${esc(sourceText)}</p>`;
}

function renderList(ol, results, emptyText) {
  ol.innerHTML = '';
  if (!results.length) {
    ol.innerHTML = `<li class="empty">${esc(emptyText)}</li>`;
    return;
  }
  for (const r of results) {
    const li = document.createElement('li');
    li.appendChild(card(r));
    ol.appendChild(li);
  }
}

const FIT = (p) => {
  if (p.status === 'irrigated') return ['dot--none', 'Irrigated'];
  if (p.score == null) return ['dot--none', 'No data'];
  if (p.score >= 1) return ['dot--ok', 'Good'];
  if (p.score >= 0.9) return ['dot--ok', 'Close'];
  if (p.score >= 0.5) return ['dot--part', 'Fair'];
  return ['dot--bad', 'Poor'];
};

function idealText(p) {
  const d = PARAM_INFO[p.key].digits;
  const u = PARAM_INFO[p.key].unit ? ` ${PARAM_INFO[p.key].unit}` : '';
  if (p.ideal[1] == null) return `${p.ideal[0]}+${u}`;
  return `${Number(p.ideal[0]).toFixed(d)}–${Number(p.ideal[1]).toFixed(d)}${u}`;
}

function capText(r) {
  if (!r.cap) return '';
  const what = PARAM_INFO[r.cap.key].label.toLowerCase();
  if (r.cap.reason === 'needs-lime') return 'Marked Moderate: the soil is too acidic or alkaline for this crop until it is corrected (see below).';
  return r.cap.reason === 'hard-fail'
    ? `Marked Low: ${what} is outside what this crop can survive.`
    : `Marked Low: ${what} is a poor match, and inputs cannot fix it.`;
}

let cardSeq = 0;
function card(r, open = false) {
  const crop = cropById(r.cropId);
  const id = `crop-${++cardSeq}`;
  const el = document.createElement('article');
  el.className = `crop is-${r.label}`;
  const pct = Math.round(r.composite * 100);
  const recs = recommend(r, state.ranking.rainfed);
  const rows = r.params.map((p) => {
    const [dot, txt] = FIT(p);
    const u = PARAM_INFO[p.key].unit && p.value != null ? ` ${PARAM_INFO[p.key].unit}` : '';
    return `<tr><td>${esc(PARAM_INFO[p.key].label)}</td><td class="num">${fmt(p.key, p.value)}${esc(u)}</td><td class="num">${esc(idealText(p))}</td><td class="num"><span class="dot ${dot}"></span>${txt}</td></tr>`;
  }).join('');
  const recHtml = recs.length
    ? `<ul class="recs">${recs.map((x) => `<li class="rec rec--${x.kind}"><strong>${esc(x.title)}</strong><p>${esc(x.text)}</p></li>`).join('')}</ul>`
    : '<p class="empty">Nothing to fix — conditions match this crop well.</p>';

  el.innerHTML = `
    <button class="crop__head" type="button" aria-expanded="${open}" aria-controls="${id}">
      <span class="crop__name">${esc(crop.name)}<span class="crop__local">${esc(crop.local)}</span></span>
      <span class="pill">${esc(r.label)}</span>
      <span class="meter" role="img" aria-label="Suitability score ${pct} out of 100"><span style="width:${Math.max(3, pct)}%"></span></span>
      <span class="crop__when">Plant ${esc(windowText(r.window))}, ${esc(r.window.label.toLowerCase())}</span>
    </button>
    <div class="crop__body" id="${id}" ${open ? '' : 'hidden'}>
      ${r.cap ? `<p class="why">${esc(capText(r))}</p>` : ''}
      <h4>Best planting time</h4>
      <p>${esc(windowText(r.window))} (${esc(r.window.label.toLowerCase())}). The crop takes about ${crop.cycleMonths} months, so the season scored here runs ${esc(MONTHS_LONG[r.season.months[0]])} to ${esc(MONTHS_LONG[r.season.months[r.season.months.length - 1]])}.</p>
      <h4>How your farm matches</h4>
      <table class="factors">
        <thead><tr><th>Factor</th><th>Your farm</th><th>Crop needs</th><th>Fit</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <h4>What to do</h4>
      ${recHtml}
      <p class="hint">Score ${pct} out of 100.</p>
    </div>`;
  const head = el.querySelector('.crop__head');
  head.addEventListener('click', () => {
    const isOpen = head.getAttribute('aria-expanded') === 'true';
    head.setAttribute('aria-expanded', String(!isOpen));
    el.querySelector('.crop__body').hidden = isOpen;
  });
  return el;
}

/* ---------- Single-crop view ---------- */

const pick = $('crop-pick');
pick.innerHTML = '<option value="">Choose a crop…</option>' +
  CROPS.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
pick.addEventListener('change', renderOne);

function renderOne() {
  const out = $('one-result');
  out.innerHTML = '';
  const crop = cropById(pick.value);
  if (!crop || !state.cond) return;
  const { rainfed, irrigated } = scoreCrop(crop, state.cond);
  if (rainfed) out.appendChild(card(rainfed, true));
  if (irrigated) {
    const h = document.createElement('h3');
    h.className = 'sub';
    h.textContent = rainfed ? 'Or in the dry season, with irrigation' : 'Dry season, with irrigation';
    out.appendChild(h);
    out.appendChild(card(irrigated, !rainfed));
  }
}

/* ---------- Tabs ---------- */

const tabs = [$('tab-best'), $('tab-one')];
function selectTab(tab) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') selectTab(tabs[(i + 1) % 2]);
  });
});

/* ---------- Offline shell ---------- */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
}
