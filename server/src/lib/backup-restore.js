import readline from 'node:readline';
import zlib from 'node:zlib';

const quote = name => '"' + name.replaceAll('"', '""') + '"';
const invalid = () => Object.assign(new Error('Sauvegarde invalide ou incompatible.'), { status: 400 });
function validHeader(header) {
  return header?.kind === 'kentrapix-backup' && header.v === 1 && Array.isArray(header.tables)
    && header.tables.length > 0 && header.tables.every(name => typeof name === 'string' && /^[a-z_][a-z0-9_]*$/.test(name))
    && Array.isArray(header.migrations || []);
}
async function* entries(stream) {
  const unzip = stream.pipe(zlib.createGunzip());
  stream.on('error', error => unzip.destroy(error));
  const lines = readline.createInterface({ input: unzip, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      if (line.length > 64 * 1024 * 1024) throw invalid();
      yield JSON.parse(line);
    }
  } finally { lines.close(); unzip.destroy(); stream.destroy(); }
}

export async function inspectBackup(stream) {
  let header; const counts = {};
  for await (const entry of entries(stream)) {
    if (!header) { if (!validHeader(entry)) throw invalid(); header = entry; continue; }
    if (!header.tables.includes(entry.t) || !entry.r || typeof entry.r !== 'object' || Array.isArray(entry.r)) throw invalid();
    counts[entry.t] = (counts[entry.t] || 0) + 1;
  }
  if (!header) throw invalid();
  return { valid: true, createdAt: header.createdAt, counts, rows: Object.values(counts).reduce((sum, value) => sum + value, 0) };
}

// Shared by production restoration and isolated database recovery tests.
export async function restoreBackupData(client, stream) {
  const counts = {};
  await client.query('BEGIN');
  try {
    const { rows: metadata } = await client.query('SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position');
    const columns = Object.create(null);
    for (const column of metadata) (columns[column.table_name] ??= []).push(column.column_name);
    const previous = columns.users?.includes('token_version') ? (await client.query('SELECT id, token_version FROM users')).rows : [];
    const migrations = columns.schema_migrations ? (await client.query('SELECT version FROM schema_migrations')).rows.map(row => row.version) : [];
    await client.query("SET LOCAL session_replication_role = 'replica'");
    let header, batch = [], table;
    const flush = async () => {
      if (!batch.length) return;
      const names = Object.keys(batch[0]), params = [];
      const rows = batch.map(row => '(' + names.map(name => {
        const value = row[name];
        params.push(value?.type === 'Buffer' && Array.isArray(value.data) ? Buffer.from(value.data) : value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
        return '$' + params.length;
      }).join(',') + ')').join(',');
      await client.query(`INSERT INTO ${quote(table)} (${names.map(quote).join(',')}) VALUES ${rows}`, params);
      counts[table] = (counts[table] || 0) + batch.length; batch = [];
    };
    for await (const entry of entries(stream)) {
      if (!header) {
        if (!validHeader(entry) || (entry.migrations || []).some(version => !migrations.includes(version))) throw invalid();
        header = entry;
        const targets = header.tables.filter(name => columns[name] && name !== 'schema_migrations');
        if (!targets.length) throw invalid();
        await client.query(`TRUNCATE TABLE ${targets.map(quote).join(',')}`);
        continue;
      }
      if (!header.tables.includes(entry.t) || !entry.r || typeof entry.r !== 'object' || Array.isArray(entry.r)) throw invalid();
      if (!columns[entry.t] || entry.t === 'schema_migrations') continue;
      const row = Object.fromEntries(Object.entries(entry.r).filter(([name]) => columns[entry.t].includes(name)));
      if (!Object.keys(row).length) continue;
      if (batch.length && (table !== entry.t || Object.keys(batch[0]).join() !== Object.keys(row).join() || batch.length >= 200)) await flush();
      table = entry.t; batch.push(row);
    }
    await flush(); if (!header) throw invalid();
    await client.query("SET LOCAL session_replication_role = 'origin'");
    if (columns.users?.includes('token_version')) {
      const resets = ['token_version = token_version + 1'];
      if (columns.users.includes('legacy_revoked_at')) resets.push('legacy_revoked_at = CURRENT_TIMESTAMP');
      if (columns.users.includes('mfa_pending_secret')) resets.push('mfa_pending_secret = NULL', 'mfa_pending_expires_at = NULL');
      if (columns.users.includes('mfa_recovery_hashes')) resets.push("mfa_recovery_hashes = '[]'::jsonb");
      await client.query('UPDATE users SET ' + resets.join(','));
      if (previous.length) await client.query(`UPDATE users u SET token_version = GREATEST(u.token_version, prior.token_version + 1)
        FROM jsonb_to_recordset($1::jsonb) AS prior(id varchar(36), token_version int) WHERE u.id = prior.id`, [JSON.stringify(previous)]);
    }
    if (columns.user_sessions) await client.query('UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL');
    if (columns.password_resets) await client.query('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE used_at IS NULL');
    if (columns.mfa_challenges) await client.query('UPDATE mfa_challenges SET used_at = CURRENT_TIMESTAMP WHERE used_at IS NULL');
    await client.query('COMMIT'); return counts;
  } catch (error) { stream.destroy(); await client.query('ROLLBACK').catch(() => {}); throw error; }
}
