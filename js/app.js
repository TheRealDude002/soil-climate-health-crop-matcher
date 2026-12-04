// UI wiring: map + GPS, soil test form, season calendar, ranked crops, search.

import { ZONES, MONTHS, MONTHS_LONG, registerCrops, allCrops, cropById } from './crops.js';
import { rankCrops, scoreCrop, rainOnsetMonth, PARAM_INFO } from './scoring.js';
import { recommend, windowText } from './recommendations.js';
import { loadConditions, SOURCES, SOIL_KEYS } from './data.js';
import { loadCommon, loadExtended, searchCrops, GROUP_NAMES } from './extended.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (key, v) => (v == null ? '—' : Number(v).toFixed(PARAM_INFO[key].digits));
const PAGE = 10;

const state = {
  lat: null, lon: null, cond: null, manual: null,
  ranking: null,          // { rainfed, irrigated } for the current pool
  wide: false,            // "rank more crops" pressed
  group: 'all',
  shown: PAGE,
};

/* ---------- Map and location ---------- */

const NIGERIA = [9.08, 8.68];
const map = L.map('map', { zoomControl: true, attributionControl: true }).setView(NIGERIA, 6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
let marker = null;

function setPin(lat, lon, zoom) {
  state.lat = lat;
  state.lon = lon;
  if (!marker) {
    marker = L.marker([lat, lon], { draggable: true, keyboard: true, title: 'Your farm' }).addTo(map);
    marker.on('dragend', () => { const p = marker.getLatLng(); setPin(p.lat, p.lng); });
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
      setStatus(err.code === 1
        ? 'Location permission was blocked. Allow location for this site in your browser settings, or tap the map instead.'
        : 'Could not find your location. Move outside or tap the map to place the pin instead.', true);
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

// Lab reports usually give N and OC in %, K in cmol/kg. Convert to g/kg and mg/kg.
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
  const bad = [];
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
  if (state.cond) { clearTimeout(rescoreTimer); rescoreTimer = setTimeout(runCheck, 700); }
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
    const [cond, common] = await Promise.all([loadConditions(state.lat, state.lon, state.manual), loadCommon()]);
    registerCrops(common);
    state.cond = cond;
    state.shown = PAGE;
    rerank();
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

/** Ranking pool: detailed + common Nigerian crops, plus widely grown crops once "rank more" is on. */
function pool() {
  return allCrops().filter((c) => c.tier !== 'extended' || c.common
    || (state.wide && c.major && !['fodder', 'other'].includes(c.group)));
}

function rerank() {
  state.ranking = rankCrops(state.cond, pool());
}

/* ---------- Rendering ---------- */

function render() {
  $('results').hidden = false;
  renderYear();
  renderGroups();
  renderRanked();
  renderList($('irrigated'), state.ranking.irrigated, 'No dry-season crops for this zone.');
  renderFound();
}

// Rough topsoil bands for the summary chips (crop-specific needs are in each crop's detail).
const SOIL_STATUS = {
  ph: (v) => (v < 5.5 ? ['Acidic', 'warn'] : v > 7.5 ? ['Alkaline', 'warn'] : ['Good', 'ok']),
  n: (v) => (v < 1 ? ['Low', 'bad'] : v < 2 ? ['Medium', 'warn'] : ['High', 'ok']),
  oc: (v) => (v < 10 ? ['Low', 'bad'] : v < 20 ? ['Medium', 'warn'] : ['High', 'ok']),
  p: (v) => (v < 10 ? ['Low', 'bad'] : v < 20 ? ['Medium', 'warn'] : ['High', 'ok']),
  k: (v) => (v < 80 ? ['Low', 'bad'] : v < 150 ? ['Medium', 'warn'] : ['High', 'ok']),
};
const SOIL_SHORT = { ph: 'pH', n: 'Nitrogen', oc: 'Organic carbon', p: 'Phosphorus', k: 'Potassium' };

function renderYear() {
  const { climate, zone, soil, soilInfo } = state.cond;
  const onset = rainOnsetMonth(climate.rainMm);
  const max = Math.max(...climate.rainMm, 1);
  const bars = climate.rainMm.map((mm, i) => {
    const h = Math.max(2, Math.round((mm / max) * 100));
    return `<div class="month${onset === i + 1 ? ' is-onset' : ''}"><span class="month__bar" style="height:${h}%"></span><span class="month__name">${MONTHS[i][0]}</span></div>`;
  }).join('');
  const rainList = climate.rainMm.map((mm, i) => `${MONTHS[i]} ${Math.round(mm)} mm`).join(', ');

  const chips = SOIL_KEYS.map((k) => {
    const v = soil[k];
    if (v == null) return `<li class="chip chip--none">${SOIL_SHORT[k]} <b>no data</b></li>`;
    const [word, tone] = SOIL_STATUS[k](v);
    const unit = PARAM_INFO[k].unit ? ` ${PARAM_INFO[k].unit}` : '';
    return `<li class="chip chip--${tone}">${SOIL_SHORT[k]} ${fmt(k, v)}${esc(unit)} <b>${word}</b></li>`;
  }).join('');

  const bySource = {};
  for (const k of SOIL_KEYS) {
    const s = soilInfo.sources[k];
    if (s) (bySource[s] ||= []).push(k === 'ph' ? 'pH' : PARAM_INFO[k].label.toLowerCase());
  }
  let sourceText;
  let warn = false;
  if (!soilInfo.used.length) {
    sourceText = 'No soil data was found for this spot, so crops are scored on climate only. Enter a soil test above for a full result.';
    warn = true;
  } else if (soilInfo.used.length === 1 && Object.keys(soilInfo.sources).length === 5) {
    const s = SOURCES[soilInfo.used[0]];
    sourceText = `Soil from ${s.label}: ${s.detail}.`;
  } else {
    sourceText = 'Soil from ' + soilInfo.used.map((id) => `${SOURCES[id].label} (${bySource[id].join(', ')})`).join('; ') + '.';
  }
  if (soilInfo.used.includes('regional') || soilInfo.used.includes('grid')) warn = true;
  if (soilInfo.primary !== 'test' && soilInfo.used.length) sourceText += ' A modelled estimate, not a lab test of your field.';

  $('year').innerHTML = `
    <h2>Your farm's year</h2>
    <p class="year__lede">${onset ? `Rains usually start in <strong>${esc(MONTHS_LONG[onset - 1])}</strong>. ` : ''}About <strong>${Math.round(climate.annualRain).toLocaleString()} mm</strong> of rain a year, averaging <strong>${climate.meanTemp.toFixed(1)} °C</strong>.</p>
    <div class="cal">
      <span class="cal__gutter" aria-hidden="true">Rain</span>
      <div class="months" role="img" aria-label="Average rain each month: ${esc(rainList)}">${bars}</div>
    </div>
    <p class="year__zone">${esc(ZONES[zone].name)}</p>
    <h3 class="year__h">Topsoil</h3>
    <ul class="chips">${chips}</ul>
    <p class="source${warn ? ' is-warn' : ''}">${esc(sourceText)}</p>`;
}

function renderGroups() {
  const groups = new Set(state.ranking.rainfed.map((r) => r.crop.group).filter(Boolean));
  const order = Object.keys(GROUP_NAMES).filter((g) => groups.has(g));
  if (state.group !== 'all' && !groups.has(state.group)) state.group = 'all';
  $('groups').innerHTML = [['all', 'All crops'], ...order.map((g) => [g, GROUP_NAMES[g]])]
    .map(([g, label]) => `<button type="button" class="group" data-group="${g}" aria-pressed="${state.group === g}">${esc(label)}</button>`)
    .join('');
}

$('groups').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-group]');
  if (!b) return;
  state.group = b.dataset.group;
  state.shown = PAGE;
  renderGroups();
  renderRanked();
});

