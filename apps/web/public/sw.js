/* Triage PWA Service Worker
 * - Offline app-shell caching
 * - Intercepts POST /share-target inside event.waitUntil(), persists into
 *   IndexedDB `share_queue` with `durability: 'strict'` BEFORE redirecting 303.
 * - Never wipes local outbox on update.
 */

const SHELL_CACHE = 'triage-shell-v2';
const SHARE_DB_NAME = 'triage_share_queue';
const SHARE_STORE = 'share_queue';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.svg', '/icon-512.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
  self.skipWaiting();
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

  // Never cache /api/* calls
  if (url.pathname.startsWith('/api/') || event.request.method !== 'GET') {
    return;
  }

  // Network-first for HTML navigations so deploys/rebuilds never get stuck on a stale index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok && url.origin === self.location.origin) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy))
            );
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // Stale-while-revalidate for static assets (waitUntil prevents SW termination mid-update)
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res.ok && url.origin === self.location.origin) {
            const copy = res.clone();
            const putPromise = caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy));
            event.waitUntil(putPromise);
          }
          return res;
        })
        .catch(() => cached || caches.match('/index.html'));
      if (cached) {
        event.waitUntil(networkFetch.catch(() => {}));
        return cached;
      }
      return networkFetch;
    })
  );
});
