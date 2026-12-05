// UI wiring: location (GPS or map), ranked crops, search, irrigation, farm details, soil test.

import { ZONES, MONTHS, MONTHS_LONG, registerCrops, allCrops, cropById } from './crops.js';
import { rankCrops, scoreCrop, rainySeasons, PARAM_INFO, TEXTURE_WORD, textureGroup } from './scoring.js';
import { recommend, windowText } from './recommendations.js';
import { loadConditions, SOURCES, SOIL_KEYS } from './data.js';
import { loadCommon, loadExtended, searchCrops } from './extended.js';
import { inAfrica, countryAt } from './countries.js';
import { setCountry, localize } from './locale.js';
import { cropPhoto } from './photos.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (key, v) => (v == null ? '—' : typeof v === 'string' ? v : Number(v).toFixed(PARAM_INFO[key].digits));
const PAGE = 10;

const state = { lat: null, lon: null, cond: null, manual: null, ranking: null, shown: 10 };

function setStatus(msg, isError = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
}

/* ---------- Location ---------- */

const AFRICA = [3, 20];
let map = null;
let marker = null;

function ensureMap() {
  if (map) { map.invalidateSize(); return; }
  map = L.map('map').setView(state.lat != null ? [state.lat, state.lon] : AFRICA, state.lat != null ? 11 : 3);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
  if (state.lat != null) placeMarker();
}

function placeMarker() {
  if (!map) return;
  if (!marker) {
    marker = L.marker([state.lat, state.lon], { draggable: true, keyboard: true, title: 'Your farm' }).addTo(map);
    marker.on('dragend', () => { const p = marker.getLatLng(); setPin(p.lat, p.lng); });
  } else {
    marker.setLatLng([state.lat, state.lon]);
  }
}

function setPin(lat, lon, zoom) {
  state.lat = lat;
  state.lon = lon;
  placeMarker();
  if (map && zoom) map.setView([lat, lon], zoom);
  $('pin-text').textContent = inAfrica(lat, lon)
    ? 'Pin placed. Drag it or tap again if your field is somewhere else.'
    : 'This pin is outside Africa. Results there are rough, because soil data and crop lists cover Africa only.';
  $('check').disabled = false;
  try { localStorage.setItem('lastPin', JSON.stringify([lat, lon])); } catch { /* ignore */ }
}

function openMap() {
  if ($('map-wrap').hidden) $('map-toggle').click();
  else $('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('map-toggle').addEventListener('click', () => {
  const wrap = $('map-wrap');
  wrap.hidden = !wrap.hidden;
  $('map-toggle').setAttribute('aria-expanded', String(!wrap.hidden));
  $('map-toggle').textContent = wrap.hidden ? 'Choose on the map instead' : 'Hide the map';
  if (!wrap.hidden) {
    ensureMap();
    wrap.scrollIntoView({ behavior: 'smooth', block: 'start' }); // the hero fills the screen
  }
});

$('gps').addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    setStatus('This phone cannot share its location. Choose on the map instead.', true);
    return;
  }
  const btn = $('gps');
  btn.disabled = true;
  btn.textContent = 'Finding your location…';
  setStatus('');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btn.disabled = false;
      btn.textContent = 'Use my location';
      setPin(pos.coords.latitude, pos.coords.longitude, 15);
      runCheck();
    },
    (err) => {
      btn.disabled = false;
      btn.textContent = 'Use my location';
      setStatus(err.code === 1
        ? 'Location is blocked for this site. Allow it in your browser settings, or choose on the map instead.'
        : 'Could not find your location. Try outside, or choose on the map instead.', true);
      $('status').scrollIntoView({ behavior: 'smooth', block: 'center' }); // below the full-height hero
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
  );
});

$('check').addEventListener('click', runCheck);

/* ---------- Place search: type-ahead, like a ride-hailing app ---------- */

// A full-screen panel. Results update as each letter is typed (Photon via
// /api/geocode): requests wait ~250 ms after the last key and stale ones are
// cancelled. Answers are remembered for the session; recent places for good.
const sheet = $('sheet');
const placeQ = $('place-q');
const placeList = $('place-list');
const placeMsg = $('place-msg');
const placeNote = $('place-note');
const answers = new Map();
let options = [];       // what the list currently offers
let active = -1;        // keyboard-highlighted option
let typing = null;
let inflight = null;

const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
const MAPICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14M15 6v14"/></svg>';
const TARGET = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>';

