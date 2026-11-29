export const androidDevice = () => /android/i.test(navigator.userAgent);
export const iosDevice = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const nativeApp = () => /KentraPixApp\//i.test(navigator.userAgent) || !!window.Capacitor?.isNativePlatform?.() || window.kentrapixApp?.platform === 'desktop';
const key = () => androidDevice() ? 'kp-apk-installed' : 'kp-web-installed';
const save = value => { try { value ? localStorage.setItem(key(), '1') : localStorage.removeItem(key()); } catch {} };
let prompt = null;
export function appInstalled() {
  if (nativeApp() || !androidDevice() && standalone()) { save(true); return true; }
  try { return localStorage.getItem(key()) === '1'; } catch { return false; }
}
const notify = () => window.dispatchEvent(new Event('kp-install-state'));
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  if (androidDevice() || nativeApp() || standalone()) return;
  prompt = event; save(false); notify();
});
window.addEventListener('appinstalled', () => { if (!androidDevice()) { prompt = null; save(true); notify(); } });
matchMedia('(display-mode: standalone)').addEventListener('change', () => { appInstalled(); notify(); });
window.addEventListener('storage', event => { if ([key(), null].includes(event.key)) notify(); });
window.addEventListener('pageshow', () => { appInstalled(); notify(); });
export async function installWebApp() {
  if (appInstalled()) return true;
  if (!prompt) return false;
  const event = prompt; prompt = null;
  await event.prompt();
  const choice = await event.userChoice;
  if (choice?.outcome === 'accepted') { save(true); notify(); }
  return true;
}
appInstalled();
