// Reads the bundled offline Nigeria soil grid (fallback layer 6).
// Tiles are built by tools/build-soil-grid.mjs from iSDAsoil open data.

const PROPS = ['ph', 'n', 'oc', 'p', 'k'];
const NODATA = 255;

/**
 * iSDAsoil byte encoding -> real units. pH: x/10; nitrogen: expm1(x/100) g/kg;
 * organic carbon (g/kg), P and K (ppm): expm1(x/10).
 * Note: the STAC metadata lists expm1(x/10) for nitrogen too, but that gives
 * impossible values (thousands of g/kg); x/100 gives realistic 0.3–2 g/kg.
 */
export function decode(prop, byte) {
  if (byte == null || byte === NODATA) return null;
  if (prop === 'ph') return byte / 10;
  if (prop === 'n') return Math.expm1(byte / 100);
  return Math.expm1(byte / 10);
}

let indexPromise = null;
const tiles = new Map();

async function loadIndex(base) {
  if (!indexPromise) {
    indexPromise = fetch(`${base}index.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return indexPromise;
}

async function loadTile(base, key) {
  if (!tiles.has(key)) {
    tiles.set(key, fetch(`${base}${key}.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? new Uint8Array(b) : null))
      .catch(() => { tiles.delete(key); return null; }));
  }
  return tiles.get(key);
}

/** Reads one property from a tile, searching outward up to `radius` cells if the cell is empty. */
export function sampleTile(buf, cells, prop, row, col, radius = 3) {
  const pi = PROPS.indexOf(prop);
  const at = (r, c) => {
    if (r < 0 || c < 0 || r >= cells || c >= cells) return NODATA;
    return buf[pi * cells * cells + r * cells + c];
  };
  for (let d = 0; d <= radius; d++) {
    for (let dr = -d; dr <= d; dr++) {
      for (let dc = -d; dc <= d; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== d) continue;
        const v = at(row + dr, col + dc);
        if (v !== NODATA) return v;
      }
    }
  }
  return NODATA;
}

/** Returns { ph, n, oc, p, k } (nulls where unknown), or null if outside the grid. */
export async function gridSoil(lat, lon, base = 'data/soilgrid/') {
  const index = await loadIndex(base);
  if (!index) return null;
  const tLat = Math.floor(lat);
  const tLon = Math.floor(lon);
  const key = `${tLat}_${tLon}`;
  if (!index.tiles.includes(key)) return null;
  const buf = await loadTile(base, key);
  if (!buf) return null;
  const n = index.cells;
  const row = Math.min(n - 1, Math.floor((tLat + 1 - lat) * n));
  const col = Math.min(n - 1, Math.floor((lon - tLon) * n));
  const out = {};
  for (const p of PROPS) out[p] = decode(p, sampleTile(buf, n, p, row, col));
  return out;
}