const recent = () => { try { return JSON.parse(localStorage.getItem('recentPlaces') || '[]'); } catch { return []; } };
function remember(p) {
  const list = [p, ...recent().filter((r) => !(r.name === p.name && r.detail === p.detail))].slice(0, 5);
  try { localStorage.setItem('recentPlaces', JSON.stringify(list)); } catch { /* ignore */ }
}

function openSheet() {
  sheet.hidden = false;
  document.body.classList.add('has-sheet');
  placeQ.value = '';
  $('place-clear').hidden = true;
  showIdle();
  findHere();
  requestAnimationFrame(() => { sheet.classList.add('is-open'); placeQ.focus(); });
}
function closeSheet() {
  sheet.classList.remove('is-open');
  document.body.classList.remove('has-sheet');
  clearTimeout(typing);
  inflight?.abort();
  setTimeout(() => { sheet.hidden = true; }, 200);
  $('place-open').focus();
}
$('place-open').addEventListener('click', openSheet);
$('sheet-close').addEventListener('click', closeSheet);
sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

/** Bold the part of the name that matches what was typed, like ride-hailing apps do. */
function highlight(name, q) {
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return esc(name);
  return `${esc(name.slice(0, i))}<b>${esc(name.slice(i, i + q.length))}</b>${esc(name.slice(i + q.length))}`;
}

function renderOptions(q) {
  active = -1;
  placeQ.setAttribute('aria-expanded', String(options.length > 0));
  placeQ.removeAttribute('aria-activedescendant');
  placeList.innerHTML = options.map((o, i) => `
    <li id="opt-${i}" class="opt${o.type === 'gps' ? ' opt--gps' : ''}" role="option" aria-selected="false" data-i="${i}">
      <span class="opt__icon">${o.type === 'gps' ? TARGET : o.type === 'map' ? MAPICON : o.type === 'recent' ? CLOCK : PIN}</span>
      <span class="opt__text">
        <span class="opt__name">${o.type === 'gps' ? 'Use my current location' : o.type === 'map' ? 'Choose on the map instead' : highlight(o.name, q)}</span>
        ${o.type === 'gps' ? '<span class="opt__detail">Most accurate if you are on the farm</span>'
          : o.type === 'map' ? '<span class="opt__detail">Find your farm and tap it</span>'
          : `<span class="opt__detail">${esc([o.kind, o.detail, o.postcode].filter(Boolean).join(', '))}</span>`}
      </span>
      ${o.type === 'gps' || o.type === 'map' || !kmFrom(o) ? '' : `<span class="opt__km">${kmFrom(o)}</span>`}
    </li>`).join('');
}

function showIdle() {
  options = [{ type: 'gps' }, ...recent().map((r) => ({ ...r, type: 'recent' }))];
  placeMsg.textContent = recent().length ? '' : 'Start typing the name of your town, village, district or postcode.';
  placeNote.textContent = '';
  renderOptions('');
}

// Where the farmer is, to rank nearby places first and show distances: the
// last pin, or this phone's position if location was already allowed (never
// asks). The server gets it rounded to ~50 km.
let here = null;
async function findHere() {
  if (state.lat != null) { here = { lat: state.lat, lon: state.lon }; return; }
  try {
    const perm = await navigator.permissions?.query({ name: 'geolocation' });
    if (perm?.state !== 'granted') return;
    navigator.geolocation.getCurrentPosition(
      (pos) => { if (inAfrica(pos.coords.latitude, pos.coords.longitude)) here = { lat: pos.coords.latitude, lon: pos.coords.longitude }; },
      () => {},
      { maximumAge: 600000, timeout: 5000 },
    );
  } catch { /* no permissions API: skip */ }
}

function kmFrom(p) {
  if (!here) return '';
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(p.lat - here.lat) / 2) ** 2
    + Math.cos(rad(here.lat)) * Math.cos(rad(p.lat)) * Math.sin(rad(p.lon - here.lon) / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(a));
  return km < 1 ? 'under 1 km' : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

const biasParams = () => (here ? { lat: (Math.round(here.lat * 2) / 2).toFixed(1), lon: (Math.round(here.lon * 2) / 2).toFixed(1) } : {});

