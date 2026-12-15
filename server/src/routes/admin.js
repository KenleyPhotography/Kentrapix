import { CONTRACT_SELECT, mapContract } from '../lib/contracts.js';
import { verifyBackup } from '../lib/backup.js';
import { sendAccountActivation } from '../lib/activation.js';
import { requireRecentAuth } from '../middleware/recent-auth.js';
import { publicServices, bookingStaff, publicPhotographers } from '../lib/public-services.js';
import { adminPartners } from './partners.js';
import { adminCarousel } from './carousel.js';
import { adminFeedback } from './portfolio-feedback.js';
import { professionSchema } from '../lib/professions.js';
import { adminEditorial } from './editorial.js';
import { staffCommunity } from './community.js';
import { staffRawShares } from './raw-shares.js';
import { subscriptionAllows } from '../lib/public-tracking.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { query, transaction, toIso } from '../db.js';
import { httpError } from '../lib/errors.js';
import {
  upload, uploadAudio, readFile, storePhoto, storeCover, storeMusic, removeKeys, removeWatermarks, isRemote, prepareDirectUpload, confirmDirectUpload,
  storedName,
} from '../lib/storage.js';
import {
  uuid, mapClient, mapEvent, mapPhoto, mapDownload, mapComment, getPermissions, PERMISSION_KEYS, EVENT_COLUMNS,
  PHOTO_COLUMNS, COMMENT_SELECT, avatarUrl,
} from '../lib/data.js';
import { audit } from '../lib/audit.js';
import { pushLater } from '../lib/push.js';
import { sendMail, mailConfigured, fromLine, LOGO_CID } from '../lib/mailer.js';
import {
  welcomeEmail, galleryReadyEmail, passwordResetEmail, adminInviteEmail, messageEmail, expiryEmail, announcementEmail,
  clientLinkedEmail,
} from '../lib/emails.js';
import { kickAnnouncements } from '../lib/announcements.js';
import { requireStaff, requireOwner, STAFF_ROLES, requireStudio } from '../middleware/auth.js';
import { freshCode } from '../lib/accessCode.js';
import { scanOrphans, cleanOrphans } from '../lib/cleanup.js';
import {
  isPlatformOwner, listBackups, createBackup, pruneBackups, openBackup, deleteBackup, restoreBackup, mirrorConfig, mirrorFiles,
} from '../lib/backup.js';
import { normalizeNumbers } from '../lib/unlock.js';
const LOCK_LEVELS = [2.5, 6, 12];                                                         
import { isOwner, accountScope, clientScope, eventScope } from '../lib/scope.js';
import { billingRouter } from './billing.js';
import { staffContracts, staffWebContracts } from './contracts.js';
import { staffReviews } from './reviews.js';
import { staffTodo } from './todo.js';
import { staffBooking } from './booking.js';
import { staffPortfolio } from './portfolio.js';
import { visitStats } from '../lib/visits.js';
import { maintenanceState, setMaintenance, DEFAULT_TITLE, DEFAULT_MESSAGE } from '../lib/maintenance.js';
import { staffOrders } from './orders.js';
import { config } from '../config.js';
import { passwordRule } from './auth.js';
import { hashPassword } from '../lib/passwords.js';
import { clientBootstrap } from './client.js';
import { staffNotifications } from '../lib/notifications.js';
import {
  SHARE_SELECT, mapShare, shareCreateSchema, shareUpdateSchema, createShare, updateShare, FAMILY_COMMENT_SELECT, mapFamilyComment, byDate,
} from '../lib/shares.js';


const router = Router();
router.use(requireStudio);
router.use(async (req, _res, next) => {
  if (req.user.role !== 'admin') return next();
  const [access] = await query(`SELECT ${subscriptionAllows('u.id')} AS portfolio, ${subscriptionAllows('u.id', true)} AS studio,
    u.subscription_exempt, u.subscription_suspended,
    s.plan, s.period, s.expires_at,
    CEIL(EXTRACT(EPOCH FROM (s.expires_at - CURRENT_TIMESTAMP)) / 86400)::int AS days_left,
    (SELECT COUNT(*) FROM photographer_subscriptions pending WHERE pending.email = lower(u.email) AND pending.activated_at IS NULL) AS pending_payments
    FROM users u LEFT JOIN LATERAL (SELECT plan, period, expires_at FROM photographer_subscriptions
      WHERE staff_id = u.id AND activated_at IS NOT NULL ORDER BY activated_at DESC, id DESC LIMIT 1) s ON TRUE WHERE u.id = ?`, [req.user.id]);
  req.subscriptionAccess = access;
  if (access?.expires_at) access.expires_at = toIso(access.expires_at);
  if (req.path === '/bootstrap') return next();
  if (/^\/community(?:\/|$)/.test(req.path) && access?.portfolio) return next();
  const portfolio = /^\/(?:portfolio|portfolio-feedback|reviews)(?:\/|$)/.test(req.path);
  if (portfolio && req.method === 'GET') return next();
  if (!access?.[portfolio ? 'portfolio' : 'studio']) throw httpError(403,
    access?.subscription_suspended ? 'Votre abonnement est suspendu. Contactez le propriétaire.' : 'Un abonnement actif est nécessaire. Payez ou renouvelez sur la page Tarifs.');
  next();
});

router.use(billingRouter);
router.use('/booking', staffBooking);
router.use('/community', staffCommunity);
router.use('/raw-shares', staffRawShares);
router.use((req, res, next) => {
  const sensitive = /^(?:\/backups(?:\/restore)?$|\/booking-operations\/payment$|\/subscriptions\/[^/]+\/(?:activate|access)$|\/subscriptions\/access\/|\/settings\/email|\/team(?:\/|$))/.test(req.path);
  if (req.user.role === 'owner' && sensitive && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return requireRecentAuth(req, res, next);
  next();
});
router.use('/portfolio', staffPortfolio);

router.get('/visits', requireOwner, async (req, res) => { res.set('Cache-Control', 'no-store').json(await visitStats()); });
router.use('/contracts', staffContracts);

router.use('/websites', requireOwner, staffWebContracts);
router.use('/reviews', staffReviews);
router.use('/portfolio-feedback', adminFeedback);
router.use('/todo', staffTodo);
router.use('/orders', staffOrders);

const flag = z.enum(['0', '1']).transform((v) => v === '1');
const text = (max, message) => z.string().trim().min(1, message).max(max);
const optionalText = (max) => z.string().trim().max(max).optional().transform((v) => v || null);
const sendFlag = z.boolean().optional().default(true);


const keep = (data, row, key, column = key) => (data[key] !== undefined ? data[key] : row[column] ?? null);


const ownCover = (key) => (key?.startsWith('covers/') ? key : null);






export const senderOf = (user) => ({ fromName: user.sender_name || user.name, replyTo: user.email });
const studioName = (req) => req.user.sender_name || req.user.name;


const mailTo = (req, account, template, extra = {}) =>
  sendMail({ to: account.email, userId: account.id, sentBy: req.user.id, ...senderOf(req.user), ...template, ...extra });








const asClient = (req, u, linked) => ({
  ...mapClient(u),
  mine: u.role === 'client' && (!u.created_by || u.created_by === req.user.id),
  linked: linked instanceof Set ? linked.has(u.id) : !!linked,
});


const isLinked = async (req, clientId) =>
  (await query('SELECT 1 FROM client_photographers WHERE client_id = ? AND staff_id = ?', [clientId, req.user.id])).length > 0;


router.get('/bootstrap', async (req, res) => {
  const [as, ap] = accountScope(req);
  const [cs, cpar] = clientScope(req);
  const [es, ep] = eventScope(req);
  const [people, events, photos, downloads, activity, [storage], permissions, selections, maintenance, platformOwner, links] = await Promise.all([
    query(`SELECT * FROM users u WHERE ${as} ORDER BY name`, ap),
    query(`SELECT ${EVENT_COLUMNS} FROM events e WHERE ${es} ORDER BY e.event_date DESC, e.created_at DESC`, ep),
    query(
      `SELECT ${PHOTO_COLUMNS} FROM photos p JOIN events e ON e.id = p.event_id WHERE ${es}
       ORDER BY e.event_date DESC, e.created_at DESC, p.position, p.created_at`, ep,
    ),
    query(
      `SELECT d.*, u.name AS client_name FROM downloads d JOIN users u ON u.id = d.user_id
       WHERE ${as} ORDER BY d.created_at DESC LIMIT 100`, ap,
    ),
    query(
      `SELECT u.id, u.name, u.avatar_key,
         (SELECT COUNT(*) FROM favorites f WHERE f.user_id = u.id) AS favorites,
         (SELECT COALESCE(SUM(d.photo_count), 0) FROM downloads d WHERE d.user_id = u.id) AS downloads,
         u.last_login_at
       FROM users u WHERE ${cs} AND ${as} ORDER BY u.name`, [...cpar, ...ap],
    ),
    query(`SELECT COALESCE(SUM(p.size_bytes), 0) AS originals, COALESCE(SUM(p.preview_bytes), 0) AS previews
       FROM photos p JOIN events e ON e.id = p.event_id WHERE ${es}`, ep),
    getPermissions(),
    query(
      `SELECT s.event_id, s.user_id, s.photo_count, s.submitted_at, u.name
       FROM event_selections s JOIN users u ON u.id = s.user_id JOIN events e ON e.id = s.event_id
       WHERE s.submitted_at IS NOT NULL AND ${es} ORDER BY s.submitted_at DESC`, ep,
    ),
    maintenanceState(),
    isPlatformOwner(req.user),
    query('SELECT client_id FROM client_photographers WHERE staff_id = ?', [req.user.id]),
  ]);


  const linked = new Set(links.map((l) => l.client_id));
  const accounts = people.map((u) => asClient(req, u, linked));
  res.json({
    accounts,                                                         
    clients: accounts.filter((a) => (a.role === 'client' || a.linked) && a.id !== req.user.id),

    team: isOwner(req) ? accounts.filter((a) => STAFF_ROLES.includes(a.role)) : [],
    events: events.map(mapEvent),
    photos: photos.map(mapPhoto),
    downloads: downloads.map(mapDownload),
    favorites: [],
    activity: activity.map((a) => ({
      id: a.id, name: a.name, avatar: avatarUrl(a), favorites: Number(a.favorites), downloads: Number(a.downloads), lastLoginAt: toIso(a.last_login_at),
    })),
    stats: { storageBytes: Number(storage.originals) + Number(storage.previews) },
    permissions,

    maintenance,
    platformOwner,
    subscriptionAccess: req.subscriptionAccess || { portfolio: true, studio: true },

    upload: { direct: isRemote, maxMb: config.maxUploadMb, previewWidth: config.previewWidth },
    mail: { configured: mailConfigured(), from: fromLine(studioName(req)) },
    selections: selections.map((s) => ({
      eventId: s.event_id, userId: s.user_id, name: s.name, count: s.photo_count, submittedAt: toIso(s.submitted_at),
    })),
    notifications: await staffNotifications({ scope: [es, ep], owner: isOwner(req), userId: req.user.id, events, selections }),
  });
});


const accountSchema = z.object({
  name: text(120, 'Le nom est obligatoire.'),
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190),
  phone: optionalText(40),

  whatsapp: optionalText(40),
});

