import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, utcStamp, toIso, transaction } from '../db.js';
import { accountSecurity, createMfaChallenge } from './account-security.js';
import { requireRecentAuth } from '../middleware/recent-auth.js';
import { httpError } from '../lib/errors.js';
import { publicUser, getPermissions } from '../lib/data.js';
import { config } from '../config.js';
import { sendMail, mailConfigured } from '../lib/mailer.js';
import { resetLinkEmail, signupEmail, studioResetEmail } from '../lib/emails.js';
import { audit } from '../lib/audit.js';
import { upload, storeAvatar, removeKeys } from '../lib/storage.js';
import { forgetSession, revokeSessions } from '../lib/sessions.js';
import { pushLater } from '../lib/push.js';
import { issueSession, clearSession, requireAuth, requireRole, requireStaff, issueStudioUnlock, studioUnlocked } from '../middleware/auth.js';
import { codeRule, freshCode } from '../lib/accessCode.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';

export const BCRYPT_COST = 12;
export const passwordRule = z
  .string()
  .min(12, 'Choisissez un mot de passe ou une phrase d’au moins 12 caractères.')
  .max(200, 'Mot de passe trop long.')
  .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Ce mot de passe contient trop de caractères pour être enregistré en sécurité.');

const router = Router();
router.use(accountSecurity);

// Max 10 tentatives ratées par compte et par connexion internet, toutes les 15 minutes.
// Compté par « connexion + e-mail » et seulement sur les échecs : plusieurs clients derrière la même
// connexion (téléphone, wifi partagé) ne se bloquent plus entre eux.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip}|${String(req.body?.email || '').trim().toLowerCase()}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop de tentatives pour ce compte. Réessayez dans 15 minutes ou utilisez « Mot de passe oublié ».' },
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('E-mail ou mot de passe incorrect.').max(190),
  password: z.string().min(1, 'E-mail ou mot de passe incorrect.').max(200),
  remember: z.boolean().optional(),
});

// Hash factice : la réponse prend le même temps que l'e-mail existe ou non.
const DUMMY_HASH = `$2a$12$${'A'.repeat(53)}`;

router.post('/login', loginLimiter, async (req, res) => {
  const { email, password, remember, code } = loginSchema.parse(req.body);
  const [user] = await query('SELECT * FROM users WHERE email = ?', [email]);
  const valid = await verifyPassword(password, user?.password_hash || DUMMY_HASH);
  if (!user || !valid) {
    audit(req, 'auth.login_failed', { userId: user?.id ?? null, details: { email } });
    throw httpError(401, 'E-mail ou mot de passe incorrect.');
  }
  if (!user.active) {
    audit(req, 'auth.login_blocked', { userId: user.id });
    throw httpError(403, 'Ce compte est en pause. Contactez votre photographe.');
  }

  if (user.must_change_password && ['owner', 'admin'].includes(user.role) && password === '12345678') {
    throw httpError(403, 'Activez votre compte avec votre lien personnel ou utilisez « Mot de passe oublié ».');
  }
  if (user.mfa_secret) return res.json(await createMfaChallenge(user, remember));

  if (code && user.role === 'client') {
    const [staff] = await query("SELECT id, name, sender_name FROM users WHERE access_code = ? AND role IN ('owner', 'admin') AND active = 1", [code]);
    if (staff) {
      await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [user.id, staff.id]);
      await query('UPDATE users SET access_granted = 1 WHERE id = ?', [user.id]);
      user.access_granted = 1;
      pushLater(staff.id, {
        title: 'Client rattaché',
        body: `${user.name} a rejoint votre studio avec votre lien d'invitation.`,
        url: '/Kentralabsadmin',
        tag: `client-${user.id}`,
      });
    }
  }
  await query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?', [user.id]);
  audit(req, 'auth.login', { userId: user.id });
  await issueSession(res, user, remember, req);
  res.json({ user: publicUser(user) });
});

// ---------- Options publiques de la page de connexion ----------
router.get('/options', async (req, res) => {
  res.json({ signup: (await getPermissions()).signup });
});

