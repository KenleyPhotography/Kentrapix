import { icon } from './icons.js';
import { appInstalled, androidDevice, iosDevice, installWebApp } from './install-platform.js';
const hide = () => document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = true; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
function help() {
  if (document.querySelector('.public-install-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'public-install-dialog';
  dialog.setAttribute('aria-labelledby', 'public-install-title');
  const title = androidDevice() ? 'KentraPix pour Android' : iosDevice() ? 'KentraPix sur iPhone et iPad' : 'KentraPix sur votre ordinateur';
  const instructions = androidDevice()
    ? '<p>Téléchargez <strong>KentraPix.apk</strong>, ouvrez le fichier, puis touchez <strong>Installer</strong> et <strong>Ouvrir</strong>.</p><a class="public-install-button" href="/KentraPix.apk" download="KentraPix.apk">Télécharger KentraPix.apk</a><p class="public-install-note">Si Android le demande, autorisez votre navigateur à installer ce fichier.</p>'
    : iosDevice()
      ? '<p>Dans Safari, touchez <strong>Partager</strong>, puis <strong>Sur l’écran d’accueil</strong> et <strong>Ajouter</strong>.</p>'
      : '<p>Dans Chrome ou Edge, cliquez sur l’icône d’installation près de la barre d’adresse, puis sur <strong>Installer KentraPix</strong>.</p><p class="public-install-note">Sur Mac avec Safari : Fichier → Ajouter au Dock. L’application s’ouvre ensuite dans sa propre fenêtre.</p>';
  dialog.innerHTML = `<form method="dialog"><button type="submit" aria-label="Fermer">${icon('close')}</button></form><span class="public-install-symbol">${icon('phone')}</span><h2 id="public-install-title">${title}</h2>${instructions}`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.showModal();
}
let installing = false;
export async function installPublicApp() {
  if (appInstalled()) return hide();
  if (installing) return;
  installing = true;
  try {
    if (!androidDevice() && await installWebApp()) return;
    help();
    if (androidDevice()) {
      const link = document.createElement('a'); link.href = '/KentraPix.apk'; link.download = 'KentraPix.apk';
      document.body.append(link); link.click(); link.remove();
    }
  } finally { installing = false; }
}
function showInstall() {
  if (appInstalled()) return hide();
  const nav = document.querySelector('header nav');
  if (nav && !nav.querySelector('[data-public-install]')) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'public-install-button public-install-nav'; button.dataset.publicInstall = '';
    const label = androidDevice() ? 'Télécharger l’application Android' : 'Installer l’application sur cet appareil';
    button.title = label; button.setAttribute('aria-label', label); button.innerHTML = icon('download'); nav.append(button);
  }
  document.querySelectorAll('[data-public-install]').forEach(el => { el.hidden = false; });
  const main = document.querySelector('main');
  if (androidDevice() && main && !main.querySelector('.public-install-banner')) {
    const banner = document.createElement('section'); banner.className = 'public-install-banner';
    banner.innerHTML = `<span class="public-install-symbol">${icon('phone')}</span><div><p class="public-install-eyebrow">KENTRAPIX SUR ANDROID</p><h2>Votre espace, à portée de main.</h2><p>Téléchargez l’APK, puis ouvrez le fichier pour installer KentraPix.</p></div><button type="button" class="public-install-button" data-public-install>${icon('download')} Télécharger l’APK</button>`; main.append(banner);
  }
}
window.addEventListener('kp-install-state', showInstall);
showInstall();
document.addEventListener('click', event => {
  if (!event.target.closest('[data-public-install]')) return;
  event.preventDefault(); installPublicApp().catch(help);
});
fetch('/api/public/editorial/settings').then(response => response.ok ? response.json() : null).then(data => {
  const url = data?.settings?.communityUrl;
  if (!url || !/^https?:\/\//i.test(url)) return;
  document.querySelectorAll('[data-community-link], #community-join, #nav-communaute, #footer-communaute').forEach(link => {
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
  });
}).catch(() => {});
