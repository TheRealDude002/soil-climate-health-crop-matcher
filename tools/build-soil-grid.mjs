// Builds the offline soil grids (fallback layer 6) from iSDAsoil's open
// Cloud-Optimized GeoTIFFs on AWS (https://isdasoil.s3.amazonaws.com):
//   nigeria  ~1 km cells (0.01°) in 1°×1° tiles   -> data/soilgrid/
//   africa   ~9 km cells (1/12°) in 10°×10° tiles -> data/soilgrid-africa/
// The phone tries the fine Nigeria grid first, then the coarse Africa one.
//
// It reads only the region's window of a reduced-resolution overview using
// HTTP range requests, so it does not download the full files. Values are
// aggregated (median) into the grid and written as tiles named by their
// south-west corner: {lat}_{lon}.bin
//
// Tile format: 5 planes (ph, n, oc, p, k), each cells×cells uint8, row 0 =
// north edge, col 0 = west edge. Byte values are iSDAsoil's own encoding (see
// js/soilgrid.js for the back-transform). 255 = no data.
//
// Run: npm run build:soilgrid            (Nigeria)
//      npm run build:soilgrid -- africa  (Africa)

import { fromUrl } from 'geotiff';
import { mkdir, writeFile } from 'node:fs/promises';

const BASE = 'https://isdasoil.s3.amazonaws.com/soil_data';
const PROPS = ['ph', 'nitrogen_total', 'carbon_organic', 'phosphorous_extractable', 'potassium_extractable'];
const REGIONS = {
  // Overview 5: 2^5 * 30 m = 960 m pixels.
  nigeria: { overview: 5, bbox: { west: 2, east: 15, south: 4, north: 14 }, tile: 1, cells: 100, out: '../data/soilgrid/' },
  // Overview 8: 2^8 * 30 m = 7.7 km pixels. Mainland Africa and Madagascar.
  africa: { overview: 8, bbox: { west: -20, east: 60, south: -40, north: 40 }, tile: 10, cells: 120, out: '../data/soilgrid-africa/' },
};
const region = REGIONS[process.argv[2] || 'nigeria'];
if (!region) throw new Error(`unknown region; use one of ${Object.keys(REGIONS).join(', ')}`);
const { overview: OVERVIEW, bbox: BBOX, tile: TILE, cells: CELLS } = region;
const NODATA = 255;
const OUT = new URL(region.out, import.meta.url);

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
  const img = await tiff.getImage(Math.min(OVERVIEW, (await tiff.getImageCount()) - 1));
  const [x0, y0] = full.getOrigin();
  const [fullRes] = full.getResolution();
  const res = fullRes * (full.getWidth() / img.getWidth());
  const col = (lon) => Math.floor((toMercX(lon) - x0) / res);
  const row = (lat) => Math.floor((y0 - toMercY(lat)) / res);
  const win = [col(BBOX.west), row(BBOX.north), col(BBOX.east) + 1, row(BBOX.south) + 1];
  // Clamp to the image: the region box may reach past the data's edges.
  win[0] = Math.max(0, win[0]); win[1] = Math.max(0, win[1]);
  win[2] = Math.min(img.getWidth(), win[2]); win[3] = Math.min(img.getHeight(), win[3]);
  console.log(`${name}: reading ${Math.round(res)} m overview, window ${win.join(',')}`);
  const [band] = await img.readRasters({ window: win, samples: [0] });
  const w = win[2] - win[0];
  // Returns the median of overview pixels inside a lat/lon cell.
  return (south, west, north, east) => {
    const c0 = Math.max(0, col(west) - win[0]), c1 = Math.min(w - 1, col(east) - win[0]);
    const r0 = Math.max(0, row(north) - win[1]), r1 = Math.min(win[3] - win[1] - 1, row(south) - win[1]);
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
const step = TILE / CELLS;
for (let lat = BBOX.south; lat < BBOX.north; lat += TILE) {
  for (let lon = BBOX.west; lon < BBOX.east; lon += TILE) {
    const buf = new Uint8Array(PROPS.length * CELLS * CELLS);
    let filled = 0;
    for (let pi = 0; pi < PROPS.length; pi++) {
      for (let r = 0; r < CELLS; r++) {
        const north = lat + TILE - r * step;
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
  tileDegrees: TILE,
  cellDegrees: step,
  cells: CELLS,
  properties: ['ph', 'n', 'oc', 'p', 'k'],
  tiles: index,
}));
console.log(`wrote ${index.length} tiles`);
