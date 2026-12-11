import { api, escape } from './service.js';
import { icon } from './icons.js';
import { articleContent, readingMinutes } from './article-content.js';

const maxCarouselPhotos = 10;

function carouselPhotoRows(photos) {
  if (!photos.length) return '<p class="editorial-carousel-empty">Aucune photo ajoutée pour le moment.</p>';
  return photos.map((photo, index) => `
    <article class="editorial-carousel-row" data-carousel-row="${escape(photo.id)}">
      <img class="editorial-carousel-thumb" src="/api/admin/editorial/carousel/${escape(photo.id)}/image" alt="${escape(photo.altText)}" loading="lazy">
      <div class="editorial-carousel-photo-fields">
        <label>Texte alternatif
          <input data-carousel-alt maxlength="160" value="${escape(photo.altText)}" required>
        </label>
        <div class="row">
          <button class="btn sm" type="button" data-carousel-move="up" ${index === 0 ? 'disabled' : ''}>Monter</button>
          <button class="btn sm" type="button" data-carousel-move="down" ${index === photos.length - 1 ? 'disabled' : ''}>Descendre</button>
          <button class="btn sm primary" type="button" data-carousel-save>Enregistrer</button>
          <button class="btn sm danger" type="button" data-carousel-delete>Supprimer</button>
        </div>
      </div>
    </article>
  `).join('');
}

