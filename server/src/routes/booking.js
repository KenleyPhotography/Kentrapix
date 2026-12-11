import { config } from '../config.js';
import { bookingContact } from '../lib/booking-contact.js';
import { trackingLink, subscriptionAllows } from '../lib/public-tracking.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { query } from '../db.js';
import { httpError } from '../lib/errors.js';
import { uuid } from '../lib/data.js';
import { audit } from '../lib/audit.js';
import { pushLater } from '../lib/push.js';
import { sendMail } from '../lib/mailer.js';
import { hashPassword } from '../lib/passwords.js';
import { accountScope, clientScope } from '../lib/scope.js';
import { bookingRequestEmail, bookingStatusEmail, inquiryReplyEmail } from '../lib/emails.js';
import {
  slotConflict, settingsOf, mapSettings, monthSlots, slotsForDay, mapBooking, BOOKING_SELECT, studioToday, addDays, minutesOf, hhmm, needsPlace,
} from '../lib/booking.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure invalide.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois invalide.');
const studioName = (u) => u.sender_name || u.name;
// Mot de passe temporaire d'un compte créé à l'acceptation d'une demande du portfolio : aléatoire, envoyé seulement à l'e-mail de la personne,
// à changer à la première connexion (un mot de passe fixe permettrait de prendre le compte de quelqu'un en saisissant son e-mail).
const tempPassword = () => crypto.randomBytes(9).toString('base64url');
const fire = (promise) => promise.catch((err) => console.error('E-mail rendez-vous :', err.message));

// ====================================================================================================
//  Photographe : réglages, jours bloqués, demandes (monté dans le routeur du studio)
// ====================================================================================================
export const staffBooking = Router();

staffBooking.put('/availability', async (req, res) => {
  const { available } = z.object({ available: z.boolean() }).strict().parse(req.body);
  await query(`INSERT INTO booking_settings (staff_id, enabled) VALUES (?, ?)
    ON CONFLICT (staff_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = CURRENT_TIMESTAMP`,
    [req.user.id, available ? 1 : 0]);
  res.json({ available, settings: await settingsOf(req.user.id) });
});

staffBooking.patch('/progress/:kind/:id', async (req, res) => {
  const kind = z.enum(['booking', 'request']).parse(req.params.kind);
  const { stage } = z.object({ stage: z.enum(['session', 'delivered']) }).strict().parse(req.body);
  const table = kind === 'booking' ? 'bookings' : 'portfolio_requests';
  const dayColumn = kind === 'booking' ? 'day' : 'wished_date';
  const state = kind === 'booking' ? 'confirmed' : 'accepted';
  const column = stage === 'session' ? 'session_completed_at' : 'delivered_at';
  const rows = await query(`UPDATE ${table} SET ${column} = COALESCE(${column}, CURRENT_TIMESTAMP)
    WHERE id = ? AND staff_id = ? AND status = ? AND ${dayColumn} <= ?
      ${stage === 'delivered' ? 'AND session_completed_at IS NOT NULL' : ''} RETURNING id`,
    [uuid.parse(req.params.id), req.user.id, state, studioToday()]);
  if (!rows.length) throw httpError(409, 'Vérifiez la confirmation, la date et la réalisation de la séance avant cette étape.');
  audit(req, 'booking.progress', { entity: table, entityId: req.params.id, details: { stage } });
  res.json({ ok: true });
});

const settingsSchema = z.object({
  enabled: z.boolean(),
  days: z.array(z.number().int().min(0).max(6)).max(7),
  start: time,
  end: time,
  durationMin: z.number().int().min(15).max(720),
  minNoticeDays: z.number().int().min(0).max(60),
  horizonDays: z.number().int().min(1).max(365),
  autoConfirm: z.boolean(),
  sessionTypes: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
});

