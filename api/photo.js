// Vercel serverless function: GET /api/photo?name=Cowpea&sci=Vigna%20unguiculata
//
// Finds one photo for a crop, so the app can show pictures for whatever crops
// come up in a result without storing images in the repo.
//   1. Pexels (free licence, no credit required) — needs PEXELS_API_KEY
//   2. Wikimedia Commons, via the Wikipedia article for the scientific name
//      (free licences; the app links each photo to its Commons page for credit)
//
// Answers are cached on the CDN for 30 days and in memory per instance.
//
// Environment variable (Vercel project settings):
//   PEXELS_API_KEY — free key from https://www.pexels.com/api/

import { wikimediaPhoto } from '../js/photo-sources.js';

const memo = new Map();
const MEMO_MAX = 3000;

async function pexelsPhoto(name) {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return null;
  const url = `https://api.pexels.com/v1/search?${new URLSearchParams({ query: `${name} plant`, per_page: '8', orientation: 'landscape' })}`;
  const res = await fetch(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const { photos = [] } = await res.json();
  if (!photos.length) return null;
  // Prefer a photo whose description mentions the crop; Pexels search is loose.
  const word = name.toLowerCase().split(/[\s(]/)[0];
  const best = photos.find((p) => (p.alt || '').toLowerCase().includes(word));
  if (!best) return null;
  return {
    hero: best.src.large,       // ~940 px wide, compressed by Pexels
    src: best.src.medium,       // 350 px tall, for cards
    thumb: best.src.small,      // 130 px tall, for list thumbnails
    alt: best.alt || name,
    credit: `${best.photographer} on Pexels`,
    link: best.url,
    source: 'pexels',
  };
}

export default async function handler(req, res) {
  const name = String(req.query.name || '').slice(0, 80).trim();
  const sci = String(req.query.sci || '').slice(0, 80).trim();
  if (!name && !sci) return res.status(400).json({ error: 'name or sci is required' });

  const key = `${name}|${sci}`.toLowerCase();
  let photo = memo.get(key);
  if (photo === undefined) {
    try {
      photo = (name && await pexelsPhoto(name)) || await wikimediaPhoto(sci, name) || null;
    } catch (err) {
      console.error(err);
      return res.status(502).json({ error: 'photo lookup failed' });
    }
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
    memo.set(key, photo);
  }
  res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=604800');
  if (!photo) return res.status(404).json({ error: 'no photo found' });
  return res.status(200).json(photo);
}