export async function bindEditorial(root, toast) {
  if (!root) return;
  root.classList.add('editorial-workspace');
  root.innerHTML = '<h2>Site public & blog</h2><p role="status">Chargement…</p>';
  try {
    const [{ settings }, { posts }, { photos: carouselPhotos }] = await Promise.all([
      api('/api/admin/editorial/settings'),
      api('/api/admin/editorial/posts'),
      api('/api/admin/editorial/carousel')
    ]);

    const isBlogVisible = settings.showBlog !== false && settings.showBlog !== 0 && settings.showBlog !== '0';
    const isProfilesVisible = settings.showProfiles !== false && settings.showProfiles !== 0 && settings.showProfiles !== '0';
    const isPartnersVisible = Boolean(settings.showPartners && settings.showPartners !== '0' && settings.showPartners !== 0);
    const isBrandLogoVisible = settings.showBrandLogo !== false && settings.showBrandLogo !== 0 && settings.showBrandLogo !== '0';

    root.innerHTML = `<div class="editorial-admin-head">
      <div class="row between">
        <div>
          <p class="editorial-eyebrow">${icon('blog')} KENTRAPIX · STUDIO ÉDITORIAL</p>
          <h2>Des histoires qui donnent envie de créer.</h2>
          <p>Écrivez, préparez et publiez le journal KentraPix depuis votre espace propriétaire.</p>
        </div>
        <a class="btn" href="/photographes" target="_blank">${icon('eye')} Voir le site public </a>
      </div>
    </div>

    <div class="editorial-metrics" aria-label="État du journal">
      <div>${icon('file')}<span><strong>${posts.length}</strong> articles</span></div>
      <div>${icon('globe')}<span><strong>${posts.filter(post => post.published).length}</strong> publiés</span></div>
      <div>${icon('pen')}<span><strong>${posts.filter(post => !post.published).length}</strong> brouillons</span></div>
      <div>${icon(isBlogVisible ? 'eye' : 'eyeOff')}<span>Journal <strong>${isBlogVisible ? 'visible' : 'masqué'}</strong></span></div>
    </div>

    <details class="editorial-settings">
      <summary>${icon('settings')} Réglages du site public, contact &amp; visibilité du blog</summary>
      <form class="bk-form" data-site-settings>
        <fieldset><legend>Chiffres du site public</legend>
        <p>Laissez vide pour utiliser le nombre r?el de la plateforme.</p>
        ${[['clients','Clients'],['photographers','Photographes actifs'],['partners','Partenaires / sponsors'],['satisfiedClients','Clients satisfaits']].map(([key,label]) => `<label>${label}<input type="number" name="stat_${key}" min="0" max="1000000000" step="1" value="${escape(String(settings.publicStats?.[key] ?? ''))}"></label>`).join('')}
        </fieldset>
        <label class="row editorial-visibility">
          <input type="checkbox" name="showBlog" ${isBlogVisible ? 'checked' : ''}>
          <span><strong>Afficher la section Blog / Journal sur le site public</strong><br><small style="color:#52677a;">Si cette case est décochée, toute la section du blog sera masquée pour les visiteurs.</small></span>
        </label>

        <label>Titre « À propos »
          <input name="aboutTitle" maxlength="120" value="${escape(settings.aboutTitle || '')}" required>
        </label>
        <label>À propos de KentraPix
          <textarea name="aboutText" rows="5" maxlength="3000" required>${escape(settings.aboutText || '')}</textarea>
        </label>
        <div class="row2">
          <label>E-mail
            <input name="email" type="email" value="${escape(settings.email || '')}">
          </label>
          <label>WhatsApp (avec indicatif pays, ex: 50935022418)
            <input name="whatsapp" type="tel" maxlength="30" value="${escape(settings.whatsapp || '')}">
          </label>
        </div>
        <div class="row2">
          <label>Facebook
            <input name="facebook" type="url" maxlength="500" placeholder="https://facebook.com/..." value="${escape(settings.facebook || '')}">
          </label>
          <label>Instagram
            <input name="instagram" type="url" maxlength="500" placeholder="https://instagram.com/..." value="${escape(settings.instagram || '')}">
          </label>
        </div>
        <div class="row2">
          <label>TikTok
            <input name="tiktok" type="url" maxlength="500" placeholder="https://tiktok.com/@..." value="${escape(settings.tiktok || '')}">
          </label>
        </div>
        <div class="row2">
          <label>Autre réseau : lien
            <input name="otherUrl" type="url" maxlength="500" placeholder="https://..." value="${escape(settings.otherUrl || '')}">
          </label>
          <label>Autre réseau : nom
            <input name="otherLabel" maxlength="40" placeholder="Ex: Twitter, Threads, LinkedIn" value="${escape(settings.otherLabel || '')}">
          </label>
        </div>
        <label>Lien d’invitation du groupe WhatsApp de la communauté
          <input name="communityUrl" type="url" maxlength="500" placeholder="https://chat.whatsapp.com/..." value="${escape(settings.communityUrl || '')}">
        </label>
        <label>Texte « Rejoignez notre communauté »
          <textarea name="communityText" rows="3" maxlength="350" required>${escape(settings.communityText || '')}</textarea>
        </label>
        <p class="small">Les boutons « Rejoindre la communauté » ouvrent ce lien d’invitation. Laissez un réseau social vide pour masquer son icône.</p>
        <button class="btn primary">Enregistrer les réglages</button>
        <p role="status" data-settings-status></p>
      </form>
    </details>

    <section class="editorial-carousel-manager" aria-labelledby="editorial-carousel-title">
      <div class="row between editorial-carousel-heading">
        <div>
          <p class="editorial-eyebrow">SITE PUBLIC</p>
          <h3 id="editorial-carousel-title">Carrousel au-dessus du pied de page</h3>
          <p>Ajoutez et ordonnez jusqu’à ${maxCarouselPhotos} photos visibles sur la page d’accueil.</p>
        </div>
        <span class="count-pill" data-carousel-count>${carouselPhotos.length} / ${maxCarouselPhotos}</span>
      </div>
      <form class="editorial-carousel-upload" data-carousel-form>
        <label>Choisir une photo (PNG, JPEG ou WebP · 5 Mo maximum)
          <input type="file" name="image" accept="image/png,image/jpeg,image/webp" required ${carouselPhotos.length >= maxCarouselPhotos ? 'disabled' : ''}>
        </label>
        <label>Texte alternatif
          <input name="altText" maxlength="160" placeholder="Décrivez brièvement la photo" required ${carouselPhotos.length >= maxCarouselPhotos ? 'disabled' : ''}>
        </label>
        <div class="editorial-carousel-preview" data-carousel-preview hidden><img data-carousel-preview-image alt="Aperçu de la photo sélectionnée"></div>
        <button class="btn primary" type="submit" ${carouselPhotos.length >= maxCarouselPhotos ? 'disabled' : ''}>Ajouter au carrousel</button>
        <p class="small" data-carousel-status role="status" aria-live="polite"></p>
      </form>
      <div class="editorial-carousel-list" data-carousel-list>${carouselPhotoRows(carouselPhotos)}</div>
    </section>

    <section class="editorial-blog">
      <div class="row between">
        <h3>${icon('blog')} Le journal KentraPix <span class="count-pill">${posts.length}</span></h3>
        <button class="btn primary" type="button" data-new-post>${icon('plus')} Nouvel article</button>
      </div>

      <div class="editorial-compose-layout">
      <form class="bk-form editorial-post-form" data-post-form>
        <input type="hidden" name="id">
        <div class="row between"><h3 data-editor-title>${icon('pen')} Écrire un article</h3><span class="editorial-save-state" data-save-state role="status">Nouveau brouillon</span></div>
        <label>Titre de l’article
          <input name="title" maxlength="160" placeholder="Ex: Comment bien préparer sa séance photo en extérieur" required>
        </label>
        <label>Catégorie
          <input name="category" maxlength="60" value="Inspiration" required list="blog-categories">
        </label>
        <datalist id="blog-categories">
          <option>Inspiration</option>
          <option>Conseils photo</option>
          <option>Coulisses</option>
          <option>Actualités</option>
          <option>Mariage & Événements</option>
          <option>Portraits</option>
        </datalist>
        <label>Introduction courte (affichée sur la carte)
          <textarea name="excerpt" maxlength="350" rows="3" placeholder="Une courte description accrocheuse..." required></textarea>
        </label>
        <label>Contenu de l’article
          <span class="editorial-format-tools" role="group" aria-label="Insérer une mise en forme">
            <button class="btn sm" type="button" data-format="heading" title="Insérer un sous-titre">${icon('heading')} Sous-titre</button>
            <button class="btn sm" type="button" data-format="list" title="Insérer une liste">${icon('list')} Liste</button>
            <button class="btn sm" type="button" data-format="quote" title="Insérer une citation">${icon('quote')} Citation</button>
          </span>
          <textarea name="body" maxlength="50000" rows="12" placeholder="Écrivez votre article ici. Séparez les paragraphes par une ligne vide. Vous pouvez utiliser '## Titre' pour les sous-titres." required></textarea>
        </label>
        <p class="small text-stats" data-stats-indicator>0 mots · ~1 min de lecture</p>

        <div class="cover-uploader-block">
          <label>Photo de couverture (PNG, JPEG, WebP · 5 Mo max)
            <input name="cover" type="file" accept="image/png,image/jpeg,image/webp">
          </label>
          <div class="cover-preview-wrap" data-cover-preview-wrap hidden>
            <img data-cover-preview-img alt="Aperçu couverture">
          </div>
        </div>

        <label class="row">
          <input type="checkbox" name="removeCover"> Retirer la photo de couverture actuelle
        </label>
        <label class="row">
          <input type="checkbox" name="published"> <strong>Publier cet article sur le site</strong> (décoché = article masqué / brouillon)
        </label>

        <div class="row">
          <button class="btn primary" type="submit">${icon('save')} Enregistrer l’article</button>
          <button class="btn" type="button" data-preview-post>${icon('eye')} Aperçu</button>
        </div>
        <p role="status" data-post-status></p>
      </form>
      <aside class="editorial-guide">
        <span class="editorial-guide-icon">${icon('pen')}</span>
        <p class="editorial-eyebrow">LA SIGNATURE KENTRAPIX</p>
        <h3>Une idée. Un regard. Une histoire.</h3>
        <p>Partagez vos conseils, les coulisses d’une séance ou les rencontres qui inspirent votre travail.</p>
        <ul><li>Un titre clair qui donne envie de lire.</li><li>Une introduction courte et personnelle.</li><li>Des paragraphes aérés et une belle couverture.</li></ul>
        <div>${icon('shield')} <span>Les brouillons restent privés. Cochez « Publier » lorsque votre article est prêt.</span></div>
      </aside>
      </div>

      <div class="editorial-library-head"><div><p class="editorial-eyebrow">VOTRE BIBLIOTHÈQUE</p><h3>Tous les articles</h3></div>
        <div class="editorial-library-tools"><label class="editorial-search">${icon('search')}<input type="search" data-post-search placeholder="Rechercher un article" aria-label="Rechercher un article"></label>
        <label><span class="sr-only">Statut des articles</span><select data-post-filter><option value="all">Tous les statuts</option><option value="published">Publiés</option><option value="draft">Brouillons</option></select></label></div>
      </div>
      <p class="small" role="status" data-list-status></p>
      <div class="editorial-post-list">
        ${posts.length ? posts.map(post => `
          <article class="editorial-post-row" data-post-row="${post.id}">
            <div class="editorial-post-cover">${post.has_cover ? `<img src="/api/admin/editorial/posts/${post.id}/cover?v=${encodeURIComponent(post.updated_at || '')}" alt="" loading="lazy">` : icon('blog')}</div>
            <div class="editorial-post-info">
              <span class="pill ${post.published ? 'is-live' : 'is-muted'}">${post.published ? 'Publié' : 'Masqué (Brouillon)'}</span>
              <h3>${escape(post.title)}</h3>
              <p class="small">${escape(post.category)} ${post.published_at ? '· ' + new Date(post.published_at).toLocaleDateString('fr-FR', { timeZone: 'America/Port-au-Prince' }) : ''}</p>
              <p class="editorial-post-excerpt">${escape(post.excerpt || '')}</p>
            </div>
            <div class="row">
              ${post.published ? `
                <button class="btn sm" type="button" data-toggle-mask="${post.id}" data-action="0" title="Masquer cet article du site public">${icon('eyeOff')} Masquer</button>
                <button class="btn sm" type="button" data-copy-link="${post.id}" title="Copier le lien public">${icon('link')} Copier lien</button>
              ` : `
                <button class="btn sm primary" type="button" data-toggle-mask="${post.id}" data-action="1" title="Rendre visible cet article sur le site public">${icon('eye')} Rendre visible</button>
              `}
              <button class="btn sm" type="button" data-edit-post="${post.id}">${icon('edit')} Modifier</button>
              <button class="btn sm danger" type="button" data-delete-post="${post.id}">${icon('trash')} Supprimer</button>
            </div>
          </article>
        `).join('') : '<p>Aucun article rédigé pour le moment. Remplissez le formulaire ci-dessus pour publier votre premier billet.</p>'}
      </div>
    </section>`;

    const carouselForm = root.querySelector('[data-carousel-form]');
    const carouselInput = carouselForm.elements.image;
    const analytics = document.createElement('section');
    analytics.className = 'settings';
    analytics.innerHTML = '<h3>Audience du blog</h3><p>Chargement?</p>';
    root.prepend(analytics);
    const loadAudience = async () => {
      try {
        const { posts: audience } = await api('/api/admin/editorial/engagement');
        analytics.innerHTML = `<h3>${icon('chart')} Audience du blog</h3><p class="small">Visites uniques par navigateur. Les donn?es commencent ? la mise en service du suivi.</p>${audience.map(post => `<article class="row between"><strong>${escape(post.title)}</strong><span>${icon('eye')} ${post.views} vues ? ${post.likes} likes</span></article>`).join('') || '<p>Aucun article.</p>'}<button class="btn" data-refresh-audience>Actualiser</button>`;
        analytics.querySelector('[data-refresh-audience]').onclick = loadAudience;
      } catch { analytics.innerHTML = '<h3>Audience du blog</h3><p>Statistiques indisponibles.</p><button class="btn">R?essayer</button>'; analytics.querySelector('button').onclick = loadAudience; }
    };
    loadAudience();
    const moderation = document.createElement('section'); moderation.className = 'settings'; root.prepend(moderation);
    const loadComments = async () => {
      moderation.innerHTML = '<h3>Commentaires du blog</h3>';
      try {
        const { comments } = await api('/api/admin/editorial/comments');
        for (const comment of comments) {
          const row = document.createElement('article');
          row.innerHTML = `<strong>${escape(comment.title)}</strong><p>${escape(comment.message)}</p><button class="btn danger" aria-label="Supprimer le commentaire">${icon('trash')}</button>`;
          row.querySelector('button').onclick = async () => { try { await api('/api/admin/editorial/comments/' + comment.id, { method: 'DELETE' }); row.remove(); } catch { toast('Suppression impossible.'); } };
          moderation.append(row);
        }
        if (!comments.length) moderation.insertAdjacentHTML('beforeend', '<p>Aucun commentaire.</p>');
      } catch { moderation.insertAdjacentHTML('beforeend', '<p>Commentaires indisponibles.</p>'); }
    }; loadComments();
    const carouselPreview = root.querySelector('[data-carousel-preview]');
    const carouselPreviewImage = root.querySelector('[data-carousel-preview-image]');
    const carouselStatus = root.querySelector('[data-carousel-status]');
    const carouselList = root.querySelector('[data-carousel-list]');
    let activeCarouselPhotos = carouselPhotos;
    let carouselPreviewUrl = null;
    const clearCarouselPreview = () => {
      if (carouselPreviewUrl) URL.revokeObjectURL(carouselPreviewUrl);
      carouselPreviewUrl = null;
    };
    const renderCarouselList = () => {
      carouselList.innerHTML = carouselPhotoRows(activeCarouselPhotos);
      root.querySelector('[data-carousel-count]').textContent = `${activeCarouselPhotos.length} / ${maxCarouselPhotos}`;
      const full = activeCarouselPhotos.length >= maxCarouselPhotos;
      carouselInput.disabled = full;
      carouselForm.elements.altText.disabled = full;
      carouselForm.querySelector('[type="submit"]').disabled = full;

      carouselList.querySelectorAll('[data-carousel-save]').forEach(button => {
        button.onclick = async () => {
          const row = button.closest('[data-carousel-row]');
          const photo = activeCarouselPhotos.find(item => item.id === row.dataset.carouselRow);
          const altText = row.querySelector('[data-carousel-alt]').value.trim();
          if (!altText) {
            row.querySelector('[data-carousel-alt]').focus();
            return toast('Ajoutez un texte alternatif pour cette photo.');
          }
          button.disabled = true;
          try {
            const { photo: updated } = await api(`/api/admin/editorial/carousel/${photo.id}`, {
              method: 'PUT',
              body: { altText }
            });
            Object.assign(photo, updated);
            toast('Texte alternatif enregistré.');
          } catch (error) {
            toast(error.message);
          } finally {
            button.disabled = false;
          }
        };
      });

      carouselList.querySelectorAll('[data-carousel-move]').forEach(button => {
        button.onclick = async () => {
          const row = button.closest('[data-carousel-row]');
          const index = activeCarouselPhotos.findIndex(item => item.id === row.dataset.carouselRow);
          const target = index + (button.dataset.carouselMove === 'up' ? -1 : 1);
          if (target < 0 || target >= activeCarouselPhotos.length) return;
          const reordered = [...activeCarouselPhotos];
          [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
          button.disabled = true;
          try {
            await api('/api/admin/editorial/carousel/order', {
              method: 'PUT',
              body: { ids: reordered.map(photo => photo.id) }
            });
            activeCarouselPhotos = reordered;
            renderCarouselList();
          } catch (error) {
            toast(error.message);
            button.disabled = false;
          }
        };
      });

      carouselList.querySelectorAll('[data-carousel-delete]').forEach(button => {
        button.onclick = async () => {
          if (!confirm('Supprimer cette photo du carrousel ?')) return;
          const row = button.closest('[data-carousel-row]');
          button.disabled = true;
          try {
            await api(`/api/admin/editorial/carousel/${row.dataset.carouselRow}`, { method: 'DELETE' });
            activeCarouselPhotos = activeCarouselPhotos.filter(photo => photo.id !== row.dataset.carouselRow);
            renderCarouselList();
            toast('Photo supprimée du carrousel.');
          } catch (error) {
            toast(error.message);
            button.disabled = false;
          }
        };
      });
    };
    renderCarouselList();
    carouselInput.addEventListener('change', () => {
      clearCarouselPreview();
      const file = carouselInput.files[0];
      if (file && (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
        carouselInput.value = '';
        carouselPreview.hidden = true;
        carouselStatus.textContent = 'Choisissez une image PNG, JPEG ou WebP de 5 Mo maximum.';
        toast(carouselStatus.textContent);
        return;
      }
      carouselStatus.textContent = '';
      carouselPreview.hidden = !file;
      if (file) {
        carouselPreviewUrl = URL.createObjectURL(file);
        carouselPreviewImage.src = carouselPreviewUrl;
      } else carouselPreviewImage.removeAttribute('src');
    });
    carouselForm.addEventListener('submit', async event => {
      event.preventDefault();
      const button = carouselForm.querySelector('[type="submit"]');
      button.disabled = true;
      carouselStatus.textContent = '';
      try {
        const data = new FormData(carouselForm);
        const { photo } = await api('/api/admin/editorial/carousel', { method: 'POST', form: data });
        activeCarouselPhotos.push(photo);
        carouselForm.reset();
        clearCarouselPreview();
        carouselPreview.hidden = true;
        carouselPreviewImage.removeAttribute('src');
        renderCarouselList();
        toast('Photo ajoutée au carrousel public.');
      } catch (error) {
        carouselStatus.textContent = error.message;
        toast(error.message);
      } finally {
        button.disabled = activeCarouselPhotos.length >= maxCarouselPhotos;
      }
    });

    const form = root.querySelector('[data-post-form]');
    const previewWrap = root.querySelector('[data-cover-preview-wrap]');
    const previewImg = root.querySelector('[data-cover-preview-img]');
    const statsIndicator = root.querySelector('[data-stats-indicator]');
    const coverInput = form.elements.cover;
    const saveState = root.querySelector('[data-save-state]');
    let coverUrl = null;
    const clearCoverUrl = () => { if (coverUrl) URL.revokeObjectURL(coverUrl); coverUrl = null; };
    const filterPosts = () => {
      const term = root.querySelector('[data-post-search]').value.trim().toLocaleLowerCase('fr');
      const filter = root.querySelector('[data-post-filter]').value;
      let visible = 0;
      root.querySelectorAll('[data-post-row]').forEach(row => {
        const post = posts.find(item => item.id === row.dataset.postRow);
        row.hidden = !`${post.title} ${post.category} ${post.excerpt || ''}`.toLocaleLowerCase('fr').includes(term)
          || filter === 'published' && !post.published || filter === 'draft' && !!post.published;
        if (!row.hidden) visible++;
      });
      root.querySelector('[data-list-status]').textContent = visible ? `${visible} article${visible > 1 ? 's' : ''}` : 'Aucun article ne correspond à votre recherche.';
    };
    root.querySelector('[data-post-search]').oninput = filterPosts;
    root.querySelector('[data-post-filter]').onchange = filterPosts;
    filterPosts();
    root.querySelectorAll('[data-format]').forEach(button => {
      button.onclick = () => {
        const area = form.elements.body;
        const start = area.selectionStart, end = area.selectionEnd;
        const selected = area.value.slice(start, end);
        const text = button.dataset.format === 'heading' ? '## ' + (selected || 'Votre sous-titre') : button.dataset.format === 'quote' ? '> ' + (selected || 'Votre citation') : (selected || 'Premier point\nDeuxième point').split('\n').map(line => '- ' + line).join('\n');
        area.setRangeText((start ? '\n\n' : '') + text + '\n\n', start, end, 'end');
        area.dispatchEvent(new Event('input', { bubbles: true }));
        area.focus();
      };
    });

    let dirty = false;

    function updateStats() {
      const text = (form.elements.body.value || '') + ' ' + (form.elements.excerpt.value || '');
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const reading = Math.max(1, Math.ceil(words / 200));
      statsIndicator.textContent = `${words} mot${words > 1 ? 's' : ''} · ~${reading} min de lecture`;
    }

    form.addEventListener('input', () => {
      dirty = true;
      saveState.textContent = 'Modifications non enregistrées';
      updateStats();
    });

    coverInput.addEventListener('change', () => {
      dirty = true;
      const file = coverInput.files[0];
      clearCoverUrl();
      if (file && (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
        coverInput.value = '';
        toast('Choisissez une image PNG, JPEG ou WebP de 5 Mo maximum.');
        return;
      }
      if (file && file.type.startsWith('image/')) {
        coverUrl = URL.createObjectURL(file);
        previewImg.src = coverUrl;
        previewWrap.hidden = false;
      } else {
        previewWrap.hidden = true;
        previewImg.src = '';
      }
    });

    const canLeave = () => !dirty || confirm('Quitter cet article sans enregistrer les modifications ?');

    const reset = () => {
      form.reset();
      clearCoverUrl();
      form.elements.id.value = '';
      root.querySelector('[data-editor-title]').innerHTML = `${icon('pen')} Écrire un article`;
      dirty = false;
      saveState.textContent = 'Nouveau brouillon';
      previewWrap.hidden = true;
      previewImg.src = '';
      updateStats();
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    root.querySelector('[data-new-post]').onclick = () => {
      if (canLeave()) {
        reset();
        form.elements.title.focus();
      }
    };

    root.querySelector('[data-site-settings]').onsubmit = async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector('button');
      button.disabled = true;
      const formData = new FormData(event.currentTarget);
      const payload = Object.fromEntries(formData);
      payload.publicStats = {};
      for (const key of ['clients', 'photographers', 'partners', 'satisfiedClients']) {
        const value = payload['stat_' + key];
        payload.publicStats[key] = value === '' ? null : Number(value);
        delete payload['stat_' + key];
      }
      payload.showBlog = event.currentTarget.elements.showBlog.checked ? 1 : 0;
      payload.showProfiles = event.currentTarget.elements.showProfiles.checked ? 1 : 0;
      payload.showPartners = event.currentTarget.elements.showPartners.checked ? 1 : 0;
      payload.showBrandLogo = event.currentTarget.elements.showBrandLogo.checked ? 1 : 0;
      try {
        await api('/api/admin/editorial/settings', {
          method: 'PUT',
          body: payload
        });
        root.querySelector('[data-settings-status]').textContent = 'Réglages enregistrés.';
        toast('Réglages du site public mis à jour.');
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    };

    form.onsubmit = async event => {
      event.preventDefault();
      if (form.elements.cover.files[0]?.size > 5 * 1024 * 1024) {
        return toast('La photo de couverture doit faire moins de 5 Mo.');
      }
      const button = form.querySelector('button.primary');
      button.disabled = true;
      const data = new FormData(form);
      const id = data.get('id');
      data.delete('id');
      data.set('published', form.elements.published.checked ? '1' : '0');
      data.set('removeCover', form.elements.removeCover.checked ? '1' : '0');
      try {
        await api('/api/admin/editorial/posts' + (id ? '/' + id : ''), {
          method: id ? 'PUT' : 'POST',
          form: data
        });
        toast(form.elements.published.checked ? 'Article publié sur le site.' : 'Article enregistré comme masqué (brouillon).');
        clearCoverUrl();
        await bindEditorial(root, toast);
      } catch (error) {
        root.querySelector('[data-post-status]').textContent = error.message;
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    };

    // Instant Mask / Unmask action without opening edit form
    root.querySelectorAll('[data-toggle-mask]').forEach(button => {
      button.onclick = async () => {
        if (!canLeave()) return;
        const id = button.dataset.toggleMask;
        const next = Number(button.dataset.action);
        button.disabled = true;
        try {
          await api('/api/admin/editorial/posts/' + id + '/publish', {
            method: 'PATCH',
            body: { published: next }
          });
          toast(next === 1 ? 'Article rendu visible sur le site public.' : 'Article masqué du site public.');
          await bindEditorial(root, toast);
        } catch (error) {
          toast(error.message);
          button.disabled = false;
        }
      };
    });

    root.querySelectorAll('[data-edit-post]').forEach(button => {
      button.onclick = async () => {
        if (!canLeave()) return;
        button.disabled = true;
        try {
          const { post } = await api('/api/admin/editorial/posts/' + button.dataset.editPost);
          reset();
          for (const key of ['id', 'title', 'category', 'excerpt', 'body']) {
            form.elements[key].value = post[key] || '';
          }
          form.elements.published.checked = Boolean(post.published);
          if (post.has_cover) {
            previewImg.src = '/api/admin/editorial/posts/' + post.id + '/cover?v=' + encodeURIComponent(post.updated_at || Date.now());
            previewWrap.hidden = false;
          }
          root.querySelector('[data-editor-title]').innerHTML = `${icon('edit')} Modifier l’article`;
          updateStats();
          saveState.textContent = post.published ? 'Article publié' : 'Brouillon enregistré';
          form.elements.title.focus();
        } catch (error) {
          toast(error.message);
        } finally {
          button.disabled = false;
        }
      };
    });

    root.querySelectorAll('[data-delete-post]').forEach(button => {
      button.onclick = async () => {
        if (!canLeave() || !confirm('Supprimer définitivement cet article ?')) return;
        button.disabled = true;
        try {
          await api('/api/admin/editorial/posts/' + button.dataset.deletePost, { method: 'DELETE' });
          toast('Article supprimé.');
          await bindEditorial(root, toast);
        } catch (error) {
          toast(error.message);
          button.disabled = false;
        }
      };
    });

    root.querySelectorAll('[data-copy-link]').forEach(button => {
      button.onclick = async () => {
        const url = new URL('/photographes', location.origin);
        url.searchParams.set('article', button.dataset.copyLink);
        try {
          await navigator.clipboard.writeText(url.href);
          toast('Lien de l’article copié !');
        } catch {
          toast(url.href);
        }
      };
    });

    root.querySelector('[data-preview-post]').onclick = () => {
      const dialog = document.createElement('dialog');
      dialog.className = 'editorial-preview';
      dialog.setAttribute('aria-label', 'Aperçu de l’article');
      dialog.innerHTML = `
        <form method="dialog" class="editorial-preview-bar"><span>${icon('eye')} Aperçu · non enregistré</span><button class="btn">${icon('close')} Fermer</button></form>
        <div class="editorial-preview-reading">
        <p class="public-eyebrow">${escape(form.elements.category.value || 'Catégorie')}</p>
        <h2>${escape(form.elements.title.value || 'Sans titre')}</h2>
        <p class="article-intro">${escape(form.elements.excerpt.value || '')}</p>
        <p class="small">${readingMinutes(form.elements.body.value)} min de lecture · Journal KentraPix</p>
        <div data-preview-cover></div><div class="article-body" data-preview-body></div></div>
      `;
      articleContent(form.elements.body.value, dialog.querySelector('[data-preview-body]'));
      if (!form.elements.removeCover.checked && !previewWrap.hidden && previewImg.getAttribute('src')) {
        const image = document.createElement('img');
        image.src = previewImg.src;
        image.alt = form.elements.title.value || 'Couverture';
        dialog.querySelector('[data-preview-cover]').append(image);
      }
      document.body.append(dialog);
      dialog.addEventListener('close', () => dialog.remove());
      dialog.showModal();
    };
  } catch (error) {
    root.innerHTML = '<h2>Site public & blog</h2><p role="status"></p>';
    root.querySelector('p').textContent = error.message;
  }
}
