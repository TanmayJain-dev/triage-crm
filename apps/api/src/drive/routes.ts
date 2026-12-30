import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Client } from 'pg';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import type { Env } from '../env.ts';
import type { AppHonoEnv } from '../auth/routes.ts';
import { getActiveSession, requireAuth, withRequestPgClient } from '../auth/routes.ts';
import {
  bytesToBase64Url,
  constantTimeEqual,
  decryptAesGcm,
  encryptAesGcm,
  sha256Hex,
} from '../auth/crypto.ts';

const DRIVE_PROVIDER = 'google_drive';
const DRIVE_AAD = 'oauth_token:google_drive';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive openid email';
const STATE_COOKIE = 'triage_drive_oauth_state';
const VERIFIER_COOKIE = 'triage_drive_oauth_verifier';
const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

interface StoredDriveTokenPayload {
  refreshToken: string;
  accessToken: string;
  expiresAtMs: number;
  email?: string;
  scope?: string;
}

function isDriveConfigured(env: Env): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() &&
      env.GOOGLE_CLIENT_SECRET?.trim() &&
      env.ENCRYPTION_KEY_V1?.trim()
  );
}

function getRedirectUri(env: Env): string {
  if (env.GOOGLE_DRIVE_REDIRECT_URI?.trim()) {
    return env.GOOGLE_DRIVE_REDIRECT_URI.trim();
  }
  const base = (env.EXPECTED_ORIGIN || '').replace(/\/+$/, '');
  return `${base}/api/drive/callback`;
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToBase64Url(new Uint8Array(digest));
}

async function saveEncryptedToken(
  client: Client,
  env: Env,
  payload: StoredDriveTokenPayload
): Promise<void> {
  const key = env.ENCRYPTION_KEY_V1!;
  const envelope = await encryptAesGcm(JSON.stringify(payload), key, DRIVE_AAD, 1);
  await client.query(
    `INSERT INTO oauth_tokens (provider, key_version, iv, ciphertext, auth_tag, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (provider) DO UPDATE SET
       key_version = EXCLUDED.key_version,
       iv = EXCLUDED.iv,
       ciphertext = EXCLUDED.ciphertext,
       auth_tag = EXCLUDED.auth_tag,
       updated_at = now()`,
    [DRIVE_PROVIDER, envelope.keyVersion, envelope.iv, envelope.ct, envelope.tag]
  );
}

async function loadEncryptedToken(
  client: Client,
  env: Env
): Promise<{ payload: StoredDriveTokenPayload; updatedAt: string } | null> {
  if (!env.ENCRYPTION_KEY_V1) return null;
  const res = await client.query<{
    key_version: number;
    iv: string;
    ciphertext: string;
    auth_tag: string;
    updated_at: Date | string;
  }>(
    `SELECT key_version, iv, ciphertext, auth_tag, updated_at
     FROM oauth_tokens
     WHERE provider = $1`,
    [DRIVE_PROVIDER]
  );
  const row = res.rows[0];
  if (!row) return null;
  const plain = await decryptAesGcm(
    {
      keyVersion: row.key_version,
      iv: row.iv,
      ct: row.ciphertext,
      tag: row.auth_tag,
    },
    env.ENCRYPTION_KEY_V1,
    DRIVE_AAD
  );
  const payload = JSON.parse(plain) as StoredDriveTokenPayload;
  const updatedAt =
    row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at);
  return { payload, updatedAt };
}

export async function getValidDriveAccessToken(client: Client, env: Env): Promise<string | null> {
  const stored = await loadEncryptedToken(client, env);
  if (!stored) return null;

  const { payload } = stored;
  if (payload.accessToken && payload.expiresAtMs > Date.now() + 60_000) {
    return payload.accessToken;
  }

  if (!payload.refreshToken || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return null;
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: payload.refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!tokenRes.ok) {
    return null;
  }

  const refreshed = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!refreshed.access_token) return null;

  const nextPayload: StoredDriveTokenPayload = {
    ...payload,
    accessToken: refreshed.access_token,
    expiresAtMs: Date.now() + Number(refreshed.expires_in ?? 3500) * 1000,
    scope: refreshed.scope ?? payload.scope,
  };
  await saveEncryptedToken(client, env, nextPayload);
  return nextPayload.accessToken;
}

