/**
 * Server-proxied Google Drive client.
 *
 * Security invariants:
 * - Zero Google access/refresh tokens ever live in browser JS, localStorage, or URLs.
 * - OAuth tokens are encrypted at rest (AES-256-GCM) in Neon `oauth_tokens` and
 *   auto-refreshed inside `/api/drive/*` Worker routes.
 */

export interface DriveStatus {
  configured: boolean;
  connected: boolean;
  email?: string | null;
  scope?: string;
  updatedAt?: string;
  error?: string;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
}

export interface DriveUploadResult {
  driveFileId: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  sizeBytes: number;
  webViewLink?: string;
}

export async function getDriveStatus(): Promise<DriveStatus> {
  try {
    const res = await fetch('/api/drive/status', { credentials: 'include' });
    if (!res.ok) {
      return { configured: false, connected: false, error: `HTTP ${res.status}` };
    }
    return (await res.json()) as DriveStatus;
  } catch {
    return { configured: false, connected: false, error: 'OFFLINE' };
  }
}

export function startDriveConnect(): void {
  window.location.href = '/api/drive/connect';
}

export async function disconnectDrive(): Promise<boolean> {
  try {
    const res = await fetch('/api/drive/disconnect', {
      method: 'POST',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listDriveFiles(opts?: {
  query?: string;
  folderId?: string;
  pageSize?: number;
}): Promise<{ ok: boolean; files: DriveFileSummary[]; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (opts?.query) params.set('q', opts.query);
    if (opts?.folderId) params.set('folderId', opts.folderId);
    if (opts?.pageSize) params.set('pageSize', String(opts.pageSize));
    const qs = params.toString();
    const res = await fetch(`/api/drive/files${qs ? `?${qs}` : ''}`, { credentials: 'include' });
    if (!res.ok) {
      return { ok: false, files: [], error: res.status === 401 ? 'Google Drive is not connected.' : `Could not list files (HTTP ${res.status}).` };
    }
    const data = (await res.json()) as { files?: DriveFileSummary[] };
    return { ok: true, files: data.files ?? [] };
  } catch {
    return { ok: false, files: [], error: 'Unable to reach Google Drive right now.' };
  }
}

export async function uploadFileToDrive(
  file: File,
  opts?: { folderId?: string; folderPath?: string }
): Promise<DriveUploadResult> {
  const form = new FormData();
  form.append('file', file);
  if (opts?.folderId) form.append('folderId', opts.folderId);
  if (opts?.folderPath) form.append('folderPath', opts.folderPath);

  const res = await fetch('/api/drive/files/upload', {
    method: 'POST',
    credentials: 'include',
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Drive upload failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    size?: string;
    webViewLink?: string;
  };
  return {
    driveFileId: data.id,
    name: data.name,
    mimeType: data.mimeType,
    modifiedTime: data.modifiedTime,
    sizeBytes: Number(data.size ?? file.size),
    webViewLink: data.webViewLink,
  };
}

export function getDriveFileContentUrl(driveFileId: string): string {
  return `/api/drive/files/${encodeURIComponent(driveFileId)}/content`;
}

export async function fetchDriveFileBlobUrl(
  driveFileId: string
): Promise<{ blobUrl: string; sizeBytes: number }> {
  const res = await fetch(getDriveFileContentUrl(driveFileId), { credentials: 'include' });
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? 'Connect Google Drive in Settings first.'
        : `Drive download failed (HTTP ${res.status}).`
    );
  }
  const blob = await res.blob();
  return { blobUrl: URL.createObjectURL(blob), sizeBytes: blob.size };
}