async function findAccount(req, id, roles) {
  const [as, ap] = accountScope(req);
  const [user] = await query(`SELECT * FROM users u WHERE u.id = ? AND ${as}`, [uuid.parse(id), ...ap]);
  if (!user || (roles && !roles.includes(user.role))) throw httpError(404, 'Compte introuvable.');
  return user;
}
const findClient = (req, id) => findAccount(req, id, ['client']);

async function findOwnClient(req, id) {
  const client = await findClient(req, id);
  if (client.created_by && client.created_by !== req.user.id) {
    throw httpError(403, 'Ce client est aussi suivi par un autre photographe : seul son photographe principal peut modifier son compte.');
  }
  return client;
}



const queueMail = (promise) => {
  Promise.resolve(promise).catch((err) => console.error('E-mail :', err.message));
  return { status: 'queued', error: null };
};

async function createAccount(req, role, data) {
  const id = crypto.randomUUID();
  const hash = await hashPassword(data.password);

  await query(
    `INSERT INTO users (id, role, created_by, name, email, phone, whatsapp, password_hash, must_change_password, access_code, access_granted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1)`,
    [id, role, req.user.id, data.name, data.email, data.phone ?? null, data.whatsapp ?? null, hash, role === 'admin' ? await freshCode() : null],
  );
  return findAccount(req, id);
}

async function setTemporaryPassword(account, password) {
  const hash = await hashPassword(password);
  await query(
    'UPDATE users SET password_hash = ?, must_change_password = 1, token_version = token_version + 1 WHERE id = ?',
    [hash, account.id],
  );
}





router.post('/clients', async (req, res) => {
  const data = accountSchema.extend({ password: passwordRule, sendEmail: sendFlag }).parse(req.body);
  const [exists] = await query('SELECT id, name, email, created_by FROM users WHERE email = ?', [data.email]);
  if (exists) {
    if (exists.created_by === req.user.id || await isLinked(req, exists.id)) {
      throw httpError(409, `${exists.name} (${exists.email}) est déjà dans vos clients.`);
    }
    const err = httpError(409, `${exists.name} a déjà un compte avec cette adresse. Ajoutez-le à vos clients : il garde son mot de passe et vous le verrez ici.`);
    err.existing = { id: exists.id, name: exists.name, email: exists.email };
    throw err;
  }
  const client = await createAccount(req, 'client', data);
  audit(req, 'client.create', { entity: 'user', entityId: client.id, details: { email: data.email } });

  const email = data.sendEmail
    ? await mailTo(req, client, welcomeEmail({ ...client, password: data.password, studio: studioName(req) }), { kind: 'welcome' })
    : null;
  res.status(201).json({ client: asClient(req, client, false), email });
});




const linkSchema = z.object({
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190),
  sendEmail: sendFlag,
});



const linkLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => `${req.user?.id || 'anon'}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop d’adresses essayées. Réessayez dans une heure.' },
});



const lookupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `${req.user?.id || 'anon'}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop d’adresses essayées. Réessayez dans une heure.' },
});

router.get('/clients/lookup', lookupLimiter, async (req, res) => {
  const email = z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190).parse(req.query.email);
  const [account] = await query('SELECT id, name, email, role, active, created_by FROM users WHERE email = ?', [email]);
  res.set('Cache-Control', 'no-store');

  if (!account || account.id === req.user.id) return res.json({ found: false });
  res.json({
    found: true,
    name: account.name,
    email: account.email,
    role: account.role,
    active: !!account.active,
    linked: account.created_by === req.user.id || await isLinked(req, account.id),
  });
});

router.post('/clients/link', linkLimiter, async (req, res) => {
  const { email, sendEmail } = linkSchema.parse(req.body);
  const [account] = await query('SELECT * FROM users WHERE email = ?', [email]);
  if (!account) throw httpError(404, 'Aucun compte avec cette adresse. Utilisez « Nouveau client » pour lui en créer un.');
  if (account.id === req.user.id) throw httpError(400, 'C’est votre propre compte.');
  if (!account.active) throw httpError(400, `Le compte de ${account.name} est en pause : son photographe principal doit le réactiver.`);
  const added = await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [account.id, req.user.id]);
  if (!added.affectedRows) throw httpError(409, `${account.name} est déjà dans vos clients.`);

  if (account.role === 'client' && !account.access_granted) {
    await query('UPDATE users SET access_granted = 1, created_by = COALESCE(created_by, ?) WHERE id = ?', [req.user.id, account.id]);
  }
  audit(req, 'client.link', { entity: 'user', entityId: account.id, details: { email } });
  pushLater(account.id, { title: 'Nouveau photographe', body: `${studioName(req)} vous a ajouté à ses clients.`, url: '/client', tag: `photographer-${req.user.id}` });
  const mail = sendEmail
    ? await mailTo(req, account, clientLinkedEmail({ name: account.name, studio: studioName(req) }), { kind: 'message' })
    : null;
  const fresh = await findAccount(req, account.id);
  res.status(201).json({ client: asClient(req, fresh, true), email: mail });
});



router.delete('/clients/:id/link', async (req, res) => {
  const account = await findAccount(req, req.params.id);
  if (account.id === req.user.id) throw httpError(400, 'C’est votre propre compte.');
  const mine = await query('SELECT COUNT(*) AS n FROM events WHERE client_id = ? AND created_by = ?', [account.id, req.user.id]);
  const n = Number(mine[0].n);
  if (n) throw httpError(400, `Vous avez encore ${n > 1 ? `${n} galeries` : 'une galerie'} pour ${account.name}. Supprimez-${n > 1 ? 'les' : 'la'} d’abord, ou utilisez « Supprimer le client ».`);
  const others = await query('SELECT staff_id FROM client_photographers WHERE client_id = ? AND staff_id <> ?', [account.id, req.user.id]);
  const primary = account.role === 'client' && account.created_by === req.user.id;

  if (primary && !others.length) throw httpError(400, `Vous êtes le seul photographe de ${account.name} : utilisez « Supprimer le client ».`);
  const removed = await query('DELETE FROM client_photographers WHERE client_id = ? AND staff_id = ?', [account.id, req.user.id]);
  if (primary) {

    await query('UPDATE users SET created_by = ? WHERE id = ?', [others[0].staff_id, account.id]);
  } else if (!removed.affectedRows) {
    throw httpError(404, `${account.name} n’est pas dans vos clients.`);
  }
  audit(req, 'client.unlink', { entity: 'user', entityId: account.id });
  res.json({ removed: true, name: account.name });
});

router.patch('/clients/:id', async (req, res) => {
  const client = await findOwnClient(req, req.params.id);
  const data = accountSchema.extend({ active: z.boolean() }).partial().parse(req.body);
  const active = keep(data, client, 'active');

  const revoke = !active && client.active ? 1 : 0;
  await query(
    'UPDATE users SET name = ?, email = ?, phone = ?, whatsapp = ?, active = ?, token_version = token_version + ? WHERE id = ?',
    [keep(data, client, 'name'), keep(data, client, 'email'), keep(data, client, 'phone'), keep(data, client, 'whatsapp'), active ? 1 : 0, revoke, client.id],
  );
  audit(req, data.active === undefined ? 'client.update' : active ? 'client.activate' : 'client.deactivate', { entity: 'user', entityId: client.id });
  res.json({ client: asClient(req, await findClient(req, client.id), await isLinked(req, client.id)) });
});




router.delete('/clients/:id', async (req, res) => {
  const client = await findOwnClient(req, req.params.id);
  const { galleries } = z.object({ galleries: z.enum(['delete', 'keep']) }).parse(req.body ?? {});

  const others = await query('SELECT staff_id FROM client_photographers WHERE client_id = ? AND staff_id <> ?', [client.id, req.user.id]);

  for (const s of await query('SELECT e.id, (SELECT ec.client_id FROM event_clients ec WHERE ec.event_id = e.id AND ec.client_id <> e.client_id LIMIT 1) AS other FROM events e WHERE e.client_id = ?', [client.id])) {
    if (!s.other) continue;
    await query('UPDATE events SET client_id = ? WHERE id = ?', [s.other, s.id]);
    await query('DELETE FROM event_clients WHERE event_id = ? AND client_id = ?', [s.id, s.other]);
  }
  const events = others.length
    ? await query('SELECT id, cover_key, music_key FROM events WHERE client_id = ? AND created_by = ?', [client.id, req.user.id])
    : await query('SELECT id, cover_key, music_key FROM events WHERE client_id = ?', [client.id]);
  if (galleries === 'delete') {
    for (const e of events) {
      await deletePhotos(await query('SELECT * FROM photos WHERE event_id = ?', [e.id]), { background: true });
      await query('DELETE FROM events WHERE id = ?', [e.id]);
      await removeKeys([ownCover(e.cover_key), e.music_key]);
    }
  } else if (events.length) {
    const ids = events.map((e) => e.id);
    await query(`UPDATE events SET client_id = ?, published = 0 WHERE id IN (${inList(ids)})`, [req.user.id, ...ids]);
  }
  if (others.length) {
    await query('DELETE FROM client_photographers WHERE client_id = ? AND staff_id = ?', [client.id, req.user.id]);
    await query('UPDATE users SET created_by = ? WHERE id = ?', [others[0].staff_id, client.id]);
  } else {
    await query('DELETE FROM users WHERE id = ?', [client.id]);
    await removeKeys([client.avatar_key]);
  }
  audit(req, 'client.delete', { entity: 'user', entityId: client.id, details: { email: client.email, galleries, count: events.length } });
  res.json({ deleted: true, galleries, count: events.length });
});

