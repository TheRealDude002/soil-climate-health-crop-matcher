// Builds the offline Nigeria soil grid (fallback layer 6) from iSDAsoil's
// open Cloud-Optimized GeoTIFFs on AWS (https://isdasoil.s3.amazonaws.com).
//
// It reads only the Nigeria window of a reduced-resolution overview (~960 m
// pixels) using HTTP range requests, so it does not download the full files.
// Values are aggregated (median) into a 0.01° grid (~1.1 km) and written as
// 1°×1° tiles: data/soilgrid/{lat}_{lon}.bin
//
// Tile format: 5 planes (ph, n, oc, p, k), each 100×100 uint8, row 0 = north
// edge, col 0 = west edge. Byte values are iSDAsoil's own encoding (see
// js/soilgrid.js for the back-transform). 255 = no data.
//
// Run: npm run build:soilgrid

import { fromUrl } from 'geotiff';
import { mkdir, writeFile } from 'node:fs/promises';

const BASE = 'https://isdasoil.s3.amazonaws.com/soil_data';
const PROPS = ['ph', 'nitrogen_total', 'carbon_organic', 'phosphorous_extractable', 'potassium_extractable'];
const OVERVIEW = 5; // 2^5 * 30 m = 960 m pixels
const BBOX = { west: 2, east: 15, south: 4, north: 14 }; // whole-degree tiles covering Nigeria
const CELLS = 100; // cells per tile side -> 0.01°
const NODATA = 255;
const OUT = new URL('../data/soilgrid/', import.meta.url);

const R = 6378137;
const toMercX = (lon) => (lon * Math.PI / 180) * R;
const toMercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2)) * R;

async function withRetry(fn, label, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw err;
      console.log(`${label}: attempt ${i} failed, retrying`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

async function readProperty(name) {
  return withRetry(() => readPropertyOnce(name), name);
}

async function readPropertyOnce(name) {
  const tiff = await fromUrl(`${BASE}/${name}/${name}.tif`, { allowFullFile: false});
  const full = await tiff.getImage(0);
  const img = await tiff.getImage(OVERVIEW);
  const [x0, y0] = full.getOrigin();
  const [fullRes] = full.getResolution();
  const res = fullRes * (full.getWidth() / img.getWidth());
  const col = (lon) => Math.floor((toMercX(lon) - x0) / res);
  const row = (lat) => Math.floor((y0 - toMercY(lat)) / res);
  const win = [col(BBOX.west), row(BBOX.north), col(BBOX.east) + 1, row(BBOX.south) + 1];
  console.log(`${name}: reading overview ${OVERVIEW} window ${win.join(',')}`);
  const [band] = await img.readRasters({ window: win, samples: [0] });
  const w = win[2] - win[0];
  // Returns the median of overview pixels inside a lat/lon cell.
  return (south, west, north, east) => {
    const c0 = col(west) - win[0], c1 = col(east) - win[0];
    const r0 = row(north) - win[1], r1 = row(south) - win[1];
    const vals = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const v = band[r * w + c];
        if (v !== NODATA && v !== undefined) vals.push(v);
      }
    }
    if (!vals.length) return NODATA;
    vals.sort((a, b) => a - b);
    return vals[vals.length >> 1];
  };
}

const samplers = [];
for (const p of PROPS) samplers.push(await readProperty(p));

await mkdir(OUT, { recursive: true });
const index = [];
const step = 1 / CELLS;
for (let lat = BBOX.south; lat < BBOX.north; lat++) {
  for (let lon = BBOX.west; lon < BBOX.east; lon++) {
    const buf = new Uint8Array(PROPS.length * CELLS * CELLS);
    let filled = 0;
    for (let pi = 0; pi < PROPS.length; pi++) {
      for (let r = 0; r < CELLS; r++) {
        const north = lat + 1 - r * step;
        for (let c = 0; c < CELLS; c++) {
          const west = lon + c * step;
          const v = samplers[pi](north - step, west, north, west + step);
          buf[pi * CELLS * CELLS + r * CELLS + c] = v;
          if (v !== NODATA) filled++;
        }
      }
    }
    if (filled === 0) continue; // all ocean / outside Africa
    await writeFile(new URL(`${lat}_${lon}.bin`, OUT), buf);
    index.push(`${lat}_${lon}`);
  }
}
await writeFile(new URL('index.json', OUT), JSON.stringify({
  source: 'iSDAsoil (Hengl et al. 2021, Sci Rep 11:6130), CC-BY 4.0',
  depth: '0-20 cm',
  cellDegrees: step,
  cells: CELLS,
  properties: ['ph', 'n', 'oc', 'p', 'k'],
  tiles: index,
}));
console.log(`wrote ${index.length} tiles`);
