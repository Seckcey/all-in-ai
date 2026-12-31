// Shows the messages this site sends, and nothing else. It does not come between the browser and the server.
self.addEventListener('push', (event) => {
  let note = {};
  try { note = event.data.json(); } catch { /* A message without words is still worth a look. */ }
  event.waitUntil(self.registration.showNotification(note.title || 'All-in Ai', {
    body: note.body || '', tag: note.tag, renotify: Boolean(note.tag), icon: '/android-chrome-192x192.png', badge: '/badge.png', data: { url: note.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }), tab = tabs.find((t) => t.visibilityState === 'visible') || tabs[0];
    if (!tab) return self.clients.openWindow(url.href);
    // An open tab may be running the models. Loading it again would interrupt the match, so it is only told where to go.
    tab.postMessage({ open: url.pathname });
    return tab.focus();
  })());
});
