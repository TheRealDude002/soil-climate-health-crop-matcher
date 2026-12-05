import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trapezoid, rising, monthlyTotals, seasonClimate, rainOnsetMonth, rainySeasons, windowsFor, rankCrops, scoreCrop, labelFor, textureGroup, textureScore } from '../js/scoring.js';
import { recommend } from '../js/recommendations.js';
import { CROPS, PLANTING, zoneFor, cropById } from '../js/crops.js';
import { decode, sampleTile } from '../js/soilgrid.js';

// NASA POWER climatology for Ibadan (7.4 N, 3.9 E), 2001–2025, fetched 2026-12-04.
const IBADAN_RAIN_PER_DAY = [0.74, 0.92, 2.13, 4.2, 5.79, 8.05, 7.42, 6.09, 10.32, 6.79, 1.79, 0.61];
const IBADAN_TEMP = [24.36, 25.96, 26.44, 26.3, 25.88, 25.05, 24.41, 24.14, 24.69, 25.21, 25.49, 24.71];
const ibadanClimate = { rainMm: monthlyTotals(IBADAN_RAIN_PER_DAY), tempC: IBADAN_TEMP };
const goodSoil = { ph: 6.1, n: 1.9, oc: 27, p: 20, k: 150 };
const ibadan = (soil = goodSoil) => ({ climate: ibadanClimate, zone: zoneFor(ibadanClimate.rainMm.reduce((a, b) => a + b)), soil });

test('trapezoid scores ramps, plateau and outside range', () => {
  const r = [4, 5, 7, 8];
  assert.equal(trapezoid(3, r), 0);
  assert.equal(trapezoid(4, r), 0);
  assert.equal(trapezoid(4.5, r), 0.5);
  assert.equal(trapezoid(6, r), 1);
  assert.equal(trapezoid(7.5, r), 0.5);
  assert.equal(trapezoid(8, r), 0);
  assert.equal(trapezoid(null, r), null);
});

test('rising scores nutrients one-sided', () => {
  assert.equal(rising(0.5, [0.5, 1.5]), 0);
  assert.equal(rising(1, [0.5, 1.5]), 0.5);
  assert.equal(rising(5, [0.5, 1.5]), 1);
});

test('season climate wraps the year end', () => {
  const s = seasonClimate(ibadanClimate, 11, 4); // Nov–Feb
  assert.deepEqual(s.months, [10, 11, 0, 1]);
  assert.ok(Math.abs(s.temp - 25.13) < 0.01);
});

test('Ibadan is humid zone and rains start in March/April', () => {
  assert.equal(ibadan().zone, 'humid');
  assert.equal(rainOnsetMonth(ibadanClimate.rainMm), 4);
});

test('maize and cassava are High in Ibadan with good soil', () => {
  const { rainfed } = rankCrops(ibadan());
  const by = Object.fromEntries(rainfed.map((r) => [r.cropId, r]));
  assert.equal(by.maize.label, 'High');
  assert.equal(by.cassava.label, 'High');
});

test('wheat is irrigated-only and capped Low in Ibadan (too hot)', () => {
  const { rainfed, irrigated } = scoreCrop(cropById('wheat'), ibadan());
  assert.equal(rainfed, null);
  assert.equal(irrigated.label, 'Low');
  assert.equal(irrigated.cap.key, 'temp');
  const { rainfed: list, irrigated: irr } = rankCrops(ibadan());
  assert.ok(!list.some((r) => r.cropId === 'wheat'), 'wheat must not appear in rain-fed ranking');
  assert.ok(irr.some((r) => r.cropId === 'wheat'));
});

test('irrigated windows do not score rainfall', () => {
  const { irrigated } = scoreCrop(cropById('tomato'), ibadan());
  const rain = irrigated.params.find((p) => p.key === 'rain');
  assert.equal(rain.score, null);
  assert.equal(rain.status, 'irrigated');
  assert.ok(recommend(irrigated).some((r) => r.key === 'irrigation'));
});

test('hard-fail: pH outside survivable range forces Low despite good climate', () => {
  const { rainfed } = scoreCrop(cropById('maize'), ibadan({ ...goodSoil, ph: 4.2 }));
  assert.equal(rainfed.label, 'Low');
  assert.equal(rainfed.cap.reason, 'hard-fail');
});

test('acidic soil gets a lime recommendation; low N gets fertiliser advice', () => {
  const { rainfed } = scoreCrop(cropById('maize'), ibadan({ ...goodSoil, ph: 5.0, n: 0.7 }));
  const recs = recommend(rainfed);
  assert.ok(recs.find((r) => r.key === 'ph' && /lime/i.test(r.text)));
  assert.ok(recs.find((r) => r.key === 'n' && /urea/i.test(r.text)));
});

