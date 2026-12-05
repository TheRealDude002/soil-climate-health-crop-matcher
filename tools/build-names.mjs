// Builds data/names/<language>.json: crop names in African languages, so a
// farmer sees (and can search for) crops by the names used in their country.
// The phone loads only the languages of the farm's country (js/countries.js).
//
// Source: Wikidata (CC0), by scientific name (P225): the item's label and its
// "taxon common name" values (P1843) in each language. Quality varies by
// language; Nigeria keeps the hand-checked names in js/crops.js and the
// EcoCrop build. Run after build:ecocrop.
//
// Run: npm run build:names

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { CROPS } from '../js/crops.js';
import { LANGUAGES } from '../js/countries.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const USER_AGENT = 'CropMatch/0.2 (https://soil-climate-health-crop-matcher.vercel.app)';
const OUT = new URL('../data/names/', import.meta.url);
const BATCH = 100;
const PER_LANG = 3;

// Wikidata files some crops under a newer scientific name.
const RENAMED = {
  'Pennisetum glaucum': 'Cenchrus americanus',
  'Lycopersicon esculentum': 'Solanum lycopersicum',
  // White yam has few names of its own on Wikidata; the yam genus has many.
  'Dioscorea rotundata': 'Dioscorea',
};

const extended = JSON.parse(await readFile(new URL('../data/crops-extended.json', import.meta.url), 'utf8')).crops;
const crops = [...CROPS.map((c) => ({ id: c.id, sci: c.sci })), ...extended.map((c) => ({ id: c.id, sci: c.sci }))];
const langs = [...new Set(Object.values(LANGUAGES).flat())];

const lookupName = (sci) => RENAMED[sci] || sci;
const byName = new Map();
for (const c of crops) {
  const key = lookupName(c.sci);
  if (!byName.has(key)) byName.set(key, []);
  byName.get(key).push(c.id);
}

/** A label that is just the Latin name (common on Wikidata) is not a local name. */
function isLatin(label, sci) {
  const l = label.toLowerCase();
  const genus = sci.split(' ')[0].toLowerCase();
  return l === sci.toLowerCase() || (l.startsWith(`${genus} `) && /^[a-z .×-]+$/.test(l));
}

async function sparql(query) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${ENDPOINT}?${new URLSearchParams({ query })}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/sparql-results+json' },
    });
    if (res.ok) return (await res.json()).results.bindings;
    await new Promise((ok) => setTimeout(ok, 5000 * (attempt + 1)));
  }
  throw new Error('Wikidata query failed');
}

const names = Object.fromEntries(langs.map((l) => [l, {}]));
const sciNames = [...byName.keys()];
for (let i = 0; i < sciNames.length; i += BATCH) {
  const batch = sciNames.slice(i, i + BATCH);
  const values = batch.map((s) => JSON.stringify(s)).join(' ');
  const langList = langs.map((l) => JSON.stringify(l)).join(',');
  const rows = await sparql(`SELECT ?sci ?label ?kind WHERE {
    VALUES ?sci { ${values} }
    ?t wdt:P225 ?sci .
    { ?t rdfs:label ?label . BIND(1 AS ?kind) } UNION { ?t wdt:P1843 ?label . BIND(2 AS ?kind) }
    FILTER(LANG(?label) IN (${langList}))
  }`);
  // Item label first, then common names.
  rows.sort((a, b) => Number(a.kind.value) - Number(b.kind.value));
  for (const r of rows) {
    const sci = r.sci.value;
    const lang = r.label['xml:lang'];
    const label = r.label.value.trim();
    if (!names[lang] || isLatin(label, sci)) continue;
    for (const id of byName.get(sci)) {
      const list = (names[lang][id] ||= []);
      if (list.length < PER_LANG && !list.some((n) => n.toLowerCase() === label.toLowerCase())) list.push(label);
    }
  }
  process.stdout.write(`\r${Math.min(i + BATCH, sciNames.length)}/${sciNames.length} species`);
  await new Promise((ok) => setTimeout(ok, 1000)); // be polite to the shared endpoint
}

await mkdir(OUT, { recursive: true });
const summary = [];
for (const lang of langs) {
  const n = Object.keys(names[lang]).length;
  if (!n) continue;
  await writeFile(new URL(`${lang}.json`, OUT), JSON.stringify(names[lang]));
  summary.push(`${lang}:${n}`);
}
console.log(`\nwrote names for ${summary.length} languages (crops with a name): ${summary.join(' ')}`);
const missingDetailed = CROPS.filter((c) => !langs.some((l) => names[l][c.id]));
if (missingDetailed.length) console.log('detailed crops with no names:', missingDetailed.map((c) => c.id).join(', '));
