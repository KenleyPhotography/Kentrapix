import { api, escape } from './service.js';
import { auth } from './auth.js';
import { icon } from './icons.js';

export const securitySection = () => '<div id="account-security" class="account-security"><p class="small">Chargement de la sécurité…</p></div>';

export async function bindAccountSecurity(toast, render) {
  const root = document.getElementById('account-security');
  if (!root || root.dataset.bound) return;
  root.dataset.bound = '1';
  try {
    const state = await api('/api/auth/security');
    if (!root.isConnected) return;
    const showCodes = codes => {
      root.innerHTML = `<strong>${icon('shield')} Votre compte est protégé.</strong><p class="small">Conservez ces codes dans un endroit sûr. Chaque code remplace un code de l’application une seule fois. Ils ne seront plus affichés.</p><pre class="security-recovery">${codes.map(escape).join('\n')}</pre><div class="row"><button class="btn" type="button" data-save-recovery>${icon('download')} Télécharger mes codes</button><button class="btn primary" type="button" data-close-security>J’ai conservé mes codes</button></div>`;
      root.querySelector('[data-save-recovery]').onclick = () => {
        const url = URL.createObjectURL(new Blob(['KentraPix - Codes de récupération\n\n' + codes.join('\n')], { type: 'text/plain' }));
        const link = document.createElement('a'); link.href = url; link.download = 'KentraPix-codes-recuperation.txt'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      root.querySelector('[data-close-security]').onclick = render;
    };
    root.innerHTML = `<div class="security-status"><strong>${icon('shield')} Double authentification</strong><span class="security-badge ${state.enabled ? 'is-active' : ''}">${state.enabled ? 'Activée' : 'À activer'}</span></div>
      <p class="small">${state.enabled ? `${state.recovery_remaining} code(s) de récupération disponible(s).` : 'Protégez votre compte avec une application d’authentification. Obligatoire pour les opérations sensibles du propriétaire.'}</p>
      <div class="row"><button class="btn sm" type="button" data-security-action>${state.enabled ? 'Désactiver' : 'Configurer la protection'}</button>${state.enabled ? '<button class="btn sm" type="button" data-renew-recovery>Renouveler mes codes</button>' : ''}</div><div data-security-setup></div>`;
    root.querySelector('[data-renew-recovery]')?.addEventListener('click', () => {
      const box = root.querySelector('[data-security-setup]');
      box.innerHTML = '<form class="security-form"><label>Mot de passe actuel<input name="password" type="password" autocomplete="current-password" required></label><label>Nouveau code ou code de récupération<input name="code" autocomplete="one-time-code" maxlength="40" required></label><button class="btn primary">Créer de nouveaux codes</button></form>';
      box.querySelector('form').onsubmit = async event => {
        event.preventDefault(); const button = event.currentTarget.querySelector('button'); button.disabled = true;
        try { const result = await api('/api/auth/mfa/recovery', { method: 'POST', body: Object.fromEntries(new FormData(event.currentTarget)) }); showCodes(result.recoveryCodes); }
        catch (error) { toast(error.message); button.disabled = false; }
      };
    });
    root.querySelector('[data-security-action]').onclick = () => {
      const box = root.querySelector('[data-security-setup]');
      box.innerHTML = `<form class="security-form"><label>Mot de passe actuel<input name="password" type="password" required autocomplete="current-password"></label>${state.enabled ? '<label>Nouveau code ou code de récupération<input name="code" required autocomplete="one-time-code" maxlength="40"></label>' : ''}<button class="btn primary" type="submit">Continuer</button></form>`;
      box.querySelector('input').focus();
      box.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget, button = form.querySelector('button');
        button.disabled = true;
        try {
          const values = Object.fromEntries(new FormData(form));
          if (state.enabled) {
            await api('/api/auth/mfa/disable', { method: 'POST', body: values });
            await auth.load(); toast('Double authentification désactivée.'); render(); return;
          }
          const setup = await api('/api/auth/mfa/setup', { method: 'POST', body: values });
          form.reset();
          box.innerHTML = `<p class="small">Dans votre application d’authentification, choisissez « Ajouter un compte », puis « Saisir une clé ». Nom : KentraPix. Type : basé sur le temps.</p>
            <label>Clé de configuration<input class="security-key" readonly value="${escape(setup.secret)}" aria-label="Clé de configuration"></label><button class="btn sm" type="button" data-copy-secret>${icon('copy')} Copier la clé</button>
            <form class="security-form"><label>Code à 6 chiffres<input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required maxlength="6"></label><button class="btn primary">Activer la protection</button></form>`;
          box.querySelector('[data-copy-secret]').onclick = async () => {
            try { await navigator.clipboard.writeText(setup.secret); toast('Clé copiée.'); } catch { box.querySelector('.security-key').select(); }
          };
          box.querySelector('form').onsubmit = async event => {
            event.preventDefault(); const form = event.currentTarget, submit = form.querySelector('button'); submit.disabled = true;
            try {
              const result = await api('/api/auth/mfa/enable', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
              await auth.load();
              showCodes(result.recoveryCodes);
            } catch (error) { toast(error.message); submit.disabled = false; }
          };
        } catch (error) { toast(error.message); button.disabled = false; }
      };
    };
  } catch (error) { root.textContent = error.message; }
}
