import { bookingProgress, bookingReceipt } from './booking-progress.js';
const box = document.getElementById('tracking');
const [kind, token] = location.hash.slice(1).split('/');
const labels = { pending: 'En attente', accepted: 'Acceptée', declined: 'Refusée', cancelled: 'Annulée', reviewed: 'En cours d’examen', approved: 'Approuvée', active: 'Actif', expired: 'Expiré', expiring: 'Expire bientôt', suspended: 'Suspendu' };
let pollTimer = null;
let waitForRead = false;
let loading = false;
let lastRecord = null;

const title = document.getElementById('tracking-title');
if (title) title.textContent = kind === 'reservation' ? 'Suivi de votre réservation' : kind === 'candidature' ? 'Suivi de votre candidature' : 'Suivi de votre abonnement';

function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = waitForRead && document.visibilityState === 'visible' ? setTimeout(() => load(true), 30000) : null;
}

function append(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  box.append(item);
  return item;
}

async function post(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Demande indisponible.');
  return data;
}

async function load(silent = false) {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (loading) return;
  if (!silent) box.replaceChildren();
  if (!['reservation', 'candidature', 'abonnement'].includes(kind) || !/^[a-f0-9]{64}$/.test(token || '')) {
    append('p', 'Ouvrez le lien privé obtenu lors de l’envoi de votre demande.');
    return;
  }
  loading = true;
  try {
    const record = await post('/api/public/tracking', { kind, token });
    const snapshot = JSON.stringify(record);
    waitForRead = kind === 'reservation' && record.status === 'pending' && !record.photographer_viewed;
    if (silent && snapshot === lastRecord) {
      box.querySelector('.tracking-refresh-error')?.remove();
      return;
    }
    lastRecord = snapshot;
    if (silent) box.replaceChildren();
    append('h2', record.proposed_date ? 'Autre créneau proposé' : labels[record.status] || record.status);
    if (kind === 'reservation') {
      const receipt = document.createElement('div');
      receipt.innerHTML = bookingReceipt(!!record.photographer_viewed);
      box.append(receipt.firstElementChild);
      const progress = document.createElement('div');
      progress.innerHTML = bookingProgress({ status: record.status, sessionCompleted: !!record.session_completed_at, delivered: !!record.delivered_at });
      box.append(progress);
    }
    append('p', 'Référence : ' + token.slice(-10).toUpperCase());
    if (record.plan) append('p', `Kentra Pix ${record.plan === 'studio' ? 'Studio' : 'Portfolio'} · ${record.amount} GDS · ${record.period === 'year' ? 'Annuel' : 'Mensuel'}`);
    if (record.expires_at) append('p', 'Échéance : ' + record.expires_at.slice(0, 10));
    if (record.plan && ['expired', 'expiring', 'pending'].includes(record.status)) {
      const renew = append('a', 'Payer ou renouveler mon abonnement');
      renew.href = '/tarifs#souscrire';
    }
    if (record.wished_date) append('p', 'Date demandée : ' + record.wished_date + ' à ' + record.wished_time);
    if (record.proposed_date) {
      append('p', 'Proposition : ' + record.proposed_date + ' à ' + record.proposed_time);
      const status = append('p', '');
      const buttons = [true, false].map(accept => {
        const button = append('button', accept ? 'Choisir cette date' : 'Refuser la proposition');
        button.className = 'pf-btn';
        button.onclick = async () => {
          buttons.forEach(item => { item.disabled = true; });
          try {
            await post('/api/public/tracking/respond', { token, accept });
            await load();
          } catch (error) { status.textContent = error.message; }
          finally { buttons.forEach(item => { item.disabled = false; }); }
        };
        return button;
      });
    }
  } catch (error) {
    if (silent) {
      let note = box.querySelector('.tracking-refresh-error');
      if (!note) {
        note = append('p', error.message);
        note.className = 'tracking-refresh-error';
      } else note.textContent = error.message;
    } else append('p', error.message);
  }
  finally {
    loading = false;
    schedulePoll();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && waitForRead) load(true);
  else { clearTimeout(pollTimer); pollTimer = null; }
});

load();