export async function ensureFolderPath(accessToken: string, pathStr: string): Promise<string | null> {
  const segments = pathStr
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return null;

  let parentId = 'root';
  for (const name of segments) {
    const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!listRes.ok) return null;
    const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
    if (listData.files?.[0]?.id) {
      parentId = listData.files[0].id;
      continue;
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    });
    if (!createRes.ok) return null;
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) return null;
    parentId = created.id;
  }
  return parentId;
}

function redirectBack(c: Context<AppHonoEnv>, query: string): Response {
  const base = (c.env.EXPECTED_ORIGIN || new URL(c.req.url).origin).replace(/\/+$/, '');
  return c.redirect(`${base}/?${query}`, 302);
}

const PatchFileSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  addParentId: z.string().regex(DRIVE_FILE_ID_RE).optional(),
  removeParentId: z.string().regex(DRIVE_FILE_ID_RE).optional(),
});

export const driveRoutes = new Hono<AppHonoEnv>();

driveRoutes.get('/status', requireAuth, async (c) => {
  const configured = isDriveConfigured(c.env);
  if (!configured) {
    return c.json({
      configured: false,
      connected: false,
      scope: 'drive',
    });
  }

  try {
    const stored = await withRequestPgClient(c, (client) => loadEncryptedToken(client, c.env));
    if (!stored) {
      return c.json({ configured: true, connected: false, scope: 'drive' });
    }
    return c.json({
      configured: true,
      connected: true,
      email: stored.payload.email ?? null,
      scope: stored.payload.scope ?? DRIVE_SCOPE,
      updatedAt: stored.updatedAt,
    });
  } catch {
    return c.json({ configured: true, connected: false, error: 'TOKEN_READ_FAILED' });
  }
});

driveRoutes.get('/connect', requireAuth, async (c) => {
  if (!isDriveConfigured(c.env)) {
    return c.json(
      {
        error: 'DRIVE_NOT_CONFIGURED',
        message: 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and ENCRYPTION_KEY_V1 to enable Google Drive.',
      },
      503
    );
  }

  const stateBytes = new Uint8Array(24);
  crypto.getRandomValues(stateBytes);
  const state = bytesToBase64Url(stateBytes);
  const stateHash = await sha256Hex(state);

  const verifierBytes = new Uint8Array(32);
  crypto.getRandomValues(verifierBytes);
  const codeVerifier = bytesToBase64Url(verifierBytes);
  const codeChallenge = await sha256Base64Url(codeVerifier);

  const secure = c.env.APP_ENV === 'production';
  setCookie(c, STATE_COOKIE, stateHash, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/api/drive/callback',
    maxAge: 600,
  });
  setCookie(c, VERIFIER_COOKIE, codeVerifier, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/api/drive/callback',
    maxAge: 600,
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', c.env.GOOGLE_CLIENT_ID!);
  authUrl.searchParams.set('redirect_uri', getRedirectUri(c.env));
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', DRIVE_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return c.redirect(authUrl.toString(), 302);
});

