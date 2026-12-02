import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { publicStatisticsSql } = await import('../src/routes/portfolio.js');

test('public statistics count only listed photographers, visible partners, and consented satisfied clients', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users (
        id varchar(36) PRIMARY KEY,
        role text NOT NULL,
        active smallint NOT NULL DEFAULT 1,
        subscription_suspended boolean NOT NULL DEFAULT false,
        subscription_exempt boolean NOT NULL DEFAULT false
      );
      CREATE TABLE site_public_services (id integer PRIMARY KEY, team_staff jsonb NOT NULL);
      CREATE TABLE photographer_subscriptions (
        id serial PRIMARY KEY,
        staff_id varchar(36) NOT NULL,
        activated_at timestamp,
        expires_at timestamp,
        plan text
      );
      CREATE TABLE site_partners (id integer PRIMARY KEY, hidden boolean);
      CREATE TABLE photographer_profiles (staff_id varchar(36), logo_key text, show_as_partner boolean);
      CREATE TABLE reviews (
        client_id varchar(36),
        is_public smallint NOT NULL,
        public_consent_at timestamp,
        moderation_status text NOT NULL,
        rating smallint NOT NULL,
        comment text
      );
      INSERT INTO users (id, role, subscription_exempt, subscription_suspended) VALUES
        ('owner', 'owner', false, false),
        ('listed', 'admin', false, false),
        ('suspended', 'admin', false, true),
        ('unlisted', 'admin', true, false),
        ('client-a', 'client', false, false),
        ('client-b', 'client', false, false),
        ('inactive-client', 'client', false, false);
      UPDATE users SET active = 0 WHERE id = 'inactive-client';
      INSERT INTO site_public_services (id, team_staff) VALUES (1, '["owner","listed","suspended"]');
      INSERT INTO photographer_subscriptions (staff_id, activated_at, expires_at, plan)
        VALUES ('listed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '1 year', 'portfolio');
      INSERT INTO site_partners (id, hidden) VALUES (1, false), (2, true);
      INSERT INTO photographer_profiles (staff_id, logo_key, show_as_partner) VALUES
        ('listed', 'partners/listed.png', true),
        ('suspended', 'partners/suspended.png', false);
      INSERT INTO reviews (client_id, is_public, public_consent_at, moderation_status, rating, comment) VALUES
        ('client-a', 1, CURRENT_TIMESTAMP, 'approved', 5, 'Très satisfait'),
        ('client-a', 1, CURRENT_TIMESTAMP, 'approved', 4, 'Autre séance'),
        ('client-b', 1, CURRENT_TIMESTAMP, 'approved', 3, 'Note faible'),
        ('client-b', 0, CURRENT_TIMESTAMP, 'approved', 5, 'Avis privé'),
        ('client-b', 1, NULL, 'approved', 5, 'Sans consentement'),
        ('client-b', 1, CURRENT_TIMESTAMP, 'pending', 5, 'Non approuvé'),
        ('client-b', 1, CURRENT_TIMESTAMP, 'approved', 5, '   ');`);

    const stats = (await db.query(publicStatisticsSql)).rows[0];
    assert.deepEqual(stats, { clients: 3, photographers: 2, partners: 2, satisfiedClients: 1 });
  } finally {
    await db.close();
  }
});