router.post('/clients/:id/password', async (req, res) => {
  const client = await findOwnClient(req, req.params.id);
  const { password, sendEmail } = z.object({ password: passwordRule, sendEmail: sendFlag }).parse(req.body);
  await setTemporaryPassword(client, password);
  audit(req, 'client.password_reset', { entity: 'user', entityId: client.id });
  const email = sendEmail ? await mailTo(req, client, passwordResetEmail({ ...client, password, studio: studioName(req) }), { kind: 'password_reset' }) : null;
  res.json({ email });
});


router.post('/accounts/:id/message', async (req, res) => {
  const account = await findAccount(req, req.params.id);
  const { subject, message } = z
    .object({ subject: text(150, 'L’objet est obligatoire.'), message: text(5000, 'Le message est vide.') })
    .parse(req.body);
  const email = await mailTo(req, account, messageEmail({ name: account.name, subject, message, studio: studioName(req) }), { kind: 'message' });
  audit(req, 'email.message', { entity: 'user', entityId: account.id, details: { subject, status: email.status } });
  res.json({ email });
});


router.get('/clients/:id/preview', async (req, res) => {
  const account = await findAccount(req, req.params.id);
  const [{ hidden }] = await query(
    'SELECT COUNT(*) AS hidden FROM events WHERE client_id = ? AND (published = 0 OR archived = 1)',
    [account.id],
  );

  const boot = await clientBootstrap(account.id, req.user.id);
  const contracts = await query(`${CONTRACT_SELECT} WHERE c.staff_id = ? AND (c.client_id = ? OR (c.client_id IS NULL AND LOWER(TRIM(c.guest_email)) = LOWER(TRIM(?)))) AND c.status <> 'cancelled' ORDER BY c.created_at DESC`, [req.user.id, account.id, account.email || '']);
  boot.contracts = contracts.map(c => ({ ...mapContract(c), studio: req.user.senderName || req.user.name }));

  const wm = (u) => (u ? `${u}${u.includes('?') ? '&' : '?'}wm=1` : u);
  const sel = new Set(boot.events.filter((e) => e.selectionMode).map((e) => e.id));
  boot.events = boot.events.map((e) => (sel.has(e.id) ? { ...e, cover: wm(e.cover) } : e));
  boot.photos = boot.photos.map((p) => (sel.has(p.eventId) ? { ...p, preview: wm(p.preview), thumb: wm(p.thumb) } : p));
  res.json({ client: mapClient(account), hiddenEvents: Number(hidden), ...boot });
});



router.post('/team', requireOwner, async (req, res) => {
  const data = accountSchema.extend({ password: passwordRule, sendEmail: sendFlag, publish: z.boolean().optional() }).parse(req.body);
  if (data.publish && !(await isPlatformOwner(req.user))) throw httpError(403, 'Seul le propriétaire principal peut publier un photographe.');
  const admin = await createAccount(req, 'admin', data);
  if (data.publish) await query(`UPDATE site_public_services SET team_staff = team_staff || jsonb_build_array(?::varchar)
    WHERE id = 1 AND NOT team_staff @> jsonb_build_array(?::varchar)`, [admin.id, admin.id]);
  audit(req, 'team.create', { entity: 'user', entityId: admin.id, details: { email: data.email } });
  const email = data.sendEmail ? queueMail(mailTo(req, admin, adminInviteEmail({ ...admin, password: data.password }), { kind: 'admin_invite' })) : null;
  res.status(201).json({ account: mapClient(admin), email });
});



router.patch('/team/:id', requireOwner, async (req, res) => {
  const account = await findAccount(req, req.params.id);
  const data = z
    .object({ role: z.enum(['owner', 'admin', 'client']).optional(), active: z.boolean().optional(), sendEmail: sendFlag })
    .parse(req.body);
  const role = data.role ?? account.role;
  if (account.id === req.user.id) throw httpError(403, 'Vous ne pouvez pas modifier votre propre compte ici.');
  if (account.role === 'owner' && role !== 'admin') throw httpError(400, 'Un propriétaire ne peut redevenir qu’admin.');
  if (role === 'owner' && account.role !== 'admin' && account.role !== 'owner') throw httpError(400, 'Nommez d’abord cette personne admin, puis propriétaire.');
  const active = data.active ?? !!account.active;

  const revoke = role !== account.role || (!active && account.active) ? 1 : 0;
  if (role === 'client' && account.access_code) await query('UPDATE users SET access_code = NULL WHERE id = ?', [account.id]);
  await query('UPDATE users SET role = ?, active = ?, token_version = token_version + ? WHERE id = ?', [
    role, active ? 1 : 0, revoke, account.id,
  ]);
  const promoted = account.role === 'client' && role === 'admin';
  if (promoted && !account.access_code) await query('UPDATE users SET access_code = ? WHERE id = ?', [await freshCode(), account.id]);
  audit(req, role === 'owner' && account.role !== 'owner' ? 'team.make_owner' : account.role === 'owner' && role !== 'owner' ? 'team.remove_owner' : promoted ? 'team.promote' : role !== account.role ? 'team.demote' : active ? 'team.activate' : 'team.deactivate', {
    entity: 'user', entityId: account.id,
  });
  const email = promoted && data.sendEmail ? await mailTo(req, account, adminInviteEmail({ ...account }), { kind: 'admin_invite' }) : null;
  res.json({ account: mapClient(await findAccount(req, account.id)), email });
});


router.post('/team/:id/studio-reset', requireOwner, async (req, res) => {
  const account = await findAccount(req, req.params.id, ['admin']);
  await query('UPDATE users SET studio_password_hash = NULL WHERE id = ?', [account.id]);
  audit(req, 'team.studio_reset', { entity: 'user', entityId: account.id });
  res.status(204).end();
});

router.post('/team/:id/password', requireOwner, async (req, res) => {
  const account = await findAccount(req, req.params.id, ['admin']);
  const { password, sendEmail } = z.object({ password: passwordRule, sendEmail: sendFlag }).parse(req.body);
  await setTemporaryPassword(account, password);
  audit(req, 'team.password_reset', { entity: 'user', entityId: account.id });
  const email = sendEmail ? await mailTo(req, account, passwordResetEmail({ ...account, password }), { kind: 'password_reset' }) : null;
  res.json({ email });
});


router.get('/emails', async (req, res) => {
  const rows = await query(
    `SELECT l.*, u.name AS user_name, s.name AS sender_name FROM email_log l
     LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users s ON s.id = l.sent_by
     ${isOwner(req) ? '' : 'WHERE l.sent_by = ?'} ORDER BY l.id DESC LIMIT 100`,
    isOwner(req) ? [] : [req.user.id],
  );
  res.json({
    configured: mailConfigured(),
    from: fromLine(studioName(req)),
    emails: rows.map((r) => ({
      id: Number(r.id), kind: r.kind, to: r.to_email, name: r.user_name, subject: r.subject,
      status: r.status, error: r.error, sender: r.sender_name, date: toIso(r.created_at),
    })),
  });
});


const SAMPLES = {
  welcome: (name, studio) => welcomeEmail({ name, studio, email: 'client@exemple.com', password: 'Exemple-2026' }),
  gallery_ready: (name, studio) => galleryReadyEmail({ name, studio, eventName: 'Mariage de Marie & Jean', count: 248 }),
  expiry: (name, studio) => expiryEmail({ name, studio, eventName: 'Mariage de Marie & Jean', expiresAt: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), daysLeft: 7 }),
  password_reset: (name, studio) => passwordResetEmail({ name, studio, email: 'client@exemple.com', password: 'Exemple-2026' }),
  admin_invite: (name, studio) => adminInviteEmail({ name, studio, email: 'admin@exemple.com', password: 'Exemple-2026' }),
  announcement: (name, studio) => announcementEmail({ name, studio, title: 'Séances photo de Noël', body: 'Les réservations pour les séances de Noël sont ouvertes !\nRépondez à cet e-mail pour choisir votre date.', eventName: 'Mariage de Marie & Jean' }),
  message: (name, studio) => messageEmail({ name, studio, subject: `Un message de ${studio}`, message: 'Merci pour votre confiance !\nVos photos arrivent très bientôt.' }),
};
const sampleKind = z.enum(Object.keys(SAMPLES), { message: 'Modèle inconnu.' });

router.get('/emails/preview/:kind', async (req, res) => {
  const tpl = SAMPLES[sampleKind.parse(req.params.kind)](req.user.name, studioName(req));

  res.json({ subject: tpl.subject, html: tpl.html.replaceAll(`cid:${LOGO_CID}`, '/logo/kentrapix-email.png') });
});

router.post('/emails/test', async (req, res) => {
  const { kind, to } = z
    .object({ kind: sampleKind, to: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190) })
    .parse(req.body);
  const tpl = SAMPLES[kind](req.user.name, studioName(req));
  const email = await sendMail({ to, ...senderOf(req.user), ...tpl, subject: `[Test] ${tpl.subject}`, kind: 'test', sentBy: req.user.id });
  res.json({ email });
});


