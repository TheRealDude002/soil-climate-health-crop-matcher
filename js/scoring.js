// Rule-based crop suitability scoring (no ML). Pure functions, no DOM, so the
// same code runs in the browser and in `node --test`.

import { CROPS, PLANTING } from './crops.js';

export const WEIGHTS = { ph: 0.22, rain: 0.22, temp: 0.22, n: 0.12, oc: 0.12, p: 0.05, k: 0.05, depth: 0.08, texture: 0.08 };

// Factors a farmer cannot realistically fix with inputs. pH can be corrected
// with lime, but slowly and at cost, so the PRD treats it as a hard limit.
export const NON_FIXABLE = ['ph', 'rain', 'temp'];
// The land itself: no input changes how deep the soil is or how sandy it is.
// Rock too close to the surface for a crop's roots caps it at Low.
export const LAND_KEYS = ['depth', 'texture'];

export const PARAM_INFO = {
  ph: { label: 'Soil pH', unit: '', digits: 1 },
  n: { label: 'Nitrogen', unit: 'g/kg', digits: 2 },
  oc: { label: 'Organic carbon', unit: 'g/kg', digits: 1 },
  p: { label: 'Phosphorus', unit: 'mg/kg', digits: 0 },
  k: { label: 'Potassium', unit: 'mg/kg', digits: 0 },
  rain: { label: 'Rain in season', unit: 'mm', digits: 0 },
  temp: { label: 'Temperature', unit: '°C', digits: 1 },
  depth: { label: 'Soil depth', unit: 'cm', digits: 0 },
  texture: { label: 'Soil type', unit: '', digits: 0 },
};

