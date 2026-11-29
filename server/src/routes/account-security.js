import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';
import { verifyPassword } from '../lib/passwords.js';
import { newTotpSecret, verifyTotp, sealSecret, openSecret, recoveryHash, newRecoveryCodes } from '../lib/totp.js';
import { publicUser } from '../lib/data.js';
import { requireRole, issueSession } from '../middleware/auth.js';
import { issueRecentAuth } from '../middleware/recent-auth.js';
import { audit } from '../lib/audit.js';

export const accountSecurity = Router();
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const limit = rateLimit({ windowMs: 15 * 60_000, limit: 15, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Trop de tentatives. Patientez 15 minutes.' } });
accountSecurity.use((req, res, next) => /^\/(?:mfa(?:\/|$)|security$|reauth$)/.test(req.path) ? limit(req, res, next) : next());
const codeRule = z.string().trim().min(6).max(40);

export async function createMfaChallenge(user, remember = false) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query("DELETE FROM mfa_challenges WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day'");
  await query(`INSERT INTO mfa_challenges (token_hash, user_id, token_version, remember, expires_at)
    VALUES (?, ?, ?, ?::boolean, CURRENT_TIMESTAMP + INTERVAL '5 minutes')`, [digest(token), user.id, user.token_version, remember ? 'true' : 'false']);
  return { mfaRequired: true, challenge: token };
}

async function consumeFactor(conn, user, code) {
  if (!user.mfa_secret) return false;
  const hashes = user.mfa_recovery_hashes || [];
  const hash = recoveryHash(code);
  if (hashes.includes(hash)) {
    await conn.execute('UPDATE users SET mfa_recovery_hashes = ?::jsonb WHERE id = ?', [JSON.stringify(hashes.filter(value => value !== hash)), user.id]); return true;
  }
  const step = verifyTotp(openSecret(user.mfa_secret, config.mfaEncryptionKey), code, user.mfa_last_step);
  if (step === null) return false;
  await conn.execute('UPDATE users SET mfa_last_step = ? WHERE id = ?', [step, user.id]); return true;
}

accountSecurity.post('/mfa/verify', async (req, res) => {
  const { challenge, code } = z.object({ challenge: z.string().min(40).max(100), code: codeRule }).strict().parse(req.body);
  const result = await transaction(async conn => {
    const [[proof]] = await conn.execute(`SELECT * FROM mfa_challenges WHERE token_hash = ?
      AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP AND attempts < 8 FOR UPDATE`, [digest(challenge)]);
    if (!proof) return null;
    await conn.execute('UPDATE mfa_challenges SET attempts = attempts + 1 WHERE token_hash = ?', [digest(challenge)]);
    const [[user]] = await conn.execute('SELECT * FROM users WHERE id = ? AND active = 1 FOR UPDATE', [proof.user_id]);
    if (!user || user.token_version !== proof.token_version || !await consumeFactor(conn, user, code)) return null;
    await conn.execute('UPDATE mfa_challenges SET used_at = CURRENT_TIMESTAMP WHERE token_hash = ?', [digest(challenge)]);
    return { user, remember: proof.remember };
  });
  if (!result) throw httpError(400, 'Code incorrect, déjà utilisé ou demande expirée. Utilisez un nouveau code ou reconnectez-vous.');
  req.mfaVerified = true;
  await query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?', [result.user.id]);
  await issueSession(res, result.user, result.remember, req);
  audit(req, 'auth.mfa_login', { userId: result.user.id });
  res.json({ user: publicUser({ ...result.user, mfa_enabled: true }) });
});

accountSecurity.get('/security', requireRole(), async (req, res) => {
  const [user] = await query('SELECT mfa_secret IS NOT NULL AS enabled, jsonb_array_length(mfa_recovery_hashes) AS recovery_remaining FROM users WHERE id = ?', [req.user.id]);
  res.set('Cache-Control', 'no-store').json(user);
});

accountSecurity.post('/mfa/setup', requireRole(), async (req, res) => {
  const { password } = z.object({ password: z.string().min(1).max(200) }).strict().parse(req.body);
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (user.mfa_secret) throw httpError(409, 'La double authentification est déjà active.');
  if (!await verifyPassword(password, user.password_hash)) throw httpError(400, 'Mot de passe incorrect.');
  const secret = newTotpSecret();
  const rows = await query(`UPDATE users SET mfa_pending_secret = ?, mfa_pending_expires_at = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
    WHERE id = ? AND token_version = ? AND mfa_secret IS NULL RETURNING id`, [sealSecret(secret, config.mfaEncryptionKey), user.id, req.user.token_version]);
  if (!rows.length) throw httpError(409, 'Votre session a changé. Reconnectez-vous.');
  const uri = `otpauth://totp/${encodeURIComponent('KentraPix:' + user.email)}?secret=${secret}&issuer=KentraPix&algorithm=SHA1&digits=6&period=30`;
  res.set('Cache-Control', 'no-store').json({ secret, uri });
});

accountSecurity.post('/mfa/enable', requireRole(), async (req, res) => {
  const { code } = z.object({ code: codeRule }).strict().parse(req.body);
  const codes = newRecoveryCodes();
  const user = await transaction(async conn => {
    const [[row]] = await conn.execute(`SELECT * FROM users WHERE id = ? AND mfa_secret IS NULL
      AND mfa_pending_expires_at > CURRENT_TIMESTAMP FOR UPDATE`, [req.user.id]);
    const step = row?.mfa_pending_secret ? verifyTotp(openSecret(row.mfa_pending_secret, config.mfaEncryptionKey), code) : null;
    if (step === null) throw httpError(400, 'Code incorrect ou configuration expirée.');
    const [[updated]] = await conn.execute(`UPDATE users SET mfa_secret = mfa_pending_secret, mfa_pending_secret = NULL,
      mfa_pending_expires_at = NULL, mfa_last_step = ?, mfa_recovery_hashes = ?::jsonb,
      token_version = token_version + 1 WHERE id = ? RETURNING *`, [step, JSON.stringify(codes.map(recoveryHash)), row.id]);
    return updated;
  });
  req.mfaVerified = true;
  await issueSession(res, user, false, req, { revokeOthers: true });
  audit(req, 'auth.mfa_enabled');
  res.set('Cache-Control', 'no-store').json({ user: publicUser({ ...user, mfa_enabled: true }), recoveryCodes: codes });
});

accountSecurity.post('/mfa/disable', requireRole(), async (req, res) => {
  const { password, code } = z.object({ password: z.string().min(1).max(200), code: codeRule }).strict().parse(req.body);
  const [current] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!await verifyPassword(password, current.password_hash)) throw httpError(400, 'Mot de passe incorrect.');
  const user = await transaction(async conn => {
    const [[row]] = await conn.execute('SELECT * FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    if (!await consumeFactor(conn, row, code)) throw httpError(400, 'Utilisez un nouveau code valide ou un code de récupération.');
    const [[updated]] = await conn.execute(`UPDATE users SET mfa_secret = NULL, mfa_pending_secret = NULL,
      mfa_pending_expires_at = NULL, mfa_last_step = -1, mfa_recovery_hashes = '[]'::jsonb,
      token_version = token_version + 1 WHERE id = ? RETURNING *`, [row.id]); return updated;
  });
  req.mfaVerified = false;
  await issueSession(res, user, false, req, { revokeOthers: true });
  audit(req, 'auth.mfa_disabled'); res.json({ user: publicUser({ ...user, mfa_enabled: false }) });
});

accountSecurity.post('/reauth', requireRole(), async (req, res) => {
  const { password, code } = z.object({ password: z.string().min(1).max(200), code: codeRule.optional() }).strict().parse(req.body);
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!await verifyPassword(password, user.password_hash)) throw httpError(400, 'Mot de passe incorrect.');
  if (user.mfa_secret) {
    const ok = await transaction(async conn => {
      const [[row]] = await conn.execute('SELECT * FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      return consumeFactor(conn, row, code || '');
    });
    if (!ok) throw httpError(400, 'Utilisez un nouveau code de votre application ou un code de récupération.');
  }
  issueRecentAuth(req, res); audit(req, 'auth.reauthenticate'); res.json({ ok: true });
});

accountSecurity.post('/mfa/recovery', requireRole(), async (req, res) => {
  const { password, code } = z.object({ password: z.string().min(1).max(200), code: codeRule }).strict().parse(req.body);
  const [current] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!await verifyPassword(password, current.password_hash)) throw httpError(400, 'Mot de passe incorrect.');
  const codes = newRecoveryCodes();
  await transaction(async conn => {
    const [[user]] = await conn.execute('SELECT * FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    if (!await consumeFactor(conn, user, code)) throw httpError(400, 'Utilisez un nouveau code valide.');
    await conn.execute('UPDATE users SET mfa_recovery_hashes = ?::jsonb WHERE id = ?', [JSON.stringify(codes.map(recoveryHash)), user.id]);
  });
  audit(req, 'auth.mfa_recovery_renewed');
  res.set('Cache-Control', 'no-store').json({ recoveryCodes: codes });
});
