import { api, escape } from './service.js';
import { icon } from './icons.js';
import { auth } from './auth.js';

export function rawSharesPage() {
  return `<div class="raw-shares-workspace">
    <div class="row between raw-shares-head">
      <div>
        <p class="editorial-eyebrow">${icon('camera')} COLLABORATION STUDIO</p>
        <h2>Partage de fichiers RAW</h2>
        <p class="small">Transférez et téléchargez des photos RAW d'origine (.CR2, .CR3, .NEF, .ARW, .DNG, .RAF...) en pleine qualité sans compression.</p>
      </div>
      <button class="btn primary" id="btn-new-raw-share" type="button">${icon('upload')} Envoyer un fichier RAW</button>
    </div>

    <div class="raw-shares-tabs" role="tablist">
      <button class="chip active" id="tab-raw-received" type="button" role="tab" aria-selected="true">${icon('download')} Fichiers reçus (<span id="count-raw-received">0</span>)</button>
      <button class="chip" id="tab-raw-sent" type="button" role="tab" aria-selected="false">${icon('upload')} Fichiers envoyés (<span id="count-raw-sent">0</span>)</button>
    </div>

    <p role="status" id="raw-shares-status">Chargement des fichiers RAW…</p>

    <div id="raw-shares-received-panel" class="raw-shares-grid"></div>
    <div id="raw-shares-sent-panel" class="raw-shares-grid" hidden></div>
  </div>`;
}

