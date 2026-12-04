import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { subscriptionAllows } from '../lib/public-tracking.js';
import { httpError } from '../lib/errors.js';

const uuid = z.string().uuid();
export const portfolioReviewBody = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().min(1).max(800), publicConsent: z.literal(true) }).strict();
export function createPortfolioFeedback(run = query) {
  const publicFeedback = Router(), adminFeedback = Router();
  const limiter = rateLimit({ windowMs: 3600000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
  const visibleStaff = async id => {
    const [staff] = await run(`SELECT u.id FROM users u CROSS JOIN site_public_services settings
      WHERE u.id = ? AND u.active = 1 AND u.role IN ('owner', 'admin') AND settings.id = 1
      AND settings.team_staff @> jsonb_build_array(u.id) AND (u.role = 'owner' OR ${subscriptionAllows('u.id')})`, [id]);
    if (!staff) throw httpError(404, 'Profil introuvable.');
  };
  const visiblePhoto = async id => {
    const [photo] = await run('SELECT p.staff_id FROM portfolio_photos p CROSS JOIN site_public_services s WHERE p.id = ? AND s.id = 1 AND s.portfolio_enabled = true', [id]);
    if (!photo) throw httpError(404, 'Photo introuvable.');
    await visibleStaff(photo.staff_id);
  };
  publicFeedback.get('/profiles/:id', async (req, res) => {
    const id = uuid.parse(req.params.id); await visibleStaff(id);
    const reviews = await run(`SELECT r.id, r.rating, r.comment, u.name, r.updated_at AS at FROM portfolio_reviews r
      JOIN users u ON u.id = r.client_id WHERE r.staff_id = ? AND r.public_consent = true AND r.hidden = false ORDER BY r.updated_at DESC LIMIT 100`, [id]);
    const delivered = await run(`SELECT r.id, r.rating, r.comment, u.name, r.updated_at AS at FROM reviews r JOIN users u ON u.id = r.client_id
      WHERE r.staff_id = ? AND r.is_public = 1 AND r.public_consent_at IS NOT NULL AND r.moderation_status = 'approved' ORDER BY r.updated_at DESC LIMIT 50`, [id]);
    const [mine] = req.user ? await run('SELECT rating, comment, hidden FROM portfolio_reviews WHERE staff_id = ? AND client_id = ?', [id, req.user.id]) : [];
    const likes = await run(`SELECT p.id, COUNT(l.user_id)::int AS count, COALESCE(bool_or(l.user_id = ?), false) AS liked
      FROM portfolio_photos p LEFT JOIN portfolio_likes l ON l.photo_id = p.id WHERE p.staff_id = ? GROUP BY p.id`, [req.user?.id || '', id]);
    res.set('Cache-Control', 'private, no-store').json({ reviews: [...reviews, ...delivered], myReview: mine || null, authenticated: !!req.user, likes });
  });
  publicFeedback.put('/profiles/:id/review', requireAuth, limiter, async (req, res) => {
    const id = uuid.parse(req.params.id), data = portfolioReviewBody.parse(req.body); await visibleStaff(id);
    await run(`INSERT INTO portfolio_reviews (id, staff_id, client_id, rating, comment, public_consent) VALUES (?, ?, ?, ?, ?, true)
      ON CONFLICT (staff_id, client_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, public_consent = true, updated_at = CURRENT_TIMESTAMP`, [crypto.randomUUID(), id, req.user.id, data.rating, data.comment]);
    res.json({ ok: true });
  });
  publicFeedback.delete('/profiles/:id/review', requireAuth, async (req, res) => {
    await run('DELETE FROM portfolio_reviews WHERE staff_id = ? AND client_id = ?', [uuid.parse(req.params.id), req.user.id]); res.json({ ok: true });
  });
  publicFeedback.put('/photos/:id/like', requireAuth, limiter, async (req, res) => {
    const id = uuid.parse(req.params.id); await visiblePhoto(id);
    await run('INSERT INTO portfolio_likes (photo_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [id, req.user.id]); res.json({ liked: true });
  });
  publicFeedback.delete('/photos/:id/like', requireAuth, async (req, res) => {
    const id = uuid.parse(req.params.id); await visiblePhoto(id);
    await run('DELETE FROM portfolio_likes WHERE photo_id = ? AND user_id = ?', [id, req.user.id]); res.json({ liked: false });
  });
  adminFeedback.get('/', async (req, res) => {
    const reviews = await run(`SELECT r.id, r.staff_id, r.rating, r.comment, r.hidden, r.updated_at AS at, u.name, s.name AS studio
      FROM portfolio_reviews r JOIN users u ON u.id = r.client_id JOIN users s ON s.id = r.staff_id
      WHERE (?::boolean OR r.staff_id = ?) ORDER BY r.updated_at DESC LIMIT 200`, [req.user.role === 'owner', req.user.id]);
    res.set('Cache-Control', 'no-store').json({ reviews });
  });
  adminFeedback.patch('/:id', async (req, res) => {
    const { hidden } = z.object({ hidden: z.boolean() }).strict().parse(req.body);
    const rows = await run(`UPDATE portfolio_reviews SET hidden = ? WHERE id = ? AND (?::boolean OR staff_id = ?) RETURNING id`, [hidden, uuid.parse(req.params.id), req.user.role === 'owner', req.user.id]);
    if (!rows.length) throw httpError(404, 'Avis introuvable.');
    res.json({ ok: true });
  });
  return { publicFeedback, adminFeedback };
}
export const { publicFeedback, adminFeedback } = createPortfolioFeedback();
