self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'New Finance Role',
    body: 'Tap to view matching job',
    url: '/',
    tag: 'finance-radar'
  };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    if (event.data) data.body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192-violet.png',
      badge: '/icon-192-violet.png',
      tag: data.tag,
      renotify: true,
      data: { url: data.url || '/' }
    })
  );
});

// The same job-specific scheme confirmed working in the iPhone feed.
function linkedInJobId(value) {
  const raw = String(value || '');
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/jobs\/view\//i.test(raw)) return null;
  return raw.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)(?:[/?#]|$)/i)?.[1] || null;
}
function isIOSWorker() {
  return /iPhone|iPad|iPod/i.test(self.navigator.userAgent || '');
}
async function openRadarJob(id) {
  const path = '/?notificationJob=' + encodeURIComponent(id);
  return self.clients.openWindow(path);
}
async function handleNotificationClick(targetUrl) {
  const id = linkedInJobId(targetUrl);
  if (id && isIOSWorker()) {
    // Attempt the app scheme directly from the notification's user activation.
    // If WebKit rejects it, open an in-scope page with the known-working job link.
    try {
      await self.clients.openWindow('linkedin://jobs/view/' + id);
      return;
    } catch {
      return openRadarJob(id);
    }
  }
  if (targetUrl === '/') {
    const clients = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for (const client of clients) if ('focus' in client) return client.focus();
  }
  return self.clients.openWindow(targetUrl);
}
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(handleNotificationClick(event.notification.data?.url || '/'));
});
