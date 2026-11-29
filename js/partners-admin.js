import { api, escape } from './service.js';

export async function bindPartners(root, toast) {
  root.innerHTML = '<h3>Logos des partenaires</h3><p role="status">Chargement…</p>';
  try {
    const { partners } = await api('/api/admin/partners');
    root.innerHTML = `<h3>Logos des partenaires</h3>
      <p>Ces logos apparaissent sur la page publique et défilent sur téléphone.</p>
      <form class="bk-form">
        <label>Nom du partenaire<input name="name" maxlength="100" required></label>
        <label>Site web (facultatif)<input name="website" type="url" maxlength="500" placeholder="https://"></label>
        <label>Logo (PNG, JPEG ou WebP, 5 Mo maximum)<input name="logo" type="file" accept="image/png,image/jpeg,image/webp" required></label>
        <button class="btn primary">Ajouter le partenaire</button>
      </form>
      <div class="partner-admin-list">${partners.map(p => `<div class="row"><img src="/api/public/partners/${p.id}/logo" alt="" width="100" height="64" style="object-fit:contain"><strong>${escape(p.name)}</strong><button class="btn sm" type="button" data-remove-partner="${p.id}">Supprimer</button></div>`).join('') || '<p>Aucun partenaire ajouté.</p>'}</div>`;
    root.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button');
      if (form.elements.logo.files[0]?.size > 5 * 1024 * 1024) return toast('Le logo doit faire moins de 5 Mo.');
      button.disabled = true;
      try {
        await api('/api/admin/partners', { method: 'POST', form: new FormData(form) });
        toast('Partenaire ajouté.');
        await bindPartners(root, toast);
      } catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
    root.querySelectorAll('[data-remove-partner]').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          await api('/api/admin/partners/' + button.dataset.removePartner, { method: 'DELETE' });
          await bindPartners(root, toast);
          toast('Partenaire supprimé.');
        } catch (error) { toast(error.message); button.disabled = false; }
      };
    });
  } catch (error) { root.querySelector('[role="status"]').textContent = error.message; }
}
