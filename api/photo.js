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

import { pexelsPhoto, wikimediaPhoto } from '../js/photo-sources.js';

const memo = new Map();
const MEMO_MAX = 3000;

export default async function handler(req, res) {
  const name = String(req.query.name || '').slice(0, 80).trim();
  const sci = String(req.query.sci || '').slice(0, 80).trim();
  if (!name && !sci) return res.status(400).json({ error: 'name or sci is required' });

  const key = `${name}|${sci}`.toLowerCase();
  let photo = memo.get(key);
  if (photo === undefined) {
    try {
      photo = await pexelsPhoto(name, process.env.PEXELS_API_KEY) || await wikimediaPhoto(sci, name) || null;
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
