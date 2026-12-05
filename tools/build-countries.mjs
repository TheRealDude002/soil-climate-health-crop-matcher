// Builds data/countries-africa.json: simplified African country borders, used
// on the phone to tell which country a farm is in (for crop names in local
// languages and the country's common crops). Works offline.
//
// Source: Natural Earth 1:50m Admin 0 countries (public domain),
// https://www.naturalearthdata.com — via the natural-earth-vector repository.
// The file is read in memory; only the African part is written.
//
// Run: npm run build:countries

import { writeFile } from 'node:fs/promises';

const SRC = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const OUT = new URL('../data/countries-africa.json', import.meta.url);
const TOLERANCE = 0.02; // degrees (~2 km): fine for "which country", and keeps the file small

/** Douglas–Peucker simplification of one ring. */
function simplify(points, tol) {
  if (points.length <= 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-12;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * points[i][0] - dx * points[i][1] + bx * ay - by * ax) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** A closed ring starts and ends on the same point: split it at the point farthest from the start. */
function simplifyRing(ring, tol) {
  const [x0, y0] = ring[0];
  let far = 0;
  ring.forEach(([x, y], i) => { if (Math.hypot(x - x0, y - y0) > Math.hypot(ring[far][0] - x0, ring[far][1] - y0)) far = i; });
  if (far === 0) return ring;
  return [...simplify(ring.slice(0, far + 1), tol), ...simplify(ring.slice(far), tol).slice(1)];
}

const round = (v) => Math.round(v * 1000) / 1000;

const geo = await (await fetch(SRC)).json();
const countries = [];
for (const f of geo.features) {
  const p = f.properties;
  if (p.REGION_UN !== 'Africa') continue;
  // ISO_A2 is "-99" for a few places (e.g. Somaliland); ISO_A2_EH fills those in.
  const iso = [p.ISO_A2, p.ISO_A2_EH].find((c) => /^[A-Z]{2}$/.test(c || ''));
  // Remote islands Natural Earth files under Africa that are not African countries.
  if (!iso || ['IO', 'HM', 'TF', 'AU'].includes(iso)) continue;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const rings = [];
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const poly of polys) {
    // Outer rings only: African countries have no enclaves that matter here
    // except Lesotho, which is its own polygon inside South Africa, checked first.
    const ring = simplifyRing(poly[0], TOLERANCE).map(([x, y]) => [round(x), round(y)]);
    if (ring.length < 4) continue;
    for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    rings.push(ring);
  }
  if (rings.length) countries.push({ iso, name: p.NAME, bbox: [w, s, e, n], rings });
}
// Smaller countries first, so an enclave (Lesotho, Eswatini, The Gambia) wins over its neighbour.
countries.sort((a, b) => (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]) - (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]));

await writeFile(OUT, JSON.stringify({
  source: 'Natural Earth 1:50m Admin 0 countries (public domain), simplified',
  countries,
}));
console.log(`wrote ${countries.length} African countries`);