staffBooking.get('/', async (req, res) => {
  const today = studioToday();
  const [settings, blocked, rows, requests, signedContracts] = await Promise.all([
    settingsOf(req.user.id),
    query('SELECT day FROM booking_blocked_days WHERE staff_id = ? AND day >= ? ORDER BY day', [req.user.id, today]),
    query(`${BOOKING_SELECT} WHERE b.staff_id = ? AND (b.day >= ? OR (b.status = 'confirmed' AND b.delivery_date IS NOT NULL AND b.delivered_at IS NULL)) ORDER BY b.day, b.start_time`, [req.user.id, addDays(today, -30)]),
    // Demandes du portfolio public (visiteurs sans compte) ; vide si la migration n'est pas encore appliquée.
    query(`SELECT id, name, email, phone, session_type, location, wished_date, wished_time, message, status, reply, created_at, session_completed_at, delivered_at, photographer_viewed_at FROM portfolio_requests
           WHERE staff_id = ? AND (status = 'pending' OR created_at > CURRENT_TIMESTAMP - INTERVAL '30 days') ORDER BY created_at DESC LIMIT 50`, [req.user.id]).catch(() => []),
    // Séances dont le contrat est déjà signé : on le dit avant de reporter (le contrat reste valable).
    query("SELECT booking_id FROM contracts WHERE staff_id = ? AND status = 'signed' AND booking_id IS NOT NULL", [req.user.id]).catch(() => []),
  ]);
  const pendingBookingIds = rows
    .filter((booking) => !booking.photographer_viewed_at && ['pending', 'confirmed', 'proposed'].includes(booking.status))
    .map((booking) => booking.id);
  const visibleRequestIds = requests
    .filter((request) => !request.photographer_viewed_at)
    .map((request) => request.id);
  const markRead = [];
  if (pendingBookingIds.length) {
    markRead.push(query(
      'UPDATE bookings SET photographer_viewed_at = CURRENT_TIMESTAMP WHERE staff_id = ? AND id = ANY(?::varchar[]) AND photographer_viewed_at IS NULL',
      [req.user.id, pendingBookingIds],
    ));
  }
  if (visibleRequestIds.length) {
    markRead.push(query(
      'UPDATE portfolio_requests SET photographer_viewed_at = CURRENT_TIMESTAMP WHERE staff_id = ? AND id = ANY(?::varchar[]) AND photographer_viewed_at IS NULL',
      [req.user.id, visibleRequestIds],
    ));
  }
  await Promise.all(markRead);
  const signed = new Set(signedContracts.map((c) => c.booking_id));
  res.json({
    today, settings, blocked: blocked.map((b) => String(b.day).slice(0, 10)), bookings: rows.map(mapBooking).map((b) => ({ ...b, contractSigned: signed.has(b.id) })),
    requests: requests.map((r) => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, sessionType: r.session_type, location: r.location || '', date: r.wished_date, time: r.wished_time || '', message: r.message, status: r.status, reply: r.reply, createdAt: r.created_at, sessionCompleted: !!r.session_completed_at, delivered: !!r.delivered_at })),
  });
});

staffBooking.put('/settings', async (req, res) => {
  const s = settingsSchema.parse(req.body);
  if (minutesOf(s.end) - minutesOf(s.start) < s.durationMin) throw httpError(400, 'L’heure de fin doit laisser au moins une séance.');
  await query(
    `INSERT INTO booking_settings (staff_id, enabled, days, start_time, end_time, duration_min, min_notice_days, horizon_days, auto_confirm, session_types, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT (staff_id) DO UPDATE SET enabled = EXCLUDED.enabled, days = EXCLUDED.days, start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time,
       duration_min = EXCLUDED.duration_min, min_notice_days = EXCLUDED.min_notice_days, horizon_days = EXCLUDED.horizon_days,
       auto_confirm = EXCLUDED.auto_confirm, session_types = EXCLUDED.session_types, updated_at = EXCLUDED.updated_at`,
    [req.user.id, s.enabled ? 1 : 0, [...new Set(s.days)].sort().join(','), s.start, s.end, s.durationMin, s.minNoticeDays, s.horizonDays, s.autoConfirm ? 1 : 0, s.sessionTypes.join(',')],
  );
  res.json({ settings: await settingsOf(req.user.id) });
});

