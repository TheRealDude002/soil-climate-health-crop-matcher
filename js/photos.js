// Crop photos for the UI. Asks /api/photo (Pexels, then Wikimedia, cached on the
// CDN). If that is unavailable (local dev, offline API), asks Wikimedia directly.
// Answers, including "no photo", are kept on the phone for 30 days.

import { wikimediaPhoto } from './photo-sources.js';

const TTL = 30 * 24 * 3600 * 1000;
const pending = new Map();

function cached(id) {
  try {
    const hit = JSON.parse(localStorage.getItem(`photo:${id}`) || 'null');
    if (hit && Date.now() - hit.t < TTL) return hit;
  } catch { /* ignore */ }
  return null;
}

async function lookup(crop) {
  const q = new URLSearchParams({ name: crop.name.replace(/\s*\(.*\)/, ''), sci: crop.sci || '' });
  try {
    const res = await fetch(`/api/photo?${q}`, { signal: AbortSignal.timeout(8000) });
    if (res.ok) return await res.json();
    // Our function answers 404 with JSON when nothing was found; any other 404
    // (no function, e.g. local dev) falls through to Wikimedia.
    if (res.status === 404 && (res.headers.get('content-type') || '').includes('json')) return null;
  } catch { /* fall through */ }
  return wikimediaPhoto(crop.sci, crop.name.replace(/\s*\(.*\)/, ''));
}

/** @returns Promise<{src, thumb, alt, credit, link, source} | null> */
export function cropPhoto(crop) {
  const hit = cached(crop.id);
  if (hit) return Promise.resolve(hit.photo);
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
