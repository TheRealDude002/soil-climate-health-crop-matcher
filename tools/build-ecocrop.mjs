// Builds the extended crop list (data/crops-extended.json) from FAO EcoCrop.
//
// Source: FAO EcoCrop database (2,568 species), as published in the OpenCLIM
// ecocrop repository (https://github.com/OpenCLIM/ecocrop, EcoCrop_DB.csv).
// Cross-checked 2026-12-04 against the parameter file in the Recocrop R
// package: maize, cassava, cacao and okra match exactly; a few species (e.g.
// cowpea) differ between EcoCrop editions.
//
// Keeps cultivated species with complete temperature and rainfall ranges,
// drops ornamentals, weeds and environmental-only plants, and adds Nigerian
// local names, groups and a priority flag for common Nigerian crops.
//
// Run: npm run build:ecocrop [path-to-EcoCrop_DB.csv]

import { readFile, writeFile } from 'node:fs/promises';
import { parseCsv } from './lib/csv.mjs';

const SRC = 'https://raw.githubusercontent.com/OpenCLIM/ecocrop/main/EcoCrop_DB.csv';
const OUT = new URL('../data/crops-extended.json', import.meta.url);

// Species already covered by the hand-checked detailed crops (js/crops.js).
const DETAILED = new Set([
  'Zea mays', 'Manihot esculenta', 'Oryza sativa', 'Triticum aestivum', 'Sorghum bicolor',
  'Vigna unguiculata', 'Dioscorea rotundata', 'Lycopersicon esculentum', 'Solanum lycopersicum',
  'Capsicum annuum', 'Arachis hypogaea', 'Pennisetum glaucum', 'Pennisetum americanum',
]);

// Common Nigerian crops: display name, local names (Yoruba / Hausa / Igbo where
// known), group. Local names need review by native speakers.
const NIGERIA = {
  'Theobroma cacao': ['Cocoa', 'Koko', 'cash'],
  'Elaeis guineensis': ['Oil palm', 'Ope / Kwakwa / Nkwu', 'cash'],
  'Anacardium occidentale': ['Cashew', 'Kaju / Kanju', 'cash'],
  // EcoCrop's 'Musa sapientum' row is empty; plantains are AAB hybrids.
  'Musa acuminata x balbisiana': ['Plantain', 'Ogede agbagba / Ayaba / Ojoko', 'fruit'],
  'Musa acuminata': ['Banana', 'Ogede wewe / Ayaba / Unere', 'fruit'],
  'Colocasia esculenta': ['Cocoyam (taro)', 'Koko / Gwaza / Ede', 'roots'],
  'Xanthosoma sagittifolium': ['Cocoyam (tannia)', 'Koko / Gwaza / Ede', 'roots'],
  'Ipomoea batatas': ['Sweet potato', 'Anamo / Dankali', 'roots'],
  'Solanum tuberosum': ['Irish potato', 'Dankalin Turawa', 'roots'],
  'Dioscorea alata': ['Water yam', 'Ewura / Doya / Ji abana', 'roots'],
  'Dioscorea cayenensis': ['Yellow yam', 'Isu pupa / Doya / Ji oko', 'roots'],
  'Glycine max': ['Soybean', 'Ewa soya / Waken soya', 'legume'],
  'Vigna subterranea': ['Bambara groundnut', 'Epa roro / Gurjiya / Okpa', 'legume'],
  'Cajanus cajan': ['Pigeon pea', 'Otili / Waken masar / Fiofio', 'legume'],
  'Sesamum indicum': ['Sesame (beniseed)', 'Ridi', 'cash'],
  'Gossypium hirsutum': ['Cotton', 'Owu / Auduga / Owu', 'cash'],
  'Saccharum officinarum': ['Sugarcane', 'Ireke / Rake / Okpete', 'cash'],
  'Zingiber officinale': ['Ginger', 'Ata ile / Citta / Jinja', 'spice'],
  'Abelmoschus esculentus': ['Okra', 'Ila / Kubewa / Okwuru', 'vegetable'],
  'Telfairia occidentalis': ['Fluted pumpkin (ugu)', 'Ugu / Ugwu', 'vegetable'],
  'Amaranthus cruentus': ['Amaranth (green)', 'Efo tete / Alayyafo / Inine', 'vegetable'],
  'Amaranthus hybridus': ['Amaranth (green)', 'Efo tete / Alayyafo / Inine', 'vegetable'],
  'Solanum aethiopicum': ['Garden egg', 'Igba / Gauta / Anara', 'vegetable'],
  'Solanum macrocarpon': ['Garden egg (leafy)', 'Igbagba / Gauta / Anara', 'vegetable'],
  'Allium cepa': ['Onion', 'Alubosa / Albasa / Yabasi', 'vegetable'],
  'Brassica oleracea var. capitata': ['Cabbage', 'Kabeji', 'vegetable'],
  'Cucumis sativus': ['Cucumber', 'Kokumba', 'vegetable'],
  'Citrullus lanatus': ['Watermelon', 'Kankana', 'fruit'],
  'Citrullus colocynthis': ['Egusi melon', 'Egusi / Agushi / Egwusi', 'vegetable'],
  'Ananas comosus': ['Pineapple', 'Ope oyinbo / Abarba / Akwu oyibo', 'fruit'],
  'Carica papaya': ['Pawpaw', 'Ibepe / Gwanda', 'fruit'],
  'Mangifera indica': ['Mango', 'Mangoro / Mangwaro', 'fruit'],
  'Citrus sinensis': ['Sweet orange', 'Osan / Lemu / Oroma', 'fruit'],
  'Cola nitida': ['Kola nut', 'Obi / Goro / Oji', 'cash'],
  'Digitaria exilis': ['Fonio (acha)', 'Acha / Ewa', 'cereal'],
  'Oryza glaberrima': ['African rice', '', 'cereal'],
  'Vitellaria paradoxa': ['Shea', 'Emi / Kade / Okwuma', 'cash'],
  'Hibiscus sabdariffa': ['Roselle (zobo)', 'Isapa / Yakuwa / Zobo', 'vegetable'],
  'Moringa oleifera': ['Moringa', 'Ewe igbale / Zogale', 'vegetable'],
  'Curcuma longa': ['Turmeric', 'Ata ile pupa / Gangamau', 'spice'],
  'Coffea canephora': ['Coffee (robusta)', 'Kofi', 'cash'],
  'Hevea brasiliensis': ['Rubber', 'Roba', 'cash'],
  'Persea americana': ['Avocado', 'Pia', 'fruit'],
  'Psidium guajava': ['Guava', 'Gilofa / Gwaba', 'fruit'],
  'Cocos nucifera': ['Coconut', 'Agbon / Kwakwa / Aki oyibo', 'fruit'],
};

