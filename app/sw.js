self.addEventListener('install', (e) => {
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'مساعد مودل الأقصى';
  const iconUrl = new URL('icons/icon.svg', self.location).toString();
  const options = {
    body: data.body || '',
    icon: iconUrl,
    badge: iconUrl,
    dir: 'rtl',
    lang: 'ar',
    vibrate: [100, 50, 100],
    data: { url: data.url || '/', eventId: data.eventId, type: data.type },
    actions: data.actions || [{ action: 'open', title: 'فتح' }]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let url = data.url || './';
  if (event.action === 'solve' && data.eventId) {
    url = `/?solve=${encodeURIComponent(data.eventId)}#event-${encodeURIComponent(data.eventId)}`;
  } else if (event.action === 'open') {
    url = data.url || './';
  }
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) { await c.focus(); try { c.navigate(url); } catch {} return; }
    }
    if (clients.openWindow) return clients.openWindow(url);
  })());
});
