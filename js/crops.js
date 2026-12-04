// Crop requirement ranges and planting calendars.
//
// Ranges are trapezoids: [absMin, optMin, optMax, absMax].
//   - below absMin / above absMax  -> score 0 (crop fails)
//   - between optMin and optMax    -> score 1 (ideal)
//   - in between                   -> linear ramp
// Nutrient ranges are one-sided: [absMin, optMin] (more is never penalised).
//
// Units
//   ph        soil pH in water, topsoil
//   n         total nitrogen, g/kg
//   oc        organic carbon, g/kg
//   p         extractable phosphorus, mg/kg
//   k         extractable potassium, mg/kg
//   rain      rainfall over the growing cycle (mm), from the planting month
//   temp      mean air temperature over the growing cycle (°C)
//
// Sources: starting estimates from FAO EcoCrop, FAO crop water needs, and
// IITA production guides. These are NOT final agronomic values and should be
// checked against regional sources (see PRD section 9).

export const CROPS = [
  {
    id: 'maize', sci: 'Zea mays', group: 'cereal', tier: 'detailed', name: 'Maize', local: 'Agbado / Masara / Oka', cycleMonths: 4, legume: false,
    ph: [4.5, 5.5, 7.0, 8.5], temp: [12, 20, 30, 38], rain: [300, 500, 900, 1600],
    n: [0.5, 1.5], oc: [4, 12], p: [3, 15], k: [30, 100],
    nAdvice: 'Apply NPK 15-15-15 at planting (about 4 bags of 50 kg per hectare), then top-dress with urea (about 2 bags per hectare) 4–6 weeks after planting.',
  },
  {
    id: 'cassava', sci: 'Manihot esculenta', group: 'roots', tier: 'detailed', name: 'Cassava', local: 'Ege / Rogo / Akpu', cycleMonths: 10, legume: false,
    ph: [4.0, 5.0, 6.5, 8.0], temp: [16, 22, 30, 36], rain: [500, 1000, 1800, 3500],
    n: [0.4, 1.0], oc: [3, 8], p: [2, 10], k: [40, 120],
    nAdvice: 'Cassava needs little nitrogen but a lot of potassium. Apply NPK 15-15-15 (about 8 bags of 50 kg per hectare) 4–8 weeks after planting.',
  },
  {
    id: 'rice', sci: 'Oryza sativa', group: 'cereal', tier: 'detailed', name: 'Rice (upland)', local: 'Iresi / Shinkafa / Osikapa', cycleMonths: 4, legume: false,
    ph: [4.0, 5.0, 6.5, 8.0], temp: [15, 22, 30, 37], rain: [500, 800, 1300, 2200],
    n: [0.5, 1.5], oc: [4, 12], p: [3, 12], k: [30, 90],
    nAdvice: 'Apply NPK 15-15-15 (about 4 bags of 50 kg per hectare) at planting and urea (about 2 bags per hectare) split at tillering and panicle start.',
  },
  {
    id: 'wheat', sci: 'Triticum aestivum', group: 'cereal', tier: 'detailed', name: 'Wheat', local: 'Alkama', cycleMonths: 4, legume: false,
    ph: [5.0, 6.0, 7.5, 8.5], temp: [6, 15, 22, 28], rain: [200, 350, 650, 1100],
    n: [0.5, 1.5], oc: [4, 12], p: [3, 15], k: [30, 100],
    nAdvice: 'Apply NPK 15-15-15 (about 4 bags of 50 kg per hectare) at planting and urea (about 2 bags per hectare) 3–4 weeks after planting.',
  },
  {
    id: 'sorghum', sci: 'Sorghum bicolor', group: 'cereal', tier: 'detailed', name: 'Sorghum', local: 'Oka baba / Dawa', cycleMonths: 4, legume: false,
    ph: [4.5, 5.5, 7.5, 8.5], temp: [15, 24, 32, 40], rain: [250, 450, 800, 1400],
    n: [0.4, 1.2], oc: [3, 10], p: [3, 12], k: [30, 90],
    nAdvice: 'Apply NPK 15-15-15 (about 3 bags of 50 kg per hectare) at planting and urea (about 1 bag per hectare) 4–5 weeks after planting.',
  },
  {
    id: 'cowpea', sci: 'Vigna unguiculata', group: 'legume', tier: 'detailed', name: 'Cowpea', local: 'Ewa / Wake / Agwa', cycleMonths: 3, legume: true,
    ph: [4.5, 5.5, 7.0, 8.0], temp: [15, 22, 30, 37], rain: [200, 350, 650, 1100],
    n: [0.3, 0.8], oc: [4, 10], p: [3, 15], k: [30, 80],
    nAdvice: 'Cowpea fixes its own nitrogen. Use a small starter dose only (about 1 bag of NPK 15-15-15 per hectare) and focus on phosphorus (single superphosphate).',
  },
  {
    id: 'yam', sci: 'Dioscorea rotundata', group: 'roots', tier: 'detailed', name: 'Yam', local: 'Isu / Doya / Ji', cycleMonths: 8, legume: false,
    ph: [4.5, 5.5, 6.5, 7.8], temp: [18, 24, 30, 35], rain: [600, 1000, 1600, 2600],
    n: [0.5, 1.2], oc: [5, 15], p: [3, 12], k: [40, 120],
    nAdvice: 'Apply NPK 15-15-15 (about 6 bags of 50 kg per hectare) in a ring around each mound 6–8 weeks after planting. Yam responds well to manure.',
  },
  {
    id: 'tomato', sci: 'Solanum lycopersicum', group: 'vegetable', tier: 'detailed', name: 'Tomato', local: 'Tomati / Tumatur', cycleMonths: 4, legume: false,
    ph: [5.0, 6.0, 7.0, 8.0], temp: [12, 19, 26, 33], rain: [200, 400, 700, 1300],
    n: [0.6, 1.5], oc: [5, 15], p: [5, 20], k: [40, 120],
    nAdvice: 'Apply NPK 15-15-15 (about 6 bags of 50 kg per hectare) at transplanting and urea (about 2 bags per hectare) split over flowering and fruiting.',
  },
  {
    id: 'pepper', sci: 'Capsicum annuum', group: 'vegetable', tier: 'detailed', name: 'Pepper', local: 'Ata / Barkono / Ose', cycleMonths: 5, legume: false,
    ph: [4.8, 5.8, 7.0, 8.0], temp: [14, 20, 29, 35], rain: [300, 600, 1200, 1900],
    n: [0.6, 1.5], oc: [5, 15], p: [5, 20], k: [40, 120],
    nAdvice: 'Apply NPK 15-15-15 (about 5 bags of 50 kg per hectare) at transplanting and urea (about 2 bags per hectare) split at flowering and first harvest.',
  },
  {
    id: 'groundnut', sci: 'Arachis hypogaea', group: 'legume', tier: 'detailed', name: 'Groundnut', local: 'Epa / Gyada / Ahu oyibo', cycleMonths: 4, legume: true,
    ph: [4.5, 5.5, 7.0, 8.0], temp: [16, 23, 30, 37], rain: [300, 500, 1000, 1600],
    n: [0.3, 0.8], oc: [3, 10], p: [3, 15], k: [30, 80],
    nAdvice: 'Groundnut fixes its own nitrogen. Use a small starter dose only (about 1 bag of NPK 15-15-15 per hectare); add gypsum at flowering if pods are poorly filled.',
  },
  {
    id: 'millet', sci: 'Pennisetum glaucum', group: 'cereal', tier: 'detailed', name: 'Millet', local: 'Jero / Gero', cycleMonths: 3, legume: false,
    ph: [4.0, 5.0, 7.5, 8.5], temp: [16, 25, 33, 41], rain: [150, 300, 600, 1100],
    n: [0.3, 1.0], oc: [2, 8], p: [2, 10], k: [20, 70],
    nAdvice: 'Apply NPK 15-15-15 (about 2 bags of 50 kg per hectare) at planting and urea (about 1 bag per hectare) 3–4 weeks after planting.',
  },
];