// ---------- Vérification d'un code d'invitation photographe ----------
router.get('/invite/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!code || code.length < 2 || code.length > 4) return res.json({ valid: false });
  const [staff] = await query("SELECT id, name, sender_name FROM users WHERE access_code = ? AND role IN ('owner', 'admin') AND active = 1", [code]);
  if (!staff) return res.json({ valid: false });
  res.json({
    valid: true,
    code,
    photographerName: staff.sender_name || staff.name,
  });
});

// ---------- Créer un compte (inscription libre ou via lien photographe) ----------
// Le nouveau compte est un client. S'il s'inscrit avec le lien d'un photographe (code d'accès),
// il est directement rattaché à lui et activé (access_granted = 1).
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop de comptes créés depuis cette connexion. Réessayez plus tard.' },
});

router.post('/signup', signupLimiter, async (req, res) => {
  const data = z
    .object({
      name: z.string().trim().min(2, 'Entrez votre nom complet.').max(120),
      email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190),
      phone: z.string().trim().max(40).optional().transform((v) => v || null),
      password: passwordRule,
      code: z.string().trim().toUpperCase().optional(),
    })
    .parse(req.body);

  let staff = null;
  if (data.code) {
    [staff] = await query("SELECT id, name, sender_name FROM users WHERE access_code = ? AND role IN ('owner', 'admin') AND active = 1", [data.code]);
  }

  const permissions = await getPermissions();
  if (!permissions.signup && !staff) {
    throw httpError(403, 'La création de compte est fermée. Utilisez le lien d’invitation de votre photographe.');
  }

  const [exists] = await query('SELECT id FROM users WHERE email = ?', [data.email]);
  if (exists) throw httpError(409, 'Un compte existe déjà avec cet e-mail. Connectez-vous ou utilisez « Mot de passe oublié ».');
  const id = crypto.randomUUID();
  const hash = await hashPassword(data.password);
  const accessGranted = staff ? 1 : 0;
  const createdBy = staff ? staff.id : null;

  await query(
    "INSERT INTO users (id, role, name, email, phone, password_hash, last_login_at, access_granted, created_by) VALUES (?, 'client', ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)",
    [id, data.name, data.email, data.phone, hash, accessGranted, createdBy],
  );

  if (staff) {
    await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [id, staff.id]);
    pushLater(staff.id, {
      title: 'Nouveau client',
      body: `${data.name} a rejoint votre studio avec votre lien d'invitation.`,
      url: '/Kentralabsadmin',
      tag: `client-${id}`,
    });
  }

  audit(req, 'auth.signup', { userId: id, details: { email: data.email, photographerId: staff?.id || null } });
  const [user] = await query('SELECT * FROM users WHERE id = ?', [id]);
  sendMail({ to: user.email, userId: user.id, kind: 'welcome', ...signupEmail(user) });
  await issueSession(res, user, false, req);
  res.status(201).json({ user: publicUser(user) });
});

