import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('review consent migration keeps existing reviews but withdraws unrecorded public consent', async t => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); }
  catch {
    try { ({ PGlite } = await import('../../.tmp-security-qa/node_modules/@electric-sql/pglite/dist/index.js')); }
    catch { return t.skip('Install @electric-sql/pglite to run isolated PostgreSQL tests.'); }
  }

  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users (id varchar(36) PRIMARY KEY);
      CREATE TABLE reviews (
        id varchar(36) PRIMARY KEY,
        staff_id varchar(36) NOT NULL REFERENCES users(id),
        client_id varchar(36) NOT NULL REFERENCES users(id),
        event_id varchar(36) NOT NULL,
        rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment varchar(800),
        is_public smallint NOT NULL DEFAULT 0,
        created_at timestamp(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at timestamp(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO users (id) VALUES ('staff'), ('client');
      INSERT INTO reviews (id, staff_id, client_id, event_id, rating, comment, is_public)
      VALUES ('existing', 'staff', 'client', 'event', 5, 'Existing review', 1);`);

    const migration = fs.readFileSync(new URL('../sql/migrations/078_testimonial_consent_moderation.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);

    const existing = (await db.query("SELECT public_consent_at, moderation_status, moderated_by, moderated_at, is_public, is_featured FROM reviews WHERE id='existing'")).rows[0];
    assert.equal(existing.public_consent_at, null);
    assert.equal(existing.moderation_status, 'pending');
    assert.equal(existing.moderated_by, null);
    assert.equal(existing.moderated_at, null);
    assert.equal(existing.is_public, 0);
    assert.equal(existing.is_featured, 0);

    await db.exec("INSERT INTO reviews (id, staff_id, client_id, event_id, rating, comment, public_consent_at, moderation_status) VALUES ('approved', 'staff', 'client', 'event-2', 5, 'Approved', CURRENT_TIMESTAMP, 'approved')");
    await assert.rejects(
      () => db.exec("UPDATE reviews SET moderation_status='invalid' WHERE id='approved'"),
      error => error.code === '23514',
    );
    await assert.rejects(
      () => db.exec("UPDATE reviews SET moderated_by='missing-user' WHERE id='approved'"),
      error => error.code === '23503',
    );
  } finally {
    await db.close();
  }
});

test('photographer card image migration preserves existing profile photos', async t => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); }
  catch {
    try { ({ PGlite } = await import('../../.tmp-security-qa/node_modules/@electric-sql/pglite/dist/index.js')); }
    catch { return t.skip('Install @electric-sql/pglite to run isolated PostgreSQL tests.'); }
  }

  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users (id varchar(36) PRIMARY KEY);
      CREATE TABLE photographer_profiles (
        staff_id varchar(36) PRIMARY KEY REFERENCES users(id),
        logo_key varchar(160)
      );
      INSERT INTO users (id) VALUES ('photographer');
      INSERT INTO photographer_profiles (staff_id, logo_key) VALUES ('photographer', 'photographer-logos/legacy.png');`);

    const migration = fs.readFileSync(new URL('../sql/migrations/079_photographer_card_photo.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    const profile = (await db.query("SELECT logo_key, card_photo_key, source_photo_key, source_photo_mime FROM photographer_profiles WHERE staff_id='photographer'")).rows[0];
    assert.equal(profile.logo_key, 'photographer-logos/legacy.png');
    assert.equal(profile.card_photo_key, null);
    assert.equal(profile.source_photo_key, null);
    assert.equal(profile.source_photo_mime, null);
  } finally {
    await db.close();
  }
});