staffBooking.post('/blocked', async (req, res) => {
  const { day: d } = z.object({ day }).parse(req.body);
  await query('INSERT INTO booking_blocked_days (staff_id, day) VALUES (?, ?) ON CONFLICT DO NOTHING', [req.user.id, d]);
  res.status(201).json({ day: d });
});

staffBooking.delete('/blocked/:day', async (req, res) => {
  await query('DELETE FROM booking_blocked_days WHERE staff_id = ? AND day = ?', [req.user.id, day.parse(req.params.day)]);
  res.status(204).end();
});

// Demande du portfolio : accepter ou refuser ; le visiteur reçoit un e-mail (réponse directe au studio).
staffBooking.patch('/requests/:id', async (req, res) => {
  const { status, reply, proposedDate, proposedTime } = z.object({ status: z.enum(['accepted', 'declined', 'cancelled']), reply: z.string().trim().max(500).optional().default(''), proposedDate: day.optional(), proposedTime: time.optional() }).parse(req.body);
  const [row] = await query('SELECT * FROM portfolio_requests WHERE id = ? AND staff_id = ?', [uuid.parse(req.params.id), req.user.id]);
  if (!row) throw httpError(404, 'Demande introuvable.');
  // Annuler : seulement une demande déjà acceptée ; l'heure redevient libre tout de suite.
  if (status === 'cancelled' ? row.status !== 'accepted' : row.status !== 'pending') throw httpError(400, status === 'cancelled' ? 'Seule une demande acceptée peut être annulée.' : 'Cette demande a déjà reçu une réponse.');
  // Accepter une heure déjà prise (séance confirmée, autre demande acceptée, jour bloqué) : refusé, avec des propositions.
  if (status === 'accepted' && /^\d{4}-\d{2}-\d{2}$/.test(row.wished_date) && row.wished_time) {
    const c = await slotConflict(req.user.id, row.wished_date, row.wished_time, { excludeRequestId: row.id });
    if (c) {
      const hint = [...c.times.map((t) => `${row.wished_date} à ${t}`), ...c.dates.map((d) => `${d.day} à ${d.time}`)].slice(0, 4).join(' · ');
      throw httpError(409, `Cette heure est déjà prise. Refusez la demande en proposant un autre moment${hint ? ` (libres : ${hint})` : ''}.`);
    }
  }
  if (Boolean(proposedTime) !== Boolean(proposedDate)) throw httpError(400, 'Indiquez la date et l’heure proposées.');
  if (proposedDate && proposedDate < studioToday()) throw httpError(400, 'Choisissez une date à venir.');
  const [updated] = await query(`UPDATE portfolio_requests SET status = ?, reply = ?, proposed_date = ?, proposed_time = ?,
    photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP)
    WHERE id = ? AND status = ? RETURNING id`, [status, reply || null, status === 'declined' ? proposedDate || null : null, status === 'declined' ? proposedTime || null : null, row.id, row.status]);
  if (!updated) throw httpError(409, 'Cette demande a déjà été traitée.');
  // Acceptée : si la personne n'a pas encore de compte, on lui en crée un (mot de passe initial à changer à la première connexion).
  let password;
  if (status === 'accepted' && row.email) {
    const [known] = await query('SELECT id FROM users WHERE lower(email) = ?', [row.email.toLowerCase()]);
    if (!known) {
      const id = crypto.randomUUID();
      password = tempPassword();
      await query(
        `INSERT INTO users (id, role, created_by, name, email, phone, password_hash, must_change_password) VALUES (?, 'client', ?, ?, ?, ?, ?, 1)`,
        [id, req.user.id, row.name, row.email.toLowerCase(), row.phone || null, await hashPassword(password)],
      );
      await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [id, req.user.id]);
    } else {
      // Compte déjà existant (chez un autre photographe, ou c'est un photographe) : on le rattache à ses
      // clients sans rien créer ni toucher à son mot de passe. Sinon la personne n'apparaîtrait jamais ici.
      await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [known.id, req.user.id]);
    }
  }
  const notification = row.email ? await sendMail({
    to: row.email, userId: req.user.id, sentBy: req.user.id, kind: 'inquiry-reply',
    fromName: studioName(req.user), replyTo: req.user.email,
    ...inquiryReplyEmail({ name: row.name, email: row.email, password, studio: studioName(req.user), accepted: status === 'accepted', cancelled: status === 'cancelled', sessionType: row.session_type, date: row.wished_date, time: row.wished_time, reply, proposedDate, proposedTime, trackingUrl: row.tracking_token ? new URL(trackingLink('reservation', row.tracking_token), config.appUrl).href : null }),
  }) : null;
  audit(req, `inquiry.${status}`, { entity: 'portfolio_request', entityId: row.id });
  res.json({ ok: true, status, accountCreated: !!password, emailSent: notification?.status === 'sent', tracking: row.tracking_token ? trackingLink('reservation', row.tracking_token) : null });
});

