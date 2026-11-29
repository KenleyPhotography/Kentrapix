import { service, escape } from './service.js';
import { auth } from './auth.js';
import { icon } from './icons.js';

export function subscriptionCard() {
  const access = service.data.subscriptionAccess;
  if (!access || auth.session()?.role !== 'admin') return '';
  const active = access.portfolio && !access.subscription_suspended;
  const title = access.subscription_exempt ? 'Accès offert' : access.subscription_suspended ? 'Abonnement suspendu' : !active ? 'Abonnement à renouveler' : access.days_left <= 7 ? 'Votre abonnement arrive à échéance' : 'Votre abonnement est actif';
  const expiry = access.expires_at ? new Date(access.expires_at).toLocaleDateString('fr-FR', { timeZone: 'America/Port-au-Prince', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  return `<section class="subscription-card ${active ? 'is-active' : 'is-paused'}"><span class="subscription-symbol">${icon('calendar')}</span><div><p class="eyebrow">MON ABONNEMENT KENTRAPIX</p><h2>${title}</h2><p>${access.plan ? escape(access.plan === 'studio' ? 'Forfait Studio' : 'Forfait Portfolio') : 'Aucun forfait activé'}${expiry ? ' · échéance le ' + escape(expiry) : ''}${access.days_left > 0 && !access.subscription_exempt ? ' · ' + access.days_left + ' jour(s) restant(s)' : ''}</p>${Number(access.pending_payments) > 0 ? '<p class="small">Paiement reçu pour vérification · en attente du propriétaire.</p>' : ''}</div><a class="btn primary" href="/tarifs#souscrire">${icon('wallet')} Payer ou renouveler</a></section>`;
}

export function pausedAccessBanner() {
  const paused = service.data.pausedPhotographers || [];
  if (!paused.length) return '';
  return `<section class="paused-access" role="status">${icon('shieldOff')}<div><strong>Certains services sont temporairement en pause.</strong><p>Contactez ${paused.map(person => escape(person.studio || person.name)).join(', ')} pour le renouvellement. Les galeries de vos autres photographes restent accessibles.</p><button class="text-link" data-nav="Photographers">Voir mes photographes</button></div></section>`;
}
