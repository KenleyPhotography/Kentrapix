import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { reviewBody, reviewUpsertSql } = await import('../src/routes/reviews.js');

test('gallery star ratings do not require consent and rating-only updates preserve it', async t => {
  const eventId = '00000000-0000-4000-8000-000000000001';
  const parsed = reviewBody.parse({ eventId, rating: 4 });
  assert.equal(parsed.publicConsent, undefined);
  assert.equal(reviewBody.parse({ eventId, rating: 4, publicConsent: false }).publicConsent, false);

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
        public_consent_at timestamp,
        moderation_status text NOT NULL DEFAULT 'pending',
        moderated_by varchar(36) REFERENCES users(id),
        moderated_at timestamp,
        is_public smallint NOT NULL DEFAULT 0,
        is_featured smallint NOT NULL DEFAULT 0,
        updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (client_id, event_id)
      );
      INSERT INTO users (id) VALUES ('staff'), ('client');
      INSERT INTO reviews (id, staff_id, client_id, event_id, rating, comment, public_consent_at, is_public)
      VALUES ('existing', 'staff', 'client', '${eventId}', 5, 'Existing review', CURRENT_TIMESTAMP, 1);`);

    let placeholder = 0;
    const sql = reviewUpsertSql.replace(/\?/g, () => `$${++placeholder}`);
    const save = async (consent) => db.query(sql, [
      'replacement', 'staff', 'client', eventId, 4, 'Updated review',
      consent === true ? 1 : 0, consent === undefined ? null : consent === true ? 1 : 0,
      consent === true ? 1 : 0,
    ]);

    await save(undefined);
    let review = (await db.query(`SELECT public_consent_at FROM reviews WHERE event_id='${eventId}'`)).rows[0];
    assert.ok(review.public_consent_at, 'missing consent leaves the existing choice unchanged');

    await save(false);
    review = (await db.query(`SELECT public_consent_at FROM reviews WHERE event_id='${eventId}'`)).rows[0];
    assert.equal(review.public_consent_at, null, 'explicitly declining consent withdraws it');

    await save(true);
    review = (await db.query(`SELECT public_consent_at FROM reviews WHERE event_id='${eventId}'`)).rows[0];
    assert.ok(review.public_consent_at, 'explicit consent is recorded');

    await db.query(sql, ['new-review', 'staff', 'client', `${eventId.slice(0, -1)}2`, 4, 'Private review', 0, null, 0]);
    review = (await db.query(`SELECT public_consent_at FROM reviews WHERE event_id='${eventId.slice(0, -1)}2'`)).rows[0];
    assert.equal(review.public_consent_at, null, 'a new rating without consent remains private');
  } finally {
    await db.close();
  }
});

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
