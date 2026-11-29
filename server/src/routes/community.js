import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db.js';
import { httpError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

// Mounted behind the authenticated staff and subscription middleware.
export const staffCommunity = Router();
const messageLimit = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: req => req.user.id,
  standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Patientez un instant avant de renvoyer un message.' } });

staffCommunity.get('/messages', async (req, res) => {
  const { q = '', before } = z.object({ q: z.string().trim().max(120).optional(), before: z.string().uuid().optional() }).parse(req.query || {});
  const messages = await query(`SELECT m.id, m.author_id AS "authorId", m.body, m.created_at AS "createdAt",
    COALESCE(NULLIF(u.sender_name, ''), u.name) AS name
    FROM photographer_messages m JOIN users u ON u.id = m.author_id
    WHERE position(lower(?) in lower(m.body || ' ' || u.name || ' ' || COALESCE(u.sender_name, ''))) > 0
      ${before ? 'AND (m.created_at, m.id) < (SELECT created_at, id FROM photographer_messages WHERE id = ?)' : ''}
    ORDER BY m.created_at DESC, m.id DESC LIMIT 101`, before ? [q, before] : [q]);
  const hasMore = messages.length > 100;
  res.set('Cache-Control', 'private, no-store').json({ messages: messages.slice(0, 100).reverse(), hasMore });
});

staffCommunity.post('/messages', messageLimit, async (req, res) => {
  const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).strict().parse(req.body);
  const id = crypto.randomUUID();
  await query('INSERT INTO photographer_messages (id, author_id, body) VALUES (?, ?, ?)', [id, req.user.id, body]);
  res.status(201).json({ id });
});

staffCommunity.delete('/messages/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const rows = await query(`DELETE FROM photographer_messages WHERE id = ?
    AND (author_id = ? OR ? = 'owner') RETURNING id`, [id, req.user.id, req.user.role]);
  if (!rows.length) throw httpError(404, 'Message introuvable ou suppression non autorisée.');
  audit(req, 'community.message_deleted', { entity: 'photographer_message', entityId: id });
  res.status(204).end();
});

staffCommunity.post('/messages/:id/report', messageLimit, async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
  const rows = await query(`INSERT INTO photographer_message_reports (id, message_id, reporter_id, reason)
    SELECT ?, m.id, ?, ? FROM photographer_messages m WHERE m.id = ?
    ON CONFLICT (message_id, reporter_id) DO UPDATE SET reason = EXCLUDED.reason, reviewed_at = NULL RETURNING id`,
    [crypto.randomUUID(), req.user.id, reason, id]);
  if (!rows.length) throw httpError(404, 'Message introuvable.');
  audit(req, 'community.message_reported', { entity: 'photographer_message', entityId: id });
  res.status(201).json({ ok: true });
});
staffCommunity.get('/reports', async (req, res) => {
  if (req.user.role !== 'owner') throw httpError(403, 'Réservé au propriétaire.');
  const reports = await query(`SELECT r.id, r.message_id AS "messageId", r.reason, r.created_at AS "createdAt", m.body,
    u.name AS author, reporter.name AS reporter FROM photographer_message_reports r
    JOIN photographer_messages m ON m.id = r.message_id JOIN users u ON u.id = m.author_id
    JOIN users reporter ON reporter.id = r.reporter_id WHERE r.reviewed_at IS NULL ORDER BY r.created_at LIMIT 100`);
  res.json({ reports });
});
staffCommunity.patch('/reports/:id/review', async (req, res) => {
  if (req.user.role !== 'owner') throw httpError(403, 'Réservé au propriétaire.');
  await query('UPDATE photographer_message_reports SET reviewed_at = CURRENT_TIMESTAMP WHERE id = ?', [z.string().uuid().parse(req.params.id)]);
  audit(req, 'community.report_reviewed', { entity: 'photographer_report', entityId: req.params.id });
  res.json({ ok: true });
});
