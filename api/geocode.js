// Vercel serverless function: GET /api/geocode?q=Ala[&lat=7.5&lon=4]
//
// Type-ahead place search for the location panel: towns, villages, districts
// and postcodes anywhere in Africa, called as the farmer types (the app waits ~250 ms
// between letters and cancels stale requests).
//
// Uses Photon (https://photon.komoot.io), an OpenStreetMap search built for
// search-as-you-type. Its terms: free for projects with fair use; heavy use is
// throttled and availability is not guaranteed. To be a good citizen:
//   - answers are cached on the CDN for 30 days and in memory, so popular
//     prefixes ("Ib", "Iba"...) are answered without reaching Photon
//   - the app identifies itself with a User-Agent
//   - "© OpenStreetMap contributors" is shown under the results
// To switch to another Photon-compatible service (e.g. a self-hosted one),
// set GEOCODER_URL in Vercel; no app update needed.
//
// Better answers than a plain Photon call:
//   - nearby first: with lat/lon (the farmer's last pin or position) places
//     near them rank higher. The position is rounded to half a degree (~50 km)
//     so answers stay shareable on the CDN and the exact farm is never sent on.
//   - deeper: if few towns/villages come back (shops and roads named after a
//     town crowd them out), a second search asks for settlements only.
//   - spelling: if nothing matches, common local spelling swaps are tried
//     (Oshogbo/Osogbo, Ogbomosho/Ogbomoso, Ijebu-Ode/Ijebu Ode).
//
// Note: OpenStreetMap's Nominatim is NOT used here: its policy forbids
// search-as-you-type.

const ENDPOINT = process.env.GEOCODER_URL || 'https://photon.komoot.io/api/';
const USER_AGENT = 'CropMatch/0.2 (https://soil-climate-health-crop-matcher.vercel.app)';
// Box around Africa and its islands; it also takes in southern Europe and
// Arabia, so answers are then kept to African countries (ISO codes).
const AFRICA_BBOX = '-26,-35.5,64,38';
const AFRICA = new Set(('DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW '
  + 'ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW').split(' '));
const memo = new Map();
const MEMO_MAX = 5000;

const KIND = {
  city: 'City', town: 'Town', village: 'Village', hamlet: 'Village', suburb: 'Area', neighbourhood: 'Area',
  quarter: 'Area', locality: 'Place', isolated_dwelling: 'Place', farm: 'Farm', administrative: 'Area',
  state: 'State', county: 'LGA', postcode: 'Postcode', postal_code: 'Postcode',
};

const SETTLEMENT = new Set(['City', 'Town', 'Village', 'Area', 'LGA', 'District', 'State', 'Postcode', 'Farm']);
// Photon's layers for towns, villages, neighbourhoods and LGAs.
const SETTLEMENT_LAYERS = ['city', 'locality', 'district', 'county'];

function tidy(f) {
  const p = f.properties || {};
  const [lon, lat] = f.geometry?.coordinates || [];
  const isPostcode = p.osm_value === 'postcode' || p.type === 'postcode' || (/^\d{6}$/.test(p.name || '') && !p.street);
  const name = p.name || p.postcode || p.city || p.county || 'Unnamed place';
  const area = [p.city !== name ? p.city : null, p.county !== name ? p.county : null, p.state !== name ? p.state : null]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i);
  let kind = isPostcode ? 'Postcode' : (KIND[p.osm_value] || KIND[p.type] || (p.osm_key === 'highway' ? 'Road' : 'Place'));
  // Counties are LGAs in Nigeria; elsewhere call them districts.
  if (kind === 'LGA' && p.countrycode && p.countrycode !== 'NG') kind = 'District';
  return {
    name,
    // Two levels of area, then the country (several countries share place names).
    detail: [...area.slice(0, 2), p.country !== name ? p.country : null].filter(Boolean).join(', '),
    kind,
    postcode: !isPostcode && p.postcode ? p.postcode : '',
    lat: Number(lat),
    lon: Number(lon),
  };
}

