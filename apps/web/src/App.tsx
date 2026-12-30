import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarCheck,
  FileText,
  FolderKanban,
  GanttChart,
  GraduationCap,
  Inbox,
  LayoutGrid,
  PenTool,
  Plus,
  Settings,
} from 'lucide-react';
import {
  CANVAS_FOLDER,
  isCanvasNote,
  newId,
  serializeCanvasSnapshot,
  toLocalDateIso,
} from '@triage/shared';
import type { Bucket, Capture, Item, ItemKind, ItemStatus, Note, Project, ProposalPlan } from '@triage/shared';
import {
  applyDeltaChangesWithOverlay,
  applyPushResults,
  db,
  deletePendingBlob,
  dismissRejectedOp,
  drainPwaShareQueue,
  freezePendingOutbox,
  getDeviceId,
  getLastSeq,
  getPendingBlobs,
  getRejectedOps,
  getStalledOutboxOps,
  getUnsyncedCount,
  hydrateFromSnapshot,
  mutateLocalEntity,
  requestPersistentStorage,
  resetStuckInFlightOps,
  retryRejectedOp,
  retryStalledOps,
  setLastSeq,
  unfreezeOutbox,
} from './db/dexie.ts';
import type { OutboxRecord, PendingBlobRecord, RejectedOpRecord } from './db/dexie.ts';
import {
  apiGetSnapshot,
  apiPullChanges,
  apiPushOps,
  apiResolveConflict,
  apiRevokeAllSessions,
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
import { ToastStack } from './components/ToastStack.tsx';
import type { ToastItem, ToastTone } from './components/ToastStack.tsx';
import type { ConflictCardState, ConflictResolution } from './components/ConflictCard.tsx';
import { TRIAGE_EASE, VIEW_TRANSITION } from './lib/motion.ts';
import {
  defaultAcademicsParams,
  defaultProjectsParams,
  parseRoute,
  pushRoute,
  readStorage,
  replaceRoute,
  writeStorage,
} from './lib/router.ts';
import type { AppRoute } from './lib/router.ts';

const THEME_STORAGE_KEY = 'triage:theme';
const SIDEBAR_STORAGE_KEY = 'triage:sidebarCollapsed';

function getInitialRoute(): AppRoute {
  if (typeof window === 'undefined') {
    return {
      view: 'today',
      bucket: 'all',
      debug: false,
      noteId: null,
      canvasId: null,
      academics: defaultAcademicsParams(),
      projects: defaultProjectsParams(),
      file: null,
    };
  }
  return parseRoute(window.location);
}

// Code-split heavy tabs & modals so initial bundle stays lean on i3-3217U
const CanvasStudio = lazy(() => import('./components/CanvasStudio.tsx'));
const NotesPdfView = lazy(() =>
  import('./components/NotesPdfView.tsx').then((m) => ({ default: m.NotesPdfView }))
);
const AiConsoleModal = lazy(() => import('./components/AiConsoleModal.tsx'));
const AcademicsView = lazy(() => import('./components/AcademicsView.tsx'));

export function App() {
  const initialRouteRef = useRef<AppRoute | null>(null);
  if (initialRouteRef.current === null) {
    initialRouteRef.current = getInitialRoute();
  }
  const initialRoute = initialRouteRef.current;

  const [theme, setTheme] = useState<'obsidian' | 'paper'>(() =>
    readStorage(THEME_STORAGE_KEY) === 'paper' ? 'paper' : 'obsidian'
  );
  const [routeState, setRouteState] = useState<AppRoute>(initialRoute);
  const routeRef = useRef<AppRoute>(routeState);
  routeRef.current = routeState;
  const view = routeState.view;
  const bucketFilter = routeState.bucket;
  const activeNoteId = routeState.noteId;
  const activeCanvasId = routeState.canvasId;
  const debugMode = routeState.debug;

  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [pendingBlobs, setPendingBlobs] = useState<PendingBlobRecord[]>([]);
  const [rejectedOps, setRejectedOps] = useState<RejectedOpRecord[]>([]);
  const [stalledOps, setStalledOps] = useState<OutboxRecord[]>([]);
  const [localDataLoaded, setLocalDataLoaded] = useState<boolean>(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastSeq, setLastSeqState] = useState<number>(0);
  const [unsyncedCount, setUnsyncedCount] = useState<number>(0);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean>(false);

  const sidebarPrefRef = useRef<boolean>(readStorage(SIDEBAR_STORAGE_KEY) === '1');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    initialRoute.view === 'notes' || initialRoute.view === 'canvas' ? true : sidebarPrefRef.current
  );
  const canonicalizedRef = useRef<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    mode: 'checking',
    authenticated: false,
    registrationOpen: false,
  });
  const [offlineOverride, setOfflineOverride] = useState<boolean>(false);
  const syncInFlightRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<boolean>(false);
  const retryAfterUntilRef = useRef<number>(0);
  const gChordRef = useRef<number>(0);

  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [aiModalOpen, setAiModalOpen] = useState<boolean>(false);
  const [aiInitialText, setAiInitialText] = useState<string>('');
  const [captureOpen, setCaptureOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [swUpdateReg, setSwUpdateReg] = useState<ServiceWorkerRegistration | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const [resolvingConflicts, setResolvingConflicts] = useState<Record<string, ConflictCardState>>({});
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const conflictQueueRef = useRef<Promise<void>>(Promise.resolve());
  const conflictQueuedIdsRef = useRef<Set<string>>(new Set());

  const commitRoute = useCallback(
    (updater: (prev: AppRoute) => AppRoute, mode: 'push' | 'replace' = 'push') => {
      const next = updater(routeRef.current);
      routeRef.current = next;
      setRouteState(next);
      if (mode === 'push') pushRoute(next);
      else replaceRoute(next);
      return next;
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: Omit<ToastItem, 'id'> & { id?: string }) => {
      const id = input.id ?? newId();
      const tone: ToastTone = input.tone;
      const defaultDuration = tone === 'error' || tone === 'progress' ? 0 : 4500;
      const durationMs = input.durationMs !== undefined ? input.durationMs : defaultDuration;

      const prevTimer = toastTimersRef.current.get(id);
      if (prevTimer) {
        window.clearTimeout(prevTimer);
        toastTimersRef.current.delete(id);
      }

      setToasts((prev) => {
        const next: ToastItem = { ...input, id, durationMs };
        const idx = prev.findIndex((t) => t.id === id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = next;
          return copy;
        }
        return [...prev, next];
      });

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          toastTimersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, durationMs);
        toastTimersRef.current.set(id, timer);
      }
      return id;
    },
    []
  );

  // Clean helper preserving simple call sites while surfacing accessible bottom-right toasts
  const showToast = useCallback(
    (msg: string, tone: ToastTone = 'info', extra?: Partial<Omit<ToastItem, 'id' | 'title' | 'tone'>>) => {
      return pushToast({ tone, title: msg, ...extra });
    },
    [pushToast]
  );

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  // Sync theme attribute, localStorage preference, AND dynamic <meta name="theme-color">
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    writeStorage(THEME_STORAGE_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'obsidian' ? '#0f0e0d' : '#faf8f4');
    }
  }, [theme]);

  // Listen for Browser Back/Forward without pushing duplicate history entries
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRoute(window.location);
      routeRef.current = parsed;
      setRouteState(parsed);
      setMobileMoreOpen(false);
      if (parsed.view === 'notes' || parsed.view === 'canvas') {
        setSidebarCollapsed(true);
        setInspectorOpen(false);
      } else {
        setSidebarCollapsed(sidebarPrefRef.current);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Canonicalize bare `/` (or `/inbox` / `/academics` / unknown paths) ONLY after auth check settles
  // so deep links are never wiped during checking or AuthGate login!
  useEffect(() => {
    const needsAuth = authStatus.mode === 'live' && !authStatus.authenticated && !offlineOverride;
    if (authStatus.mode === 'checking' || needsAuth || canonicalizedRef.current) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('drive') || params.has('inbox')) return;
    canonicalizedRef.current = true;
    const cleaned: AppRoute = { ...routeRef.current, isBareRoot: false, isUnknownPath: false };
    routeRef.current = cleaned;
    replaceRoute(cleaned);
  }, [authStatus.mode, authStatus.authenticated, offlineOverride]);

  // Auto-close mobile nav drawer if window widens to desktop docked sidebar breakpoint
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 1024) {
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Auto-collapse main sidebar when entering Notes or Canvas to avoid double sidebars on 1366px
  const navigateToView = useCallback(
    (nextView: NavView) => {
      commitRoute((prev) => ({
        ...prev,
        view: nextView,
        file: prev.view === nextView ? prev.file : null,
        projects:
          nextView === 'projects' && prev.view === 'projects'
            ? { ...prev.projects, projectId: null, dtab: 'overview' }
            : prev.projects,
        isBareRoot: false,
        isUnknownPath: false,
      }));
      setMobileMoreOpen(false);
      if (nextView === 'notes' || nextView === 'canvas') {
        setSidebarCollapsed(true);
        setInspectorOpen(false);
      } else {
        setSidebarCollapsed(sidebarPrefRef.current);
      }
    },
    [commitRoute]
  );

  const handleFilterBucket = useCallback(
    (nextBucket: 'all' | Bucket) => {
      commitRoute((prev) => ({ ...prev, bucket: nextBucket }), 'replace');
    },
    [commitRoute]
  );

  const reloadLocalState = useCallback(async () => {
    const [allItems, allNotes, allProjects, allCaptures, blobs, rejected, stalled, seq, pending] =
      await Promise.all([
        db.items.toArray(),
        db.notes.toArray(),
        db.projects.toArray(),
        db.captures.toArray(),
        getPendingBlobs(),
        getRejectedOps(),
        getStalledOutboxOps(),
        getLastSeq(),
        getUnsyncedCount(),
      ]);
    const activeItems = allItems.filter((i) => !i.deletedAt);
    // Low-RAM optimization: strip heavy Canvas bodyMd from in-memory list state (CanvasStudio reads full row from Dexie)
    const lightNotes = allNotes
      .filter((n) => !n.deletedAt)
      .map((n) => (isCanvasNote(n) && n.bodyMd.length > 4096 ? { ...n, bodyMd: '{"__triageCanvas":1}' } : n));

    setItems(activeItems);
    setNotes(lightNotes);
    setProjects(allProjects.filter((p) => !p.deletedAt));
    setCaptures(allCaptures.filter((c) => !c.deletedAt));
    setPendingBlobs(blobs);
    setRejectedOps(rejected);
    setStalledOps(stalled);
    setLastSeqState(seq);
    setUnsyncedCount(pending);
    setSelectedId((prev) =>
      prev && activeItems.some((i) => i.id === prev) ? prev : activeItems[0]?.id ?? null
    );
  }, []);

  const syncWithServer = useCallback(async () => {
    if (
      authStatus.mode !== 'live' ||
      !authStatus.authenticated ||
      !navigator.onLine ||
      Date.now() < retryAfterUntilRef.current
    ) {
      return;
    }
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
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
        if (pushRes.status === 429) {
          const waitSec = pushRes.retryAfterSeconds ?? 30;
          retryAfterUntilRef.current = Date.now() + waitSec * 1000;
          await unfreezeOutbox(
            batch.map((b) => b.opId),
            `Rate limited (${waitSec}s)`
          );
          showToast(`Sync paused briefly — retrying in ${waitSec}s.`);
          return;
        }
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
      for (let page = 0; page < 100; page++) {
        const pullRes = await apiPullChanges(cursor, 100, highWater);
        if (pullRes.status === 429) {
          const waitSec = pullRes.retryAfterSeconds ?? 30;
          retryAfterUntilRef.current = Date.now() + waitSec * 1000;
          break;
        }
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
      if (syncQueuedRef.current && Date.now() >= retryAfterUntilRef.current && navigator.onLine) {
        syncQueuedRef.current = false;
        void syncWithServer();
      }
    }
  }, [authStatus.mode, authStatus.authenticated, reloadLocalState, showToast]);

  // Boot sequence: crash-recover stuck inFlight=1 ops BEFORE first sync + handle ?inbox=shared
  useEffect(() => {
    let active = true;
    void (async () => {
      await resetStuckInFlightOps();
      const persisted = await requestPersistentStorage();
      if (active) setStoragePersisted(persisted);

      const status = await checkApiHealthAndAuth();
      if (active) setAuthStatus(status);

      if (status.mode === 'demo') {
        await seedDemoDataIfEmpty();
      }
      const drained = await drainPwaShareQueue();
      await reloadLocalState();
      if (active) setLocalDataLoaded(true);

      if (active && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const driveState = params.get('drive');
        if (driveState === 'connected') {
          showToast('Google Drive connected with full access.', 'success');
          params.delete('drive');
          const clean = params.toString();
          const pathname = window.location.pathname || '/today';
          window.history.replaceState({ triageRoute: true }, '', clean ? `${pathname}?${clean}` : pathname);
        } else if (driveState === 'error') {
          const reason = params.get('reason') ?? 'unknown';
          showToast(`Could not connect Google Drive (${reason.replace(/_/g, ' ')}).`, 'error');
          params.delete('drive');
          params.delete('reason');
          const clean = params.toString();
          const pathname = window.location.pathname || '/today';
          window.history.replaceState({ triageRoute: true }, '', clean ? `${pathname}?${clean}` : pathname);
        }
        if (params.get('inbox') === 'shared') {
          if (params.get('error') === '1') {
            showToast('Could not save the shared item. Please try sharing again.');
          } else {
            showToast(
              drained > 0
                ? `Saved ${drained} shared item${drained === 1 ? '' : 's'} to Attention.`
                : 'Shared item ready in Attention.'
            );
          }
          commitRoute(
            (prev) => ({
              ...prev,
              view: 'attention',
              file: null,
              isBareRoot: false,
              isUnknownPath: false,
            }),
            'replace'
          );
          canonicalizedRef.current = true;
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [reloadLocalState, showToast, commitRoute]);

  useEffect(() => {
    if (authStatus.mode === 'live' && authStatus.authenticated) {
      void syncWithServer();
    }
  }, [authStatus.mode, authStatus.authenticated, syncWithServer]);

  // Listen for SW update event + online/offline + global keyboard chords
  useEffect(() => {
    const handleSwUpdate = (e: Event) => {
      const reg = (e as CustomEvent<ServiceWorkerRegistration>).detail;
      if (reg) setSwUpdateReg(reg);
    };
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
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setAiModalOpen(false);
        setCaptureOpen(false);
        setSettingsOpen(false);
        setInspectorOpen(false);
        setMobileMoreOpen(false);
        return;
      }
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (Date.now() - gChordRef.current < 900) {
        gChordRef.current = 0;
        if (key === 't') return navigateToView('today');
        if (key === 'r') return navigateToView('roadmap');
        if (key === 'a') return navigateToView('attention');
        if (key === 'n') return navigateToView('notes');
        if (key === 'c') return navigateToView('canvas');
        if (key === 'p') return navigateToView('projects');
        if (key === 's') return navigateToView('academics');
      }

      if (key === 'g') {
        gChordRef.current = Date.now();
      } else if (key === 'i') {
        setInspectorOpen((o) => !o);
      } else if (key === 'c') {
        e.preventDefault();
        setCaptureOpen(true);
      } else if (key === '/') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };

    window.addEventListener('triage:sw-update', handleSwUpdate);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('triage:sw-update', handleSwUpdate);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [syncWithServer, reloadLocalState, navigateToView]);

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
    const todayDue = `${toLocalDateIso()}T23:59:00+05:30`;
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

  // ---------- Capture Lifecycle ----------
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

  const handleConvertCaptureToItem = async (capture: Capture) => {
    const raw = (capture.rawText ?? '').trim();
    const firstLine = raw.split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 140) || 'Captured item';
    await handleCreateItem({
      title: firstLine,
      bodyMd: raw,
      bucket: 'notice',
      kind: 'task',
      dueAt: `${toLocalDateIso()}T23:59:00+05:30`,
      isMilestone: false,
    });
    await mutateLocalEntity('capture', capture.id, 'upsert', { triageState: 'approved' }, capture.version);
    await reloadLocalState();
    showToast('Converted capture to item.');
    void syncWithServer();
  };

  const handleConvertCaptureToNote = async (capture: Capture) => {
    const raw = (capture.rawText ?? '').trim();
    const firstLine = raw.split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 100) || 'Captured note';
    const noteId = newId();
    await mutateLocalEntity(
      'note',
      noteId,
      'upsert',
      {
        title: firstLine,
        folder: 'Inbox',
        bodyMd: raw,
        linkedItemId: null,
        linkedProjectId: null,
        triageHash: null,
      },
      0
    );
    await mutateLocalEntity('capture', capture.id, 'upsert', { triageState: 'approved' }, capture.version);
    await reloadLocalState();
    const nextRoute: AppRoute = { ...routeRef.current, noteId };
    routeRef.current = nextRoute;
    setRouteState(nextRoute);
    showToast('Converted capture to note.');
    void syncWithServer();
  };

  const handleDismissCapture = async (capture: Capture) => {
    await mutateLocalEntity('capture', capture.id, 'upsert', { triageState: 'dismissed' }, capture.version);
    await reloadLocalState();
    void syncWithServer();
  };

  // ---------- Conflict Resolution (serialized FIFO queue + idempotent 409 + inline error states) ----------
  const executeSingleConflictResolve = useCallback(
    async (
      conflictItem: Item,
      resolution: ConflictResolution,
      opts?: { skipSync?: boolean; silentSuccess?: boolean }
    ): Promise<'ok' | 'already' | 'error'> => {
      if (authStatus.mode === 'live' && authStatus.authenticated) {
        const res = await apiResolveConflict(conflictItem.id, resolution);
        const alreadySettled =
          !res.ok &&
          ((res.status === 409 && res.errorCode === 'CONFLICT_ALREADY_RESOLVED') ||
            (res.status === 404 && res.errorCode === 'CONFLICT_NOT_FOUND'));

        if (res.ok || alreadySettled) {
          // Show crisp ✓ Done morph briefly, then mark resolved locally so the card folds out smoothly
          setResolvingConflicts((prev) => ({
            ...prev,
            [conflictItem.id]: { status: 'resolved', action: resolution },
          }));

          // Optimistically mark local row done so the Attention badge ticks down immediately
          const localRow = await db.items.get(conflictItem.id);
          if (localRow) {
            await db.items.put({ ...localRow, status: 'done', updatedAt: new Date().toISOString() });
          }

          window.setTimeout(() => {
            void reloadLocalState();
            setResolvingConflicts((prev) => {
              const copy = { ...prev };
              delete copy[conflictItem.id];
              return copy;
            });
          }, 220);

          if (!opts?.skipSync) {
            void syncWithServer();
          }

          if (!opts?.silentSuccess) {
            pushToast({
              id: `conflict-ok-${conflictItem.id}`,
              tone: alreadySettled ? 'info' : 'success',
              title: alreadySettled
                ? 'Already resolved'
                : resolution === 'apply_mine'
                  ? 'Kept your version'
                  : resolution === 'keep_both'
                    ? 'Saved both copies'
                    : 'Kept latest version',
              durationMs: 2800,
            });
          }
          return alreadySettled ? 'already' : 'ok';
        }

        // Genuine failure: keep card visible, unlock buttons, shake + inline Retry + persistent alert toast
        const friendlyMsg =
          res.status === 401
            ? 'Your session expired — please sign in again.'
            : res.status === 429
              ? 'Too many requests at once. Wait a second and tap Retry.'
              : res.status === 0
                ? 'You appear to be offline — your version is still safe.'
                : 'Could not save that choice. Your version is still safe.';

        setResolvingConflicts((prev) => ({
          ...prev,
          [conflictItem.id]: { status: 'error', action: resolution, error: friendlyMsg },
        }));

        if (res.status === 401) {
          setAuthStatus((prev) => ({ ...prev, authenticated: false }));
        }

        pushToast({
          id: `conflict-err-${conflictItem.id}`,
          tone: 'error',
          title: 'Conflict not resolved',
          description: friendlyMsg,
          actionLabel: res.status === 401 ? undefined : 'Retry',
          onAction:
            res.status === 401
              ? undefined
              : () => {
                  dismissToast(`conflict-err-${conflictItem.id}`);
                  void handleResolveConflict(conflictItem, resolution);
                },
        });
        return 'error';
      }

      // Offline / local preview mode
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
      setResolvingConflicts((prev) => ({
        ...prev,
        [conflictItem.id]: { status: 'resolved', action: resolution },
      }));
      window.setTimeout(() => {
        void reloadLocalState();
        setResolvingConflicts((prev) => {
          const copy = { ...prev };
          delete copy[conflictItem.id];
          return copy;
        });
      }, 220);
      if (!opts?.skipSync) void syncWithServer();
      return 'ok';
    },
    [authStatus.mode, authStatus.authenticated, dismissToast, pushToast, reloadLocalState, syncWithServer]
  );

  const handleResolveConflict = useCallback(
    (conflictItem: Item, resolution: ConflictResolution) => {
      // Prevent duplicate clicks on the same card from ever entering the queue twice
      if (conflictQueuedIdsRef.current.has(conflictItem.id)) return;
      conflictQueuedIdsRef.current.add(conflictItem.id);

      setResolvingConflicts((prev) => ({
        ...prev,
        [conflictItem.id]: { status: 'pending', action: resolution },
      }));

      conflictQueueRef.current = conflictQueueRef.current
        .then(async () => {
          await executeSingleConflictResolve(conflictItem, resolution);
        })
        .catch(() => {
          setResolvingConflicts((prev) => ({
            ...prev,
            [conflictItem.id]: {
              status: 'error',
              action: resolution,
              error: 'Unexpected error. Tap Retry to try again.',
            },
          }));
        })
        .finally(() => {
          conflictQueuedIdsRef.current.delete(conflictItem.id);
        });
    },
    [executeSingleConflictResolve]
  );

  const handleBulkResolveConflicts = useCallback(
    (conflictItems: Item[], resolution: ConflictResolution) => {
      const pendingTargets = conflictItems.filter((c) => !conflictQueuedIdsRef.current.has(c.id));
      if (pendingTargets.length === 0) return;

      for (const c of pendingTargets) {
        conflictQueuedIdsRef.current.add(c.id);
      }

      setResolvingConflicts((prev) => {
        const next = { ...prev };
        for (const c of pendingTargets) {
          next[c.id] = { status: 'pending', action: resolution };
        }
        return next;
      });

      const progressToastId = 'bulk-conflict-progress';
      setBulkProgress({ done: 0, total: pendingTargets.length });
      pushToast({
        id: progressToastId,
        tone: 'progress',
        title: `Resolving ${pendingTargets.length} conflicts…`,
        description: `0 of ${pendingTargets.length} completed`,
        dismissible: false,
      });

      conflictQueueRef.current = conflictQueueRef.current.then(async () => {
        let resolvedCount = 0;
        let failedCount = 0;
        try {
          for (let i = 0; i < pendingTargets.length; i++) {
            const target = pendingTargets[i]!;
            const outcome = await executeSingleConflictResolve(target, resolution, {
              skipSync: true,
              silentSuccess: true,
            });
            conflictQueuedIdsRef.current.delete(target.id);
            if (outcome === 'error') failedCount += 1;
            else resolvedCount += 1;

            setBulkProgress({ done: i + 1, total: pendingTargets.length });
            pushToast({
              id: progressToastId,
              tone: 'progress',
              title: `Resolving ${pendingTargets.length} conflicts…`,
              description: `${i + 1} of ${pendingTargets.length} completed`,
              dismissible: false,
            });
          }
          await syncWithServer();
          dismissToast(progressToastId);
          if (failedCount > 0) {
            pushToast({
              tone: 'warning',
              title: `Cleared ${resolvedCount} of ${pendingTargets.length} conflicts`,
              description: `${failedCount} failed — tap Retry directly on the highlighted card${failedCount === 1 ? '' : 's'}.`,
              durationMs: 7000,
            });
          } else {
            pushToast({
              tone: 'success',
              title: `Cleared ${resolvedCount} conflict${resolvedCount === 1 ? '' : 's'}`,
              description: 'All duplicate items are resolved and synced.',
              durationMs: 4000,
            });
          }
        } finally {
          for (const c of pendingTargets) {
            conflictQueuedIdsRef.current.delete(c.id);
          }
          setBulkProgress(null);
        }
      });
    },
    [dismissToast, executeSingleConflictResolve, pushToast, syncWithServer]
  );

  const handleSimulateConflict = async () => {
    const targetNote = notes.find((n) => !isCanvasNote(n));
    const targetEntityId = targetNote?.id ?? null;
    if (
      targetEntityId &&
      items.some(
        (i) =>
          !i.deletedAt &&
          i.kind === 'conflict_review' &&
          i.status !== 'done' &&
          i.conflictDetails?.entityId === targetEntityId
      )
    ) {
      navigateToView('attention');
      showToast('A conflict card for this note is already open.');
      return;
    }
    const conflictId = newId();
    await mutateLocalEntity(
      'item',
      conflictId,
      'upsert',
      {
        bucket: 'notice',
        kind: 'conflict_review',
        status: 'inbox',
        title: `Conflict: ${targetNote?.title ?? 'Study note'} (version mismatch)`,
        bodyMd: 'Simulated offline conflict between devices.',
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
          entityId: targetEntityId ?? newId(),
          reason: 'version_mismatch',
          serverVersion: (targetNote?.version ?? 1) + 1,
          serverSnapshot: {
            title: targetNote?.title ?? 'Study note',
            bodyMd: targetNote?.bodyMd ?? 'Other device version',
          },
          localPatch: {
            bodyMd: `${targetNote?.bodyMd ?? ''}\n\nAdded offline revision checklist.`,
          },
          baseVersion: targetNote?.version ?? 1,
        },
      },
      0
    );
    await reloadLocalState();
    navigateToView('attention');
  };

  // ---------- Notes & Canvas CRUD ----------
  const handleSaveNote = useCallback(
    async (note: Note, patch: Partial<Note>) => {
      const fresh = (await db.notes.get(note.id)) ?? note;
      await mutateLocalEntity('note', fresh.id, 'upsert', patch as Record<string, unknown>, fresh.version);
      await reloadLocalState();
      void syncWithServer();
    },
    [reloadLocalState, syncWithServer]
  );

  const handleCreateNoteForProject = useCallback(
    async (project: Project, title: string): Promise<string> => {
      const id = newId();
      await mutateLocalEntity(
        'note',
        id,
        'upsert',
        {
          title,
          folder: 'Projects',
          bodyMd: `# ${title}\n\n`,
          linkedItemId: null,
          linkedProjectId: project.id,
          triageHash: null,
        },
        0
      );
      await reloadLocalState();
      void syncWithServer();
      return id;
    },
    [reloadLocalState, syncWithServer]
  );

  const handleCreateTaskForProject = useCallback(
    async (project: Project, title: string) => {
      const id = newId();
      await mutateLocalEntity(
        'item',
        id,
        'upsert',
        {
          bucket:
            project.domain === 'college'
              ? 'academic'
              : project.domain === 'career' || project.domain === 'freelance'
                ? 'career'
                : 'project',
          kind: 'task',
          status: 'todo',
          title,
          bodyMd: '',
          projectId: project.id,
          subjectCode: null,
          priority: 2,
          startAt: new Date().toISOString(),
          dueAt: null,
          isMilestone: false,
          tags: [],
          sourceRef: { projectId: project.id },
          conflictDetails: null,
        },
        0
      );
      await reloadLocalState();
      void syncWithServer();
    },
    [reloadLocalState, syncWithServer]
  );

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
    const fresh = (await db.notes.get(note.id)) ?? note;
    await mutateLocalEntity('note', fresh.id, 'delete', {}, fresh.version);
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
    const slug =
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || id.slice(0, 8);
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

  // ---------- Auth Sign Out ----------
  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    setOfflineOverride(false);
    const refreshed = await checkApiHealthAndAuth();
    setAuthStatus(refreshed);
  };

  const handleSignOutAllDevices = async () => {
    await apiRevokeAllSessions();
    setOfflineOverride(false);
    const refreshed = await checkApiHealthAndAuth();
    setAuthStatus(refreshed);
  };

  // ---------- AI Commit & Fail-Safe Undo ----------
  const handleCommitAiPlan = async (plan: ProposalPlan, proposalId: string | null) => {
    if (proposalId && authStatus.mode === 'live') {
      await syncWithServer();
      const undoPayload = { proposalId, createdItemIds: [], createdNoteIds: [] };
      pushToast({
        id: `ai-undo-${proposalId}`,
        tone: 'success',
        title: `${plan.operations.length} action${plan.operations.length === 1 ? '' : 's'} applied`,
        durationMs: 7000,
        actionLabel: 'Undo',
        onAction: () => void handleUndoAiPlan(undoPayload),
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
      } else if (op.tool === 'update_item') {
        const existing = await db.items.get(op.itemId);
        if (existing) {
          await mutateLocalEntity(
            'item',
            existing.id,
            'upsert',
            op.patch as Record<string, unknown>,
            existing.version
          );
        }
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
    const undoPayload = { proposalId, createdItemIds, createdNoteIds };
    pushToast({
      id: `ai-undo-${proposalId ?? 'local'}`,
      tone: 'success',
      title: `${plan.operations.length} action${plan.operations.length === 1 ? '' : 's'} applied`,
      durationMs: 7000,
      actionLabel: 'Undo',
      onAction: () => void handleUndoAiPlan(undoPayload),
    });
    void syncWithServer();
  };

  const handleUndoAiPlan = async (payload: {
    proposalId: string | null;
    createdItemIds: string[];
    createdNoteIds: string[];
  }) => {
    if (payload.proposalId && authStatus.mode === 'live') {
      const res = await apiUndoProposal(payload.proposalId);
      if (!res.ok) {
        pushToast({
          tone: 'error',
          title: 'Could not undo AI changes',
          description:
            res.status === 0
              ? 'You appear to be offline. Reconnect and tap Retry.'
              : 'The server could not revert those changes right now.',
          actionLabel: 'Retry',
          onAction: () => void handleUndoAiPlan(payload),
        });
        return;
      }
      await syncWithServer();
      pushToast({ tone: 'info', title: 'AI changes undone', durationMs: 3200 });
      return;
    }
    for (const id of payload.createdItemIds) {
      const existing = await db.items.get(id);
      if (existing) await mutateLocalEntity('item', id, 'delete', {}, existing.version);
    }
    for (const id of payload.createdNoteIds) {
      const existing = await db.notes.get(id);
      if (existing) await mutateLocalEntity('note', id, 'delete', {}, existing.version);
    }
    await reloadLocalState();
    pushToast({ tone: 'info', title: 'AI changes undone', durationMs: 3200 });
    void syncWithServer();
  };

  const handleExportObsidianJson = async () => {
    const allNotes = await db.notes.toArray();
    const markdownOnly = allNotes.filter((n) => !n.deletedAt && !isCanvasNote(n));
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
      ).length +
      captures.filter((c) => c.triageState === 'inbox').length +
      pendingBlobs.length,
    [items, captures, pendingBlobs]
  );

  const canvasCount = useMemo(() => notes.filter((n) => isCanvasNote(n)).length, [notes]);
  const markdownNoteCount = useMemo(() => notes.filter((n) => !isCanvasNote(n)).length, [notes]);

  const viewSubtitle = useMemo(() => {
    if (view === 'today') {
      return new Date().toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
    }
    if (view === 'notes') return `${markdownNoteCount} notes`;
    if (view === 'canvas') return `${canvasCount} ${canvasCount === 1 ? 'board' : 'boards'}`;
    if (view === 'projects') return `${projects.length} projects`;
    if (view === 'academics') return 'Semesters & vault';
    if (view === 'attention') return `${attentionCount} waiting`;
    return `${filteredItems.filter((i) => i.status !== 'done').length} open`;
  }, [view, markdownNoteCount, canvasCount, projects.length, attentionCount, filteredItems]);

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
        Opening Triage...
      </div>
    );
  }

  if (authStatus.mode === 'live' && !authStatus.authenticated && !offlineOverride) {
    return (
      <AuthGate
        registrationOpen={authStatus.registrationOpen}
        passwordLoginEnabled={authStatus.passwordLoginEnabled}
        unsyncedCount={unsyncedCount}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
        onAuthenticated={(opts) => {
          setAuthStatus((prev) => ({ ...prev, authenticated: true }));
          if (opts?.weakPasswordWarning) {
            showToast('Tip: consider using a longer passphrase in Settings.');
          }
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
      className="h-[100dvh] w-full overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
    >
      {/* Unified Responsive Workspace Shell (<768px renders actual selected view + bottom nav!) */}
      <div className="flex-1 min-h-0 flex w-full">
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
          onChangeView={navigateToView}
          onFilterBucket={handleFilterBucket}
          onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="flex-1 min-w-0 flex flex-col h-full relative">
          {/* Desktop/Tablet header (hidden on mobile Today where MobileAgenda renders its own header) */}
          <div className={view === 'today' ? 'hidden md:block' : 'block'}>
            <Header
              view={view}
              bucketFilter={bucketFilter}
              viewSubtitle={viewSubtitle}
              unsyncedCount={unsyncedCount}
              isOnline={isOnline}
              isSyncing={isSyncing}
              inspectorOpen={inspectorOpen}
              onClearBucket={() => handleFilterBucket('all')}
              onToggleSidebar={() => {
                if (window.innerWidth < 1024) {
                  setMobileDrawerOpen((o) => !o);
                } else {
                  setSidebarCollapsed((c) => {
                    const next = !c;
                    if (view !== 'notes' && view !== 'canvas') {
                      sidebarPrefRef.current = next;
                      writeStorage(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
                    }
                    return next;
                  });
                }
              }}
              onToggleInspector={() => setInspectorOpen((o) => !o)}
              onSyncNow={() => void syncWithServer()}
              onOpenCapture={() => setCaptureOpen(true)}
            />
          </div>

          <div
            className={
              view === 'canvas' || view === 'notes'
                ? 'flex-1 min-h-0 overflow-hidden'
                : 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden subtle-scroll'
            }
          >
            <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={view}
              initial={{ opacity: 0, y: view === 'canvas' || view === 'notes' ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: view === 'canvas' ? 0.05 : 0.09 } }}
              transition={VIEW_TRANSITION}
              className={view === 'canvas' || view === 'notes' ? 'h-full' : ''}
            >
            {view === 'today' && (
              <>
                <div className="md:hidden h-full">
                  <MobileAgenda
                    items={filteredItems}
                    unsyncedCount={unsyncedCount}
                    onToggleDone={(item) =>
                      void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                    }
                    onSelectItem={(id) => {
                      setSelectedId(id);
                      setInspectorOpen(true);
                    }}
                  />
                </div>
                <div className="hidden md:block">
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
                </div>
              </>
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
                pendingBlobs={pendingBlobs}
                rejectedOps={rejectedOps}
                stalledOps={stalledOps}
                selectedId={selectedId}
                debugMode={debugMode}
                resolvingConflicts={resolvingConflicts}
                bulkProgress={bulkProgress}
                onSelect={(id) => {
                  setSelectedId(id);
                  setInspectorOpen(true);
                }}
                onToggleDone={(item) =>
                  void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                }
                onResolveConflict={(conflict, res) => handleResolveConflict(conflict, res)}
                onBulkResolveConflicts={(list, res) => handleBulkResolveConflicts(list, res)}
                onQuickPasteCapture={(txt) => void handleQuickPasteCapture(txt)}
                onConvertCaptureToItem={(cap) => void handleConvertCaptureToItem(cap)}
                onConvertCaptureToNote={(cap) => void handleConvertCaptureToNote(cap)}
                onDismissCapture={(cap) => void handleDismissCapture(cap)}
                onDeletePendingBlob={(id) => {
                  void deletePendingBlob(id).then(() => reloadLocalState());
                }}
                onOpenAiWithText={(txt) => {
                  setAiInitialText(txt);
                  setAiModalOpen(true);
                }}
                onOpenSettings={() => setSettingsOpen(true)}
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
                  notesLoaded={localDataLoaded}
                  initialNoteId={activeNoteId}
                  initialFile={routeState.view === 'notes' ? routeState.file : null}
                  onSelectNote={(noteId, mode) =>
                    commitRoute((prev) => ({ ...prev, view: 'notes', noteId }), mode ?? 'push')
                  }
                  onFileChange={(file, mode) =>
                    commitRoute((prev) => ({ ...prev, file }), mode ?? 'push')
                  }
                  onSaveNote={(note, patch) => void handleSaveNote(note, patch)}
                  onCreateNote={handleCreateNote}
                  onDeleteNote={(note) => void handleDeleteNote(note)}
                  onExportJson={() => void handleExportObsidianJson()}
                  onNotify={(msg, tone) => showToast(msg, tone === 'warn' ? 'info' : tone ?? 'info')}
                />
              </Suspense>
            )}

            {view === 'canvas' && (
              <Suspense
                fallback={
                  <div className="p-8 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    Loading Canvas...
                  </div>
                }
              >
                <CanvasStudio
                  notes={notes}
                  notesLoaded={localDataLoaded}
                  items={items}
                  projects={projects}
                  theme={theme}
                  initialCanvasId={activeCanvasId}
                  onSelectCanvas={(canvasId, mode) =>
                    commitRoute((prev) => ({ ...prev, view: 'canvas', canvasId }), mode ?? 'push')
                  }
                  onCreateCanvas={handleCreateCanvas}
                  onSaveCanvasNote={handleSaveNote}
                  onDeleteCanvasNote={(note) => void handleDeleteNote(note)}
                  onNavigateLinkedEntity={(entityType, entityId) => {
                    if (entityType === 'item') {
                      setSelectedId(entityId);
                      navigateToView('today');
                      setInspectorOpen(true);
                    } else if (entityType === 'note') {
                      commitRoute((prev) => ({ ...prev, view: 'notes', noteId: entityId, file: null }));
                      setSidebarCollapsed(true);
                      setInspectorOpen(false);
                    } else {
                      commitRoute((prev) => ({
                        ...prev,
                        view: 'projects',
                        file: null,
                        projects: {
                          ...prev.projects,
                          projectId: entityId,
                          ptab: 'directory',
                          dtab: 'overview',
                        },
                      }));
                      setSidebarCollapsed(sidebarPrefRef.current);
                    }
                  }}
                />
              </Suspense>
            )}

            {view === 'academics' && (
              <Suspense
                fallback={
                  <div className="p-8 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    Loading Academics...
                  </div>
                }
              >
                <AcademicsView
                  routeParams={routeState.academics}
                  initialFile={routeState.view === 'academics' ? routeState.file : null}
                  onRouteChange={(nextAcademics, nextFile, mode) =>
                    commitRoute(
                      (prev) => ({
                        ...prev,
                        view: 'academics',
                        academics: nextAcademics,
                        file: nextFile !== undefined ? nextFile : prev.file,
                      }),
                      mode ?? 'push'
                    )
                  }
                  onNotify={(msg, tone) => showToast(msg, tone === 'warn' ? 'info' : tone ?? 'info')}
                />
              </Suspense>
            )}

            {view === 'projects' && (
              <ProjectsView
                projects={projects}
                items={items}
                notes={notes}
                routeParams={routeState.projects}
                projectsLoaded={localDataLoaded}
                onRouteChange={(nextProjects, mode) =>
                  commitRoute(
                    (prev) => ({ ...prev, view: 'projects', file: null, projects: nextProjects }),
                    mode ?? 'push'
                  )
                }
                onCreateProject={(input) => void handleCreateProject(input)}
                onUpdateProject={(project, patch) => void handleUpdateProject(project, patch)}
                onDeleteProject={(project) => void handleDeleteProject(project)}
                onImportStarterRepos={handleImportStarterRepos}
                onOpenNote={(noteId) => {
                  commitRoute((prev) => ({ ...prev, view: 'notes', noteId, file: null }));
                  setSidebarCollapsed(true);
                  setInspectorOpen(false);
                }}
                onCreateNoteForProject={handleCreateNoteForProject}
                onCreateTaskForProject={(project, title) => void handleCreateTaskForProject(project, title)}
                onToggleItemDone={(item) =>
                  void handleUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })
                }
                onOpenItem={(itemId) => {
                  setSelectedId(itemId);
                  navigateToView('today');
                  setInspectorOpen(true);
                }}
              />
            )}
            </motion.div>
            </AnimatePresence>
          </div>

          {/* Non-jarring SW update banner */}
          <AnimatePresence>
            {swUpdateReg && (
              <motion.div
                initial={{ opacity: 0, y: 14, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10 }}
                transition={VIEW_TRANSITION}
                className="fixed bottom-20 md:bottom-5 left-4 z-[1750] px-4 py-2.5 rounded-[9px] flex items-center gap-3 text-xs"
                style={{
                  backgroundColor: 'var(--t-elevated)',
                  border: '1px solid var(--t-line-strong)',
                  boxShadow: 'var(--t-shadow-modal)',
                }}
              >
                <span>A newer version of Triage is ready.</span>
                <button
                  type="button"
                  onClick={() => {
                    swUpdateReg.waiting?.postMessage({ type: 'SKIP_WAITING' });
                    window.location.reload();
                  }}
                  className="font-medium underline underline-offset-2 cursor-pointer"
                  style={{ color: 'var(--t-accent)' }}
                >
                  Reload
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Accessible Stacked Notification System (errors persist with Retry!) */}
          <ToastStack toasts={toasts} onDismiss={dismissToast} />
        </main>
      </div>

      {/* Mobile More Sheet (<768px) */}
      <AnimatePresence>
        {mobileMoreOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-[1400] md:hidden flex items-end"
            style={{ backgroundColor: 'var(--t-overlay)' }}
            onClick={() => setMobileMoreOpen(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0.85 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              transition={{ duration: 0.18, ease: TRIAGE_EASE }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-[14px] p-4 space-y-1 pb-6"
              style={{
                backgroundColor: 'var(--t-elevated)',
                borderTop: '1px solid var(--t-line-strong)',
              }}
            >
              {[
                { label: 'Academics', icon: GraduationCap, onRun: () => navigateToView('academics') },
                { label: 'Roadmap', icon: GanttChart, onRun: () => navigateToView('roadmap') },
                { label: 'Canvas', icon: PenTool, onRun: () => navigateToView('canvas') },
                { label: 'Projects', icon: FolderKanban, onRun: () => navigateToView('projects') },
                {
                  label: 'Settings',
                  icon: Settings,
                  onRun: () => {
                    setMobileMoreOpen(false);
                    setSettingsOpen(true);
                  },
                },
              ].map((row) => {
                const Icon = row.icon;
                return (
                  <button
                    key={row.label}
                    type="button"
                    onClick={row.onRun}
                    className="w-full min-h-[44px] px-3 rounded-[8px] flex items-center gap-3 text-left text-[14px] row-hover"
                  >
                    <Icon size={16} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
                    <span>{row.label}</span>
                  </button>
                );
              })}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Persistent Mobile Bottom Navigation (<768px) — ALL 4 tabs switch real views! */}
      <nav
        className="flex md:hidden px-4 pt-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] items-center justify-between shrink-0"
        style={{
          backgroundColor: 'var(--t-sidebar)',
          borderTop: '1px solid var(--t-line)',
        }}
        aria-label="Mobile navigation"
      >
        <button
          type="button"
          onClick={() => navigateToView('today')}
          aria-current={view === 'today' ? 'page' : undefined}
          className="min-w-[52px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px]"
          style={{ color: view === 'today' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <CalendarCheck size={17} strokeWidth={1.5} />
          <span>Today</span>
        </button>

        <button
          type="button"
          onClick={() => navigateToView('attention')}
          aria-current={view === 'attention' ? 'page' : undefined}
          className="min-w-[52px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px] relative"
          style={{ color: view === 'attention' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <Inbox size={17} strokeWidth={1.5} />
          <span>Inbox</span>
          {attentionCount > 0 && (
            <span
              className="absolute top-1.5 right-2.5 w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: 'var(--t-accent)' }}
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => setCaptureOpen(true)}
          className="w-11 h-11 rounded-full flex items-center justify-center"
          style={{
            backgroundColor: 'var(--t-primary-bg)',
            color: 'var(--t-primary-fg)',
          }}
          aria-label="New item"
        >
          <Plus size={18} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => navigateToView('notes')}
          aria-current={view === 'notes' ? 'page' : undefined}
          className="min-w-[52px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px]"
          style={{ color: view === 'notes' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <FileText size={17} strokeWidth={1.5} />
          <span>Notes</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMoreOpen((o) => !o)}
          className="min-w-[52px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px]"
          style={{
            color:
              mobileMoreOpen ||
              view === 'academics' ||
              view === 'roadmap' ||
              view === 'canvas' ||
              view === 'projects'
                ? 'var(--t-ink-1)'
                : 'var(--t-ink-3)',
          }}
        >
          <LayoutGrid size={17} strokeWidth={1.5} />
          <span>More</span>
        </button>
      </nav>

      {/* Collapsible Slide-Over Inspector */}
      <InspectorPane
        open={inspectorOpen}
        item={selectedItem}
        projects={projects}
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
          navigateToView('notes');
        }}
      />

      {/* Global Ctrl+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        items={items}
        notes={notes}
        projects={projects}
        captures={captures}
        onClose={() => setPaletteOpen(false)}
        onNavigateView={navigateToView}
        onSelectItem={(id) => {
          setSelectedId(id);
          navigateToView('today');
          setInspectorOpen(true);
        }}
        onOpenNote={(id) => {
          commitRoute((prev) => ({ ...prev, view: 'notes', noteId: id, file: null }));
          setSidebarCollapsed(true);
          setInspectorOpen(false);
        }}
        onOpenCanvas={(id) => {
          commitRoute((prev) => ({ ...prev, view: 'canvas', canvasId: id, file: null }));
          setSidebarCollapsed(true);
          setInspectorOpen(false);
        }}
        onOpenCapture={() => setCaptureOpen(true)}
        onOpenAiConsole={(txt) => {
          setAiInitialText(txt ?? '');
          setAiModalOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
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
        rejectedOps={rejectedOps}
        stalledOps={stalledOps}
        storagePersisted={storagePersisted}
        onClose={() => setSettingsOpen(false)}
        onToggleTheme={() => setTheme((t) => (t === 'obsidian' ? 'paper' : 'obsidian'))}
        onSyncNow={() => void syncWithServer()}
        onSignOut={handleSignOut}
        onSignOutAllDevices={handleSignOutAllDevices}
        onRetryStalledOps={async () => {
          await retryStalledOps();
          await reloadLocalState();
          void syncWithServer();
        }}
        onRetryRejectedOp={async (opId) => {
          await retryRejectedOp(opId);
          await reloadLocalState();
          void syncWithServer();
        }}
        onDismissRejectedOp={async (opId) => {
          await dismissRejectedOp(opId);
          await reloadLocalState();
        }}
        onImportStarterRepos={handleImportStarterRepos}
        onClearSampleData={async () => {
          await clearSampleData();
          await reloadLocalState();
        }}
        onExportObsidianJson={() => void handleExportObsidianJson()}
      />
    </div>
  );
}