// The land each crop needs, matched against iSDAsoil's depth-to-rock and
// texture maps.
//   depth    [cm below which the crop fails, cm at which roots have enough soil]
//   texture  { opt: best soils, ok: tolerated }: light = sandy, medium = loamy,
//            heavy = clay
// From FAO EcoCrop's depth and texture classes (same rules as the extended
// crops, see tools/build-ecocrop.mjs), except where noted.
const LIGHT = 'light';
const MEDIUM = 'medium';
const HEAVY = 'heavy';
const ALL = [LIGHT, MEDIUM, HEAVY];
const LAND = {
  // EcoCrop has no texture for maize; FAO: best on well-drained loams.
  maize: { depth: [20, 50], texture: { opt: [MEDIUM], ok: ALL } },
  cassava: { depth: [30, 50], texture: { opt: [MEDIUM, LIGHT], ok: ALL } },
  // EcoCrop's rice entry is paddy rice; upland rice needs soil that holds water.
  rice: { depth: [20, 50], texture: { opt: [MEDIUM, HEAVY], ok: ALL } },
  wheat: { depth: [20, 50], texture: { opt: [MEDIUM], ok: [MEDIUM, HEAVY] } },
  sorghum: { depth: [30, 50], texture: { opt: [HEAVY, MEDIUM], ok: ALL } },
  cowpea: { depth: [20, 50], texture: { opt: [MEDIUM, LIGHT], ok: ALL } },
  // IITA: deep, loose, well-drained loams (EcoCrop lists heavy soils as best,
  // which does not match yam growing in Nigeria).
  yam: { depth: [50, 100], texture: { opt: [MEDIUM, LIGHT], ok: ALL } },
  tomato: { depth: [12, 20], texture: { opt: [MEDIUM], ok: ALL } },
  pepper: { depth: [30, 50], texture: { opt: [MEDIUM], ok: [MEDIUM, LIGHT] } },
  // Pods form underground: loose sandy loams are best, clay makes lifting hard.
  groundnut: { depth: [30, 50], texture: { opt: [LIGHT, MEDIUM], ok: [LIGHT, MEDIUM] } },
  millet: { depth: [50, 100], texture: { opt: [MEDIUM, LIGHT], ok: [MEDIUM, LIGHT] } },
};
for (const crop of CROPS) Object.assign(crop, LAND[crop.id]);

