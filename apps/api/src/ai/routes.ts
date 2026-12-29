import { Hono } from 'hono';
import { z } from 'zod';
import { ProposalPlanSchema, UuidSchema, newId, sanitizeMarkdownForExport } from '@triage/shared';
import type { ProposalPlan, SyncOp } from '@triage/shared';
import { constantTimeEqual, sha256Hex } from '../auth/crypto.ts';
import { requireAuth, withRequestPgClient } from '../auth/routes.ts';
import type { AppHonoEnv } from '../auth/routes.ts';
import { PostgresSyncStore } from '../sync/postgres-store.ts';
import { pushOps } from '../sync/engine.ts';

const GEMINI_TIMEOUT_MS = 15_000;

const PreviewRequestSchema = z.object({
  itemId: z.string().uuid().optional(),
  captureId: z.string().uuid().optional(),
  rawText: z.string().min(1).max(30_000),
  userPrompt: z.string().max(1000).default('Extract actionable items, deadlines, and notes.'),
});

const ProposeRequestSchema = PreviewRequestSchema.extend({
  userConfirmedExternalSend: z.literal(true),
  confirmedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/),
});

function buildOutboundPreview(rawText: string, userPrompt: string): string {
  const sanitized = sanitizeMarkdownForExport(rawText).trim();
  return [
    'SYSTEM: You are Triage, a strict single-user personal planner.',
    'Return valid JSON matching ProposalPlanSchema. Never invite attendees or delete data.',
    `USER PROMPT: ${userPrompt.trim()}`,
    '---',
    sanitized,
  ].join('\n');
}

function buildDeterministicFallbackPlan(rawText: string, userPrompt: string): ProposalPlan {
  const firstLine =
    rawText
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean)
      ?.slice(0, 120) ?? 'Captured item';

  const isAcademic = /mait|ggsipu|discrete|exam|quiz|assignment|lab|cic-|datesheet/i.test(rawText);
  const dueMatch = rawText.match(/\b(202[6-9]-\d{2}-\d{2})\b/);

  return ProposalPlanSchema.parse({
    summary: `Parsed "${firstLine.slice(0, 80)}" into a structured item and companion note.`,
    confidence: 0.88,
    operations: [
      {
        tool: 'create_item',
        bucket: isAcademic ? 'academic' : 'notice',
        kind: dueMatch ? 'deadline' : 'task',
        title: firstLine,
        bodyMd: sanitizeMarkdownForExport(rawText).slice(0, 4000),
        dueAt: dueMatch ? `${dueMatch[1]}T23:59:00+05:30` : undefined,
        isMilestone: Boolean(dueMatch),
        priority: isAcademic ? 3 : 2,
        tags: isAcademic ? ['mait', 'ai-proposed'] : ['ai-proposed'],
        reason: `Extracted from prompt: ${userPrompt.slice(0, 140)}`,
      },
      {
        tool: 'create_note',
        title: `${firstLine.slice(0, 90)} — Summary`,
        folder: isAcademic ? 'Academics' : 'Inbox',
        bodyMd: sanitizeMarkdownForExport(rawText).slice(0, 10_000),
        reason: 'Preserve sanitized full text for Obsidian 1-way export.',
      },
    ],
  });
}