async function findEvent(req, id) {
  const [es, ep] = eventScope(req);
  const [event] = await query(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ? AND ${es}`, [uuid.parse(id), ...ep]);
  if (!event) throw httpError(404, 'Événement introuvable.');
  return event;
}


async function notifyGallery(req, event) {
  const [{ count }] = await query('SELECT COUNT(*) AS count FROM photos WHERE event_id = ?', [event.id]);
  let result;
  for (const cid of [event.client_id, ...String(event.extra_client_ids || '').split(',').filter(Boolean)]) {
    const owner = await findAccount(req, cid);
    const r = await mailTo(req, owner, galleryReadyEmail({ name: owner.name, eventName: event.name, count: Number(count), studio: studioName(req) }), {
      kind: 'gallery_ready', eventId: event.id,
    });
    pushLater(cid, { title: 'Vos photos sont prêtes', body: `« ${event.name} » est en ligne.`, url: '/client', tag: `gallery-${event.id}` });
    if (!result || r.status === 'sent') result = r;
  }
  if (result.status === 'sent') await query('UPDATE events SET notified_at = CURRENT_TIMESTAMP WHERE id = ?', [event.id]);
  return result;
}



const clientIdsField = z.string().trim().max(2000).optional();
function clientsOf(body) {
  if (!body || body.clientIds === undefined) return null;
  const ids = [...new Set(String(body.clientIds).split(',').map((s) => s.trim()).filter(Boolean))];

  if (!ids.length) return [body.__self];
  if (ids.length > 50) throw httpError(400, 'Cinquante clients au maximum par galerie.');
  return ids.map((id) => uuid.parse(id));
}
async function saveExtraClients(eventId, ids) {
  await query('DELETE FROM event_clients WHERE event_id = ?', [eventId]);
  for (const id of ids.slice(1)) await query('INSERT INTO event_clients (event_id, client_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [eventId, id]);
}
const eventSchema = z.object({
  clientId: uuid,
  clientIds: clientIdsField,
  name: text(160, 'Le nom est obligatoire.'),
  type: text(80, 'Le type est obligatoire.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide.'),
  location: optionalText(160),
  description: optionalText(5000),
});

router.post('/events', upload.single('coverFile'), async (req, res) => {
  let coverKey = null;
  try {
    const ids = clientsOf({ ...req.body, __self: req.user.id });
    const data = eventSchema.parse(ids ? { ...req.body, clientId: ids[0] } : req.body);
    for (const cid of ids || [data.clientId]) await findAccount(req, cid);
    if (req.file) coverKey = await storeCover(req.file);
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO events (id, client_id, created_by, name, type, event_date, location, description, cover_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, data.clientId, req.user.id, data.name, data.type, data.date, data.location, data.description, coverKey],
    );
    if (ids && ids.length > 1) await saveExtraClients(id, ids);
    audit(req, 'event.create', { entity: 'event', entityId: id, details: { name: data.name } });
    res.status(201).json({ event: mapEvent(await findEvent(req, id)) });
  } catch (err) {
    await removeKeys([coverKey]);
    throw err;
  }
});

const eventPatchSchema = eventSchema
  .extend({
    published: flag, download: flag, archived: flag, notify: flag, selectionMode: flag,
    selectionLimit: z.string().trim().regex(/^\d*$/, 'Nombre maximum invalide.').transform((v) => (v ? Number(v) : null)),

    expiresAt: z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Date d’expiration invalide.').transform((v) => v || null),

    unlockLimit: z.string().trim().regex(/^\d*$/, 'Nombre de photos débloquées invalide.').transform((v) => (v === '' ? null : Number(v))),

    unlockMode: z.enum(['all', 'some']),
    unlockNumbers: z.string().trim().max(2000, 'Liste de numéros trop longue.'),
    lockMode: z.enum(['locked', 'hidden']),
    lockBlur: z.enum(['2.5', '6', '12']).transform(Number),
    lockReason: z.string().trim().max(300, 'Message trop long (300 caractères max).').transform((v) => v || null),
  })
  .partial();

router.patch('/events/:id', upload.single('coverFile'), async (req, res) => {
  const event = await findEvent(req, req.params.id);
  const ids = clientsOf({ ...req.body, __self: req.user.id });
  const data = eventPatchSchema.parse(ids ? { ...req.body, clientId: ids[0] } : req.body);
  for (const cid of ids || (data.clientId ? [data.clientId] : [])) await findAccount(req, cid);
  const coverKey = req.file ? await storeCover(req.file) : event.cover_key;
  const published = !!keep(data, event, 'published');
  let archived = !!keep(data, event, 'archived');

  const wasExpired = event.archived && event.expires_at && String(event.expires_at).slice(0, 10) < new Date().toISOString().slice(0, 10);
  if (wasExpired && data.expiresAt !== undefined && (data.expiresAt === null || data.expiresAt >= new Date().toISOString().slice(0, 10))) archived = false;

  let unlock = { limit: event.unlock_limit, numbers: event.unlock_numbers };
  if (data.unlockMode === 'all') unlock = { limit: null, numbers: null };
  else if (data.unlockMode === 'some') {
    try { unlock = { limit: null, numbers: normalizeNumbers(data.unlockNumbers ?? '') }; } catch (err) { throw httpError(400, err.message); }
  } else if (data.unlockLimit !== undefined) unlock = { limit: data.unlockLimit, numbers: null };
  await query(
    `UPDATE events SET client_id = ?, name = ?, type = ?, event_date = ?, location = ?, description = ?,
       cover_key = ?, published = ?, allow_download = ?, archived = ?, selection_mode = ?, selection_limit = ?, unlock_limit = ?, unlock_numbers = ?, lock_mode = ?, lock_reason = ?, lock_blur = ?,
       published_at = CASE WHEN ? = 1 AND published_at IS NULL THEN CURRENT_TIMESTAMP ELSE published_at END,
       expiry_notified_at = CASE WHEN expires_at IS NOT DISTINCT FROM ? THEN expiry_notified_at END, expires_at = ? WHERE id = ?`,
    [
      keep(data, event, 'clientId', 'client_id'), keep(data, event, 'name'), keep(data, event, 'type'),
      keep(data, event, 'date', 'event_date'), keep(data, event, 'location'), keep(data, event, 'description'),
      coverKey,
      published ? 1 : 0,
      keep(data, event, 'download', 'allow_download') ? 1 : 0,
      archived ? 1 : 0,
      keep(data, event, 'selectionMode', 'selection_mode') ? 1 : 0,
      data.selectionLimit !== undefined ? data.selectionLimit || null : event.selection_limit,
      unlock.limit,
      unlock.numbers,
      data.lockMode ?? event.lock_mode ?? 'locked',
      data.lockReason !== undefined ? data.lockReason : event.lock_reason,
      data.lockBlur ?? Number(event.lock_blur ?? 2.5),
      published ? 1 : 0,                                                            

      keep(data, event, 'expiresAt', 'expires_at'), keep(data, event, 'expiresAt', 'expires_at'),
      event.id,
    ],
  );
  if (ids) await saveExtraClients(event.id, ids);
  if (req.file) await removeKeys([ownCover(event.cover_key)]);
  const { notify, ...changes } = data;
  audit(req, 'event.update', { entity: 'event', entityId: event.id, details: { ...changes, cover: !!req.file } });
  const updated = await findEvent(req, event.id);

  const becameVisible = published && !archived && !(event.published && !event.archived);

  const sendMail = becameVisible && notify !== false;
  if (sendMail) notifyGallery(req, updated).catch((err) => console.error('notifyGallery', err.message));
  res.json({ event: mapEvent(updated), email: sendMail ? { status: 'queued' } : null });
});




router.get('/events/:id/shares', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  const rows = await query(`${SHARE_SELECT} WHERE l.event_id = ? AND l.user_id = ? ORDER BY l.created_at DESC`, [event.id, event.client_id]);
  res.json({ shares: rows.map(mapShare), enabled: (await getPermissions()).sharing });
});

router.post('/events/:id/shares', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  const share = await createShare({
    eventId: event.id, ownerId: event.client_id, createdBy: req.user.id, data: shareCreateSchema.parse(req.body),
  });
  audit(req, 'share.create', { entity: 'event', entityId: event.id, details: { byStudio: true } });
  res.status(201).json({ share });
});


async function findShareLink(req, id) {
  const [es, ep] = eventScope(req);
  const [link] = await query(`SELECT l.id FROM share_links l JOIN events e ON e.id = l.event_id WHERE l.id = ? AND ${es}`, [uuid.parse(id), ...ep]);
  if (!link) throw httpError(404, 'Lien introuvable.');
  return link;
}

router.patch('/shares/:id', async (req, res) => {
  const link = await findShareLink(req, req.params.id);
  res.json({ share: await updateShare(link.id, shareUpdateSchema.parse(req.body)) });
});

router.delete('/shares/:id', async (req, res) => {
  const link = await findShareLink(req, req.params.id);
  await query('DELETE FROM share_links WHERE id = ?', [link.id]);
  audit(req, 'share.delete', { entity: 'share', entityId: link.id });
  res.status(204).end();
});


router.get('/selections', async (req, res) => {
  const [es, ep] = eventScope(req);
  const [picks, sent] = await Promise.all([
    query(
      `SELECT s.user_id, s.created_at, s.note, n.id, n.event_id, n.number, n.filename FROM photo_selections s JOIN (
         SELECT p.id, p.event_id, p.filename, ROW_NUMBER() OVER (PARTITION BY p.event_id ORDER BY p.position, p.created_at) AS number
         FROM photos p JOIN events e ON e.id = p.event_id WHERE ${es}
       ) n ON n.id = s.photo_id ORDER BY n.number`,
      ep,
    ),
    query(`SELECT s.* FROM event_selections s JOIN events e ON e.id = s.event_id WHERE ${es}`, ep),
  ]);

  const groups = new Map();
  const group = (eventId, userId) => {
    const key = `${eventId}:${userId}`;
    if (!groups.has(key)) groups.set(key, { eventId, userId, photos: [], lastPickAt: null, sent: null });
    return groups.get(key);
  };
  for (const p of picks) {
    const g = group(p.event_id, p.user_id);
    g.photos.push({ id: p.id, number: Number(p.number), filename: p.filename, thumb: `/media/thumb/${p.id}`, note: p.note || '' });
    if (!g.lastPickAt || p.created_at > g.lastPickAt) g.lastPickAt = p.created_at;
  }
  for (const s of sent) group(s.event_id, s.user_id).sent = s;
  const userIds = [...new Set([...groups.values()].map((g) => g.userId))];
  const users = userIds.length ? await query(`SELECT * FROM users WHERE id IN (${inList(userIds)})`, userIds) : [];
  const userOf = Object.fromEntries(users.map((u) => [u.id, u]));
  const list = [...groups.values()]
    .filter((g) => g.photos.length || g.sent?.submitted_at)
    .map((g) => {
      const u = userOf[g.userId];
      const submittedAt = toIso(g.sent?.submitted_at);
      const lastPickAt = toIso(g.lastPickAt);
      return {
        eventId: g.eventId, userId: g.userId, name: u?.name || '—', email: u?.email || '', avatar: u ? avatarUrl(u) : null,
        note: g.sent?.note || '', submittedAt, lastPickAt, photos: g.photos,

        changedSince: Boolean(submittedAt && lastPickAt && lastPickAt > submittedAt),
        date: [submittedAt, lastPickAt].filter(Boolean).sort().pop() || null,
      };
    })
    .sort((a, b) => (Boolean(b.submittedAt) - Boolean(a.submittedAt)) || String(b.date).localeCompare(String(a.date)));
  res.json({ selections: list });
});


router.get('/events/:id/selection', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  const photos = await query(
    `SELECT n.id, n.number, n.filename, s.user_id, s.note FROM photo_selections s JOIN (
       SELECT id, filename, ROW_NUMBER() OVER (ORDER BY position, created_at) AS number FROM photos WHERE event_id = ?
     ) n ON n.id = s.photo_id ORDER BY n.number`,
    [event.id],
  );
  const sent = await query(
    'SELECT s.*, u.name FROM event_selections s JOIN users u ON u.id = s.user_id WHERE s.event_id = ?',
    [event.id],
  );
  const people = [...new Set(photos.map((p) => p.user_id).concat(sent.map((s) => s.user_id)))];
  res.json({
    selections: await Promise.all(people.map(async (uid) => {
      const s = sent.find((x) => x.user_id === uid);
      const [u] = s ? [s] : await query('SELECT name FROM users WHERE id = ?', [uid]);
      const mine = photos.filter((p) => p.user_id === uid);
      return {
        userId: uid, name: u?.name || '—', note: s?.note || '', submittedAt: toIso(s?.submitted_at),
        photos: mine.map((p) => ({ id: p.id, number: Number(p.number), filename: p.filename, preview: `/media/preview/${p.id}`, note: p.note || '' })),
      };
    })),
  });
});


router.post('/events/:id/notify', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  if (!event.published || event.archived) throw httpError(400, 'Publiez d’abord la galerie.');
  res.json({ email: await notifyGallery(req, event) });
});

router.delete('/events/:id', async (req, res) => {
  const event = await findEvent(req, req.params.id);

  const photos = await query('SELECT * FROM photos WHERE event_id = ?', [event.id]);
  await deletePhotos(photos, { background: photos.length > 20 });
  await query('DELETE FROM events WHERE id = ?', [event.id]);
  await removeKeys([ownCover(event.cover_key), event.music_key]);
  audit(req, 'event.delete', { entity: 'event', entityId: event.id, details: { name: event.name, photos: photos.length } });
  res.status(204).end();
});

router.post('/events/:id/cover', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  const { photoId } = z.object({ photoId: uuid }).parse(req.body);
  const [photo] = await query('SELECT preview_key FROM photos WHERE id = ? AND event_id = ?', [photoId, event.id]);
  if (!photo) throw httpError(404, 'Photo introuvable dans cet événement.');
  await query('UPDATE events SET cover_key = ? WHERE id = ?', [photo.preview_key, event.id]);
  await removeKeys([ownCover(event.cover_key)]);
  res.json({ event: mapEvent(await findEvent(req, event.id)) });
});


router.post('/events/:id/music', uploadAudio.single('music'), async (req, res) => {
  const event = await findEvent(req, req.params.id);
  if (!req.file) throw httpError(400, 'Choisissez un fichier audio (MP3, M4A, AAC, OGG, WAV — 20 Mo max).');
  const key = await storeMusic(req.file);
  await query('UPDATE events SET music_key = ? WHERE id = ?', [key, event.id]);
  await removeKeys([event.music_key]);
  audit(req, 'event.music', { entity: 'event', entityId: event.id });
  res.json({ event: mapEvent(await findEvent(req, event.id)) });
});

router.delete('/events/:id/music', async (req, res) => {
  const event = await findEvent(req, req.params.id);
  await query('UPDATE events SET music_key = NULL WHERE id = ?', [event.id]);
  await removeKeys([event.music_key]);
  res.json({ event: mapEvent(await findEvent(req, event.id)) });
});



async function insertPhoto(event, album, filename, stored) {
  try {
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO photos (id, event_id, album, filename, original_key, preview_key, mime, size_bytes,
         preview_bytes, width, height, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM photos WHERE event_id = ?))`,
      [id, event.id, album, filename, stored.originalKey, stored.previewKey, stored.mime, stored.sizeBytes,
        stored.previewBytes, stored.width, stored.height, event.id],
    );
    const [photo] = await query('SELECT * FROM photos WHERE id = ?', [id]);
    return mapPhoto(photo);
  } catch (err) {
    await removeKeys([stored.originalKey, stored.previewKey]);
    throw err;
  }
}

