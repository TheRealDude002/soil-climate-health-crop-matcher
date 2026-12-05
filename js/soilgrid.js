// Reads the bundled offline soil grids (fallback layer 6): a fine ~1 km grid
// for Nigeria (data/soilgrid) and a coarse ~9 km one for all of Africa
// (data/soilgrid-africa). Built by tools/build-soil-grid.mjs from iSDAsoil.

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

const indexes = new Map();
const tiles = new Map();

async function loadIndex(base) {
  if (!indexes.has(base)) {
    indexes.set(base, fetch(`${base}index.json`).then((r) => (r.ok ? r.json() : null)).catch(() => { indexes.delete(base); return null; }));
  }
  return indexes.get(base);
}

async function loadTile(base, key) {
  const id = base + key;
  if (!tiles.has(id)) {
    tiles.set(id, fetch(`${base}${key}.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? new Uint8Array(b) : null))
      .catch(() => { tiles.delete(id); return null; }));
  }
  return tiles.get(id);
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
  const size = index.tileDegrees || 1;
  const tLat = Math.floor(lat / size) * size;
  const tLon = Math.floor(lon / size) * size;
  const key = `${tLat}_${tLon}`;
  if (!index.tiles.includes(key)) return null;
  const buf = await loadTile(base, key);
  if (!buf) return null;
  const n = index.cells;
  const row = Math.min(n - 1, Math.floor(((tLat + size - lat) / size) * n));
  const col = Math.min(n - 1, Math.floor(((lon - tLon) / size) * n));
  const out = {};
  for (const p of PROPS) out[p] = decode(p, sampleTile(buf, n, p, row, col));
  return out;
}