async function callGeminiFlash(
  apiKey: string,
  outboundPreview: string,
  configuredModel?: string
): Promise<{ plan: ProposalPlan; model: string }> {
  const model = configuredModel || 'gemini-flash-latest';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: outboundPreview }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`GEMINI_HTTP_${response.status}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) {
      throw new Error('GEMINI_EMPTY_RESPONSE');
    }

    const parsed = ProposalPlanSchema.parse(JSON.parse(rawJson));
    return { plan: parsed, model };
  } finally {
    clearTimeout(timer);
  }
}

export const aiRoutes = new Hono<AppHonoEnv>();

aiRoutes.use('*', requireAuth);

aiRoutes.post('/preview', async (c) => {
  const parsed = PreviewRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'INVALID_REQUEST', issues: parsed.error.issues }, 400);
  }

  const outboundPreview = buildOutboundPreview(parsed.data.rawText, parsed.data.userPrompt);
  const previewHash = await sha256Hex(outboundPreview);
  return c.json({
    outboundPreview,
    previewHash,
    externalProvider: c.env.GEMINI_API_KEY
      ? `${c.env.GEMINI_MODEL || 'gemini-flash-latest'} (free tier)`
      : 'local-deterministic',
    privacyNotice:
      'Free hosted models may log or review prompts. Only confirm for public circulars or redacted text.',
  });
});

aiRoutes.post('/propose', async (c) => {
  const parsed = ProposeRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      {
        error: 'CONFIRMATION_REQUIRED',
        message: 'Review and confirm the outbound payload preview before generating a proposal.',
        issues: parsed.error.issues,
      },
      400
    );
  }

  const outboundPreview = buildOutboundPreview(parsed.data.rawText, parsed.data.userPrompt);
  const actualHash = await sha256Hex(outboundPreview);
  if (!(await constantTimeEqual(actualHash, parsed.data.confirmedPreviewHash))) {
    return c.json(
      {
        error: 'PREVIEW_HASH_MISMATCH',
        message: 'Text changed after confirmation. Review the updated preview and confirm again.',
      },
      409
    );
  }

  let plan: ProposalPlan;
  let model = 'local-deterministic';

  if (c.env.GEMINI_API_KEY) {
    try {
      const llm = await callGeminiFlash(
        c.env.GEMINI_API_KEY,
        outboundPreview,
        c.env.GEMINI_MODEL
      );
      plan = llm.plan;
      model = llm.model;
    } catch {
      plan = buildDeterministicFallbackPlan(parsed.data.rawText, parsed.data.userPrompt);
      model = 'local-fallback';
    }
  } else {
    plan = buildDeterministicFallbackPlan(parsed.data.rawText, parsed.data.userPrompt);
  }

  const proposalId = newId();
  await withRequestPgClient(c, async (client) => {
    await client.query(
      `INSERT INTO ai_proposals (id, capture_id, item_id, status, model, outbound_preview, plan_json)
       VALUES ($1, $2, $3, 'proposed', $4, $5, $6::jsonb)`,
      [
        proposalId,
        parsed.data.captureId ?? null,
        parsed.data.itemId ?? null,
        model,
        outboundPreview,
        JSON.stringify(plan),
      ]
    );
  });

  return c.json({
    proposalId,
    model,
    plan,
  });
});

aiRoutes.post('/proposals/:id/execute', async (c) => {
  const proposalId = c.req.param('id');
  if (!UuidSchema.safeParse(proposalId).success) {
    return c.json({ error: 'INVALID_PROPOSAL_ID' }, 400);
  }

  const outcome = await withRequestPgClient(c, async (client) => {
    const res = await client.query<{
      id: string;
      status: string;
      plan_json: ProposalPlan;
    }>(
      `UPDATE ai_proposals
       SET status = 'executing'
       WHERE id = $1 AND status = 'proposed'
       RETURNING id, status, plan_json`,
      [proposalId]
    );

    const row = res.rows[0];
    if (!row) {
      const check = await client.query<{ status: string }>(
        'SELECT status FROM ai_proposals WHERE id = $1',
        [proposalId]
      );
      if (!check.rows[0]) {
        return { error: 'PROPOSAL_NOT_FOUND' as const, status: 404 as const };
      }
      return { error: 'PROPOSAL_ALREADY_PROCESSED' as const, status: 409 as const };
    }

    const plan = ProposalPlanSchema.parse(row.plan_json);
    const store = new PostgresSyncStore(client);
    const nowIso = new Date().toISOString();
    const ops: SyncOp[] = [];
    const createdEntities: Array<{ entityType: 'item' | 'note'; entityId: string }> = [];
    const previousSnapshots: Array<{
      entityType: 'item';
      entityId: string;
      previousData: Record<string, unknown>;
    }> = [];

    for (const op of plan.operations) {
      if (op.tool === 'create_item') {
        const entityId = newId();
        createdEntities.push({ entityType: 'item', entityId });
        ops.push({
          opId: newId(),
          entityType: 'item',
          entityId,
          action: 'upsert',
          baseVersion: 0,
          patch: {
            bucket: op.bucket,
            kind: op.kind,
            status: 'todo',
            title: op.title,
            bodyMd: op.bodyMd,
            projectId: op.projectId ?? null,
            subjectCode: op.subjectCode ?? null,
            priority: op.priority,
            startAt: op.startAt ?? null,
            dueAt: op.dueAt ?? null,
            isMilestone: op.isMilestone,
            tags: op.tags,
            sourceRef: { aiProposalId: proposalId },
          },
          createdAt: nowIso,
        });
      } else if (op.tool === 'create_note') {
        const entityId = newId();
        createdEntities.push({ entityType: 'note', entityId });
        ops.push({
          opId: newId(),
          entityType: 'note',
          entityId,
          action: 'upsert',
          baseVersion: 0,
          patch: {
            title: op.title,
            folder: op.folder,
            bodyMd: op.bodyMd,
            linkedProjectId: op.linkedProjectId ?? null,
          },
          createdAt: nowIso,
        });
      } else if (op.tool === 'update_item') {
        const existing = await store.getEntity('item', op.itemId);
        if (existing) {
          previousSnapshots.push({
            entityType: 'item',
            entityId: existing.id,
            previousData: existing.data,
          });
          ops.push({
            opId: newId(),
            entityType: 'item',
            entityId: existing.id,
            action: 'upsert',
            baseVersion: existing.version,
            patch: op.patch as Record<string, unknown>,
            createdAt: nowIso,
          });
        }
      } else if (op.tool === 'queue_gcal_event') {
        const entityId = newId();
        createdEntities.push({ entityType: 'item', entityId });
        ops.push({
          opId: newId(),
          entityType: 'item',
          entityId,
          action: 'upsert',
          baseVersion: 0,
          patch: {
            bucket: 'academic',
            kind: 'milestone',
            status: 'todo',
            title: op.title,
            bodyMd: op.description,
            startAt: op.startAt,
            dueAt: op.endAt,
            isMilestone: true,
            tags: ['gcal-queued'],
            sourceRef: { aiProposalId: proposalId, queuedGcal: true },
          },
          createdAt: nowIso,
        });
      }
    }

    let pushRes;
    try {
      pushRes =
        ops.length > 0
          ? await pushOps(store, { deviceId: `ai-proposal:${proposalId}`, ops })
          : { results: [], highWaterSeq: (await store.getSyncMeta()).lastSeq, serverTime: nowIso };
    } catch (err) {
      await client
        .query("UPDATE ai_proposals SET status = 'proposed' WHERE id = $1 AND status = 'executing'", [
          proposalId,
        ])
        .catch(() => {});
      throw err;
    }

    const failedOps = pushRes.results.filter(
      (r) => r.status === 'conflict' || r.status === 'rejected'
    );
    if (failedOps.length > 0) {
      await client.query(
        `UPDATE ai_proposals SET status = 'partial_error', undo_snapshot_json = $2::jsonb WHERE id = $1`,
        [proposalId, JSON.stringify({ createdEntities, previousSnapshots, failedOps })]
      );
      return {
        error: 'PROPOSAL_PARTIAL_FAILURE' as const,
        status: 409 as const,
      };
    }

    const undoSnapshot = { createdEntities, previousSnapshots };
    await client.query(
      `UPDATE ai_proposals
       SET status = 'executed', undo_snapshot_json = $2::jsonb, executed_at = now()
       WHERE id = $1`,
      [proposalId, JSON.stringify(undoSnapshot)]
    );

    return {
      ok: true as const,
      proposalId,
      highWaterSeq: pushRes.highWaterSeq,
      executedOps: ops.length,
    };
  });

  if ('error' in outcome) {
    return c.json({ error: outcome.error }, outcome.status);
  }
  return c.json(outcome);
});

/**
 * Atomic rollback with `'undoing'` claim, supporting both `'executed'` and `'partial_error'`.
 */
aiRoutes.post('/proposals/:id/undo', async (c) => {
  const proposalId = c.req.param('id');
  if (!UuidSchema.safeParse(proposalId).success) {
    return c.json({ error: 'INVALID_PROPOSAL_ID' }, 400);
  }

  const outcome = await withRequestPgClient(c, async (client) => {
    const claimed = await client.query<{
      id: string;
      status: string;
      undo_snapshot_json: {
        createdEntities?: Array<{ entityType: 'item' | 'note'; entityId: string }>;
        previousSnapshots?: Array<{
          entityType: 'item';
          entityId: string;
          previousData: Record<string, unknown>;
        }>;
      } | null;
    }>(
      `UPDATE ai_proposals
       SET status = 'undoing'
       WHERE id = $1 AND status IN ('executed', 'partial_error') AND undo_snapshot_json IS NOT NULL
       RETURNING id, status, undo_snapshot_json`,
      [proposalId]
    );

    const row = claimed.rows[0];
    if (!row || !row.undo_snapshot_json) {
      const check = await client.query<{ status: string }>(
        'SELECT status FROM ai_proposals WHERE id = $1',
        [proposalId]
      );
      if (!check.rows[0]) {
        return { error: 'PROPOSAL_NOT_FOUND' as const, status: 404 as const };
      }
      return { error: 'NOTHING_TO_UNDO' as const, status: 409 as const };
    }

    const store = new PostgresSyncStore(client);
    const nowIso = new Date().toISOString();
    const ops: SyncOp[] = [];

    for (const created of row.undo_snapshot_json.createdEntities ?? []) {
      const current = await store.getEntity(created.entityType, created.entityId);
      if (current && !current.deletedAt) {
        ops.push({
          opId: newId(),
          entityType: created.entityType,
          entityId: created.entityId,
          action: 'delete',
          baseVersion: current.version,
          patch: {},
          createdAt: nowIso,
        });
      }
    }

    for (const prev of row.undo_snapshot_json.previousSnapshots ?? []) {
      const current = await store.getEntity(prev.entityType, prev.entityId);
      if (current) {
        ops.push({
          opId: newId(),
          entityType: prev.entityType,
          entityId: prev.entityId,
          action: 'upsert',
          baseVersion: current.version,
          patch: prev.previousData,
          createdAt: nowIso,
        });
      }
    }

    let pushRes;
    try {
      pushRes =
        ops.length > 0
          ? await pushOps(store, { deviceId: `ai-undo:${proposalId}`, ops })
          : { results: [], highWaterSeq: (await store.getSyncMeta()).lastSeq, serverTime: nowIso };
    } catch (err) {
      await client
        .query("UPDATE ai_proposals SET status = 'executed' WHERE id = $1 AND status = 'undoing'", [
          proposalId,
        ])
        .catch(() => {});
      throw err;
    }

    const undoFailures = pushRes.results.filter(
      (r) => r.status === 'conflict' || r.status === 'rejected'
    );
    if (undoFailures.length > 0) {
      await client.query("UPDATE ai_proposals SET status = 'partial_error' WHERE id = $1", [
        proposalId,
      ]);
      return { error: 'UNDO_PARTIAL_CONFLICT' as const, status: 409 as const };
    }

    await client.query(
      `UPDATE ai_proposals SET status = 'undone', undone_at = now() WHERE id = $1`,
      [proposalId]
    );

    return {
      ok: true as const,
      proposalId,
      highWaterSeq: pushRes.highWaterSeq,
      revertedOps: ops.length,
    };
  });

  if ('error' in outcome) {
    return c.json({ error: outcome.error }, outcome.status);
  }
  return c.json(outcome);
});