async function photon(q, bias, limit, layers = []) {
  const params = new URLSearchParams({ q, bbox: AFRICA_BBOX, limit: String(limit), lang: 'en' });
  if (bias) {
    params.set('lat', bias.lat);
    params.set('lon', bias.lon);
    params.set('zoom', '9');
    params.set('location_bias_scale', '0.3');
  }
  for (const l of layers) params.append('layer', l);
  const get = () => fetch(`${ENDPOINT}?${params}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6000) });
  let r = await get();
  // Photon is sometimes briefly overloaded: one retry after a short pause.
  if (r.status === 503 || r.status === 429) {
    await new Promise((ok) => setTimeout(ok, 700));
    r = await get();
  }
  if (!r.ok) throw new Error(`geocoder HTTP ${r.status}`);
  const json = await r.json();
  return (json.features || [])
    .filter((f) => !f.properties?.countrycode || AFRICA.has(f.properties.countrycode))
    .map(tidy)
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

/** Other common spellings of the same name (place names, Nigerian ones especially, are written several ways). */
export function variants(q) {
  const out = new Set();
  const add = (v) => { if (v.toLowerCase() !== q.toLowerCase()) out.add(v); };
  add(q.replace(/-/g, ' '));
  add(q.replace(/sh/gi, 's'));
  add(q.replace(/(^|[^s])s(?!h)/i, '$1sh'));
  add(q.replace(/([aeiou])\1/gi, '$1'));
  add(q.replace(/ch/gi, 'c'));
  return [...out].slice(0, 3);
}

/** Drop repeats: same name and area, or same name within ~10 km (a town node and its boundary). */
function merge(lists) {
  const seen = new Set();
  return lists.flat().filter((p) => {
    const n = p.name.toLowerCase();
    const keys = [`${n}|${p.detail.toLowerCase()}`, `${n}@${p.lat.toFixed(1)},${p.lon.toFixed(1)}`];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

const settlements = (list) => list.filter((p) => SETTLEMENT.has(p.kind)).length;

/**
 * One Photon search, plus (deep) a settlements-only search when towns and
 * villages are crowded out, plus (spellings) local spelling swaps when nothing
 * matches. Each costs Photon calls, so the extra steps are only used for the
 * farmer's own words, not for the address fallbacks below.
 */
export async function findPlaces(q, bias, { spellings = true, deep = true } = {}) {
  const first = await photon(q, bias, 15);
  const extra = deep && q.length >= 4 && settlements(first) < 2 ? await photon(q, bias, 10, SETTLEMENT_LAYERS) : [];
  let places = merge([first, extra]);
  if (!places.length && spellings && q.length >= 4) {
    for (const v of variants(q).slice(0, 2)) {
      places = merge([await photon(v, bias, 10)]);
      if (places.length) break;
    }
  }
  return places
    // Settlements, LGAs and postcodes first (what a farm is near), then buildings
    // and other points of interest; Photon's order (relevance and nearness) is kept within each.
    .map((p, i) => ({ p, i, rank: SETTLEMENT.has(p.kind) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ p }) => p)
    .slice(0, 8);
}

// Nigerian addresses are often given as directions: "Odumosu Street off
// Aroyewun", "Church Road by Ojuelegba", "opposite Shoprite". Photon looks for
// every word in one place, so these find nothing, or fuzzy-match the
// direction word itself ("off" -> Offin). The parts are searched on their own.
const CONNECTOR = /\s+(?:off|near|beside|opposite|behind|by|close to|after|before|beyond)\s+/i;
const STREET_WORD = /\b(?:street|str|st|road|rd|close|avenue|ave|crescent|cres|lane|ln|way|drive|dr)\b\.?/gi;
// "Off", "by" and "opposite" mean right next to it; 5 km allows for the
// landmark being an area whose centre is some way from the street.
const NEAR_KM = 5;

/** Drop a leading house number: "12B, Odumosu Street" -> "Odumosu Street". */
const withoutNumber = (q) => q.replace(/^\s*(?:no\.?\s*)?\d+[a-z]?\b\s*,?\s*/i, '').trim();
/** "Aroyewun Street" -> "Aroyewun". */
const bareName = (s) => s.replace(STREET_WORD, ' ').replace(/\s+/g, ' ').trim();

function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const roundBias = (p) => ({ lat: (Math.round(p.lat * 2) / 2).toFixed(1), lon: (Math.round(p.lon * 2) / 2).toFixed(1) });

/**
 * Drop fuzzy look-alikes (Fadili for "Fadeyi"): keep places whose name contains
 * the main word searched for. If none do, the farmer may have misspelt it, so
 * keep everything.
 */
function relevant(places, text) {
  const words = bareName(text).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
  const main = words.sort((a, b) => b.length - a.length)[0];
  if (!main) return places;
  const kept = places.filter((p) => p.name.toLowerCase().includes(main));
  return kept.length ? kept : places;
}

/** One part of an address, in one Photon call, or two if it names a street ("Aroyewun Street" -> "Aroyewun"). */
async function findPart(text, bias) {
  const opts = { spellings: false, deep: false };
  const places = relevant(await findPlaces(text, bias, opts), text);
  if (places.length) return { places, used: text };
  const bare = bareName(text);
  if (bare.length >= 3 && bare.toLowerCase() !== text.toLowerCase()) {
    const more = relevant(await findPlaces(bare, bias, opts), bare);
    if (more.length) return { places: more, used: bare };
  }
  return { places: [], used: text };
}

const elsewhere = (shown) => `Showing places called "${shown}", which may be somewhere else. Pick one only if it is right, or choose on the map.`;

/**
 * @returns { places, note } — note says what was shown instead when the full
 * address was not found. At most about 4 Photon calls per search.
 */
export async function search(q, bias) {
  const query = withoutNumber(q) || q;

  // "X off Y": find Y, then X close to it.
  const [street, ref] = query.split(CONNECTOR).map((s) => s?.trim());
  if (street && ref && ref.length >= 3) {
    const landmark = await findPart(ref, bias);
    const anchor = landmark.places[0];
    if (anchor) {
      const near = (await findPart(street, roundBias(anchor))).places.filter((p) => km(p, anchor) <= NEAR_KM);
      if (near.length) return { places: merge([near, landmark.places]).slice(0, 8), note: '' };
      return {
        places: landmark.places,
        note: `"${street}" is not on the map yet. Showing "${landmark.used}" instead. Pick it, then move the pin to your farm.`,
      };
    }
    // The landmark is not mapped: the street on its own, wherever it is.
    const alone = await findPart(street, bias);
    if (alone.places.length) {
      return { places: alone.places, note: `"${ref}" is not on the map. ${elsewhere(alone.used)}` };
    }
    return { places: [], note: '' };
  }

  // A single name: the full search, with spelling swaps unless it has a comma
  // (an address) or names a street (tried bare below instead).
  const parts = query.split(/\s*,\s*/).filter((p) => p.length >= 3);
  const namesStreet = bareName(query) !== query;
  const places = await findPlaces(query, bias, { spellings: parts.length < 2 && !namesStreet });
  if (places.length) return { places, note: '' };

  // Area fallback: the parts on their own, the last first (addresses usually
  // end with the area: "Odumosu Street, Mafoluku, Oshodi"). At most two more calls.
  const tried = new Set([query.toLowerCase()]);
  const candidates = [];
  for (const part of [...parts].reverse()) {
    for (const text of [part, bareName(part)]) {
      if (text.length >= 3 && !tried.has(text.toLowerCase())) {
        tried.add(text.toLowerCase());
        candidates.push(text);
      }
    }
  }
  for (const text of candidates.slice(0, 2)) {
    const found = relevant(await findPlaces(text, bias, { spellings: false, deep: false }), text);
    if (found.length) return { places: found, note: `"${query}" is not on the map. ${elsewhere(text)}` };
  }
  return { places: [], note: '' };
}

function readBias(query) {
  const lat = Number(query.lat);
  const lon = Number(query.lon);
  if (!query.lat || !query.lon || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -35.5 || lat > 38 || lon < -26 || lon > 64) return null;
  const r = (v) => (Math.round(v * 2) / 2).toFixed(1);
  return { lat: r(lat), lon: r(lon) };
}

export default async function handler(req, res) {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ error: 'Type at least 2 letters.' });
  const bias = readBias(req.query);

  const key = `${q.toLowerCase()}|${bias ? `${bias.lat},${bias.lon}` : ''}`;
  let answer = memo.get(key);
  if (!answer) {
    try {
      answer = await search(q, bias);
    } catch (err) {
      console.error(err);
      return res.status(502).json({ error: 'Place search is not available right now.' });
    }
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
    memo.set(key, answer);
  }
  res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=604800');
  return res.status(200).json(answer);
}
