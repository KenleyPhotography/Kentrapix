export function quoteButton(person, reserve, packageName = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'outline quote-trigger';
  button.textContent = packageName ? 'Discuter de ce forfait' : 'Discuter du prix';
  button.onclick = () => openQuote(person, reserve, packageName);
  return button;
}

function openQuote(person, reserve, packageName) {
  const dialog = document.createElement('dialog');
  dialog.className = 'quote-dialog';
  dialog.setAttribute('aria-labelledby', 'quote-title');

  const defaultMessage = packageName
    ? `Bonjour ${person.name}, je vous contacte sur KentraPix pour discuter du prix de votre forfait "${packageName}". Pouvons-nous en parler et voir les options possibles ?`
    : `Bonjour ${person.name}, je vous contacte sur KentraPix pour discuter du prix d'une séance photo. Pouvons-nous échanger sur vos tarifs et vos disponibilités ?`;

  dialog.innerHTML = `
    <form method="dialog" class="quote-close"><button class="outline" type="button" aria-label="Fermer">Fermer ×</button></form>
    <h2 id="quote-title">Discuter du prix avec ${escapeHtml(person.name)}</h2>
    <p class="quote-note">Échangez directement avec le photographe par WhatsApp ou par e-mail pour convenir du meilleur tarif.</p>
    ${packageName ? `<div class="quote-package-pill">Forfait : <strong>${escapeHtml(packageName)}</strong></div>` : ''}
    <div class="quote-result">
      <label for="quote-message">Votre message ou proposition de prix</label>
      <textarea id="quote-message" rows="5" maxlength="1000"></textarea>
      <div class="actions quote-actions"></div>
    </div>`;

  const closeBtn = dialog.querySelector('.quote-close button');
  closeBtn.onclick = () => dialog.close();

  const draft = dialog.querySelector('#quote-message');
  draft.value = defaultMessage;
  const actions = dialog.querySelector('.quote-actions');

  function channel(label, className, getUrl) {
    const link = document.createElement('a');
    link.className = className;
    link.textContent = label;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const sync = () => { link.href = getUrl(draft.value.trim()); };
    draft.addEventListener('input', sync);
    sync();
    actions.append(link);
  }

  const digits = (person.phone || '').replace(/\D/g, '');
  if (digits.length >= 8) {
    const number = digits.length === 8 ? '509' + digits : digits;
    channel('💬 Discuter sur WhatsApp', 'primary btn-wa', message => `https://wa.me/${number}?text=${encodeURIComponent(message)}`);
  }
  if (person.email) {
    channel('✉️ Envoyer un e-mail', 'outline', message => `mailto:${encodeURIComponent(person.email)}?subject=${encodeURIComponent('Discussion de prix — KentraPix')}&body=${encodeURIComponent(message)}`);
  }
  if (reserve) {
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'outline';
    use.textContent = 'Continuer vers la réservation';
    use.onclick = () => {
      dialog.close();
      reserve(draft.value.trim());
    };
    actions.append(use);
  }

  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  draft.focus();
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c] || c));
}
