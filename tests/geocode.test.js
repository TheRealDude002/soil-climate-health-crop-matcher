import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { search, variants } from '../api/geocode.js';

// A fake Photon: answers by query text, records what was asked.
const feature = (name, osm_value, lat, lon, extra = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { name, osm_value, osm_key: osm_value === 'residential' ? 'highway' : 'place', countrycode: 'NG', city: 'Lagos', state: 'Lagos', ...extra },
});
const FAKE = {
  aroyewun: [feature('Aroyewun', 'neighbourhood', 6.55, 3.33)],
  'odumosu street': [feature('Alhaji Hakeen Odumosu Street', 'residential', 6.44, 3.47)], // Lekki: ~17 km away
  'allen avenue': [feature('Allen Avenue', 'residential', 6.60, 3.35)],
  opebi: [feature('Opebi', 'suburb', 6.59, 3.36)],
  oshodi: [feature('Oshodi', 'suburb', 6.55, 3.34)],
  offin: [feature('Offin', 'village', 6.62, 3.51)],
  fadeyi: [feature('Fadeyi', 'suburb', 6.53, 3.37), feature('Fadili', 'village', 12.9, 13.2), feature('Federi', 'village', 9.4, 4.1)],
  'ikorodu road': [feature('Ikorodu Road', 'residential', 6.54, 3.38)],
};
let asked = [];
beforeEach(() => {
  asked = [];
  globalThis.fetch = async (url) => {
    const q = new URL(url).searchParams.get('q').toLowerCase();
    asked.push(q);
    // Photon fuzzy-matches loosely: any query containing "off" finds Offin.
    const hits = FAKE[q] || (/\boff\b/.test(q) ? FAKE.offin : []);
    return new Response(JSON.stringify({ features: hits }), { status: 200 });
  };
});

test('"X off Y": street found near the landmark comes first', async () => {
  const { places, note } = await search('Allen Avenue off Opebi');
  assert.equal(places[0].name, 'Allen Avenue');
  assert.ok(places.some((p) => p.name === 'Opebi'));
  assert.equal(note, '');
  assert.ok(!places.some((p) => p.name === 'Offin'), 'the word "off" must not be searched as a place');
});

test('"X off Y" with X not mapped nearby: shows Y with a note', async () => {
  const { places, note } = await search('Odumosu street off Aroyewun');
  assert.deepEqual(places.map((p) => p.name), ['Aroyewun']);
  assert.match(note, /"Odumosu street" is not on the map/);
});

test('house numbers are ignored', async () => {
  const { places } = await search('12, Allen Avenue off Opebi');
  assert.equal(places[0].name, 'Allen Avenue');
});

test('area fallback: an unmapped street with its area shows the area', async () => {
  const { places, note } = await search('Odumosu Close, Oshodi');
  assert.equal(places[0].name, 'Oshodi');
  assert.match(note, /Showing places called "Oshodi"/);
});

test('area fallback: a street name without "street" is tried bare', async () => {
  const { places, note } = await search('Aroyewun Street');
  assert.equal(places[0].name, 'Aroyewun');
  assert.match(note, /"Aroyewun"/);
});

test('a single unknown word does not set off extra searches', async () => {
  const { places, note } = await search('Xqzzv');
  assert.equal(places.length, 0);
  assert.equal(note, '');
  // full search + settlements-only search, nothing more (the spelling swaps don't change "Xqzzv")
  assert.ok(asked.length <= 2, `asked ${asked.length} times`);
});

test('spelling variants cover common Nigerian spellings', () => {
  assert.ok(variants('Oshogbo').includes('Osogbo'));
  assert.ok(variants('Ijebu-Ode').includes('Ijebu Ode'));
});

test('fuzzy look-alikes are dropped (Fadili, Federi for "Fadeyi")', async () => {
  const { places } = await search('Ikorodu Road off Fadeyi');
  assert.deepEqual(places.map((p) => p.name), ['Ikorodu Road', 'Fadeyi']);
});

test('landmark not mapped: the street is shown with a "may be somewhere else" note', async () => {
  const { places, note } = await search('Odumosu street off Nowhereville');
  assert.equal(places[0].name, 'Alhaji Hakeen Odumosu Street');
  assert.match(note, /"Nowhereville" is not on the map/);
  assert.match(note, /may be somewhere else/);
});

test('address searches stay within a small number of Photon calls', async () => {
  for (const q of ['Odumosu street off Nowhereville', 'Odumosu Close, Mafoluku, Nowhere', 'Ikorodu Road off Fadeyi']) {
    asked = [];
    await search(q);
    assert.ok(asked.length <= 4, `${q}: ${asked.length} calls (${asked.join(' | ')})`);
  }
});