driveRoutes.get('/callback', async (c) => {
  const clearCookies = () => {
    deleteCookie(c, STATE_COOKIE, { path: '/api/drive/callback' });
    deleteCookie(c, VERIFIER_COOKIE, { path: '/api/drive/callback' });
  };

  if (!isDriveConfigured(c.env)) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=not_configured');
  }

  const session = await getActiveSession(c);
  if (!session) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=auth_required');
  }

  const oauthError = c.req.query('error');
  if (oauthError) {
    clearCookies();
    return redirectBack(c, `drive=error&reason=${encodeURIComponent(oauthError.slice(0, 48))}`);
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  const expectedStateHash = getCookie(c, STATE_COOKIE);
  const codeVerifier = getCookie(c, VERIFIER_COOKIE);

  if (!code || !state || !expectedStateHash || !codeVerifier) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=missing_state');
  }

  const providedHash = await sha256Hex(state);
  if (!(await constantTimeEqual(providedHash, expectedStateHash))) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=invalid_state');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID!,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: getRedirectUri(c.env),
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
  });

  if (!tokenRes.ok) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=token_exchange_failed');
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokenData.access_token) {
    clearCookies();
    return redirectBack(c, 'drive=error&reason=no_access_token');
  }

  // Best-effort fetch of connected account email for display
  let email: string | undefined;
  try {
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (profileRes.ok) {
      const profile = (await profileRes.json()) as { email?: string };
      if (profile.email) email = profile.email;
    }
  } catch {
    // Non-fatal
  }

  let savedOk = false;
  await withRequestPgClient(c, async (client) => {
    const existing = await loadEncryptedToken(client, c.env).catch(() => null);
    const refreshToken = tokenData.refresh_token || existing?.payload.refreshToken || '';
    if (!refreshToken) {
      throw new Error('MISSING_REFRESH_TOKEN');
    }
    await saveEncryptedToken(client, c.env, {
      refreshToken,
      accessToken: tokenData.access_token!,
      expiresAtMs: Date.now() + Number(tokenData.expires_in ?? 3500) * 1000,
      email: email ?? existing?.payload.email,
      scope: tokenData.scope ?? DRIVE_SCOPE,
    });
    savedOk = true;
  }).catch(() => {
    savedOk = false;
  });

  clearCookies();
  if (!savedOk) {
    return redirectBack(c, 'drive=error&reason=save_failed');
  }
  return redirectBack(c, 'drive=connected');
});

driveRoutes.post('/disconnect', requireAuth, async (c) => {
  await withRequestPgClient(c, async (client) => {
    const stored = await loadEncryptedToken(client, c.env).catch(() => null);
    if (stored?.payload.refreshToken) {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: stored.payload.refreshToken }),
      }).catch(() => {});
    }
    await client.query('DELETE FROM oauth_tokens WHERE provider = $1', [DRIVE_PROVIDER]);
  });
  return c.json({ ok: true });
});

driveRoutes.get('/files', requireAuth, async (c) => {
  const query = (c.req.query('q') ?? '').trim().slice(0, 120);
  const folderId = (c.req.query('folderId') ?? '').trim();
  const pageToken = (c.req.query('pageToken') ?? '').trim().slice(0, 512);
  const pageSize = Math.max(1, Math.min(100, Number(c.req.query('pageSize') ?? 30) || 30));

  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const clauses = ['trashed = false'];
  if (folderId && DRIVE_FILE_ID_RE.test(folderId)) {
    clauses.push(`'${folderId}' in parents`);
  }
  if (query) {
    const escaped = query.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set(
    'fields',
    'files(id,name,mimeType,size,modifiedTime,webViewLink,parents),nextPageToken'
  );
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('pageSize', String(pageSize));
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    return c.json({ error: 'DRIVE_LIST_FAILED', status: res.status }, 502);
  }
  const data = await res.json();
  return c.json(data);
});

const RANGE_HEADER_RE = /^bytes=(?:\d+-\d*|\d*-\d+)$/i;