function renderRanked() {
  const list = state.ranking.rainfed.filter((r) => state.group === 'all' || r.crop.group === state.group);
  renderList($('ranked'), list.slice(0, state.shown), 'No crops of this kind to show.');
  const left = list.length - state.shown;
  const more = $('show-more');
  more.hidden = left <= 0;
  more.textContent = `Show ${Math.min(PAGE, left)} more of ${list.length}`;
  $('rank-more').hidden = state.wide;
}

$('show-more').addEventListener('click', () => {
  state.shown += PAGE;
  renderRanked();
});

$('rank-more').addEventListener('click', async () => {
  const btn = $('rank-more');
  btn.disabled = true;
  $('more-msg').textContent = 'Loading the full crop list…';
  const ext = await loadExtended();
  btn.disabled = false;
  if (!ext.length) {
    $('more-msg').textContent = 'Could not load the full crop list. Check your connection and try again.';
    return;
  }
  registerCrops(ext);
  state.wide = true;
  rerank();
  renderGroups();
  renderRanked();
  $('more-msg').textContent = `Now ranking ${state.ranking.rainfed.length} crops, including widely grown crops from the FAO EcoCrop database.`;
});

function renderList(ol, results, emptyText) {
  ol.innerHTML = '';
  if (!results.length) {
    ol.innerHTML = `<li class="empty">${esc(emptyText)}</li>`;
    return;
  }
  results.forEach((r, i) => ol.appendChild(row(r, i + 1)));
}

