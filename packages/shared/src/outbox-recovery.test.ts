import { describe, expect, it } from 'bun:test';
import { computeSnapshotOverlay, recoverInFlightEntries } from './outbox-recovery.ts';

describe('outbox inFlight crash recovery & snapshot overlay', () => {
  it('resets stuck inFlight=1 ops back to 0 on boot while preserving attempts and opId', () => {
    const { recovered, resetCount } = recoverInFlightEntries([
      {
        opId: '00000000-0000-4000-8000-000000000001',
        entityType: 'item',
        entityId: '00000000-0000-4000-8000-000000000101',
        action: 'upsert',
        baseVersion: 0,
        patch: { title: 'Crashed mid-push' },
        createdAt: '2026-12-29T10:00:00.000Z',
        inFlight: 1,
        attempts: 1,
        lastError: null,
      },
      {
        opId: '00000000-0000-4000-8000-000000000002',
        entityType: 'note',
        entityId: '00000000-0000-4000-8000-000000000102',
        action: 'upsert',
        baseVersion: 2,
        patch: { bodyMd: 'Pending edit' },
        createdAt: '2026-12-29T10:01:00.000Z',
        inFlight: 0,
        attempts: 0,
        lastError: null,
      },
    ]);

    expect(resetCount).toBe(1);
    expect(recovered[0]?.inFlight).toBe(0);
    expect(recovered[0]?.attempts).toBe(1);
    expect(recovered[1]?.inFlight).toBe(0);
  });

  it('defaults version=1 on new creates and refuses to resurrect server-deleted rows on partial edits', () => {
    const createRes = computeSnapshotOverlay(undefined, {
      action: 'upsert',
      baseVersion: 0,
      entityId: '00000000-0000-4000-8000-000000000201',
      patch: { title: 'Offline create' },
      createdAt: '2026-12-29T10:00:00.000Z',
    });
    expect(createRes.kind).toBe('put');
    if (createRes.kind === 'put') {
      expect(createRes.record['version']).toBe(1);
    }

    const resurrectRes = computeSnapshotOverlay(undefined, {
      action: 'upsert',
      baseVersion: 2,
      entityId: '00000000-0000-4000-8000-000000000202',
      patch: { bodyMd: 'Partial edit to deleted note' },
      createdAt: '2026-12-29T10:01:00.000Z',
    });
    expect(resurrectRes.kind).toBe('skip_conflict_notice');
  });
});
