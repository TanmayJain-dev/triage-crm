import { ENTITY_TYPES } from '@triage/shared';
import type { EntityType, SyncChangeRecord } from '@triage/shared';
import type {
  AppliedOpRecord,
  StoredEntity,
  SyncMetaState,
  SyncStore,
  SyncTxContext,
} from './store.ts';

function cloneObj<T>(val: T): T {
  return structuredClone(val);
}

/**
 * Deterministic in-memory SyncStore for unit testing and local smoke verification.
 */
export class InMemorySyncStore implements SyncStore {
  private lastSeq = 0;
  private gcWatermark = 0;
  private appliedOps = new Map<string, AppliedOpRecord>();
  private changes: SyncChangeRecord[] = [];
  private entities = new Map<EntityType, Map<string, StoredEntity>>();

  constructor() {
    for (const type of ENTITY_TYPES) {
      this.entities.set(type, new Map());
    }
  }

  setGcWatermark(seq: number): void {
    this.gcWatermark = seq;
  }

  async getSyncMeta(): Promise<SyncMetaState> {
    return { lastSeq: this.lastSeq, gcWatermark: this.gcWatermark };
  }

  async getEntity(entityType: EntityType, entityId: string): Promise<StoredEntity | null> {
    const row = this.entities.get(entityType)?.get(entityId);
    return row ? cloneObj(row) : null;
  }

  async listAllEntities(): Promise<Record<EntityType, StoredEntity[]>> {
    const out = {} as Record<EntityType, StoredEntity[]>;
    for (const type of ENTITY_TYPES) {
      const map = this.entities.get(type);
      out[type] = map ? Array.from(map.values()).map((r) => cloneObj(r)) : [];
    }
    return out;
  }

  async getChanges(
    sinceSeq: number,
    highWaterSeq: number,
    limit: number
  ): Promise<SyncChangeRecord[]> {
    return this.changes
      .filter((c) => c.seq > sinceSeq && c.seq <= highWaterSeq)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map((c) => cloneObj(c));
  }

  async withSyncTx<T>(fn: (tx: SyncTxContext) => Promise<T>): Promise<T> {
    const tx: SyncTxContext = {
      getAppliedOp: async (opId) => {
        const found = this.appliedOps.get(opId);
        return found ? cloneObj(found) : null;
      },
      recordAppliedOp: async (record) => {
        this.appliedOps.set(record.opId, cloneObj(record));
      },
      getEntity: async (entityType, entityId) => {
        return this.getEntity(entityType, entityId);
      },
      insertEntity: async (entity) => {
        const bucket = this.entities.get(entity.entityType);
        if (!bucket) throw new Error(`Unknown entity type: ${entity.entityType}`);
        if (bucket.has(entity.id)) {
          throw new Error(`Entity already exists: ${entity.entityType}/${entity.id}`);
        }
        bucket.set(entity.id, cloneObj(entity));
      },
      updateEntityConditional: async (entityType, entityId, expectedVersion, next) => {
        const bucket = this.entities.get(entityType);
        if (!bucket) return false;
        const current = bucket.get(entityId);
        if (!current || current.version !== expectedVersion) {
          return false;
        }
        bucket.set(entityId, cloneObj(next));
        return true;
      },
      nextSeq: async () => {
        this.lastSeq += 1;
        return this.lastSeq;
      },
      getCurrentSeq: async () => this.lastSeq,
      appendChange: async (change) => {
        this.changes.push(cloneObj(change));
      },
    };
    return fn(tx);
  }
}
