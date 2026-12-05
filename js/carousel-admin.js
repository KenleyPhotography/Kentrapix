import { api, escape } from './service.js';

export async function bindCarousel(root, toast) {
  root.innerHTML = '<h3>Caroussel</h3><p role="status">Chargement…</p>';
  try {
    const { photos } = await api('/api/admin/carousel');
    root.innerHTML = `<h3>Caroussel</h3>
      <p>Ajoutez les photos du ruban qui défile automatiquement juste au-dessus du pied de page. Les plus petits numéros apparaissent en premier.</p>
      <form class="bk-form" data-carousel-upload>
        <label>Photo (PNG, JPEG ou WebP, 10 Mo maximum)<input name="photo" type="file" accept="image/png,image/jpeg,image/webp" required></label>
        <div class="row2"><label>Légende (facultative)<input name="caption" maxlength="200"></label><label>Ordre<input name="position" type="number" min="0" max="9999" value="${Math.min(9999, photos.reduce((max, p) => Math.max(max, p.position + 1), 0))}" required></label></div>
        <button class="btn primary">Ajouter la photo</button>
      </form>
      <div class="carousel-admin-list">${photos.map(p => `<form class="bk-form carousel-admin-item" data-photo="${escape(p.id)}">
        <img src="/api/admin/carousel/${encodeURIComponent(p.id)}/image" alt="${escape(p.caption || 'Photo du caroussel')}" loading="lazy">
        <label>Légende<input name="caption" maxlength="200" value="${escape(p.caption)}"></label>
        <label>Ordre<input name="position" type="number" min="0" max="9999" value="${p.position}" required></label>
        <label><input name="hidden" type="checkbox" ${p.hidden ? 'checked' : ''}> Masquer cette photo</label>
        <div class="row"><button class="btn">Enregistrer</button><button class="btn danger" type="button" data-delete>Supprimer</button></div>
      </form>`).join('') || '<p>Aucune photo. Ajoutez votre première image ci-dessus.</p>'}</div>`;
    const busy = async (form, action) => {
      const buttons = [...form.querySelectorAll('button')];
      buttons.forEach(b => { b.disabled = true; });
      try { await action(); toast('Caroussel mis à jour.'); await bindCarousel(root, toast); }
      catch (error) { toast(error.message); }
      finally { buttons.forEach(b => { b.disabled = false; }); }
    };
    root.querySelector('[data-carousel-upload]').onsubmit = event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (form.elements.photo.files[0]?.size > 10 * 1024 * 1024) return toast('La photo doit faire moins de 10 Mo.');
      return busy(form, () => api('/api/admin/carousel', { method: 'POST', form: new FormData(form) }));
    };
    root.querySelectorAll('[data-photo]').forEach(form => {
      const url = '/api/admin/carousel/' + encodeURIComponent(form.dataset.photo);
      form.onsubmit = event => {
        event.preventDefault();
        return busy(form, () => api(url, { method: 'PATCH', body: { caption: form.elements.caption.value, position: form.elements.position.valueAsNumber, hidden: form.elements.hidden.checked } }));
      };
      form.querySelector('[data-delete]').onclick = () => {
        if (confirm('Supprimer cette photo du caroussel ?')) return busy(form, () => api(url, { method: 'DELETE' }));
      };
    });
  } catch (error) { root.querySelector('[role="status"]').textContent = error.message; }
}
