/**
 * Fast local-first file cache & Desktop loopback resolver.
 *
 * Lookup order for Drive files:
 * 1. Triage Desktop local mirror (`/local/files/:id`) — streams straight from `~/Triage/`
 *    via loopback HTTP 206 Range in 1-5 ms (zero network, zero Worker hop).
 * 2. Browser Cache API (`triage-files-v1`, LRU capped at 150 MB) — opens cached PDFs,
 *    photos, and docs instantaneously on repeat visits and offline on PC & phone.
 * 3. Live network fetch (`/api/drive/files/:id/content`) — saved to Cache API when <= 25 MB.
 */

const FILE_CACHE_NAME = 'triage-files-v1';
const CACHE_INDEX_KEY = 'triage:fileCacheIndex:v1';
const MAX_CACHE_BYTES = 150 * 1024 * 1024; // 150 MB LRU cap
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // Matches Worker 25 MB cap

export const FAST_PDF_FULL_FETCH_LIMIT = 8 * 1024 * 1024; // 8 MB — single fetch beats serial Range hops

interface CacheIndexEntry {
  key: string;
  url: string;
  size: number;
  version: string;
  lastAccess: number;
}

export interface LocalCompanionStatus {
  available: boolean;
  localRoot?: string;
  lastSyncAt?: string | null;
  totalFiles?: number;
  totalBytes?: number;
  hasNativeOpen?: boolean;
}

let cachedLocalStatus: Promise<LocalCompanionStatus> | null = null;

function isLoopbackHost(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === 'localhost'
  );
}

/**
 * Probes whether the Triage Desktop local loopback server is serving this origin.
 * Cached for the lifetime of the tab so checks cost 0 ms after boot.
 */
export function getLocalCompanionStatus(): Promise<LocalCompanionStatus> {
  if (cachedLocalStatus) return cachedLocalStatus;
  cachedLocalStatus = (async () => {
    if (!isLoopbackHost()) return { available: false };
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 350);
      const res = await fetch('/local/status', { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) return { available: false };
      const data = (await res.json()) as Partial<LocalCompanionStatus>;
      return {
        available: Boolean(data.available),
        localRoot: data.localRoot,
        lastSyncAt: data.lastSyncAt ?? null,
        totalFiles: data.totalFiles,
        totalBytes: data.totalBytes,
        hasNativeOpen: Boolean(data.hasNativeOpen),
      };
    } catch {
      return { available: false };
    }
  })();
  return cachedLocalStatus;
}

export function resetLocalCompanionProbe(): void {
  cachedLocalStatus = null;
}

/**
 * Checks if a Drive file exists in the local `~/Triage/` mirror via the Desktop server.
 * Returns the loopback Range-capable URL (`/local/files/:id`) when present, else null.
 */
export async function resolveLocalMirrorUrl(
  fileId: string,
  modifiedTime?: string
): Promise<string | null> {
  const status = await getLocalCompanionStatus();
  if (!status.available) return null;
  const qs = modifiedTime ? `?v=${encodeURIComponent(modifiedTime)}` : '';
  const url = `/local/files/${encodeURIComponent(fileId)}${qs}`;
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (res.ok) return url;
  } catch {
    // Fall through to Cache API / remote
  }
  return null;
}

export async function openInNativeViewer(fileId: string): Promise<boolean> {
  const status = await getLocalCompanionStatus();
  if (!status.available || !status.hasNativeOpen) return false;
  try {
    const res = await fetch('/local/open-native', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function triggerLocalSync(): Promise<{
  ok: boolean;
  message?: string;
}> {
  const status = await getLocalCompanionStatus();
  if (!status.available) return { ok: false, message: 'Desktop local sync server is not running.' };
  try {
    const res = await fetch('/local/sync', { method: 'POST' });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, message: data?.message || data?.error || `Sync failed (HTTP ${res.status})` };
    }
    resetLocalCompanionProbe();
    return { ok: true, message: data.message || 'Local folder synced.' };
  } catch {
    return { ok: false, message: 'Could not reach local sync service.' };
  }
}

function readIndex(): Record<string, CacheIndexEntry> {
  try {
    const raw = window.localStorage.getItem(CACHE_INDEX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CacheIndexEntry>) : {};
  } catch {
    return {};
  }
}

function writeIndex(index: Record<string, CacheIndexEntry>): void {
  try {
    window.localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(index));
  } catch {
    // Ignore storage quota errors
  }
}

function cacheRequestUrl(fileId: string): string {
  return `https://triage-cache.local/file/${encodeURIComponent(fileId)}`;
}