async function loadOwn(req, id) {
  const [row] = await query(`${BOOKING_SELECT} WHERE b.id = ? AND b.staff_id = ?`, [uuid.parse(id), req.user.id]);
  if (!row) throw httpError(404, 'Rendez-vous introuvable.');
  return row;
}

// Confirmer, refuser ou annuler : le client est prévenu par e-mail.
staffBooking.patch('/bookings/:id', async (req, res) => {
  const { status: asked, reply, proposal } = z.object({
    status: z.enum(['confirmed', 'declined', 'cancelled']),
    reply: z.string().trim().max(500).optional().default(''),
    // Refus avec une autre date proposée : le client accepte ou refuse la nouvelle date.
    proposal: z.object({ day, start: time }).optional(),
  }).parse(req.body);
  const row = await loadOwn(req, req.params.id);
  if (['declined', 'cancelled'].includes(row.status)) throw httpError(400, 'Ce rendez-vous est déjà clos.');
  if (asked === 'confirmed' && row.status === 'confirmed') throw httpError(400, 'Ce rendez-vous est déjà confirmé.');
  if (proposal && asked !== 'declined') throw httpError(400, 'Une autre date ne peut être proposée qu’en refusant.');
  let status = asked;
  let moved = {};
  if (proposal) {
    if (proposal.day < studioToday()) throw httpError(400, 'Proposez une date à venir.');
    const others = await query(
      "SELECT start_time, duration_min FROM bookings WHERE staff_id = ? AND day = ? AND id <> ? AND status IN ('pending', 'confirmed', 'proposed')",
      [req.user.id, proposal.day, row.id],
    );
    const from = minutesOf(proposal.start);
    const to = from + Number(row.duration_min);
    if (others.some((o) => from < minutesOf(o.start_time) + Number(o.duration_min) && to > minutesOf(o.start_time))) throw httpError(409, 'Un autre rendez-vous occupe déjà ce créneau.');
    status = 'proposed';
    moved = { day: proposal.day, start_time: proposal.start, orig_day: String(row.day).slice(0, 10), orig_start: row.start_time };
    try {
      await query(
        `UPDATE bookings SET status = ?, reply = ?, day = ?, start_time = ?, orig_day = ?, orig_start = ?,
          photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP) WHERE id = ?`,
        [status, reply || null, proposal.day, proposal.start, moved.orig_day, moved.orig_start, row.id],
      );
    } catch (err) {
      if (err.code === '23505') throw httpError(409, 'Ce créneau est déjà pris.');
      throw err;
    }
  } else {
    await query('UPDATE bookings SET status = ?, reply = ?, photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP) WHERE id = ?', [status, reply || null, row.id]);
  }
  const booking = mapBooking({ ...row, ...moved, status, reply });
  if (row.client_id) pushLater(row.client_id, { title: { confirmed: 'Rendez-vous confirmé', declined: 'Rendez-vous non disponible', cancelled: 'Rendez-vous annulé', proposed: 'Autre date proposée' }[status], body: `${studioName(req.user)} · ${booking.day} à ${booking.start}`, url: '/client', tag: `booking-${row.id}` });
  if (row.client_email) {
    fire(sendMail({
      to: row.client_email, userId: row.client_id, sentBy: req.user.id, kind: 'booking',
      fromName: studioName(req.user), replyTo: req.user.email,
      ...bookingStatusEmail({ clientName: row.client_name, studio: studioName(req.user), booking, status, reply }),
    }));
  }
  audit(req, `booking.${status}`, { entity: 'booking', entityId: row.id });
  res.json({ booking });
});

