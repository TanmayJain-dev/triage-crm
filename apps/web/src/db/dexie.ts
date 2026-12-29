import Dexie, { type Table } from 'dexie';
import { computeSnapshotOverlay, newId, recoverInFlightEntries } from '@triage/shared';
import type {
  Attachment,
  Capture,
  EntityType,
  Item,
  Note,
  Project,
  SyncChangeRecord,
  SyncOp,
  SyncPushResponse,
} from '@triage/shared';

export interface OutboxRecord extends SyncOp {
  /**
   * Frozen when in-flight so concurrent edits queue a fresh op instead of mutating
   * an op currently being sent over the wire.
   */
  inFlight: 0 | 1;
  attempts: number;
  lastError: string | null;
}

export interface RejectedOpRecord extends OutboxRecord {
  rejectedAt: string;
  serverError: string;
}

export interface PendingBlobRecord {
  id: string;
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  createdAt: string;
}

export interface DraftRecord {
  key: string;
  content: string;
  updatedAt: string;
}

export interface MetaRecord {
  key: string;
  value: string;
}

const MAX_OUTBOX_ATTEMPTS = 5;

class TriageDexie extends Dexie {
  items!: Table<Item, string>;
  projects!: Table<Project, string>;
  notes!: Table<Note, string>;
  captures!: Table<Capture, string>;
  attachments!: Table<Attachment, string>;
  outbox!: Table<OutboxRecord, string>;
  rejectedOps!: Table<RejectedOpRecord, string>;
  pendingBlobs!: Table<PendingBlobRecord, string>;
  drafts!: Table<DraftRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super('triage_v1a');
    this.version(1).stores({
      items: 'id, bucket, kind, status, projectId, dueAt, updatedAt, deletedAt',
      projects: 'id, slug, domain, status, updatedAt, deletedAt',
      notes: 'id, folder, linkedItemId, linkedProjectId, updatedAt, deletedAt',
      captures: 'id, channel, triageState, updatedAt, deletedAt',
      attachments: 'id, itemId, noteId, driveFileId, uploadState, deletedAt',
      outbox: 'opId, entityType, entityId, inFlight, createdAt',
      drafts: 'key, updatedAt',
      meta: 'key',
    });
    this.version(2).stores({
      items: 'id, bucket, kind, status, projectId, dueAt, updatedAt, deletedAt',
      projects: 'id, slug, domain, status, updatedAt, deletedAt',
      notes: 'id, folder, linkedItemId, linkedProjectId, updatedAt, deletedAt',
      captures: 'id, channel, triageState, externalId, updatedAt, deletedAt',
      attachments: 'id, itemId, noteId, driveFileId, uploadState, deletedAt',
      outbox: 'opId, entityType, entityId, [entityType+entityId], inFlight, createdAt',
      rejectedOps: 'opId, entityType, entityId, rejectedAt',
      pendingBlobs: 'id, attachmentId, createdAt',
      drafts: 'key, updatedAt',
      meta: 'key',
    });
  }
}

export const db = new TriageDexie();

