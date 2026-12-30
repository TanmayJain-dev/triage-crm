/* Triage PWA Service Worker (v5)
 * - Cache-first for immutable hashed /assets/* (never returns text/html for JS/CSS/fonts)
 * - Network-first with 5s lie-fi timeout for HTML navigations (preserving deep SPA routes & query params)
 * - Complete bypass for /api/* and Range (206 Partial Content) requests (Drive PDF streaming safety)
 * - Controlled update via postMessage({ type: 'SKIP_WAITING' }) — no jarring mid-session reload
 * - Intercepts POST /share-target inside event.waitUntil(), persists into
 *   IndexedDB `share_queue` with `durability: 'strict'` BEFORE redirecting 303.
 * - Never wipes local outbox on update.
 */

const SHELL_CACHE = 'triage-shell-v5';
const SHARE_DB_NAME = 'triage_share_queue';
const SHARE_STORE = 'share_queue';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.svg', '/icon-512.svg'];
const NAV_TIMEOUT_MS = 5000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('triage-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedPayloadStrict(record) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(SHARE_STORE, 'readwrite', { durability: 'strict' });
    } catch {
      tx = db.transaction(SHARE_STORE, 'readwrite');
    }
    tx.objectStore(SHARE_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Android PWA Web Share Target handler
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    const shareId = self.crypto.randomUUID();
    const persistPromise = (async () => {
      const formData = await event.request.formData();
      const title = String(formData.get('title') || '');
      const text = String(formData.get('text') || '');
      const sharedUrl = String(formData.get('url') || '');
      const files = [];

      for (const entry of formData.getAll('media')) {
        if (entry && typeof entry === 'object' && 'arrayBuffer' in entry) {
          const buffer = await entry.arrayBuffer();
          files.push({
            name: entry.name || 'shared-file',
            type: entry.type || 'application/octet-stream',
            size: entry.size || buffer.byteLength,
            buffer,
          });
        }
      }

      await saveSharedPayloadStrict({
        id: shareId,
        title,
        text,
        url: sharedUrl,
        files,
        receivedAt: new Date().toISOString(),
      });
    })();

    event.waitUntil(persistPromise);
    event.respondWith(
      persistPromise
        .then(() => Response.redirect(`/?inbox=shared&id=${encodeURIComponent(shareId)}`, 303))
        .catch(() => Response.redirect('/?inbox=shared&error=1', 303))
    );
    return;
  }

  // Never intercept /api/*, cross-origin, non-GET, or Range (206 Drive PDF stream) requests
  if (
    url.origin !== self.location.origin ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    event.request.method !== 'GET' ||
    event.request.headers.has('range') ||
    (event.request.cache === 'only-if-cached' && event.request.mode !== 'same-origin')
  ) {
    return;
  }

  // Network-first with 5s timeout for HTML navigations (preserves deep SPA paths & query params)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(event.request, NAV_TIMEOUT_MS)
        .then((res) => {
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && contentType.includes('text/html')) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy))
            );
          }
          if (res.status === 404) {
            return caches.match('/index.html').then((r) => r || caches.match('/') || res);
          }
          return res;
        })
        .catch(() =>
          caches
            .match('/index.html')
            .then((r) => r || caches.match('/'))
            .then((r) => r || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
        )
    );
    return;
  }

  // Cache-first for immutable hashed /assets/* (NEVER return text/html fallback for JS/CSS/fonts!)
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request)
          .then((res) => {
            const contentType = (res.headers.get('content-type') || '').toLowerCase();
            if (contentType.includes('text/html')) {
              return new Response('', { status: 404, headers: { 'Content-Type': 'text/plain' } });
            }
            if (res.ok) {
              const copy = res.clone();
              event.waitUntil(
                caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy))
              );
            }
            return res;
          })
          .catch(() => new Response('', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
      })
    );
    return;
  }

  // Stale-while-revalidate for other same-origin static files (manifest, icons)
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && !contentType.includes('text/html')) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy))
            );
          }
          return res;
        })
        .catch(() => cached || new Response('', { status: 503 }));
      if (cached) {
        event.waitUntil(networkFetch.catch(() => {}));
        return cached;
      }
      return networkFetch;
    })
  );
});