// ---------- Code du photographe (clients inscrits seuls) ----------
// Peu de combinaisons possibles : essais limités par compte et par connexion.
const codeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  keyGenerator: (req) => `${req.user?.id || 'anon'}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop d’essais. Réessayez dans une heure ou demandez le bon code à votre photographe.' },
});

// Plafond par connexion aussi : sinon créer plusieurs comptes (5 par heure) contournerait la limite par compte.
const codeIpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop d’essais depuis cette connexion. Réessayez plus tard.' },
});

router.post('/access-code', requireAuth, codeIpLimiter, codeLimiter, async (req, res) => {
  if (req.user.role !== 'client' || req.user.access_granted) throw httpError(400, 'Votre accès est déjà actif.');
  const { code } = z.object({ code: codeRule }).parse(req.body);
  const [staff] = await query("SELECT id, name FROM users WHERE access_code = ? AND role IN ('owner', 'admin') AND active = 1", [code]);
  if (!staff) {
    audit(req, 'auth.code_failed');
    throw httpError(400, 'Code incorrect. Vérifiez-le auprès de votre photographe.');
  }
  await query('UPDATE users SET created_by = ?, access_granted = 1 WHERE id = ? AND access_granted = 0', [staff.id, req.user.id]);
  await query('INSERT INTO client_photographers (client_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [req.user.id, staff.id]);
  audit(req, 'auth.code_ok', { details: { photographer: staff.id } });
  // Le compte entre tout de suite dans les « Clients » de ce photographe : on le prévient.
  pushLater(staff.id, { title: 'Nouveau client', body: `${req.user.name} vous a ajouté comme photographe.`, url: '/Kentralabsadmin', tag: `client-${req.user.id}` });
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
});

// Le membre de l'équipe change son propre code (2 à 4 caractères, unique).
router.patch('/my-code', requireRole('owner', 'admin'), async (req, res) => {
  const { code } = z.object({ code: codeRule }).parse(req.body);
  const [used] = await query('SELECT id FROM users WHERE access_code = ? AND id <> ?', [code, req.user.id]);
  if (used) throw httpError(409, 'Ce code est déjà utilisé par quelqu’un d’autre. Choisissez-en un autre.');
  await query('UPDATE users SET access_code = ? WHERE id = ?', [code, req.user.id]);
  audit(req, 'profile.code_change');
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
});

// ---------- Mot de passe du studio (équipe) ----------
const studioLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  keyGenerator: (req) => `${req.user?.id || 'anon'}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop d’essais. Réessayez dans 15 minutes.' },
});
const studioRule = z.string().min(6, 'Le mot de passe du studio doit contenir au moins 6 caractères.').max(200, 'Mot de passe trop long.');

router.get('/studio', requireStaff, async (req, res) => {
  const [row] = await query('SELECT studio_password_hash FROM users WHERE id = ?', [req.user.id]);
  res.json({ hasPassword: !!row.studio_password_hash, unlocked: studioUnlocked(req) });
});

router.post('/studio/unlock', requireStaff, studioLimiter, async (req, res) => {
  const { password } = z.object({ password: z.string().min(1, 'Entrez le mot de passe du studio.').max(200) }).parse(req.body);
  const [row] = await query('SELECT studio_password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!row.studio_password_hash) throw httpError(400, 'Créez d’abord le mot de passe de votre studio.');
  if (!(await verifyPassword(password, row.studio_password_hash))) {
    audit(req, 'studio.unlock_failed');
    throw httpError(401, 'Mot de passe du studio incorrect.');
  }
  audit(req, 'studio.unlock');
  issueStudioUnlock(res, req.user);
  res.json({ ok: true });
});

// Création (avec le mot de passe de connexion, pour prouver que c'est bien la personne) ou changement
// (avec l'actuel mot de passe du studio). Déverrouille le studio dans les deux cas.
router.post('/studio/password', requireStaff, studioLimiter, async (req, res) => {
  const { current, login, password } = z.object({
    current: z.string().max(200).optional(),
    login: z.string().max(200).optional(),
    password: studioRule,
  }).parse(req.body);
  const [row] = await query('SELECT password_hash, studio_password_hash FROM users WHERE id = ?', [req.user.id]);
  if (row.studio_password_hash) {
    if (!current || !(await verifyPassword(current, row.studio_password_hash))) throw httpError(400, 'Mot de passe actuel du studio incorrect.');
  } else if (!login || !(await verifyPassword(login, row.password_hash))) {
    throw httpError(400, 'Mot de passe de connexion incorrect.');
  }
  if (await verifyPassword(password, row.password_hash)) throw httpError(400, 'Choisissez un mot de passe du studio différent de votre mot de passe de connexion.');
  await query('UPDATE users SET studio_password_hash = ? WHERE id = ?', [await hashPassword(password), req.user.id]);
  audit(req, row.studio_password_hash ? 'studio.password_change' : 'studio.password_create');
  issueStudioUnlock(res, req.user);
  res.json({ ok: true });
});

// ---------- Mot de passe oublié ----------
const RESET_MINUTES = 60;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Trop de demandes. Réessayez dans 15 minutes.' },
});