async function searchPlaces(q) {
  inflight?.abort();
  const bias = biasParams();
  const key = `${q.toLowerCase()}|${bias.lat || ''},${bias.lon || ''}`;
  let answer = answers.get(key);
  if (!answer) {
    inflight = new AbortController();
    sheet.classList.add('is-loading');
    try {
      const r = await fetch(`/api/geocode?${new URLSearchParams({ q, ...bias })}`, { signal: inflight.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = await r.json();
      answer = { places: json.places || [], note: json.note || '' };
      answers.set(key, answer);
    } catch (err) {
      if (err.name === 'AbortError') return;
      sheet.classList.remove('is-loading');
      options = [{ type: 'gps' }, { type: 'map' }];
      renderOptions(q);
      placeNote.textContent = '';
      placeMsg.textContent = 'Place search is not available right now. Use your current location, or choose on the map.';
      return;
    }
    sheet.classList.remove('is-loading');
  }
  if (placeQ.value.replace(/\s+/g, ' ').trim().toLowerCase() !== q.toLowerCase()) return; // typed on since
  const { places, note } = answer;
  // When the exact place was not found, results are only near it: offer the
  // map too, and open it after picking so the pin can be moved.
  options = [...places.map((p) => ({ ...p, type: 'place', approx: !!note })), ...(note || !places.length ? [{ type: 'map' }] : [])];
  renderOptions(q);
  placeNote.textContent = note;
  if (places.length) placeMsg.textContent = '';
  else if (/^\d{3,6}$/.test(q)) placeMsg.textContent = `No match for postcode ${q}. Many postcodes are not on the map yet, so try your town or village name.`;
  else placeMsg.textContent = `No place called "${q}" found. Check the spelling, try the area or town name, or choose on the map.`;
}

placeQ.addEventListener('input', () => {
  const q = placeQ.value.replace(/\s+/g, ' ').trim();
  $('place-clear').hidden = !placeQ.value;
  clearTimeout(typing);
  if (q.length < 2) { inflight?.abort(); sheet.classList.remove('is-loading'); showIdle(); return; }
  const b = biasParams();
  const cached = answers.get(`${q.toLowerCase()}|${b.lat || ''},${b.lon || ''}`);
  if (cached) { searchPlaces(q); return; } // instant for letters already seen
  // Longer pause for multi-word addresses: each one can cost several Photon calls.
  typing = setTimeout(() => searchPlaces(q), q.split(' ').length >= 3 ? 450 : 250);
});

$('place-clear').addEventListener('click', () => {
  placeQ.value = '';
  $('place-clear').hidden = true;
  showIdle();
  placeQ.focus();
});

function setActive(i) {
  const items = placeList.querySelectorAll('.opt');
  if (!items.length) return;
  active = (i + items.length) % items.length;
  items.forEach((el, j) => el.setAttribute('aria-selected', String(j === active)));
  placeQ.setAttribute('aria-activedescendant', items[active].id);
  items[active].scrollIntoView({ block: 'nearest' });
}

placeQ.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const pick = active >= 0 ? active : options.findIndex((o) => o.type !== 'gps');
    if (pick >= 0) choose(options[pick]);
  }
});

placeList.addEventListener('click', (e) => {
  const li = e.target.closest('.opt');
  if (li) choose(options[Number(li.dataset.i)]);
});

function choose(o) {
  if (!o) return;
  closeSheet();
  if (o.type === 'gps') { $('gps').click(); return; }
  if (o.type === 'map') { openMap(); return; }
  const { type, approx, ...place } = o;
  remember(place);
  setPin(place.lat, place.lon, 13);
  if (approx) {
    // Only near the farm: let the farmer move the pin before checking.
    openMap();
    map?.setView([place.lat, place.lon], 15);
    $('pin-text').textContent = `Pin is on ${place.name}. Drag it to your farm, then tap Check this spot.`;
    return;
  }
  runCheck();
}


try {
  const last = JSON.parse(localStorage.getItem('lastPin') || 'null');
  // Only reuse a saved pin inside Africa (a stray tap far away would open an empty map).
  if (Array.isArray(last) && inAfrica(last[0], last[1])) setPin(last[0], last[1]);
  else localStorage.removeItem('lastPin');
} catch { /* ignore */ }

/* ---------- Soil test form (optional, at the end of the page) ---------- */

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
    msg.textContent = any ? 'Your soil test is used instead of the map estimate. The crop list above is updated.' : '';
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
  if (state.cond) { clearTimeout(rescoreTimer); rescoreTimer = setTimeout(() => runCheck({ quiet: true }), 700); }
});
$('soil-form').addEventListener('submit', (e) => e.preventDefault());
$('soil-clear').addEventListener('click', () => {
  $('soil-form').reset();
  state.manual = readSoilForm();
  saveSoilForm();
  if (state.cond) runCheck({ quiet: true });
});

