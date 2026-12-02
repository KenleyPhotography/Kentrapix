import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { restoreBackupData, inspectBackup } from '../src/lib/backup-restore.js';
import { subscriptionAllows } from '../src/lib/public-tracking.js';

test('PostgreSQL migrations enforce reservation integrity and restore backups atomically', async t => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); }
  catch {
    try { ({ PGlite } = await import('../../.tmp-security-qa/node_modules/@electric-sql/pglite/dist/index.js')); }
    catch { return t.skip('Install @electric-sql/pglite to run isolated PostgreSQL tests.'); }
  }
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users(id varchar(36) PRIMARY KEY, name text NOT NULL, email text, role text, active int DEFAULT 1,
      token_version int DEFAULT 0, must_change_password int DEFAULT 0, subscription_exempt boolean DEFAULT false,
      subscription_suspended boolean DEFAULT false, legacy_revoked_at timestamptz);
      CREATE TABLE schema_migrations(version text PRIMARY KEY);
      INSERT INTO schema_migrations VALUES ('base');
      CREATE TABLE booking_settings(staff_id varchar(36) PRIMARY KEY REFERENCES users, duration_min int DEFAULT 120);
      CREATE TABLE booking_blocked_days(staff_id varchar(36) REFERENCES users, day date);
      CREATE TABLE bookings(id varchar(36) PRIMARY KEY, staff_id varchar(36) REFERENCES users, client_id varchar(36) REFERENCES users,
        day date, start_time text, duration_min int, status text, delivered_at timestamptz);
      CREATE TABLE portfolio_requests(id varchar(36) PRIMARY KEY, staff_id varchar(36) REFERENCES users, wished_date text, wished_time text, status text, created_at timestamp DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE photographer_subscriptions(id uuid PRIMARY KEY, staff_id varchar(36) REFERENCES users, plan text, activated_at timestamp, expires_at timestamp);
      CREATE TABLE photographer_messages(id uuid PRIMARY KEY, author_id varchar(36) REFERENCES users, body text);
      CREATE TABLE user_sessions(id uuid PRIMARY KEY, user_id varchar(36) REFERENCES users, revoked_at timestamptz);
      CREATE TABLE password_resets(id uuid PRIMARY KEY, user_id varchar(36) REFERENCES users, used_at timestamptz);`);
    for (const name of ['067_subscription_reminders.sql','072_account_security.sql','073_booking_integrity.sql','074_reminder_delivery.sql','075_booking_progress.sql']) {
      await db.exec(fs.readFileSync(new URL('../sql/migrations/' + name, import.meta.url), 'utf8'));
    }
    await db.exec(`INSERT INTO users(id,name,email,role) VALUES ('staff','Studio','studio@example.com','admin'),('other','Autre','other@example.com','admin'),('client','Client','client@example.com','client');
      INSERT INTO booking_settings VALUES ('staff',120),('other',120);
      INSERT INTO bookings (id,staff_id,client_id,day,start_time,duration_min,status,delivered_at,session_completed_at)
      VALUES ('booking','staff','client','2026-12-04','09:00',120,'pending',NULL,NULL);
      INSERT INTO portfolio_requests(id,staff_id,wished_date,wished_time,status)
      VALUES ('read-request','staff','','','accepted'), ('new-request','staff','','','pending');`);
    const receiptMigration = fs.readFileSync(new URL('../sql/migrations/080_reservation_read_receipts.sql', import.meta.url), 'utf8');
    await db.exec(receiptMigration);
    await db.exec(receiptMigration);
    const oldReceipt = (await db.query("SELECT photographer_viewed_at FROM portfolio_requests WHERE id='read-request'")).rows[0];
    assert.ok(oldReceipt.photographer_viewed_at, 'previously answered requests are marked as read');
    const waitingReceipt = (await db.query("SELECT photographer_viewed_at FROM portfolio_requests WHERE id='new-request'")).rows[0];
    assert.equal(waitingReceipt.photographer_viewed_at, null, 'pending requests start unread');
    await db.exec("UPDATE portfolio_requests SET photographer_viewed_at=CURRENT_TIMESTAMP WHERE id='new-request' AND photographer_viewed_at IS NULL");
    assert.ok((await db.query("SELECT photographer_viewed_at FROM portfolio_requests WHERE id='new-request'")).rows[0].photographer_viewed_at);
    const conflict = async sql => assert.rejects(() => db.exec(sql), error => error.code === '23P01');
    await conflict("INSERT INTO bookings (id,staff_id,client_id,day,start_time,duration_min,status,delivered_at,session_completed_at,photographer_viewed_at) VALUES ('overlap','staff','client','2026-12-04','10:00',120,'confirmed',NULL,NULL,NULL)");
    await conflict("INSERT INTO portfolio_requests(id,staff_id,wished_date,wished_time,status) VALUES ('public-overlap','staff','2026-12-04','10:00','accepted')");
    await db.exec("INSERT INTO portfolio_requests(id,staff_id,wished_date,wished_time,status) VALUES ('request','staff','2026-12-04','10:00','pending')");
    await conflict("UPDATE portfolio_requests SET status='accepted' WHERE id='request'");
    await db.exec("UPDATE bookings SET status='cancelled' WHERE id='booking'; UPDATE portfolio_requests SET status='accepted' WHERE id='request'");
    await conflict("UPDATE bookings SET status='confirmed' WHERE id='booking'");
    await db.exec("INSERT INTO bookings (id,staff_id,client_id,day,start_time,duration_min,status,delivered_at,session_completed_at,photographer_viewed_at) VALUES ('adjacent','staff','client','2026-12-04','12:00',120,'confirmed',NULL,NULL,NULL)");
    await db.exec("INSERT INTO bookings (id,staff_id,client_id,day,start_time,duration_min,status,delivered_at,session_completed_at,photographer_viewed_at) VALUES ('independent','other','client','2026-12-04','10:00',120,'confirmed',NULL,NULL,NULL)");
    await db.exec("INSERT INTO booking_blocked_days VALUES ('staff','2026-12-05')");
    await conflict("INSERT INTO bookings (id,staff_id,client_id,day,start_time,duration_min,status,delivered_at,session_completed_at,photographer_viewed_at) VALUES ('blocked','staff','client','2026-12-05','10:00',120,'confirmed',NULL,NULL,NULL)");
    await db.exec("INSERT INTO photographer_subscriptions VALUES ('10000000-0000-4000-8000-000000000001','staff','studio',now(),now()+interval '1 month')");
    const access = await db.query(`SELECT id, ${subscriptionAllows('u.id')} AS active FROM users u WHERE role='admin' ORDER BY id`);
    assert.deepEqual(access.rows.map(row => [row.id,row.active]), [['other',false],['staff',true]]);
    await db.exec("INSERT INTO subscription_reminders(subscription_id,phase) VALUES ('10000000-0000-4000-8000-000000000001','week')");
    const reminder = (await db.query('SELECT status,sent_at FROM subscription_reminders')).rows[0];
    assert.equal(reminder.status,'queued'); assert.equal(reminder.sent_at,null);
    await db.exec("INSERT INTO user_sessions VALUES ('20000000-0000-4000-8000-000000000001','staff',NULL); INSERT INTO password_resets VALUES ('20000000-0000-4000-8000-000000000002','staff',NULL)");
    const tables = (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name")).rows.map(row => row.table_name);
    const header = { kind:'kentrapix-backup',v:1,tables,migrations:['base'],createdAt:new Date().toISOString() };
    const records = [];
    for (const table of tables) for (const row of (await db.query(`SELECT * FROM "${table}"`)).rows) records.push({t:table,r:row});
    const bytes = gzipSync([header,...records].map(row => JSON.stringify(row)).join('\n'));
    assert.equal((await inspectBackup(Readable.from(bytes))).rows, records.length);
    await db.exec("UPDATE users SET name='Changed',token_version=50 WHERE id='staff'");
    const counts = await restoreBackupData(db,Readable.from(bytes));
    assert.ok(counts.users >= 3);
    const restored = (await db.query("SELECT name,token_version FROM users WHERE id='staff'")).rows[0];
    assert.equal(restored.name,'Studio'); assert.ok(restored.token_version>50);
    assert.ok((await db.query('SELECT revoked_at FROM user_sessions')).rows[0].revoked_at);
    assert.ok((await db.query('SELECT used_at FROM password_resets')).rows[0].used_at);
    const broken = gzipSync([header,...records,{t:'users',r:{id:'bad'}}].map(row => JSON.stringify(row)).join('\n'));
    await assert.rejects(() => restoreBackupData(db,Readable.from(broken)));
    assert.equal((await db.query("SELECT token_version FROM users WHERE id='staff'")).rows[0].token_version,restored.token_version);
    await assert.rejects(() => inspectBackup(Readable.from(gzipSync('{"kind":"invalid"}'))));
  } finally { await db.close(); }
});
