import { Hono } from 'hono';
import { z } from 'zod';
import { SyncPushRequestSchema, UuidSchema } from '@triage/shared';
import { PostgresSyncStore } from './sync/postgres-store.ts';
import {
  FullResyncRequiredError,
  getSnapshot,
  pullChanges,
  pushOps,
  resolveConflict,
} from './sync/engine.ts';
import { authRoutes, requireAuth, withRequestPgClient } from './auth/routes.ts';
import type { AppHonoEnv } from './auth/routes.ts';
import { telegramWebhookRoutes } from './webhooks/telegram.ts';
import { gmailWebhookRoutes } from './webhooks/gmail.ts';
import { aiRoutes } from './ai/routes.ts';
import { driveRoutes } from './drive/routes.ts';
import { academicsRoutes } from './academics/routes.ts';

const MAX_API_BODY_BYTES = 1_048_576; // 1 MB hard cap before JSON parse

const CSP_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob: https://cdn.tldraw.com",
  "connect-src 'self' https://www.googleapis.com https://cdn.tldraw.com",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: https://cdn.tldraw.com",
  "worker-src 'self' blob:",
  "media-src 'self' blob: https:",
  // Allow HTTPS external iframes strictly for user-initiated sandboxed Project live previews
  "frame-src 'self' blob: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const ResolveConflictSchema = z.object({
  resolution: z.enum(['keep_server', 'apply_mine', 'keep_both']),
});

const PullQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(250).default(100),
  highWater: z.coerce.number().int().min(0).optional(),
});

const app = new Hono<AppHonoEnv>();

// Strict security headers + early Content-Length guard on API writes
app.use('*', async (c, next) => {
  if (
    c.req.path.startsWith('/api/') &&
    c.req.method === 'POST' &&
    c.req.path !== '/api/drive/files/upload'
  ) {
    const contentLength = Number(c.req.header('Content-Length') ?? '0');
    if (contentLength > MAX_API_BODY_BYTES) {
      return c.json({ error: 'PAYLOAD_TOO_LARGE' }, 413);
    }
  }
  await next();
  const isDriveStream = /^\/api\/drive\/files\/[^/]+\/content$/.test(c.req.path);
  const frameAncestorPolicy = isDriveStream
    ? CSP_POLICY.replace("frame-ancestors 'none'", "frame-ancestors 'self'")
    : CSP_POLICY;
  c.header('Content-Security-Policy', frameAncestorPolicy);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  // Allow Triage itself to embed streamed Google Drive PDFs/docs in the same-origin viewer iframe
  c.header('X-Frame-Options', isDriveStream ? 'SAMEORIGIN' : 'DENY');
});

/**
 * Health check — deliberately does NOT query Neon so the Free-tier DB stays suspended!
 */
app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'triage-api',
    env: c.env.APP_ENV || 'development',
    dbBound: Boolean(c.env.HYPERDRIVE || c.env.DATABASE_URL),
    timestamp: new Date().toISOString(),
  });
});

app.route('/api/auth', authRoutes);
app.route('/api/webhooks/telegram', telegramWebhookRoutes);
app.route('/api/webhooks/gmail', gmailWebhookRoutes);
app.route('/api/ai', aiRoutes);
app.route('/api/drive', driveRoutes);
app.route('/api/academics', academicsRoutes);

const syncRoutes = new Hono<AppHonoEnv>();
syncRoutes.use('*', requireAuth);

syncRoutes.post('/push', async (c) => {
  const parsed = SyncPushRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_SYNC_PAYLOAD', issues: parsed.error.issues }, 400);
  }

  const response = await withRequestPgClient(c, async (client) => {
    const store = new PostgresSyncStore(client);
    return pushOps(store, parsed.data);
  });

  return c.json(response);
});

syncRoutes.get('/pull', async (c) => {
  const parsedQuery = PullQuerySchema.safeParse({
    since: c.req.query('since'),
    limit: c.req.query('limit'),
    highWater: c.req.query('highWater'),
  });
  if (!parsedQuery.success) {
    return c.json({ error: 'INVALID_PULL_QUERY', issues: parsedQuery.error.issues }, 400);
  }

  const { since, limit, highWater } = parsedQuery.data;

  try {
    const response = await withRequestPgClient(c, async (client) => {
      const store = new PostgresSyncStore(client);
      return pullChanges(store, since, limit, highWater);
    });
    return c.json(response);
  } catch (err) {
    if (err instanceof FullResyncRequiredError) {
      return c.json(
        {
          error: 'FULL_RESYNC_REQUIRED',
          message: err.message,
        },
        410
      );
    }
    throw err;
  }
});

syncRoutes.get('/snapshot', async (c) => {
  const snapshot = await withRequestPgClient(c, async (client) => {
    const store = new PostgresSyncStore(client);
    return getSnapshot(store);
  });
  return c.json(snapshot);
});

syncRoutes.post('/conflicts/:id/resolve', async (c) => {
  const conflictId = c.req.param('id');
  if (!UuidSchema.safeParse(conflictId).success) {
    return c.json({ error: 'INVALID_CONFLICT_ID' }, 400);
  }

  const parsed = ResolveConflictSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_RESOLUTION' }, 400);
  }

  try {
    const result = await withRequestPgClient(c, async (client) => {
      const store = new PostgresSyncStore(client);
      return resolveConflict(store, conflictId, parsed.data.resolution);
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof Error && err.message === 'CONFLICT_ALREADY_RESOLVED') {
      return c.json({ error: 'CONFLICT_ALREADY_RESOLVED' }, 409);
    }
    if (err instanceof Error && err.message === 'CONFLICT_NOT_FOUND') {
      return c.json({ error: 'CONFLICT_NOT_FOUND' }, 404);
    }
    throw err;
  }
});

app.route('/api/sync', syncRoutes);

app.all('*', async (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'NOT_FOUND' }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Triage API Worker running. Build apps/web for static assets.', 200);
});

export default app;
