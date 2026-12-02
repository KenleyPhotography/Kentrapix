// Avis après livraison : publication avec consentement de l'auteur et approbation du propriétaire.
import { api, escape } from './service.js';
import { icon } from './icons.js';

const fdate = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const stars = (n) => `<span class="stars" role="img" aria-label="${n} sur 5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;

// ====================================================================================================
//  Espace client
// ====================================================================================================
export const clientReviewsPage = () => '<div class="greeting"><h1>Mon avis</h1></div><p class="small review-guidance">Notez vos galeries livrées. Vous pouvez autoriser la publication de votre témoignage ; il ne sera affiché qu’après validation du propriétaire.</p><div id="rvC-root"><div class="empty small"><p>Chargement…</p></div></div>';

export async function bindClientReviews({ toast }) {
  const root = document.getElementById('rvC-root');
  if (!root) return;
  let events;
  try { events = (await api('/api/client/reviews')).events; } catch (e) { root.innerHTML = `<div class="empty"><h2>${escape(e.message)}</h2></div>`; return; }
  const draw = () => {
    if (!events.length) { root.innerHTML = '<div class="empty"><h2>Aucune galerie pour le moment</h2><p>Quand vos photos seront livrées, vous pourrez donner votre avis ici.</p></div>'; return; }
    const card = (e) => `<article class="inv-card review-card" data-ev="${e.id}">
      <header><span class="inv-ico">${icon('star')}</span><div><strong>${escape(e.name)}</strong><span>${escape(e.studio)}${e.date ? ` · ${escape(fdate(`${e.date}T12:00:00`))}` : ''}</span></div>${e.review ? '<span class="badge is-live">Envoyé</span>' : ''}</header>
      <form class="review-form" aria-label="Avis pour ${escape(e.name)}">
        <div class="star-input" role="radiogroup" aria-label="Note de 1 à 5 étoiles">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star ${e.review && n <= e.review.rating ? 'on' : ''}" data-star="${n}" role="radio" aria-checked="${e.review?.rating === n}" tabindex="${e.review?.rating === n || (!e.review && n === 1) ? '0' : '-1'}" aria-label="${n} étoile${n > 1 ? 's' : ''}">★</button>`).join('')}</div>
        <label class="review-comment">Votre commentaire<textarea name="comment" rows="3" maxlength="800" placeholder="800 caractères maximum">${escape(e.review?.comment || '')}</textarea></label>
        <label class="review-consent"><input name="publicConsent" type="checkbox" ${e.review?.publicConsent ? 'checked' : ''}><span>J’autorise l’affichage public de mon nom, de ma note, de mon commentaire, du nom du studio et de ma photo de profil si elle est renseignée. Le témoignage ne sera publié qu’après validation du propriétaire.</span></label>
        <p class="review-status small" role="status" aria-live="polite"></p>
        <div class="actions"><button class="btn sm primary" type="submit">${e.review ? 'Modifier mon avis' : 'Envoyer mon avis'}</button>${e.review ? '<button class="btn sm danger" type="button" data-review-delete>Supprimer mon avis</button>' : ''}</div>
      </form></article>`;
    root.innerHTML = `<div class="inv-grid">${events.map(card).join('')}</div>`;
    root.querySelectorAll('.review-card').forEach((c) => {
      const ev = events.find((x) => x.id === c.dataset.ev);
      let rating = ev.review?.rating || 0;
      const stars = [...c.querySelectorAll('.star')];
      const paint = (focusButton) => {
        stars.forEach((star) => {
          const value = Number(star.dataset.star);
          star.classList.toggle('on', value <= rating);
          star.setAttribute('aria-checked', String(value === rating));
          star.tabIndex = value === rating || (!rating && value === 1) ? 0 : -1;
        });
        if (focusButton) stars.find((star) => Number(star.dataset.star) === rating)?.focus();
      };
      stars.forEach((star) => {
        star.addEventListener('click', () => { rating = Number(star.dataset.star); paint(false); });
        star.addEventListener('keydown', (event) => {
          const current = Number(star.dataset.star);
          const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? Math.min(5, current + 1)
            : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? Math.max(1, current - 1)
              : event.key === 'Home' ? 1 : event.key === 'End' ? 5 : 0;
          if (!next) return;
          event.preventDefault(); rating = next; paint(true);
        });
      });
      const form = c.querySelector('form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (c.dataset.submitting) return;
        const status = c.querySelector('.review-status');
        if (!rating) { status.textContent = 'Choisissez une note de 1 à 5 étoiles.'; return; }
        c.dataset.submitting = 'true'; c.setAttribute('aria-busy', 'true');
        const buttons = [...form.querySelectorAll('button')]; buttons.forEach((button) => { button.disabled = true; });
        status.textContent = 'Envoi de votre avis…';
        try {
          const body = { eventId: ev.id, rating, comment: form.elements.comment.value, publicConsent: form.elements.publicConsent.checked };
          await api('/api/client/reviews', { method: 'PUT', body });
          ev.review = { rating, comment: body.comment.trim(), publicConsent: body.publicConsent };
          toast('Merci, votre avis a bien été enregistré.');
          draw();
        } catch (error) {
          status.textContent = error.message || 'Impossible d’envoyer votre avis. Réessayez.';
          buttons.forEach((button) => { button.disabled = false; });
        } finally {
          delete c.dataset.submitting; c.removeAttribute('aria-busy');
        }
      });
      c.querySelector('[data-review-delete]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        if (c.dataset.submitting || !confirm('Supprimer définitivement votre avis pour cette galerie ?')) return;
        c.dataset.submitting = 'true'; c.setAttribute('aria-busy', 'true');
        const status = c.querySelector('.review-status');
        const buttons = [...form.querySelectorAll('button')]; buttons.forEach((item) => { item.disabled = true; });
        status.textContent = 'Suppression de votre avis…';
        try {
          await api(`/api/client/reviews/${encodeURIComponent(ev.id)}`, { method: 'DELETE' });
          ev.review = null; toast('Votre avis a été supprimé.'); draw();
        } catch (error) {
          status.textContent = error.message || 'Impossible de supprimer votre avis. Réessayez.';
          button.disabled = false;
        } finally {
          delete c.dataset.submitting; c.removeAttribute('aria-busy');
        }
      });
    });
  };
  draw();
}

// ====================================================================================================
//  Studio
// ====================================================================================================
export const adminReviewsPage = () => '<div class="greeting"><h1>Avis et témoignages</h1></div><p class="small review-guidance">Examinez les avis de tous les photographes. La publication nécessite le consentement de l’auteur, votre approbation et un commentaire accompagné d’au moins 4 étoiles.</p><div id="rvA-root"><div class="empty small"><p>Chargement…</p></div></div>';

export async function bindAdminReviews({ toast }) {
  const root = document.getElementById('rvA-root');
  if (!root) return;
  let list;
  const load = async () => { list = (await api('/api/admin/reviews')).reviews; };
  try { await load(); } catch (e) { root.innerHTML = `<div class="empty"><h2>${escape(e.message)}</h2></div>`; return; }
  const update = async (button, id, patch) => {
    button.disabled = true;
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
      const review = list.find((item) => item.id === id);
      Object.assign(review, patch.status ? { status: patch.status, ...(patch.status === 'rejected' ? { public: false, featured: false } : {}) }
        : patch.public !== undefined ? { public: patch.public, ...(patch.public ? {} : { featured: false }) }
          : { featured: patch.featured });
      draw();
    } catch (error) { button.disabled = false; toast(error.message); }
  };
  const draw = () => {
    if (!list.length) { root.innerHTML = '<div class="empty"><h2>Aucun avis pour le moment</h2><p>Vos clients peuvent noter leur galerie depuis leur espace (« Mon avis »).</p></div>'; return; }
    const avg = (list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1);
    const statuses = { pending: 'À examiner', approved: 'Approuvé', rejected: 'Refusé' };
    root.innerHTML = `<div class="stats"><div class="stat">${icon('star')}<p>Note moyenne</p><strong>${avg} / 5</strong><span class="small">${list.length} avis</span></div><div class="stat">${icon('eye')}<p>Témoignages publiés</p><strong>${list.filter((r) => r.public).length}</strong></div><div class="stat">${icon('clock')}<p>À examiner</p><strong>${list.filter((r) => r.status === 'pending').length}</strong></div></div>
      <div class="inv-grid">${list.map((r) => {
        const eligible = r.publicConsent && r.status === 'approved' && r.comment.trim() && r.rating >= 4;
        return `<article class="inv-card review-admin-card" data-rv="${r.id}">
          <header>${r.avatar ? `<img class="avatar" src="${escape(r.avatar)}" alt="">` : `<span class="inv-ico">${icon('star')}</span>`}<div><strong>${escape(r.client)}</strong><span>${escape(r.event)} · ${escape(r.studio)} · ${escape(fdate(r.at))}</span></div><span class="badge ${r.status === 'approved' ? 'is-live' : r.status === 'rejected' ? 'is-muted' : 'is-draft'}">${statuses[r.status] || statuses.pending}</span></header>
          <p>${stars(r.rating)}</p>${r.comment ? `<blockquote class="review-quote">« ${escape(r.comment)} »</blockquote>` : '<p class="small">Sans commentaire.</p>'}
          <p class="small">Consentement de publication : ${r.publicConsent ? 'accordé' : 'non accordé'}${r.public ? ' · Témoignage visible sur le site' : ''}</p>
          <div class="actions review-admin-actions">
            <button type="button" class="btn sm primary" data-rv-status="approved" data-rv-id="${r.id}" ${r.status === 'approved' ? 'disabled' : ''}>Approuver</button>
            <button type="button" class="btn sm" data-rv-status="rejected" data-rv-id="${r.id}" ${r.status === 'rejected' ? 'disabled' : ''}>Refuser</button>
            <button type="button" class="btn sm" data-rv-pub="${r.id}" ${!r.public && !eligible ? 'disabled title="Consentement, approbation, commentaire et note de 4 étoiles requis."' : ''}>${r.public ? 'Dépublier' : 'Publier'}</button>
            <button type="button" class="btn sm" data-rv-featured="${r.id}" ${!r.public ? 'disabled title="Publiez d’abord le témoignage."' : ''}>${r.featured ? 'Retirer de la sélection' : 'Mettre en avant'}</button>
            <button type="button" class="btn sm danger" data-rv-del="${r.id}">Supprimer</button>
          </div></article>`;
      }).join('')}</div>`;
    root.querySelectorAll('[data-rv-status]').forEach((button) => button.addEventListener('click', () => update(button, button.dataset.rvId, { status: button.dataset.rvStatus })));
    root.querySelectorAll('[data-rv-pub]').forEach((button) => {
      const review = list.find((item) => item.id === button.dataset.rvPub);
      button.addEventListener('click', () => update(button, review.id, { public: !review.public }));
    });
    root.querySelectorAll('[data-rv-featured]').forEach((button) => {
      const review = list.find((item) => item.id === button.dataset.rvFeatured);
      button.addEventListener('click', () => update(button, review.id, { featured: !review.featured }));
    });
    root.querySelectorAll('[data-rv-del]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm('Supprimer définitivement cet avis ?')) return;
      button.disabled = true;
      try { await api(`/api/admin/reviews/${encodeURIComponent(button.dataset.rvDel)}`, { method: 'DELETE' }); await load(); draw(); }
      catch (error) { button.disabled = false; toast(error.message); }
    }));
  };
  draw();
}

// ====================================================================================================
//  Page de connexion : avis approuvés (ajoutés sous le formulaire)
// ====================================================================================================
export async function showLoginReviews(panel) {
  try {
    const { reviews } = await api('/api/public/reviews');
    if (!reviews.length || !panel.isConnected) return;
    panel.insertAdjacentHTML('beforeend', `<section class="login-reviews" aria-label="Avis des clients"><h2>Ils nous font confiance</h2>${reviews.slice(0, 3).map((r) => `<figure>${stars(r.rating)}<blockquote>« ${escape(r.comment)} »</blockquote><figcaption>${escape(r.name)} · ${escape(r.studio)}</figcaption></figure>`).join('')}</section>`);
  } catch { /* les avis sont facultatifs : la connexion ne dépend pas d'eux */ }
}
