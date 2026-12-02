// Keep the established shell-cache identifier; activation selectively purges
// Python runtime responses that may have been cached from an SPA HTML fallback.
const CACHE = 'examprep-v3';
const PACK_CACHE_ROOT_PREFIX = 'my-study-offline-pack-';
const PACK_CACHE_PREFIX = `${PACK_CACHE_ROOT_PREFIX}${CACHE}-`;
const PRECACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/fonts/inter/inter-latin-400-normal.woff2',
  '/fonts/inter/inter-latin-500-normal.woff2',
  '/fonts/inter/inter-latin-600-normal.woff2',
  '/fonts/inter/inter-latin-700-normal.woff2',
  '/fonts/inter/inter-latin-800-normal.woff2',
];
const OFFLINE_PACK_TRACKS = new Set(['fpsc', 'hat', 'cgei']);

self.addEventListener('install', (e) => {
  // Precache shell URLs individually so one 404 does not fail the whole install
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        PRECACHE.map((url) =>
          cache.add(url).catch(() => {
            /* ignore missing optional assets */
          })
        )
      )
    )
  );
  // Don't skipWaiting on install — the app shows an "Update available — Restart"
  // banner and sends SKIP_WAITING via postMessage when the user confirms.
  // On first visit with no controller, the SW activates on the next navigation.
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (!e.data || e.data.type !== 'CACHE_OFFLINE_PACK') return;

  const replyPort = e.ports && e.ports[0];
  const { trackId, urls } = e.data;
  const task = (async () => {
    if (!OFFLINE_PACK_TRACKS.has(trackId)) {
      throw new Error('Unknown track for offline pack');
    }
    if (!Array.isArray(urls) || urls.length === 0) {
      throw new Error('Offline pack contains no app assets');
    }

    const normalizedUrls = [...new Set(urls.map((value) => {
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error('Offline pack contains an invalid asset URL');
      }
      const url = new URL(value, location.origin);
      if (
        url.origin !== location.origin ||
        !url.pathname.startsWith('/assets/') ||
        !/\.(?:js|css|woff2|svg|png|webp|jpe?g|avif)$/i.test(url.pathname)
      ) {
        throw new Error('Offline packs may contain only same-origin app assets');
      }
      return url.href;
    }))];

    // Write into a new cache first. A failed download never destroys the last
    // complete pack; old versions are removed only after every new asset lands.
    const cacheName = `${PACK_CACHE_PREFIX}${trackId}-${Date.now()}`;
    const cache = await caches.open(cacheName);
    try {
      for (const url of normalizedUrls) {
        const existing = await caches.match(url);
        const response = existing || await fetch(url, { credentials: 'same-origin' });
        if (!response || !response.ok) {
          throw new Error('An offline-pack asset could not be downloaded');
        }
        await cache.put(url, response.clone());
      }

      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(PACK_CACHE_ROOT_PREFIX) && new RegExp(`^my-study-offline-pack-examprep-[a-f0-9]{8}-${trackId}-`).test(name) && name !== cacheName)
          .map((name) => caches.delete(name).catch(() => false))
      );

      return { ok: true, cacheName, cachedCount: normalizedUrls.length };
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })();

  e.waitUntil(
    task
      .then((result) => replyPort && replyPort.postMessage(result))
      .catch((error) => replyPort && replyPort.postMessage({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not prepare offline pack',
      }))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (shellCache) => {
      // A prior SPA fallback could have cached index.html as a successful
      // Python module response. Remove only runtime-path entries, not the
      // established shell cache or any explicitly saved offline packs.
      const requests = await shellCache.keys();
      await Promise.all(
        requests
          .filter((request) => new URL(request.url).pathname.startsWith('/python-lab/'))
          .map((request) => shellCache.delete(request))
      );
    }).then(() => caches.keys()).then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE && !key.startsWith(PACK_CACHE_ROOT_PREFIX))
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Never cache the service worker script itself or the manifest
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.json') {
    return;
  }

  // Network-first for navigation requests so users always get the latest HTML.
  // Register cache maintenance with waitUntil synchronously so the worker cannot
  // be terminated between returning the response and finishing the cache write.
  if (req.mode === 'navigate') {
    const networkResponse = fetch(req);
    e.respondWith(
      networkResponse.catch(() => caches.match(req).then((c) => c || caches.match('/')))
    );
    e.waitUntil(
      networkResponse
        .then((res) => {
          // Never replace a known-good offline document with an HTTP error page.
          if (!res.ok) return;
          return caches.open(CACHE).then((c) => c.put(req, res.clone()));
        })
        .catch(() => {
          // Network/cache failures are best-effort; the response fallback remains usable.
        })
    );
    return;
  }

  // Stale-while-revalidate for everything else (hashed assets are immutable).
  // Keep the update alive independently of whether a cached response is returned.
  const cachedResponse = caches.match(req);
  const networkResponse = fetch(req);
  e.waitUntil(
    networkResponse
      .then((res) => {
        if (!res.ok) return;
        // A hosting SPA fallback can return index.html with status 200 for a
        // missing runtime asset. Never persist HTML as an executable/runtime
        // response; doing so poisons later worker imports even after recovery.
        if (
          url.pathname.startsWith('/python-lab/') &&
          (res.headers.get('content-type') || '').toLowerCase().startsWith('text/html')
        ) return;
        return caches.open(CACHE).then((c) => c.put(req, res.clone()));
      })
      .catch(() => {
        // Cache updates are best-effort; a cached response remains usable.
      })
  );
  e.respondWith(
    cachedResponse.then((cached) => cached || networkResponse.catch(() => cached))
  );
});