function tableForEntity(entityType: EntityType): Table<Record<string, unknown>, string> {
  switch (entityType) {
    case 'item':
      return db.items as unknown as Table<Record<string, unknown>, string>;
    case 'project':
      return db.projects as unknown as Table<Record<string, unknown>, string>;
    case 'note':
      return db.notes as unknown as Table<Record<string, unknown>, string>;
    case 'capture':
      return db.captures as unknown as Table<Record<string, unknown>, string>;
    case 'attachment':
      return db.attachments as unknown as Table<Record<string, unknown>, string>;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Atomic single-transaction strict-durability write helper over native IDB (when available).
 */
async function commitStrictIdb(
  storeNames: string[],
  work: (tx: IDBTransaction) => void
): Promise<boolean> {
  const rawDb = db.backendDB();
  if (!rawDb) return false;
  try {
    await new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = rawDb.transaction(storeNames, 'readwrite', {
          durability: 'strict',
        } as IDBTransactionOptions);
      } catch {
        tx = rawDb.transaction(storeNames, 'readwrite');
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IDB_TX_ABORTED'));
      work(tx);
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveDraftStrict(key: string, content: string): Promise<void> {
  const record: DraftRecord = { key, content, updatedAt: new Date().toISOString() };
  const ok = await commitStrictIdb(['drafts'], (tx) => {
    tx.objectStore('drafts').put(record);
  });
  if (!ok) {
    await db.drafts.put(record);
  }
}

export async function getDraft(key: string): Promise<DraftRecord | undefined> {
  return db.drafts.get(key);
}

export async function clearDraft(key: string): Promise<void> {
  await db.drafts.delete(key);
}

export async function getLastSeq(): Promise<number> {
  const row = await db.meta.get('lastSeq');
  return row ? Number(row.value) || 0 : 0;
}

export async function setLastSeq(seq: number): Promise<void> {
  await db.meta.put({ key: 'lastSeq', value: String(seq) });
}

export async function getDeviceId(): Promise<string> {
  const existing = await db.meta.get('deviceId');
  if (existing?.value) return existing.value;
  const fresh = `dev-${newId().slice(0, 12)}`;
  await db.meta.put({ key: 'deviceId', value: fresh });
  return fresh;
}

export async function getUnsyncedCount(): Promise<number> {
  return db.outbox.count();
}

export async function getRejectedOps(): Promise<RejectedOpRecord[]> {
  return db.rejectedOps.orderBy('rejectedAt').reverse().toArray();
}

export async function getStalledOutboxOps(): Promise<OutboxRecord[]> {
  const all = await db.outbox.toArray();
  return all.filter((op) => op.attempts >= MAX_OUTBOX_ATTEMPTS);
}

/**
 * Reset any op stuck at `inFlight: 1` from a prior tab/browser crash back to `0`.
 * Safe because the server deduplicates via `applied_ops(op_id)`.
 */
export async function resetStuckInFlightOps(): Promise<number> {
  return db.transaction('rw', db.outbox, async () => {
    const all = await db.outbox.toArray();
    const { recovered, resetCount } = recoverInFlightEntries(all);
    if (resetCount > 0) {
      await db.outbox.bulkPut(recovered);
    }
    return resetCount;
  });
}

export async function retryStalledOps(): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    const all = await db.outbox.toArray();
    for (const op of all) {
      if (op.attempts >= MAX_OUTBOX_ATTEMPTS) {
        await db.outbox.put({ ...op, inFlight: 0, attempts: 0, lastError: null });
      }
    }
  });
}

export async function retryRejectedOp(opId: string): Promise<void> {
  await db.transaction('rw', [db.rejectedOps, db.outbox], async () => {
    const rec = await db.rejectedOps.get(opId);
    if (!rec) return;
    const { rejectedAt: _r, serverError: _e, ...baseOp } = rec;
    await db.outbox.put({ ...baseOp, opId: newId(), inFlight: 0, attempts: 0, lastError: null });
    await db.rejectedOps.delete(opId);
  });
}

export async function dismissRejectedOp(opId: string): Promise<void> {
  await db.rejectedOps.delete(opId);
}

export async function getPendingBlobs(): Promise<PendingBlobRecord[]> {
  return db.pendingBlobs.orderBy('createdAt').reverse().toArray();
}

export async function deletePendingBlob(id: string): Promise<void> {
  await db.pendingBlobs.delete(id);
}

export async function getNoteById(id: string): Promise<Note | undefined> {
  return db.notes.get(id);
}

/**
 * Atomic local mutation + outbox write (single transaction, zero crash gap!)
 * AND coalesces successive non-inFlight pending edits for the same entity so
 * offline multi-edits never self-conflict with stale baseVersion.
 */
export async function mutateLocalEntity(
  entityType: EntityType,
  entityId: string,
  action: 'upsert' | 'delete',
  patch: Record<string, unknown>,
  baseVersion: number
): Promise<OutboxRecord> {
  const nowIso = new Date().toISOString();
  const table = tableForEntity(entityType);

  let resultOp!: OutboxRecord;

  await db.transaction('rw', [table, db.outbox], async () => {
    const existing = await table.get(entityId);
    const queuedForEntity = await db.outbox
      .where('[entityType+entityId]')
      .equals([entityType, entityId])
      .toArray();
    const reusable = queuedForEntity.find((q) => q.inFlight === 0);

    // Keep version strictly authoritative (never regress if a newer version exists locally)
    const existingVersion =
      existing && typeof existing['version'] === 'number' ? existing['version'] : 0;
    const effectiveBaseVersion = Math.max(baseVersion, existingVersion);

    const nextLocalRecord: Record<string, unknown> =
      action === 'delete'
        ? {
            ...(existing ?? { id: entityId }),
            id: entityId,
            version: effectiveBaseVersion,
            updatedAt: nowIso,
            deletedAt: nowIso,
          }
        : {
            ...(existing ?? {}),
            ...patch,
            id: entityId,
            version: effectiveBaseVersion === 0 ? 1 : effectiveBaseVersion,
            updatedAt: nowIso,
            deletedAt: null,
          };

    if (reusable) {
      // Coalesce into existing non-inFlight op (keep earliest baseVersion for server match!)
      const mergedAction =
        action === 'delete' ? 'delete' : reusable.action === 'delete' ? 'upsert' : action;
      const mergedPatch =
        action === 'delete' ? {} : { ...reusable.patch, ...patch };
      resultOp = {
        ...reusable,
        action: mergedAction,
        patch: mergedPatch,
        createdAt: nowIso,
        attempts: 0,
        lastError: null,
      };
    } else {
      resultOp = {
        opId: newId(),
        entityType,
        entityId,
        action,
        baseVersion: effectiveBaseVersion,
        patch,
        createdAt: nowIso,
        inFlight: 0,
        attempts: 0,
        lastError: null,
      };
    }

    await table.put(nextLocalRecord);
    await db.outbox.put(resultOp);
  });

  // NOTE: Do NOT issue a second post-transaction native IDB put(finalLocal, resultOp)!
  // That raced with concurrent syncWithServer() calls, rewinding local.version and
  // resurrecting already-frozen/deleted outbox ops.

  return resultOp;
}

/**
 * Freeze ONLY non-inFlight outbox ops under retry ceiling (max 1 op per entity per batch
 * so a single push request never self-conflicts on duplicate baseVersion).
 */
export async function freezePendingOutbox(limit = 50): Promise<OutboxRecord[]> {
  return db.transaction('rw', db.outbox, async () => {
    const all = await db.outbox.orderBy('createdAt').toArray();
    const batch: OutboxRecord[] = [];
    const seenEntities = new Set<string>();
    for (const op of all) {
      if (op.inFlight !== 0 || op.attempts >= MAX_OUTBOX_ATTEMPTS) continue;
      const key = `${op.entityType}:${op.entityId}`;
      if (seenEntities.has(key)) continue;
      seenEntities.add(key);
      const frozen: OutboxRecord = { ...op, inFlight: 1, attempts: op.attempts + 1 };
      await db.outbox.put(frozen);
      batch.push(frozen);
      if (batch.length >= limit) break;
    }
    return batch;
  });
}

/**
 * Unfreeze ops on network failure or 401 — NEVER wipes outbox!
 */
export async function unfreezeOutbox(opIds: string[], errorMessage: string): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    for (const opId of opIds) {
      const existing = await db.outbox.get(opId);
      if (existing) {
        await db.outbox.put({ ...existing, inFlight: 0, lastError: errorMessage });
      }
    }
  });
}

