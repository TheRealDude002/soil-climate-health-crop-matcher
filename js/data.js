// Data fetch layer: climate (NASA POWER) and soil, with a layered fallback chain.
//
// Soil layers, tried in order until all five values are filled:
//   1. Farmer's own soil test        (passed in by the UI)
//   2. Saved on this phone           (localStorage, earlier iSDAsoil answers)
//   3. Saved on the server           (CDN cache in front of /api/soil)
//   4. iSDAsoil live                 (/api/soil logs in and queries)
//   5. Nearby points                 (/api/soil searches ~300 m around)
//   6. Built-in soil grids           (Nigeria ~1 km, rest of Africa ~9 km; offline)
//   7. Regional averages             (rough zone values)
//   8. Climate only                  (no soil values)
// Layers 3–5 are handled by the server function; it reports which one answered.
//
// The land itself (texture, stones, depth to rock, slope) comes only from
// iSDAsoil, saved on the phone like the soil values. Without it, crops are
// scored without those factors.

import { gridSoil } from './soilgrid.js';
import { regionalSoil } from './regional.js';
import { monthlyTotals } from './scoring.js';
import { zoneFor } from './crops.js';

export const SOIL_KEYS = ['ph', 'n', 'oc', 'p', 'k'];

export const SOURCES = {
  test: { label: 'Your soil test', detail: 'Values you entered', rank: 1 },
  device: { label: 'iSDAsoil (saved on this phone)', detail: '30 m modelled estimate, looked up earlier', rank: 2 },
  'isda-cache': { label: 'iSDAsoil (saved on server)', detail: '30 m modelled estimate', rank: 3 },
  'isda-live': { label: 'iSDAsoil', detail: '30 m modelled estimate', rank: 4 },
  'isda-nearby': { label: 'iSDAsoil (nearby point)', detail: '30 m modelled estimate from within ~300 m', rank: 5 },
  grid: { label: 'Built-in soil map', detail: '~1 km estimate from iSDAsoil, works offline', rank: 6 },
  'grid-africa': { label: 'Built-in Africa soil map', detail: 'rough ~9 km estimate from iSDAsoil, works offline', rank: 6.5 },
  regional: { label: 'Regional average', detail: 'Rough typical values for this zone — not specific to your field', rank: 7 },
};

const SOIL_TTL = 180 * 24 * 3600 * 1000;
const store = typeof localStorage !== 'undefined' ? localStorage : null;

function cacheGet(key, ttl) {
  try {
    const raw = store?.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (ttl && Date.now() - t > ttl) return null;
    return v;
  } catch { return null; }
}

function cacheSet(key, v) {
  try { store?.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch { /* storage full: ignore */ }
}

async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const MONTH_KEYS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Long-term monthly climate from NASA POWER (2001–2025 climatology). */
export async function fetchClimate(lat, lon) {
  // POWER's native grid is ~0.5°, so cache at 0.1° — nearby fields share it.
  const key = `clim:${lat.toFixed(1)},${lon.toFixed(1)}`;
  const cached = cacheGet(key);
  if (cached) return { ...cached, cached: true };
  const url = `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=PRECTOTCORR,T2M&community=AG&latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&format=JSON`;
  let json;
  try {
    json = await fetchJson(url, 25000);
  } catch {
    json = await fetchJson(url, 25000); // one retry
  }
  const p = json.properties.parameter;
  const perDay = MONTH_KEYS.map((m) => p.PRECTOTCORR[m]);
  const tempC = MONTH_KEYS.map((m) => p.T2M[m]);
  if (perDay.some((v) => v == null || v < 0) || tempC.some((v) => v == null || v < -90)) {
    throw new Error('Climate data is missing for this location.');
  }
  const rainMm = monthlyTotals(perDay);
  const climate = {
    rainMm, tempC,
    annualRain: rainMm.reduce((a, b) => a + b, 0),
    meanTemp: tempC.reduce((a, b) => a + b, 0) / 12,
  };
  cacheSet(key, climate);
  return climate;
}

function soilKey(lat, lon) {
  return `soil:${lat.toFixed(4)},${lon.toFixed(4)}`;
}
function siteKey(lat, lon) {
  return `site:${lat.toFixed(4)},${lon.toFixed(4)}`;
}

/** Asks the server function (layers 3–5). Returns { values, source } or null. */
async function fetchIsda(lat, lon) {
  try {
    const json = await fetchJson(`/api/soil?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&v=2`, 15000);
    if (!json || !json.values) return null;
    return json;
  } catch {
    return null;
  }
}

/**
 * Resolves soil values through the fallback chain.
 * @param manual  farmer's soil test { ph, n, oc, p, k } (any may be null), or null
 * @returns { values, sources: { ph: 'isda-live', ... }, primary, site }
 */
export async function getSoil(lat, lon, zone, manual = null) {
  const values = {};
  const sources = {};
  const fill = (vals, src) => {
    if (!vals) return;
    for (const k of SOIL_KEYS) {
      if (values[k] == null && vals[k] != null && !Number.isNaN(vals[k])) {
        values[k] = vals[k];
        sources[k] = src;
      }
    }
  };
  const done = () => SOIL_KEYS.every((k) => values[k] != null);

  let site = cacheGet(siteKey(lat, lon), SOIL_TTL);
  fill(manual, 'test');
  if (!done()) fill(cacheGet(soilKey(lat, lon), SOIL_TTL), 'device');
  // Ask the server when soil values are still missing, or for the land values
  // (still wanted when the farmer typed in a lab test).
  if (!done() || !site) {
    const isda = await fetchIsda(lat, lon);
    if (isda) {
      fill(isda.values, isda.source);
      cacheSet(soilKey(lat, lon), isda.values);
      if (isda.site && Object.values(isda.site).some((v) => v != null)) {
        site = isda.site;
        cacheSet(siteKey(lat, lon), site);
      }
    }
  }
  if (!done()) fill(await gridSoil(lat, lon).catch(() => null), 'grid');
  if (!done()) fill(await gridSoil(lat, lon, 'data/soilgrid-africa/').catch(() => null), 'grid-africa');
  if (!done()) fill(regionalSoil(lat, lon, zone), 'regional');

  const used = [...new Set(Object.values(sources))].sort((a, b) => SOURCES[a].rank - SOURCES[b].rank);
  return { values, sources, used, primary: used[0] || null, site: site || null };
}

/** Everything needed to score crops at a location. */
export async function loadConditions(lat, lon, manual = null) {
  const climate = await fetchClimate(lat, lon);
  const zone = zoneFor(climate.annualRain);
  const soil = await getSoil(lat, lon, zone, manual);
  return { lat, lon, climate, zone, soil: soil.values, soilInfo: soil, site: soil.site };
}