// Réponse identique que l'e-mail existe ou non (on ne révèle pas qui a un compte).
router.post('/forgot', resetLimiter, async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(190) }).parse(req.body);
  const [user] = await query('SELECT * FROM users WHERE email = ? AND active = 1', [email]);
  if (user) {
    const token = crypto.randomBytes(32).toString('base64url');
    await query("UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL AND kind = 'login'", [user.id]);
    await query(
      `INSERT INTO password_resets (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`,
      [crypto.randomUUID(), user.id, sha256(token), utcStamp(new Date(Date.now() + RESET_MINUTES * 60000))],
    );
    audit(req, 'auth.reset_request', { userId: user.id });
    await sendMail({
      to: user.email, userId: user.id, kind: 'password_reset',
      ...resetLinkEmail({ name: user.name, url: `${config.appUrl}/login#reset=${token}` }),
    });
  }
  res.json({ ok: true, message: 'Si un compte existe avec cet e-mail, un lien vient de lui être envoyé.' });
});

router.post('/reset', resetLimiter, async (req, res) => {
  const { token, password } = z.object({ token: z.string().min(20).max(200), password: passwordRule }).parse(req.body);
  const hash = await hashPassword(password);
  const user = await transaction(async conn => {
    const [[reset]] = await conn.execute("SELECT * FROM password_resets WHERE token_hash = ? AND kind = 'login' AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP FOR UPDATE", [sha256(token)]);
    if (!reset) throw httpError(400, 'Ce lien est expiré ou déjà utilisé. Demandez un nouveau lien.');
    const [[active]] = await conn.execute('SELECT id FROM users WHERE id = ? AND active = 1 FOR UPDATE', [reset.user_id]);
    if (!active) throw httpError(403, 'Ce compte est en pause.');
    await conn.execute('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = ?', [reset.id]);
    const [[updated]] = await conn.execute(`UPDATE users SET password_hash = ?, must_change_password = 0,
      token_version = token_version + 1, studio_password_hash = NULL WHERE id = ? RETURNING *`, [hash, reset.user_id]);
    return updated;
  });
  await revokeSessions(user.id);
  audit(req, 'auth.reset_done', { userId: user.id });
  if (user.mfa_secret) return res.json(await createMfaChallenge(user));
  await issueSession(res, user, false, req, { revokeOthers: true });
  res.json({ user: publicUser(user) });
});

// Mot de passe du studio oublié : un lien valable 1 heure part vers l'e-mail du compte (jamais vers une autre adresse).
// Il faut être connecté ET avoir ce lien : l'un sans l'autre ne suffit pas.
const maskEmail = (e) => e.replace(/^(.).*(@.*)$/, (m, a, b) => `${a}***${b}`);

router.post('/studio/forgot', requireStaff, resetLimiter, async (req, res) => {
  const token = crypto.randomBytes(32).toString('base64url');
  await query("UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL AND kind = 'studio'", [req.user.id]);
  await query(
    "INSERT INTO password_resets (id, user_id, token_hash, expires_at, kind) VALUES (?, ?, ?, ?, 'studio')",
    [crypto.randomUUID(), req.user.id, sha256(token), utcStamp(new Date(Date.now() + RESET_MINUTES * 60000))],
  );
  audit(req, 'studio.reset_request');
  const url = `${config.appUrl}/admin?studio-reset=${token}`;
  const mail = await sendMail({ to: req.user.email, userId: req.user.id, kind: 'studio_reset', ...studioResetEmail({ name: req.user.name, url }) });
  if (!mailConfigured() && !config.isProd) console.log(`[dev] Lien mot de passe studio pour ${req.user.email} : ${url}`);
  res.json({ ok: true, sent: mail.status === 'sent', email: maskEmail(req.user.email) });
});

router.post('/studio/reset', requireStaff, studioLimiter, async (req, res) => {
  const { token, password } = z.object({ token: z.string().min(20).max(200), password: studioRule }).parse(req.body);
  const [reset] = await query(
    "SELECT * FROM password_resets WHERE token_hash = ? AND kind = 'studio' AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP",
    [sha256(token)],
  );
  if (!reset || reset.user_id !== req.user.id) throw httpError(400, 'Ce lien n’est plus valable. Demandez-en un nouveau depuis l’écran du studio.');
  const [row] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (await verifyPassword(password, row.password_hash)) throw httpError(400, 'Choisissez un mot de passe du studio différent de votre mot de passe de connexion.');
  await query('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = ?', [reset.id]);
  await query('UPDATE users SET studio_password_hash = ? WHERE id = ?', [await hashPassword(password), req.user.id]);
  audit(req, 'studio.reset_done');
  issueStudioUnlock(res, req.user);
  res.json({ ok: true });
});