/**
 * Process server push results:
 * - applied/duplicate/conflict -> remove from outbox (conflict card arrives via delta pull)
 * - rejected -> quarantine into `rejectedOps` + signal caller to resync authoritative server state
 */
export async function applyPushResults(
  response: SyncPushResponse
): Promise<{ needsResync: boolean; rejectedCount: number }> {
  let needsResync = false;
  let rejectedCount = 0;

  await db.transaction(
    'rw',
    [db.items, db.projects, db.notes, db.captures, db.attachments, db.outbox, db.rejectedOps],
    async () => {
      for (const res of response.results) {
        const op = await db.outbox.get(res.opId);
        if (!op) continue;

        if (res.status === 'applied' && res.newVersion !== undefined) {
          const table = tableForEntity(op.entityType);
          const local = await table.get(op.entityId);
          if (local) {
            const curVer = typeof local['version'] === 'number' ? local['version'] : 0;
            await table.put({ ...local, version: Math.max(curVer, res.newVersion) });
          }
          await db.outbox.delete(res.opId);

          // Rebase queued edits made on THIS device while this op was inFlight so rapid
          // typing/drawing never self-conflicts with its own freshly accepted version.
          const followUps = await db.outbox
            .where('[entityType+entityId]')
            .equals([op.entityType, op.entityId])
            .toArray();
          for (const followUp of followUps) {
            const sameParentBase =
              followUp.baseVersion === op.baseVersion ||
              (op.baseVersion === 0 && followUp.baseVersion === 1);
            if (followUp.inFlight === 0 && sameParentBase) {
              await db.outbox.put({ ...followUp, baseVersion: res.newVersion });
            }
          }
        } else if (res.status === 'duplicate') {
          await db.outbox.delete(res.opId);
        } else if (res.status === 'conflict') {
          // CRITICAL: Resync authoritative server version after a conflict so subsequent edits
          // on this entity do not remain stuck on the stale baseVersion forever!
          needsResync = true;
          await db.outbox.delete(res.opId);
        } else if (res.status === 'rejected') {
          rejectedCount += 1;
          needsResync = true;
          await db.rejectedOps.put({
            ...op,
            inFlight: 0,
            rejectedAt: new Date().toISOString(),
            serverError: res.error ?? 'REJECTED_BY_SERVER',
          });
          await db.outbox.delete(res.opId);
        }
      }
    }
  );

  return { needsResync, rejectedCount };
}

