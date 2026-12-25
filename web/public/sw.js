// Service worker: keeps the app itself available offline and shows wicket notifications.
// Match data is not cached here. The page saves the latest scorecard itself (see useMatch.ts).
const CACHE = 'krikbuzz-v2';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch('/', { cache: 'no-store' });
    const html = await page.clone().text();
    await cache.put('/', page);
    // The built page lists its own script and style files, whose names change with every build.
    const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    await cache.addAll([...new Set(files)]);
    // The style sheet in turn lists the fonts.
    for (const file of files.filter((f) => f.endsWith('.css'))) {
      const css = await (await cache.match(file)).text();
      await cache.addAll([...css.matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) => new URL(m[1], new URL(file, location.origin)).href));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  const key = event.request.mode === 'navigate' ? '/' : event.request;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(key);
    if (saved && url.pathname.startsWith('/assets/')) return saved; // hashed file names never change
    try {
      const fresh = await fetch(event.request);
      if (fresh.ok) await cache.put(key, fresh.clone());
      return fresh;
    } catch {
      return saved ?? Response.error();
    }
  })());
});

self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(data.title ?? 'Wicket!', {
    body: data.body, icon: '/icon-192.png', tag: `wicket-${data.matchId}`, renotify: true, data: { matchId: data.matchId },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (open) await open.focus();
    else await self.clients.openWindow(`/?match=${encodeURIComponent(event.notification.data?.matchId ?? 'demo')}`);
  })());
});
