import { Hono } from 'hono';
import { z } from 'zod';
import { SyncPushRequestSchema } from '@triage/shared';
import type { Env } from './env.ts';
import { withPgClient } from './db/client.ts';
import { PostgresSyncStore } from './sync/postgres-store.ts';
import {
  FullResyncRequiredError,
  getSnapshot,
  pullChanges,
  pushOps,
  resolveConflict,
} from './sync/engine.ts';
import { authRoutes, requireAuth } from './auth/routes.ts';
import { telegramWebhookRoutes } from './webhooks/telegram.ts';
import { gmailWebhookRoutes } from './webhooks/gmail.ts';
import { aiRoutes } from './ai/routes.ts';

const CSP_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://www.googleapis.com https://tjstats.vercel.app",
  "script-src 'self' https://tjstats.vercel.app",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const ResolveConflictSchema = z.object({
  resolution: z.enum(['keep_server', 'apply_mine', 'keep_both']),
});

const app = new Hono<{ Bindings: Env }>();

// Strict security headers on every response (blocks remote Markdown tracking pixels & XSS)
app.use('*', async (c, next) => {
  await next();
  c.header('Content-Security-Policy', CSP_POLICY);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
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

// Auth, Webhooks, and Opt-in AI routes
app.route('/api/auth', authRoutes);
app.route('/api/webhooks/telegram', telegramWebhookRoutes);
app.route('/api/webhooks/gmail', gmailWebhookRoutes);
app.route('/api/ai', aiRoutes);

// Protected Delta-Sync routes
const syncRoutes = new Hono<{ Bindings: Env }>();
syncRoutes.use('*', requireAuth);

syncRoutes.post('/push', async (c) => {
  const parsed = SyncPushRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_SYNC_PAYLOAD', issues: parsed.error.issues }, 400);
  }

  const response = await withPgClient(c.env, async (client) => {
    const store = new PostgresSyncStore(client);
    return pushOps(store, parsed.data);
  });

  return c.json(response);
});

syncRoutes.get('/pull', async (c) => {
  const since = Math.max(0, Number(c.req.query('since') ?? '0') || 0);
  const limit = Math.max(1, Math.min(250, Number(c.req.query('limit') ?? '100') || 100));
  const highWaterRaw = c.req.query('highWater');
  const highWater = highWaterRaw !== undefined ? Number(highWaterRaw) : undefined;

  try {
    const response = await withPgClient(c.env, async (client) => {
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
  const snapshot = await withPgClient(c.env, async (client) => {
    const store = new PostgresSyncStore(client);
    return getSnapshot(store);
  });
  return c.json(snapshot);
});

syncRoutes.post('/conflicts/:id/resolve', async (c) => {
  const parsed = ResolveConflictSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_RESOLUTION' }, 400);
  }

  const conflictId = c.req.param('id');
  try {
    const result = await withPgClient(c.env, async (client) => {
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

// Worker Static Assets fallback for SPA routes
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