/**
 * Apply delta-pull changes while overlaying any remaining unsent outbox ops
 * so local unsynced edits are NEVER silently overwritten.
 */
export async function applyDeltaChangesWithOverlay(changes: SyncChangeRecord[]): Promise<void> {
  await db.transaction(
    'rw',
    [db.items, db.projects, db.notes, db.captures, db.attachments, db.outbox],
    async () => {
      const pendingOps = await db.outbox.orderBy('createdAt').toArray();
      const pendingByEntity = new Map<string, OutboxRecord[]>();
      for (const op of pendingOps) {
        const key = `${op.entityType}:${op.entityId}`;
        const list = pendingByEntity.get(key) ?? [];
        list.push(op);
        pendingByEntity.set(key, list);
      }

      for (const change of changes) {
        const table = tableForEntity(change.entityType);
        let record: Record<string, unknown> = { ...change.payload };

        const localQueue = pendingByEntity.get(`${change.entityType}:${change.entityId}`);
        if (localQueue && localQueue.length > 0) {
          for (const pending of localQueue) {
            if (pending.action === 'delete') {
              record = { ...record, deletedAt: pending.createdAt };
            } else {
              record = { ...record, ...pending.patch, deletedAt: null };
            }
          }
        }

        await table.put(record);
      }
    }
  );
}

/**
 * Replace local entity cache from a fresh snapshot (bootstrap or 410 Gone) while
 * preserving and re-overlaying every pending outbox op.
 */
export async function hydrateFromSnapshot(
  entities: Record<EntityType, Record<string, unknown>[]>,
  highWaterSeq: number
): Promise<void> {
  await db.transaction(
    'rw',
    [db.items, db.projects, db.notes, db.captures, db.attachments, db.outbox, db.meta],
    async () => {
      await db.items.clear();
      await db.projects.clear();
      await db.notes.clear();
      await db.captures.clear();
      await db.attachments.clear();

      if (entities.item?.length) await db.items.bulkPut(entities.item as unknown as Item[]);
      if (entities.project?.length)
        await db.projects.bulkPut(entities.project as unknown as Project[]);
      if (entities.note?.length) await db.notes.bulkPut(entities.note as unknown as Note[]);
      if (entities.capture?.length)
        await db.captures.bulkPut(entities.capture as unknown as Capture[]);
      if (entities.attachment?.length)
        await db.attachments.bulkPut(entities.attachment as unknown as Attachment[]);

      await db.meta.put({ key: 'lastSeq', value: String(highWaterSeq) });

      // Re-apply pending local outbox edits safely (never resurrecting server-deleted rows)
      const pendingOps = await db.outbox.orderBy('createdAt').toArray();
      for (const op of pendingOps) {
        const table = tableForEntity(op.entityType);
        const current = await table.get(op.entityId);
        const decision = computeSnapshotOverlay(current, op);
        if (decision.kind === 'put') {
          await table.put(decision.record);
        } else if (decision.kind === 'skip_conflict_notice') {
          const conflictId = newId();
          await db.items.put({
            id: conflictId,
            version: 1,
            updatedAt: op.createdAt,
            deletedAt: null,
            bucket: 'notice',
            kind: 'conflict_review',
            status: 'inbox',
            title: `Offline edit to removed ${op.entityType}`,
            bodyMd: 'This record was removed on another device before your offline edit synced.',
            projectId: null,
            subjectCode: null,
            priority: 3,
            startAt: null,
            dueAt: null,
            isMilestone: false,
            tags: ['sync-conflict'],
            sourceRef: { localOnly: true, opId: op.opId },
            conflictDetails: {
              entityType: op.entityType,
              entityId: op.entityId,
              reason: 'edit_vs_delete',
              serverVersion: op.baseVersion,
              serverSnapshot: null,
              localPatch: op.patch,
              baseVersion: op.baseVersion,
            },
          });
        }
      }
    }
  );
}

