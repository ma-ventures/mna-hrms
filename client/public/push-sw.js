/* Web Push handlers, loaded into the generated service worker (see vite.config.ts importScripts). */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'MA HRMS', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'MA HRMS';
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Open HRMS tabs refresh their list right away (instead of waiting for a poll).
      wins.forEach((w) => w.postMessage({ type: 'hrms:push' }));
      // HRMS is on screen: it shows its own in-app card, so no second system notification.
      if (wins.some((w) => w.visibilityState === 'visible')) return;
      await self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/pwa/icon-192.png',
        badge: '/pwa/icon-192.png',
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        data: { url: data.url || '/' },
      });
    })(),
  );
});

// Tapping a notification focuses an open HRMS window (and navigates it) or opens a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const win of wins) {
        if (new URL(win.url).origin === self.location.origin) {
          return win.focus().then((w) => (w && 'navigate' in w ? w.navigate(target) : w));
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