// Date de remise des photos d'un rendez-vous (ou « photos remises ») : sert aux rappels du studio.
staffBooking.patch('/bookings/:id/delivery', async (req, res) => {
  const body = z.object({ deliveryDate: day.nullable().optional(), delivered: z.boolean().optional() }).parse(req.body);
  const row = await loadOwn(req, req.params.id);
  if (body.deliveryDate !== undefined) {
    if (body.deliveryDate && body.deliveryDate < String(row.day).slice(0, 10)) throw httpError(400, 'La remise des photos doit être après la séance.');
    await query('UPDATE bookings SET delivery_date = ?, delivery_reminded_at = NULL, photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP) WHERE id = ?', [body.deliveryDate, row.id]);
  }
  if (body.delivered !== undefined) await query(`UPDATE bookings SET delivered_at = ${body.delivered ? 'CURRENT_TIMESTAMP' : 'NULL'}, photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP) WHERE id = ?`, [row.id]);
  const [fresh] = await query(`${BOOKING_SELECT} WHERE b.id = ?`, [row.id]);
  res.json({ booking: mapBooking(fresh) });
});

// Reporter un rendez-vous : nouvelle date et nouvelle heure, même quand le contrat est déjà signé
// (le contrat reste valable, seule la date de la séance change : il affiche la nouvelle date).
staffBooking.patch('/bookings/:id/move', async (req, res) => {
  const data = z.object({ day, start: time, reply: z.string().trim().max(500).optional().default('') }).parse(req.body);
  const row = await loadOwn(req, req.params.id);
  if (['declined', 'cancelled'].includes(row.status)) throw httpError(400, 'Ce rendez-vous est clos : il ne peut plus être reporté.');
  const from = { day: String(row.day).slice(0, 10), start: row.start_time };
  if (data.day === from.day && data.start === from.start) throw httpError(400, 'C’est déjà la date de ce rendez-vous.');
  if (data.day < studioToday()) throw httpError(400, 'Choisissez une date à venir.');
  const others = await query(
    "SELECT start_time, duration_min FROM bookings WHERE staff_id = ? AND day = ? AND id <> ? AND status IN ('pending', 'confirmed', 'proposed')",
    [req.user.id, data.day, row.id],
  );
  const begin = minutesOf(data.start);
  const stop = begin + Number(row.duration_min);
  if (others.some((o) => begin < minutesOf(o.start_time) + Number(o.duration_min) && stop > minutesOf(o.start_time))) throw httpError(409, 'Un autre rendez-vous occupe déjà ce créneau.');
  // La remise des photos suit la séance (même écart de jours) ; les rappels repartent sur la nouvelle date.
  const shift = Math.round((new Date(`${data.day}T12:00:00Z`) - new Date(`${from.day}T12:00:00Z`)) / 86400000);
  const oldDelivery = row.delivery_date ? String(row.delivery_date).slice(0, 10) : null;
  const delivery = oldDelivery && !row.delivered_at ? addDays(oldDelivery, shift) : oldDelivery;
  const reply = data.reply || row.reply || null;
  try {
    await query(
      `UPDATE bookings SET day = ?, start_time = ?, orig_day = COALESCE(orig_day, ?), orig_start = COALESCE(orig_start, ?), reply = ?,
              delivery_date = ?, delivery_reminded_at = NULL, reminded_at = NULL, staff_reminders = '',
              photographer_viewed_at = COALESCE(photographer_viewed_at, CURRENT_TIMESTAMP) WHERE id = ?`,
      [data.day, data.start, from.day, from.start, reply, delivery, row.id],
    );
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'Ce créneau est déjà pris.');
    throw err;
  }
  const [signed] = await query("SELECT 1 FROM contracts WHERE booking_id = ? AND status = 'signed'", [row.id]).catch(() => []);
  const [fresh] = await query(`${BOOKING_SELECT} WHERE b.id = ?`, [row.id]);
  const booking = mapBooking(fresh);
  if (row.client_id) pushLater(row.client_id, { title: 'Rendez-vous reporté', body: `${studioName(req.user)} · ${booking.day} à ${booking.start}`, url: '/client', tag: `booking-${row.id}` });
  if (row.client_email) {
    fire(sendMail({
      to: row.client_email, userId: row.client_id, sentBy: req.user.id, kind: 'booking',
      fromName: studioName(req.user), replyTo: req.user.email,
      ...bookingStatusEmail({ clientName: row.client_name, studio: studioName(req.user), booking, status: 'moved', reply: data.reply, from, contractSigned: !!signed }),
    }));
  }
  audit(req, 'booking.moved', { entity: 'booking', entityId: row.id, details: { from: `${from.day} ${from.start}`, to: `${data.day} ${data.start}` } });
  res.json({ booking, from, contractSigned: !!signed, deliveryMoved: !!(delivery && delivery !== oldDelivery) });
});

