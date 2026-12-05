// Which African country a farm is in, worked out on the phone from simplified
// Natural Earth borders (data/countries-africa.json, ~100 KB, public domain).
// Used to show crop names in the country's own languages and to rank the
// country's common crops. Works offline once loaded.

// Rough box around Africa and its islands, for quick checks before the borders load.
export const AFRICA_BBOX = { west: -26, east: 64, south: -35.5, north: 38 };

export function inAfrica(lat, lon) {
  const b = AFRICA_BBOX;
  return lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
}

// Languages farmers are likely to know crops by, in the order names are shown
// (Wikidata language codes). Colonial languages are included where they are
// the common language of trade and extension (French, Portuguese, Arabic).
// Only languages Wikidata has crop names for (data/names/); e.g. Luo, Krio,
// Bemba and Mauritian Creole have none yet. Add them here once it does.
export const LANGUAGES = {
  // West Africa
  NG: ['yo', 'ha', 'ig'], GH: ['ak', 'ee', 'ha'], CI: ['fr'], BJ: ['fon', 'yo', 'fr'], TG: ['ee', 'fr'],
  BF: ['mos', 'ff', 'fr'], SN: ['wo', 'ff', 'fr'], ML: ['bm', 'ff', 'fr'], NE: ['ha', 'ff', 'fr'], GM: ['wo', 'ff'],
  GN: ['ff', 'fr'], GW: ['pt'], SL: [], LR: [], CV: ['pt'], MR: ['ar', 'ff', 'wo'],
  // Central Africa
  CM: ['fr', 'ff'], TD: ['ar', 'fr'], CF: ['sg', 'fr'], GQ: ['es', 'fr'], GA: ['fr'], CG: ['ln', 'kg', 'fr'],
  CD: ['ln', 'sw', 'kg'], AO: ['pt', 'kg'], ST: ['pt'],
  // East Africa and the Horn
  KE: ['sw', 'ki'], TZ: ['sw'], UG: ['lg', 'sw'], RW: ['rw'], BI: ['rn'], SS: ['din', 'ar'], SD: ['ar'],
  ET: ['am', 'om', 'ti'], ER: ['ti', 'ar'], DJ: ['so', 'fr'], SO: ['so'],
  // Southern Africa
  ZA: ['zu', 'xh', 'af', 'st', 'tn'], LS: ['st'], SZ: ['ss'], BW: ['tn'], NA: ['af'], ZW: ['sn', 'nd'],
  ZM: ['ny'], MW: ['ny'], MZ: ['pt', 'ny'], MG: ['mg'],
  // North Africa
  EG: ['ar'], LY: ['ar'], TN: ['ar', 'fr'], DZ: ['ar', 'fr'], MA: ['ar', 'zgh', 'fr'], EH: ['ar'],
  // Islands
  MU: ['fr'], SC: ['fr'], KM: ['fr', 'ar'], SH: [],
};

let borders = null;
function load() {
  borders ||= fetch('data/countries-africa.json')
    .then((r) => (r.ok ? r.json() : { countries: [] }))
    .then((j) => j.countries || [])
    .catch(() => []);
  return borders;
}

/** Ray casting: is the point inside the ring? */
function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Pure lookup, also used by the tests. Countries are ordered smallest first, so enclaves win. */
export function findCountry(countries, lat, lon) {
  for (const c of countries) {
    const [w, s, e, n] = c.bbox;
    if (lon < w || lon > e || lat < s || lat > n) continue;
    if (c.rings.some((ring) => inRing(lon, lat, ring))) return { iso: c.iso, name: c.name };
  }
  return null;
}

/** @returns Promise<{ iso, name } | null> — null outside Africa (or just off a simplified coast). */
export async function countryAt(lat, lon) {
  if (!inAfrica(lat, lon)) return null;
  const countries = await load();
  // Simplified coastlines can put a coastal farm just "at sea": look ~3 km, then ~9 km around.
  const hit = findCountry(countries, lat, lon);
  if (hit) return hit;
  for (const d of [0.03, 0.08]) {
    for (const [dy, dx] of [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, -d], [d, -d], [-d, d]]) {
      const near = findCountry(countries, lat + dy, lon + dx);
      if (near) return near;
    }
  }
  return null;
}
