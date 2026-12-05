// Crop names and common crops for the farm's country.
//
// Once the farm's country is known (js/countries.js), this loads only that
// country's languages (data/names/<lang>.json, built from Wikidata) and its
// most-grown crops (data/crops-common.json, from FAOSTAT), then sets on each
// crop:
//   local     names shown under the English name, up to three, in the
//             country's languages (Nigeria keeps its hand-checked names)
//   localAll  every name known in those languages, for search
//   common    true when the crop is among the country's most-grown crops
//             (Africa-wide list when the country is unknown)

import { LANGUAGES } from './countries.js';
import { loadCommonLists } from './extended.js';

const SHOWN = 3;
const files = new Map();
let current = { iso: null, langs: [], names: [], common: new Set() };

function loadNames(lang) {
  if (!files.has(lang)) {
    files.set(lang, fetch(`data/names/${lang}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => { files.delete(lang); return {}; }));
  }
  return files.get(lang);
}

/** Switches to a country (iso or null): loads its names and common-crop list. */
export async function setCountry(iso) {
  const langs = (iso && LANGUAGES[iso]) || [];
  const [names, lists] = await Promise.all([Promise.all(langs.map(loadNames)), loadCommonLists()]);
  current = { iso, langs, names, common: new Set((iso && lists.byCountry[iso]) || lists.africa) };
}

/** Names of a crop in the current country's languages, most useful first. */
function namesFor(crop) {
  const seen = new Set([crop.name.toLowerCase()]);
  const out = [];
  // First name from each language, then the rest, so one language does not crowd out the others.
  const lists = current.names.map((n) => n[crop.id] || []);
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const name = list[i];
      if (name && !seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); out.push(name); }
    }
  }
  return out;
}

/** Applies the current country's names and common flags to crops (call after registering them). */
export function localize(crops) {
  for (const c of crops) {
    if (c.localNg === undefined) c.localNg = c.local || ''; // hand-checked Nigerian names
    const all = namesFor(c);
    // In Nigeria the hand-checked names come first; Wikidata fills crops that have none.
    c.local = current.iso === 'NG' && c.localNg ? c.localNg : all.slice(0, SHOWN).join(' / ');
    c.localAll = all;
    if (c.tier === 'extended') c.common = current.common.has(c.id);
  }
}

export const currentCountry = () => current.iso;