const albumName = (v) => z.string().trim().max(80).optional().parse(v) || 'Nouveaux imports';


router.post('/events/:id/photos', upload.single('photo'), async (req, res) => {
  const event = await findEvent(req, req.params.id);
  if (!req.file) throw httpError(400, 'Choisissez une image.');
  const album = albumName(req.body.album);
  const stored = await storePhoto(req.file, { previewOnly: !!event.selection_mode });
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255);
  res.status(201).json({ photo: await insertPhoto(event, album, storedName(name, stored), stored) });
});


const directSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  type: z.string().max(40),
  size: z.number().int().positive(),
});

router.post('/events/:id/uploads', async (req, res) => {
  if (!isRemote) throw httpError(400, 'Envoi direct indisponible : stockage local.');
  const event = await findEvent(req, req.params.id);

  res.json(await prepareDirectUpload(directSchema.parse(req.body), { previewOnly: !!event.selection_mode }));
});

router.post('/events/:id/uploads/complete', async (req, res) => {
  if (!isRemote) throw httpError(400, 'Envoi direct indisponible : stockage local.');
  const event = await findEvent(req, req.params.id);
  const data = directSchema.extend({
    id: uuid, ext: z.enum(['jpg', 'png', 'webp', 'avif']).optional(), ticket: z.string().max(100), album: z.string().optional(),
    previewOnly: z.boolean().optional(),
  }).parse(req.body);
  const stored = await confirmDirectUpload(data);
  res.status(201).json({ photo: await insertPhoto(event, albumName(data.album), data.filename, stored) });
});

async function findPhoto(req, id) {
  const [es, ep] = eventScope(req);
  const [photo] = await query(`SELECT p.* FROM photos p JOIN events e ON e.id = p.event_id WHERE p.id = ? AND ${es}`, [uuid.parse(id), ...ep]);
  if (!photo) throw httpError(404, 'Photo introuvable.');
  return photo;
}

router.patch('/photos/:id', async (req, res) => {
  const photo = await findPhoto(req, req.params.id);
  const { album } = z.object({ album: text(80, 'Le nom de l’album est obligatoire.') }).parse(req.body);
  await query('UPDATE photos SET album = ? WHERE id = ?', [album, photo.id]);
  res.json({ photo: mapPhoto({ ...photo, album }) });
});

router.post('/photos/:id/move-up', async (req, res) => {
  await findPhoto(req, req.params.id);
  await transaction(async (conn) => {
    const [[photo]] = await conn.execute('SELECT id, event_id, position FROM photos WHERE id = ? FOR UPDATE', [uuid.parse(req.params.id)]);
    if (!photo) throw httpError(404, 'Photo introuvable.');
    const [[prev]] = await conn.execute(
      'SELECT id, position FROM photos WHERE event_id = ? AND position < ? ORDER BY position DESC LIMIT 1 FOR UPDATE',
      [photo.event_id, photo.position],
    );
    if (!prev) return;
    await conn.execute('UPDATE photos SET position = ? WHERE id = ?', [prev.position, photo.id]);
    await conn.execute('UPDATE photos SET position = ? WHERE id = ?', [photo.position, prev.id]);
  });
  res.status(204).end();
});

const inList = (ids) => ids.map(() => '?').join(', ');






async function deletePhotos(photos, { background = false } = {}) {
  if (!photos.length) return;
  const ids = photos.map((p) => p.id);
  const keys = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const chunkPhotos = photos.slice(i, i + 500);

    await query(`UPDATE events SET cover_key = NULL WHERE cover_key IN (${inList(chunkPhotos)})`, chunkPhotos.map((p) => p.preview_key));
    await query(`DELETE FROM photos WHERE id IN (${inList(chunk)})`, chunk);                                                      
    keys.push(...chunkPhotos.flatMap((p) => [p.original_key, p.preview_key, p.thumb_key, ...LOCK_LEVELS.map((s) => `locks/${p.id}-b${Math.round(s * 10)}.webp`)]));
  }
  const files = async () => {
    for (let i = 0; i < keys.length; i += 50) await removeKeys(keys.slice(i, i + 50));
    for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map((id) => removeWatermarks(id)));
  };
  if (background) files().catch((err) => console.error('Suppression des fichiers :', err.message));
  else await files();
}



router.post('/photos/:id/original', upload.single('photo'), async (req, res) => {
  if (!req.file) throw httpError(400, 'Choisissez l’image retouchée.');
  let photo;
  try { photo = await findPhoto(req, req.params.id); } catch (err) { await fs.rm(req.file.path, { force: true }); throw err; }
  const stored = await storePhoto(req.file, { previewOnly: false });
  const filename = storedName(Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255), stored);
  try {
    const [oldThumb] = [photo.thumb_key];
    await query(
      `UPDATE photos SET original_key = ?, preview_key = ?, thumb_key = NULL, mime = ?, size_bytes = ?, preview_bytes = ?, width = ?, height = ?, filename = ? WHERE id = ?`,
      [stored.originalKey, stored.previewKey, stored.mime, stored.sizeBytes, stored.previewBytes, stored.width, stored.height, filename, photo.id],
    );
    await query('UPDATE events SET cover_key = ? WHERE cover_key = ?', [stored.previewKey, photo.preview_key]);
    await removeKeys([photo.original_key, photo.preview_key, oldThumb, `thumbs/${photo.id}.webp`, ...LOCK_LEVELS.map((l) => `locks/${photo.id}-b${Math.round(l * 10)}.webp`)].filter(Boolean));
    await removeWatermarks(photo.id);
  } catch (err) {
    await removeKeys([stored.originalKey, stored.previewKey]);
    throw err;
  }
  audit(req, 'photo.replace_original', { entity: 'photo', entityId: photo.id, details: { filename, eventId: photo.event_id } });
  const [row] = await query('SELECT * FROM photos WHERE id = ?', [photo.id]);
  res.json({ photo: mapPhoto(row) });
});

router.delete('/photos/:id', async (req, res) => {
  const photo = await findPhoto(req, req.params.id);
  await deletePhotos([photo]);
  audit(req, 'photo.delete', { entity: 'photo', entityId: photo.id, details: { filename: photo.filename, eventId: photo.event_id } });
  res.status(204).end();
});