/* ---------- Check ---------- */

let checking = false;
async function runCheck({ quiet = false } = {}) {
  if (state.lat == null || checking) return;
  checking = true;
  const btn = $('check');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  const gps = $('gps');
  gps.disabled = true;
  gps.textContent = 'Checking your farm…'; // visible on the full-height hero
  if (!quiet) setStatus('Getting rainfall, temperature and soil for your farm…');
  try {
    const [cond, common, country] = await Promise.all([
      loadConditions(state.lat, state.lon, state.manual), loadCommon(), countryAt(state.lat, state.lon),
    ]);
    await setCountry(country?.iso || null);
    registerCrops(common);
    localize(allCrops());
    cond.country = country;
    state.cond = cond;
    if (!quiet) { state.shown = 10; selected = 0; }
    state.ranking = rankCrops(cond, pool());
    render();
    setStatus('');
    if (!quiet) $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    setStatus('Could not get rainfall and temperature for this spot. Check your internet connection and try again.', true);
  } finally {
    checking = false;
    btn.disabled = false;
    btn.textContent = 'Check this spot';
    gps.disabled = false;
    gps.textContent = 'Use my location';
  }
}

/** Ranking pool: the 11 detailed crops plus the crops most grown in the farm's country. */
function pool() {
  return allCrops().filter((c) => c.tier !== 'extended' || c.common);
}

/* ---------- Rendering ---------- */

const DECK = 5;

function render() {
  $('results').hidden = false;
  const { rainMm, tempC } = state.cond.climate;
  const seasons = rainySeasons(rainMm, tempC);
  const onset = seasons[0]?.start;
  const again = seasons[1] ? `, and again in ${MONTHS_LONG[seasons[1].start - 1]}` : '';
  const where = state.cond.country ? ` (${state.cond.country.name})` : '';
  $('lede').textContent = state.ranking.desert
    ? `There is too little rain here${where} for crops without irrigation. These crops could grow if you can water them all season.`
    : onset
      ? `Rains usually start in ${MONTHS_LONG[onset - 1]}${again}${where}. Swipe through your top crops and tap one to see what to do.`
      : `Swipe through your top crops${where} and tap one to see what to do.`;
  renderDeck();
  renderRanked();
  const irr = state.ranking.irrigated;
  $('dry').hidden = !irr.length;
  renderList($('irrigated'), irr);
  renderFound();
  renderFarm();
}

/* Top crops: a swipeable deck of photo cards. The selected card's advice shows below it. */
let selected = 0;
function renderDeck() {
  const top = state.ranking.rainfed.slice(0, DECK);
  if (selected >= top.length) selected = 0;
  const deck = $('deck');
  deck.innerHTML = '';
  top.forEach((r, i) => deck.appendChild(card(r, i)));
  deck.classList.remove('is-in');
  void deck.offsetWidth; // restart the reveal
  deck.classList.add('is-in');
  showDetail(top[selected]);
}

function card(r, i) {
  const li = document.createElement('li');
  li.className = `card is-${r.label}`;
  li.style.setProperty('--i', i);
  const pct = Math.round(r.composite * 100);
  li.innerHTML = `
    <button type="button" class="card__btn" aria-pressed="${i === selected}">
      ${photoSlot(r.crop, 'card__img')}
      <span class="card__shade" aria-hidden="true"></span>
      <span class="ring" style="--p:${pct}" aria-hidden="true">
        <svg viewBox="0 0 44 44"><circle class="ring__track" cx="22" cy="22" r="19"/><circle class="ring__fill" cx="22" cy="22" r="19" pathLength="100"/></svg>
        <span class="ring__n">${pct}</span>
      </span>
      <span class="card__text">
        <span class="verdict">${VERDICT[r.label]}</span>
        <span class="card__name">${esc(r.crop.name)}</span>
        ${r.crop.local ? `<span class="card__local">${esc(r.crop.local)}</span>` : ''}
        <span class="card__when">${esc(whenShort(r))}</span>
      </span>
    </button>`;
  li.querySelector('.card__btn').addEventListener('click', () => {
    selected = i;
    for (const b of $('deck').querySelectorAll('.card__btn')) b.setAttribute('aria-pressed', 'false');
    li.querySelector('.card__btn').setAttribute('aria-pressed', 'true');
    showDetail(r);
  });
  loadPhoto(li, r.crop, 'src', deckSeen);
  return li;
}