test('missing soil data: scored on climate only, with a notice', () => {
  const { rainfed } = scoreCrop(cropById('maize'), ibadan({}));
  assert.equal(rainfed.soilMissing.length, 5);
  assert.equal(rainfed.label, 'High');
  assert.ok(recommend(rainfed).some((r) => r.key === 'soil'));
});

test('labels follow thresholds', () => {
  assert.equal(labelFor(0.8), 'High');
  assert.equal(labelFor(0.6), 'Moderate');
  assert.equal(labelFor(0.3), 'Low');
});

// NASA POWER climatology (2001–2025), mm per month and °C, fetched 2026-12-05.
const PLACES = {
  kisumu: { rainMm: [77, 63, 170, 299, 268, 143, 112, 148, 162, 211, 230, 127], tempC: [21, 22, 22, 21, 20, 20, 19, 20, 20, 21, 20, 20] },
  nairobi: { rainMm: [39, 29, 64, 114, 73, 25, 16, 22, 20, 53, 81, 65], tempC: [21, 21, 22, 21, 19, 19, 19, 19, 20, 21, 20, 20] },
  stellenbosch: { rainMm: [20, 15, 25, 48, 71, 135, 124, 121, 62, 47, 46, 20], tempC: [21, 22, 20, 18, 15, 13, 12, 12, 13, 16, 17, 20] },
  lilongwe: { rainMm: [307, 216, 151, 40, 6, 2, 3, 2, 3, 12, 63, 242], tempC: [21, 21, 21, 19, 18, 16, 16, 18, 21, 24, 25, 23] },
  kano: { rainMm: [0, 0, 8, 18, 48, 71, 144, 204, 105, 23, 8, 0], tempC: [21, 24, 28, 31, 31, 30, 28, 26, 27, 27, 24, 21] },
  cairo: { rainMm: [8, 7, 7, 9, 0, 0, 0, 0, 0, 5, 17, 7], tempC: [12, 14, 17, 21, 25, 29, 30, 30, 27, 24, 19, 14] },
};
const at = (name) => ({ climate: PLACES[name], soil: goodSoil });
const starts = (cropId, cond) => windowsFor(cropById(cropId), cond).map((w) => w.start);

test('every detailed crop has planting rules', () => {
  for (const c of CROPS) assert.ok(PLANTING[c.id], c.id);
});

test('rainy seasons: one in Ibadan, two in Kenya, long rains first', () => {
  assert.deepEqual(rainySeasons(ibadanClimate.rainMm, IBADAN_TEMP).map((s) => [s.start, s.length]), [[3, 8]]);
  assert.deepEqual(rainySeasons(PLACES.kisumu.rainMm, PLACES.kisumu.tempC).map((s) => [s.start, s.label]),
    [[3, 'Main season'], [8, 'Second season']]);
  assert.deepEqual(rainySeasons(PLACES.nairobi.rainMm, PLACES.nairobi.tempC).map((s) => s.start), [3, 10]);
});

test('seasons follow the rain: southern summer, winter rain, none in a desert', () => {
  assert.equal(rainySeasons(PLACES.lilongwe.rainMm, PLACES.lilongwe.tempC)[0].start, 11);
  assert.equal(rainySeasons(PLACES.stellenbosch.rainMm, PLACES.stellenbosch.tempC)[0].start, 4);
  assert.deepEqual(rainySeasons(PLACES.cairo.rainMm, PLACES.cairo.tempC), []);
});

test('Nigerian planting months stay close to the FAO calendar', () => {
  assert.deepEqual(starts('maize', ibadan()), [3, 7]); // early and late season
  assert.deepEqual(starts('sorghum', ibadan()), [6]);
  assert.deepEqual(starts('maize', at('kano')), [6]);
  // Wheat: dry season with irrigation only, too hot to grow in the rains.
  assert.deepEqual(windowsFor(cropById('wheat'), ibadan()).map((w) => [w.start, !!w.irrigated]), [[11, true]]);
});

test('wheat is rain-fed in cool winter rain, and maize waits for the rains in Malawi', () => {
  const wheat = windowsFor(cropById('wheat'), at('stellenbosch'));
  assert.equal(wheat[0].start, 4);
  assert.ok(!wheat[0].irrigated);
  assert.deepEqual(starts('maize', at('lilongwe')), [11]);
});

test('in a desert every crop is judged with irrigation, as the main list', () => {
  const { rainfed, irrigated, desert } = rankCrops(at('cairo'));
  assert.ok(desert);
  assert.equal(irrigated.length, 0);
  assert.equal(rainfed.length, CROPS.length);
  assert.ok(rainfed.every((r) => r.irrigated && r.window.label === 'Irrigated'));
  // Wheat in the cool months, not the Egyptian summer.
  assert.ok([11, 12, 1, 2].includes(rainfed.find((r) => r.cropId === 'wheat').window.start));
});

