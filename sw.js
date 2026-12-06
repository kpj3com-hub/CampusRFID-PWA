const scope = new URL(self.registration.scope);
const generation = 'campus-shell-v27';
const cacheName = scope.pathname === '/' ? generation : generation+':'+scope.pathname;
const shell = ['./','./index.html','./styles.css','./app.js','./setup.js','./transport.js','./i18n.js','./files.js','./fflate.js','./jsQR.js','./profile.js','./qr-camera.js','./report-data.js','./report-engine.js','./report-worker.js',
  './academic-reference.js','./compatibility.js','./menu-ui.js','./manifest.webmanifest','./favicon.png','./apple-touch-icon.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png',
  './ui-attendance.png','./ui-loans.png','./ui-inventory.png','./ui-registry.png','./ui-home.png','./ui-history.png','./ui-reports.png','./ui-settings.png','./ui-rfid.png','./ui-confirm.png','./ui-esp32.png','./ui-wifi.png','./ui-qr.png','./ui-backup.png','./ui-xlsx.png','./ui-pdf.png',
  './ui-teacher.png','./ui-equipment.png','./ui-check-in.png','./ui-check-out.png'];
const versioned = new Set(['./app.js','./styles.css','./transport.js','./i18n.js','./compatibility.js','./menu-ui.js','./files.js','./report-data.js','./academic-reference.js']);
const allowed = new Map();
for (const file of shell) {
  const url = new URL(file,scope);
  const key = url.href;
  if (versioned.has(file)) url.search = '?v27';
  allowed.set(key,url.href);
  allowed.set(url.href,url.href);
}
const index = new URL('./index.html',self.registration.scope).href;
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache =>
  cache.addAll([...new Set(allowed.values())].map(url => new Request(url,{cache:'reload'}))))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('campus-shell-') && key !== cacheName).map(async key => {
    const old = await caches.open(key);
    const entries = await old.keys();
    // Earlier workers used shared names. Delete only a cache wholly owned by this scope.
    const ownsIndex = entries.some(request => request.url === index);
    const hasOtherIndex = entries.some(request =>
      new URL(request.url).pathname.endsWith('/index.html') && request.url !== index);
    if (ownsIndex && !hasOtherIndex) await caches.delete(key);
  })))));
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const document = request.mode === 'navigate' &&
    (url.origin + url.pathname === self.registration.scope || url.origin + url.pathname === index);
  if (!document && !allowed.has(request.url)) return;
  // Serve the installed shell as a unit while this worker controls the client.
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(document ? index : allowed.get(request.url))) ?? Response.error()));
});
