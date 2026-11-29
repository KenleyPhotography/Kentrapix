import { icon } from './icons.js';

let promptEvent = null;
const installMode = matchMedia('(display-mode: standalone)');
const inApp = () => installMode.matches || navigator.standalone === true || /KentraPixApp\//i.test(navigator.userAgent) || !!window.Capacitor?.isNativePlatform?.() || /Android.*; wv\)/i.test(navigator.userAgent);
const rememberInstalled = value => { try { value ? localStorage.setItem('kp-installed', '1') : localStorage.removeItem('kp-installed'); } catch {} };
const installed = () => { if (inApp()) return true; try { return localStorage.getItem('kp-installed') === '1'; } catch { return false; } };
if (inApp()) rememberInstalled(true);
const hide = () => document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = true; });
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  if (inApp()) return hide();
  // A fresh browser installation offer also detects a previous uninstall.
  rememberInstalled(false); promptEvent = event;
  showInstall();
});
window.addEventListener('appinstalled', () => { rememberInstalled(true); promptEvent = null; hide(); document.querySelector('.public-install-dialog')?.close(); });
const syncInstalled = () => {
  if (inApp()) rememberInstalled(true);
  if (installed()) { promptEvent = null; hide(); }
};
installMode.addEventListener('change', syncInstalled);
window.addEventListener('storage', event => { if (event.key === 'kp-installed' || event.key === null) syncInstalled(); });
window.addEventListener('pageshow', syncInstalled);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncInstalled(); });
navigator.getInstalledRelatedApps?.().then(apps => {
  if (apps.some(app => app.platform === 'webapp' && app.url && new URL(app.url, location.origin).origin === location.origin)) {
    rememberInstalled(true); syncInstalled();
  }
}).catch(() => {});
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

function showInstall() {
  if (installed()) return hide();
  document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = false; });
  const nav = document.querySelector('header nav');
  if (nav && !nav.querySelector('[data-public-install]')) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'public-install-button public-install-nav';
    button.dataset.publicInstall = '';
    button.innerHTML = `${icon('download')} Installer`;
    nav.append(button);
  }
  const main = document.querySelector('main');
  if (main && !main.querySelector('.public-install-banner')) {
    const banner = document.createElement('section');
    banner.className = 'public-install-banner';
    banner.setAttribute('aria-label', 'Installer KentraPix');
    banner.innerHTML = `<span class="public-install-symbol">${icon('phone')}</span><div><p class="public-install-eyebrow">KENTRAPIX VOUS ACCOMPAGNE</p><h2>Vos souvenirs, à portée de main.</h2><p>Installez KentraPix sur votre téléphone ou votre ordinateur et retrouvez votre espace en un geste.</p></div><button type="button" class="public-install-button" data-public-install>${icon('download')} Installer l’application</button>`;
    main.append(banner);
  }
}
showInstall();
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
