// Vercel serverless function: GET /api/soil?lat=..&lon=..
//
// Keeps the iSDAsoil login on the server (never sent to the phone) and covers
// soil fallback layers 3–5:
//   3. server cache  — CDN cache (s-maxage) plus an in-memory cache per instance
//   4. iSDAsoil live — logs in, queries the 0–20 cm topsoil values, plus the
//                      land itself: texture, stones, depth to rock and slope
//   5. nearby points — if the exact point has no data (road, river, town),
//                      tries points ~300 m around
//
// Environment variables (set in the Vercel project settings):
//   ISDA_USERNAME, ISDA_PASSWORD  — free account from https://www.isda-africa.com/isdasoil/

const API = 'https://api.isda-africa.com';
const PROPS = {
  ph: 'ph',
  n: 'nitrogen_total',
  oc: 'carbon_organic',
  p: 'phosphorous_extractable',
  k: 'potassium_extractable',
};
// The land itself (not changed by fertiliser). Layer names from
// https://api.isda-africa.com/isdasoil/v2/layers
const SITE = {
  texture: 'texture_class',     // USDA class, 0–20 cm
  clay: 'clay_content',         // %
  sand: 'sand_content',         // %
  stones: 'stone_content',      // %
  depth: 'bedrock_depth',       // cm, 0–200
  slope: 'slope_angle',         // degrees
};
const NEARBY_DEG = 0.003; // ~330 m
const MEMO_MAX = 2000;

let token = null;
let tokenExpires = 0;
const memo = new Map();

async function login() {
  if (token && Date.now() < tokenExpires) return token;
  const { ISDA_USERNAME: username, ISDA_PASSWORD: password } = process.env;
  if (!username || !password) {
    const err = new Error('iSDAsoil credentials are not configured');
    err.code = 'not_configured';
    throw err;
  }
  const res = await fetch(`${API}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`iSDAsoil login failed: HTTP ${res.status}`);
  const json = await res.json();
  token = json.access_token;
  tokenExpires = Date.now() + 50 * 60 * 1000; // tokens last 60 min; refresh early
  return token;
}

function pick(property, name) {
  const entries = property?.[name];
  if (!Array.isArray(entries)) return null;
  // Topsoil where a layer has depths; bedrock depth and slope have one value.
  const top = entries.find((e) => String(e?.depth?.value ?? '') === '0-20') || entries[0];
  const v = top?.value?.value;
  if (typeof v === 'string' && v.trim()) return v.trim();
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

async function query(lat, lon, retried = false) {
  const t = await login();
  // No depth filter: bedrock depth (0–200 cm) and slope are not given per 0–20 cm layer.
  const url = `${API}/isdasoil/v2/soilproperty?lat=${lat}&lon=${lon}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(8000) });
  if (res.status === 401 && !retried) {
    token = null;
    return query(lat, lon, true);
  }
  if (!res.ok) throw new Error(`iSDAsoil query failed: HTTP ${res.status}`);
  const json = await res.json();
  const values = {};
  for (const [key, name] of Object.entries(PROPS)) values[key] = pick(json.property, name);
  const site = {};
  for (const [key, name] of Object.entries(SITE)) site[key] = pick(json.property, name);
  return { values, site };
}

const filled = (v) => Object.values(v).filter((x) => x != null).length;

async function lookup(lat, lon) {
  const here = await query(lat, lon);
  if (filled(here.values) === 5) return { ...here, source: 'isda-live' };
  const d = NEARBY_DEG;
  const around = [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, -d], [d, -d], [-d, d]];
  for (const [dy, dx] of around) {
    const near = await query(+(lat + dy).toFixed(4), +(lon + dx).toFixed(4)).catch(() => null);
    if (near && filled(near.values) > filled(here.values)) {
      const values = { ...here.values };
      for (const k of Object.keys(PROPS)) if (values[k] == null) values[k] = near.values[k];
      const site = filled(here.site) ? here.site : near.site;
      return { values, site, source: filled(here.values) ? 'isda-live' : 'isda-nearby' };
    }
  }
  return { ...here, source: 'isda-live' };
}

export default async function handler(req, res) {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'lat and lon are required numbers' });
  }
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (memo.has(key)) {
    res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=86400');
    return res.status(200).json({ ...memo.get(key), source: 'isda-cache' });
  }
  try {
    const result = await lookup(+lat.toFixed(4), +lon.toFixed(4));
    if (filled(result.values) === 0) {
      return res.status(404).json({ error: 'iSDAsoil has no data for this point' });
    }
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
    memo.set(key, result);
    // Soil maps don't change: let the CDN keep answers for 30 days.
    res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=86400');
    return res.status(200).json(result);
  } catch (err) {
    const status = err.code === 'not_configured' ? 503 : 502;
    return res.status(status).json({ error: err.message, code: err.code || 'upstream_error' });
  }
}