export async function bindRawShares({ toast, modal, refresh }) {
  const status = document.getElementById('raw-shares-status');
  const receivedPanel = document.getElementById('raw-shares-received-panel');
  const sentPanel = document.getElementById('raw-shares-sent-panel');
  const countReceived = document.getElementById('count-raw-received');
  const countSent = document.getElementById('count-raw-sent');
  const tabReceived = document.getElementById('tab-raw-received');
  const tabSent = document.getElementById('tab-raw-sent');
  const btnNew = document.getElementById('btn-new-raw-share');

  if (!receivedPanel) return;

  let state = { received: [], sent: [], photographers: [] };

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 Mo';
    const mb = bytes / (1024 * 1024);
    return mb >= 1000 ? (mb / 1024).toFixed(2) + ' Go' : mb.toFixed(1) + ' Mo';
  }

  function getExt(filename) {
    return (String(filename || '').split('.').pop() || 'RAW').toUpperCase();
  }

  function renderCard(item, isSent = false) {
    const ext = getExt(item.filename);
    const previewUrl = item.hasPreview ? `/api/admin/raw-shares/${item.id}/preview` : null;

    return `<article class="raw-share-card">
      <div class="raw-share-thumb-wrap">
        ${previewUrl
          ? `<img class="raw-share-thumb" src="${previewUrl}" alt="${escape(item.filename)}" loading="lazy">`
          : `<div class="raw-share-no-thumb">${icon('photos')}<span>${ext}</span></div>`
        }
        <span class="raw-badge">RAW · ${ext}</span>
      </div>
      <div class="raw-share-body">
        <h3 class="raw-share-title" title="${escape(item.filename)}">${escape(item.filename)}</h3>
        <p class="raw-share-meta">
          <strong>${formatBytes(item.fileSize)}</strong> · ${new Date(item.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </p>
        <p class="raw-share-actor">
          ${isSent
            ? `Envoyé à : <strong>${escape(item.recipientName || 'Toute l’équipe')}</strong>`
            : `Partagé par : <strong>${escape(item.senderName || 'Photographe')}</strong>`
          }
        </p>
        ${item.note ? `<blockquote class="raw-share-note">${escape(item.note)}</blockquote>` : ''}
        <div class="raw-share-actions">
          <a class="btn primary sm" href="/api/admin/raw-shares/${item.id}/download" download title="Télécharger le fichier brut original">
            ${icon('download')} Télécharger en RAW
          </a>
          ${(isSent || auth.session()?.role === 'owner') ? `
            <button class="btn sm danger" type="button" data-delete-raw="${item.id}" title="Supprimer ce partage">
              ${icon('trash')}
            </button>
          ` : ''}
        </div>
      </div>
    </article>`;
  }

  function render() {
    countReceived.textContent = state.received.length;
    countSent.textContent = state.sent.length;

    receivedPanel.innerHTML = state.received.length
      ? state.received.map(item => renderCard(item, false)).join('')
      : `<div class="chat-empty" style="grid-column:1/-1;">Aucun fichier RAW reçu pour le moment.</div>`;

    sentPanel.innerHTML = state.sent.length
      ? state.sent.map(item => renderCard(item, true)).join('')
      : `<div class="chat-empty" style="grid-column:1/-1;">Vous n’avez encore envoyé aucun fichier RAW.</div>`;

    // Attacher événements de suppression
    document.querySelectorAll('[data-delete-raw]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('Supprimer ce fichier RAW partagé ? Le fichier sera définitivement effacé du serveur.')) return;
        btn.disabled = true;
        try {
          await api('/api/admin/raw-shares/' + btn.dataset.deleteRaw, { method: 'DELETE' });
          toast('Fichier RAW supprimé.');
          await load();
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
        }
      };
    });
  }

  async function load() {
    try {
      status.textContent = 'Chargement des partages RAW…';
      state = await api('/api/admin/raw-shares');
      status.textContent = '';
      render();
    } catch (err) {
      status.textContent = err.message;
    }
  }

  tabReceived.onclick = () => {
    tabReceived.classList.add('active');
    tabReceived.setAttribute('aria-selected', 'true');
    tabSent.classList.remove('active');
    tabSent.setAttribute('aria-selected', 'false');
    receivedPanel.hidden = false;
    sentPanel.hidden = true;
  };

  tabSent.onclick = () => {
    tabSent.classList.add('active');
    tabSent.setAttribute('aria-selected', 'true');
    tabReceived.classList.remove('active');
    tabReceived.setAttribute('aria-selected', 'false');
    sentPanel.hidden = false;
    receivedPanel.hidden = true;
  };

  btnNew.onclick = () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'raw-upload-dialog';
    dialog.innerHTML = `
      <form class="bk-form" style="max-width:540px;padding:8px 4px;">
        <div class="row between" style="margin-bottom:12px;">
          <h2 style="margin:0;font-size:1.25rem;">${icon('upload')} Envoyer un fichier RAW</h2>
          <button class="icon" type="button" data-close-modal style="background:none;border:none;cursor:pointer;">${icon('close')}</button>
        </div>
        <p class="small" style="color:#52677a;margin-top:0;">Le destinataire pourra télécharger directement le fichier RAW d’origine (CR2, CR3, NEF, ARW, DNG, RAF...) sans aucune perte de qualité.</p>

        <label>Destinataire
          <select name="recipientId">
            <option value="">Toute l’équipe (visible par tous les photographes)</option>
            ${state.photographers.map(p => `<option value="${escape(p.id)}">${escape(p.name)}</option>`).join('')}
          </select>
        </label>

        <label>Fichier RAW
          <input type="file" name="file" required accept=".cr2,.cr3,.crw,.nef,.nrw,.arw,.srf,.sr2,.dng,.raf,.orf,.rw2,.rwl,.pef,.srw,.raw,image/*">
        </label>

        <label>Note ou instructions de retouche (facultatif)
          <textarea name="note" rows="3" maxlength="1000" placeholder="Ex: Balance des blancs à ajuster, photo prise à 85mm f/1.4..."></textarea>
        </label>

        <div id="raw-upload-progress" class="raw-upload-progress" hidden>
          <div class="raw-progress-bar"><div class="raw-progress-fill" style="width:0%"></div></div>
          <span class="small" id="raw-progress-text">Envoi en cours…</span>
        </div>

        <div class="row" style="margin-top:16px;justify-content:flex-end;">
          <button class="btn" type="button" data-close-modal>Annuler</button>
          <button class="btn primary" type="submit" id="btn-submit-raw">${icon('upload')} Transférer le RAW</button>
        </div>
      </form>
    `;

    document.body.append(dialog);
    dialog.showModal();

    dialog.querySelectorAll('[data-close-modal]').forEach(b => b.onclick = () => dialog.close());
    dialog.onclose = () => dialog.remove();

    const form = dialog.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const fileInput = form.elements.file;
      if (!fileInput.files || !fileInput.files[0]) return toast('Veuillez sélectionner un fichier.');

      const file = fileInput.files[0];
      const submitBtn = dialog.querySelector('#btn-submit-raw');
      const progressDiv = dialog.querySelector('#raw-upload-progress');
      const progressFill = dialog.querySelector('.raw-progress-fill');
      const progressText = dialog.querySelector('#raw-progress-text');

      submitBtn.disabled = true;
      progressDiv.hidden = false;
      progressFill.style.width = '20%';
      progressText.textContent = `Téléversement de ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} Mo)…`;

      try {
        const formData = new FormData(form);
        const xhr = new XMLHttpRequest();

        await new Promise((resolve, reject) => {
          xhr.open('POST', '/api/admin/raw-shares');
          xhr.upload.onprogress = e => {
            if (e.lengthComputable) {
              const pct = Math.round((e.loaded / e.total) * 90);
              progressFill.style.width = pct + '%';
              progressText.textContent = `Envoi en cours : ${pct}% (${(e.loaded / (1024 * 1024)).toFixed(1)} / ${(e.total / (1024 * 1024)).toFixed(1)} Mo)`;
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              progressFill.style.width = '100%';
              progressText.textContent = 'Traitement et extraction de l’aperçu terminés !';
              resolve(JSON.parse(xhr.responseText));
            } else {
              try {
                const err = JSON.parse(xhr.responseText);
                reject(new Error(err.error || `Erreur serveur (${xhr.status})`));
              } catch {
                reject(new Error(`Échec de l’envoi (${xhr.status})`));
              }
            }
          };
          xhr.onerror = () => reject(new Error('Erreur de connexion réseau lors de l’envoi.'));
          xhr.send(formData);
        });

        toast('Fichier RAW partagé avec succès !');
        dialog.close();
        await load();
      } catch (err) {
        toast(err.message);
        submitBtn.disabled = false;
        progressDiv.hidden = true;
      }
    };
  };

  await load();
}
