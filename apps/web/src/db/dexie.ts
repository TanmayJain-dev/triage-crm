import Dexie, { type Table } from 'dexie';
import { newId } from '@triage/shared';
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

export interface DraftRecord {
  key: string;
  content: string;
  updatedAt: string;
}

export interface MetaRecord {
  key: string;
  value: string;
}

class TriageDexie extends Dexie {
  items!: Table<Item, string>;
  projects!: Table<Project, string>;
  notes!: Table<Note, string>;
  captures!: Table<Capture, string>;
  attachments!: Table<Attachment, string>;
  outbox!: Table<OutboxRecord, string>;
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
  }
}

export const db = new TriageDexie();

/**
 * Request persistent storage so Chrome/Android never silently evicts offline outbox.
 */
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
 * Open a strict-durability transaction ONLY on `outbox` and `drafts` (never thrashing HDD on read/cache writes).
 */
async function strictWriteOutbox(record: OutboxRecord): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    await db.outbox.put(record);
  });
  // Also enforce native IDB durability: 'strict' commit barrier when supported
  try {
    const rawDb = db.backendDB();
    if (rawDb) {
      await new Promise<void>((resolve, reject) => {
        const tx = rawDb.transaction(['outbox'], 'readwrite', {
          durability: 'strict',
        } as IDBTransactionOptions);
        tx.objectStore('outbox').put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Fallback already committed via Dexie transaction above
  }
}

export async function saveDraftStrict(key: string, content: string): Promise<void> {
  const record: DraftRecord = { key, content, updatedAt: new Date().toISOString() };
  await db.drafts.put(record);
  try {
    const rawDb = db.backendDB();
    if (rawDb) {
      await new Promise<void>((resolve, reject) => {
        const tx = rawDb.transaction(['drafts'], 'readwrite', {
          durability: 'strict',
        } as IDBTransactionOptions);
        tx.objectStore('drafts').put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Fallback already committed
  }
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

/**
 * Local mutation helper: writes optimistic update to entity table AND appends a
 * durability: 'strict' op to `outbox`.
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
  const existing = await table.get(entityId);

  const nextLocalRecord: Record<string, unknown> =
    action === 'delete'
      ? {
          ...(existing ?? { id: entityId }),
          id: entityId,
          version: baseVersion,
          updatedAt: nowIso,
          deletedAt: nowIso,
        }
      : {
          ...(existing ?? {}),
          ...patch,
          id: entityId,
          version: baseVersion === 0 ? 1 : baseVersion,
          updatedAt: nowIso,
          deletedAt: null,
        };

  await table.put(nextLocalRecord);

  const op: OutboxRecord = {
    opId: newId(),
    entityType,
    entityId,
    action,
    baseVersion,
    patch,
    createdAt: nowIso,
    inFlight: 0,
    attempts: 0,
    lastError: null,
  };

  await strictWriteOutbox(op);
  return op;
}

/**
 * Freeze pending outbox ops before pushing so concurrent user edits create new ops
 * instead of mutating in-flight records.
 */
export async function freezePendingOutbox(limit = 50): Promise<OutboxRecord[]> {
  const pending = await db.outbox.orderBy('createdAt').limit(limit).toArray();
  const batch: OutboxRecord[] = [];
  for (const op of pending) {
    const frozen: OutboxRecord = { ...op, inFlight: 1, attempts: op.attempts + 1 };
    await db.outbox.put(frozen);
    batch.push(frozen);
  }
  return batch;
}

/**
 * Unfreeze ops on network failure or 401 — NEVER wipes outbox!
 */
export async function unfreezeOutbox(opIds: string[], errorMessage: string): Promise<void> {
  for (const opId of opIds) {
    const existing = await db.outbox.get(opId);
    if (existing) {
      await db.outbox.put({ ...existing, inFlight: 0, lastError: errorMessage });
    }
  }
}

/**
 * Process server push results: remove applied/duplicate/conflict ops from outbox
 * and bump local entity version for applied ops.
 */
export async function applyPushResults(response: SyncPushResponse): Promise<void> {
  for (const res of response.results) {
    const op = await db.outbox.get(res.opId);
    if (!op) continue;

    if (res.status === 'applied' && res.newVersion !== undefined) {
      const table = tableForEntity(op.entityType);
      const local = await table.get(op.entityId);
      if (local) {
        await table.put({ ...local, version: res.newVersion });
      }
      await db.outbox.delete(res.opId);
    } else if (res.status === 'duplicate' || res.status === 'conflict' || res.status === 'rejected') {
      await db.outbox.delete(res.opId);
    }
  }
}

/**
 * Apply delta-pull changes while overlaying any remaining unsent outbox ops
 * so local unsynced edits are NEVER silently overwritten.
 */
export async function applyDeltaChangesWithOverlay(changes: SyncChangeRecord[]): Promise<void> {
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

    // Overlay any unsent local outbox patches on top of the incoming server row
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

/**
 * Replace local entity cache from a fresh snapshot (e.g. after 410 Gone) while
 * preserving and re-overlaying every pending outbox op.
 */
export async function hydrateFromSnapshot(
  entities: Record<EntityType, Record<string, unknown>[]>,
  highWaterSeq: number
): Promise<void> {
  await db.transaction(
    'rw',
    [db.items, db.projects, db.notes, db.captures, db.attachments, db.meta],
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
    }
  );

  // Re-apply pending local outbox edits on top of the snapshot
  const pendingOps = await db.outbox.orderBy('createdAt').toArray();
  for (const op of pendingOps) {
    const table = tableForEntity(op.entityType);
    const current = await table.get(op.entityId);
    if (op.action === 'delete') {
      if (current) await table.put({ ...current, deletedAt: op.createdAt });
    } else {
      await table.put({ ...(current ?? {}), ...op.patch, id: op.entityId, deletedAt: null });
    }
  }
}

/**
 * Drain items persisted by Service Worker `POST /share-target` into `captures` + `outbox`.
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
        const rows = (getAll.result ?? []) as Array<{
          id: string;
          title?: string;
          text?: string;
          url?: string;
          receivedAt?: string;
        }>;
        if (rows.length === 0) {
          idb.close();
          resolve(0);
          return;
        }

        for (const row of rows) {
          const combined = [row.title, row.text, row.url].filter(Boolean).join('\n').trim();
          const captureId = newId();
          await mutateLocalEntity(
            'capture',
            captureId,
            'upsert',
            {
              channel: 'pwa_share',
              rawText: combined || 'Shared attachment from Android',
              userPrompt: null,
              sourceUrl: row.url || null,
              attachmentIds: [],
              triageState: 'inbox',
              externalId: `share:${row.id}`,
            },
            0
          );
        }

        const delTx = idb.transaction('share_queue', 'readwrite');
        const store = delTx.objectStore('share_queue');
        for (const row of rows) {
          store.delete(row.id);
        }
        delTx.oncomplete = () => {
          idb.close();
          resolve(rows.length);
        };
        delTx.onerror = () => {
          idb.close();
          resolve(rows.length);
        };
      };
    };
  });
}