router.post('/photos/album', async (req, res) => {
  const { photoIds, album } = z
    .object({ photoIds: z.array(uuid).min(1).max(5000), album: text(80, 'Le nom de l’album est obligatoire.') })
    .parse(req.body);
  const ids = [...new Set(photoIds)];
  const [es, ep] = eventScope(req);
  const result = await query(
    `UPDATE photos p SET album = ? FROM events e WHERE e.id = p.event_id AND p.id IN (${inList(ids)}) AND ${es}`,
    [album, ...ids, ...ep],
  );
  res.json({ updated: result.affectedRows, album });
});


router.post('/photos/delete', async (req, res) => {
  const data = z
    .object({ photoIds: z.array(uuid).min(1).max(5000).optional(), eventId: uuid.optional() })
    .refine((d) => Boolean(d.photoIds) !== Boolean(d.eventId), 'Choisissez des photos ou une galerie.')
    .parse(req.body);
  const [es, ep] = eventScope(req);
  let photos;
  if (data.eventId) {
    const event = await findEvent(req, data.eventId);
    photos = await query('SELECT * FROM photos WHERE event_id = ?', [event.id]);
  } else {
    const ids = [...new Set(data.photoIds)];
    photos = await query(`SELECT p.* FROM photos p JOIN events e ON e.id = p.event_id WHERE p.id IN (${inList(ids)}) AND ${es}`, [...ids, ...ep]);
    if (photos.length !== ids.length) throw httpError(404, 'Certaines photos sont introuvables (déjà supprimées ?). Actualisez la page.');
  }
  await deletePhotos(photos, { background: photos.length > 20 });
  audit(req, 'photo.delete_many', {
    entity: data.eventId ? 'event' : 'photo', entityId: data.eventId ?? null,
    details: { count: photos.length, events: [...new Set(photos.map((p) => p.event_id))] },
  });
  res.json({ deleted: photos.length });
});




const MAIL_DAILY_LIMIT = Number(process.env.MAIL_DAILY_LIMIT || 100);
const announcementScope = (req) => ['a.created_by = ?', [req.user.id]];

router.get('/announcements', async (req, res) => {
  const [sc, sp] = announcementScope(req);
  const [rows, [{ n }]] = await Promise.all([
    query(
      `SELECT a.id, a.title, a.body, a.event_id, a.audience, a.send_email, a.send_at, e.name AS event_name, u.name AS author,
         COUNT(r.user_id) AS recipients,
         COUNT(*) FILTER (WHERE r.email_status = 'sent') AS sent,
         COUNT(*) FILTER (WHERE r.email_status IN ('failed', 'skipped')) AS failed,
         STRING_AGG(c.name, ', ' ORDER BY c.name) FILTER (WHERE a.audience = 'some') AS names
       FROM announcements a
       LEFT JOIN announcement_recipients r ON r.announcement_id = a.id
       LEFT JOIN users c ON c.id = r.user_id
       LEFT JOIN events e ON e.id = a.event_id
       LEFT JOIN users u ON u.id = a.created_by
       WHERE ${sc} GROUP BY a.id, e.name, u.name ORDER BY a.send_at DESC LIMIT 100`,
      sp,
    ),
    query("SELECT COUNT(*) AS n FROM email_log WHERE status = 'sent' AND created_at >= CURRENT_DATE"),
  ]);
  res.json({
    announcements: rows.map((a) => ({
      id: a.id, title: a.title, body: a.body, eventId: a.event_id, eventName: a.event_name || null, audience: a.audience,
      names: a.names || null, recipients: Number(a.recipients), sendEmail: !!a.send_email,
      emailsSent: Number(a.sent), emailsFailed: Number(a.failed), author: a.author || null, sendAt: toIso(a.send_at),
    })),
    mail: { configured: mailConfigured(), sentToday: Number(n), dailyLimit: MAIL_DAILY_LIMIT },
  });
});

const announcementSchema = z.object({
  title: text(150, 'Le titre est obligatoire.'),
  body: text(5000, 'Le message est vide.'),
  audience: z.enum(['all', 'some']),
  clientIds: z.array(uuid).max(1000).optional().default([]),
  eventId: uuid.nullable().optional(),
  sendEmail: sendFlag,

  sendAt: z.string().datetime({ offset: true, message: 'Date d’envoi invalide.' }).nullable().optional(),
});

router.post('/announcements', async (req, res) => {
  const data = announcementSchema.parse(req.body);
  const event = data.eventId ? await findEvent(req, data.eventId) : null;
  let sendAt = null;
  if (data.sendAt) {
    const t = Date.parse(data.sendAt);
    if (t < Date.now() - 60000) throw httpError(400, 'La date d’envoi est déjà passée.');
    if (t > Date.now() + 366 * 86400000) throw httpError(400, 'Programmez l’envoi dans l’année qui vient.');
    sendAt = new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  }

  const [as, ap] = accountScope(req);
  const [cs, cpar] = clientScope(req);
  let recipients;
  if (data.audience === 'all') {
    recipients = await query(`SELECT u.id FROM users u WHERE u.active = 1 AND ${cs} AND ${as}`, [...cpar, ...ap]);
  } else {
    const ids = [...new Set(data.clientIds)];
    recipients = ids.length
      ? await query(`SELECT u.id FROM users u WHERE u.id IN (${ids.map(() => '?').join(', ')}) AND u.active = 1 AND ${cs} AND ${as}`, [...ids, ...cpar, ...ap])
      : [];
    if (recipients.length !== ids.length) throw httpError(400, 'Certains clients sont introuvables ou désactivés.');
  }
  if (!recipients.length) throw httpError(400, data.audience === 'all' ? 'Aucun client actif à prévenir.' : 'Choisissez au moins un client.');

  const id = crypto.randomUUID();
  await transaction(async (conn) => {
    await conn.execute(
      `INSERT INTO announcements (id, created_by, title, body, event_id, audience, send_email, send_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?::timestamp, CURRENT_TIMESTAMP))`,
      [id, req.user.id, data.title, data.body, event?.id ?? null, data.audience, data.sendEmail ? 1 : 0, sendAt],
    );
    for (let i = 0; i < recipients.length; i += 200) {
      const chunk = recipients.slice(i, i + 200);
      await conn.execute(
        `INSERT INTO announcement_recipients (announcement_id, user_id) VALUES ${chunk.map(() => '(?, ?)').join(', ')}`,
        chunk.flatMap((u) => [id, u.id]),
      );
    }
  });
  audit(req, 'announcement.create', {
    entity: 'announcement', entityId: id, details: { title: data.title, recipients: recipients.length, email: data.sendEmail, sendAt },
  });
  if (data.sendEmail && !sendAt) kickAnnouncements();
  res.status(201).json({ id, recipients: recipients.length, scheduled: Boolean(sendAt), mail: mailConfigured() });
});



router.delete('/announcements/:id', async (req, res) => {
  const [sc, sp] = announcementScope(req);
  const result = await query(`DELETE FROM announcements a WHERE a.id = ? AND ${sc}`, [uuid.parse(req.params.id), ...sp]);
  if (!result.affectedRows) throw httpError(404, 'Notification introuvable.');
  audit(req, 'announcement.delete', { entity: 'announcement', entityId: req.params.id });
  res.status(204).end();
});


router.get('/comments', async (req, res) => {
  const rows = await query(
    `SELECT c.*, u.name AS author_name, u.avatar_key AS author_avatar, u.role AS author_role,
       p.filename, p.event_id, e.name AS event_name, o.name AS owner_name
     FROM photo_comments c
     JOIN users u ON u.id = c.user_id
     JOIN photos p ON p.id = c.photo_id
     JOIN events e ON e.id = p.event_id
     JOIN users o ON o.id = e.client_id
     WHERE ${eventScope(req)[0]} ORDER BY c.created_at DESC LIMIT 200`,
    eventScope(req)[1],
  );

  const family = await query(
    `SELECT sc.*, l.label AS share_label, p.filename, p.event_id, e.name AS event_name, o.name AS owner_name
     FROM share_comments sc
     JOIN share_links l ON l.id = sc.share_id
     JOIN photos p ON p.id = sc.photo_id
     JOIN events e ON e.id = p.event_id
     JOIN users o ON o.id = e.client_id
     WHERE ${eventScope(req)[0]} ORDER BY sc.created_at DESC LIMIT 200`,
    eventScope(req)[1],
  );
  const context = (c) => ({
    photo: { id: c.photo_id, filename: c.filename, preview: `/media/preview/${c.photo_id}` },
    event: { id: c.event_id, name: c.event_name, owner: c.owner_name },
  });
  res.json({
    comments: [
      ...rows.map((c) => ({ ...mapComment(c, req.user), ...context(c) })),
      ...family.map((c) => ({ ...mapFamilyComment(c, { canDelete: true }), ...context(c) })),
    ].sort(byDate).reverse().slice(0, 200),
  });
});

router.get('/photos/:id/comments', async (req, res) => {
  const photo = await findPhoto(req, req.params.id);
  const [rows, family] = await Promise.all([
    query(`${COMMENT_SELECT} WHERE c.photo_id = ? ORDER BY c.created_at`, [photo.id]),
    query(`${FAMILY_COMMENT_SELECT} WHERE sc.photo_id = ?`, [photo.id]),
  ]);
  res.json({
    comments: [...rows.map((c) => mapComment(c, req.user)), ...family.map((c) => mapFamilyComment(c, { canDelete: true }))].sort(byDate),
  });
});


router.post('/photos/:id/comments', async (req, res) => {
  const photo = await findPhoto(req, req.params.id);
  const { body } = z.object({ body: text(1000, 'Le commentaire est vide.') }).parse(req.body);
  const id = crypto.randomUUID();
  await query('INSERT INTO photo_comments (id, photo_id, user_id, body) VALUES (?, ?, ?, ?)', [id, photo.id, req.user.id, body]);
  audit(req, 'comment.reply', { entity: 'photo', entityId: photo.id });
  const [row] = await query(`${COMMENT_SELECT} WHERE c.id = ?`, [id]);
  res.status(201).json({ comment: mapComment(row, req.user) });
});


