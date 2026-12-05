// Extended crop list from FAO EcoCrop (data/crops-extended.json, built by
// tools/build-ecocrop.mjs). Loaded lazily: only when the farmer searches or
// asks for more crops, so the first visit stays light.
//
// EcoCrop has no nutrient requirements, only a soil fertility class. That
// class is mapped to nutrient thresholds below (rough, labelled "general
// estimate" in the UI).

export const FERTILITY = {
  low: { n: [0.2, 0.5], oc: [2, 5], p: [1, 5], k: [20, 50] },
  moderate: { n: [0.4, 1.0], oc: [3, 8], p: [2, 10], k: [30, 80] },
  high: { n: [0.6, 1.5], oc: [5, 12], p: [4, 15], k: [40, 120] },
};

export const GROUP_NAMES = {
  cereal: 'Grains',
  legume: 'Beans & legumes',
  roots: 'Roots & tubers',
  vegetable: 'Vegetables',
  fruit: 'Fruit & nut trees',
  cash: 'Cash & oil crops',
  spice: 'Spices & medicinal',
  fodder: 'Animal feed',
  other: 'Other',
};

const GENERIC_N = 'Apply NPK 15-15-15 at planting; how much depends on the crop, so ask your extension officer for the rate. Well-rotted manure or compost also adds nitrogen.';
const LEGUME_N = 'This is a legume, so it fixes much of its own nitrogen. Use only a small starter dose of NPK at planting and focus on phosphorus.';
const PERENNIAL_N = 'For tree and long-lived crops, apply NPK or manure in a ring around each plant at the start of the rains, every year.';

/** Converts one EcoCrop entry into the crop shape used by js/scoring.js. */
export function toCrop(e) {
  const fert = FERTILITY[e.fer] || FERTILITY.moderate;
  const legume = e.group === 'legume';
  return {
    id: e.id,
    name: e.name,
    local: e.local || '',
    sci: e.sci,
    names: e.names || [],
    group: e.group,
    tier: 'extended',
    common: !!e.common,
    major: !!e.major,
    // EcoCrop rainfall ranges are annual totals (FAO's definition), so they are
    // compared with the year's rain, not rain over the growing cycle.
    rainBasis: 'annual',
    perennial: !!e.perennial,
    cycleDays: e.cycleDays,
    cycleMonths: e.perennial ? 12 : Math.min(12, Math.max(2, Math.round(e.cycleDays / 30))),
    legume,
    ph: e.ph || null,
    temp: e.temp,
    rain: e.rain,
    ...fert,
    nAdvice: e.perennial ? PERENNIAL_N : legume ? LEGUME_N : GENERIC_N,
  };
}

const files = new Map();
function loadFile(url) {
  if (!files.has(url)) {
    files.set(url, fetch(url)
      .then((r) => (r.ok ? r.json() : { crops: [] }))
      .catch(() => { files.delete(url); return { crops: [] }; }));
  }
  return files.get(url);
}
const crops = new Map();
function load(url) {
  if (!crops.has(url)) crops.set(url, loadFile(url).then((d) => d.crops.map(toCrop)));
  return crops.get(url);
}

const COMMON = 'data/crops-common.json';

/** Crops most grown somewhere in Africa (~60 KB): loaded with every result so they can be ranked. */
export const loadCommon = () => load(COMMON);

/** Which of those each country grows most (FAOSTAT): { byCountry: { NG: [ids] }, africa: [ids] }. */
export const loadCommonLists = () => loadFile(COMMON).then((d) => ({ byCountry: d.byCountry || {}, africa: d.africa || [] }));

/** Full extended list (~70 KB): loaded only for search or "rank more crops". */
export const loadExtended = () => load('data/crops-extended.json');

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Search crops by English, local or scientific name. Prefix matches on a word
 * rank above substring matches; detailed crops and the country's common crops
 * first. Local names cover the farm's country's languages (js/locale.js).
 */
export function searchCrops(crops, query, limit = 8) {
  const q = norm(query.trim());
  if (q.length < 2) return [];
  const scored = [];
  for (const c of crops) {
    const fields = [c.name, ...(c.local ? c.local.split('/') : []), ...(c.localAll || []), ...(c.names || []), c.sci || ''];
    let best = 0;
    for (const f of fields) {
      const t = norm(f.trim());
      if (!t) continue;
      if (t === q) best = Math.max(best, 4);
      else if (t.startsWith(q)) best = Math.max(best, 3);
      else if (t.split(/[\s(),-]+/).some((w) => w.startsWith(q))) best = Math.max(best, 2);
      else if (t.includes(q)) best = Math.max(best, 1);
    }
    if (best) {
      const boost = c.tier !== 'extended' ? 0.6 : c.common ? 0.5 : 0;
      scored.push([best + boost, c]);
    }
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  return scored.slice(0, limit).map(([, c]) => c);
}
