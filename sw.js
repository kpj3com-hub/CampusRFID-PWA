const cacheName = 'campus-shell-v15';
const shell = ['./','./index.html','./styles.css','./app.js','./setup.js','./transport.js','./i18n.js','./files.js','./fflate.js','./jsQR.js','./profile.js','./qr-camera.js',
  './manifest.webmanifest','./favicon.png','./apple-touch-icon.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png',
  './ui-attendance.png','./ui-loans.png','./ui-inventory.png','./ui-registry.png','./ui-home.png','./ui-history.png','./ui-reports.png','./ui-settings.png','./ui-rfid.png','./ui-confirm.png','./ui-esp32.png','./ui-wifi.png','./ui-qr.png','./ui-backup.png','./ui-xlsx.png','./ui-pdf.png'];
const allowed = new Set(shell.map(file => new URL(file,self.registration.scope).href));
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('campus-shell-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !allowed.has(event.request.url)) return;
  event.respondWith(fetch(event.request).catch(async () =>
    (await caches.open(cacheName)).match(event.request)));
});
