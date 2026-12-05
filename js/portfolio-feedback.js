const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
function paintLike(button, value) {
  const label = value.liked ? 'Retirer mon like' : 'Aimer cette photo';
  button.setAttribute('aria-pressed', String(value.liked));
  button.setAttribute('aria-label', label); button.title = label;
}
async function request(path, options = {}) {
  const response = await fetch('/api/public/portfolio-feedback/' + path, { ...options, headers: { 'Content-Type': 'application/json' } });
  const data = await response.json();
  if (!response.ok) throw Error(response.status === 401 ? 'Connectez-vous pour participer.' : data.error || 'Impossible d’enregistrer. Réessayez.');
  return data;
}
export async function mountPortfolioFeedback(profile, person) {
  const section = make('section', '', 'profile-feedback'); section.id = 'avis';
  const heading = make('h2', 'Avis des clients');
  const status = make('p', 'Chargement des avis…'); status.setAttribute('role', 'status');
  section.append(heading, status);
  const footer = profile.querySelector('.photographer-footer');
  if (footer) footer.before(section); else profile.append(section);
  const path = 'profiles/' + encodeURIComponent(person.id);
  const load = async () => {
    try {
      const data = await request(path);
      section.replaceChildren(heading);
      const list = make('div', '', 'profile-review-list');
      for (const review of data.reviews) {
        const card = make('figure', '', 'profile-review-card');
        const rating = make('span', '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating), 'public-review-rating'); rating.setAttribute('aria-label', `${review.rating} sur 5 étoiles`);
        card.append(rating, make('blockquote', review.comment), make('figcaption', review.name)); list.append(card);
      }
      if (!data.reviews.length) list.append(make('p', 'Soyez le premier à partager votre expérience.'));
      section.append(list);
      profile.querySelectorAll('[data-portfolio-like]').forEach(button => {
        const value = data.likes.find(like => like.id === button.dataset.portfolioLike) || { count: 0, liked: false };
        paintLike(button, value);
        button.onclick = async () => {
          if (!data.authenticated) { status.textContent = 'Connectez-vous pour aimer une photo.'; section.append(status, login()); section.scrollIntoView({ block: 'nearest' }); return; }
          button.disabled = true;
          try {
            await request('photos/' + encodeURIComponent(value.id || button.dataset.portfolioLike) + '/like', { method: value.liked ? 'DELETE' : 'PUT' });
            value.count += value.liked ? -1 : 1; value.liked = !value.liked;
            paintLike(button, value);
          } catch (error) { status.textContent = error.message; section.append(status); }
          finally { button.disabled = false; }
        };
      });
      if (!data.authenticated) { section.append(make('p', 'Connectez-vous pour donner votre avis et aimer les photos.'), login()); return; }
      const form = make('form', '', 'portfolio-review-form');
      form.innerHTML = '<h3>Votre avis</h3><label>Note<select name="rating"><option value="5">★★★★★ · 5 / 5</option><option value="4">★★★★☆ · 4 / 5</option><option value="3">★★★☆☆ · 3 / 5</option><option value="2">★★☆☆☆ · 2 / 5</option><option value="1">★☆☆☆☆ · 1 / 5</option></select></label><label>Votre commentaire<textarea name="comment" rows="4" maxlength="800" required></textarea></label><label class="portfolio-review-consent"><input name="consent" type="checkbox" required> J’autorise la publication de mon nom, de ma note et de mon commentaire sur KentraPix.</label><button class="primary" type="submit">Publier mon avis</button>';
      if (data.myReview) { form.elements.rating.value = data.myReview.rating; form.elements.comment.value = data.myReview.comment; }
      const result = make('p'); result.setAttribute('role', 'status'); form.append(result);
      form.onsubmit = async event => {
        event.preventDefault(); const button = form.querySelector('button'); button.disabled = true;
        try { await request(path + '/review', { method: 'PUT', body: JSON.stringify({ rating: Number(form.elements.rating.value), comment: form.elements.comment.value, publicConsent: form.elements.consent.checked }) }); await load(); status.textContent = data.myReview?.hidden ? 'Avis enregistré. Cet avis reste masqué par le créatif.' : 'Merci ! Votre avis est publié.'; section.append(status); }
        catch (error) { result.textContent = error.message; } finally { button.disabled = false; }
      };
      if (data.myReview) {
        const remove = make('button', 'Supprimer mon avis', 'outline'); remove.type = 'button';
        remove.onclick = async () => { if (!confirm('Supprimer votre avis ?')) return; remove.disabled = true; try { await request(path + '/review', { method: 'DELETE' }); await load(); } catch (error) { result.textContent = error.message; remove.disabled = false; } };
        form.append(remove);
      }
      section.append(form);
    } catch (error) { status.textContent = error.message; const retry = make('button', 'Réessayer', 'outline'); retry.onclick = load; section.replaceChildren(heading, status, retry); }
  };
  await load();
}
function login() { const a = make('a', 'Se connecter', 'outline'); a.href = '/login'; return a; }
