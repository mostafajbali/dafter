const cacheName = 'dafter-shell-v42';
const files = ['./', './index.html', './style.css?v=38', './env-config.js', './vendor/supabase.js', './sync-core.js?v=37', './sync-engine.js?v=36', './modules/editor-fields.js?v=38', './modules/dashboard-widgets.js?v=37', './modules/auth-gate.js?v=38', './i18n.js?v=28', './backup.js', './app.js?v=40', './cloud-device.js', './cloud.js?v=19', './manifest.webmanifest', './icon-192.png', './icon-512.png', './whatsapp.png', './assets/ibm-plex-sans-arabic-400-arabic.woff2', './assets/ibm-plex-sans-arabic-400-latin.woff2', './assets/ibm-plex-sans-arabic-500-arabic.woff2', './assets/ibm-plex-sans-arabic-500-latin.woff2', './assets/ibm-plex-sans-arabic-600-arabic.woff2', './assets/ibm-plex-sans-arabic-600-latin.woff2', './assets/ibm-plex-sans-arabic-700-arabic.woff2', './assets/ibm-plex-sans-arabic-700-latin.woff2', './assets/noto-sans-arabic.woff2', './assets/dashboard-welcome.webp'];
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(cacheName)
      .then(cache => cache.addAll(files.map(file => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('dafter-shell-') && key !== cacheName).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const path = event.request.mode === 'navigate' ? './' : event.request.url;
  const isAppFile = files.some(file => new URL(file, self.registration.scope).href === new URL(path, self.registration.scope).href);
  if (!isAppFile) return;
  if (event.request.mode === 'navigate') {
    // HTML navigation: Network-First so new deployments arrive immediately, offline falls back to cache
    event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(() => caches.open(cacheName).then(cache => cache.match('./'))));
  } else {
    // Versioned static JS/CSS/fonts/images: Cache-First for instant startup
    event.respondWith(
      caches.open(cacheName).then(cache => cache.match(event.request).then(cached => cached || fetch(event.request)))
    );
  }
});

const preferenceUrl = new URL('./notification-language', self.registration.scope).href;
const preferences = 'dafter-preferences';
self.addEventListener('message', event => {
  if (event.data?.type !== 'dafter-language' || !['ar', 'en'].includes(event.data.locale)) return;
  event.waitUntil(caches.open(preferences).then(cache => cache.put(preferenceUrl, new Response(event.data.locale))));
});

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Use a generic message. */ }
  event.waitUntil((async () => {
    const cache = await caches.open(preferences);
    const stored = await cache.match(preferenceUrl);
    const english = stored && await stored.text() === 'en';
    const body = typeof message?.body === 'string' ? message.body : '';
    const due = body.match(/^في اشتراك يحتاج متابعة بتاريخ (\d{4}-\d{2}-\d{2})\./);
    await self.registration.showNotification(english ? 'MOJITAL · Subscription reminder' : 'موجيتال · تذكير اشتراك', {
      body: english ? (due ? 'A subscription needs attention on ' + due[1] + '. Open MOJITAL for details.' :
        'Open MOJITAL to review subscriptions.') : body || 'افتح موجيتال لمراجعة الاشتراكات.',
      lang: english ? 'en' : 'ar', dir: english ? 'ltr' : 'rtl', icon: './icon-192.png'
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification.data?.newCustomer ? '#customers' : '#reminder-list';
  const target = new URL('./' + route, self.registration.scope).href;
  event.waitUntil(clients.openWindow(target));
});
