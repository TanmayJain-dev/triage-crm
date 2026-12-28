import { Hono } from 'hono';
import { newId, sanitizeMarkdownForExport } from '@triage/shared';
import type { Env } from '../env.ts';
import { withPgClient } from '../db/client.ts';
import { constantTimeEqual } from '../auth/crypto.ts';
import { PostgresSyncStore } from '../sync/postgres-store.ts';

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string };
    text?: string;
    caption?: string;
    date?: number;
  };
}

export const telegramWebhookRoutes = new Hono<{ Bindings: Env }>();

/**
 * Ban-safe Telegram Bot webhook.
 * - Verifies X-Telegram-Bot-Api-Secret-Token in constant time
 * - Enforces TELEGRAM_ALLOWED_USER_ID allowlist
 * - Deduplicates via telegram_updates(update_id PK)
 * - NEVER logs or returns bot token URLs
 * - ACKs quickly (<2s)
 */
telegramWebhookRoutes.post('/', async (c) => {
  const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET;
  const providedSecret = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? '';

  if (!expectedSecret || !(await constantTimeEqual(providedSecret, expectedSecret))) {
    return c.json({ error: 'FORBIDDEN' }, 403);
  }

  const update = (await c.req.json().catch(() => null)) as TelegramUpdate | null;
  if (!update || !Number.isSafeInteger(update.update_id)) {
    return c.json({ error: 'INVALID_UPDATE' }, 400);
  }

  const allowedUserId = Number(c.env.TELEGRAM_ALLOWED_USER_ID ?? '0');
  const senderId = update.message?.from?.id;
  if (!allowedUserId || senderId !== allowedUserId) {
    // Return 200 to prevent Telegram retry storm while ignoring unauthorized senders
    return c.json({ ok: true, ignored: true });
  }

  const rawText = sanitizeMarkdownForExport(
    (update.message?.text ?? update.message?.caption ?? '').slice(0, 45_000)
  ).trim();

  if (!rawText) {
    return c.json({ ok: true, skipped: 'empty_message' });
  }

  const result = await withPgClient(c.env, async (client) => {
    const store = new PostgresSyncStore(client);
    const captureId = newId();
    const nowIso = new Date().toISOString();

    return store.withSyncTx(async (tx) => {
      // Atomic dedup + capture creation in ONE Postgres transaction (zero crash-drop window)
      const dedup = await client.query(
        'INSERT INTO telegram_updates (update_id) VALUES ($1) ON CONFLICT (update_id) DO NOTHING',
        [update.update_id]
      );
      if ((dedup.rowCount ?? 0) === 0) {
        return { duplicate: true };
      }

      const seq = await tx.nextSeq();
      const payload: Record<string, unknown> = {
        id: captureId,
        version: 1,
        updatedAt: nowIso,
        deletedAt: null,
        channel: 'telegram',
        rawText,
        userPrompt: null,
        sourceUrl: null,
        attachmentIds: [],
        triageState: 'inbox',
        externalId: `tg:${update.update_id}`,
      };
      await tx.insertEntity({
        id: captureId,
        entityType: 'capture',
        version: 1,
        updatedAt: nowIso,
        deletedAt: null,
        data: payload,
      });
      await tx.appendChange({
        seq,
        entityType: 'capture',
        entityId: captureId,
        op: 'upsert',
        payload,
        createdAt: nowIso,
      });
      return { duplicate: false, captureId };
    });
  });

  return c.json({ ok: true, ...result });
});