// EcoCrop category -> our group (first match wins).
const GROUPS = [
  [/cereals/, 'cereal'],
  [/pulses/, 'legume'],
  [/roots\/tubers/, 'roots'],
  [/vegetables/, 'vegetable'],
  [/fruits & nuts/, 'fruit'],
  [/medicinals & aromatic/, 'spice'],
  [/forage\/pasture|cover crop/, 'fodder'],
  [/materials|forest\/wood/, 'other'],
];
const EXCLUDE_ONLY = /^(ornamentals\/turf|environmental|weed|forest\/wood|NA|)$/;

const num = (v) => (v === '' || v === 'NA' || Number.isNaN(Number(v)) ? null : Number(v));
const range4 = (r, a, b, c, d) => {
  const v = [num(r[a]), num(r[b]), num(r[c]), num(r[d])];
  if (v.some((x) => x == null)) return null;
  if (!(v[0] <= v[1] && v[1] <= v[2] && v[2] <= v[3])) return null;
  if (v[0] === v[1]) v[0] = v[1] - 0.001; // avoid zero-width ramps
  if (v[2] === v[3]) v[3] = v[2] + 0.001;
  return v;
};
// Soil depth classes -> the depth (cm) at which roots have enough soil.
// "Deep" (>150 cm) counts as 100 cm: most field-crop roots are in the top metre,
// and iSDAsoil's depth-to-rock map stops at 200 cm.
const DEPTH_CM = { 'very shallow': 0, shallow: 20, medium: 50, deep: 100 };
const depthClass = (v) => {
  const m = String(v || '').match(/^(very shallow|shallow|medium|deep)/);
  return m ? DEPTH_CM[m[1]] : null;
};
/** [depth below which the crop fails, depth at which it is fully happy], in cm. */
function depthRange(r) {
  const opt = depthClass(r.DEP);
  const abs = depthClass(r.DEPR);
  if (opt == null && abs == null) return null;
  const want = opt ?? abs;
  const min = Math.min(abs ?? want, want);
  if (want === 0) return null; // grows in any depth
  return [min === want ? Math.round(want * 0.6) : min, want];
}
/** Soil textures: { opt: best, ok: tolerated }, each of light (sandy) / medium (loamy) / heavy (clay). */
function textureRange(r) {
  const list = (v) => {
    const parts = String(v || '').split(',').map((s) => s.trim());
    if (parts.includes('wide')) return ['light', 'medium', 'heavy'];
    return parts.filter((p) => ['light', 'medium', 'heavy'].includes(p));
  };
  const opt = list(r.TEXT);
  const ok = [...new Set([...opt, ...list(r.TEXTR)])];
  return opt.length ? { opt, ok } : null;
}

const species = (sci) => sci.split(/\s+/).slice(0, 2).join(' ');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function cleanNames(comname) {
  // Keep plain-ASCII names (English and transliterated), dedupe, cap.
  const seen = new Set();
  const out = [];
  for (const raw of comname.split(',')) {
    const n = raw.trim().replace(/\s+/g, ' ');
    if (!n || /[^\x20-\x7e]/.test(n)) continue;
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
    if (out.length >= 8) break;
  }
  return out;
}

