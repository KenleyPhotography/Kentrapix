// Keep the existing authentication flow inside an accessible public-page dialog.
(() => {
  let dialog;
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href="/login"]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!window.HTMLDialogElement) return;
    event.preventDefault();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'login-dialog';
      dialog.setAttribute('aria-label', 'Connexion KentraPix');
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'login-dialog-close';
      close.textContent = 'Fermer ×';
      close.addEventListener('click', () => dialog.close());
      const frame = document.createElement('iframe');
      frame.title = 'Connexion à votre espace KentraPix';
      frame.src = '/login';
      frame.addEventListener('load', () => {
        try {
          const url = new URL(frame.contentWindow.location.href);
          if (/^\/(admin|client)(\/|$)/.test(url.pathname)) location.assign(url.href);
          // Escape also closes the dialog while focus is inside the frame.
          frame.contentDocument.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.preventDefault(); dialog.close(); }
          });
        } catch { /* Browser controls cross-origin frame access. */ }
      });
      dialog.append(close, frame);
      dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
      dialog.addEventListener('close', () => { document.documentElement.classList.remove('login-dialog-open'); link.focus(); });
      document.body.append(dialog);
    }
    document.documentElement.classList.add('login-dialog-open');
    dialog.showModal();
  });
})();
