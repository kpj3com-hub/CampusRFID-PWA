const cacheName = 'campus-shell-v18';
const shell = ['./','./index.html','./styles.css','./app.js','./setup.js','./transport.js','./i18n.js','./files.js','./fflate.js','./jsQR.js','./profile.js','./qr-camera.js',
  './manifest.webmanifest','./favicon.png','./apple-touch-icon.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png',
  './ui-attendance.png','./ui-loans.png','./ui-inventory.png','./ui-registry.png','./ui-home.png','./ui-history.png','./ui-reports.png','./ui-settings.png','./ui-rfid.png','./ui-confirm.png','./ui-esp32.png','./ui-wifi.png','./ui-qr.png','./ui-backup.png','./ui-xlsx.png','./ui-pdf.png',
  './ui-teacher.png','./ui-equipment.png','./ui-check-in.png','./ui-check-out.png'];
const allowed = new Set(shell.map(file => new URL(file,self.registration.scope).href));
const index = new URL('./index.html',self.registration.scope).href;
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache =>
  cache.addAll([...allowed].map(url => new Request(url,{cache:'reload'}))))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('campus-shell-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const document = request.mode === 'navigate' &&
    (url.origin + url.pathname === self.registration.scope || url.origin + url.pathname === index);
  if (!document && !allowed.has(request.url)) return;
  // Serve the installed shell as a unit while this worker controls the client.
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(document ? index : request)) ?? Response.error()));
});
