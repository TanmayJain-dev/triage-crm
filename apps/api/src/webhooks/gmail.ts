import { Hono } from 'hono';
import { z } from 'zod';
import { newId, sanitizeMarkdownForExport } from '@triage/shared';
import type { Env } from '../env.ts';
import { withPgClient } from '../db/client.ts';
import { constantTimeEqual } from '../auth/crypto.ts';
import { PostgresSyncStore } from '../sync/postgres-store.ts';
import { pushOps } from '../sync/engine.ts';

const GmailImportPayloadSchema = z.object({
  messageId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200).optional(),
  from: z.string().max(320).default(''),
  subject: z.string().max(400).default('(No subject)'),
  receivedAt: z.string().optional(),
  plainBody: z.string().max(50_000).optional(),
  htmlBody: z.string().max(50_000).optional(),
  permalink: z.string().max(500).optional(),
});

function stripUnsafeHtml(input: string): string {
  return sanitizeMarkdownForExport(
    input
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

export const gmailWebhookRoutes = new Hono<{ Bindings: Env }>();

/**
 * Receives 5-minute Apps Script `label:Triage` pushes.
 * - Verifies 256-bit `Authorization: Bearer <GMAIL_WEBHOOK_SECRET>` in constant time
 * - Deduplicates via `gmail_imports(message_id PK)`
 * - Strips unsafe HTML & remote tracking images
 */
gmailWebhookRoutes.post('/', async (c) => {
  const expectedSecret = c.env.GMAIL_WEBHOOK_SECRET;
  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!expectedSecret || !(await constantTimeEqual(bearerToken, expectedSecret))) {
    return c.json({ error: 'UNAUTHORIZED' }, 401);
  }

  const parsed = GmailImportPayloadSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_PAYLOAD', issues: parsed.error.issues }, 400);
  }

  const data = parsed.data;
  const bodyText = data.plainBody
    ? sanitizeMarkdownForExport(data.plainBody)
    : stripUnsafeHtml(data.htmlBody ?? '');

  const rawText = [
    `From: ${data.from}`,
    `Subject: ${data.subject}`,
    '',
    bodyText.slice(0, 45_000),
  ].join('\n');

  const result = await withPgClient(c.env, async (client) => {
    const dedup = await client.query(
      'INSERT INTO gmail_imports (message_id) VALUES ($1) ON CONFLICT (message_id) DO NOTHING',
      [data.messageId]
    );
    if ((dedup.rowCount ?? 0) === 0) {
      return { duplicate: true };
    }

    const store = new PostgresSyncStore(client);
    const captureId = newId();
    const nowIso = new Date().toISOString();

    try {
      await pushOps(store, {
        deviceId: 'webhook-gmail',
        ops: [
          {
            opId: newId(),
            entityType: 'capture',
            entityId: captureId,
            action: 'upsert',
            baseVersion: 0,
            patch: {
              channel: 'gmail',
              rawText,
              userPrompt: null,
              sourceUrl: data.permalink ?? null,
              attachmentIds: [],
              triageState: 'inbox',
              externalId: `gmail:${data.messageId}`,
            },
            createdAt: nowIso,
          },
        ],
      });
    } catch (err) {
      // Release dedup key so Apps Script retries on transient failure
      await client
        .query('DELETE FROM gmail_imports WHERE message_id = $1', [data.messageId])
        .catch(() => {});
      throw err;
    }

    return { duplicate: false, captureId };
  });

  return c.json({ ok: true, ...result });
});
