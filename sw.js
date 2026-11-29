// Service worker KentraPix : rend le site installable et utilisable SANS connexion une fois qu'on s'est connecté.
// Réseau d'abord (les mises à jour s'affichent tout de suite) ; ce qui a déjà été vu est gardé sur l'appareil
// comme secours hors connexion : pages, données du compte, photos consultées. Tout est effacé à la déconnexion
// et à la connexion (message « kp-clear »), pour qu'un autre compte sur le même appareil ne voie jamais ces données.
const SHELL_CACHE = 'kentrapix-public-shell-v11';
const PUBLIC_ASSET = /^\/(css|js|logo|img)\/|^\/manifest\.webmanifest$/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== SHELL_CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', event => {
  if (event.data === 'kp-clear') event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== SHELL_CACHE).map(key => caches.delete(key)))));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (/^\/(api|media)(?:\/|$)/.test(url.pathname)) {
    event.respondWith(fetch(req, { cache: 'no-store' }).catch(() => new Response(JSON.stringify({ error: 'Reconnectez-vous pour vérifier votre accès.' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-KentraPix-Offline': '1' } })));
  } else if (PUBLIC_ASSET.test(url.pathname)) {
    event.respondWith(fetch(req).then(async res => {
      if (res.ok) { const cache = await caches.open(SHELL_CACHE); await cache.put(req, res.clone()); }
      return res;
    }).catch(async () => (await caches.match(req, { cacheName: SHELL_CACHE })) || Response.error()));
  }
});

// ---------- Notifications sur téléphone (Web Push) ----------
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'KentraPix', {
    body: data.body || '',
    icon: '/logo/icon-192.png',
    badge: '/logo/badge-96.png', // « K » blanc : la barre d'état Android ne garde que la silhouette
    tag: data.tag || undefined,
    renotify: !!data.tag,
    vibrate: [90, 40, 90],
    timestamp: Date.now(),
    actions: [{ action: 'open', title: 'Ouvrir KentraPix' }],
    data: { url: data.url || '/' },
  }));
});

// Toucher la notification : ouvre (ou ramène au premier plan) KentraPix sur la bonne page.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const client of list) {
      if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
        if ('navigate' in client) client.navigate(url).catch(() => {});
        return client.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
