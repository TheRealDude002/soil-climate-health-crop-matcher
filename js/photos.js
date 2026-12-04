// Crop photos for the UI, fastest source first:
//   1. data/photos.json — built ahead of time for the ~56 crops people see most
//      (npm run build:photos). No lookup, so the image download starts at once.
//   2. This phone's saved answers (30 days).
//   3. /api/photo — Pexels, then Wikimedia, cached on the CDN.
//   4. Wikimedia directly, if the API is unavailable.
// The images themselves are kept by the service worker (sw.js), so a photo seen
// once shows instantly afterwards, even offline.

import { wikimediaPhoto, photoName } from './photo-sources.js';

const TTL = 30 * 24 * 3600 * 1000;
const pending = new Map();

let built = {};
const ready = fetch('data/photos.json')
  .then((r) => (r.ok ? r.json() : { photos: {} }))
  .then((j) => { built = j.photos || {}; })
  .catch(() => { /* fall back to lookups */ });

function saved(id) {
  try {
    const hit = JSON.parse(localStorage.getItem(`photo:${id}`) || 'null');
    if (hit && Date.now() - hit.t < TTL) return hit;
  } catch { /* ignore */ }
  return null;
}

async function lookup(crop) {
  const q = new URLSearchParams({ name: photoName(crop), sci: crop.sci || '' });
  try {
    const res = await fetch(`/api/photo?${q}`, { signal: AbortSignal.timeout(8000) });
    if (res.ok) return await res.json();
    // Our function answers 404 with JSON when nothing was found; any other 404
    // (no function, e.g. a plain static server) falls through to Wikimedia.
    if (res.status === 404 && (res.headers.get('content-type') || '').includes('json')) return null;
  } catch { /* fall through */ }
  return wikimediaPhoto(crop.sci, photoName(crop));
}

/** @returns Promise<{hero, src, thumb, credit, link, source} | null> */
export async function cropPhoto(crop) {
  await ready;
  if (crop.id in built) return built[crop.id];
  const hit = saved(crop.id);
  if (hit) return hit.photo;
  if (pending.has(crop.id)) return pending.get(crop.id);
  const p = lookup(crop)
    .catch(() => undefined)
    .then((photo) => {
      if (photo !== undefined) {
        try { localStorage.setItem(`photo:${crop.id}`, JSON.stringify({ t: Date.now(), photo })); } catch { /* ignore */ }
      }
      pending.delete(crop.id);
      return photo ?? null;
    });
  pending.set(crop.id, p);
  return p;
}
