import { api, escape } from './service.js';
export async function bindPortfolioFeedback(root, toast) {
  const draw = async () => {
    root.innerHTML = '<h2>Avis des portfolios</h2><p role="status">Chargement…</p>';
    try {
      const { reviews } = await api('/api/admin/portfolio-feedback');
      root.innerHTML = `<h2>Avis des portfolios</h2><p>Les avis laissés sur vos profils publics. Masquer un avis le retire du profil et du carrousel.</p><div class="inv-grid">${reviews.map(r => `<article class="inv-card"><strong>${escape(r.name)}</strong><p>${escape(r.studio)} · ${r.rating} / 5</p><blockquote class="review-quote">${escape(r.comment)}</blockquote><p>${r.hidden ? 'Masqué du site' : 'Visible sur le site'}</p><button class="btn" data-feedback="${escape(r.id)}">${r.hidden ? 'Afficher' : 'Masquer cet avis'}</button></article>`).join('') || '<p>Aucun avis sur les portfolios pour le moment.</p>'}</div>`;
      root.querySelectorAll('[data-feedback]').forEach(button => {
        button.onclick = async () => {
          const review = reviews.find(r => r.id === button.dataset.feedback); button.disabled = true;
          try { await api('/api/admin/portfolio-feedback/' + encodeURIComponent(review.id), { method: 'PATCH', body: { hidden: !review.hidden } }); await draw(); toast('Visibilité de l’avis mise à jour.'); }
          catch (error) { toast(error.message); button.disabled = false; }
        };
      });
    } catch (error) { root.querySelector('[role="status"]').textContent = error.message; }
  };
  await draw();
}
