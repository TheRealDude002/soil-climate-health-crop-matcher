// Fallback layer 7: typical topsoil values per zone for Nigeria, used only
// when no point or grid soil data exists. Shown with a clear warning.
//
// Values are medians of the bundled iSDAsoil grid (0–20 cm) by latitude band,
// computed 2026-12-04: humid ≈ 4–7°N, subhumid ≈ 7–9°N, semiarid ≈ 9–11°N,
// arid ≈ 11–14°N. Units: n, oc g/kg; p, k mg/kg.

export const NIGERIA_BBOX = { west: 2.6, east: 14.7, south: 4.2, north: 13.9 };

export const REGIONAL_SOIL = {
  humid: { ph: 5.4, n: 1.5, oc: 13.9, p: 8, k: 66 },
  subhumid: { ph: 5.9, n: 1.0, oc: 8.0, p: 8, k: 73 },
  semiarid: { ph: 6.1, n: 0.65, oc: 5.7, p: 9, k: 73 },
  arid: { ph: 6.4, n: 0.39, oc: 3.5, p: 6.4, k: 59 },
};

export function inNigeria(lat, lon) {
  const b = NIGERIA_BBOX;
  return lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
}

export function regionalSoil(lat, lon, zone) {
  if (!inNigeria(lat, lon)) return null;
  return { ...REGIONAL_SOIL[zone] };
}
