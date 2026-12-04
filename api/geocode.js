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
  const r = await fetch(`${ENDPOINT}?${params}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6000) });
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

export async function findPlaces(q, bias) {
  const first = await photon(q, bias, 15);
  const extra = settlements(first) < 4 ? await photon(q, bias, 10, SETTLEMENT_LAYERS) : [];
  let places = merge([first, extra]);
  if (!places.length && q.length >= 4) {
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
  let places = memo.get(key);
  if (!places) {
    try {
      places = await findPlaces(q, bias);
    } catch (err) {
      console.error(err);
      return res.status(502).json({ error: 'Place search is not available right now.' });
    }
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
    memo.set(key, places);
  }
  res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=604800');
  return res.status(200).json({ places });
}