function showDetail(r) {
  const box = $('detail');
  if (!r) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3 class="detail__h">${esc(r.crop.name)}: what to do</h3>${detailHtml(r)}`;
  loadCredit(box, r.crop);
}

function renderRanked() {
  const list = state.ranking.rainfed.slice(DECK);
  $('others').hidden = !list.length;
  renderList($('ranked'), list.slice(0, state.shown - DECK));
  $('show-more').hidden = state.shown >= state.ranking.rainfed.length;
}

$('show-more').addEventListener('click', () => {
  state.shown += PAGE;
  renderRanked();
});

function renderList(ol, results) {
  ol.innerHTML = '';
  for (const r of results) ol.appendChild(row(r));
}

const VERDICT = { High: 'Grows well', Moderate: 'Grows OK', Low: 'Poor fit' };

function whenShort(r) {
  if (r.window.label === 'Irrigated') return r.crop.perennial ? 'Plant any time, with irrigation' : `Plant ${windowText(r.window)}, with irrigation`;
  if (r.crop.perennial) return `Plant at the start of the rains, ${MONTHS_LONG[r.window.start - 1]}`;
  return `Plant ${windowText(r.window)}`;
}

/* ---------- Photos ---------- */

const GROUP_HUE = { cereal: 38, legume: 95, roots: 25, vegetable: 5, fruit: 330, tree: 140, spice: 15, fibre: 200, oil: 45 };

/** A coloured tile with the crop's initial; a photo fades in over it when one is found. */
function photoSlot(crop, cls) {
  const hue = GROUP_HUE[crop.group] ?? 210;
  return `<span class="${cls} photo" style="--h:${hue}"><span class="photo__initial" aria-hidden="true">${esc(crop.name[0])}</span></span>`;
}

const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    seen.unobserve(e.target);
    e.target._loadPhoto?.();
  }
}, { rootMargin: '600px' });

// Deck cards load as they come near while swiping (about one card ahead).
const deckSeen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    deckSeen.unobserve(e.target);
    e.target._loadPhoto?.();
  }
}, { root: $('deck'), rootMargin: '0px 90% 0px 0px' });

/**
 * Puts the crop's photo into its slot when the slot nears the screen (or, for
 * deck cards, nears the visible part of the deck). Photos already kept by the
 * service worker appear without a fade.
 */
function loadPhoto(el, crop, size = 'src', observer = null) {
  const slot = el.querySelector('.photo');
  if (!slot) return;
  slot._loadPhoto = () => cropPhoto(crop).then((p) => {
    if (!p) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.crossOrigin = 'anonymous'; // lets the service worker keep a readable copy
    const started = performance.now();
    img.onload = () => {
      slot.appendChild(img);
      if (performance.now() - started < 80) img.classList.add('is-loaded', 'is-instant');
      else requestAnimationFrame(() => requestAnimationFrame(() => img.classList.add('is-loaded')));
    };
    img.src = size === 'thumb' ? p.thumb : p.src;
  });
  (observer || seen).observe(slot);
}

function loadCredit(box, crop) {
  cropPhoto(crop).then((p) => {
    if (!p || !box.isConnected) return;
    const c = document.createElement('p');
    c.className = 'credit';
    c.innerHTML = `Photo: <a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.credit)}</a>`;
    box.appendChild(c);
  });
}

/* Hero: a slow crossfade through crop photos. Lazy: only the first photo loads
   up front; each next one is fetched while the current one is showing, and the
   rotation pauses (no downloads) while the hero is off-screen or the tab is hidden. */
const HERO_CROPS = ['maize', 'cassava', 'yam', 'millet', 'pepper', 'tomato', 'rice'];
(function heroSlides() {
  const box = $('slides');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const queue = [...HERO_CROPS];
  const slides = [];
  let current = -1;
  let next = null;        // Promise of the next loaded slide
  let onScreen = true;

  async function loadSlide() {
    while (queue.length) {
      const crop = cropById(queue.shift());
      const photo = crop && await cropPhoto(crop);
      if (!photo) continue;
      const img = new Image();
      img.alt = '';
      img.crossOrigin = 'anonymous';
      img.src = photo.hero || photo.src;
      await new Promise((ok) => { img.onload = ok; img.onerror = ok; });
      if (!img.naturalWidth) continue;
      const el = document.createElement('div');
      el.className = 'slide';
      el.appendChild(img);
      box.appendChild(el);
      return { el, crop, photo };
    }
    return null;
  }

  function show(i) {
    slides.forEach((s, j) => s.el.classList.toggle('is-active', j === i));
    current = i;
    const { crop, photo } = slides[i];
    $('hero-credit').innerHTML = `${esc(crop.name)}. Photo: <a href="${esc(photo.link)}" target="_blank" rel="noopener">${esc(photo.credit)}</a>`;
    if (!reduce && queue.length && !next) next = loadSlide(); // fetch the next one now
  }

  async function advance() {
    if (!onScreen || document.hidden) return;
    if (next) {
      const s = await next;
      next = null;
      if (s) { slides.push(s); show(slides.length - 1); return; }
    }
    if (slides.length > 1) show((current + 1) % slides.length);
  }

  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe($('slides').parentElement);
  loadSlide().then((s) => {
    if (!s) return;
    slides.push(s);
    show(0);
    if (!reduce) setInterval(advance, 6000);
  });
})();

/* ---------- Crop details ---------- */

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
  if (p.key === 'texture') return `best on ${p.range.opt.map((g) => TEXTURE_WORD[g]).join(' or ')} soil`;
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
  if (r.cap.reason === 'needs-lime') return 'The soil is too acidic or alkaline for this crop until it is corrected.';
  if (r.cap.key === 'depth') return 'Rock is too close to the surface for this crop\'s roots.';
  const what = factorLabel(r, r.cap.key).toLowerCase();
  return r.cap.reason === 'hard-fail'
    ? `The ${what} is outside what this crop can survive.`
    : `The ${what} is a poor match, and inputs cannot fix it.`;
}

// Most important first: whatever caps the rating, then irrigation, hard limits, fixes, notes.
function recRank(x, r) {
  if (r.cap && x.key === r.cap.key) return 0;
  if (x.key === 'irrigation') return 1;
  return { limit: 2, fix: 3, info: 4 }[x.kind] ?? 5;
}

function detailHtml(r) {
  const crop = r.crop;
  const recs = recommend(r, state.ranking.rainfed)
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => recRank(a, r) - recRank(b, r) || a.i - b.i);
  const top = recs.slice(0, 2);
  const rest = recs.slice(2);
  const general = crop.tier === 'extended';
  const recItem = (x) => `<li class="rec rec--${x.kind}"><strong>${esc(x.title)}</strong> ${esc(x.text)}</li>`;
  const factors = r.params.map((p) => {
    const [tone, word] = FIT(p);
    const u = PARAM_INFO[p.key].unit && p.value != null ? ` ${PARAM_INFO[p.key].unit}` : '';
    return `<li class="factor"><span class="factor__name">${esc(factorLabel(r, p.key))}</span><span class="fit fit--${tone}">${word}</span><span class="factor__val">${fmt(p.key, p.value)}${esc(u)}, ${esc(needText(p))}</span></li>`;
  }).join('');
  const seasonText = crop.perennial
    ? 'A tree or long-lived crop, so it is judged on the whole year.'
    : `It takes about ${crop.cycleMonths} months, so the season judged runs ${MONTHS_LONG[r.season.months[0]]} to ${MONTHS_LONG[r.season.months[r.season.months.length - 1]]}.`;
  return `
    ${r.cap ? `<p class="why">${esc(capText(r))}</p>` : ''}
    ${top.length ? `<ul class="recs">${top.map(recItem).join('')}</ul>` : '<p class="ok-note">Nothing to fix. Conditions suit this crop.</p>'}
    <details class="more-info">
      <summary>Why this rating</summary>
      <p>${esc(seasonText)}</p>
      <ul class="factors">${factors}</ul>
      ${rest.length ? `<ul class="recs">${rest.map(recItem).join('')}</ul>` : ''}
      <p class="hint">Score ${Math.round(r.composite * 100)} out of 100.${general ? ` General estimate from FAO EcoCrop for ${esc(crop.sci)}, not checked for local varieties.` : ''}</p>
    </details>`;
}

let rowSeq = 0;
function row(r) {
  const crop = r.crop;
  const id = `crop-${++rowSeq}`;
  const li = document.createElement('li');
  li.className = `row is-${r.label}`;
  li.innerHTML = `
    <button class="row__head" type="button" aria-expanded="false" aria-controls="${id}">
      ${photoSlot(crop, 'thumb')}
      <span class="row__main">
        <span class="row__name">${esc(crop.name)}${crop.local ? ` <span class="row__local">${esc(crop.local)}</span>` : ''}</span>
        <span class="row__when">${esc(whenShort(r))}</span>
      </span>
      <span class="verdict">${VERDICT[r.label]}</span>
    </button>
    <div class="row__body" id="${id}" hidden></div>`;
  const head = li.querySelector('.row__head');
  const body = li.querySelector('.row__body');
  head.addEventListener('click', () => {
    const isOpen = head.getAttribute('aria-expanded') === 'true';
    head.setAttribute('aria-expanded', String(!isOpen));
    if (!isOpen && !body.innerHTML) { body.innerHTML = detailHtml(r); loadCredit(body, crop); }
    body.hidden = isOpen;
  });
  loadPhoto(li, crop, 'thumb');
  return li;
}

/* ---------- About your farm ---------- */

// Rough topsoil bands for the summary (crop-specific needs are in each crop's details).
const SOIL_STATUS = {
  ph: (v) => (v < 5.5 ? ['Acidic', 'warn'] : v > 7.5 ? ['Alkaline', 'warn'] : ['Good', 'ok']),
  n: (v) => (v < 1 ? ['Low', 'bad'] : v < 2 ? ['Medium', 'warn'] : ['High', 'ok']),
  oc: (v) => (v < 10 ? ['Low', 'bad'] : v < 20 ? ['Medium', 'warn'] : ['High', 'ok']),
  p: (v) => (v < 10 ? ['Low', 'bad'] : v < 20 ? ['Medium', 'warn'] : ['High', 'ok']),
  k: (v) => (v < 80 ? ['Low', 'bad'] : v < 150 ? ['Medium', 'warn'] : ['High', 'ok']),
};
const SOIL_SHORT = { ph: 'pH', n: 'Nitrogen', oc: 'Organic carbon', p: 'Phosphorus', k: 'Potassium' };

// The land itself, from iSDAsoil: what it is like to work and what it suits.
const LAND = [
  ['texture', 'Soil type', (v) => {
    const g = textureGroup(v);
    return [`${v}${g ? ` (${TEXTURE_WORD[g]})` : ''}`, g === 'medium' ? ['Good', 'ok'] : g ? [g === 'light' ? 'Sandy' : 'Clay', 'warn'] : ['—', 'none']];
  }],
  ['depth', 'Soil depth to rock', (v) => [`${v >= 200 ? '200+' : Math.round(v)} cm`, v < 20 ? ['Very shallow', 'bad'] : v < 50 ? ['Shallow', 'warn'] : ['Deep', 'ok']]],
  ['stones', 'Stones', (v) => [`${Math.round(v)}%`, v > 35 ? ['Very stony', 'bad'] : v > 15 ? ['Stony', 'warn'] : ['Few', 'ok']]],
  ['slope', 'Slope', (v) => [`${v.toFixed(1)}°`, v > 15 ? ['Steep', 'bad'] : v > 5 ? ['Sloping', 'warn'] : ['Flat', 'ok']]],
];

function landHtml(site) {
  if (!site) return '';
  const rows = LAND.filter(([k]) => site[k] != null).map(([k, name, rate]) => {
    const [val, [word, tone]] = rate(site[k]);
    return `<li><span>${name}</span><span class="soil__v">${esc(val)}</span><span class="fit fit--${tone}">${word}</span></li>`;
  });
  if (!rows.length) return '';
  const notes = [];
  if (site.slope > 5) notes.push('On sloping land, make ridges across the slope (not up and down it) so rain does not wash the soil away.');
  if (site.stones > 15) notes.push('Stones get in the way of roots and tubers: clear them from mounds and ridges.');
  return `
    <h3>The land</h3>
    <ul class="soil">${rows.join('')}</ul>
    <p class="hint">${notes.map(esc).join(' ')}${notes.length ? ' ' : ''}From iSDAsoil maps, not a check of your field.</p>`;
}

function renderFarm() {
  const { climate, zone, soil, soilInfo } = state.cond;
  const onset = rainySeasons(climate.rainMm, climate.tempC)[0]?.start;
  const max = Math.max(...climate.rainMm, 1);
  const bars = climate.rainMm.map((mm, i) => {
    const h = Math.max(2, Math.round((mm / max) * 100));
    return `<div class="month${onset === i + 1 ? ' is-onset' : ''}"><span class="month__bar" style="height:${h}%"></span><span class="month__name">${MONTHS[i][0]}</span></div>`;
  }).join('');
  const rainList = climate.rainMm.map((mm, i) => `${MONTHS[i]} ${Math.round(mm)} mm`).join(', ');

  const soilRows = SOIL_KEYS.map((k) => {
    const v = soil[k];
    if (v == null) return `<li><span>${SOIL_SHORT[k]}</span><span class="soil__v">no data</span><span class="fit fit--none">—</span></li>`;
    const [word, tone] = SOIL_STATUS[k](v);
    const unit = PARAM_INFO[k].unit ? ` ${PARAM_INFO[k].unit}` : '';
    return `<li><span>${SOIL_SHORT[k]}</span><span class="soil__v">${fmt(k, v)}${esc(unit)}</span><span class="fit fit--${tone}">${word}</span></li>`;
  }).join('');

  const bySource = {};
  for (const k of SOIL_KEYS) {
    const s = soilInfo.sources[k];
    if (s) (bySource[s] ||= []).push(k === 'ph' ? 'pH' : PARAM_INFO[k].label.toLowerCase());
  }
  let sourceText;
  if (!soilInfo.used.length) {
    sourceText = 'No soil data was found for this spot, so crops are rated on climate only.';
  } else if (soilInfo.used.length === 1 && Object.keys(soilInfo.sources).length === 5) {
    const s = SOURCES[soilInfo.used[0]];
    sourceText = `Soil from ${s.label}: ${s.detail}.`;
  } else {
    sourceText = 'Soil from ' + soilInfo.used.map((id) => `${SOURCES[id].label} (${bySource[id].join(', ')})`).join('; ') + '.';
  }
  if (soilInfo.primary !== 'test' && soilInfo.used.length) sourceText += ' This is a map estimate, not a test of your field.';

  $('farm-body').innerHTML = `
    <h3>Rain</h3>
    <p>About <strong>${Math.round(climate.annualRain).toLocaleString()} mm</strong> a year${onset ? `, starting in <strong>${esc(MONTHS_LONG[onset - 1])}</strong>` : ''}. Average temperature <strong>${climate.meanTemp.toFixed(1)} °C</strong>.</p>
    <div class="months" role="img" aria-label="Average rain each month: ${esc(rainList)}">${bars}</div>
    <p class="hint">${esc(ZONES[zone].name)}</p>
    <h3>Topsoil</h3>
    <ul class="soil">${soilRows}</ul>
    <p class="hint">${esc(sourceText)}</p>
    ${landHtml(state.cond.site)}`;
}

/* ---------- Check another crop ---------- */

const search = $('crop-search');
let selectedId = null;
let extLoaded = false;

async function ensureExtended() {
  if (extLoaded) return;
  const ext = await loadExtended();
  if (ext.length) {
    registerCrops(ext);
    localize(allCrops());
    extLoaded = true;
  } else {
    $('find-msg').textContent = 'Could not load the full crop list, so only the main crops can be searched.';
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
    list.innerHTML = `<li class="empty">No crop called "${esc(q.trim())}". Try another name.</li>`;
    return;
  }
  list.innerHTML = found.map((c) => `
    <li><button type="button" class="find__item" data-id="${esc(c.id)}">
      <span class="find__name">${esc(c.name)}</span>
      ${c.local ? `<span class="find__meta">${esc(c.local)}</span>` : ''}
    </button></li>`).join('');
});

$('find-list').addEventListener('click', (e) => {
  const b = e.target.closest('.find__item');
  if (!b) return;
  selectedId = b.dataset.id;
  search.value = cropById(selectedId).name;
  $('find-list').innerHTML = '';
  renderFound(true);
});

function renderFound(open = false) {
  const out = $('one-result');
  out.innerHTML = '';
  const crop = selectedId && cropById(selectedId);
  if (!crop || !state.cond) return;
  const { rainfed, irrigated } = scoreCrop(crop, state.cond);
  for (const r of [rainfed, irrigated].filter(Boolean)) {
    const li = row(r);
    if (r.irrigated && r.window.label !== 'Irrigated') li.querySelector('.row__when').textContent += ', dry season with irrigation';
    out.appendChild(li);
  }
  if (open) out.querySelector('.row__head')?.click();
}

/* ---------- Offline shell ---------- */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
}
