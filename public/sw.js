const pending = new Map();
function post(path, body) {
  return fetch('/api/alerts/' + path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
async function registerReceipts(client) {
  const sub = await self.registration.pushManager.getSubscription();
  if (!sub) return;
  const response = await post('register',{endpoint:sub.endpoint});
  if (response.ok && client) client.postMessage({type:'alert-registration',id:(await response.json()).id});
}
self.addEventListener('message',event => {
  if (event.data?.type === 'register-alerts') event.waitUntil(registerReceipts(event.source).catch(() => {}));
});

async function showAlert(data) {
  const marker = '/alert-receipt/' + encodeURIComponent(data.token);
  let cache;
  if (data.token) {
    try { cache = await caches.open('alert-receipts-v1'); } catch {}
  }
  if (!cache || !await cache.match(marker).catch(() => false)) {
    await self.registration.showNotification(data.title, {
      body:data.body, icon:'/icon-192-violet.png', badge:'/icon-192-violet.png',
      tag:data.tag, renotify:!data.retry, data:{url:data.url || '/'}
    });
    if (cache) {
      try {
        await cache.put(marker,new Response('1'));
        const keys = await cache.keys();
        await Promise.all(keys.slice(0,-128).map(key => cache.delete(key)));
      } catch {}
    }
  }
  if (data.token) await post('ack',{token:data.token}).catch(() => {});
}
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(),registerReceipts().catch(() => {})]));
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

  if (!data.token) return event.waitUntil(showAlert(data));
  if (!pending.has(data.token)) {
    pending.set(data.token,showAlert(data).finally(() => pending.delete(data.token)));
  }
  return event.waitUntil(pending.get(data.token));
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
