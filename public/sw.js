// The worker owns this installation's count. Serialize push, tap and feed events
// so two simultaneous pushes cannot overwrite each other's cache changes.
let badgeQueue = Promise.resolve();
let badgeState;
function updateBadge(change) {
  badgeQueue = badgeQueue.then(async () => {
    let cache;
    try {
      cache = await caches.open('finance-badge-v1');
      if (!badgeState) badgeState = await (await cache.match('/badge-state'))?.json();
    } catch {}
    badgeState ||= {unread:[],seen:[]};
    const unread = new Map(badgeState.unread);
    const seen = new Set(badgeState.seen);
    const markSeen = key => {
      unread.delete(key);
      seen.add(key);
    };
    const add = key => {
      if (key && !seen.has(key) && !unread.has(key)) unread.set(key,Date.now());
    };
    if (change.type === 'badge-open') markSeen(change.key);
    if (change.type === 'badge-push') add(change.key);
    if (change.type === 'badge-feed') {
      const active = new Set(change.active);
      for (const key of active) add(key);
      for (const key of change.closed) markSeen(key);
      // A feed request started before a push can return an older snapshot.
      for (const [key,added] of unread) {
        if (!active.has(key) && added < change.started) unread.delete(key);
      }
    }
    const next = {unread:[...unread],seen:[...seen].slice(-1600)};
    if (JSON.stringify(next) !== JSON.stringify(badgeState)) {
      badgeState = next;
      try { await cache?.put('/badge-state',new Response(JSON.stringify(next))); } catch {}
    }
    try {
      if (unread.size) await self.navigator.setAppBadge?.(unread.size);
      else await self.navigator.clearAppBadge?.();
    } catch {}
    const message = {type:'badge-state',keys:[...unread.keys()]};
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for (const client of windows) client.postMessage(message);
  }).catch(() => {});
  return badgeQueue;
}
self.addEventListener('message',event => {
  const change = event.data;
  if (change?.type === 'badge-feed' || change?.type === 'badge-open') {
    event.waitUntil(updateBadge(change));
  }
});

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
      tag:data.tag, renotify:!data.retry, data:{badgeKey:data.badgeKey,url:data.url || '/'}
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
    const badge = data.badgeKey ? updateBadge({type:'badge-push',key:data.badgeKey}) : null;
    pending.set(data.token,Promise.all([showAlert(data),badge]).finally(() => pending.delete(data.token)));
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
  const {url,badgeKey} = event.notification.data || {};
  const opening = handleNotificationClick(url || '/');
  const reading = badgeKey ? updateBadge({type:'badge-open',key:badgeKey}) : null;
  event.waitUntil(Promise.all([opening,reading]));
});
