import type { EntityType, SyncChangeRecord } from '@triage/shared';

export interface StoredEntity {
  id: string;
  entityType: EntityType;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
  data: Record<string, unknown>;
}

export interface AppliedOpRecord {
  opId: string;
  entityId: string;
  result: 'applied' | 'conflict' | 'rejected';
  seq: number;
  conflictItemId?: string;
}

export interface SyncMetaState {
  lastSeq: number;
  gcWatermark: number;
}

export interface SyncTxContext {
  getAppliedOp(opId: string): Promise<AppliedOpRecord | null>;
  recordAppliedOp(record: AppliedOpRecord): Promise<void>;
  getEntity(entityType: EntityType, entityId: string): Promise<StoredEntity | null>;
  insertEntity(entity: StoredEntity): Promise<void>;
  /**
   * Conditional optimistic update: MUST only update when current version === expectedVersion.
   * Returns true if 1 row was updated, false if version mismatch occurred.
   */
  updateEntityConditional(
    entityType: EntityType,
    entityId: string,
    expectedVersion: number,
    next: StoredEntity
  ): Promise<boolean>;
  nextSeq(): Promise<number>;
  getCurrentSeq(): Promise<number>;
  appendChange(change: SyncChangeRecord): Promise<void>;
}

export interface SyncStore {
  withSyncTx<T>(fn: (tx: SyncTxContext) => Promise<T>): Promise<T>;
  getSyncMeta(): Promise<SyncMetaState>;
  getChanges(
    sinceSeq: number,
    highWaterSeq: number,
    limit: number
  ): Promise<SyncChangeRecord[]>;
  getEntity(entityType: EntityType, entityId: string): Promise<StoredEntity | null>;
  listAllEntities(): Promise<Record<EntityType, StoredEntity[]>>;
  recordDeviceSync?(deviceId: string, lastSeq: number): Promise<void>;
}
