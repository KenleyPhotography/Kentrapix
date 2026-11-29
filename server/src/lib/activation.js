import crypto from 'node:crypto';
import { transaction } from '../db.js';
import { sendMail } from './mailer.js';
import { config } from '../config.js';

export async function sendAccountActivation(user) {
  const token = crypto.randomBytes(32).toString('base64url');
  await transaction(async conn => {
    // Serialize resend requests so exactly one outstanding invitation remains valid.
    await conn.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [user.id]);
    await conn.execute("UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND kind = 'login' AND used_at IS NULL", [user.id]);
    await conn.execute(`INSERT INTO password_resets (id, user_id, token_hash, expires_at, kind)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '24 hours', 'login')`,
      [crypto.randomUUID(), user.id, crypto.createHash('sha256').update(token).digest('hex')]);
  });
  const url = config.appUrl.replace(/\/$/, '') + '/login#activation=' + token;
  return sendMail({ to: user.email, userId: user.id, kind: 'account_activation',
    subject: 'Activez votre compte KentraPix',
    text: `Bonjour ${user.name},\n\nVotre compte KentraPix est prêt. Choisissez votre mot de passe en ouvrant ce lien personnel, valable 24 heures :\n${url}\n\nCe lien est à usage unique. Si vous ne reconnaissez pas cette demande, ignorez cet e-mail.` });
}