// Cloche ouverte : tout ce qui précède est marqué comme vu.
router.post('/notifications/seen', requireAuth, async (req, res) => {
  const [row] = await query('UPDATE users SET notifications_seen_at = CURRENT_TIMESTAMP WHERE id = ? RETURNING notifications_seen_at', [req.user.id]);
  res.json({ seenAt: toIso(row.notifications_seen_at) });
});

// ---------- Appareils connectés : les voir et les déconnecter ----------
router.get('/sessions', requireAuth, async (req, res) => {
  await query("DELETE FROM user_sessions WHERE user_id = ? AND (created_at < CURRENT_TIMESTAMP - INTERVAL '45 days' OR revoked_at < CURRENT_TIMESTAMP - INTERVAL '7 days')", [req.user.id]).catch(() => {});
  const rows = await query('SELECT id, device, ip, created_at, last_seen_at FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC', [req.user.id]);
  const iso = (v) => `${String(v).replace(' ', 'T').replace(/Z$/, '')}Z`;
  res.set('Cache-Control', 'no-store').json({ sessions: rows.map((r) => ({ id: r.id, device: r.device || 'Appareil', ip: r.ip || '', createdAt: iso(r.created_at), lastSeenAt: iso(r.last_seen_at), current: r.id === req.sessionId })) });
});

router.post('/sessions/revoke-others', requireAuth, async (req, res) => {
  const n = await revokeSessions(req.user.id, req.sessionId || null);
  // Les connexions plus anciennes que cette fonction (sans session) sont coupées aussi.
  await query('UPDATE users SET legacy_revoked_at = CURRENT_TIMESTAMP WHERE id = ?', [req.user.id]);
  audit(req, 'auth.sessions_revoke_others', { details: { count: n } });
  res.json({ revoked: n });
});

router.delete('/sessions/:id', requireAuth, async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const done = await query('UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND revoked_at IS NULL', [id, req.user.id]);
  if (!done.affectedRows) throw httpError(404, 'Appareil introuvable.');
  forgetSession(id);
  audit(req, 'auth.session_revoke');
  if (id === req.sessionId) clearSession(res);
  res.status(204).end();
});

