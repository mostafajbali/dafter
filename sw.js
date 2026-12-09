const cacheName = 'dafter-shell-v16';
const files = ['./', './index.html', './style.css', './backup.js', './app.js', './cloud-device.js', './cloud.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './whatsapp.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('dafter-shell-') && key !== cacheName).map(key => caches.delete(key))
  )));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const path = event.request.mode === 'navigate' ? './' : event.request.url;
  const isAppFile = files.some(file => new URL(file, self.registration.scope).href === new URL(path, self.registration.scope).href);
  if (isAppFile) {
    event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match(path))));
  }
});

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Use a generic message. */ }
  event.waitUntil(self.registration.showNotification('موجيتال · تذكير اشتراك', {
    body: typeof message?.body === 'string' ? message.body : 'افتح موجيتال لمراجعة الاشتراكات.',
    icon: './icon-192.png'
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification.data?.newCustomer ? '#customers' : '#reminder-list';
  const target = new URL('./' + route, self.registration.scope).href;
  event.waitUntil(clients.openWindow(target));
});
