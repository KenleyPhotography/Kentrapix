import { query } from '../db.js';
import { subscriptionAllows } from '../lib/public-tracking.js';
import { httpError } from '../lib/errors.js';

const uuid = /^[a-f0-9-]{36}$/i;
// Check only the photographer responsible for this resource.
export async function clientSubscriptionGate(req, res, next) {
  if (!req.user) return next();
  const [, kind, rawId] = req.path.split('/');
  const id = uuid.test(rawId || '') ? rawId : null;
  let selection = null, args = [];
  if (id && ['preview', 'thumb', 'lockthumb', 'photos', 'favorites'].includes(kind)) {
    selection = 'SELECT e.created_by AS staff_id FROM photos p JOIN events e ON e.id = p.event_id WHERE p.id = ?'; args = [id];
  } else if (id && ['events', 'cover', 'music'].includes(kind)) {
    selection = 'SELECT created_by AS staff_id FROM events WHERE id = ?'; args = [id];
  } else if (id && kind === 'shares') {
    selection = 'SELECT e.created_by AS staff_id FROM share_links l JOIN events e ON e.id = l.event_id WHERE l.id = ?'; args = [id];
  } else if (id && ['order-cover', 'orders'].includes(kind)) {
    selection = 'SELECT staff_id FROM print_orders WHERE id = ?'; args = [id];
  } else if (id && kind === 'product-cover') {
    selection = 'SELECT staff_id FROM print_products WHERE id = ?'; args = [id];
  } else if (id && kind === 'booking') {
    selection = "SELECT staff_id FROM bookings WHERE id = ? UNION SELECT id AS staff_id FROM users WHERE id = ? AND role IN ('owner','admin')"; args = [id, id];
  } else if (uuid.test(req.body?.staffId || '')) {
    selection = 'SELECT id AS staff_id FROM users WHERE id = ?'; args = [req.body.staffId];
  } else if (uuid.test(req.body?.eventId || '')) {
    selection = 'SELECT created_by AS staff_id FROM events WHERE id = ?'; args = [req.body.eventId];
  }
  if (!selection) return next();
  const [blocked] = await query(`SELECT target.staff_id FROM (${selection}) target
    WHERE target.staff_id IS NOT NULL AND target.staff_id <> ? AND NOT ${subscriptionAllows('target.staff_id')} LIMIT 1`, [...args, req.user.id]);
  if (blocked) throw httpError(403, 'Ce service est en pause. Contactez le photographe concerné pour renouveler son abonnement.');
  next();
}
