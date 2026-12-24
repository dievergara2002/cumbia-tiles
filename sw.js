// Service worker mínimo: permite instalar la app y abrir el cargador sin internet.
// El juego en sí (carpetas v/...) siempre se pide a la red para que las versiones no se mezclen.
const CACHE = 'ct-loader-2'; // antes: ct-loader-1
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'manifest.webmanifest', 'icon-192.png', 'portada.jpg'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/v/')) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
// Avisos para el administrador: alguien creó su cuenta y espera que lo acepten
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || 'Cumbia Tiles', { body: d.body || '', icon: 'icon-192.png', tag: 'solicitud', renotify: true, data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => x.url.includes('/v/'));
    if (!c) return self.clients.openWindow(e.notification.data.url);
    c.postMessage('solicitudes');
    return c.focus();
  }));
});
