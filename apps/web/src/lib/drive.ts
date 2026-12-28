/**
 * Direct browser Google Drive `drive.file` upload & download helper.
 *
 * Security invariants (PRD §2 & §8):
 * - Access token is held strictly in-memory ONLY (NEVER localStorage, NEVER `URL query token` URL param).
 * - Downloads use `files.get?alt=media` with `Authorization: Bearer` header -> Blob URL for native PDF viewer.
 * - Optional Cache API offline PDF cache is strictly capped at <= 50 MB.
 */

const DRIVE_CACHE_NAME = 'triage-drive-pdf-v1';
const MAX_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB cap

let inMemoryAccessToken: string | null = null;
let tokenExpiresAtMs = 0;

export function setDriveAccessToken(token: string, expiresInSeconds = 3500): void {
  inMemoryAccessToken = token.trim() || null;
  tokenExpiresAtMs = Date.now() + expiresInSeconds * 1000;
}

export function clearDriveAccessToken(): void {
  inMemoryAccessToken = null;
  tokenExpiresAtMs = 0;
}

export function hasValidDriveToken(): boolean {
  return Boolean(inMemoryAccessToken && Date.now() < tokenExpiresAtMs);
}

function requireToken(): string {
  if (!inMemoryAccessToken || Date.now() >= tokenExpiresAtMs) {
    throw new Error('DRIVE_TOKEN_EXPIRED: Sign in to Google Drive (drive.file) to access files.');
  }
  return inMemoryAccessToken;
}

export interface DriveUploadResult {
  driveFileId: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  sizeBytes: number;
}

/**
 * Direct multipart upload to Google Drive (`drive.file` scope).
 */
export async function uploadFileToDrive(
  file: File,
  parentFolderId?: string
): Promise<DriveUploadResult> {
  const token = requireToken();
  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
  };
  if (parentFolderId) {
    metadata['parents'] = [parentFolderId];
  }

  const boundary = `triage_boundary_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadataPart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const body = new Blob([metadataPart, file, closingPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    throw new Error(`DRIVE_UPLOAD_FAILED: HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    size?: string;
  };

  return {
    driveFileId: data.id,
    name: data.name,
    mimeType: data.mimeType,
    modifiedTime: data.modifiedTime,
    sizeBytes: Number(data.size ?? file.size),
  };
}

/**
 * Direct browser download via `files.get?alt=media` with Authorization: Bearer header.
 * Returns a local Blob URL suitable for native Chromium / Android PDF viewer.
 */
export async function fetchDriveFileBlobUrl(
  driveFileId: string,
  modifiedTime: string
): Promise<{ blobUrl: string; fromCache: boolean; sizeBytes: number }> {
  const cacheKey = new Request(
    `https://triage-cache.local/drive/${encodeURIComponent(driveFileId)}/${encodeURIComponent(modifiedTime)}`
  );

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(DRIVE_CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached) {
      const blob = await cached.blob();
      return { blobUrl: URL.createObjectURL(blob), fromCache: true, sizeBytes: blob.size };
    }
  }

  const token = requireToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!res.ok) {
    throw new Error(`DRIVE_FETCH_FAILED: HTTP ${res.status}`);
  }

  const blob = await res.blob();

  if (typeof caches !== 'undefined' && blob.size <= MAX_CACHE_BYTES) {
    await putWithCacheCap(cacheKey, new Response(blob, { headers: { 'Content-Type': blob.type } }));
  }

  return { blobUrl: URL.createObjectURL(blob), fromCache: false, sizeBytes: blob.size };
}

async function putWithCacheCap(key: Request, response: Response): Promise<void> {
  const cache = await caches.open(DRIVE_CACHE_NAME);
  const existingKeys = await cache.keys();
  let totalBytes = 0;
  const entries: Array<{ req: Request; size: number }> = [];

  for (const req of existingKeys) {
    const match = await cache.match(req);
    if (!match) continue;
    const size = (await match.clone().blob()).size;
    totalBytes += size;
    entries.push({ req, size });
  }

  const newSize = (await response.clone().blob()).size;
  while (totalBytes + newSize > MAX_CACHE_BYTES && entries.length > 0) {
    const oldest = entries.shift();
    if (!oldest) break;
    await cache.delete(oldest.req);
    totalBytes -= oldest.size;
  }

  await cache.put(key, response);
}