router.delete('/comments/:id', async (req, res) => {
  const [es, ep] = eventScope(req);
  const inScope = `photo_id IN (SELECT p.id FROM photos p JOIN events e ON e.id = p.event_id WHERE ${es})`;
  const id = uuid.parse(req.params.id);
  let result = await query(`DELETE FROM photo_comments WHERE id = ? AND ${inScope}`, [id, ...ep]);

  if (!result.affectedRows) result = await query(`DELETE FROM share_comments WHERE id = ? AND ${inScope}`, [id, ...ep]);
  if (!result.affectedRows) throw httpError(404, 'Commentaire introuvable.');
  audit(req, 'comment.delete', { entity: 'comment', entityId: req.params.id });
  res.status(204).end();
});




router.get('/storage/orphans', requireOwner, async (req, res) => {
  res.json(await scanOrphans());
});

router.post('/storage/cleanup', requireOwner, async (req, res) => {
  if (config.keepFiles) throw httpError(400, 'Cette copie de test partage le stockage de la production : nettoyage désactivé.');
  const done = await cleanOrphans();
  audit(req, 'storage.cleanup', { details: { files: done.count, bytes: done.bytes } });
  res.json(done);
});


const requirePlatformOwner = async (req, res, next) => {
  if (req.user.role !== 'owner' || !(await isPlatformOwner(req.user))) throw httpError(403, 'Seul le propriétaire principal gère les sauvegardes.');
  next();
};
const backupInfo = async () => {
  const mirror = mirrorConfig();
  return { backups: await listBackups(), mirror: mirror ? { enabled: true, kind: mirror.kind } : { enabled: false }, keep: 14 };
};

router.get('/backups', requirePlatformOwner, async (req, res) => {
  res.json(await backupInfo());
});

router.post('/backups', requirePlatformOwner, async (req, res) => {
  const made = await createBackup({ reason: 'manuelle' });
  await pruneBackups();
  audit(req, 'backup.create', { details: { name: made.name, rows: made.rows } });
  res.status(201).json({ made, ...(await backupInfo()) });
});

router.post('/backups/mirror', requirePlatformOwner, async (req, res) => {
  const done = await mirrorFiles();
  audit(req, 'backup.mirror', { details: { copied: done.copied, remaining: done.remaining } });
  res.json({ ...done, ...(await backupInfo()) });
});

router.get('/backups/download', requirePlatformOwner, async (req, res) => {
  const key = z.string().max(200).parse(req.query.key);
  const stream = await openBackup(key);
  audit(req, 'backup.download', { details: { key } });
  res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${key.split('/').pop()}"`, 'Cache-Control': 'no-store' });
  stream.pipe(res);
});

router.post('/backups/restore', requirePlatformOwner, async (req, res) => {
  const { key, confirm } = z.object({ key: z.string().max(200), confirm: z.string() }).parse(req.body);
  if (confirm !== 'RESTAURER') throw httpError(400, 'Tapez RESTAURER pour confirmer.');
  const result = await restoreBackup(key);
  audit(req, 'backup.restore', { details: { key, safety: result.safety } });
  res.json({ ...result, ...(await backupInfo()) });
});

router.delete('/backups', requirePlatformOwner, async (req, res) => {
  const key = z.string().max(200).parse(req.query.key);
  await deleteBackup(key);
  audit(req, 'backup.delete', { details: { key } });
  res.json(await backupInfo());
});



const MAX_MAINTENANCE_MINUTES = 30 * 24 * 60;            

router.get('/maintenance', requirePlatformOwner, async (req, res) => {
  res.json({ maintenance: await maintenanceState(), defaults: { title: DEFAULT_TITLE, message: DEFAULT_MESSAGE } });
});

router.put('/maintenance', requirePlatformOwner, async (req, res) => {
  const data = z.object({
    enabled: z.boolean(),
    title: z.string().trim().max(120).optional(),
    message: z.string().trim().max(600).optional(),

    minutes: z.number().int().min(0).max(MAX_MAINTENANCE_MINUTES).nullable().optional(),
  }).strict().parse(req.body);

  const kept = data.enabled ? null : await maintenanceState();
  const maintenance = await setMaintenance({
    enabled: data.enabled,
    title: data.enabled ? data.title || DEFAULT_TITLE : kept.title,
    message: data.enabled ? data.message || DEFAULT_MESSAGE : kept.message,
    minutes: data.enabled ? data.minutes || null : null,
    userId: req.user.id,
  });
  audit(req, data.enabled ? 'site.maintenance_on' : 'site.maintenance_off', {
    entity: 'site', details: { minutes: data.minutes || null, endsAt: maintenance.endsAt },
  });
  res.json({ maintenance });
});


router.put('/permissions', requireOwner, async (req, res) => {
  const shape = Object.fromEntries(PERMISSION_KEYS.map((k) => [k, z.boolean().optional()]));
  const data = z.object(shape).strict().parse(req.body);
  for (const [key, enabled] of Object.entries(data)) {
    if (enabled !== undefined) await query('UPDATE permissions SET enabled = ? WHERE perm_key = ?', [enabled ? 1 : 0, key]);
  }
  audit(req, 'permissions.update', { entity: 'permissions', details: data });
  res.json({ permissions: await getPermissions() });
});

export default router;

router.use('/partners', requirePlatformOwner, adminPartners);
router.use('/carousel', requirePlatformOwner, adminCarousel);
router.use('/editorial', requirePlatformOwner, adminEditorial);
router.get('/public-services', requirePlatformOwner, async (_req, res) => {
  const [settings, staff, selected] = await Promise.all([publicServices(), bookingStaff(), publicPhotographers({ enforceSubscription: false })]);
  const profiles = await query('SELECT staff_id, profession FROM photographer_profiles');
  const professions = new Map(profiles.map(p => [p.staff_id, p.profession]));
  res.json({ portfolioEnabled: settings.portfolio_enabled, staff: staff.map(({ id, name, portfolio_photo_limit }) => ({ id, name, profession: professions.get(id) || 'photographer', portfolioPhotoLimit: portfolio_photo_limit })), selected: selected.map(({ id }) => id), teamSelected: staff.filter(({ id }) => settings.team_staff.includes(id)).map(({ id }) => id) });
});

router.put('/public-services/:id/profession', requirePlatformOwner, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { profession } = z.object({ profession: professionSchema }).strict().parse(req.body);
  const [staff] = await query("SELECT id FROM users WHERE id = ? AND active = 1 AND role IN ('owner', 'admin')", [id]);
  if (!staff) throw httpError(404, 'Créatif actif introuvable.');
  await query('INSERT INTO photographer_profiles (staff_id, profession) VALUES (?, ?) ON CONFLICT (staff_id) DO UPDATE SET profession = EXCLUDED.profession', [id, profession]);
  audit(req, 'profile.profession', { entity: 'user', entityId: id, details: { profession } });
  res.json({ profession });
});

router.put('/public-services', requirePlatformOwner, async (req, res) => {
  const { portfolioEnabled, selected, teamSelected } = z.object({ portfolioEnabled: z.boolean(), selected: z.array(uuid).max(100), teamSelected: z.array(uuid).max(100).optional() }).strict().parse(req.body);
  const allowed = new Set((await bookingStaff()).map(({ id }) => id));
  if ([...selected, ...(teamSelected || [])].some((id) => !allowed.has(id))) throw httpError(400, 'Sélectionnez uniquement des photographes actifs.');
  await query('UPDATE site_public_services SET portfolio_enabled = ?, booking_staff = ?::jsonb, team_staff = COALESCE(?::jsonb, team_staff) WHERE id = 1', [portfolioEnabled, JSON.stringify([...new Set(selected)]), teamSelected === undefined ? null : JSON.stringify([...new Set(teamSelected)])]);
  audit(req, 'site.public_services', { entity: 'site', details: { portfolioEnabled, selected, teamSelected } });
  res.json({ ok: true });
});

router.put('/public-services/:id/portfolio-limit', requirePlatformOwner, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { limit } = z.object({ limit: z.number().int().min(10).max(2147483647) }).strict().parse(req.body);
  const [staff] = await query("UPDATE users SET portfolio_photo_limit = ? WHERE id = ? AND active = 1 AND role IN ('owner', 'admin') RETURNING id", [limit, id]);
  if (!staff) throw httpError(404, 'Photographe actif introuvable.');
  audit(req, 'portfolio.limit', { entity: 'user', entityId: id, details: { limit } });
  res.json({ limit });
});

router.get('/booking-operations', requirePlatformOwner, async (_req, res) => {
  const [[settings], applications, payments, team] = await Promise.all([
    query('SELECT booking_payment FROM site_public_services WHERE id = 1'),
    query('SELECT id, name, email, phone, message, reviewed_at, payment_method, transfer_code, payment_amount, approved_staff_id, logo_key IS NOT NULL AS has_logo FROM photographer_applications ORDER BY reviewed_at NULLS FIRST, created_at DESC LIMIT 100'),
    query('SELECT id, name, payment_code, payment_amount, payment_verified_at FROM portfolio_requests WHERE payment_code IS NOT NULL ORDER BY payment_verified_at NULLS FIRST, created_at DESC LIMIT 100'),
    bookingStaff(),
  ]);
  res.set('Cache-Control', 'no-store').json({ settings: settings.booking_payment, applications, payments, team: team.map(({ id, name }) => ({ id, name })) });
});

router.put('/booking-operations/payment', requirePlatformOwner, async (req, res) => {
  const number = z.string().trim().regex(/^(?:\+?509)?[0-9]{8}$|^$/, 'Saisissez 8 chiffres, avec ou sans indicatif +509.');
  const settings = z.object({ moncash: number, natcash: number, moncashName: z.string().trim().max(120).optional(), natcashName: z.string().trim().max(120).optional(), amount: z.number().int().min(0).max(10000000), applicationAmount: z.number().int().min(0).max(10000000).optional().default(0) }).strict().parse(req.body);
  if (settings.applicationAmount && !settings.moncash && !settings.natcash) throw httpError(400, 'Ajoutez un numéro MonCash ou NatCash pour les frais de candidature.');
  await query("UPDATE site_public_services SET booking_payment = COALESCE(booking_payment, '{}'::jsonb) || ?::jsonb WHERE id = 1", [JSON.stringify(settings)]);
  res.json({ ok: true });
});

router.put('/booking-operations/applications/:id/review', requirePlatformOwner, async (req, res) => {
  const [row] = await query('UPDATE photographer_applications SET reviewed_at = COALESCE(reviewed_at, CURRENT_TIMESTAMP) WHERE id = ? RETURNING id', [uuid.parse(req.params.id)]);
  if (!row) throw httpError(404, 'Candidature introuvable.');
  res.json({ ok: true });
});

