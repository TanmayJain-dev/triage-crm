import { describe, expect, it } from 'bun:test';
import { InMemorySyncStore } from './memory-store.ts';
import { pullChanges, pushOps, resolveConflict } from './engine.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('delta-sync engine (optimistic version + monotonic seq + conflict cards)', () => {
  it('creates an item at version 1 and logs monotonic seq 1', async () => {
    const store = new InMemorySyncStore();
    const opId = id(1);
    const itemId = id(101);

    const res = await pushOps(store, {
      deviceId: 'linux-thorium',
      ops: [
        {
          opId,
          entityType: 'item',
          entityId: itemId,
          action: 'upsert',
          baseVersion: 0,
          patch: {
            bucket: 'academic',
            kind: 'deadline',
            status: 'todo',
            title: 'Discrete Math Unit 3 PDF',
          },
          createdAt: '2026-12-28T16:00:00.000Z',
        },
      ],
    });

    expect(res.results[0]).toMatchObject({
      opId,
      status: 'applied',
      newVersion: 1,
      seq: 1,
    });
    expect(res.highWaterSeq).toBe(1);

    const pulled = await pullChanges(store, 0, 50);
    expect(pulled.changes.length).toBe(1);
    expect(pulled.changes[0]?.seq).toBe(1);
    expect(pulled.changes[0]?.entityId).toBe(itemId);
    expect(pulled.nextCursor).toBe(1);
  });

  it('treats duplicate opId retries as idempotent without advancing seq', async () => {
    const store = new InMemorySyncStore();
    const op = {
      opId: id(2),
      entityType: 'note' as const,
      entityId: id(102),
      action: 'upsert' as const,
      baseVersion: 0,
      patch: { title: 'Unit 3', folder: 'Academics', bodyMd: 'Euler paths' },
      createdAt: '2026-12-28T16:01:00.000Z',
    };

    const first = await pushOps(store, { deviceId: 'phone', ops: [op] });
    const retry = await pushOps(store, { deviceId: 'phone', ops: [op] });

    expect(first.results[0]?.status).toBe('applied');
    expect(retry.results[0]?.status).toBe('duplicate');
    expect(retry.highWaterSeq).toBe(first.highWaterSeq);
  });

  it('creates an Inbox conflict_review item on stale baseVersion instead of overwriting', async () => {
    const store = new InMemorySyncStore();
    const noteId = id(200);

    await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(10),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 0,
          patch: { title: 'BrineLock Plan', folder: 'Projects', bodyMd: 'v1 body' },
          createdAt: '2026-12-28T16:00:00.000Z',
        },
      ],
    });

    // Laptop edits offline -> v2
    await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(11),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 1,
          patch: { bodyMd: 'laptop v2 body' },
          createdAt: '2026-12-28T16:02:00.000Z',
        },
      ],
    });

    // Phone edits based on stale v1 -> MUST conflict and preserve BOTH versions!
    const conflictRes = await pushOps(store, {
      deviceId: 'phone',
      ops: [
        {
          opId: id(12),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 1,
          patch: { bodyMd: 'phone offline edit' },
          createdAt: '2026-12-28T16:03:00.000Z',
        },
      ],
    });

    expect(conflictRes.results[0]?.status).toBe('conflict');
    const conflictId = conflictRes.results[0]?.conflictItemId;
    expect(conflictId).toBeDefined();

    // Server note stays at laptop v2 (never silently overwritten!)
    const serverNote = await store.getEntity('note', noteId);
    expect(serverNote?.version).toBe(2);
    expect(serverNote?.data['bodyMd']).toBe('laptop v2 body');

    // Conflict review item holds BOTH server snapshot and phone patch
    const conflictItem = await store.getEntity('item', conflictId!);
    expect(conflictItem?.data['kind']).toBe('conflict_review');
    const details = conflictItem?.data['conflictDetails'] as Record<string, unknown>;
    expect(details['reason']).toBe('version_mismatch');
    expect((details['localPatch'] as Record<string, unknown>)['bodyMd']).toBe(
      'phone offline edit'
    );
  });

  it('surfaces edit_vs_delete conflict card when editing a soft-deleted row', async () => {
    const store = new InMemorySyncStore();
    const noteId = id(300);

    await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(20),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 0,
          patch: { title: 'Draft', folder: 'General', bodyMd: 'initial' },
          createdAt: '2026-12-28T16:00:00.000Z',
        },
      ],
    });

    await pushOps(store, {
      deviceId: 'phone',
      ops: [
        {
          opId: id(21),
          entityType: 'note',
          entityId: noteId,
          action: 'delete',
          baseVersion: 1,
          patch: {},
          createdAt: '2026-12-28T16:01:00.000Z',
        },
      ],
    });

    const res = await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(22),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 1,
          patch: { bodyMd: 'important laptop addition' },
          createdAt: '2026-12-28T16:02:00.000Z',
        },
      ],
    });

    expect(res.results[0]?.status).toBe('conflict');
    const conflictItem = await store.getEntity('item', res.results[0]!.conflictItemId!);
    const details = conflictItem?.data['conflictDetails'] as Record<string, unknown>;
    expect(details['reason']).toBe('edit_vs_delete');
  });

  it('paginates deterministically within highWater and returns 410 below GC watermark', async () => {
    const store = new InMemorySyncStore();
    for (let i = 1; i <= 5; i++) {
      await pushOps(store, {
        deviceId: 'laptop',
        ops: [
          {
            opId: id(400 + i),
            entityType: 'item',
            entityId: id(500 + i),
            action: 'upsert',
            baseVersion: 0,
            patch: { bucket: 'project', kind: 'task', status: 'todo', title: `Task ${i}` },
            createdAt: '2026-12-28T16:00:00.000Z',
          },
        ],
      });
    }

    const page1 = await pullChanges(store, 0, 2);
    expect(page1.changes.map((c) => c.seq)).toEqual([1, 2]);
    expect(page1.hasMore).toBe(true);
    expect(page1.highWaterSeq).toBe(5);

    const page2 = await pullChanges(store, page1.nextCursor, 10, page1.highWaterSeq);
    expect(page2.changes.map((c) => c.seq)).toEqual([3, 4, 5]);
    expect(page2.hasMore).toBe(false);

    store.setGcWatermark(3);
    await expect(pullChanges(store, 2, 10)).rejects.toThrow('FULL_RESYNC_REQUIRED');
  });

  it('rejects resolving an already-resolved conflict_review card', async () => {
    const store = new InMemorySyncStore();
    const noteId = id(700);
    await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(701),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 0,
          patch: { title: 'Note', folder: 'General', bodyMd: 'v1' },
          createdAt: '2026-12-28T16:00:00.000Z',
        },
      ],
    });
    await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(702),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 1,
          patch: { bodyMd: 'v2' },
          createdAt: '2026-12-28T16:01:00.000Z',
        },
      ],
    });
    const conflictPush = await pushOps(store, {
      deviceId: 'phone',
      ops: [
        {
          opId: id(703),
          entityType: 'note',
          entityId: noteId,
          action: 'upsert',
          baseVersion: 1,
          patch: { bodyMd: 'phone edit' },
          createdAt: '2026-12-28T16:02:00.000Z',
        },
      ],
    });
    const conflictId = conflictPush.results[0]!.conflictItemId!;
    await resolveConflict(store, conflictId, 'keep_both');
    await expect(resolveConflict(store, conflictId, 'keep_both')).rejects.toThrow(
      'CONFLICT_ALREADY_RESOLVED'
    );
  });

  it('rejects javascript: URLs and oversized bodyMd via server-side Zod validation in pushOps', async () => {
    const store = new InMemorySyncStore();

    const jsUrlRes = await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(901),
          entityType: 'project',
          entityId: id(951),
          action: 'upsert',
          baseVersion: 0,
          patch: {
            slug: 'evil-proj',
            name: 'Evil Project',
            domain: 'engineering',
            repoUrl: 'javascript:alert(1)',
            status: 'active',
          },
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ],
    });
    expect(jsUrlRes.results[0]?.status).toBe('rejected');
    expect(jsUrlRes.highWaterSeq).toBe(0);

    const oversizedRes = await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(902),
          entityType: 'item',
          entityId: id(952),
          action: 'upsert',
          baseVersion: 0,
          patch: {
            bucket: 'academic',
            kind: 'task',
            status: 'todo',
            title: 'Too huge',
            bodyMd: 'x'.repeat(100_050),
          },
          createdAt: '2026-12-29T10:01:00.000Z',
        },
      ],
    });
    expect(oversizedRes.results[0]?.status).toBe('rejected');
    expect(oversizedRes.highWaterSeq).toBe(0);

    const spoofConflictRes = await pushOps(store, {
      deviceId: 'laptop',
      ops: [
        {
          opId: id(903),
          entityType: 'item',
          entityId: id(953),
          action: 'upsert',
          baseVersion: 0,
          patch: {
            bucket: 'notice',
            kind: 'conflict_review',
            status: 'inbox',
            title: 'Spoofed conflict',
          },
          createdAt: '2026-12-29T10:02:00.000Z',
        },
      ],
    });
    expect(spoofConflictRes.results[0]?.status).toBe('rejected');
    expect(spoofConflictRes.highWaterSeq).toBe(0);
  });
});
