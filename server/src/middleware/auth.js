import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import crypto from 'node:crypto';
import { httpError } from '../lib/errors.js';
import { createSession, sessionAlive, revokeSessions } from '../lib/sessions.js';

export const SESSION_COOKIE = 'kp_session';

const cookieOptions = () => ({
  httpOnly: true, // inaccessible au JavaScript de la page
  secure: config.isProd, // HTTPS obligatoire en production
  // « lax » : le cookie suit un lien cliqué depuis un e-mail (le client reste connecté), mais il ne part
  // jamais avec une requête montée depuis un autre site. Les écritures de l'API sont en plus filtrées
  // par corsGate (middleware/security.js), qui refuse tout ce qui ne vient pas de ce site.
  sameSite: 'lax',
  path: '/',
});

/** Ouvre une session : cookie signé + une ligne « appareil connecté » (visible dans le profil). revokeOthers : coupe les autres appareils. */
export async function issueSession(res, user, remember = false, req = null, { revokeOthers = false } = {}) {
  const preserveStudio = req?.user?.id === user.id && studioUnlocked(req);
  const days = remember ? 30 : config.sessionDays;
  const sid = req ? await createSession(req, user.id) : undefined;
  const token = jwt.sign({ sub: user.id, role: user.role, v: user.token_version, mfa: req?.mfaVerified === true, ...(sid ? { sid } : {}) }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: `${days}d`,
  });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: days * 24 * 60 * 60 * 1000 });
  if (preserveStudio) issueStudioUnlock(res, user);
  if (revokeOthers && sid) await revokeSessions(user.id, sid);
  return sid;
}

export function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  res.clearCookie(STUDIO_COOKIE, cookieOptions());
  res.clearCookie('kp_reauth', cookieOptions());
}

// ---------- Mot de passe du studio ----------
// Après la connexion, un membre de l'équipe doit encore saisir le mot de passe de son studio.
// La preuve est un cookie signé de 12 h, lié au compte et à la version de son mot de passe.
export const STUDIO_COOKIE = 'kp_studio';
const STUDIO_HOURS = 12;

export function issueStudioUnlock(res, user) {
  const token = jwt.sign({ sub: user.id, v: user.token_version, studio: 1 }, config.jwtSecret, { algorithm: 'HS256', expiresIn: `${STUDIO_HOURS}h` });
  res.cookie(STUDIO_COOKIE, token, { ...cookieOptions(), maxAge: STUDIO_HOURS * 60 * 60 * 1000 });
}

export function studioUnlocked(req) {
  try {
    const p = jwt.verify(req.cookies?.[STUDIO_COOKIE], config.jwtSecret, { algorithms: ['HS256'] });
    return p.studio === 1 && p.sub === req.user?.id && p.v === req.user?.token_version;
  } catch {
    return false;
  }
}

/**
 * Lit le cookie de session et charge l'utilisateur depuis la base à chaque requête :
 * un compte désactivé ou un mot de passe changé coupe l'accès immédiatement.
 */
export async function loadUser(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    const [user] = await query(
      'SELECT id, role, name, email, phone, sender_name, avatar_key, active, must_change_password, token_version, legacy_revoked_at, notifications_seen_at, access_code, access_granted, whatsapp, website, instagram, address, bio, moncash_number, natcash_number, pay_note, doc_title, doc_subtitle, job_title, mfa_secret IS NOT NULL AS mfa_enabled FROM users WHERE id = ?',
      [payload.sub],
    );
    if (user && user.active && user.role === payload.role && user.token_version === payload.v && (!user.mfa_enabled || payload.mfa === true)) {
      req.mfaVerified = payload.mfa === true;
      if (payload.sid) {
        // Session révoquée depuis « Appareils connectés » : accès coupé tout de suite.
        if (await sessionAlive(payload.sid, user.id)) { req.user = user; req.sessionId = payload.sid; } else clearSession(res);
      } else if (user.legacy_revoked_at && payload.iat * 1000 <= new Date(`${String(user.legacy_revoked_at).replace(' ', 'T')}Z`).getTime()) {
        clearSession(res); // ancienne connexion coupée par « Déconnecter tous les autres appareils »
      } else {
        // Connexion antérieure à la liste des appareils : on la rattache à une session (identifiant tiré du cookie, donc sans doublon).
        const sid = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
        const left = Math.max(60, payload.exp - Math.floor(Date.now() / 1000));
        await createSession(req, user.id, sid, new Date(payload.iat * 1000).toISOString().slice(0, 19).replace('T', ' '));
        const fresh = jwt.sign({ sub: user.id, role: user.role, v: user.token_version, sid, mfa: payload.mfa === true }, config.jwtSecret, { algorithm: 'HS256', expiresIn: left });
        res.cookie(SESSION_COOKIE, fresh, { ...cookieOptions(), maxAge: left * 1000 });
        req.user = user; req.sessionId = sid;
      }
    } else clearSession(res);
  } catch {
    clearSession(res);
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) throw httpError(401, 'Veuillez vous connecter.');
  next();
}

export const STAFF_ROLES = ['owner', 'admin'];
export const isStaff = (user) => STAFF_ROLES.includes(user?.role);

/**
 * Exige un compte connecté, au mot de passe définitif (pas temporaire),
 * et — si précisé — l'un des rôles donnés.
 */
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) throw httpError(401, 'Veuillez vous connecter.');
  if (roles.length && !roles.includes(req.user.role)) throw httpError(403, 'Accès refusé.');
  if (req.user.must_change_password) throw httpError(403, 'Changez votre mot de passe temporaire pour continuer.');
  if (needsCode(req.user)) throw httpError(403, 'Entrez le code de votre photographe pour continuer.');
  next();
};

/** Client inscrit seul, qui n'a pas encore validé le code d'un photographe : aucun accès aux galeries. */
export const needsCode = (user) => user?.role === 'client' && !user.access_granted;

/** Pour les routes qui n'exigent que la connexion (images) : refuse aussi les clients sans code. */
export const blockPending = (req, res, next) => {
  if (needsCode(req.user)) throw httpError(403, 'Entrez le code de votre photographe pour continuer.');
  next();
};

/** Studio : propriétaire et admins. */
export const requireStaff = requireRole(...STAFF_ROLES);
/** Studio : équipe connectée ET studio déverrouillé avec son mot de passe. */
export const requireStudio = (req, res, next) => {
  requireStaff(req, res, () => {
    if (!studioUnlocked(req)) {
      const err = httpError(403, 'Entrez le mot de passe du studio pour continuer.');
      err.locked = true;
      throw err;
    }
    next();
  });
};
/** Gestion de l'équipe : propriétaire uniquement. */
export const requireOwner = requireRole('owner');
