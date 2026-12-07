// Phone access's service worker: it only lets the phone add the page to its home screen. Nothing is cached,
// so the phone always shows the Workshop as it is now.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
