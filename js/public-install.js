import { icon } from './icons.js';

// Only the Android APK confirms native installation; a web shortcut is separate.
const inApp = () => /KentraPixApp\//i.test(navigator.userAgent) || !!window.Capacitor?.isNativePlatform?.();
const rememberInstalled = () => { try { localStorage.setItem('kp-apk-installed', '1'); } catch {} };
const installed = () => { if (inApp()) return true; try { return localStorage.getItem('kp-apk-installed') === '1'; } catch { return false; } };
const hide = () => document.querySelectorAll('[data-public-install], .public-install-banner').forEach(el => { el.hidden = true; });
const syncInstalled = () => { if (inApp()) rememberInstalled(); if (installed()) hide(); };
if (inApp()) rememberInstalled();
window.addEventListener('beforeinstallprompt', event => event.preventDefault());
window.addEventListener('storage', event => { if (event.key === 'kp-apk-installed' || event.key === null) syncInstalled(); });
window.addEventListener('pageshow', syncInstalled);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncInstalled(); });
navigator.getInstalledRelatedApps?.().then(apps => {
  if (apps.some(app => app.platform === 'play' && app.id === 'com.kenleyelysee.kentrapix')) { rememberInstalled(); syncInstalled(); }
}).catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

function help() {
  const dialog = document.createElement('dialog');
  dialog.className = 'public-install-dialog';
  dialog.setAttribute('aria-labelledby', 'public-install-title');
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  dialog.innerHTML = `<form method="dialog"><button type="submit" aria-label="Fermer">${icon('close')}</button></form>
    <span class="public-install-symbol">${icon('phone')}</span><h2 id="public-install-title">Installer KentraPix sur Android</h2>
    <p>1. T?l?chargez <strong>KentraPix.apk</strong>.<br>2. Ouvrez le fichier depuis vos t?l?chargements.<br>3. Touchez <strong>Installer</strong>, puis <strong>Ouvrir</strong>.</p>
    <a class="public-install-button" href="/KentraPix.apk" download="KentraPix.apk">${icon('download')} T?l?charger KentraPix.apk</a>
    <p class="public-install-note">Si Android le demande, autorisez votre navigateur ? installer ce fichier.</p>
    <p class="public-install-note">${ios ? 'Le fichier APK fonctionne uniquement sur Android. Sur iPhone et iPad, utilisez KentraPix dans votre navigateur.' : 'Sur ordinateur, transf?rez le fichier sur votre t?l?phone Android pour l?installer.'}</p>
    <p class="public-install-note">Depuis WhatsApp ou Instagram, ouvrez le site dans Chrome si le t?l?chargement ne d?marre pas.</p>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.showModal();
}

export async function installPublicApp() {
  if (installed()) return hide();
  help();
  if (/android/i.test(navigator.userAgent)) {
    const link = document.createElement('a');
    link.href = '/KentraPix.apk'; link.download = 'KentraPix.apk';
    document.body.append(link); link.click(); link.remove();
  }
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