/** 12 cells, Jan–Dec: plant / growing / year-round. Lines up with the rain bars above. */
function strip(r) {
  const cells = Array(12).fill('');
  if (r.crop.perennial) cells.fill('year');
  else for (const m of r.season.months) cells[m] = 'grow';
  let m = r.window.start - 1;
  const end = r.window.end - 1;
  for (let guard = 0; guard < 12; guard++) {
    cells[m] = 'plant';
    if (m === end) break;
    m = (m + 1) % 12;
  }
  return `<span class="strip" aria-hidden="true">${cells.map((c) => `<span class="strip__m${c ? ` strip__m--${c}` : ''}"></span>`).join('')}</span>`;
}

function whenText(r) {
  if (r.crop.perennial) return `Plant at the start of the rains (${MONTHS_LONG[r.window.start - 1]})`;
  return `Plant ${windowText(r.window)}${r.irrigated ? ', with irrigation' : ''}`;
}

const FIT = (p) => {
  if (p.status === 'irrigated') return ['none', 'Irrigated'];
  if (p.status === 'norange') return ['none', 'Not rated'];
  if (p.score == null) return ['none', 'No data'];
  if (p.score >= 1) return ['ok', 'Good'];
  if (p.score >= 0.9) return ['ok', 'Close'];
  if (p.score >= 0.5) return ['warn', 'Fair'];
  return ['bad', 'Poor'];
};

function needText(p) {
  if (!p.range) return 'no figure for this crop';
  const d = PARAM_INFO[p.key].digits;
  const u = PARAM_INFO[p.key].unit ? ` ${PARAM_INFO[p.key].unit}` : '';
  if (p.ideal[1] == null) return `needs ${p.ideal[0]}+${u}`;
  return `needs ${Number(p.ideal[0]).toFixed(d)}–${Number(p.ideal[1]).toFixed(d)}${u}`;
}

function factorLabel(r, key) {
  if (key === 'rain') return r.crop.rainBasis === 'annual' ? 'Rain per year' : 'Rain in season';
  if (key === 'temp') return r.crop.perennial ? 'Temperature, year' : 'Temperature, season';
  return PARAM_INFO[key].label;
}

function capText(r) {
  if (!r.cap) return '';
  if (r.cap.reason === 'needs-lime') return 'Marked Moderate: the soil is too acidic or alkaline for this crop until it is corrected (see below).';
  const what = factorLabel(r, r.cap.key).toLowerCase();
  return r.cap.reason === 'hard-fail'
    ? `Marked Low: ${what} is outside what this crop can survive.`
    : `Marked Low: ${what} is a poor match, and inputs cannot fix it.`;
}

