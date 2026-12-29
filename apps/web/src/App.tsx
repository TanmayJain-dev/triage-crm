import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newId } from '@triage/shared';
import type { Bucket, Item, ItemKind, Note, Project, ProposalPlan } from '@triage/shared';
import {
  applyDeltaChangesWithOverlay,
  applyPushResults,
  db,
  drainPwaShareQueue,
  freezePendingOutbox,
  getDeviceId,
  getLastSeq,
  getUnsyncedCount,
  hydrateFromSnapshot,
  mutateLocalEntity,
  requestPersistentStorage,
  setLastSeq,
  unfreezeOutbox,
} from './db/dexie.ts';
import {
  apiGetSnapshot,
  apiPullChanges,
  apiPushOps,
  apiResolveConflict,
  apiUndoProposal,
  checkApiHealthAndAuth,
} from './lib/api.ts';
import type { AuthStatus } from './lib/api.ts';
import { clearSampleData, loadSampleData, seedDemoDataIfEmpty } from './lib/seed.ts';
import { Sidebar } from './components/Sidebar.tsx';
import type { NavView } from './components/Sidebar.tsx';
import { Header } from './components/Header.tsx';
import { TimelineView } from './components/TimelineView.tsx';
import { AttentionView } from './components/AttentionView.tsx';
import { NotesPdfView } from './components/NotesPdfView.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { InspectorPane } from './components/InspectorPane.tsx';
import { AiConsoleModal } from './components/AiConsoleModal.tsx';
import { CaptureSheet } from './components/CaptureSheet.tsx';
import { MobileAgenda } from './components/MobileAgenda.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { SettingsDrawer } from './components/SettingsDrawer.tsx';