async function evictIfNeeded(index: Record<string, CacheIndexEntry>, extraBytes: number): Promise<void> {
  if (typeof caches === 'undefined') return;
  let total = Object.values(index).reduce((acc, e) => acc + (e.size || 0), 0);
  if (total + extraBytes <= MAX_CACHE_BYTES) return;
  const cache = await caches.open(FILE_CACHE_NAME);
  const sorted = Object.values(index).sort((a, b) => a.lastAccess - b.lastAccess);
  for (const entry of sorted) {
    if (total + extraBytes <= MAX_CACHE_BYTES) break;
    await cache.delete(entry.url).catch(() => {});
    total -= entry.size || 0;
    delete index[entry.key];
  }
}

export function isFileCachedSync(fileId: string, version?: string): boolean {
  const index = readIndex();
  const entry = index[fileId];
  if (!entry) return false;
  if (version && entry.version && entry.version !== version) return false;
  return true;
}

export async function getCachedResponse(fileId: string, version?: string): Promise<Response | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const index = readIndex();
    const entry = index[fileId];
    if (entry && version && entry.version && entry.version !== version) {
      return null;
    }
    const cache = await caches.open(FILE_CACHE_NAME);
    const res = await cache.match(cacheRequestUrl(fileId));
    if (!res) {
      if (entry) {
        delete index[fileId];
        writeIndex(index);
      }
      return null;
    }
    if (entry) {
      entry.lastAccess = Date.now();
      writeIndex(index);
    }
    return res;
  } catch {
    return null;
  }
}

export async function putCachedBytes(
  fileId: string,
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
  version = ''
): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  const size = bytes.byteLength;
  if (size <= 0 || size > MAX_SINGLE_FILE_BYTES) return false;
  try {
    const index = readIndex();
    await evictIfNeeded(index, size);
    const cache = await caches.open(FILE_CACHE_NAME);
    const url = cacheRequestUrl(fileId);
    const copy = bytes instanceof Uint8Array ? bytes.slice().buffer : bytes.slice(0);
    await cache.put(
      url,
      new Response(copy, {
        headers: {
          'Content-Type': contentType || 'application/octet-stream',
          'Content-Length': String(size),
        },
      })
    );
    index[fileId] = {
      key: fileId,
      url,
      size,
      version,
      lastAccess: Date.now(),
    };
    writeIndex(index);
    return true;
  } catch {
    return false;
  }
}

export async function invalidateCachedFile(fileId: string): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const index = readIndex();
    delete index[fileId];
    writeIndex(index);
    const cache = await caches.open(FILE_CACHE_NAME);
    await cache.delete(cacheRequestUrl(fileId));
  } catch {
    // Ignore
  }
}

export async function getFileCacheStats(): Promise<{ count: number; bytes: number; maxBytes: number }> {
  const index = readIndex();
  const entries = Object.values(index);
  return {
    count: entries.length,
    bytes: entries.reduce((acc, e) => acc + (e.size || 0), 0),
    maxBytes: MAX_CACHE_BYTES,
  };
}

export async function clearFileCache(): Promise<void> {
  try {
    window.localStorage.removeItem(CACHE_INDEX_KEY);
  } catch {
    // Ignore
  }
  if (typeof caches !== 'undefined') {
    await caches.delete(FILE_CACHE_NAME).catch(() => {});
  }
}

/**
 * Fetches a Drive file using the fastest available source:
 * Desktop local mirror -> Cache API -> live network (and caches <= 25 MB).
 */
export async function fetchFileFast(opts: {
  fileId?: string;
  src: string;
  version?: string;
  mimeType?: string;
  forceRefresh?: boolean;
}): Promise<{ response: Response; source: 'local-disk' | 'cache' | 'network' }> {
  const { fileId, src, version = '', mimeType, forceRefresh = false } = opts;

  if (fileId && !forceRefresh) {
    const localUrl = await resolveLocalMirrorUrl(fileId, version);
    if (localUrl) {
      const res = await fetch(localUrl);
      if (res.ok) return { response: res, source: 'local-disk' };
    }

    const cached = await getCachedResponse(fileId, version);
    if (cached) return { response: cached, source: 'cache' };
  }

  const netRes = await fetch(src, { credentials: 'include' });
  if (!netRes.ok) {
    throw new Error(`HTTP ${netRes.status}`);
  }

  if (fileId) {
    const declaredLen = Number(netRes.headers.get('content-length') ?? '0');
    if (declaredLen <= MAX_SINGLE_FILE_BYTES) {
      const clone = netRes.clone();
      void clone
        .arrayBuffer()
        .then((buf) =>
          putCachedBytes(
            fileId,
            buf,
            mimeType || netRes.headers.get('content-type') || 'application/octet-stream',
            version
          )
        )
        .catch(() => {});
    }
  }

  return { response: netRes, source: 'network' };
}

export function formatCacheBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
