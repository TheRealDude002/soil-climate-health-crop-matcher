// Vercel serverless function: GET /api/geocode?q=Ogbomoso
//
// Place search for the "Search a town or village" box, limited to Nigeria.
// Uses OpenStreetMap's Nominatim, following its usage policy
// (https://operations.osmfoundation.org/policies/nominatim/):
//   - only runs when a farmer presses Search (no search-as-you-type)
//   - identifies the app with a User-Agent
//   - caches answers (CDN 30 days + in memory) so repeat searches never reach OSM
//   - at most 1 request per second from each server instance
//   - the app shows "© OpenStreetMap contributors" next to the results
//   - the provider can be switched without an app update: set GEOCODER_URL in
//     Vercel to another Nominatim-compatible /search endpoint.

const ENDPOINT = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'CropMatch/0.1 (https://soil-climate-health-crop-matcher.vercel.app)';
const memo = new Map();
const MEMO_MAX = 2000;
let last = 0;
let queue = Promise.resolve();

// Serialise outgoing requests at no more than one per second.
function throttled(fn) {
  const run = queue.then(async () => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}

function tidy(item) {
  const parts = String(item.display_name || '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'Nigeria');
  const name = item.name || parts[0] || 'Unnamed place';
  return {
    name,
    detail: parts.filter((p) => p !== name).slice(0, 3).join(', '),
    lat: Number(item.lat),
    lon: Number(item.lon),
  };
}

export default async function handler(req, res) {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (q.length < 2) return res.status(400).json({ error: 'Type at least 2 letters.' });

  const key = q.toLowerCase();
  let places = memo.get(key);
  if (!places) {
    try {
      const url = `${ENDPOINT}?${new URLSearchParams({
        q, format: 'jsonv2', countrycodes: 'ng', limit: '6', 'accept-language': 'en',
      })}`;
      const r = await throttled(() => fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8000) }));
      if (!r.ok) throw new Error(`geocoder HTTP ${r.status}`);
      places = (await r.json()).map(tidy).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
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
