import { icon } from './icons.js';

let promptEvent = null;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone || /KentraPixApp\//i.test(navigator.userAgent);
const hide = () => document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = true; });
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault(); promptEvent = event;
  if (!installed()) document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = false; });
});
window.addEventListener('appinstalled', () => { promptEvent = null; hide(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

function help() {
  const dialog = document.createElement('dialog');
  dialog.className = 'public-install-dialog';
  dialog.setAttribute('aria-labelledby', 'public-install-title');
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const android = /android/i.test(navigator.userAgent);
  dialog.innerHTML = `<form method="dialog"><button type="submit" aria-label="Fermer">${icon('close')}</button></form>
    <span class="public-install-symbol">${icon('phone')}</span><h2 id="public-install-title">Installer KentraPix</h2>
    <p>${ios ? 'Dans Safari, touchez Partager, puis « Sur l’écran d’accueil » et « Ajouter ».' : android ? 'Dans Chrome, ouvrez le menu, puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».' : 'Dans Chrome ou Edge, utilisez l’icône d’installation près de la barre d’adresse ou le menu « Installer KentraPix ».'}</p>
    ${android ? '<a class="public-install-button" href="/KentraPix.apk" download="KentraPix.apk">Télécharger l’application Android</a><p class="public-install-note">Vous pouvez aussi ouvrir le fichier téléchargé pour installer la version Android.</p>' : ''}
    <p class="public-install-note">Si vous êtes dans WhatsApp ou Instagram, ouvrez d’abord le site dans Safari ou Chrome.</p>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.showModal();
}

export async function installPublicApp() {
  if (installed()) return hide();
  if (!promptEvent) return help();
  const event = promptEvent;
  promptEvent = null;
  try { await event.prompt(); await event.userChoice; }
  catch { help(); }
}

if (!installed()) {
  const nav = document.querySelector('header nav');
  if (nav) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'public-install-button public-install-nav';
    button.dataset.publicInstall = '';
    button.innerHTML = `${icon('download')} Installer`;
    nav.append(button);
  }
  const main = document.querySelector('main');
  if (main) {
    const banner = document.createElement('section');
    banner.className = 'public-install-banner';
    banner.setAttribute('aria-label', 'Installer KentraPix');
    banner.innerHTML = `<span class="public-install-symbol">${icon('phone')}</span><div><p class="public-install-eyebrow">KENTRAPIX VOUS ACCOMPAGNE</p><h2>Vos souvenirs, à portée de main.</h2><p>Installez KentraPix sur votre téléphone ou votre ordinateur et retrouvez votre espace en un geste.</p></div><button type="button" class="public-install-button" data-public-install>${icon('download')} Installer l’application</button>`;
    main.append(banner);
  }
}
document.addEventListener('click', event => {
  if (!event.target.closest('[data-public-install]')) return;
  event.preventDefault(); installPublicApp();
});

// The same configured group invitation is used on every public page.
fetch('/api/public/editorial/settings').then(response => response.ok ? response.json() : null).then(data => {
  const url = data?.settings?.communityUrl;
  if (!url || !/^https?:\/\//i.test(url)) return;
  document.querySelectorAll('[data-community-link], #community-join, #nav-communaute, #footer-communaute').forEach(link => {
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
  });
}).catch(() => {});
