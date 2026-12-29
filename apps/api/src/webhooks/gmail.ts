import { Hono } from 'hono';
import { z } from 'zod';
import { newId, safeExternalUrl, sanitizeMarkdownForExport } from '@triage/shared';
import type { Env } from '../env.ts';
import { withPgClient } from '../db/client.ts';
import { constantTimeEqual } from '../auth/crypto.ts';
import { PostgresSyncStore } from '../sync/postgres-store.ts';

const MAX_WEBHOOK_BYTES = 262_144; // 256 KB guard before JSON parse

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

/**
 * Non-backtracking linear HTML stripper for email bodies.
 */
function stripUnsafeHtml(input: string): string {
  const withoutBlocks = input
    .replace(/<style\b[^>]*>[^<]*(?:<(?!\/style>)[^<]*)*<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[^<]*(?:<(?!\/script>)[^<]*)*<\/script>/gi, ' ');
  let out = '';
  let inTag = false;
  for (let i = 0; i < withoutBlocks.length; i++) {
    const ch = withoutBlocks[i];
    if (ch === '<') {
      inTag = true;
      out += ' ';
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return sanitizeMarkdownForExport(out.replace(/\s+/g, ' ').trim());
}

export const gmailWebhookRoutes = new Hono<{ Bindings: Env }>();

gmailWebhookRoutes.post('/', async (c) => {
  const contentLength = Number(c.req.header('Content-Length') ?? '0');
  if (contentLength > MAX_WEBHOOK_BYTES) {
    return c.json({ error: 'PAYLOAD_TOO_LARGE' }, 413);
  }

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
  const safePermalink = safeExternalUrl(data.permalink);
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
    const store = new PostgresSyncStore(client);
    const captureId = newId();
    const nowIso = new Date().toISOString();

    return store.withSyncTx(async (tx) => {
      const dedup = await client.query(
        'INSERT INTO gmail_imports (message_id) VALUES ($1) ON CONFLICT (message_id) DO NOTHING',
        [data.messageId]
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
        channel: 'gmail',
        rawText,
        userPrompt: null,
        sourceUrl: safePermalink,
        attachmentIds: [],
        triageState: 'inbox',
        externalId: `gmail:${data.messageId}`,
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