interface SharedQueueRow {
  id: string;
  title?: string;
  text?: string;
  url?: string;
  files?: Array<{
    name?: string;
    type?: string;
    size?: number;
    buffer?: ArrayBuffer;
  }>;
  receivedAt?: string;
}

/**
 * Drain items persisted by Service Worker `POST /share-target` into `captures` + `attachments`
 * + `pendingBlobs` + `outbox`. Preserves shared PDFs/images and deduplicates via externalId.
 */
export async function drainPwaShareQueue(): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;

  return new Promise((resolve) => {
    const openReq = indexedDB.open('triage_share_queue', 1);
    openReq.onupgradeneeded = () => {
      const idb = openReq.result;
      if (!idb.objectStoreNames.contains('share_queue')) {
        idb.createObjectStore('share_queue', { keyPath: 'id' });
      }
    };
    openReq.onerror = () => resolve(0);
    openReq.onsuccess = () => {
      const idb = openReq.result;
      if (!idb.objectStoreNames.contains('share_queue')) {
        idb.close();
        resolve(0);
        return;
      }
      const tx = idb.transaction('share_queue', 'readonly');
      const getAll = tx.objectStore('share_queue').getAll();
      getAll.onerror = () => {
        idb.close();
        resolve(0);
      };
      getAll.onsuccess = async () => {
        const rows = (getAll.result ?? []) as SharedQueueRow[];
        if (rows.length === 0) {
          idb.close();
          resolve(0);
          return;
        }

        let drained = 0;
        for (const row of rows) {
          const externalId = `share:${row.id}`;
          const existingCapture = await db.captures.where('externalId').equals(externalId).first();
          if (!existingCapture) {
            const nowIso = new Date().toISOString();
            const attachmentIds: string[] = [];
            const captureId = newId();

            for (const f of row.files ?? []) {
              if (!f.buffer) continue;
              const attachmentId = newId();
              attachmentIds.push(attachmentId);
              await db.pendingBlobs.put({
                id: newId(),
                attachmentId,
                name: f.name || 'shared-file',
                mimeType: f.type || 'application/octet-stream',
                sizeBytes: f.size ?? f.buffer.byteLength,
                buffer: f.buffer,
                createdAt: nowIso,
              });
              await mutateLocalEntity(
                'attachment',
                attachmentId,
                'upsert',
                {
                  itemId: null,
                  noteId: null,
                  driveFileId: null,
                  driveFolder: 'Triage/Inbox',
                  filename: f.name || 'shared-file',
                  mimeType: f.type || 'application/octet-stream',
                  sizeBytes: f.size ?? f.buffer.byteLength,
                  driveModifiedTime: null,
                  uploadState: 'pending',
                },
                0
              );
            }

            const combined = [row.title, row.text, row.url].filter(Boolean).join('\n').trim();
            await mutateLocalEntity(
              'capture',
              captureId,
              'upsert',
              {
                channel: 'pwa_share',
                rawText: combined || 'Shared attachment from Android',
                userPrompt: null,
                sourceUrl: row.url || null,
                attachmentIds,
                triageState: 'inbox',
                externalId,
              },
              0
            );
          }

          // Delete share_queue row ONLY after durable Dexie commit above
          await new Promise<void>((done) => {
            const delTx = idb.transaction('share_queue', 'readwrite');
            delTx.objectStore('share_queue').delete(row.id);
            delTx.oncomplete = () => done();
            delTx.onerror = () => done();
          });
          drained += 1;
        }

        idb.close();
        resolve(drained);
      };
    };
  });
}
