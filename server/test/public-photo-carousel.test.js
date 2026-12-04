import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { publicCarouselSql } = await import('../src/routes/editorial.js');
const migration = await readFile(new URL('../sql/migrations/081_public_photo_carousel.sql', import.meta.url), 'utf8');

test('public photo carousel returns only accessible metadata in the configured order', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(migration);
    await db.exec(await readFile(new URL('../sql/migrations/081_site_carousel.sql', import.meta.url), 'utf8'));
    await db.exec(`INSERT INTO site_carousel_photos (id, image, alt_text, position) VALUES
      ('00000000-0000-4000-8000-000000000002', decode('0202', 'hex'), 'Deuxième photo', 1),
      ('00000000-0000-4000-8000-000000000001', decode('0101', 'hex'), 'Première photo', 0)`);

    await db.exec(await readFile(new URL('../sql/migrations/084_import_carousel_photos.sql', import.meta.url), 'utf8'));
    const { rows } = await db.query(publicCarouselSql);
    assert.deepEqual(rows, [
      { id: '00000000-0000-4000-8000-000000000001', altText: 'Première photo', position: 0 },
      { id: '00000000-0000-4000-8000-000000000002', altText: 'Deuxième photo', position: 1 },
    ]);
    await db.query('UPDATE site_carousel SET hidden = true WHERE position = 0');
    assert.equal((await db.query(publicCarouselSql)).rows.length, 1);
  } finally {
    await db.close();
  }
});