function buildContentDisposition(download: boolean, rawName?: string): string {
  if (!download) return 'inline';
  const cleaned = (rawName ?? 'download')
    .replace(/[\r\n\0-\x1f\x7f"\\/:*?<>|]+/g, '_')
    .trim()
    .slice(0, 140) || 'download';
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(cleaned).replace(/'/g, '%27');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function setDriveContentHeaders(
  headers: Headers,
  res: Response,
  opts: { download: boolean; fileName?: string; versioned: boolean }
): void {
  const forward = ['content-type', 'content-length', 'content-range', 'etag', 'last-modified', 'content-encoding'];
  for (const name of forward) {
    const val = res.headers.get(name);
    if (val) headers.set(name, val);
  }
  const contentEncoding = (res.headers.get('content-encoding') || 'identity').toLowerCase();
  const hasLengthOrRange = Boolean(res.headers.get('content-length') || res.headers.get('content-range'));
  const upstreamAcceptRanges = res.headers.get('accept-ranges');
  if (upstreamAcceptRanges) {
    headers.set('Accept-Ranges', upstreamAcceptRanges);
  } else if (hasLengthOrRange && contentEncoding === 'identity') {
    headers.set('Accept-Ranges', 'bytes');
  }
  headers.set('Content-Disposition', buildContentDisposition(opts.download, opts.fileName));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set(
    'Cache-Control',
    opts.versioned ? 'private, max-age=300' : 'private, no-cache, must-revalidate'
  );
}

driveRoutes.on('HEAD', '/files/:id/content', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.body(null, 400);
  }

  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.body(null, 401);
  }

  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=size,mimeType,name,md5Checksum,modifiedTime`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!metaRes.ok) {
    return c.body(null, metaRes.status === 404 ? 404 : 502);
  }
  const meta = (await metaRes.json()) as {
    size?: string;
    mimeType?: string;
    name?: string;
    md5Checksum?: string;
    modifiedTime?: string;
  };

  const headers = new Headers();
  if (meta.mimeType) headers.set('Content-Type', meta.mimeType);
  if (meta.size && /^\d+$/.test(meta.size)) {
    headers.set('Content-Length', meta.size);
    headers.set('Accept-Ranges', 'bytes');
  }
  if (meta.md5Checksum) headers.set('ETag', `"${meta.md5Checksum}"`);
  if (meta.modifiedTime) {
    const modMs = Date.parse(meta.modifiedTime);
    if (Number.isFinite(modMs)) headers.set('Last-Modified', new Date(modMs).toUTCString());
  }
  const download = c.req.query('download') === '1';
  headers.set('Content-Disposition', buildContentDisposition(download, c.req.query('name') || meta.name));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set(
    'Cache-Control',
    c.req.query('v') ? 'private, max-age=300' : 'private, no-cache, must-revalidate'
  );
  return new Response(null, { status: 200, headers });
});

driveRoutes.get('/files/:id/content', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.json({ error: 'INVALID_FILE_ID' }, 400);
  }

  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const upstreamHeaders: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  const range = c.req.header('Range')?.trim();
  if (range) {
    if (!RANGE_HEADER_RE.test(range)) {
      return c.json({ error: 'INVALID_RANGE' }, 416);
    }
    upstreamHeaders['Range'] = range;
    const ifRange = c.req.header('If-Range')?.trim();
    if (ifRange) upstreamHeaders['If-Range'] = ifRange;
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: upstreamHeaders }
  );

  if (res.status === 416) {
    const headers = new Headers();
    const contentRange = res.headers.get('content-range');
    if (contentRange) headers.set('Content-Range', contentRange);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(null, { status: 416, headers });
  }

  if (res.status === 304) {
    return new Response(null, { status: 304 });
  }

  if (!res.ok && res.status !== 206) {
    return c.json({ error: 'DRIVE_FETCH_FAILED', status: res.status }, res.status === 404 ? 404 : 502);
  }

  const headers = new Headers();
  setDriveContentHeaders(headers, res, {
    download: c.req.query('download') === '1',
    fileName: c.req.query('name'),
    versioned: Boolean(c.req.query('v')),
  });

  return new Response(res.body, { status: res.status, headers });
});

driveRoutes.post('/files/upload', requireAuth, async (c) => {
  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json({ error: 'INVALID_FORM_DATA' }, 400);
  }
  const fileEntry = form.get('file');
  if (!(fileEntry instanceof File)) {
    return c.json({ error: 'MISSING_FILE' }, 400);
  }
  if (fileEntry.size > 25 * 1024 * 1024) {
    return c.json({ error: 'FILE_TOO_LARGE' }, 413);
  }

  let parentFolderId = String(form.get('folderId') ?? '').trim() || null;
  const folderPath = String(form.get('folderPath') ?? '').trim();
  if (!parentFolderId && folderPath) {
    parentFolderId = await ensureFolderPath(accessToken, folderPath);
  }

  const metadata: Record<string, unknown> = {
    name: fileEntry.name,
    mimeType: fileEntry.type || 'application/octet-stream',
  };
  if (parentFolderId && DRIVE_FILE_ID_RE.test(parentFolderId)) {
    metadata['parents'] = [parentFolderId];
  }

  const boundary = `triage_drive_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadataPart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${fileEntry.type || 'application/octet-stream'}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;
  const body = new Blob([metadataPart, fileEntry, closingPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    return c.json({ error: 'DRIVE_UPLOAD_FAILED', status: res.status }, 502);
  }
  return c.json(await res.json(), 201);
});

driveRoutes.patch('/files/:id', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.json({ error: 'INVALID_FILE_ID' }, 400);
  }
  const parsed = PatchFileSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_PATCH' }, 400);
  }

  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set('fields', 'id,name,mimeType,modifiedTime,size,parents');
  if (parsed.data.addParentId) url.searchParams.set('addParents', parsed.data.addParentId);
  if (parsed.data.removeParentId) url.searchParams.set('removeParents', parsed.data.removeParentId);

  const body: Record<string, unknown> = {};
  if (parsed.data.name) body['name'] = parsed.data.name;

  const res = await fetch(url.toString(), {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    return c.json({ error: 'DRIVE_UPDATE_FAILED', status: res.status }, 502);
  }
  return c.json(await res.json());
});