router.put('/booking-operations/payments/:id/verify', requirePlatformOwner, async (req, res) => {
  const [row] = await query('UPDATE portfolio_requests SET payment_verified_at = COALESCE(payment_verified_at, CURRENT_TIMESTAMP) WHERE id = ? AND payment_code IS NOT NULL RETURNING id', [uuid.parse(req.params.id)]);
  if (!row) throw httpError(404, 'Paiement introuvable.');
  audit(req, 'booking.payment_verified', { entity: 'portfolio_request', entityId: row.id });
  res.json({ ok: true });
});

router.get('/booking-operations/applications/:id/logo', requirePlatformOwner, async (req, res) => {
  const [application] = await query('SELECT logo_key FROM photographer_applications WHERE id = ?', [uuid.parse(req.params.id)]);
  if (!application?.logo_key) throw httpError(404, 'Logo introuvable.');
  res.set('Cache-Control', 'private, no-store').type('image/png').send(await readFile(application.logo_key));
});

router.put('/booking-operations/applications/:id/logo', requirePlatformOwner, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { staffId } = z.object({ staffId: uuid }).strict().parse(req.body);
  const [result] = await query(`INSERT INTO photographer_profiles (staff_id, logo_key)
    SELECT u.id, a.logo_key FROM users u CROSS JOIN photographer_applications a
    WHERE u.id = ? AND u.active = 1 AND u.role IN ('owner', 'admin')
      AND a.id = ? AND a.logo_key IS NOT NULL
    ON CONFLICT (staff_id) DO UPDATE SET logo_key = EXCLUDED.logo_key RETURNING staff_id`, [staffId, id]);
  if (!result) throw httpError(404, 'Logo ou photographe introuvable.');
  audit(req, 'photographer.logo_assigned', { entity: 'user', entityId: staffId });
  res.json({ ok: true });
});

router.put('/team/applications/:id/approve', requirePlatformOwner, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const result = await transaction(async conn => {
    const [[candidate]] = await conn.execute('SELECT * FROM photographer_applications WHERE id = ? FOR UPDATE', [id]);
    if (!candidate) throw httpError(404, 'Candidature introuvable.');
    if (candidate.approved_staff_id) return { staffId: candidate.approved_staff_id };
    const [[existing]] = await conn.execute('SELECT id, role, active FROM users WHERE lower(email) = ? FOR UPDATE', [candidate.email.toLowerCase()]);
    if (existing && (!existing.active || !STAFF_ROLES.includes(existing.role))) {
      throw httpError(409, 'Ce compte existe déjà. Activez-le comme photographe dans Équipe avant d’approuver sa candidature.');
    }
    const staffId = existing?.id || crypto.randomUUID();
    const password = existing ? null : crypto.randomBytes(32).toString('base64url');
    if (!existing) {
      await conn.execute(`INSERT INTO users (id, role, created_by, name, email, phone, password_hash, must_change_password, access_code, access_granted)
        VALUES (?, 'admin', ?, ?, ?, ?, ?, 1, ?, 1)`,
      [staffId, req.user.id, candidate.name, candidate.email.toLowerCase(), candidate.phone, await hashPassword(password), await freshCode()]);
    }
    await conn.execute(`INSERT INTO photographer_profiles (staff_id, logo_key) VALUES (?, ?)
      ON CONFLICT (staff_id) DO UPDATE SET logo_key = COALESCE(EXCLUDED.logo_key, photographer_profiles.logo_key)`, [staffId, candidate.logo_key]);
    await conn.execute(`UPDATE site_public_services SET team_staff = team_staff || jsonb_build_array(?::varchar)
      WHERE id = 1 AND NOT team_staff @> jsonb_build_array(?::varchar)`, [staffId, staffId]);
    await conn.execute('UPDATE photographer_applications SET approved_staff_id = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ?', [staffId, id]);
    return { staffId, password, name: candidate.name, email: candidate.email };
  });
  let invitation = null;
  if (result.password) {
    invitation = await sendAccountActivation({ id: result.staffId, email: result.email, name: result.name });
  }
  audit(req, 'photographer.application_approved', { entity: 'user', entityId: result.staffId });
  res.json({ staffId: result.staffId, invitation });
});

router.get('/subscriptions', requirePlatformOwner, async (_req, res) => {
  const subscriptions = await query(`SELECT id,email,plan,period,amount,method,transfer_code,activated_at,expires_at
    FROM photographer_subscriptions ORDER BY activated_at NULLS FIRST, created_at DESC LIMIT 150`);
  const photographers = await query(`SELECT u.id, u.name, u.email, u.subscription_exempt AS exempt, u.subscription_suspended AS suspended,
    s.plan, s.period, s.activated_at, s.expires_at,
    CASE WHEN u.subscription_suspended THEN 'suspended' WHEN u.subscription_exempt THEN 'exempt'
      WHEN s.id IS NULL THEN 'unpaid' WHEN s.expires_at <= CURRENT_TIMESTAMP THEN 'expired'
      WHEN s.expires_at <= CURRENT_TIMESTAMP + INTERVAL '7 days' THEN 'expiring' ELSE 'active' END AS status,
    CEIL(EXTRACT(EPOCH FROM (s.expires_at - CURRENT_TIMESTAMP)) / 86400)::int AS days_left
    FROM users u LEFT JOIN LATERAL (SELECT * FROM photographer_subscriptions WHERE staff_id = u.id
      AND activated_at IS NOT NULL ORDER BY activated_at DESC, id DESC LIMIT 1) s ON TRUE
    WHERE u.role = 'admin' AND u.active = 1 ORDER BY u.name, u.id`);
  const reminders = await query(`SELECT r.subscription_id, r.phase, r.status, r.attempts, r.last_error, r.sent_at, r.next_attempt_at, s.email
    FROM subscription_reminders r JOIN photographer_subscriptions s ON s.id = r.subscription_id
    ORDER BY r.next_attempt_at DESC LIMIT 100`);
  res.set('Cache-Control', 'no-store').json({
    subscriptions: subscriptions.map(row => ({ ...row, activated_at: toIso(row.activated_at), expires_at: toIso(row.expires_at) })),
    photographers: photographers.map(row => ({ ...row, activated_at: toIso(row.activated_at), expires_at: toIso(row.expires_at) })), reminders,
  });
});

router.put('/subscriptions/access/:id', requirePlatformOwner, async (req, res) => {
  const { suspended, exempt } = z.object({ suspended: z.boolean(), exempt: z.boolean() }).strict().parse(req.body);
  const [staff] = await query(`UPDATE users SET subscription_suspended = ?, subscription_exempt = ?
    WHERE id = ? AND role = 'admin' RETURNING id`, [suspended, exempt, uuid.parse(req.params.id)]);
  if (!staff) throw httpError(404, 'Photographe introuvable.');
  audit(req, 'subscription.access', { entity: 'user', entityId: staff.id, details: { suspended, exempt } });
  res.json({ ok: true });
});

router.put('/subscriptions/:id/activate', requirePlatformOwner, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const subscription = await transaction(async conn => {
    const [[row]] = await conn.execute('SELECT * FROM photographer_subscriptions WHERE id = ? FOR UPDATE', [id]);
    if (!row) throw httpError(404, 'Abonnement introuvable.');
    if (row.activated_at) return row;

    await conn.execute('SELECT pg_advisory_xact_lock(hashtext(?))', [row.email.toLowerCase()]);
    const [[existing]] = await conn.execute('SELECT id, role, active, name FROM users WHERE lower(email) = ? FOR UPDATE', [row.email.toLowerCase()]);
    if (existing && (!existing.active || !STAFF_ROLES.includes(existing.role))) throw httpError(409, 'Cet e-mail appartient deja a un autre compte.');
    const staff = existing || { id: crypto.randomUUID(), name: row.email.split('@')[0] };
    const password = existing ? null : crypto.randomBytes(32).toString('base64url');
    if (!existing) {
      await conn.execute(`INSERT INTO users (id, role, created_by, name, email, password_hash, must_change_password, access_code, access_granted)
        VALUES (?, 'admin', ?, ?, ?, ?, 1, ?, 1)`,
        [staff.id, req.user.id, staff.name, row.email.toLowerCase(), await hashPassword(password), await freshCode()]);
      await conn.execute('INSERT INTO photographer_profiles (staff_id) VALUES (?) ON CONFLICT DO NOTHING', [staff.id]);
      await conn.execute(`UPDATE site_public_services SET team_staff = team_staff || jsonb_build_array(?::varchar),
        booking_staff = booking_staff || jsonb_build_array(?::varchar) WHERE id = 1`, [staff.id, staff.id]);
    }
    const [[updated]] = await conn.execute(`UPDATE photographer_subscriptions SET staff_id = ?, activated_at = CURRENT_TIMESTAMP,
      expires_at = GREATEST(CURRENT_TIMESTAMP, COALESCE((SELECT MAX(expires_at) FROM photographer_subscriptions WHERE staff_id = ? AND plan = ?), CURRENT_TIMESTAMP))
      + CASE WHEN period = 'year' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END
      WHERE id = ? RETURNING id, plan, period, expires_at`, [staff.id, staff.id, row.plan, id]);
    return { ...updated, invitationUser: password ? { id: staff.id, name: staff.name, email: row.email, password } : null };
  });
  let invitation = null;
  if (subscription.invitationUser) {
    const user = subscription.invitationUser;
    invitation = await sendAccountActivation(user);
  }
  audit(req, 'subscription.activate', { entity: 'subscription', entityId: id });
  res.json({ id: subscription.id, plan: subscription.plan, expiresAt: subscription.expires_at, invitation });
});

router.post('/team/:id/activation', requirePlatformOwner, async (req, res) => {
  const [user] = await query("SELECT id, name, email FROM users WHERE id = ? AND active = 1 AND role = 'admin' AND must_change_password = 1", [uuid.parse(req.params.id)]);
  if (!user) throw httpError(404, 'Compte en attente introuvable.');
  res.json({ invitation: await sendAccountActivation(user) });
});

router.post('/backups/verify', requirePlatformOwner, async (req, res) => {
  const { key } = z.object({ key: z.string().max(200) }).strict().parse(req.body);
  res.json(await verifyBackup(key));
});
