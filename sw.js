// Контент-планер: офлайн-кеш. Версія змінюється при кожній збірці.
const CACHE = 'planer-0b6d6a9abc';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'firebase.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'fonts/manrope-cyrillic-400-normal.woff2', 'fonts/manrope-cyrillic-500-normal.woff2', 'fonts/manrope-cyrillic-700-normal.woff2',
  'fonts/manrope-latin-400-normal.woff2', 'fonts/manrope-latin-500-normal.woff2', 'fonts/manrope-latin-700-normal.woff2',
  'fonts/unbounded-cyrillic-500-normal.woff2', 'fonts/unbounded-cyrillic-600-normal.woff2',
  'fonts/unbounded-latin-500-normal.woff2', 'fonts/unbounded-latin-600-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('planer-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // сторінка: миттєво з кешу; нова версія приходить через оновлення воркера (плашка «Оновити»)
    e.respondWith(caches.match('index.html').then(hit => hit || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});

// нагадування з сервера (GitHub Actions)
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  const n = self.registration.showNotification(d.title || 'Контент-планер', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || undefined, data: { url: d.url || './' } });
  const b = (typeof d.badge === 'number' && self.navigator && navigator.setAppBadge) ? navigator.setAppBadge(d.badge).catch(() => {}) : Promise.resolve();
  e.waitUntil(Promise.all([n, b]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => { for (const c of cs) { if ('focus' in c) return c.focus(); } return self.clients.openWindow(url); }));
});