test('crop ranges are ordered', () => {
  for (const c of CROPS) {
    for (const k of ['ph', 'temp', 'rain']) {
      const [a, b, cc, d] = c[k];
      assert.ok(a < b && b <= cc && cc < d, `${c.id}.${k}`);
    }
    for (const k of ['n', 'oc', 'p', 'k']) assert.ok(c[k][0] < c[k][1], `${c.id}.${k}`);
  }
});

test('soil grid decoding matches iSDAsoil back-transforms', () => {
  assert.equal(decode('ph', 61), 6.1);
  assert.ok(Math.abs(decode('n', 100) - (Math.E - 1)) < 1e-9);
  assert.ok(Math.abs(decode('oc', 10) - (Math.E - 1)) < 1e-9);
  assert.equal(decode('oc', 255), null);
});

test('soil grid sampling searches neighbours when the cell is empty', () => {
  const cells = 3;
  const buf = new Uint8Array(5 * cells * cells).fill(255);
  buf[0 * 9 + 0 * 3 + 1] = 60; // ph plane, row 0 col 1
  assert.equal(sampleTile(buf, cells, 'ph', 1, 1), 60);
  assert.equal(sampleTile(buf, cells, 'ph', 1, 1, 0), 255);
});

test('Sahel: millet beats yam', () => {
  const rainPerDay = [0, 0, 0, 0.1, 0.8, 2.0, 4.5, 6.0, 2.5, 0.3, 0, 0];
  const temp = [23, 26, 30, 33, 33, 31, 28, 27, 28, 29, 26, 23];
  const climate = { rainMm: monthlyTotals(rainPerDay), tempC: temp };
  const cond = { climate, zone: zoneFor(climate.rainMm.reduce((a, b) => a + b)), soil: { ph: 6.8, n: 0.5, oc: 4, p: 6, k: 60 } };
  assert.equal(cond.zone, 'arid');
  const { rainfed } = rankCrops(cond);
  const idx = (id) => rainfed.findIndex((r) => r.cropId === id);
  assert.ok(idx('millet') < idx('yam'));
  assert.equal(rainfed.find((r) => r.cropId === 'yam').label, 'Low');
});

test('acidic but survivable pH caps at Moderate, not Low (lime can fix it)', () => {
  const { rainfed } = scoreCrop(cropById('cassava'), ibadan({ ...goodSoil, ph: 4.3 }));
  assert.equal(rainfed.cap.reason, 'needs-lime');
  assert.equal(rainfed.label, 'Moderate');
  assert.ok(recommend(rainfed).some((r) => r.key === 'ph' && /lime/i.test(r.text)));
});

test('USDA texture classes group into sandy, loamy and clay soils', () => {
  assert.equal(textureGroup('Loamy sand'), 'light');
  assert.equal(textureGroup('Sandy clay loam'), 'medium');
  assert.equal(textureGroup('Clay'), 'heavy');
  assert.equal(textureGroup('Unknown'), null);
  const need = { opt: ['medium'], ok: ['medium', 'light'] };
  assert.equal(textureScore('Loam', need), 1);
  assert.equal(textureScore('Sandy loam', need), 0.7);
  assert.equal(textureScore('Clay', need), 0.4);
});

test('without land data, scores are unchanged', () => {
  const before = scoreCrop(cropById('yam'), ibadan()).rainfed;
  const after = scoreCrop(cropById('yam'), { ...ibadan(), site: { stones: 3 } }).rainfed;
  assert.equal(after.composite, before.composite);
  assert.equal(after.params.find((p) => p.key === 'depth').status, 'missing');
});

test('rock too close to the surface caps a root crop at Low', () => {
  const { rainfed } = scoreCrop(cropById('yam'), { ...ibadan(), site: { texture: 'Loam', depth: 30 } });
  assert.deepEqual(rainfed.cap, { reason: 'hard-fail', key: 'depth' });
  assert.equal(rainfed.label, 'Low');
  assert.ok(recommend(rainfed).some((r) => r.key === 'depth' && r.kind === 'limit'));
});

test('clay soil lowers groundnut and gives drainage advice, but does not cap it', () => {
  const loam = scoreCrop(cropById('groundnut'), { ...ibadan(), site: { texture: 'Loam', depth: 150 } }).rainfed;
  const clay = scoreCrop(cropById('groundnut'), { ...ibadan(), site: { texture: 'Clay', depth: 150 } }).rainfed;
  assert.ok(clay.composite < loam.composite);
  assert.equal(clay.cap, null);
  assert.ok(recommend(clay).some((r) => r.key === 'texture' && /ridges/.test(r.text)));
});