let rowSeq = 0;
function row(r, rank, open = false) {
  const crop = r.crop;
  const id = `crop-${++rowSeq}`;
  const li = document.createElement('li');
  li.className = `row is-${r.label}`;
  const recs = recommend(r, state.ranking.rainfed);
  const pct = Math.round(r.composite * 100);
  const general = crop.tier === 'extended';

  const factors = r.params.map((p) => {
    const [tone, word] = FIT(p);
    const u = PARAM_INFO[p.key].unit && p.value != null ? ` ${PARAM_INFO[p.key].unit}` : '';
    return `<li class="factor"><span class="factor__name">${esc(factorLabel(r, p.key))}</span><span class="fit fit--${tone}">${word}</span><span class="factor__val">${fmt(p.key, p.value)}${esc(u)}, ${esc(needText(p))}</span></li>`;
  }).join('');

  const recHtml = recs.length
    ? `<ul class="recs">${recs.map((x) => `<li class="rec rec--${x.kind}"><strong>${esc(x.title)}</strong><p>${esc(x.text)}</p></li>`).join('')}</ul>`
    : '<p class="empty">Nothing to fix: conditions match this crop well.</p>';

  const seasonText = crop.perennial
    ? 'This is a tree or long-lived crop, so it is judged on the whole year\'s rain and temperature.'
    : `It takes about ${crop.cycleMonths} months, so the season judged here runs ${MONTHS_LONG[r.season.months[0]]} to ${MONTHS_LONG[r.season.months[r.season.months.length - 1]]}.`;

  li.innerHTML = `
    <button class="row__head" type="button" aria-expanded="${open}" aria-controls="${id}">
      <span class="row__rank">${rank ?? ''}</span>
      <span class="row__main">
        <span class="row__title"><span class="row__name">${esc(crop.name)}</span><span class="pill">${esc(r.label)}</span></span>
        ${crop.local ? `<span class="row__local">${esc(crop.local)}</span>` : ''}
        ${strip(r)}
        <span class="row__when">${esc(whenText(r))}${general ? ' <span class="tag">General estimate</span>' : ''}</span>
      </span>
    </button>
    <div class="row__body" id="${id}" ${open ? '' : 'hidden'}>
      ${r.cap ? `<p class="why">${esc(capText(r))}</p>` : ''}
      <h4>When to plant</h4>
      <p>${esc(whenText(r))}. ${esc(seasonText)}</p>
      <h4>How your farm matches</h4>
      <ul class="factors">${factors}</ul>
      <h4>What to do</h4>
      ${recHtml}
      <p class="hint">Score ${pct} out of 100.${general ? ` General estimate from FAO EcoCrop for ${esc(crop.sci)}; not checked for Nigerian varieties.` : ''}</p>
    </div>`;
  const head = li.querySelector('.row__head');
  head.addEventListener('click', () => {
    const isOpen = head.getAttribute('aria-expanded') === 'true';
    head.setAttribute('aria-expanded', String(!isOpen));
    li.querySelector('.row__body').hidden = isOpen;
  });
  return li;
}

/* ---------- Find a crop ---------- */

const search = $('crop-search');
let selectedId = null;
let extLoaded = false;

async function ensureExtended() {
  if (extLoaded) return;
  $('find-msg').textContent = 'Loading the crop list…';
  const ext = await loadExtended();
  if (ext.length) {
    registerCrops(ext);
    extLoaded = true;
    $('find-msg').textContent = `Search ${allCrops().length.toLocaleString()} crops by English, Yoruba, Hausa, Igbo or scientific name.`;
  } else {
    $('find-msg').textContent = 'Could not load the full crop list, so only the main crops can be searched. Check your connection.';
  }
}

search.addEventListener('focus', ensureExtended);
search.addEventListener('input', async () => {
  await ensureExtended();
  const q = search.value;
  const list = $('find-list');
  if (q.trim().length < 2) { list.innerHTML = ''; return; }
  const found = searchCrops(allCrops(), q);
  if (!found.length) {
    list.innerHTML = `<li class="empty">No crop called "${esc(q.trim())}" in the list. Try another name, or the scientific name.</li>`;
    return;
  }
  list.innerHTML = found.map((c) => `
    <li><button type="button" class="find__item" data-id="${esc(c.id)}">
      <span class="find__name">${esc(c.name)}</span>
      <span class="find__meta">${esc([c.local, GROUP_NAMES[c.group], c.sci].filter(Boolean).join(', '))}</span>
    </button></li>`).join('');
});

$('find-list').addEventListener('click', (e) => {
  const b = e.target.closest('.find__item');
  if (!b) return;
  selectedId = b.dataset.id;
  search.value = cropById(selectedId).name;
  $('find-list').innerHTML = '';
  renderFound();
});

function renderFound() {
  const out = $('one-result');
  out.innerHTML = '';
  const crop = selectedId && cropById(selectedId);
  if (!crop || !state.cond) return;
  const { rainfed, irrigated } = scoreCrop(crop, state.cond);
  const add = (r, open, heading) => {
    if (heading) {
      const h = document.createElement('h3');
      h.className = 'sub';
      h.textContent = heading;
      out.appendChild(h);
    }
    const ol = document.createElement('ol');
    ol.className = 'rows rows--single';
    ol.appendChild(row(r, null, open));
    out.appendChild(ol);
  };
  if (rainfed) add(rainfed, true);
  if (irrigated) add(irrigated, !rainfed, rainfed ? 'Or in the dry season, with irrigation' : 'Dry season, with irrigation');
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