export function App() {
  const [theme, setTheme] = useState<'obsidian' | 'paper'>('obsidian');
  const [view, setView] = useState<NavView>('timeline');
  const [bucketFilter, setBucketFilter] = useState<'all' | Bucket>('all');
  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastSeq, setLastSeqState] = useState<number>(0);
  const [unsyncedCount, setUnsyncedCount] = useState<number>(0);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean>(false);

  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    mode: 'checking',
    authenticated: false,
    registrationOpen: false,
  });
  const [offlineOverride, setOfflineOverride] = useState<boolean>(false);
  const syncInFlightRef = useRef<boolean>(false);

  const [aiModalOpen, setAiModalOpen] = useState<boolean>(false);
  const [aiInitialText, setAiInitialText] = useState<string>('');
  const [captureOpen, setCaptureOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [undoToast, setUndoToast] = useState<{
    message: string;
    proposalId: string | null;
    createdItemIds: string[];
    createdNoteIds: string[];
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const reloadLocalState = useCallback(async () => {
    const [allItems, allNotes, allProjects, seq, pending] = await Promise.all([
      db.items.toArray(),
      db.notes.toArray(),
      db.projects.toArray(),
      getLastSeq(),
      getUnsyncedCount(),
    ]);
    const activeItems = allItems.filter((i) => !i.deletedAt);
    setItems(activeItems);
    setNotes(allNotes.filter((n) => !n.deletedAt));
    setProjects(allProjects.filter((p) => !p.deletedAt));
    setLastSeqState(seq);
    setUnsyncedCount(pending);
    setSelectedId((prev) =>
      prev && activeItems.some((i) => i.id === prev) ? prev : activeItems[0]?.id ?? null
    );
  }, []);

  const syncWithServer = useCallback(async () => {
    if (
      syncInFlightRef.current ||
      authStatus.mode !== 'live' ||
      !authStatus.authenticated ||
      !navigator.onLine
    ) {
      return;
    }
    syncInFlightRef.current = true;
    setIsSyncing(true);
    try {
      const deviceId = await getDeviceId();
      const batch = await freezePendingOutbox(50);

      if (batch.length > 0) {
        const pushRes = await apiPushOps(
          deviceId,
          batch.map(({ inFlight: _i, attempts: _a, lastError: _e, ...op }) => op)
        );
        if (pushRes.status === 401) {
          // NEVER wipe outbox on 401 — unfreeze and prompt re-auth
          await unfreezeOutbox(
            batch.map((b) => b.opId),
            'Session expired'
          );
          setAuthStatus((prev) => ({ ...prev, authenticated: false }));
          return;
        }
        if (pushRes.data) {
          const applied = await applyPushResults(pushRes.data);
          if (applied.needsResync) {
            const snap = await apiGetSnapshot();
            if (snap) await hydrateFromSnapshot(snap.entities, snap.highWaterSeq);
          }
        } else {
          await unfreezeOutbox(
            batch.map((b) => b.opId),
            `HTTP ${pushRes.status}`
          );
        }
      }

      // First-run live client (cursor === 0) pulls full snapshot instead of skipping history
      let cursor = await getLastSeq();
      if (cursor === 0) {
        const snap = await apiGetSnapshot();
        if (snap) {
          await hydrateFromSnapshot(snap.entities, snap.highWaterSeq);
          await reloadLocalState();
          return;
        }
      }

      // Paginated delta pull bounded by highWater
      let highWater: number | undefined;
      for (let page = 0; page < 10; page++) {
        const pullRes = await apiPullChanges(cursor, 100, highWater);
        if (pullRes.status === 401) {
          setAuthStatus((prev) => ({ ...prev, authenticated: false }));
          return;
        }
        if (pullRes.status === 410) {
          // Cursor lagged GC watermark -> hydrate full snapshot while preserving local outbox
          const snap = await apiGetSnapshot();
          if (snap) {
            await hydrateFromSnapshot(snap.entities, snap.highWaterSeq);
          }
          break;
        }
        if (!pullRes.data) break;
        if (pullRes.data.changes.length > 0) {
          await applyDeltaChangesWithOverlay(pullRes.data.changes);
        }
        cursor = pullRes.data.nextCursor;
        highWater = pullRes.data.highWaterSeq;
        await setLastSeq(cursor);
        if (!pullRes.data.hasMore) break;
      }

      await reloadLocalState();
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [authStatus.mode, authStatus.authenticated, reloadLocalState]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const persisted = await requestPersistentStorage();
      if (active) setStoragePersisted(persisted);

      const status = await checkApiHealthAndAuth();
      if (active) setAuthStatus(status);

      // CRITICAL FIX: ONLY seed sample demo data when intentionally unconfigured (`mode === 'demo'`).
      // Never write fake lastSeq or seed demo data over a live or temporarily offline backend!
      if (status.mode === 'demo') {
        await seedDemoDataIfEmpty();
      }
      await drainPwaShareQueue();
      await reloadLocalState();
    })();
    return () => {
      active = false;
    };
  }, [reloadLocalState]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncWithServer();
    };
    const handleOffline = () => setIsOnline(false);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void drainPwaShareQueue().then(() => reloadLocalState());
        void syncWithServer();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAiModalOpen(true);
      } else if (e.key === 'Escape') {
        setAiModalOpen(false);
        setCaptureOpen(false);
        setSettingsOpen(false);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [syncWithServer, reloadLocalState]);

  // CRUD actions wired through Dexie strict outbox
  const handleCreateItem = async (input: {
    title: string;
    bodyMd: string;
    bucket: Bucket;
    kind: Exclude<ItemKind, 'conflict_review'>;
    dueAt: string | null;
    isMilestone: boolean;
  }) => {
    const id = newId();
    const nowIso = new Date().toISOString();
    await mutateLocalEntity(
      'item',
      id,
      'upsert',
      {
        bucket: input.bucket,
        kind: input.kind,
        status: 'inbox',
        title: input.title,
        bodyMd: input.bodyMd,
        projectId: null,
        subjectCode: null,
        priority: 2,
        startAt: nowIso,
        dueAt: input.dueAt,
        isMilestone: input.isMilestone,
        tags: [],
        sourceRef: null,
        conflictDetails: null,
      },
      0
    );
    await reloadLocalState();
    setSelectedId(id);
    void syncWithServer();
  };

  const handleUpdateItem = async (item: Item, patch: Partial<Item>) => {
    await mutateLocalEntity('item', item.id, 'upsert', patch as Record<string, unknown>, item.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleDeleteItem = async (item: Item) => {
    await mutateLocalEntity('item', item.id, 'delete', {}, item.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleShiftDueDate = async (item: Item, deltaDays: number) => {
    const baseMs = item.dueAt ? new Date(item.dueAt).getTime() : Date.now();
    const nextDue = new Date(baseMs + deltaDays * 86_400_000).toISOString();
    const nextStart = item.startAt
      ? new Date(new Date(item.startAt).getTime() + deltaDays * 86_400_000).toISOString()
      : null;
    await handleUpdateItem(item, { dueAt: nextDue, startAt: nextStart });
  };

  const handleResolveConflict = async (
    conflictItem: Item,
    resolution: 'keep_server' | 'apply_mine' | 'keep_both'
  ) => {
    // CRITICAL FIX: Single authoritative resolution!
    // In live mode, let the server resolve and pull canonical state (never double-resolve locally).
    if (authStatus.mode === 'live' && authStatus.authenticated) {
      const ok = await apiResolveConflict(conflictItem.id, resolution);
      if (!ok) {
        return;
      }
      await syncWithServer();
      return;
    }

    const details = conflictItem.conflictDetails;
    if (details && resolution === 'apply_mine' && details.entityType === 'note') {
      const targetNote = await db.notes.get(details.entityId);
      if (targetNote) {
        await mutateLocalEntity('note', targetNote.id, 'upsert', details.localPatch, targetNote.version);
      }
    } else if (details && resolution === 'keep_both' && details.entityType === 'note') {
      const targetNote = await db.notes.get(details.entityId);
      const copyId = newId();
      await mutateLocalEntity(
        'note',
        copyId,
        'upsert',
        {
          title: `${targetNote?.title ?? 'Conflict'} (local copy)`,
          folder: targetNote?.folder ?? 'General',
          bodyMd: String(details.localPatch['bodyMd'] ?? ''),
          linkedItemId: null,
          linkedProjectId: targetNote?.linkedProjectId ?? null,
          triageHash: null,
        },
        0
      );
    }

    await mutateLocalEntity('item', conflictItem.id, 'upsert', { status: 'done' }, conflictItem.version);
    await reloadLocalState();
  };

  const handleSimulateConflict = async () => {
    const targetNote = notes[0];
    const conflictId = newId();
    await mutateLocalEntity(
      'item',
      conflictId,
      'upsert',
      {
        bucket: 'notice',
        kind: 'conflict_review',
        status: 'inbox',
        title: `Conflict: ${targetNote?.title ?? 'Discrete Math note'} (version mismatch)`,
        bodyMd: 'Simulated offline conflict between Linux laptop and Android phone.',
        projectId: null,
        subjectCode: null,
        priority: 3,
        startAt: new Date().toISOString(),
        dueAt: null,
        isMilestone: false,
        tags: ['sync-conflict'],
        sourceRef: { simulated: true },
        conflictDetails: {
          entityType: 'note',
          entityId: targetNote?.id ?? newId(),
          reason: 'version_mismatch',
          serverVersion: (targetNote?.version ?? 1) + 1,
          serverSnapshot: {
            title: targetNote?.title ?? 'Discrete Math note',
            bodyMd: targetNote?.bodyMd ?? 'Server version body',
          },
          localPatch: {
            bodyMd: `${targetNote?.bodyMd ?? ''}\n\n[Phone offline edit]: Added Unit 3 planar graph theorem checklist.`,
          },
          baseVersion: targetNote?.version ?? 1,
        },
      },
      0
    );
    await reloadLocalState();
    setView('attention');
  };

  const handleSaveNote = async (note: Note, patch: Partial<Note>) => {
    await mutateLocalEntity('note', note.id, 'upsert', patch as Record<string, unknown>, note.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleCreateNote = async (title: string, folder: string) => {
    const id = newId();
    await mutateLocalEntity(
      'note',
      id,
      'upsert',
      {
        title,
        folder,
        bodyMd: '',
        linkedItemId: null,
        linkedProjectId: null,
        triageHash: null,
      },
      0
    );
    await reloadLocalState();
    void syncWithServer();
  };

  const handleCommitAiPlan = async (plan: ProposalPlan, proposalId: string | null) => {
    // CRITICAL FIX: Live server execution ALREADY committed canonical entities — pull delta only!
    if (proposalId && authStatus.mode === 'live') {
      await syncWithServer();
      setUndoToast({
        message: `${plan.operations.length} operations executed on server`,
        proposalId,
        createdItemIds: [],
        createdNoteIds: [],
      });
      return;
    }

    const createdItemIds: string[] = [];
    const createdNoteIds: string[] = [];

    for (const op of plan.operations) {
      if (op.tool === 'create_item') {
        const id = newId();
        createdItemIds.push(id);
        await mutateLocalEntity(
          'item',
          id,
          'upsert',
          {
            bucket: op.bucket,
            kind: op.kind,
            status: 'todo',
            title: op.title,
            bodyMd: op.bodyMd,
            projectId: op.projectId ?? null,
            subjectCode: op.subjectCode ?? null,
            priority: op.priority,
            startAt: op.startAt ?? new Date().toISOString(),
            dueAt: op.dueAt ?? null,
            isMilestone: op.isMilestone,
            tags: op.tags,
            sourceRef: { aiProposed: true },
            conflictDetails: null,
          },
          0
        );
      } else if (op.tool === 'queue_gcal_event') {
        const id = newId();
        createdItemIds.push(id);
        await mutateLocalEntity(
          'item',
          id,
          'upsert',
          {
            bucket: 'academic',
            kind: 'milestone',
            status: 'todo',
            title: op.title,
            bodyMd: op.description,
            projectId: null,
            subjectCode: null,
            priority: 3,
            startAt: op.startAt,
            dueAt: op.endAt,
            isMilestone: true,
            tags: ['gcal-queued'],
            sourceRef: { aiProposed: true, queuedGcal: true },
            conflictDetails: null,
          },
          0
        );
      } else if (op.tool === 'create_note') {
        const id = newId();
        createdNoteIds.push(id);
        await mutateLocalEntity(
          'note',
          id,
          'upsert',
          {
            title: op.title,
            folder: op.folder,
            bodyMd: op.bodyMd,
            linkedItemId: createdItemIds[0] ?? null,
            linkedProjectId: op.linkedProjectId ?? null,
            triageHash: null,
          },
          0
        );
      }
    }

    await reloadLocalState();
    if (createdItemIds[0]) setSelectedId(createdItemIds[0]);
    setUndoToast({
      message: `${plan.operations.length} operations committed to strict outbox`,
      proposalId,
      createdItemIds,
      createdNoteIds,
    });
    void syncWithServer();
  };

  const handleUndoAiPlan = async () => {
    if (!undoToast) return;
    if (undoToast.proposalId && authStatus.mode === 'live') {
      const ok = await apiUndoProposal(undoToast.proposalId);
      if (ok) {
        setUndoToast(null);
        await syncWithServer();
      }
      return;
    }
    for (const id of undoToast.createdItemIds) {
      const existing = await db.items.get(id);
      if (existing) await mutateLocalEntity('item', id, 'delete', {}, existing.version);
    }
    for (const id of undoToast.createdNoteIds) {
      const existing = await db.notes.get(id);
      if (existing) await mutateLocalEntity('note', id, 'delete', {}, existing.version);
    }
    setUndoToast(null);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleExportObsidianJson = () => {
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), notes }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'triage-obsidian-export.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const filteredItems = useMemo(() => {
    if (bucketFilter === 'all') return items;
    return items.filter((i) => i.bucket === bucketFilter);
  }, [items, bucketFilter]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? items[0] ?? null,
    [items, selectedId]
  );

  const attentionCount = useMemo(
    () =>
      items.filter(
        (i) => (i.kind === 'conflict_review' || i.status === 'inbox') && i.status !== 'done'
      ).length,
    [items]
  );

  const bucketCounts = useMemo(
    () => ({
      all: items.length,
      academic: items.filter((i) => i.bucket === 'academic').length,
      project: items.filter((i) => i.bucket === 'project').length,
      career: items.filter((i) => i.bucket === 'career').length,
      notice: items.filter((i) => i.bucket === 'notice').length,
    }),
    [items]
  );

  const effectiveMode: 'live' | 'demo' | 'offline' =
    authStatus.mode === 'checking' ? 'offline' : authStatus.mode;

  if (authStatus.mode === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
        Connecting to Triage...
      </div>
    );
  }

  if (authStatus.mode === 'live' && !authStatus.authenticated && !offlineOverride) {
    return (
      <AuthGate
        registrationOpen={authStatus.registrationOpen}
        passwordLoginEnabled={Boolean(authStatus.passwordLoginEnabled)}
        unsyncedCount={unsyncedCount}
        onAuthenticated={() => {
          setAuthStatus((prev) => ({ ...prev, authenticated: true }));
          void syncWithServer();
        }}
        onContinueOffline={() => setOfflineOverride(true)}
      />
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden flex flex-col">
      {/* Ambient Orbital Rim SVG Arcs behind static glass planes */}
      <svg
        className="pointer-events-none fixed inset-0 w-full h-full z-0"
        preserveAspectRatio="none"
        viewBox="0 0 1440 900"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-80 740 C240 500, 420 820, 820 600 C1120 420, 1220 100, 1500 -40"
          stroke="var(--t-arc)"
          strokeWidth="1.25"
          strokeOpacity="0.6"
        />
        <path
          d="M960 -60 C1170 150, 1260 520, 1060 940"
          stroke="var(--t-arc)"
          strokeWidth="1.25"
        />
        <circle cx="1310" cy="410" r="245" stroke="var(--t-arc)" strokeWidth="1" strokeOpacity="0.35" />
        <circle cx="210" cy="130" r="190" stroke="var(--t-arc)" strokeWidth="1" strokeOpacity="0.2" />
      </svg>

      {/* Dedicated 390px Mobile Agenda */}
      <div className="relative z-10 flex md:hidden h-full w-full">
        <MobileAgenda
          items={filteredItems}
          view={view}
          unsyncedCount={unsyncedCount}
          onChangeView={setView}
          onToggleDone={(item) =>
            void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
          }
          onSelectItem={(id) => {
            setSelectedId(id);
            setView('attention');
          }}
          onOpenCapture={() => setCaptureOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </div>

      {/* Desktop 3-Pane Champagne Gold Obsidian Glass Shell */}
      <div className="relative z-10 hidden md:flex h-full w-full">
        <Sidebar
          view={view}
          bucketFilter={bucketFilter}
          theme={theme}
          mode={effectiveMode}
          lastSeq={lastSeq}
          unsyncedCount={unsyncedCount}
          attentionCount={attentionCount}
          projectCount={projects.length}
          bucketCounts={bucketCounts}
          onChangeView={setView}
          onFilterBucket={setBucketFilter}
          onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
          onOpenSearch={() => {
            setAiInitialText('');
            setAiModalOpen(true);
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="flex-1 min-w-0 glass-main flex flex-col relative">
          <Header
            view={view}
            itemCount={filteredItems.length}
            attentionCount={attentionCount}
            unsyncedCount={unsyncedCount}
            isOnline={isOnline}
            isSyncing={isSyncing}
            onSyncNow={() => void syncWithServer()}
            onOpenCapture={() => setCaptureOpen(true)}
            onOpenAiConsole={() => {
              setAiInitialText(selectedItem?.bodyMd ?? '');
              setAiModalOpen(true);
            }}
            onGoAttention={() => setView('attention')}
          />

          <div className="flex-1 overflow-y-auto subtle-scroll pb-24">
            {view === 'timeline' && (
              <TimelineView
                items={filteredItems}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onShiftDueDate={(item, delta) => void handleShiftDueDate(item, delta)}
                onLoadSampleData={
                  authStatus.mode === 'demo' && items.length === 0
                    ? () => {
                        void loadSampleData().then(() => reloadLocalState());
                      }
                    : undefined
                }
              />
            )}
            {view === 'attention' && (
              <AttentionView
                items={filteredItems}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onToggleDone={(item) =>
                  void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                }
                onResolveConflict={(conflict, res) => void handleResolveConflict(conflict, res)}
                onSimulateConflict={() => void handleSimulateConflict()}
              />
            )}
            {view === 'notes' && (
              <NotesPdfView
                notes={notes}
                onSaveNote={(note, patch) => void handleSaveNote(note, patch)}
                onCreateNote={(title, folder) => void handleCreateNote(title, folder)}
                onExportJson={handleExportObsidianJson}
              />
            )}
            {view === 'projects' && <ProjectsView projects={projects} />}
          </div>

          {/* Floating Bottom Prompt Bar (Amie-inspired) */}
          <div className="absolute bottom-5 left-0 right-0 flex justify-center px-6 pointer-events-none">
            <div className="pointer-events-auto w-full max-w-[520px] glass-float rounded-[12px] p-1.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAiInitialText('');
                  setAiModalOpen(true);
                }}
                className="flex-1 h-8 px-3 text-left text-[13px] truncate cursor-pointer"
                style={{ color: 'var(--t-ink-2)' }}
              >
                Drop notice text or ask Triage to propose a plan
              </button>
              <span className="keycap hidden sm:inline-flex">Ctrl K</span>
              <button
                type="button"
                onClick={() => {
                  setAiInitialText('');
                  setAiModalOpen(true);
                }}
                className="h-8 px-3.5 rounded-[8px] text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--t-accent)',
                  color: 'var(--t-accent-ink)',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28)',
                }}
              >
                Propose
              </button>
            </div>
          </div>

          {/* Undo Toast */}
          {undoToast && (
            <div className="absolute top-16 right-6 z-40 glass-float px-4 py-2.5 rounded-[10px] flex items-center gap-4 text-xs">
              <span>{undoToast.message}</span>
              <button
                type="button"
                onClick={() => void handleUndoAiPlan()}
                className="font-medium underline underline-offset-2 cursor-pointer"
                style={{ color: 'var(--t-accent-text)' }}
              >
                Undo
              </button>
            </div>
          )}
        </main>

        <InspectorPane
          item={selectedItem}
          onUpdateItem={(item, patch) => void handleUpdateItem(item, patch)}
          onDeleteItem={(item) => void handleDeleteItem(item)}
          onReviewWithAi={(item) => {
            setAiInitialText(`${item.title}\n\n${item.bodyMd}`);
            setAiModalOpen(true);
          }}
          onOpenNotes={() => setView('notes')}
        />
      </div>

      {/* Modals & Drawers */}
      <AiConsoleModal
        open={aiModalOpen}
        mode={effectiveMode}
        initialText={aiInitialText}
        onClose={() => setAiModalOpen(false)}
        onCommitLocalPlan={handleCommitAiPlan}
      />

      <CaptureSheet
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onCreateItem={(input) => void handleCreateItem(input)}
      />

      <SettingsDrawer
        open={settingsOpen}
        theme={theme}
        mode={effectiveMode}
        lastSeq={lastSeq}
        unsyncedCount={unsyncedCount}
        storagePersisted={storagePersisted}
        onClose={() => setSettingsOpen(false)}
        onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
        onLoadSampleData={async () => {
          await loadSampleData();
          await reloadLocalState();
        }}
        onClearSampleData={async () => {
          await clearSampleData();
          await reloadLocalState();
        }}
        onExportObsidianJson={handleExportObsidianJson}
      />
    </div>
  );
}