// USDA texture classes (iSDAsoil) grouped the way FAO EcoCrop describes soils.
const TEXTURE_GROUP = {
  sand: 'light', 'loamy sand': 'light', 'sandy loam': 'light',
  loam: 'medium', 'silt loam': 'medium', silt: 'medium', 'sandy clay loam': 'medium',
  'clay loam': 'medium', 'silty clay loam': 'medium',
  clay: 'heavy', 'silty clay': 'heavy', 'sandy clay': 'heavy',
};
export const TEXTURE_WORD = { light: 'sandy', medium: 'loamy', heavy: 'clay' };
export function textureGroup(usdaClass) {
  return TEXTURE_GROUP[String(usdaClass || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()] || null;
}

/** 1 on the crop's best soils, 0.7 on soils it tolerates, 0.4 otherwise. */
export function textureScore(usdaClass, need) {
  const g = textureGroup(usdaClass);
  if (!g || !need) return null;
  if (need.opt.includes(g)) return 1;
  return need.ok.includes(g) ? 0.7 : 0.4;
}

export const HIGH = 0.75;
export const MODERATE = 0.5;
export const GAP = 0.9; // below this a factor gets a recommendation
export const UNFIXABLE_FLOOR = 0.5; // rain or temperature below this caps the crop at Low
// Climate cannot be changed at all. pH can be corrected with lime (slowly, at
// cost), so pH caps at Low only at a score of 0 (the PRD's hard-fail rule);
// a pH score below the floor caps at Moderate instead.
export const CLIMATE = ['rain', 'temp'];

const DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Trapezoid membership: 0 outside [a,d], 1 inside [b,c], linear between. */
export function trapezoid(x, [a, b, c, d]) {
  if (x == null || Number.isNaN(x)) return null;
  if (x <= a || x >= d) return 0;
  if (x < b) return (x - a) / (b - a);
  if (x <= c) return 1;
  return (d - x) / (d - c);
}

/** One-sided ramp for nutrients: 0 at or below a, 1 at or above b. */
export function rising(x, [a, b]) {
  if (x == null || Number.isNaN(x)) return null;
  if (x <= a) return 0;
  if (x >= b) return 1;
  return (x - a) / (b - a);
}

/** Converts NASA POWER mm/day monthly means to mm per month. */
export function monthlyTotals(mmPerDay) {
  return mmPerDay.map((v, i) => v * DAYS[i]);
}

/** Rain total and mean temperature over a crop cycle starting in `startMonth` (1–12). */
export function seasonClimate(climate, startMonth, cycleMonths) {
  const months = [];
  for (let i = 0; i < Math.min(cycleMonths, 12); i++) months.push((startMonth - 1 + i) % 12);
  const rain = months.reduce((s, m) => s + climate.rainMm[m], 0);
  const temp = months.reduce((s, m) => s + climate.tempC[m], 0) / months.length;
  return { rain, temp, months };
}

/** Month (1–12) the rains usually start: first month ≥ 75 mm after the driest month. */
export function rainOnsetMonth(rainMm) {
  let driest = 0;
  rainMm.forEach((v, i) => { if (v < rainMm[driest]) driest = i; });
  for (let k = 1; k <= 12; k++) {
    const m = (driest + k) % 12;
    if (rainMm[m] >= 75) return m + 1;
  }
  return null;
}

export function labelFor(score) {
  if (score >= HIGH) return 'High';
  if (score >= MODERATE) return 'Moderate';
  return 'Low';
}

function evaluateWindow(crop, window, cond) {
  const season = seasonClimate(cond.climate, window.start, crop.cycleMonths);
  const soil = cond.soil || {};
  const values = {
    ph: soil.ph, n: soil.n, oc: soil.oc, p: soil.p, k: soil.k,
    depth: cond.site?.depth ?? null,
    texture: cond.site?.texture ?? null,
    temp: season.temp,
    rain: window.irrigated ? null
      : crop.rainBasis === 'annual' ? cond.climate.rainMm.reduce((a, b) => a + b, 0)
      : season.rain,
  };
  const params = [];
  let wSum = 0;
  let sSum = 0;
  for (const key of Object.keys(WEIGHTS)) {
    const range = crop[key];
    const value = values[key];
    if (!range) {
      // Crop has no requirement for this factor (e.g. EcoCrop entry without pH).
      params.push({ key, value, score: null, status: 'norange', range: null, ideal: [null, null], fixable: !NON_FIXABLE.includes(key) && !LAND_KEYS.includes(key) });
      continue;
    }
    const isRange = Array.isArray(range) && range.length === 4;
    const score = value == null ? null
      : key === 'texture' ? textureScore(value, range)
      : isRange ? trapezoid(value, range) : rising(value, range);
    let status = 'missing';
    if (score != null) {
      if (score >= 1) status = 'ok';
      else if (key === 'texture') status = 'other';
      else if (isRange && value > range[2]) status = 'high';
      else status = 'low';
      wSum += WEIGHTS[key];
      sSum += WEIGHTS[key] * score;
    } else if (key === 'rain' && window.irrigated) {
      status = 'irrigated';
    }
    params.push({
      key, value, score, status, range,
      ideal: key === 'texture' ? [null, null] : isRange ? [range[1], range[2]] : [range[1], null],
      fixable: !NON_FIXABLE.includes(key) && !LAND_KEYS.includes(key),
    });
  }
  const composite = wSum > 0 ? sSum / wSum : 0;
  let label = labelFor(composite);
  let cap = null;
  for (const key of NON_FIXABLE) {
    const p = params.find((x) => x.key === key);
    if (p.score === 0) { cap = { reason: 'hard-fail', key }; break; }
    if (CLIMATE.includes(key) && p.score != null && p.score < UNFIXABLE_FLOOR && !cap) cap = { reason: 'below-floor', key };
  }
  const depthParam = params.find((x) => x.key === 'depth');
  if (!cap && depthParam.score === 0) cap = { reason: 'hard-fail', key: 'depth' };
  if (cap) label = 'Low';
  // pH poor but survivable: correctable with lime, so cap at Moderate instead.
  const phParam = params.find((x) => x.key === 'ph');
  if (!cap && phParam.score != null && phParam.score < UNFIXABLE_FLOOR && label === 'High') {
    label = 'Moderate';
    cap = { reason: 'needs-lime', key: 'ph' };
  }

  // Tie-breaker: how far inside the survivable range the non-fixable factors
  // sit (0 = at the limit, 1 = dead centre). Separates crops that all score 1.
  const margins = NON_FIXABLE.map((key) => {
    const v = values[key];
    if (v == null || !crop[key]) return null;
    const [a, , , d] = crop[key];
    return Math.max(0, 1 - Math.abs(v - (a + d) / 2) / ((d - a) / 2));
  }).filter((m) => m != null);
  const margin = margins.length ? margins.reduce((s, m) => s + m, 0) / margins.length : 0;

  return {
    crop, cropId: crop.id, name: crop.name, window, irrigated: !!window.irrigated,
    season, composite, label, cap, params, margin,
    soilMissing: ['ph', 'n', 'oc', 'p', 'k'].filter((k) => values[k] == null),
  };
}

/**
 * Is a month wet enough to carry a rain-fed crop? Crops use more water when
 * it is hot, so the bar rises with temperature: about 2.2 mm of rain per °C
 * of mean temperature (55 mm at 25 °C, 35 mm at 16 °C), never under 30 mm.
 */
const isWet = (rainMm, tempC, i) => rainMm[i] >= Math.max(30, 2.2 * (tempC ? tempC[i] : 25));

/**
 * The farm's rainy seasons, from its monthly rain: runs of wet months, read
 * round the year end, split in two where a clear mid-season dip makes two
 * seasons (East Africa's long and short rains, the coast's August break).
 * (Wet month: see isWet.)
 * @returns [{ start: 1–12, length, rain, label }], biggest season first
 */
export function rainySeasons(rainMm, tempC) {
  const wet = rainMm.map((_, i) => isWet(rainMm, tempC, i));
  if (!wet.some(Boolean)) return [];
  // Runs of wet months, scanned from just after a dry month so none is cut at
  // December. Wet all year: start after the driest month.
  const first = wet.every(Boolean) ? rainMm.indexOf(Math.min(...rainMm)) : wet.indexOf(false);
  if (wet.every(Boolean)) wet[first] = false;
  const runs = [];
  let run = null;
  for (let k = 1; k <= 12; k++) {
    const i = (first + k) % 12;
    if (wet[i]) (run ||= []).push(i);
    else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  // Split a run at a dip well below the peaks on both sides (two seasons sharing a wet stretch).
  const split = [];
  for (const r of runs) {
    let cut = -1;
    for (let j = 2; j < r.length - 2; j++) {
      const before = Math.max(...r.slice(0, j).map((i) => rainMm[i]));
      const after = Math.max(...r.slice(j + 1).map((i) => rainMm[i]));
      if (rainMm[r[j]] < 0.6 * Math.min(before, after) && (cut < 0 || rainMm[r[j]] < rainMm[r[cut]])) cut = j;
    }
    if (cut < 0) split.push(r);
    else split.push(r.slice(0, cut), r.slice(cut + 1));
  }
  const seasons = split.filter((r) => r.length >= 2).map((r) => ({
    start: r[0] + 1, length: r.length, rain: r.reduce((a, i) => a + rainMm[i], 0),
  }));
  // The main season is the one with the heaviest rains (wettest three months),
  // not just the longest: Kisumu's long rains, not its drawn-out second season.
  const peak = (r) => Math.max(...r.map((_, j) => r.slice(j, j + 3).reduce((t, i) => t + rainMm[i], 0)));
  const peaks = new Map(split.map((r) => [r[0] + 1, peak(r)]));
  seasons.sort((a, b) => peaks.get(b.start) - peaks.get(a.start));
  seasons.forEach((s, i) => { s.label = i === 0 ? 'Main season' : 'Second season'; });
  return seasons;
}

/** The longest dry stretch of the year: { start: 1–12, length } (null if every month is wet). */
function dryStretch(rainMm, tempC) {
  const wet = (i) => isWet(rainMm, tempC, ((i % 12) + 12) % 12);
  let best = null;
  for (let i = 0; i < 12; i++) {
    if (wet(i) || !wet(i - 1)) continue; // starts right after a wet month
    let n = 0;
    while (n < 12 && !wet(i + n)) n++;
    if (!best || n > best.length) best = { start: i + 1, length: n };
  }
  return best;
}

const month = (m) => ((((m - 1) % 12) + 12) % 12) + 1;
const win = (start, span, label, extra = {}) => ({ start: month(start), end: month(start + span - 1), label, ...extra });

/**
 * Planting windows for a crop at a location, all worked out from the farm's
 * own monthly rain (rainySeasons), so they hold anywhere in Africa.
 *   - detailed crops: per-crop rules (PLANTING in crops.js) against each season;
 *     dry-season irrigated windows where the rules allow
 *   - extended (EcoCrop) crops: perennials plant at the start of the main
 *     rains; annuals try every workable month (>= 50 mm), starting there
 *   - in a desert (no rainy season) every crop is irrigated: annuals try each
 *     month and temperature picks the best; perennials are judged on the year
 */
export function windowsFor(crop, cond) {
  const rain = cond.climate.rainMm;
  const rule = PLANTING[crop.id];
  const seasons = rainySeasons(rain, cond.climate.tempC);
  // Desert: nothing grows on rain alone, so every crop is judged with irrigation.
  if (!seasons.length) {
    if (crop.perennial) return [{ start: 1, end: 1, label: 'Irrigated', perennial: true, irrigated: true }];
    return Array.from({ length: 12 }, (_, i) => win(i + 1, 1, 'Irrigated', { irrigated: true }));
  }
  if (rule) {
    const out = [];
    for (const s of seasons) {
      const mainStart = rule.at === 'end'
        ? s.start + Math.max(0, s.length - crop.cycleMonths - 1)
        : s.start + (rule.offset || 0);
      if (rule.cool) {
        const temp = seasonClimate(cond.climate, month(mainStart), crop.cycleMonths).temp;
        if (temp > crop.temp[2] + 2) continue;
      }
      out.push(win(mainStart, rule.span, s.label));
      const long = s.length >= crop.cycleMonths + 3;
      if (rule.late && long) out.push(win(s.start + s.length - crop.cycleMonths, rule.span, 'Late season'));
      if (rule.early && long) out.push(win(s.start, rule.span, 'Early season'));
    }
    const dry = rule.irrigated && dryStretch(rain, cond.climate.tempC);
    if (dry && dry.length >= 2) out.push(win(dry.start, 2, 'Dry season, irrigated', { irrigated: true }));
    return out;
  }
  // Start of the main rains, as for the detailed crops.
  const onset = seasons[0].start;
  if (crop.perennial) return [{ start: onset, end: onset, label: 'Start of the rains', perennial: true }];
  const out = [];
  for (let k = 0; k < 12; k++) {
    const m = ((onset - 1 + k) % 12) + 1;
    if (rain[m - 1] >= 50) out.push({ start: m, end: (m % 12) + 1, label: 'Rain-fed' });
  }
  return out.length ? out : [{ start: onset, end: (onset % 12) + 1, label: 'Rain-fed' }];
}

const LABEL_RANK = { High: 2, Moderate: 1, Low: 0 };
// Within a label, hand-checked crops rank above "general estimate" (EcoCrop)
// crops: EcoCrop's broad species ranges make perfect scores easy to reach.
const TIER_RANK = (r) => (r.crop?.tier === 'extended' ? 0 : 1);
export function compareResults(a, b) {
  return (LABEL_RANK[b.label] - LABEL_RANK[a.label])
    || (TIER_RANK(b) - TIER_RANK(a))
    || (Math.round(b.composite * 100) - Math.round(a.composite * 100))
    || (b.margin - a.margin);
}

/**
 * Scores one crop for a location. Returns the best rain-fed window and the
 * best irrigated (dry-season) window separately; either may be null.
 * cond = { climate: { rainMm[12], tempC[12] }, zone, soil: { ph, n, oc, p, k } }
 */
export function scoreCrop(crop, cond) {
  const windows = windowsFor(crop, cond);
  const best = (irrigated) => {
    const results = windows.filter((w) => !!w.irrigated === irrigated).map((w) => evaluateWindow(crop, w, cond));
    // Between windows of one crop, ties go to the calendar's main (first-listed) season.
    results.sort((a, b) => (LABEL_RANK[b.label] - LABEL_RANK[a.label])
      || (Math.round(b.composite * 100) - Math.round(a.composite * 100)));
    return results[0] || null;
  };
  return { crop, rainfed: best(false), irrigated: best(true) };
}

/**
 * Ranks all crops: rain-fed list (main view) and irrigated list (separate
 * section). In a desert every crop needs irrigation, so the irrigated results
 * become the main list (desert: true) and the separate section is empty.
 */
export function rankCrops(cond, crops = CROPS) {
  const all = crops.map((c) => scoreCrop(c, cond));
  const rainfed = all.map((r) => r.rainfed).filter(Boolean).sort(compareResults);
  const irrigated = all.map((r) => r.irrigated).filter(Boolean).sort(compareResults);
  if (!rainfed.length && irrigated.length) return { rainfed: irrigated, irrigated: [], desert: true };
  return { rainfed, irrigated, desert: false };
}
