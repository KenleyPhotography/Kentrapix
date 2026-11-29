// Keep asynchronous forms on the same page, including while their modules load.
document.addEventListener('submit', event => {
  const form = event.target;
  if (!form.matches('form[data-async-form]')) return;
  event.preventDefault();
  if (form.dataset.asyncReady !== '1') {
    const status = form.querySelector('[role=status], #msg');
    if (status) status.textContent = 'Le formulaire se prépare. Réessayez dans un instant.';
  }
}, true);
