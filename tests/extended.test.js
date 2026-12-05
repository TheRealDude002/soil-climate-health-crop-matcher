import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toCrop, searchCrops } from '../js/extended.js';
import { scoreCrop, monthlyTotals, windowsFor } from '../js/scoring.js';
import { CROPS, zoneFor } from '../js/crops.js';
import { recommend } from '../js/recommendations.js';

const data = JSON.parse(readFileSync(new URL('../data/crops-extended.json', import.meta.url)));
const ext = data.crops.map(toCrop);
const bySci = (s) => ext.find((c) => c.sci === s);

const IBADAN = { rainMm: monthlyTotals([0.74, 0.92, 2.13, 4.2, 5.79, 8.05, 7.42, 6.09, 10.32, 6.79, 1.79, 0.61]), tempC: [24.36, 25.96, 26.44, 26.3, 25.88, 25.05, 24.41, 24.14, 24.69, 25.21, 25.49, 24.71] };
const SAHEL = { rainMm: monthlyTotals([0, 0, 0, 0.1, 0.8, 2.0, 4.5, 6.0, 2.5, 0.3, 0, 0]), tempC: [23, 26, 30, 33, 33, 31, 28, 27, 28, 29, 26, 23] };
const cond = (climate, soil = { ph: 6.0, n: 1.4, oc: 12, p: 10, k: 80 }) => ({ climate, zone: zoneFor(climate.rainMm.reduce((a, b) => a + b)), soil });

test('extended list is large and excludes detailed species', () => {
  assert.ok(ext.length > 800);
  for (const c of CROPS) assert.ok(!ext.some((e) => e.sci === c.sci), c.sci);
});

test('every extended crop has valid temperature and rain ranges', () => {
  for (const c of ext) {
    for (const k of ['temp', 'rain']) {
      const [a, b, cc, d] = c[k];
      assert.ok(a < b && b <= cc && cc < d, `${c.sci}.${k}`);
    }
  }
});

test('cocoa and oil palm suit Ibadan; neither suits the Sahel', () => {
  for (const sci of ['Theobroma cacao', 'Elaeis guineensis']) {
    const crop = bySci(sci);
    assert.ok(crop.perennial);
    assert.notEqual(scoreCrop(crop, cond(IBADAN)).rainfed.label, 'Low', `${sci} Ibadan`);
    assert.equal(scoreCrop(crop, cond(SAHEL)).rainfed.label, 'Low', `${sci} Sahel`);
  }
});

test('perennials are scored on the whole year', () => {
  const r = scoreCrop(bySci('Theobroma cacao'), cond(IBADAN)).rainfed;
  assert.equal(r.season.months.length, 12);
  assert.ok(Math.abs(r.season.rain - IBADAN.rainMm.reduce((a, b) => a + b)) < 1e-6);
});

test('annual extended crops get rain-fed windows starting from the main rains', () => {
  const ws = windowsFor(bySci('Sesamum indicum'), cond(IBADAN));
  assert.equal(ws[0].start, 3); // main season starts in March
  assert.ok(ws.every((w) => IBADAN.rainMm[w.start - 1] >= 50));
});

test('temperate crops are Low in Ibadan (too hot)', () => {
  const r = scoreCrop(bySci('Brassica oleracea var. gemmifera'), cond(IBADAN)).rainfed; // Brussels sprouts
  assert.equal(r.label, 'Low');
  assert.ok(recommend(r, []).some((x) => x.key === 'temp'));
});

test('search finds crops by English, local and scientific names', () => {
  const all = [...CROPS, ...ext];
  assert.equal(searchCrops(all, 'cocoa')[0].sci, 'Theobroma cacao');
  assert.equal(searchCrops(all, 'nkwu')[0].sci, 'Elaeis guineensis');
  assert.equal(searchCrops(all, 'barkono')[0].id, 'pepper');
  assert.equal(searchCrops(all, 'Manihot')[0].id, 'cassava');
  assert.deepEqual(searchCrops(all, 'x'), []);
});

test('within a label, hand-checked crops rank above general estimates', async () => {
  const { rankCrops } = await import('../js/scoring.js');
  const { rainfed } = rankCrops(cond(IBADAN), [...CROPS, ...ext.filter((c) => c.common)]);
  const firstGeneralHigh = rainfed.findIndex((r) => r.label === 'High' && r.crop.tier === 'extended');
  const lastDetailedHigh = rainfed.map((r) => r.label === 'High' && r.crop.tier !== 'extended').lastIndexOf(true);
  assert.ok(lastDetailedHigh < firstGeneralHigh);
});
