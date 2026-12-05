// Builds data/crops-common.json: the crops each African country actually grows
// most, ranked with every result next to the 11 detailed crops.
//
// Source: FAOSTAT, Crops and livestock products (QCL), Africa bulk file
// (CC BY 4.0, https://www.fao.org/faostat/). Read in memory, not saved.
// Each country's crops are ranked by harvested area (average of the last three
// years reported) and matched to FAO EcoCrop species. Nigeria also keeps its
// hand-picked list (local vegetables such as ugu that FAOSTAT does not list).
// Run after build:ecocrop.
//
// Run: npm run build:common

import { readFile, writeFile } from 'node:fs/promises';
import { readZip } from './lib/unzip.mjs';
import { parseCsv } from './lib/csv.mjs';
import { CROPS } from '../js/crops.js';

const SRC = 'https://bulks-faostat.fao.org/production/Production_Crops_Livestock_E_Africa.zip';
const OUT = new URL('../data/crops-common.json', import.meta.url);
const PER_COUNTRY = 25;
const AFRICA_TOP = 30;

// FAOSTAT area code (M49) -> ISO 3166 alpha-2.
const M49 = {
  '012': 'DZ', '024': 'AO', '204': 'BJ', '072': 'BW', '854': 'BF', '108': 'BI', '132': 'CV', '120': 'CM', '140': 'CF',
  '148': 'TD', '174': 'KM', '178': 'CG', '384': 'CI', '180': 'CD', '262': 'DJ', '818': 'EG', '226': 'GQ', '232': 'ER',
  '748': 'SZ', '231': 'ET', '266': 'GA', '270': 'GM', '288': 'GH', '324': 'GN', '624': 'GW', '404': 'KE', '426': 'LS',
  '430': 'LR', '434': 'LY', '450': 'MG', '454': 'MW', '466': 'ML', '478': 'MR', '480': 'MU', '504': 'MA', '508': 'MZ',
  '516': 'NA', '562': 'NE', '566': 'NG', '646': 'RW', '678': 'ST', '686': 'SN', '690': 'SC', '694': 'SL', '706': 'SO',
  '710': 'ZA', '728': 'SS', '729': 'SD', '768': 'TG', '788': 'TN', '800': 'UG', '834': 'TZ', '894': 'ZM', '716': 'ZW',
};

// FAOSTAT item -> detailed crop id, or EcoCrop scientific name(s). Totals and
// "n.e.c." (not elsewhere classified) groups are left out, except where one
// crop dominates (teff in Ethiopia and Eritrea).
const ITEMS = {
  'Maize (corn)': 'maize', 'Green corn (maize)': 'maize', Sorghum: 'sorghum', 'Cassava, fresh': 'cassava', Millet: 'millet',
  Rice: 'rice', 'Groundnuts, excluding shelled': 'groundnut', 'Cow peas, dry': 'cowpea', Yams: 'yam', Wheat: 'wheat',
  Tomatoes: 'tomato', 'Chillies and peppers, green (Capsicum spp. and Pimenta spp.)': 'pepper',
  'Chillies and peppers, dry (Capsicum spp., Pimenta spp.), raw': 'pepper',
  'Beans, dry': 'Phaseolus vulgaris', 'Other beans, green': 'Phaseolus vulgaris', 'String beans': 'Phaseolus vulgaris',
  'Cocoa beans': 'Theobroma cacao', 'Oil palm fruit': 'Elaeis guineensis', 'Sesame seed': 'Sesamum indicum',
  'Plantains and cooking bananas': 'Musa acuminata x balbisiana', Bananas: 'Musa acuminata', 'Soya beans': 'Glycine max',
  'Seed cotton, unginned': 'Gossypium hirsutum', 'Coffee, green': ['Coffea arabica', 'Coffea canephora'],
  'Cashew nuts, in shell': 'Anacardium occidentale', 'Sweet potatoes': 'Ipomoea batatas', Olives: 'Olea europaea',
  Barley: 'Hordeum vulgare', 'Sunflower seed': 'Helianthus annuus', Okra: 'Abelmoschus esculentus',
  Potatoes: 'Solanum tuberosum', Taro: 'Colocasia esculenta', Melonseed: 'Citrullus colocynthis',
  'Sugar cane': 'Saccharum officinarum', 'Onions and shallots, dry (excluding dehydrated)': 'Allium cepa',
  'Onions and shallots, green': 'Allium cepa', 'Mangoes, guavas and mangosteens': 'Mangifera indica',
  Fonio: 'Digitaria exilis', 'Pigeon peas, dry': 'Cajanus cajan', 'Broad beans and horse beans, dry': 'Vicia faba',
  'Broad beans and horse beans, green': 'Vicia faba', 'Karite nuts (sheanuts)': 'Vitellaria paradoxa',
  'Unmanufactured tobacco': 'Nicotiana tabacum', 'Coconuts, in shell': 'Cocos nucifera', 'Kola nuts': 'Cola nitida',
  'Almonds, in shell': 'Prunus dulcis', Oranges: 'Citrus sinensis', Dates: 'Phoenix dactylifera',
  'Pumpkins, squash and gourds': 'Cucurbita maxima', 'Peas, dry': 'Pisum sativum', 'Peas, green': 'Pisum sativum',
  'Bambara beans, dry': 'Vigna subterranea', 'Tea leaves': 'Camellia sinensis', Pineapples: 'Ananas comosus',
  'Chick peas, dry': 'Cicer arietinum', Watermelons: 'Citrullus lanatus', 'Cucumbers and gherkins': 'Cucumis sativus',
  Grapes: 'Vitis vinifera', 'Sugar beet': 'Beta vulgaris', Cabbages: 'Brassica oleracea var. capitata',
  'Castor oil seeds': 'Ricinus communis', 'Tangerines, mandarins, clementines': 'Citrus reticulata',
  'Eggplants (aubergines)': 'Solanum melongena', Apples: 'Malus', 'Rape or colza seed': 'Brassica napus',
  Oats: 'Avena sativa', Avocados: 'Persea americana', Figs: 'Ficus carica', 'Lemons and limes': 'Citrus limon',
  Papayas: 'Carica papaya', 'Carrots and turnips': 'Daucus carota', 'Sisal, raw': 'Agave sisalana',
  'Lentils, dry': 'Lens culinaris', 'Pepper (Piper spp.), raw': 'Piper nigrum', 'Cloves (whole stems), raw': 'Syzygium aromaticum',
  'Ginger, raw': 'Zingiber officinale', Lupins: 'Lupinus albus', Linseed: 'Linum usitatissimum', 'Green garlic': 'Allium sativum',
  'Vanilla, raw': 'Vanilla planifolia', 'Peaches and nectarines': 'Prunus persica', 'Natural rubber in primary forms': 'Hevea brasiliensis',
  'Lettuce and chicory': 'Lactuca sativa', Rye: 'Secale cereale', Pears: 'Pyrus communis', 'Safflower seed': 'Carthamus tinctorius',
  Spinach: 'Spinacia oleracea', 'Pyrethrum, dried flowers': 'Tanacetum cinerariifolium', 'Cantaloupes and other melons': 'Cucumis melo',
  'Pomelos and grapefruits': 'Citrus paradisi', 'Walnuts, in shell': 'Juglans regia', Apricots: 'Prunus armeniaca',
  'Plums and sloes': 'Prunus domestica', Strawberries: 'Fragaria', Vetches: 'Vicia sativa',
};
// Country-specific: in Ethiopia and Eritrea "Cereals n.e.c." is almost all teff.
// Coffee: arabica in the highlands of East and Southern Africa, robusta in the
// lowlands of West and Central Africa; elsewhere both are listed.
const COUNTRY_ITEMS = { ET: { 'Cereals n.e.c.': 'Eragrostis tef' }, ER: { 'Cereals n.e.c.': 'Eragrostis tef' } };
for (const iso of ['ET', 'ER', 'KE', 'RW', 'BI', 'MW', 'ZM', 'ZW', 'ZA']) (COUNTRY_ITEMS[iso] ||= {})['Coffee, green'] = 'Coffea arabica';
for (const iso of ['CI', 'UG', 'GN', 'TG', 'CF', 'LR', 'SL', 'GH', 'NG', 'GA', 'CG', 'BJ']) (COUNTRY_ITEMS[iso] ||= {})['Coffee, green'] = 'Coffea canephora';

