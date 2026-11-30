import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPhotographers, loadPublic } from '../../js/public-data.js';

test('directory filters combine accent-insensitive search, zone, specialty and availability', () => {
  const people = [
    { id: 'a', name: 'Studio Lumière', location: 'Les Cayes', specialties: ['Portrait', 'Mariage'], available: true },
    { id: 'b', name: 'Jean Portrait', location: 'Port-au-Prince', specialties: ['Portrait'], available: false },
    { id: 'c', name: 'Espace Famille', location: 'Les Cayes', specialties: ['Famille'], available: true },
  ];
  assert.deepEqual(filterPhotographers(people, { search: ' LUMIERE ' }).map(p => p.id), ['a']);
  assert.deepEqual(filterPhotographers(people, { location: 'les cayes', specialty: 'Portrait', availability: 'available' }).map(p => p.id), ['a']);
  assert.deepEqual(filterPhotographers(people, { location: 'Les Cayes', availability: 'unavailable' }), []);
  assert.deepEqual(filterPhotographers(people, { specialty: 'Portrait', availability: 'unavailable' }).map(p => p.id), ['b']);
  assert.equal(filterPhotographers(people).length, 3);
});

test('public loading shares concurrent requests, retries failures and refreshes stale results', async () => {
  const original = globalThis.fetch; let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return { ok: true, json: async () => ({ version: calls }) }; };
    const a = loadPublic('/test-public-dedup'), b = loadPublic('/test-public-dedup');
    assert.equal(a, b); assert.deepEqual(await a, { version: 1 }); assert.equal(calls, 1);
    assert.deepEqual(await loadPublic('/test-public-dedup', { fresh: true }), { version: 2 });
    globalThis.fetch = async () => { calls++; return { ok: false, status: 503 }; };
    await assert.rejects(loadPublic('/test-public-retry'));
    globalThis.fetch = async () => { calls++; return { ok: true, json: async () => ({ recovered: true }) }; };
    assert.deepEqual(await loadPublic('/test-public-retry'), { recovered: true });
    assert.equal(calls, 4);
  } finally { globalThis.fetch = original; }
});
