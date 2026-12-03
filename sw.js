const cacheName = 'campus-shell-v9';
const shell = ['./','./index.html','./styles.css','./app.js','./transport.js','./i18n.js','./files.js','./fflate.js','./jsQR.js','./profile.js','./qr-camera.js',
  './manifest.webmanifest','./favicon.png','./apple-touch-icon.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png'];
const allowed = new Set(shell.map(file => new URL(file,self.registration.scope).href));
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('campus-shell-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !allowed.has(event.request.url)) return;
  event.respondWith(fetch(event.request).catch(async () =>
    (await caches.open(cacheName)).match(event.request)));
});