driveRoutes.put('/files/:id/content', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.json({ error: 'INVALID_FILE_ID' }, 400);
  }
  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const contentType = c.req.header('Content-Type') || 'application/octet-stream';
  const body = await c.req.arrayBuffer();
  if (body.byteLength > 25 * 1024 * 1024) {
    return c.json({ error: 'FILE_TOO_LARGE' }, 413);
  }

  // Overwrites file in-place; Google Drive natively preserves previous revisions!
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,mimeType,modifiedTime,size,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': contentType,
      },
      body,
    }
  );
  if (!res.ok) {
    return c.json({ error: 'DRIVE_SAVE_FAILED', status: res.status }, 502);
  }
  return c.json(await res.json());
});

driveRoutes.get('/files/:id/revisions', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.json({ error: 'INVALID_FILE_ID' }, 400);
  }
  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/revisions?fields=revisions(id,modifiedTime,size,mimeType,keepForever,lastModifyingUser(displayName,emailAddress))&pageSize=30`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    return c.json({ error: 'DRIVE_REVISIONS_FAILED', status: res.status }, 502);
  }
  const data = (await res.json()) as { revisions?: Array<Record<string, unknown>> };
  const revisions = (data.revisions ?? []).slice().reverse();
  return c.json({ revisions });
});

driveRoutes.post('/files/:id/revisions/:revId/restore', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  const revId = c.req.param('revId') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(revId)) {
    return c.json({ error: 'INVALID_REVISION_ID' }, 400);
  }
  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  const revRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!revRes.ok) {
    return c.json({ error: 'DRIVE_REVISION_FETCH_FAILED', status: revRes.status }, 502);
  }
  const mimeType = revRes.headers.get('Content-Type') || 'application/octet-stream';
  const bytes = await revRes.arrayBuffer();

  const patchRes = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,mimeType,modifiedTime,size`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': mimeType,
      },
      body: bytes,
    }
  );
  if (!patchRes.ok) {
    return c.json({ error: 'DRIVE_RESTORE_FAILED', status: patchRes.status }, 502);
  }
  return c.json({ ok: true, file: await patchRes.json() });
});

driveRoutes.delete('/files/:id', requireAuth, async (c) => {
  const fileId = c.req.param('id') ?? '';
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    return c.json({ error: 'INVALID_FILE_ID' }, 400);
  }

  const accessToken = await withRequestPgClient(c, (client) =>
    getValidDriveAccessToken(client, c.env)
  );
  if (!accessToken) {
    return c.json({ error: 'DRIVE_NOT_CONNECTED' }, 401);
  }

  // Move to Google Drive Trash (recoverable, never permanent wipe!)
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    }
  );
  if (!res.ok) {
    return c.json({ error: 'DRIVE_TRASH_FAILED', status: res.status }, 502);
  }
  return c.json({ ok: true, trashed: true });
});
