const CACHE_NAME = 'gossenns-shell-v2';
const APP_SHELL = ['/','/manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("gossenns-shell-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof payload.title === 'string' ? payload.title : 'Autohaus Gossenns';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : 'Du hast eine neue Mitteilung.',
    icon: '/app-icon.svg',
    badge: '/app-icon.svg',
    tag: typeof payload.tag === 'string' ? payload.tag : 'gossenns-message',
    data: { url: typeof payload.url === 'string' ? payload.url : '/' },
    renotify: false
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const dest = new URL(event.notification.data?.url || '/', self.location.origin);
  const target = dest.origin===self.location.origin ? dest.href : self.location.origin;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const existing = clients.find(client => new URL(client.url).origin === self.location.origin);
      if (existing) {
        existing.navigate(target);
        return existing.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
