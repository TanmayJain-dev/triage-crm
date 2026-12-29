import {
  AttachmentSchema,
  CaptureSchema,
  ItemSchema,
  NoteSchema,
  ProjectSchema,
  SyncPushRequestSchema,
  newId,
} from '@triage/shared';
import type {
  ConflictDetails,
  EntityType,
  SyncOp,
  SyncOpResult,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '@triage/shared';
import type { StoredEntity, SyncStore, SyncTxContext } from './store.ts';

export class FullResyncRequiredError extends Error {
  readonly code = 'FULL_RESYNC_REQUIRED';
  constructor(sinceSeq: number, gcWatermark: number) {
    super(`FULL_RESYNC_REQUIRED: cursor ${sinceSeq} is behind gcWatermark ${gcWatermark}`);
    this.name = 'FullResyncRequiredError';
  }
}

export type ConflictResolution = 'keep_server' | 'apply_mine' | 'keep_both';

/**
 * Validate a merged entity payload against its canonical Zod schema before writing to Postgres.
 * Also prevents clients from spoofing server-generated `conflict_review` records or `conflictDetails`.
 */
function validateMergedEntity(
  entityType: EntityType,
  mergedData: Record<string, unknown>,
  patch: Record<string, unknown>,
  existing: StoredEntity | null
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (entityType === 'item') {
    const isExistingConflict = existing?.data['kind'] === 'conflict_review';
    if (!isExistingConflict && (patch['kind'] === 'conflict_review' || patch['conflictDetails'] != null)) {
      return { ok: false, error: 'Client cannot create or spoof conflict_review items' };
    }
    const parsed = ItemSchema.safeParse(mergedData);
    if (!parsed.success) {
      return { ok: false, error: `INVALID_ITEM: ${parsed.error.issues[0]?.message ?? 'validation failed'}` };
    }
    return { ok: true, data: parsed.data as unknown as Record<string, unknown> };
  }

  if (entityType === 'project') {
    const parsed = ProjectSchema.safeParse(mergedData);
    if (!parsed.success) {
      return { ok: false, error: `INVALID_PROJECT: ${parsed.error.issues[0]?.message ?? 'validation failed'}` };
    }
    return { ok: true, data: parsed.data as unknown as Record<string, unknown> };
  }

  if (entityType === 'note') {
    const parsed = NoteSchema.safeParse(mergedData);
    if (!parsed.success) {
      return { ok: false, error: `INVALID_NOTE: ${parsed.error.issues[0]?.message ?? 'validation failed'}` };
    }
    return { ok: true, data: parsed.data as unknown as Record<string, unknown> };
  }

  if (entityType === 'capture') {
    const parsed = CaptureSchema.safeParse(mergedData);
    if (!parsed.success) {
      return { ok: false, error: `INVALID_CAPTURE: ${parsed.error.issues[0]?.message ?? 'validation failed'}` };
    }
    return { ok: true, data: parsed.data as unknown as Record<string, unknown> };
  }

  const parsed = AttachmentSchema.safeParse(mergedData);
  if (!parsed.success) {
    return { ok: false, error: `INVALID_ATTACHMENT: ${parsed.error.issues[0]?.message ?? 'validation failed'}` };
  }
  return { ok: true, data: parsed.data as unknown as Record<string, unknown> };
}

async function createConflictReviewItem(
  tx: SyncTxContext,
  op: SyncOp,
  existing: StoredEntity | null,
  reason: ConflictDetails['reason'],
  nowIso: string
): Promise<{ conflictItemId: string; seq: number }> {
  const conflictItemId = newId();
  const serverVersion = existing?.version ?? 1;
  const conflictDetails: ConflictDetails = {
    entityType: op.entityType,
    entityId: op.entityId,
    reason,
    serverVersion,
    serverSnapshot: existing ? { ...existing.data } : null,
    localPatch: { ...op.patch },
    baseVersion: op.baseVersion,
  };

  const titleLabel =
    String(existing?.data['title'] ?? existing?.data['name'] ?? op.patch['title'] ?? op.entityType);
  const conflictItem: StoredEntity = {
    id: conflictItemId,
    entityType: 'item',
    version: 1,
    updatedAt: nowIso,
    deletedAt: null,
    data: {
      id: conflictItemId,
      version: 1,
      updatedAt: nowIso,
      deletedAt: null,
      bucket: 'notice',
      kind: 'conflict_review',
      status: 'inbox',
      title: `Conflict: ${titleLabel} (${reason === 'edit_vs_delete' ? 'edit vs delete' : 'version mismatch'})`,
      bodyMd:
        reason === 'edit_vs_delete'
          ? 'An offline edit targeted a record that was deleted on another device. Both versions are preserved below.'
          : `Offline edit was based on v${op.baseVersion}, while server is at v${serverVersion}. Both versions are preserved below.`,
      projectId: null,
      subjectCode: null,
      priority: 3,
      startAt: null,
      dueAt: null,
      isMilestone: false,
      tags: ['sync-conflict'],
      sourceRef: { opId: op.opId, entityType: op.entityType, entityId: op.entityId },
      conflictDetails,
    },
  };

  await tx.insertEntity(conflictItem);
  const seq = await tx.nextSeq();
  await tx.appendChange({
    seq,
    entityType: 'item',
    entityId: conflictItemId,
    op: 'upsert',
    payload: conflictItem.data,
    createdAt: nowIso,
  });

  return { conflictItemId, seq };
}

/**
 * Push an array of client outbox ops atomically inside a single sync transaction.
 */
export async function pushOps(
  store: SyncStore,
  rawReq: SyncPushRequest
): Promise<SyncPushResponse> {
  const req = SyncPushRequestSchema.parse(rawReq);
  const nowIso = new Date().toISOString();

  const { results, highWaterSeq } = await store.withSyncTx(async (tx) => {
    const opResults: SyncOpResult[] = [];

    for (const op of req.ops) {
      // 1. Idempotency check (duplicate opId MUST NOT advance seq)
      const prev = await tx.getAppliedOp(op.opId);
      if (prev) {
        opResults.push({
          opId: op.opId,
          status: 'duplicate',
          seq: prev.seq,
          conflictItemId: prev.conflictItemId,
        });
        continue;
      }

      const existing = await tx.getEntity(op.entityType, op.entityId);

      // 2. Create path (baseVersion === 0)
      if (op.baseVersion === 0) {
        if (existing) {
          const reason: ConflictDetails['reason'] = existing.deletedAt
            ? 'edit_vs_delete'
            : 'version_mismatch';
          const { conflictItemId, seq } = await createConflictReviewItem(
            tx,
            op,
            existing,
            reason,
            nowIso
          );
          await tx.recordAppliedOp({
            opId: op.opId,
            entityId: op.entityId,
            result: 'conflict',
            seq,
            conflictItemId,
          });
          opResults.push({
            opId: op.opId,
            status: 'conflict',
            seq,
            conflictItemId,
          });
          continue;
        }

        if (op.action === 'delete') {
          await tx.recordAppliedOp({
            opId: op.opId,
            entityId: op.entityId,
            result: 'rejected',
            seq: await tx.getCurrentSeq(),
          });
          opResults.push({
            opId: op.opId,
            status: 'rejected',
            error: 'Cannot delete non-existent entity',
          });
          continue;
        }

        const candidateData: Record<string, unknown> = {
          ...op.patch,
          id: op.entityId,
          version: 1,
          updatedAt: nowIso,
          deletedAt: null,
        };
        const validated = validateMergedEntity(op.entityType, candidateData, op.patch, null);
        if (!validated.ok) {
          await tx.recordAppliedOp({
            opId: op.opId,
            entityId: op.entityId,
            result: 'rejected',
            seq: await tx.getCurrentSeq(),
          });
          opResults.push({
            opId: op.opId,
            status: 'rejected',
            error: validated.error,
          });
          continue;
        }

        const nextEntity: StoredEntity = {
          id: op.entityId,
          entityType: op.entityType,
          version: 1,
          updatedAt: nowIso,
          deletedAt: null,
          data: validated.data,
        };
        await tx.insertEntity(nextEntity);
        const seq = await tx.nextSeq();
        await tx.appendChange({
          seq,
          entityType: op.entityType,
          entityId: op.entityId,
          op: 'upsert',
          payload: nextEntity.data,
          createdAt: nowIso,
        });
        await tx.recordAppliedOp({
          opId: op.opId,
          entityId: op.entityId,
          result: 'applied',
          seq,
        });
        opResults.push({
          opId: op.opId,
          status: 'applied',
          newVersion: 1,
          seq,
        });
        continue;
      }

      // 3. Update / Delete path (baseVersion >= 1)
      if (!existing) {
        await tx.recordAppliedOp({
          opId: op.opId,
          entityId: op.entityId,
          result: 'rejected',
          seq: await tx.getCurrentSeq(),
        });
        opResults.push({
          opId: op.opId,
          status: 'rejected',
          error: `Entity not found: ${op.entityType}/${op.entityId}`,
        });
        continue;
      }

      // Editing a soft-deleted row -> ALWAYS surface edit_vs_delete conflict card
      if (existing.deletedAt !== null && op.action === 'upsert') {
        const { conflictItemId, seq } = await createConflictReviewItem(
          tx,
          op,
          existing,
          'edit_vs_delete',
          nowIso
        );
        await tx.recordAppliedOp({
          opId: op.opId,
          entityId: op.entityId,
          result: 'conflict',
          seq,
          conflictItemId,
        });
        opResults.push({
          opId: op.opId,
          status: 'conflict',
          seq,
          conflictItemId,
        });
        continue;
      }

      // Optimistic version check
      if (existing.version !== op.baseVersion) {
        const { conflictItemId, seq } = await createConflictReviewItem(
          tx,
          op,
          existing,
          'version_mismatch',
          nowIso
        );
        await tx.recordAppliedOp({
          opId: op.opId,
          entityId: op.entityId,
          result: 'conflict',
          seq,
          conflictItemId,
        });
        opResults.push({
          opId: op.opId,
          status: 'conflict',
          seq,
          conflictItemId,
        });
        continue;
      }

      const nextVersion = existing.version + 1;
      const nextDeletedAt = op.action === 'delete' ? nowIso : existing.deletedAt;
      let mergedData: Record<string, unknown>;

      if (op.action === 'delete') {
        mergedData = {
          ...existing.data,
          version: nextVersion,
          updatedAt: nowIso,
          deletedAt: nextDeletedAt,
        };
      } else {
        const candidate: Record<string, unknown> = {
          ...existing.data,
          ...op.patch,
          id: op.entityId,
          version: nextVersion,
          updatedAt: nowIso,
          deletedAt: null,
        };
        const validated = validateMergedEntity(op.entityType, candidate, op.patch, existing);
        if (!validated.ok) {
          await tx.recordAppliedOp({
            opId: op.opId,
            entityId: op.entityId,
            result: 'rejected',
            seq: await tx.getCurrentSeq(),
          });
          opResults.push({
            opId: op.opId,
            status: 'rejected',
            error: validated.error,
          });
          continue;
        }
        mergedData = validated.data;
      }

      const nextEntity: StoredEntity = {
        id: op.entityId,
        entityType: op.entityType,
        version: nextVersion,
        updatedAt: nowIso,
        deletedAt: nextDeletedAt,
        data: mergedData,
      };

      const updated = await tx.updateEntityConditional(
        op.entityType,
        op.entityId,
        op.baseVersion,
        nextEntity
      );

      if (!updated) {
        const latest = await tx.getEntity(op.entityType, op.entityId);
        const reason: ConflictDetails['reason'] = latest?.deletedAt
          ? 'edit_vs_delete'
          : 'version_mismatch';
        const { conflictItemId, seq } = await createConflictReviewItem(
          tx,
          op,
          latest,
          reason,
          nowIso
        );
        await tx.recordAppliedOp({
          opId: op.opId,
          entityId: op.entityId,
          result: 'conflict',
          seq,
          conflictItemId,
        });
        opResults.push({
          opId: op.opId,
          status: 'conflict',
          seq,
          conflictItemId,
        });
        continue;
      }

      const seq = await tx.nextSeq();
      await tx.appendChange({
        seq,
        entityType: op.entityType,
        entityId: op.entityId,
        op: op.action,
        payload: nextEntity.data,
        createdAt: nowIso,
      });
      await tx.recordAppliedOp({
        opId: op.opId,
        entityId: op.entityId,
        result: 'applied',
        seq,
      });
      opResults.push({
        opId: op.opId,
        status: 'applied',
        newVersion: nextVersion,
        seq,
      });
    }

    const highWaterSeq = await tx.getCurrentSeq();
    return { results: opResults, highWaterSeq };
  });

  if (store.recordDeviceSync) {
    await store.recordDeviceSync(req.deviceId, highWaterSeq).catch(() => {});
  }

  return {
    results,
    highWaterSeq,
    serverTime: nowIso,
  };
}

/**
 * Deterministic paginated delta pull bounded by `highWater`.
 * Throws FullResyncRequiredError (mapped to HTTP 410 Gone) if `sinceSeq < gcWatermark`.
 */
export async function pullChanges(
  store: SyncStore,
  sinceSeq: number,
  limit = 100,
  highWater?: number
): Promise<SyncPullResponse> {
  const clampedLimit = Math.max(1, Math.min(limit, 250));
  const meta = await store.getSyncMeta();

  if (sinceSeq < meta.gcWatermark) {
    throw new FullResyncRequiredError(sinceSeq, meta.gcWatermark);
  }

  const effectiveHighWater =
    highWater !== undefined ? Math.min(highWater, meta.lastSeq) : meta.lastSeq;

  const batch = await store.getChanges(sinceSeq, effectiveHighWater, clampedLimit + 1);
  const hasMore = batch.length > clampedLimit;
  const changes = hasMore ? batch.slice(0, clampedLimit) : batch;
  const lastChange = changes[changes.length - 1];
  const nextCursor = lastChange ? lastChange.seq : Math.min(sinceSeq, effectiveHighWater);

  return {
    changes,
    nextCursor,
    highWaterSeq: effectiveHighWater,
    hasMore,
  };
}

/**
 * Resolve an Inbox conflict_review item with 1-click Keep Server, Apply Mine, or Keep Both.
 */
export async function resolveConflict(
  store: SyncStore,
  conflictItemId: string,
  resolution: ConflictResolution
): Promise<{ highWaterSeq: number; resolvedEntityId?: string; duplicateEntityId?: string }> {
  const nowIso = new Date().toISOString();

  return store.withSyncTx(async (tx) => {
    const conflictItem = await tx.getEntity('item', conflictItemId);
    if (!conflictItem || conflictItem.data['kind'] !== 'conflict_review') {
      throw new Error('CONFLICT_NOT_FOUND');
    }
    if (conflictItem.data['status'] === 'done') {
      throw new Error('CONFLICT_ALREADY_RESOLVED');
    }

    const details = conflictItem.data['conflictDetails'] as ConflictDetails | null;
    if (!details) {
      throw new Error('CONFLICT_DETAILS_MISSING');
    }

    const target = await tx.getEntity(details.entityType, details.entityId);
    let duplicateEntityId: string | undefined;

    if (resolution === 'apply_mine' && target) {
      const nextVersion = target.version + 1;
      const merged: StoredEntity = {
        id: target.id,
        entityType: target.entityType,
        version: nextVersion,
        updatedAt: nowIso,
        deletedAt: null,
        data: {
          ...target.data,
          ...details.localPatch,
          id: target.id,
          version: nextVersion,
          updatedAt: nowIso,
          deletedAt: null,
        },
      };
      await tx.updateEntityConditional(target.entityType, target.id, target.version, merged);
      const seq = await tx.nextSeq();
      await tx.appendChange({
        seq,
        entityType: target.entityType,
        entityId: target.id,
        op: 'upsert',
        payload: merged.data,
        createdAt: nowIso,
      });
    } else if (resolution === 'keep_both' && target) {
      duplicateEntityId = newId();
      const baseTitle = String(
        details.localPatch['title'] ?? target.data['title'] ?? target.data['name'] ?? 'Copy'
      );
      const copyEntity: StoredEntity = {
        id: duplicateEntityId,
        entityType: target.entityType,
        version: 1,
        updatedAt: nowIso,
        deletedAt: null,
        data: {
          ...target.data,
          ...details.localPatch,
          id: duplicateEntityId,
          title: `${baseTitle} (local copy)`,
          version: 1,
          updatedAt: nowIso,
          deletedAt: null,
        },
      };
      await tx.insertEntity(copyEntity);
      const seq = await tx.nextSeq();
      await tx.appendChange({
        seq,
        entityType: copyEntity.entityType,
        entityId: duplicateEntityId,
        op: 'upsert',
        payload: copyEntity.data,
        createdAt: nowIso,
      });
    }

    const resolvedConflict: StoredEntity = {
      ...conflictItem,
      version: conflictItem.version + 1,
      updatedAt: nowIso,
      data: {
        ...conflictItem.data,
        status: 'done',
        version: conflictItem.version + 1,
        updatedAt: nowIso,
      },
    };
    await tx.updateEntityConditional(
      'item',
      conflictItem.id,
      conflictItem.version,
      resolvedConflict
    );
    const doneSeq = await tx.nextSeq();
    await tx.appendChange({
      seq: doneSeq,
      entityType: 'item',
      entityId: conflictItem.id,
      op: 'upsert',
      payload: resolvedConflict.data,
      createdAt: nowIso,
    });

    return {
      highWaterSeq: await tx.getCurrentSeq(),
      resolvedEntityId: details.entityId,
      duplicateEntityId,
    };
  });
}

/**
 * Full snapshot for initial hydration or 410 Gone recovery.
 */
export async function getSnapshot(store: SyncStore): Promise<{
  highWaterSeq: number;
  serverTime: string;
  entities: Record<EntityType, Record<string, unknown>[]>;
}> {
  const meta = await store.getSyncMeta();
  const all = await store.listAllEntities();
  const entities = {} as Record<EntityType, Record<string, unknown>[]>;
  for (const [key, list] of Object.entries(all) as [EntityType, StoredEntity[]][]) {
    entities[key] = list.map((row) => row.data);
  }
  return {
    highWaterSeq: meta.lastSeq,
    serverTime: new Date().toISOString(),
    entities,
  };
}
