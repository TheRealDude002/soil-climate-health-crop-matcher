// Vercel serverless function: GET /api/geocode?q=Ala[&lat=7.5&lon=4]
//
// Type-ahead place search for the location panel: towns, villages, LGAs and
// postcodes in Nigeria, called as the farmer types (the app waits ~250 ms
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
const NIGERIA_BBOX = '2.6,4.2,14.7,13.9';
const memo = new Map();
const MEMO_MAX = 5000;

const KIND = {
  city: 'City', town: 'Town', village: 'Village', hamlet: 'Village', suburb: 'Area', neighbourhood: 'Area',
  quarter: 'Area', locality: 'Place', isolated_dwelling: 'Place', farm: 'Farm', administrative: 'Area',
  state: 'State', county: 'LGA', postcode: 'Postcode', postal_code: 'Postcode',
};

const SETTLEMENT = new Set(['City', 'Town', 'Village', 'Area', 'LGA', 'State', 'Postcode', 'Farm']);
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
  return {
    name,
    detail: area.slice(0, 2).join(', '),
    kind: isPostcode ? 'Postcode' : (KIND[p.osm_value] || KIND[p.type] || (p.osm_key === 'highway' ? 'Road' : 'Place')),
    postcode: !isPostcode && p.postcode ? p.postcode : '',
    lat: Number(lat),
    lon: Number(lon),
  };
}

async function photon(q, bias, limit, layers = []) {
  const params = new URLSearchParams({ q, bbox: NIGERIA_BBOX, limit: String(limit), lang: 'en' });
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
    // The bounding box also covers bits of Benin, Niger, Chad and Cameroon.
    .filter((f) => !f.properties?.countrycode || f.properties.countrycode === 'NG')
    .map(tidy)
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

/** Other common spellings of the same name (Nigerian place names are written several ways). */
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

export async function findPlaces(q, bias, { spellings = true } = {}) {
  const first = await photon(q, bias, 15);
  const extra = settlements(first) < 4 ? await photon(q, bias, 10, SETTLEMENT_LAYERS) : [];
  let places = merge([first, extra]);
  if (!places.length && spellings && q.length >= 4) {
    for (const v of variants(q)) {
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
// every word in one place, so these find nothing. When the whole address
// fails, the parts are searched on their own.
const CONNECTOR = /\s+(?:off|near|beside|opposite|behind|by|close to|after|before|beyond)\s+/i;
const STREET_WORD = /\b(?:street|str|st|road|rd|close|avenue|ave|crescent|cres|lane|ln|way|drive|dr)\b\.?/gi;
// "Off", "by" and "opposite" mean right next to it; 5 km allows for the
// landmark being an area whose centre is some way from the street.
const NEAR_KM = 5;

/** Drop a leading house number: "12B, Odumosu Street" -> "Odumosu Street". */
const withoutNumber = (q) => q.replace(/^\s*(?:no\.?\s*)?\d+[a-z]?\b\s*,?\s*/i, '').trim();

function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const roundBias = (p) => ({ lat: (Math.round(p.lat * 2) / 2).toFixed(1), lon: (Math.round(p.lon * 2) / 2).toFixed(1) });

/** One part of an address; if it names a street that is not mapped, also try the bare name ("Aroyewun"). */
async function findPart(text, bias) {
  const places = await findPlaces(text, bias, { spellings: false });
  if (places.length) return { places, used: text };
  const bare = text.replace(STREET_WORD, ' ').replace(/\s+/g, ' ').trim();
  if (bare.length >= 3 && bare.toLowerCase() !== text.toLowerCase()) {
    const more = await findPlaces(bare, bias, { spellings: false });
    if (more.length) return { places: more, used: bare };
  }
  return { places: [], used: text };
}

/** @returns { places, note } — note says what was shown instead, when the full address was not found. */
export async function search(q, bias) {
  const query = withoutNumber(q) || q;

  // "X off Y": find Y, then X close to it. Done before the full search, which
  // would fuzzy-match the direction word itself ("off" -> Offin).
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
  }

  const places = await findPlaces(query, bias);
  if (places.length) return { places, note: '' };

  // Area fallback: try the other parts on their own, the last first (addresses
  // usually end with the area: "Odumosu Street, Mafoluku, Oshodi").
  const parts = query.split(/\s*,\s*/).flatMap((s) => s.split(CONNECTOR)).map((s) => s.trim()).filter((s) => s.length >= 3);
  const bare = (s) => s.replace(STREET_WORD, ' ').replace(/\s+/g, ' ').trim();
  const tried = new Set([query.toLowerCase()]);
  const candidates = [];
  for (const part of [...parts].reverse()) {
    for (const text of [part, bare(part)]) {
      if (text.length >= 3 && !tried.has(text.toLowerCase())) {
        tried.add(text.toLowerCase());
        candidates.push(text);
      }
    }
  }
  // At most three more searches, to stay within Photon's fair use.
  for (const text of candidates.slice(0, 3)) {
    const found = await findPlaces(text, bias, { spellings: false });
    if (found.length) {
      return { places: found, note: `"${query}" is not on the map. Showing places called "${text}". Pick the right one, then move the pin to your farm.` };
    }
  }
  return { places: [], note: '' };
}

function readBias(query) {
  const lat = Number(query.lat);
  const lon = Number(query.lon);
  if (!query.lat || !query.lon || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < 4 || lat > 14 || lon < 2.5 || lon > 15) return null;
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
