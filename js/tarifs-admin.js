import { api, escape } from './service.js';
import { icon } from './icons.js';
import { bindSubscriptions } from './subscription-management.js';

export async function bindTarifsAdmin(root, toast) {
  if (!root) return;
  root.innerHTML = '<h2>Tarifs & Abonnements</h2><p role="status">Chargement…</p>';

  try {
    const { settings = {} } = await api('/api/admin/booking-operations').catch(() => ({ settings: {} }));

    root.innerHTML = `
      <div class="tarifs-admin-header">
        <div>
          <h2>Tarification & Abonnements KentraPix</h2>
          <p>Gérez les forfaits de la plateforme, les numéros de transfert MonCash/NatCash et validez les abonnements des photographes.</p>
        </div>
        <a class="btn primary" href="/tarifs" target="_blank">${icon('eye')} Voir la page publique des tarifs </a>
      </div>

      <div class="tarifs-plans-summary">
        <article class="tarifs-plan-card">
          <div class="row between">
            <span class="pill is-draft">Forfait Photographe</span>
            <span class="badge">Actif</span>
          </div>
          <h3>KentraPix Portfolio</h3>
          <p class="plan-price"><strong>500 GDS</strong> / mois <span class="small">(ou 5 000 GDS / an)</span></p>
          <ul class="plan-features">
            <li>✓ Profil public et portfolio en ligne</li>
            <li>✓ Liens directs WhatsApp &amp; Instagram</li>
            <li>✓ Référencement dans l'annuaire</li>
          </ul>
        </article>

        <article class="tarifs-plan-card studio-card">
          <div class="row between">
            <span class="pill is-live">Forfait Complet</span>
            <span class="badge is-live">Recommandé</span>
          </div>
          <h3>KentraPix Studio</h3>
          <p class="plan-price"><strong>1 000 GDS</strong> / mois <span class="small">(ou 12 000 GDS / an)</span></p>
          <ul class="plan-features">
            <li>✓ Tout le forfait Portfolio inclus</li>
            <li>✓ Réservations et calendrier de séances</li>
            <li>✓ Galeries privées HD sécurisées</li>
            <li>✓ Suivi des paiements et factures clients</li>
          </ul>
        </article>
      </div>

      <section class="settings tarifs-payments-block">
        <header>
          <h3>${icon('wallet')} Numéros de paiement pour les abonnements</h3>
          <p class="small">Ces coordonnées sont affichées sur le formulaire public de paiement des forfaits (<a href="/tarifs#souscrire" target="_blank">/tarifs#souscrire</a>). Laissez un champ vide pour le masquer.</p>
        </header>

        <form class="bk-form" data-tarifs-payment-form>
          <div class="row2">
            <label>Numéro MonCash (réception des abonnements)
              <input name="moncash" type="tel" maxlength="40" placeholder="Ex: 50935022418" value="${escape(settings.moncash || '')}">
            </label>
            <label>Numéro NatCash (réception des abonnements)
              <input name="natcash" type="tel" maxlength="40" placeholder="Ex: 509..." value="${escape(settings.natcash || '')}">
            </label>
          </div>
          <div class="row2">
            <label>Nom sur le compte MonCash
              <input name="moncashName" maxlength="120" value="${escape(settings.moncashName || '')}" placeholder="Nom exact du titulaire">
            </label>
            <label>Nom sur le compte NatCash
              <input name="natcashName" maxlength="120" value="${escape(settings.natcashName || '')}" placeholder="Nom exact du titulaire">
            </label>
            <label>Acompte standard réservation (HTG)
              <input name="amount" type="number" min="0" max="10000000" value="${settings.amount || 0}">
            </label>
            <label>Frais de dossier candidature (HTG, 0 = gratuit)
              <input name="applicationAmount" type="number" min="0" max="10000000" value="${settings.applicationAmount || 0}">
            </label>
          </div>
          <button class="btn primary" type="submit">Enregistrer les coordonnées de paiement</button>
          <p role="status" data-tarifs-payment-status></p>
        </form>
      </section>

      <section class="settings tarifs-subscriptions-block" id="tarifs-subscriptions-container"></section>
    `;

    // Handle payment settings submit
    const paymentForm = root.querySelector('[data-tarifs-payment-form]');
    paymentForm.onsubmit = async event => {
      event.preventDefault();
      const button = paymentForm.querySelector('button');
      button.disabled = true;
      const data = Object.fromEntries(new FormData(paymentForm));
      try {
        await api('/api/admin/booking-operations/payment', {
          method: 'PUT',
          body: {
            moncash: data.moncash || '',
            natcash: data.natcash || '',
            moncashName: data.moncashName || '',
            natcashName: data.natcashName || '',
            amount: Number(data.amount) || 0,
            applicationAmount: Number(data.applicationAmount) || 0
          }
        });
        root.querySelector('[data-tarifs-payment-status]').textContent = 'Coordonnées de paiement mises à jour.';
        toast('Tarification & numéros enregistrés.');
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    };

    // Bind photographer subscriptions sub-module
    const subsContainer = root.querySelector('#tarifs-subscriptions-container');
    await bindSubscriptions(subsContainer, toast);

  } catch (error) {
    root.innerHTML = '<h2>Tarifs & Abonnements</h2><p role="status"></p>';
    root.querySelector('p').textContent = error.message;
  }
}