router.post('/logout', async (req, res) => {
  if (req.user) audit(req, 'auth.logout');
  if (req.sessionId) { await query('UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [req.sessionId, req.user.id]).catch(() => {}); forgetSession(req.sessionId); }
  clearSession(res);
  res.status(204).end();
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

// ---------- Profil (tout compte connecté) ----------
// L'e-mail sert d'identifiant : seul le studio peut le modifier.
const profileSchema = z.object({
  name: z.string().trim().min(1, 'Le nom est obligatoire.').max(120),
  phone: z.string().trim().max(40).optional().transform((v) => v || null),
  // Photographes : nom affiché comme expéditeur de leurs e-mails (vide = nom du compte).
  senderName: z.string().trim().max(80).optional(),
  // Photographes : coordonnées montrées à leurs clients.
  whatsapp: z.string().trim().max(40).optional(),
  website: z.string().trim().max(200).optional(),
  instagram: z.string().trim().max(80).optional(),
  address: z.string().trim().max(200).optional(),
  bio: z.string().trim().max(500).optional(),
  // Photographes : où le client envoie son paiement (affiché sur les factures).
  moncash: z.string().trim().max(40).optional(),
  natcash: z.string().trim().max(40).optional(),
  payNote: z.string().trim().max(300).optional(),
  // Photographes : en-tête de leurs fiches (vide = « KentraPix ») et métier affiché dessus (vide = « Photographe »).
  docTitle: z.string().trim().max(80).optional(),
  docSubtitle: z.string().trim().max(80).optional(),
  jobTitle: z.string().trim().max(60).optional(),
});

// Adresse de site : https:// ajouté si absent ; refus de tout autre schéma (javascript:…).
const cleanWebsite = (v) => {
  if (!v) return null;
  const url = v.toLowerCase().startsWith('http://') || v.toLowerCase().startsWith('https://') ? v : `https://${v}`;
  try { return ['http:', 'https:'].includes(new URL(url).protocol) ? url : null; } catch { return null; }
};
// Identifiant Instagram : accepte « @nom » ou le lien du profil.
const cleanInstagram = (v) => {
  if (!v) return null;
  const handle = v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0].replace(/[^A-Za-z0-9._]/g, '');
  return handle || null;
};

router.patch('/profile', requireRole(), (req, res, next) => {
  if (['owner', 'admin'].includes(req.user.role)) {
    const fields = { moncash: 'moncash_number', natcash: 'natcash_number', payNote: 'pay_note' };
    const changed = Object.entries(fields).some(([input, column]) => req.body?.[input] !== undefined && String(req.body[input] || '').trim() !== String(req.user[column] || '').trim());
    if (changed) return requireRecentAuth(req, res, next);
  }
  next();
}, async (req, res) => {
  const {
    name, phone, senderName, whatsapp, website, instagram, address, bio, moncash, natcash, payNote,
    docTitle, docSubtitle, jobTitle,
  } = profileSchema.parse(req.body);
  const staff = ['owner', 'admin'].includes(req.user.role);
  const sender = staff && senderName !== undefined ? senderName || null : req.user.sender_name ?? null;
  await query('UPDATE users SET name = ?, phone = ?, sender_name = ? WHERE id = ?', [name, phone, sender, req.user.id]);
  if (staff) {
    await query('UPDATE users SET whatsapp = ?, website = ?, instagram = ?, address = ?, bio = ? WHERE id = ?', [
      whatsapp || null, cleanWebsite(website), cleanInstagram(instagram), address || null, bio || null, req.user.id,
    ]);
    if (moncash !== undefined || natcash !== undefined || payNote !== undefined) {
      await query('UPDATE users SET moncash_number = ?, natcash_number = ?, pay_note = ? WHERE id = ?', [moncash || null, natcash || null, payNote || null, req.user.id]);
    }
    if (docTitle !== undefined || docSubtitle !== undefined || jobTitle !== undefined) {
      await query('UPDATE users SET doc_title = ?, doc_subtitle = ?, job_title = ? WHERE id = ?', [docTitle || null, docSubtitle || null, jobTitle || null, req.user.id]);
    }
  }
  audit(req, 'profile.update');
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
});

router.post('/avatar', requireRole(), upload.single('avatar'), async (req, res) => {
  if (!req.file) throw httpError(400, 'Choisissez une image.');
  const key = await storeAvatar(req.file);
  const [old] = await query('SELECT avatar_key FROM users WHERE id = ?', [req.user.id]);
  await query('UPDATE users SET avatar_key = ? WHERE id = ?', [key, req.user.id]);
  await removeKeys([old?.avatar_key]);
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
});

router.delete('/avatar', requireRole(), async (req, res) => {
  const [old] = await query('SELECT avatar_key FROM users WHERE id = ?', [req.user.id]);
  await query('UPDATE users SET avatar_key = NULL WHERE id = ?', [req.user.id]);
  await removeKeys([old?.avatar_key]);
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
});

const changeSchema = z.object({
  currentPassword: z.string().min(1, 'Entrez votre mot de passe actuel.').max(200),
  newPassword: passwordRule,
});

router.post('/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = changeSchema.parse(req.body);
  if (currentPassword === newPassword) throw httpError(400, 'Choisissez un mot de passe différent de l’actuel.');
  const [row] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await verifyPassword(currentPassword, row.password_hash))) throw httpError(400, 'Mot de passe actuel incorrect.');

  const hash = await hashPassword(newPassword);
  // token_version + 1 : déconnecte les autres appareils.
  await query(
    'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?',
    [hash, req.user.id],
  );
  audit(req, 'auth.password_change');
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  await issueSession(res, user, false, req, { revokeOthers: true });
  res.json({ user: publicUser(user) });
});

export default router;
