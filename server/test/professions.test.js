import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { professionSchema, portfolioCategories } from '../src/lib/professions.js';
import { filterPhotographers } from '../../js/public-data.js';

test('profession filters support multiple designers and preserve legacy photographer profiles', () => {
  const people = [
    { id: 'legacy', name: 'Studio' },
    { id: 'photo', name: 'Photographe', profession: 'photographer' },
    { id: 'design-a', name: 'Atelier A', profession: 'graphic_designer', location: 'Jacmel', specialties: ['Logo'], available: true },
    { id: 'design-b', name: 'Atelier B', profession: 'graphic_designer', location: 'Les Cayes', specialties: ['Illustration'], available: false },
  ];
  assert.equal(filterPhotographers(people).length, 4);
  assert.deepEqual(filterPhotographers(people, { profession: 'photographer' }).map(p => p.id), ['legacy', 'photo']);
  assert.deepEqual(filterPhotographers(people, { profession: 'graphic_designer' }).map(p => p.id), ['design-a', 'design-b']);
  assert.deepEqual(filterPhotographers(people, { profession: 'graphic_designer', location: 'jacmel', specialty: 'Logo', availability: 'available' }).map(p => p.id), ['design-a']);
  assert.ok(portfolioCategories('graphic_designer').includes('Identité visuelle'));
  assert.ok(portfolioCategories('photographer').includes('Mariage'));
  assert.throws(() => professionSchema.parse('owner'));
});

test('migration and profile save retain existing photographers and persist independent designer profiles', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE photographer_profiles (staff_id text PRIMARY KEY, bio text DEFAULT '', location text DEFAULT '', public_phone text DEFAULT '', public_email text DEFAULT '', instagram text DEFAULT '', website text DEFAULT '', portfolio_url text DEFAULT '', facebook text DEFAULT '', other_links jsonb DEFAULT '[]'::jsonb);
      INSERT INTO photographer_profiles (staff_id, bio) VALUES ('old', 'Existing photographer');`);
    await db.exec(await fs.readFile(new URL('../sql/migrations/082_profile_profession.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query("SELECT profession FROM photographer_profiles WHERE staff_id = 'old'")).rows[0].profession, 'photographer');
    const source = await fs.readFile(new URL('../src/routes/portfolio.js', import.meta.url), 'utf8');
    const [, sql, paramsSource] = source.match(/const \[saved\] = await query\(`([\s\S]*?)`,\s*(\[req\.user\.id[\s\S]*?\])\);/);
    const paramsFor = new Function('req', 'profile', `return ${paramsSource}`);
    const save = async (id, profile) => {
      let i = 0;
      return db.query(sql.replace(/\?/g, () => `$${++i}`), paramsFor({ user: { id } }, { bio: '', location: '', ...profile }));
    };
    await save('design-a', { profession: 'graphic_designer', bio: 'Logo et identité', phone: '+50912345678' });
    await save('design-b', { profession: 'graphic_designer', bio: 'Illustration', location: 'Jacmel' });
    await save('design-a', { bio: 'Présentation mise à jour' });
    const designer = (await db.query("SELECT * FROM photographer_profiles WHERE staff_id = 'design-a'")).rows[0];
    assert.equal(designer.profession, 'graphic_designer');
    assert.equal(designer.public_phone, '+50912345678');
    assert.equal(designer.bio, 'Présentation mise à jour');
    assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM photographer_profiles WHERE profession = 'graphic_designer'")).rows[0].count, 2);
    await assert.rejects(db.query("UPDATE photographer_profiles SET profession = 'invalid' WHERE staff_id = 'old'"));
    assert.equal((await db.query("SELECT bio FROM photographer_profiles WHERE staff_id = 'old'")).rows[0].bio, 'Existing photographer');
  } finally { await db.close(); }
});
