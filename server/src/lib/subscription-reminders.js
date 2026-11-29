import { query, transaction } from '../db.js';
import { sendMail } from './mailer.js';
import { config } from '../config.js';

export const subscriptionReminderPhase = days => days > 7 ? null : days <= 0 ? 'expired' : days <= 1 ? 'day' : 'week';

export async function sendSubscriptionReminders() {
  const rows = await query(`SELECT u.id AS user_id, u.name, u.email, s.id, s.expires_at,
    CEIL(EXTRACT(EPOCH FROM (s.expires_at - CURRENT_TIMESTAMP)) / 86400)::int AS days_left
    FROM users u JOIN LATERAL (SELECT id, expires_at FROM photographer_subscriptions
      WHERE staff_id = u.id AND activated_at IS NOT NULL ORDER BY activated_at DESC, id DESC LIMIT 1) s ON TRUE
    WHERE u.active = 1 AND u.role = 'admin' AND NOT u.subscription_exempt AND NOT u.subscription_suspended
      AND s.expires_at <= CURRENT_TIMESTAMP + INTERVAL '7 days'`);
  for (const row of rows) {
    const phase = subscriptionReminderPhase(row.days_left);
    if (!phase) continue;
    try {
      const url = config.appUrl.replace(/\/$/, '') + '/tarifs#souscrire';
      const expiry = new Date(typeof row.expires_at === 'string' && !/[Zz]|[+-]\d{2}:?\d{2}$/.test(row.expires_at) ? row.expires_at.replace(' ', 'T') + 'Z' : row.expires_at).toLocaleDateString('fr-FR', { timeZone: 'America/Port-au-Prince' });
      const payload = { to: row.email, userId: row.user_id, kind: 'subscription_reminder',
        subject: phase === 'expired' ? 'Votre abonnement KentraPix a expiré' : 'Votre abonnement KentraPix arrive à échéance',
        text: `Bonjour ${row.name},\n\n${phase === 'expired' ? 'Votre abonnement a expiré.' : 'Votre abonnement arrive à échéance.'}\nÉchéance : ${expiry}.\nPayez ou renouvelez votre abonnement : ${url}\nVotre paiement sera vérifié par le propriétaire avant activation.` };
      const claim = await transaction(async conn => {
        await conn.execute(`INSERT INTO subscription_reminders (subscription_id, phase, payload)
          VALUES (?, ?, ?::jsonb) ON CONFLICT DO NOTHING`, [row.id, phase, JSON.stringify(payload)]);
        const [[job]] = await conn.execute(`UPDATE subscription_reminders SET status = 'sending', attempts = attempts + 1,
          lease_until = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
          WHERE subscription_id = ? AND phase = ? AND status <> 'sent'
          AND next_attempt_at <= CURRENT_TIMESTAMP AND (lease_until IS NULL OR lease_until < CURRENT_TIMESTAMP)
          RETURNING payload, attempts`, [row.id, phase]);
        return job;
      });
      if (!claim) continue;
      // A stable payload and provider key make retry after a process crash safe within the provider's deduplication window.
      const result = await sendMail({ ...(claim.payload || payload), idempotencyKey: `subscription/${row.id}/${phase}` });
      await query(`UPDATE subscription_reminders SET status = ?, last_error = ?, lease_until = NULL,
        sent_at = CASE WHEN ? = 'sent' THEN CURRENT_TIMESTAMP ELSE sent_at END,
        next_attempt_at = CURRENT_TIMESTAMP + LEAST(360, POWER(2, LEAST(attempts, 8))) * INTERVAL '1 minute'
        WHERE subscription_id = ? AND phase = ? AND attempts = ? AND status = 'sending'`,
        [result.status === 'sent' ? 'sent' : 'failed', result.error || null, result.status, row.id, phase, claim.attempts]);
    } catch (error) { console.error('Rappel abonnement :', row.id, error.message); }
  }
}

export function startSubscriptionReminders() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await sendSubscriptionReminders(); }
    catch (error) { console.error('Rappels abonnements :', error.message); }
    finally { running = false; }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, 5 * 60 * 1000).unref();
}