const input = process.argv[2];
const text = input ? await readFile(input, 'latin1') : Buffer.from(await (await fetch(SRC)).arrayBuffer()).toString('latin1');
const rows = parseCsv(text);

const crops = [];
const usedIds = new Set();
for (const r of rows) {
  const sci = r.ScientificName.trim();
  const sp = species(sci);
  if (DETAILED.has(sp)) continue;
  // Exact match first; species-level match only for plain two-word names, so
  // varieties (e.g. cauliflower, Brassica oleracea var. botrytis) keep their own names.
  const ng = NIGERIA[sci] || (sci.split(/\s+/).length === 2 ? NIGERIA[sp] : null);
  const cats = r.CAT.split(',').map((s) => s.trim()).filter(Boolean);
  const cultivated = /grown on/.test(r.PLAT);
  const foodCat = cats.some((c) => /cereals|pulses|roots|vegetables|fruits/.test(c));
  const usefulCat = cats.some((c) => !EXCLUDE_ONLY.test(c));
  if (!ng && !(usefulCat && (cultivated || foodCat))) continue;

  const temp = range4(r, 'TMIN', 'TOPMN', 'TOPMX', 'TMAX');
  const rain = range4(r, 'RMIN', 'ROPMN', 'ROPMX', 'RMAX');
  if (!temp || !rain) continue;
  const ph = range4(r, 'PHMIN', 'PHOPMN', 'PHOPMX', 'PHMAX');

  let gmin = num(r.GMIN);
  let gmax = num(r.GMAX);
  if (!gmin || !gmax) { gmin = null; gmax = null; }
  const perennialOnly = r.LISPA.includes('perennial') && !/annual|biennial/.test(r.LISPA);
  const woody = r.LISPA.includes('perennial') && (/tree/.test(r.LIFO) || (/shrub/.test(r.LIFO) && !(gmin != null && (gmin + gmax) / 2 < 250)));
  let cycleDays = gmin != null ? Math.round((gmin + gmax) / 2) : null;
  // Perennial = scored on the whole year: trees/shrubs, long cycles, or
  // perennial-only plants with long or unknown cycles. Short-cycle
  // "perennials" (e.g. leafy garden egg, 70 days) are grown season by season.
  const perennial = woody || (cycleDays != null && cycleDays >= 300)
    || (perennialOnly && (cycleDays == null || cycleDays >= 250));
  if (cycleDays == null) cycleDays = perennial ? 365 : 120;

  const names = cleanNames(r.COMNAME);
  const name = ng ? ng[0] : (names[0] ? names[0][0].toUpperCase() + names[0].slice(1) : sp);
  let group = ng ? ng[2] : null;
  if (!group) {
    const cat = cats.join(',');
    group = (GROUPS.find(([re]) => re.test(cat)) || [null, 'other'])[1];
  }
  let id = `x-${slug(sp)}`;
  if (usedIds.has(id)) id = `x-${slug(sci)}`;
  if (usedIds.has(id)) continue;
  usedIds.add(id);

  crops.push({
    id, sci, name,
    ...(ng && ng[1] ? { local: ng[1] } : {}),
    names,
    group,
    perennial,
    cycleDays,
    temp: temp.map((v) => +v.toFixed(3)),
    rain: rain.map((v) => +v.toFixed(3)),
    ...(ph ? { ph: ph.map((v) => +v.toFixed(3)) } : {}),
    ...(depthRange(r) ? { depth: depthRange(r) } : {}),
    ...(textureRange(r) ? { texture: textureRange(r) } : {}),
    fer: ['low', 'moderate', 'high'].includes(r.FER.split(',')[0].trim()) ? r.FER.split(',')[0].trim() : 'moderate',
    ...(ng ? { common: true } : {}),
    ...(/grown on large scale/.test(r.PLAT) ? { major: true } : {}),
  });
}

crops.sort((a, b) => (b.common ? 1 : 0) - (a.common ? 1 : 0) || a.name.localeCompare(b.name));
await writeFile(OUT, JSON.stringify({
  source: 'FAO EcoCrop database, via OpenCLIM/ecocrop EcoCrop_DB.csv',
  note: 'General species-level ranges, not variety-specific. Local names need review.',
  crops,
}));
// Small file of common Nigerian crops, loaded with every result so they can be
// ranked without downloading the full list.
await writeFile(new URL('../data/crops-common.json', import.meta.url), JSON.stringify({
  source: 'FAO EcoCrop database, via OpenCLIM/ecocrop EcoCrop_DB.csv',
  crops: crops.filter((c) => c.common),
}));
const missing = Object.keys(NIGERIA).filter((k) => !crops.some((c) => c.sci.startsWith(k)));
console.log(`wrote ${crops.length} crops (${crops.filter((c) => c.common).length} common Nigerian)`);
if (missing.length) console.log('not found / incomplete in EcoCrop:', missing.join(', '));
