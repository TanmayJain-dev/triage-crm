import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CANVAS_FOLDER, isCanvasNote, newId, serializeCanvasSnapshot } from '@triage/shared';
import type { Bucket, Capture, Item, ItemKind, ItemStatus, Note, Project, ProposalPlan } from '@triage/shared';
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
import { SEED_PROJECTS, clearSampleData, seedDemoDataIfEmpty } from './lib/seed.ts';
import { Sidebar } from './components/Sidebar.tsx';
import type { NavView } from './components/Sidebar.tsx';
import { Header } from './components/Header.tsx';
import { TodayView } from './components/TodayView.tsx';
import { RoadmapView } from './components/RoadmapView.tsx';
import { AttentionView } from './components/AttentionView.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { InspectorPane } from './components/InspectorPane.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { CaptureSheet } from './components/CaptureSheet.tsx';
import { MobileAgenda } from './components/MobileAgenda.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { SettingsDrawer } from './components/SettingsDrawer.tsx';

// Code-split heavy tabs & modals so initial bundle stays lean on i3-3217U
const CanvasStudio = lazy(() => import('./components/CanvasStudio.tsx'));
const NotesPdfView = lazy(() =>
  import('./components/NotesPdfView.tsx').then((m) => ({ default: m.NotesPdfView }))
);
const AiConsoleModal = lazy(() => import('./components/AiConsoleModal.tsx'));

