// Turns scoring gaps into plain-language advice. Pure functions.
//
// Rates are generic smallholder guidance (50 kg bags per hectare) and should
// be checked with a local extension officer before use.

import { cropById, MONTHS_LONG } from './crops.js';
import { GAP, PARAM_INFO, TEXTURE_WORD, textureGroup } from './scoring.js';

const fmt = (key, v) => (v == null ? '—' : Number(v).toFixed(PARAM_INFO[key].digits));

function limeRate(deficit) {
  if (deficit <= 0.5) return 'about 1 tonne of agricultural lime per hectare (20 bags of 50 kg)';
  if (deficit <= 1.0) return 'about 2 tonnes of agricultural lime per hectare (40 bags of 50 kg)';
  return '3–4 tonnes of agricultural lime per hectare, split over two seasons';
}

/**
 * @param result  one result from scoreCrop/rankCrops
 * @param ranked  the full rain-fed ranking, used to suggest better crops
 * @returns [{ key, kind: 'fix' | 'limit' | 'info', title, text }]
 */
export function recommend(result, ranked = []) {
  const crop = result.crop || cropById(result.cropId);
  const recs = [];
  const p = Object.fromEntries(result.params.map((x) => [x.key, x]));

  if (result.irrigated) {
    recs.push({
      key: 'irrigation', kind: 'info', title: 'Needs irrigation',
      text: `${result.window.label === 'Irrigated' ? 'There is too little rain here for rain-fed crops.' : `This is a dry-season crop here (${result.window.label.toLowerCase()}).`} Only plant it if you have a reliable water source such as a stream, well or pump for the whole season.`,
    });
  }

  const ph = p.ph;
  if (ph.score != null && ph.score < GAP) {
    if (ph.status === 'low') {
      const deficit = ph.ideal[0] - ph.value;
      recs.push({
        key: 'ph', kind: 'fix', title: 'Soil is too acidic',
        text: `pH is ${fmt('ph', ph.value)}; ${crop.name.toLowerCase()} does best from ${ph.ideal[0].toFixed(1)} to ${ph.ideal[1].toFixed(1)}. Apply ${limeRate(deficit)}, 2–4 weeks before planting, and mix it into the topsoil. On small plots, wood ash also raises pH.`,
      });
    } else {
      recs.push({
        key: 'ph', kind: 'fix', title: 'Soil is too alkaline',
        text: `pH is ${fmt('ph', ph.value)}; ${crop.name.toLowerCase()} does best from ${ph.ideal[0].toFixed(1)} to ${ph.ideal[1].toFixed(1)}. Add compost or manure every season, and use sulphate of ammonia instead of urea. Elemental sulphur lowers pH faster but costs more.`,
      });
    }
  }

  if (p.n.score != null && p.n.score < GAP) {
    const rotate = crop.legume || crop.perennial ? '' : ' Planting cowpea or groundnut on this land the season before also adds nitrogen.';
    recs.push({
      key: 'n', kind: 'fix', title: 'Low nitrogen',
      text: `Nitrogen is ${fmt('n', p.n.value)} g/kg (good is ${p.n.ideal[0]} or more). ${crop.nAdvice}${rotate}`,
    });
  }

  if (p.oc.score != null && p.oc.score < GAP) {
    recs.push({
      key: 'oc', kind: 'fix', title: 'Low organic matter',
      text: `Organic carbon is ${fmt('oc', p.oc.value)} g/kg (good is ${p.oc.ideal[0]} or more). Work in 5–10 tonnes per hectare of well-rotted manure or compost before planting, leave crop residues on the field, and mulch. This also helps the soil hold water.`,
    });
  }

  if (p.p.score != null && p.p.score < GAP) {
    recs.push({
      key: 'p', kind: 'fix', title: 'Low phosphorus',
      text: `Phosphorus is ${fmt('p', p.p.value)} mg/kg (good is ${p.p.ideal[0]} or more). Apply single superphosphate (about 3 bags of 50 kg per hectare) at planting, or use NPK 15-15-15. Poultry manure also adds phosphorus.`,
    });
  }

  if (p.k.score != null && p.k.score < GAP) {
    recs.push({
      key: 'k', kind: 'fix', title: 'Low potassium',
      text: `Potassium is ${fmt('k', p.k.value)} mg/kg (good is ${p.k.ideal[0]} or more). Apply muriate of potash (about 2 bags of 50 kg per hectare) or NPK 15-15-15.${['cassava', 'yam'].includes(crop.id) ? ' Root crops remove a lot of potassium, so do this every season.' : ''}`,
    });
  }

  const rain = p.rain;
  const yearly = crop.rainBasis === 'annual';
  const rainWhen = yearly ? 'Rain over the year' : 'Expected rain over the season';
  if (rain.score != null && rain.score < GAP) {
    if (rain.status === 'low') {
      const deficit = Math.round(rain.ideal[0] - rain.value);
      recs.push({
        key: 'rain', kind: rain.score === 0 ? 'limit' : 'fix', title: yearly ? 'Not enough rain' : 'Not enough rain in the season',
        text: `${rainWhen} is about ${fmt('rain', rain.value)} mm; ${crop.name.toLowerCase()} needs at least ${rain.ideal[0]} mm. Plan to irrigate about ${deficit} mm extra, plant as soon as the rains are steady, mulch to keep moisture in, and choose an early-maturing or drought-tolerant variety.`,
      });
    } else {
      recs.push({
        key: 'rain', kind: rain.score === 0 ? 'limit' : 'fix', title: yearly ? 'Too much rain' : 'Too much rain in the season',
        text: `${rainWhen} is about ${fmt('rain', rain.value)} mm; ${crop.name.toLowerCase()} does best below ${rain.ideal[1]} mm. Plant on ridges or raised beds so water drains away, and watch closely for leaf and root diseases.`,
      });
    }
  }

  const temp = p.temp;
  if (temp.score != null && temp.score < GAP) {
    const better = ranked
      .filter((r) => r.cropId !== result.cropId && r.label === 'High')
      .slice(0, 3)
      .map((r) => r.name.toLowerCase());
    const hot = temp.status === 'high';
    recs.push({
      key: 'temp', kind: 'limit', title: hot ? 'Too hot for this crop' : 'Too cool for this crop',
      text: `Average temperature over the season is about ${fmt('temp', temp.value)} °C; ${crop.name.toLowerCase()} does best from ${temp.ideal[0]} to ${temp.ideal[1]} °C. Fertiliser cannot fix this.${better.length ? ` Better choices here: ${better.join(', ')}.` : ''}`,
    });
  }

  const depth = p.depth;
  if (depth && depth.score != null && depth.score < GAP) {
    const roots = crop.group === 'roots' ? 'Tubers need loose soil to swell, so' : 'Roots need room, so';
    recs.push({
      key: 'depth', kind: depth.score === 0 ? 'limit' : 'fix', title: 'Shallow soil',
      text: `Rock or a hard layer is about ${fmt('depth', depth.value)} cm down; ${crop.name.toLowerCase()} does best with at least ${depth.ideal[0]} cm of soil. ${roots} plant on big mounds or ridges to give them more topsoil, or choose a shallow-rooted crop.`,
    });
  }

  const tex = p.texture;
  if (tex && tex.score != null && tex.score < GAP) {
    const have = textureGroup(tex.value);
    const want = tex.range.opt.map((g) => TEXTURE_WORD[g]).join(' or ');
    const name = String(tex.value).toLowerCase();
    // "clay" -> "clay soil"; "sandy loam" -> "sandy loam, a sandy soil"
    const soil = (word) => (name === word || name === 'sand' ? `${name} soil` : `${name}, a ${word} soil`);
    const text = have === 'light'
      ? `This is ${soil('sandy')}; ${crop.name.toLowerCase()} does best on ${want} soil. Sandy soil dries out fast and loses fertiliser in heavy rain: work in manure or compost, mulch, and split fertiliser into two or three smaller doses.`
      : have === 'heavy'
        ? `This is ${soil('clay')}; ${crop.name.toLowerCase()} does best on ${want} soil. Clay holds water and can stay soggy: plant on ridges or mounds so roots don't sit in water, add organic matter, and avoid working the soil when it is wet.`
        : `This is ${soil('loamy')}; ${crop.name.toLowerCase()} does best on ${want} soil. It can still grow here with good management.`;
    recs.push({ key: 'texture', kind: 'fix', title: have === 'light' ? 'Sandy soil' : have === 'heavy' ? 'Heavy clay soil' : 'Soil type', text });
  }

  if (result.soilMissing.length === 5) {
    recs.push({
      key: 'soil', kind: 'info', title: 'No soil data',
      text: 'This result uses climate only. Enter your soil test results to get fertiliser and lime advice.',
    });
  }

  return recs;
}

export function windowText(window) {
  const a = MONTHS_LONG[window.start - 1];
  const b = MONTHS_LONG[window.end - 1];
  return window.start === window.end ? a : `${a} to ${b}`;
}
