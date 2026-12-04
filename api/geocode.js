// Vercel serverless function: GET /api/geocode?q=Ala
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

export default async function handler(req, res) {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ error: 'Type at least 2 letters.' });

  const key = q.toLowerCase();
  let places = memo.get(key);
  if (!places) {
    try {
      const url = `${ENDPOINT}?${new URLSearchParams({ q, bbox: NIGERIA_BBOX, limit: '10', lang: 'en' })}`;
      const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(`geocoder HTTP ${r.status}`);
      const json = await r.json();
      const seen = new Set();
      places = (json.features || [])
        // The bounding box also covers bits of Benin, Niger, Chad and Cameroon.
        .filter((f) => !f.properties?.countrycode || f.properties.countrycode === 'NG')
        .map(tidy)
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
        .filter((p) => {
          const k = `${p.name}|${p.detail}`.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        // Settlements, LGAs and postcodes first (what a farm is near), then buildings
        // and other points of interest; Photon's relevance order is kept within each.
        .map((p, i) => ({ p, i, rank: SETTLEMENT.has(p.kind) ? 0 : 1 }))
        .sort((a, b) => a.rank - b.rank || a.i - b.i)
        .map(({ p }) => p)
        .slice(0, 7);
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