export function App() {
  const [theme, setTheme] = useState<'obsidian' | 'paper'>('obsidian');
  const [view, setView] = useState<NavView>('today');
  const [bucketFilter, setBucketFilter] = useState<'all' | Bucket>('all');
  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [lastSeq, setLastSeqState] = useState<number>(0);
  const [unsyncedCount, setUnsyncedCount] = useState<number>(0);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean>(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    mode: 'checking',
    authenticated: false,
    registrationOpen: false,
  });
  const [offlineOverride, setOfflineOverride] = useState<boolean>(false);
  const syncInFlightRef = useRef<boolean>(false);

  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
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
    const [allItems, allNotes, allProjects, allCaptures, seq, pending] = await Promise.all([
      db.items.toArray(),
      db.notes.toArray(),
      db.projects.toArray(),
      db.captures.toArray(),
      getLastSeq(),
      getUnsyncedCount(),
    ]);
    const activeItems = allItems.filter((i) => !i.deletedAt);
    setItems(activeItems);
    setNotes(allNotes.filter((n) => !n.deletedAt));
    setProjects(allProjects.filter((p) => !p.deletedAt));
    setCaptures(allCaptures.filter((c) => !c.deletedAt));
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

      let cursor = await getLastSeq();
      if (cursor === 0) {
        const snap = await apiGetSnapshot();
        if (snap) {
          await hydrateFromSnapshot(snap.entities, snap.highWaterSeq);
          await reloadLocalState();
          return;
        }
      }

      let highWater: number | undefined;
      for (let page = 0; page < 10; page++) {
        const pullRes = await apiPullChanges(cursor, 100, highWater);
        if (pullRes.status === 401) {
          setAuthStatus((prev) => ({ ...prev, authenticated: false }));
          return;
        }
        if (pullRes.status === 410) {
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
    if (authStatus.mode === 'live' && authStatus.authenticated) {
      void syncWithServer();
    }
  }, [authStatus.mode, authStatus.authenticated, syncWithServer]);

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
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setAiModalOpen(false);
        setCaptureOpen(false);
        setSettingsOpen(false);
        setInspectorOpen(false);
      } else if (!inInput && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'i') {
        setInspectorOpen((o) => !o);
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

  // ---------- Item CRUD ----------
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
        status: 'todo',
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

  const handleQuickAddToday = async (title: string) => {
    const todayDue = `${new Date().toISOString().slice(0, 10)}T23:59:00+05:30`;
    await handleCreateItem({
      title,
      bodyMd: '',
      bucket: bucketFilter === 'all' ? 'academic' : bucketFilter,
      kind: 'task',
      dueAt: todayDue,
      isMilestone: false,
    });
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

  const handleQuickPasteCapture = async (rawText: string) => {
    const id = newId();
    await mutateLocalEntity(
      'capture',
      id,
      'upsert',
      {
        channel: 'paste',
        rawText,
        userPrompt: null,
        sourceUrl: null,
        attachmentIds: [],
        triageState: 'inbox',
        externalId: null,
      },
      0
    );
    await reloadLocalState();
    void syncWithServer();
  };

  const handleResolveConflict = async (
    conflictItem: Item,
    resolution: 'keep_server' | 'apply_mine' | 'keep_both'
  ) => {
    if (authStatus.mode === 'live' && authStatus.authenticated) {
      const ok = await apiResolveConflict(conflictItem.id, resolution);
      if (ok) {
        await syncWithServer();
        return;
      }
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
    void syncWithServer();
  };

  const handleSimulateConflict = async () => {
    const targetNote = notes.find((n) => !isCanvasNote(n));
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
            bodyMd: `${targetNote?.bodyMd ?? ''}\n\n[Phone offline edit]: Added Unit 3 planar graph checklist.`,
          },
          baseVersion: targetNote?.version ?? 1,
        },
      },
      0
    );
    await reloadLocalState();
    setView('attention');
  };

  // ---------- Notes & Canvas CRUD ----------
  const handleSaveNote = async (note: Note, patch: Partial<Note>) => {
    await mutateLocalEntity('note', note.id, 'upsert', patch as Record<string, unknown>, note.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleCreateNote = async (title: string, folder: string): Promise<string> => {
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
    return id;
  };

  const handleCreateCanvas = async (title: string): Promise<string> => {
    const id = newId();
    const { bodyMd } = serializeCanvasSnapshot({});
    await mutateLocalEntity(
      'note',
      id,
      'upsert',
      {
        title,
        folder: CANVAS_FOLDER,
        bodyMd,
        linkedItemId: null,
        linkedProjectId: null,
        triageHash: null,
      },
      0
    );
    await reloadLocalState();
    void syncWithServer();
    return id;
  };

  const handleDeleteNote = async (note: Note) => {
    await mutateLocalEntity('note', note.id, 'delete', {}, note.version);
    await reloadLocalState();
    void syncWithServer();
  };

  // ---------- Projects CRUD & Onboarding ----------
  const handleCreateProject = async (input: {
    name: string;
    domain: Project['domain'];
    repoUrl: string | null;
    liveUrl: string | null;
    status: Project['status'];
  }) => {
    const id = newId();
    const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || id.slice(0, 8);
    await mutateLocalEntity(
      'project',
      id,
      'upsert',
      {
        slug,
        name: input.name,
        domain: input.domain,
        repoUrl: input.repoUrl,
        liveUrl: input.liveUrl,
        tjstatsSlug: slug,
        localPath: null,
        status: input.status,
      },
      0
    );
    await reloadLocalState();
    void syncWithServer();
  };

  const handleUpdateProject = async (project: Project, patch: Partial<Project>) => {
    await mutateLocalEntity('project', project.id, 'upsert', patch as Record<string, unknown>, project.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleDeleteProject = async (project: Project) => {
    await mutateLocalEntity('project', project.id, 'delete', {}, project.version);
    await reloadLocalState();
    void syncWithServer();
  };

  const handleImportStarterRepos = async () => {
    const existingSlugs = new Set(projects.map((p) => p.slug));
    for (const seed of SEED_PROJECTS) {
      if (existingSlugs.has(seed.slug)) continue;
      const id = newId();
      await mutateLocalEntity(
        'project',
        id,
        'upsert',
        {
          slug: seed.slug,
          name: seed.name,
          domain: seed.domain,
          repoUrl: seed.repoUrl,
          liveUrl: seed.liveUrl,
          tjstatsSlug: seed.tjstatsSlug,
          localPath: seed.localPath,
          status: seed.status,
        },
        0
      );
    }
    await reloadLocalState();
    void syncWithServer();
  };

  // ---------- Auth Sign Out (preserves outbox!) ----------
  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    setOfflineOverride(false);
    const refreshed = await checkApiHealthAndAuth();
    setAuthStatus(refreshed);
  };

  // ---------- AI Commit & Undo ----------
  const handleCommitAiPlan = async (plan: ProposalPlan, proposalId: string | null) => {
    if (proposalId && authStatus.mode === 'live') {
      await syncWithServer();
      setUndoToast({
        message: `${plan.operations.length} operations committed to server`,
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
      await apiUndoProposal(undoToast.proposalId);
      setUndoToast(null);
      await syncWithServer();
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
    const markdownOnly = notes.filter((n) => !isCanvasNote(n));
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), notes: markdownOnly }, null, 2);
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
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId]
  );

  const attentionCount = useMemo(
    () =>
      items.filter(
        (i) => (i.kind === 'conflict_review' || i.status === 'inbox') && i.status !== 'done'
      ).length + captures.filter((c) => c.triageState === 'inbox').length,
    [items, captures]
  );

  const canvasCount = useMemo(() => notes.filter((n) => isCanvasNote(n)).length, [notes]);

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

  if (authStatus.mode === 'checking') {
    return (
      <div
        className="h-screen w-screen flex items-center justify-center text-xs font-mono-num"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-3)' }}
      >
        Connecting to Triage...
      </div>
    );
  }

  if (authStatus.mode === 'live' && !authStatus.authenticated && !offlineOverride) {
    return (
      <AuthGate
        registrationOpen={authStatus.registrationOpen}
        passwordLoginEnabled={authStatus.passwordLoginEnabled}
        unsyncedCount={unsyncedCount}
        onAuthenticated={() => {
          setAuthStatus((prev) => ({ ...prev, authenticated: true }));
          void syncWithServer();
        }}
        onContinueOffline={() => setOfflineOverride(true)}
      />
    );
  }

  const aiMode: 'live' | 'demo' | 'offline' =
    authStatus.mode === 'live' ? 'live' : authStatus.mode === 'demo' ? 'demo' : 'offline';

  return (
    <div
      className="h-screen w-screen overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
    >
      {/* Dedicated 390px Mobile Agenda */}
      <MobileAgenda
        items={filteredItems}
        notes={notes}
        view={view}
        unsyncedCount={unsyncedCount}
        onChangeView={setView}
        onToggleDone={(item) =>
          void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
        }
        onSelectItem={(id) => {
          setSelectedId(id);
          setInspectorOpen(true);
        }}
        onOpenCapture={() => setCaptureOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onCreateNote={handleCreateNote}
      />

      {/* Desktop / Tablet Shell — Full-width main workspace + collapsible slide-over Inspector */}
      <div className="hidden md:flex h-full w-full min-h-0">
        <Sidebar
          view={view}
          bucketFilter={bucketFilter}
          theme={theme}
          mode={authStatus.mode}
          isOnline={isOnline}
          unsyncedCount={unsyncedCount}
          attentionCount={attentionCount}
          projectCount={projects.length}
          canvasCount={canvasCount}
          bucketCounts={bucketCounts}
          collapsed={sidebarCollapsed}
          mobileDrawerOpen={mobileDrawerOpen}
          onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
          onChangeView={setView}
          onFilterBucket={setBucketFilter}
          onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="flex-1 min-w-0 flex flex-col h-full relative">
          <Header
            view={view}
            itemCount={filteredItems.length}
            unsyncedCount={unsyncedCount}
            isOnline={isOnline}
            isSyncing={isSyncing}
            inspectorOpen={inspectorOpen}
            onToggleSidebar={() => {
              if (window.innerWidth < 1024) {
                setMobileDrawerOpen((o) => !o);
              } else {
                setSidebarCollapsed((c) => !c);
              }
            }}
            onToggleInspector={() => setInspectorOpen((o) => !o)}
            onSyncNow={() => void syncWithServer()}
            onOpenCapture={() => setCaptureOpen(true)}
          />

          <div
            className={
              view === 'canvas' || view === 'notes'
                ? 'flex-1 min-h-0 overflow-hidden'
                : 'flex-1 min-h-0 overflow-y-auto subtle-scroll'
            }
          >
            {view === 'today' && (
              <TodayView
                items={filteredItems}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setInspectorOpen(true);
                }}
                onToggleDone={(item) =>
                  void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                }
                onQuickAdd={(title) => void handleQuickAddToday(title)}
              />
            )}

            {view === 'roadmap' && (
              <RoadmapView
                items={filteredItems}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setInspectorOpen(true);
                }}
                onShiftDueDate={(item, delta) => void handleShiftDueDate(item, delta)}
                onUpdateStatus={(item, status: ItemStatus) => void handleUpdateItem(item, { status })}
              />
            )}

            {view === 'attention' && (
              <AttentionView
                items={filteredItems}
                captures={captures}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setInspectorOpen(true);
                }}
                onToggleDone={(item) =>
                  void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                }
                onResolveConflict={(conflict, res) => void handleResolveConflict(conflict, res)}
                onQuickPasteCapture={(txt) => void handleQuickPasteCapture(txt)}
                onOpenAiWithText={(txt) => {
                  setAiInitialText(txt);
                  setAiModalOpen(true);
                }}
                onSimulateConflict={() => void handleSimulateConflict()}
              />
            )}

            {view === 'notes' && (
              <Suspense
                fallback={
                  <div className="p-8 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    Loading Notes...
                  </div>
                }
              >
                <NotesPdfView
                  notes={notes}
                  initialNoteId={activeNoteId}
                  onSaveNote={(note, patch) => void handleSaveNote(note, patch)}
                  onCreateNote={handleCreateNote}
                  onDeleteNote={(note) => void handleDeleteNote(note)}
                  onExportJson={handleExportObsidianJson}
                />
              </Suspense>
            )}

            {view === 'canvas' && (
              <Suspense
                fallback={
                  <div className="p-8 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    Loading Canvas Studio...
                  </div>
                }
              >
                <CanvasStudio
                  notes={notes}
                  items={items}
                  projects={projects}
                  theme={theme}
                  initialCanvasId={activeCanvasId}
                  onCreateCanvas={handleCreateCanvas}
                  onSaveCanvasNote={(note, patch) => void handleSaveNote(note, patch)}
                  onDeleteCanvasNote={(note) => void handleDeleteNote(note)}
                  onNavigateLinkedEntity={(entityType, entityId) => {
                    if (entityType === 'item') {
                      setSelectedId(entityId);
                      setView('today');
                      setInspectorOpen(true);
                    } else if (entityType === 'note') {
                      setActiveNoteId(entityId);
                      setView('notes');
                    } else {
                      setView('projects');
                    }
                  }}
                />
              </Suspense>
            )}

            {view === 'projects' && (
              <ProjectsView
                projects={projects}
                onCreateProject={(input) => void handleCreateProject(input)}
                onUpdateProject={(project, patch) => void handleUpdateProject(project, patch)}
                onDeleteProject={(project) => void handleDeleteProject(project)}
                onImportStarterRepos={handleImportStarterRepos}
              />
            )}
          </div>

          {undoToast && (
            <div
              className="absolute top-14 right-5 z-40 px-4 py-2.5 rounded-[8px] flex items-center gap-4 text-xs"
              style={{
                backgroundColor: 'var(--t-elevated)',
                border: '1px solid var(--t-line-strong)',
                boxShadow: 'var(--t-shadow-modal)',
              }}
            >
              <span>{undoToast.message}</span>
              <button
                type="button"
                onClick={() => void handleUndoAiPlan()}
                className="font-medium underline underline-offset-2 cursor-pointer"
                style={{ color: 'var(--t-ink-1)' }}
              >
                Undo
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Collapsible Slide-Over Inspector (folk-style) */}
      <InspectorPane
        open={inspectorOpen}
        item={selectedItem}
        lastSeq={lastSeq}
        unsyncedCount={unsyncedCount}
        onClose={() => setInspectorOpen(false)}
        onUpdateItem={(item, patch) => void handleUpdateItem(item, patch)}
        onDeleteItem={(item) => void handleDeleteItem(item)}
        onReviewWithAi={(item) => {
          setAiInitialText(`${item.title}\n\n${item.bodyMd}`);
          setAiModalOpen(true);
        }}
        onOpenNotes={() => {
          setInspectorOpen(false);
          setView('notes');
        }}
      />

      {/* Global Ctrl+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        items={items}
        notes={notes}
        projects={projects}
        onClose={() => setPaletteOpen(false)}
        onNavigateView={setView}
        onSelectItem={(id) => {
          setSelectedId(id);
          setView('today');
          setInspectorOpen(true);
        }}
        onOpenNote={(id) => {
          setActiveNoteId(id);
          setView('notes');
        }}
        onOpenCanvas={(id) => {
          setActiveCanvasId(id);
          setView('canvas');
        }}
        onOpenCapture={() => setCaptureOpen(true)}
        onOpenAiConsole={(txt) => {
          setAiInitialText(txt ?? '');
          setAiModalOpen(true);
        }}
      />

      {/* Lazy-Loaded Opt-In AI Console */}
      {aiModalOpen && (
        <Suspense fallback={null}>
          <AiConsoleModal
            open={aiModalOpen}
            mode={aiMode}
            initialText={aiInitialText}
            onClose={() => setAiModalOpen(false)}
            onCommitLocalPlan={handleCommitAiPlan}
          />
        </Suspense>
      )}

      <CaptureSheet
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onCreateItem={(input) => void handleCreateItem(input)}
      />

      <SettingsDrawer
        open={settingsOpen}
        theme={theme}
        mode={authStatus.mode}
        lastSeq={lastSeq}
        unsyncedCount={unsyncedCount}
        storagePersisted={storagePersisted}
        onClose={() => setSettingsOpen(false)}
        onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
        onSyncNow={() => void syncWithServer()}
        onSignOut={handleSignOut}
        onImportStarterRepos={handleImportStarterRepos}
        onClearSampleData={async () => {
          await clearSampleData();
          await reloadLocalState();
        }}
        onExportObsidianJson={handleExportObsidianJson}
      />
    </div>
  );
}
