import type { SyncOp } from '@triage/shared';

export interface MinimalOutboxEntry extends SyncOp {
  inFlight: 0 | 1;
  attempts: number;
  lastError: string | null;
}

/**
 * Pure boot-recovery transform: resets any op left `inFlight: 1` by a sudden browser/tab crash
 * back to `inFlight: 0` so it will safely retry (idempotent via server `applied_ops.op_id`).
 */
export function recoverInFlightEntries<T extends MinimalOutboxEntry>(ops: T[]): {
  recovered: T[];
  resetCount: number;
} {
  let resetCount = 0;
  const recovered = ops.map((op) => {
    if (op.inFlight === 1) {
      resetCount += 1;
      return { ...op, inFlight: 0 as const };
    }
    return op;
  });
  return { recovered, resetCount };
}

/**
 * Pure snapshot overlay decision for pending outbox ops during `hydrateFromSnapshot`:
 * - Never resurrects a server-deleted row from a partial local update (`baseVersion > 0` when `!current`).
 * - Defaults version cleanly when creating a new local record (`baseVersion === 0`).
 */
export function computeSnapshotOverlay(
  current: Record<string, unknown> | undefined,
  op: Pick<SyncOp, 'action' | 'baseVersion' | 'entityId' | 'patch' | 'createdAt'>
):
  | { kind: 'put'; record: Record<string, unknown> }
  | { kind: 'skip_conflict_notice' }
  | { kind: 'noop' } {
  if (op.action === 'delete') {
    if (!current) return { kind: 'noop' };
    return {
      kind: 'put',
      record: { ...current, deletedAt: op.createdAt },
    };
  }

  // Upsert: if baseVersion > 0 and server snapshot no longer has this row (or it's soft-deleted),
  // do NOT silently resurrect a partial patch as a broken row!
  if (op.baseVersion > 0 && (!current || current['deletedAt'] != null)) {
    return { kind: 'skip_conflict_notice' };
  }

  const version = current
    ? Number(current['version'] ?? op.baseVersion) || 1
    : op.baseVersion === 0
      ? 1
      : op.baseVersion;

  return {
    kind: 'put',
    record: {
      ...(current ?? {}),
      ...op.patch,
      id: op.entityId,
      version,
      updatedAt: op.createdAt,
      deletedAt: null,
    },
  };
}
