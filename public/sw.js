/* @GHOST AI Service Worker — Network-first navigations, SWR static assets, strict zero-API/auth caching */
const CACHE_VERSION = 'ghost-ai-v1-dev';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const CORE_SHELL_URLS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

const BUILT_ASSETS = /*__PRECACHE_START__*/[]/*__PRECACHE_END__*/;

function isUncacheableRequest(url, request) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Strictly scope Service Worker interception to same-origin static/app-shell requests.
  // Never intercept or cache external APIs, Firebase Auth, Firestore, or OAuth origins.
  if (url.origin !== self.location.origin) {
    return true;
  }

  // Never cache AI, API, WebSocket, auth, or update-sensitive manifests/SW
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/__/') ||
    url.pathname === '/healthz' ||
    url.pathname === '/sw.js' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    return true;
  }

  return false;
}

self.addEventListener('install', (event) => {
  const urlsToCache = Array.from(new Set([...CORE_SHELL_URLS, ...BUILT_ASSETS]));
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      await Promise.allSettled(
        urlsToCache.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: 'reload' }))
        )
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== STATIC_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (isUncacheableRequest(url, request)) {
    return;
  }

  // 1. Network-first for page navigations; fallback to branded offline page (or cached shell for autostart)
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok && url.pathname === '/') {
            const shellCache = await caches.open(SHELL_CACHE);
            shellCache.put('/index.html', networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          if (url.searchParams.get('autostart') === '1') {
            const cachedShell = await caches.match('/index.html');
            if (cachedShell) return cachedShell;
          }
          const offlineFallback = await caches.match('/offline.html');
          if (offlineFallback) return offlineFallback;
          const fallbackRoot = await caches.match('/');
          if (fallbackRoot) return fallbackRoot;
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  // 2. Stale-while-revalidate for static assets (JS, CSS, images, fonts, icons)
  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);

      const fetchPromise = fetch(request)
        .then((networkRes) => {
          if (networkRes && (networkRes.status === 200 || networkRes.type === 'opaque')) {
            cache.put(request, networkRes.clone()).catch(() => {});
          }
          return networkRes;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(fetchPromise);
        return cached;
      }

      const networkRes = await fetchPromise;
      if (networkRes) return networkRes;

      const shellMatch = await caches.match(request);
      if (shellMatch) return shellMatch;

      return new Response('', { status: 504, statusText: 'Offline asset unavailable' });
    })()
  );
});