// Rainfall zones, decided from long-term annual rainfall (NASA POWER). Named
// by rainfall, not geography: e.g. POWER under-reports rain on the Jos
// plateau, so a geographic name ("Sudan savanna") would be wrong there.
export const ZONES = {
  humid: { name: 'Wet (1,600 mm+ rain a year)', minRain: 1600 },
  subhumid: { name: 'Moderately wet (1,100–1,600 mm)', minRain: 1100 },
  semiarid: { name: 'Fairly dry (650–1,100 mm)', minRain: 650 },
  arid: { name: 'Dry (under 650 mm)', minRain: 0 },
};

export function zoneFor(annualRainMm) {
  if (annualRainMm >= ZONES.humid.minRain) return 'humid';
  if (annualRainMm >= ZONES.subhumid.minRain) return 'subhumid';
  if (annualRainMm >= ZONES.semiarid.minRain) return 'semiarid';
  return 'arid';
}

// Planting windows by zone, approximated from the FAO Crop Calendar for
// Nigeria (bundled static data — not a live call). Months are 1–12.
// irrigated: true means the window falls in the dry season and only works with
// irrigation, so rainfall is not scored for it.
const w = (start, end, label, irrigated = false) => ({ start, end, label, irrigated });

export const CALENDAR = {
  maize: {
    humid: [w(3, 4, 'Early season'), w(8, 9, 'Late season')],
    subhumid: [w(4, 5, 'Main season'), w(7, 8, 'Late season')],
    semiarid: [w(5, 6, 'Main season')],
    arid: [w(6, 7, 'Main season')],
  },
  cassava: {
    humid: [w(3, 6, 'Main season'), w(9, 10, 'Late season')],
    subhumid: [w(4, 7, 'Main season')],
    semiarid: [w(5, 7, 'Main season')],
    arid: [w(6, 7, 'Main season')],
  },
  rice: {
    humid: [w(4, 6, 'Main season')],
    subhumid: [w(5, 6, 'Main season')],
    semiarid: [w(6, 7, 'Main season')],
    arid: [w(7, 7, 'Main season')],
  },
  wheat: {
    humid: [w(11, 12, 'Dry season, irrigated', true)],
    subhumid: [w(11, 12, 'Dry season, irrigated', true)],
    semiarid: [w(11, 12, 'Dry season, irrigated', true)],
    arid: [w(11, 12, 'Dry season, irrigated', true)],
  },
  sorghum: {
    humid: [w(6, 7, 'Main season')],
    subhumid: [w(6, 7, 'Main season')],
    semiarid: [w(6, 7, 'Main season')],
    arid: [w(6, 7, 'Main season')],
  },
  cowpea: {
    humid: [w(8, 9, 'Late season'), w(4, 5, 'Early season')],
    subhumid: [w(7, 8, 'Main season')],
    semiarid: [w(7, 8, 'Main season')],
    arid: [w(7, 8, 'Main season')],
  },
  yam: {
    humid: [w(2, 4, 'Main season')],
    subhumid: [w(3, 4, 'Main season')],
    semiarid: [w(4, 5, 'Main season')],
    arid: [w(6, 6, 'Main season')],
  },
  tomato: {
    humid: [w(10, 11, 'Dry season, irrigated', true), w(3, 4, 'Early rains')],
    subhumid: [w(10, 11, 'Dry season, irrigated', true), w(5, 6, 'Main season')],
    semiarid: [w(10, 11, 'Dry season, irrigated', true), w(6, 7, 'Main season')],
    arid: [w(10, 11, 'Dry season, irrigated', true)],
  },
  pepper: {
    humid: [w(4, 5, 'Main season')],
    subhumid: [w(5, 6, 'Main season')],
    semiarid: [w(6, 6, 'Main season')],
    arid: [w(7, 7, 'Main season')],
  },
  groundnut: {
    humid: [w(4, 5, 'Main season'), w(8, 9, 'Late season')],
    subhumid: [w(5, 6, 'Main season')],
    semiarid: [w(6, 7, 'Main season')],
    arid: [w(6, 7, 'Main season')],
  },
  millet: {
    humid: [w(5, 6, 'Main season')],
    subhumid: [w(6, 6, 'Main season')],
    semiarid: [w(6, 7, 'Main season')],
    arid: [w(6, 7, 'Main season')],
  },
};

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Registry of every crop the app knows: detailed crops, plus extended
// (EcoCrop) crops once they are loaded.
const REGISTRY = new Map(CROPS.map((c) => [c.id, c]));

export function registerCrops(list) {
  for (const c of list) if (!REGISTRY.has(c.id)) REGISTRY.set(c.id, c);
}

export function allCrops() {
  return [...REGISTRY.values()];
}

export function cropById(id) {
  return REGISTRY.get(id);
}
