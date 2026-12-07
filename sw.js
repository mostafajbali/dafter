const cacheName = 'dafter-shell-v3';
const files = ['./', './index.html', './style.css', './app.js', './secrets.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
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
