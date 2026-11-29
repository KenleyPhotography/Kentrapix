import { api, escape } from './service.js';
import { icon } from './icons.js';

export async function bindPartners(root, toast) {
  root.innerHTML = '<h3>Logos des partenaires</h3><p role="status">Chargement…</p>';
  try {
    const { partners } = await api('/api/admin/partners');
    root.innerHTML = `<h3>Logos des partenaires &amp; photographes</h3>
      <p class="small" style="color:#52677a;">Ces logos apparaissent sur la page publique dans la section « Nos partenaires ». Vous pouvez masquer ou afficher chaque logo d'un simple clic.</p>
      
      <form class="bk-form" style="margin-bottom:20px;padding:16px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
        <h4 style="margin:0 0 10px 0;font-size:0.95rem;">Ajouter un nouveau logo partenaire</h4>
        <div class="row2">
          <label>Nom du partenaire
            <input name="name" maxlength="100" placeholder="Ex: Studio Lumière, Sony, Canon..." required>
          </label>
          <label>Site web (facultatif)
            <input name="website" type="url" maxlength="500" placeholder="https://...">
          </label>
        </div>
        <label>Logo (PNG, JPEG ou WebP, 5 Mo maximum)
          <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" required>
        </label>
        <button class="btn primary" type="submit">${icon('plus')} Ajouter le partenaire</button>
      </form>

      <div class="partner-admin-list" style="display:flex;flex-direction:column;gap:12px;">
        ${partners.map(p => `
          <div class="row between" style="padding:12px 16px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;align-items:center;flex-wrap:wrap;gap:12px;">
            <div class="row" style="align-items:center;gap:14px;">
              <div style="width:90px;height:56px;background:#f1f5f9;border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:4px;">
                <img src="${p.logoUrl}" alt="${escape(p.name)}" style="max-width:100%;max-height:100%;object-fit:contain;">
              </div>
              <div>
                <div class="row" style="align-items:center;gap:8px;">
                  <strong style="font-size:1rem;color:#0f172a;">${escape(p.name)}</strong>
                  <span class="pill ${p.type === 'photographer' ? 'is-draft' : ''}" style="font-size:0.75rem;">${escape(p.typeLabel || 'Partenaire')}</span>
                  ${p.hidden 
                    ? '<span class="pill is-muted" style="font-size:0.75rem;">Masqué</span>' 
                    : '<span class="pill is-live" style="font-size:0.75rem;">Affiché comme partenaire</span>'}
                </div>
                ${p.website ? `<p class="small" style="margin:4px 0 0 0;color:#64748b;"><a href="${escape(p.website)}" target="_blank" rel="noopener noreferrer">${escape(p.website)}</a></p>` : ''}
              </div>
            </div>
            <div class="row" style="align-items:center;gap:8px;">
              <button class="btn sm ${p.hidden ? 'primary' : ''}" type="button" data-toggle-mask="${p.id}" title="${p.hidden ? 'Afficher dans la section partenaires' : 'Masquer de la section partenaires'}">
                ${icon(p.hidden ? 'eye' : 'eyeOff')} ${p.hidden ? 'Afficher comme partenaire' : 'Masquer'}
              </button>
              <button class="btn sm danger" type="button" data-remove-partner="${p.id}" title="Supprimer ce logo">
                ${icon('trash')} Supprimer
              </button>
            </div>
          </div>
        `).join('') || '<p class="small">Aucun logo partenaire ou profil enregistré.</p>'}
      </div>`;

    // Soumission du formulaire d'ajout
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
      } catch (error) { 
        toast(error.message); 
      } finally { 
        button.disabled = false; 
      }
    };

    // Toggle masquer / afficher
    root.querySelectorAll('[data-toggle-mask]').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          const res = await api('/api/admin/partners/' + button.dataset.toggleMask + '/toggle-mask', { method: 'PATCH' });
          toast(res.hidden ? 'Logo masqué des partenaires.' : 'Logo maintenant affiché comme partenaire.');
          await bindPartners(root, toast);
        } catch (error) {
          toast(error.message);
          button.disabled = false;
        }
      };
    });

    // Supprimer
    root.querySelectorAll('[data-remove-partner]').forEach(button => {
      button.onclick = async () => {
        if (!confirm('Supprimer ce logo ?')) return;
        button.disabled = true;
        try {
          await api('/api/admin/partners/' + button.dataset.removePartner, { method: 'DELETE' });
          toast('Logo supprimé.');
          await bindPartners(root, toast);
        } catch (error) { 
          toast(error.message); 
          button.disabled = false; 
        }
      };
    });
  } catch (error) { 
    root.querySelector('[role="status"]').textContent = error.message; 
  }
}
