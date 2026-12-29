import { Hono } from 'hono';
import { newId, sanitizeMarkdownForExport } from '@triage/shared';
import type { Env } from '../env.ts';
import { withPgClient } from '../db/client.ts';
import { constantTimeEqual } from '../auth/crypto.ts';
import { PostgresSyncStore } from '../sync/postgres-store.ts';

const MAX_WEBHOOK_BYTES = 262_144;

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat?: { id: number };
    from?: { id: number; username?: string };
    text?: string;
    caption?: string;
    photo?: unknown[];
    document?: { file_name?: string; mime_type?: string };
    date?: number;
  };
}

export const telegramWebhookRoutes = new Hono<{ Bindings: Env }>();

telegramWebhookRoutes.post('/', async (c) => {
  const contentLength = Number(c.req.header('Content-Length') ?? '0');
  if (contentLength > MAX_WEBHOOK_BYTES) {
    return c.json({ error: 'PAYLOAD_TOO_LARGE' }, 413);
  }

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
    return c.json({ ok: true, ignored: true });
  }

  const textOrCaption = sanitizeMarkdownForExport(
    (update.message?.text ?? update.message?.caption ?? '').slice(0, 45_000)
  ).trim();

  const hasMedia = Boolean(update.message?.photo?.length || update.message?.document);

  // Captionless photo/document: save helpful placeholder capture AND reply cleanly so nothing is silently lost
  const rawText =
    textOrCaption ||
    (hasMedia
      ? `[Telegram attachment received${update.message?.document?.file_name ? `: ${update.message.document.file_name}` : ''}] — Media uploads arrive in Sprint 4; add a caption or share via Android PWA.`
      : '');

  if (!rawText) {
    return c.json({ ok: true, skipped: 'empty_message' });
  }

  const result = await withPgClient(c.env, async (client) => {
    const store = new PostgresSyncStore(client);
    const captureId = newId();
    const nowIso = new Date().toISOString();

    return store.withSyncTx(async (tx) => {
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

  if (!textOrCaption && hasMedia && update.message?.chat?.id && c.env.TELEGRAM_BOT_TOKEN) {
    // Non-blocking notice via Telegram Bot API without logging the token URL
    return c.json({
      method: 'sendMessage',
      chat_id: update.message.chat.id,
      text: 'Saved a placeholder in Triage Inbox. Add a text caption or use Android Share to attach files directly.',
    });
  }

  return c.json({ ok: true, ...result });
});
