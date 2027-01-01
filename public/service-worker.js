const SCOPE = new URL(self.registration.scope);
const CACHE_PREFIX = 'skatequest-shell-';
const CACHE = CACHE_PREFIX + 'v8:' + SCOPE.pathname;
const scopedPath = path => new URL(path.replace(/^\//, ''), SCOPE).pathname;
const SHELL = [
  scopedPath('/'),
  scopedPath('/manifest.webmanifest'),
  scopedPath('/icon-192.svg'),
  scopedPath('/icon-512.svg'),
];

function isSensitive(request, url) {
  const path = url.pathname.slice(SCOPE.pathname.length).replace(/\/$/, '');
  return (
    Boolean(url.search) ||
    request.headers.has('Authorization') ||
    /(^|\/)(auth|callback|reset-password|login|signup|sign-up|register|forgot-password)(\/|$)/i.test(path)
  );
}

async function save(cache, request, response) {
  if (response.ok && !response.redirected && response.type === 'basic' &&
      !/\b(no-store|private)\b/i.test(response.headers.get('Cache-Control') || '')) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // Storage can be unavailable or full; never break a successful network response.
    }
  }
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key =>
      key !== CACHE && (key === CACHE_PREFIX + 'v7' ||
        (key.startsWith(CACHE_PREFIX) && key.endsWith(':' + SCOPE.pathname)))
    ).map(key => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin ||
      !url.pathname.startsWith(SCOPE.pathname) || isSensitive(request, url)) return;

  const navigation = request.mode === 'navigate';
  const asset = ['script', 'style', 'font', 'image'].includes(request.destination);
  if (!navigation && !asset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    try {
      const response = await fetch(request);
      return cache ? await save(cache, request, response) : response;
    } catch {
      const cached = cache ? await cache.match(request).catch(() => null) : null;
      if (cached) return cached;
      if (navigation) {
        return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SkateQuest offline</title><body style="background:#05070b;color:white;font:18px system-ui;padding:24px"><h1>You are offline</h1><p>This SkateQuest page is not saved yet. Reconnect and try again.</p><p><a style="color:#f09a78" href="' + SCOPE.pathname + '">Open SkateQuest</a></p></body></html>', {
          status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return Response.error();
    }
  })());
});
