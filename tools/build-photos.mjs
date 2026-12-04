// Builds data/photos.json: photo answers for the crops users see most (the 11
// detailed crops and the ~45 common Nigerian crops), so the app can start
// downloading those photos at once instead of asking /api/photo first.
//
//   npm run build:photos
//
// Uses Pexels when PEXELS_API_KEY is set (in the environment or .env.local),
// otherwise Wikimedia Commons. The key is only used here; it is not written out.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CROPS } from '../js/crops.js';
import { pexelsPhoto, wikimediaPhoto, photoName } from '../js/photo-sources.js';

const ROOT = resolve(import.meta.dirname, '..');
const envFile = join(ROOT, '.env.local');
if (!process.env.PEXELS_API_KEY && existsSync(envFile)) {
  const m = readFileSync(envFile, 'utf8').match(/^\s*PEXELS_API_KEY\s*=\s*"?([^"\r\n]+)"?/m);
  if (m) process.env.PEXELS_API_KEY = m[1].trim();
}
const key = process.env.PEXELS_API_KEY;
console.log(`Pexels: ${key ? 'on' : 'off, Wikimedia only'}`);

const common = JSON.parse(readFileSync(join(ROOT, 'data/crops-common.json'), 'utf8')).crops;
const crops = [...CROPS, ...common];

const out = {};
let pexels = 0, wiki = 0, none = 0;
for (const crop of crops) {
  const name = photoName(crop);
  let photo = null;
  try {
    photo = await pexelsPhoto(name, key) || await wikimediaPhoto(crop.sci, name);
  } catch (err) {
    console.warn(`  ${crop.id}: ${err.message}`);
  }
  if (photo) {
    // The app sets alt="" (the crop name is always next to the photo), so drop alt.
    const { alt, ...rest } = photo;
    out[crop.id] = rest;
    photo.source === 'pexels' ? pexels++ : wiki++;
  } else {
    out[crop.id] = null;
    none++;
  }
  console.log(`  ${name.padEnd(22)} ${photo ? photo.source.padEnd(10) : '—'.padEnd(10)} ${(photo?.alt || '').slice(0, 70)}`);
  await new Promise((r) => setTimeout(r, 250)); // be gentle with both APIs
}

writeFileSync(join(ROOT, 'data/photos.json'), JSON.stringify({ built: new Date().toISOString().slice(0, 10), photos: out }) + '\n');
console.log(`\n${crops.length} crops: ${pexels} Pexels, ${wiki} Wikimedia, ${none} without a photo -> data/photos.json`);