// Le photographe ajoute lui-même un rendez-vous (appel, WhatsApp…) : confirmé tout de suite.
staffBooking.post('/bookings', async (req, res) => {
  const data = z.object({
    clientId: uuid.optional(), day, start: time, durationMin: z.number().int().min(15).max(720).optional(),
    sessionType: z.string().trim().max(80).optional().default(''), note: z.string().trim().max(500).optional().default(''),
    deliveryDate: day.optional(),
    location: z.string().trim().max(120).optional().default(''), // lieu du rendez-vous : obligatoire sauf portrait / shoot studio
    // Personne sans compte : nom et téléphone suffisent (l'e-mail est facultatif).
    guest: z.object({
      name: z.string().trim().min(2, 'Entrez le nom de la personne.').max(80),
      phone: z.string().trim().max(40).optional().default(''),
      email: z.union([z.literal(''), z.string().trim().toLowerCase().email('E-mail invalide.').max(190)]).optional().default(''),
    }).optional(),
  }).parse(req.body);
  if (!data.clientId && !data.guest) throw httpError(400, 'Choisissez un client ou entrez le nom de la personne.');
  if (data.deliveryDate && data.deliveryDate < data.day) throw httpError(400, 'La remise des photos doit être après la séance.');
  if (!data.location && needsPlace(data.sessionType)) throw httpError(400, 'Indiquez le lieu du rendez-vous (ex. « Au studio »).');
  let client = null;
  if (data.clientId) {
    const [as, ap] = accountScope(req);
    const [cs, cp] = clientScope(req);
    [client] = await query(`SELECT u.* FROM users u WHERE u.id = ? AND ${cs} AND ${as}`, [data.clientId, ...cp, ...ap]);
    if (!client) throw httpError(404, 'Client introuvable.');
  }
  const settings = await settingsOf(req.user.id);
  const id = crypto.randomUUID();
  try {
    await query(
      `INSERT INTO bookings (id, staff_id, client_id, guest_name, guest_phone, guest_email, day, start_time, duration_min, session_type, note, delivery_date, location, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')`,
      [id, req.user.id, client?.id || null, client ? null : data.guest.name, client ? null : data.guest.phone || null, client ? null : data.guest.email || null, data.day, data.start, data.durationMin || settings.durationMin, data.sessionType, data.note || null, data.deliveryDate || null, data.location || null],
    );
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'Ce créneau est déjà pris.');
    throw err;
  }
  const [row] = await query(`${BOOKING_SELECT} WHERE b.id = ?`, [id]);
  audit(req, 'booking.create', { entity: 'booking', entityId: id });
  res.status(201).json({ booking: mapBooking(row) });
});

