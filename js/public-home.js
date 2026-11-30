(async () => {
  const profile = new URLSearchParams(location.search).has('id');
  const sections = document.querySelectorAll('.public-showcase, .public-testimonials, #pour-photographes, .public-about-disclosure');
  if (profile) { sections.forEach(section => { section.hidden = true; }); return; }
  const { loadPublic, loadingCards, retryMessage } = await import('./public-data.js');
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
  async function latest(fresh = false) {
    const grid = document.getElementById('featured-photos'), status = document.getElementById('featured-status'), more = document.getElementById('latest-portfolio');
    loadingCards(grid); status.textContent = 'Chargement des portfolios…'; more.hidden = true;
    try {
      const { photographers } = await loadPublic('/api/public/photographers', { fresh });
      const photos = photographers.flatMap(person => (person.photos || []).map(photo => ({ ...photo, photographerId: person.id, photographerName: person.name }))).sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
      const selected = [...new Map(photos.map(photo => [photo.src, photo])).values()].filter(photo => typeof photo.src === 'string' && photo.src.startsWith('/portfolio-media/')).slice(0, 6);
      grid.replaceChildren();
      for (const photo of selected) {
        const figure = node('figure'), anchor = node('a'), img = node('img');
        anchor.href = photo.src; anchor.dataset.publicPhoto = ''; anchor.dataset.photoGroup = 'latest'; anchor.dataset.caption = photo.category || 'Portfolio'; anchor.dataset.photographerName = photo.photographerName; anchor.dataset.photographerId = photo.photographerId;
        anchor.setAttribute('aria-label', 'Agrandir la photo de ' + photo.photographerName);
        img.src = photo.src; img.alt = photo.category + ' — ' + photo.photographerName; img.loading = 'lazy'; img.decoding = 'async'; img.width = 640; img.height = 800;
        img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
        img.addEventListener('error', () => { figure.classList.add('public-photo-error'); anchor.removeAttribute('data-public-photo'); anchor.href = '/photographes?id=' + encodeURIComponent(photo.photographerId) + '#portfolio'; img.hidden = true; anchor.append(node('span', 'Photo indisponible · voir le portfolio')); retryMessage(status, 'Certaines photos ne sont pas disponibles.', () => latest(true)); }, { once: true });
        anchor.append(img); figure.append(anchor, node('figcaption', photo.category + ' · ' + photo.photographerName)); grid.append(figure);
      }
      if (selected.length) { more.href = '/photographes?id=' + encodeURIComponent(selected[0].photographerId) + '#portfolio'; more.hidden = false; }
      status.textContent = selected.length ? '' : 'Les photos des portfolios publiés apparaîtront ici. Découvrez les photographes dans l’annuaire.';
    } catch (error) { grid.replaceChildren(); retryMessage(status, 'Impossible de charger les portfolios. Vérifiez votre connexion.', () => latest(true)); }
    finally { grid.setAttribute('aria-busy', 'false'); }
  }
  async function testimonials(fresh = false) {
    const grid = document.getElementById('client-testimonials'), status = document.getElementById('testimonials-status');
    loadingCards(grid); status.textContent = 'Chargement des témoignages…';
    try {
      const { reviews } = await loadPublic('/api/public/reviews', { fresh });
      const selected = reviews.filter(review => typeof review.comment === 'string' && review.comment.trim() && Number(review.rating) >= 1 && Number(review.rating) <= 5).slice(0, 6);
      grid.replaceChildren();
      for (const review of selected) {
        const card = node('figure', '', 'public-review'), rating = Math.round(Number(review.rating));
        const stars = node('span', '★'.repeat(rating), 'public-review-rating'); stars.setAttribute('aria-label', `${rating} sur 5 étoiles`);
        const caption = node('figcaption'); caption.append(node('strong', review.name || 'Client')); if (review.studio) caption.append(node('span', review.studio));
        card.append(stars, node('blockquote', review.comment), caption); grid.append(card);
      }
      status.textContent = selected.length ? 'Des avis de clients, publiés par leurs photographes.' : 'Aucun témoignage n’a encore été publié. Les clients peuvent donner leur avis depuis leur espace après la livraison de leurs photos.';
    } catch { grid.replaceChildren(); retryMessage(status, 'Les témoignages ne peuvent pas être chargés pour le moment.', () => testimonials(true)); }
    finally { grid.setAttribute('aria-busy', 'false'); }
  }
  latest(); testimonials();
})().catch(() => {
  for (const id of ['featured-status', 'testimonials-status']) {
    const status = document.getElementById(id); if (!status) continue;
    const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'outline public-retry'; retry.textContent = 'Réessayer';
    retry.onclick = () => location.reload();
    status.replaceChildren(document.createTextNode('Ce contenu n’a pas pu être chargé. '), retry);
  }
});