const extended = JSON.parse(await readFile(new URL('../data/crops-extended.json', import.meta.url), 'utf8')).crops;
const detailedIds = new Set(CROPS.map((c) => c.id));
// Scientific name -> extended crop id (exact name first, then the first species of a genus).
function idFor(sci) {
  if (detailedIds.has(sci)) return sci;
  const exact = extended.find((c) => c.sci === sci);
  if (exact) return exact.id;
  const prefix = extended.find((c) => c.sci.startsWith(`${sci} `) || c.sci.startsWith(sci));
  return prefix ? prefix.id : null;
}

const buf = Buffer.from(await (await fetch(SRC)).arrayBuffer());
const rows = parseCsv(readZip(buf).get('Production_Crops_Livestock_E_Africa_NOFLAG.csv')().toString('utf8'))
  .filter((r) => r.Element === 'Area harvested');
const years = Object.keys(rows[0]).filter((k) => /^Y\d{4}$/.test(k)).sort().reverse();

const unmatched = new Set();
const area = {}; // iso -> id -> hectares
const africa = {};
for (const r of rows) {
  const iso = M49[r['Area Code (M49)'].replace(/'/g, '')];
  if (!iso) continue;
  const target = COUNTRY_ITEMS[iso]?.[r.Item] ?? ITEMS[r.Item];
  if (!target) continue;
  // Average of the last three years with a value.
  const vals = years.map((y) => Number(r[y])).filter((v) => Number.isFinite(v) && v > 0).slice(0, 3);
  if (!vals.length) continue;
  const ha = vals.reduce((a, b) => a + b, 0) / vals.length;
  for (const sci of [target].flat()) {
    const id = idFor(sci);
    if (!id) { unmatched.add(sci); continue; }
    (area[iso] ||= {})[id] = (area[iso][id] || 0) + ha;
    africa[id] = (africa[id] || 0) + ha;
  }
}

const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
const byCountry = {};
for (const [iso, m] of Object.entries(area)) byCountry[iso] = top(m, PER_COUNTRY);
const nigeriaHandPicked = extended.filter((c) => c.common).map((c) => c.id);
byCountry.NG = [...new Set([...byCountry.NG, ...nigeriaHandPicked])];
const africaTop = top(africa, AFRICA_TOP);

// Only extended crops need shipping; detailed crops are built into the app.
const used = new Set([...Object.values(byCountry).flat(), ...africaTop]);
const crops = extended.filter((c) => used.has(c.id));
await writeFile(OUT, JSON.stringify({
  source: 'FAOSTAT QCL harvested area (CC BY 4.0), matched to FAO EcoCrop; Nigeria list also hand-picked',
  byCountry,
  africa: africaTop,
  crops,
}));
console.log(`wrote ${Object.keys(byCountry).length} countries, ${crops.length} EcoCrop crops`);
if (unmatched.size) console.log('not in EcoCrop list:', [...unmatched].join(', '));
for (const iso of ['NG', 'KE', 'ET', 'ZA', 'EG']) console.log(iso, byCountry[iso].slice(0, 12).join(' '));