// ====================================================================================================
//  Client : choisir un jour et une heure chez l'un de ses photographes (monté dans le routeur client)
// ====================================================================================================
export function clientBooking({ photographersOf }) {
  const router = Router();

  const availableStaff = async (clientId) => {
    const staff = await photographersOf(clientId);
    if (!staff.length) return staff;
    const allowed = await query(`SELECT u.id FROM users u WHERE u.id = ANY(?::varchar[])
      AND (u.role = 'owner' OR ${subscriptionAllows('u.id', true)})`, [staff.map(person => person.id)]);
    const ids = new Set(allowed.map(person => person.id));
    return staff.filter(person => ids.has(person.id));
  };

  const myStaff = async (req, staffId) => {
    const list = await availableStaff(req.user.id);
    const s = list.find((x) => x.id === uuid.parse(staffId));
    if (!s) throw httpError(404, 'Photographe introuvable.');
    return s;
  };

  // Photographes chez qui l'on peut réserver + mes rendez-vous.
  router.get('/', async (req, res) => {
    const staff = await availableStaff(req.user.id);
    const settings = staff.length
      ? await query(`SELECT * FROM booking_settings WHERE staff_id IN (${staff.map(() => '?').join(', ')})`, staff.map((s) => s.id))
      : [];
    const bySid = Object.fromEntries(settings.map((s) => [s.staff_id, mapSettings(s)]));
    const mine = await query(`${BOOKING_SELECT} WHERE b.client_id = ? AND b.day >= ? ORDER BY b.day, b.start_time`, [req.user.id, addDays(studioToday(), -30)]);
    res.json({
      today: studioToday(),
      photographers: staff.map((s) => ({
        id: s.id, name: studioName(s), avatar: s.avatar_key ? `/media/avatar/${s.id}` : null,
        open: !!bySid[s.id]?.enabled, sessionTypes: bySid[s.id]?.sessionTypes || [], durationMin: bySid[s.id]?.durationMin || null,
        autoConfirm: !!bySid[s.id]?.autoConfirm, horizonDays: bySid[s.id]?.horizonDays || null,
      })),
      bookings: mine.map(mapBooking),
    });
  });

  // Jours libres d'un mois chez un photographe : { days: { '2026-11-03': ['09:00', '11:00'] } }.
  router.get('/:staffId/month', async (req, res) => {
    await myStaff(req, req.params.staffId);
    const { days, settings } = await monthSlots(req.params.staffId, month.parse(req.query.month));
    res.json({ days, durationMin: settings.durationMin, today: studioToday() });
  });

  router.post('/', async (req, res) => {
    const data = z.object({
      staffId: uuid, day, start: time,
      sessionType: z.string().trim().max(80).optional().default(''), note: z.string().trim().max(500).optional().default(''),
    }).parse(req.body);
    const staff = await myStaff(req, data.staffId);
    const settings = await settingsOf(staff.id);
    const [blocked] = await query('SELECT 1 FROM booking_blocked_days WHERE staff_id = ? AND day = ?', [staff.id, data.day]);
    const taken = await query("SELECT start_time, duration_min FROM bookings WHERE staff_id = ? AND day = ? AND status IN ('pending', 'confirmed', 'proposed')", [staff.id, data.day]);
    if (!slotsForDay(settings, data.day, { blocked: !!blocked, taken }).includes(data.start)) throw httpError(409, 'Ce créneau n’est plus disponible. Choisissez-en un autre.');
    if (settings.sessionTypes.length && data.sessionType && !settings.sessionTypes.includes(data.sessionType)) throw httpError(400, 'Type de séance invalide.');
    const contact = await bookingContact(staff, { date: data.day, time: data.start, name: req.user.name, sessionType: data.sessionType });
    const id = crypto.randomUUID();
    const status = settings.autoConfirm ? 'confirmed' : 'pending';
    try {
      await query(
        'INSERT INTO bookings (id, staff_id, client_id, day, start_time, duration_min, session_type, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, staff.id, req.user.id, data.day, data.start, settings.durationMin, data.sessionType, data.note || null, status],
      );
    } catch (err) {
      if (err.code === '23505') throw httpError(409, 'Ce créneau vient d’être pris. Choisissez-en un autre.');
      throw err;
    }
    const [row] = await query(`${BOOKING_SELECT} WHERE b.id = ?`, [id]);
    const booking = mapBooking(row);
    pushLater(staff.id, { title: settings.autoConfirm ? 'Nouveau rendez-vous' : 'Demande de rendez-vous', body: `${req.user.name} · ${booking.day} à ${booking.start}`, url: '/Kentralabsadmin', tag: `booking-${id}` });
    if (staff.email) {
      fire(sendMail({
        to: staff.email, userId: staff.id, sentBy: req.user.id, kind: 'booking', replyTo: req.user.email,
        ...bookingRequestEmail({ staffName: staff.name, clientName: req.user.name, booking, auto: settings.autoConfirm }),
      }));
    }
    audit(req, 'booking.request', { entity: 'booking', entityId: id });
    res.status(201).json({ booking, contact });
  });

  // Le client répond à une autre date proposée : accepter (confirmé) ou refuser (annulé).
  router.post('/:id/respond', async (req, res) => {
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    const [row] = await query(`${BOOKING_SELECT} WHERE b.id = ? AND b.client_id = ?`, [uuid.parse(req.params.id), req.user.id]);
    if (!row) throw httpError(404, 'Rendez-vous introuvable.');
    if (row.status !== 'proposed') throw httpError(400, 'Aucune nouvelle date à confirmer pour ce rendez-vous.');
    const status = accept ? 'confirmed' : 'cancelled';
    await query('UPDATE bookings SET status = ? WHERE id = ?', [status, row.id]);
    const [staff] = await query('SELECT id, name, email FROM users WHERE id = ?', [row.staff_id]);
    const booking = mapBooking({ ...row, status });
    pushLater(row.staff_id, { title: accept ? 'Nouvelle date acceptée' : 'Nouvelle date refusée', body: `${req.user.name} · ${booking.day} à ${booking.start}`, url: '/Kentralabsadmin', tag: `booking-${row.id}` });
    if (staff?.email) {
      fire(sendMail({
        to: staff.email, userId: staff.id, sentBy: req.user.id, kind: 'booking', replyTo: req.user.email,
        ...(accept
          ? bookingRequestEmail({ staffName: staff.name, clientName: req.user.name, booking, auto: true })
          : bookingStatusEmail({ clientName: staff.name, studio: req.user.name, booking, status: 'cancelled' })),
      }));
    }
    audit(req, accept ? 'booking.proposal_accept' : 'booking.proposal_decline', { entity: 'booking', entityId: row.id });
    res.json({ booking });
  });

  // Le client annule sa demande ou son rendez-vous (le photographe est prévenu).
  router.delete('/:id', async (req, res) => {
    const [row] = await query(`${BOOKING_SELECT} WHERE b.id = ? AND b.client_id = ?`, [uuid.parse(req.params.id), req.user.id]);
    if (!row) throw httpError(404, 'Rendez-vous introuvable.');
    if (['declined', 'cancelled'].includes(row.status)) throw httpError(400, 'Ce rendez-vous est déjà clos.');
    await query("UPDATE bookings SET status = 'cancelled' WHERE id = ?", [row.id]);
    const [staff] = await query('SELECT id, name, email FROM users WHERE id = ?', [row.staff_id]);
    pushLater(row.staff_id, { title: 'Rendez-vous annulé', body: `${req.user.name} · ${String(row.day).slice(0, 10)} à ${row.start_time}`, url: '/Kentralabsadmin', tag: `booking-${row.id}` });
    if (staff?.email) {
      const booking = mapBooking({ ...row, status: 'cancelled' });
      fire(sendMail({
        to: staff.email, userId: staff.id, sentBy: req.user.id, kind: 'booking', replyTo: req.user.email,
        ...bookingStatusEmail({ clientName: staff.name, studio: req.user.name, booking, status: 'cancelled' }),
      }));
    }
    audit(req, 'booking.client_cancel', { entity: 'booking', entityId: row.id });
    res.status(204).end();
  });

  return router;
}

export { hhmm };
