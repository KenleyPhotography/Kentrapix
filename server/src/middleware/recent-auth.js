import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';
const options = () => ({ httpOnly: true, secure: config.isProd, sameSite: 'strict', path: '/' });
export function issueRecentAuth(req, res) {
  const token = jwt.sign({ sub: req.user.id, v: req.user.token_version, sid: req.sessionId, purpose: 'reauth' }, config.jwtSecret,
    { algorithm: 'HS256', expiresIn: '5m' });
  res.cookie('kp_reauth', token, { ...options(), maxAge: 300_000 });
}
export function requireRecentAuth(req, res, next) {
  if (req.user?.role === 'owner' && !req.user.mfa_enabled) {
    const error = httpError(403, 'Activez la double authentification dans Profil avant cette opération.');
    error.securitySetupRequired = true; throw error;
  }
  try {
    const token = jwt.verify(req.cookies?.kp_reauth || '', config.jwtSecret, { algorithms: ['HS256'] });
    if (token.purpose === 'reauth' && token.sub === req.user?.id && token.v === req.user.token_version && token.sid && token.sid === req.sessionId) return next();
  } catch {}
  const error = httpError(403, 'Confirmez votre identité pour continuer.'); error.reauthRequired = true; throw error;
}
