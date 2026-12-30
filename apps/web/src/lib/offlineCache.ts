/**
 * Lightweight quota-safe localStorage cache for offline Academics/Drive metadata.
 * Ensures Marks, Analytics, Sem 3 internals, Attendance, and Folder trees load in
 * 0 ms with zero network when offline.
 */

const PREFIX = 'triage:offline:v1:';

export function readOfflineCache<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T };
    return parsed && 'data' in parsed ? (parsed.data ?? null) : null;
  } catch {
    return null;
  }
}

export function writeOfflineCache<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREFIX + key,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // Quota exceeded or restricted storage — fail silently
  }
}

export function removeOfflineCache(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PREFIX + key);
  } catch {
    // Ignore
  }
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}
