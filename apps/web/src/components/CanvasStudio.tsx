import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  Tldraw,
  createShapeId,
  getSnapshot,
  loadSnapshot,
} from 'tldraw';
import type { Editor, RecordProps, TLBaseShape } from 'tldraw';
import 'tldraw/tldraw.css';
import {
  AlertTriangle,
  BarChart3,
  Download,
  ExternalLink,
  Link2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  CANVAS_FOLDER,
  isCanvasNote,
  parseCanvasSnapshot,
  parseChartData,
  serializeCanvasSnapshot,
} from '@triage/shared';
import type { Item, Note, Project } from '@triage/shared';

// ---------- Custom Shape 1: ChartCardShape (pure SVG bar / line / pie) ----------

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    'triage-chart': {
      w: number;
      h: number;
      title: string;
      chartType: 'bar' | 'line' | 'pie';
      dataText: string;
    };
    'triage-link': {
      w: number;
      h: number;
      entityType: 'item' | 'note' | 'project';
      entityId: string;
      title: string;
      subtitle: string;
    };
  }
}


type ChartType = 'bar' | 'line' | 'pie';

type TriageChartShape = TLBaseShape<
  'triage-chart',
  {
    w: number;
    h: number;
    title: string;
    chartType: ChartType;
    dataText: string;
  }
>;

const PIE_COLORS = ['#c9b896', '#8fa3b3', '#78a890', '#a89578', '#8d8b84', '#b88b7a'];

function renderSvgChart(chartType: ChartType, raw: string) {
  const points = parseChartData(raw);
  if (points.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[11px] opacity-60">
        Add CSV rows (label,value) or JSON array
      </div>
    );
  }

  const maxVal = Math.max(...points.map((p) => Math.abs(p.value)), 1);

  if (chartType === 'bar') {
    const barW = Math.max(12, Math.floor(240 / points.length) - 8);
    return (
      <svg viewBox="0 0 280 140" className="w-full h-full">
        {points.map((p, idx) => {
          const x = 18 + idx * (250 / points.length);
          const barH = Math.max(4, (Math.max(0, p.value) / maxVal) * 96);
          const y = 112 - barH;
          return (
            <g key={idx}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={3}
                fill={PIE_COLORS[idx % PIE_COLORS.length]}
              />
              <text
                x={x + barW / 2}
                y={128}
                textAnchor="middle"
                fontSize="9"
                fill="currentColor"
                opacity={0.7}
              >
                {p.label.slice(0, 8)}
              </text>
              <text
                x={x + barW / 2}
                y={y - 4}
                textAnchor="middle"
                fontSize="9"
                fill="currentColor"
                opacity={0.85}
              >
                {p.value}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  if (chartType === 'line') {
    const stepX = points.length > 1 ? 240 / (points.length - 1) : 0;
    const coords = points.map((p, idx) => {
      const x = 20 + idx * stepX;
      const y = 110 - (Math.max(0, p.value) / maxVal) * 90;
      return { x, y, ...p };
    });
    const pathD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    return (
      <svg viewBox="0 0 280 140" className="w-full h-full">
        <path d={pathD} fill="none" stroke="#c9b896" strokeWidth="2" strokeLinecap="round" />
        {coords.map((c, idx) => (
          <g key={idx}>
            <circle cx={c.x} cy={c.y} r={3.5} fill="#c9b896" />
            <text x={c.x} y={128} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.7}>
              {c.label.slice(0, 7)}
            </text>
          </g>
        ))}
      </svg>
    );
  }

  // Pie chart
  const total = points.reduce((sum, p) => sum + Math.max(0, p.value), 0) || 1;
  let cumAngle = -Math.PI / 2;
  const cx = 86;
  const cy = 70;
  const r = 52;

  return (
    <svg viewBox="0 0 280 140" className="w-full h-full">
      {points.map((p, idx) => {
        const slice = (Math.max(0, p.value) / total) * Math.PI * 2;
        const x1 = cx + r * Math.cos(cumAngle);
        const y1 = cy + r * Math.sin(cumAngle);
        cumAngle += slice;
        const x2 = cx + r * Math.cos(cumAngle);
        const y2 = cy + r * Math.sin(cumAngle);
        const largeArc = slice > Math.PI ? 1 : 0;
        const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
        const fill = PIE_COLORS[idx % PIE_COLORS.length];
        return (
          <g key={idx}>
            <path d={d} fill={fill} />
            <rect x={156} y={18 + idx * 18} width={8} height={8} rx={2} fill={fill} />
            <text x={170} y={25 + idx * 18} fontSize="9.5" fill="currentColor" opacity={0.85}>
              {p.label.slice(0, 11)} ({p.value})
            </text>
          </g>
        );
      })}
    </svg>
  );
}

class ChartCardShapeUtil extends BaseBoxShapeUtil<TriageChartShape> {
  static override type = 'triage-chart' as const;
  static override props: RecordProps<TriageChartShape> = {
    w: T.number,
    h: T.number,
    title: T.string,
    chartType: T.literalEnum('bar', 'line', 'pie'),
    dataText: T.string,
  };

  override getDefaultProps(): TriageChartShape['props'] {
    return {
      w: 340,
      h: 260,
      title: 'Attendance & Study Hours',
      chartType: 'bar',
      dataText: 'label,value\nDM,88\nDSA,92\nOS,79\nCOA,84',
    };
  }

  override component(shape: TriageChartShape) {
    const updateProps = (patch: Partial<TriageChartShape['props']>) => {
      this.editor.updateShape<TriageChartShape>({
        id: shape.id,
        type: 'triage-chart',
        props: patch,
      });
    };

    return (
      <HTMLContainer
        style={{
          width: shape.props.w,
          height: shape.props.h,
          pointerEvents: 'all',
          backgroundColor: 'var(--t-elevated)',
          color: 'var(--t-ink-1)',
          border: '1px solid var(--t-line-strong)',
          borderRadius: 10,
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          overflow: 'hidden',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <input
            type="text"
            value={shape.props.title}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => updateProps({ title: e.target.value })}
            className="bg-transparent text-xs font-medium flex-1 min-w-0 focus:outline-none"
          />
          <div className="flex items-center gap-1 text-[10px] font-mono-num">
            {(['bar', 'line', 'pie'] as ChartType[]).map((ct) => (
              <button
                key={ct}
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => updateProps({ chartType: ct })}
                className="px-1.5 py-0.5 rounded uppercase cursor-pointer"
                style={{
                  backgroundColor:
                    shape.props.chartType === ct ? 'var(--t-primary-bg)' : 'var(--t-surface)',
                  color: shape.props.chartType === ct ? 'var(--t-primary-fg)' : 'var(--t-ink-3)',
                }}
              >
                {ct}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-[110px]">{renderSvgChart(shape.props.chartType, shape.props.dataText)}</div>

        <textarea
          value={shape.props.dataText}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => updateProps({ dataText: e.target.value })}
          rows={3}
          className="w-full rounded px-2 py-1 text-[10px] font-mono-num resize-none focus:outline-none subtle-scroll"
          style={{
            backgroundColor: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
          }}
        />
      </HTMLContainer>
    );
  }

  override getIndicatorPath(shape: TriageChartShape): Path2D {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 10);
    return path;
  }
}

// ---------- Custom Shape 2: TriageLinkShape (navigates back to Item/Note/Project) ----------

type TriageLinkShape = TLBaseShape<
  'triage-link',
  {
    w: number;
    h: number;
    entityType: 'item' | 'note' | 'project';
    entityId: string;
    title: string;
    subtitle: string;
  }
>;

function createTriageLinkShapeUtil(
  onNavigateRef: React.MutableRefObject<(entityType: 'item' | 'note' | 'project', entityId: string) => void>
) {
  return class TriageLinkShapeUtil extends BaseBoxShapeUtil<TriageLinkShape> {
    static override type = 'triage-link' as const;
    static override props: RecordProps<TriageLinkShape> = {
      w: T.number,
      h: T.number,
      entityType: T.literalEnum('item', 'note', 'project'),
      entityId: T.string,
      title: T.string,
      subtitle: T.string,
    };

    override getDefaultProps(): TriageLinkShape['props'] {
      return {
        w: 240,
        h: 78,
        entityType: 'item',
        entityId: '',
        title: 'Linked Triage record',
        subtitle: 'Click to open',
      };
    }

    override component(shape: TriageLinkShape) {
      return (
        <HTMLContainer
          style={{
            width: shape.props.w,
            height: shape.props.h,
            pointerEvents: 'all',
            backgroundColor: 'var(--t-elevated)',
            color: 'var(--t-ink-1)',
            border: '1px solid var(--t-line-strong)',
            borderRadius: 8,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num uppercase">
            <span style={{ color: 'var(--t-ink-3)' }}>{shape.props.entityType}</span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onNavigateRef.current(shape.props.entityType, shape.props.entityId)}
              className="flex items-center gap-1 cursor-pointer"
              style={{ color: 'var(--t-ink-1)' }}
            >
              <span>Open</span>
              <ExternalLink size={10} strokeWidth={1.5} />
            </button>
          </div>
          <div className="text-xs font-medium truncate">{shape.props.title}</div>
          <div className="text-[11px] truncate" style={{ color: 'var(--t-ink-3)' }}>
            {shape.props.subtitle}
          </div>
        </HTMLContainer>
      );
    }

    override getIndicatorPath(shape: TriageLinkShape): Path2D {
      const path = new Path2D();
      path.roundRect(0, 0, shape.props.w, shape.props.h, 8);
      return path;
    }
  };
}

// ---------- Main CanvasStudio Component ----------

export interface CanvasStudioProps {
  notes: Note[];
  items: Item[];
  projects: Project[];
  theme: 'obsidian' | 'paper';
  initialCanvasId?: string | null;
  onCreateCanvas: (title: string) => Promise<string>;
  onSaveCanvasNote: (note: Note, patch: Partial<Note>) => void;
  onDeleteCanvasNote: (note: Note) => void;
  onNavigateLinkedEntity: (entityType: 'item' | 'note' | 'project', entityId: string) => void;
}

export default function CanvasStudio({
  notes,
  items,
  projects,
  theme,
  initialCanvasId,
  onCreateCanvas,
  onSaveCanvasNote,
  onDeleteCanvasNote,
  onNavigateLinkedEntity,
}: CanvasStudioProps) {
  const canvasNotes = useMemo(
    () => notes.filter((n) => !n.deletedAt && isCanvasNote(n)),
    [notes]
  );

  const [selectedId, setSelectedId] = useState<string>(
    initialCanvasId || canvasNotes[0]?.id || ''
  );
  const [search, setSearch] = useState('');
  const [titleDraft, setTitleDraft] = useState(
    canvasNotes.find((n) => n.id === (initialCanvasId || canvasNotes[0]?.id))?.title ?? ''
  );
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'local_saved' | 'warn_size' | 'blocked_size'>('idle');
  const [sizeBytes, setSizeBytes] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [editorReady, setEditorReady] = useState(false);

  const editorRef = useRef<Editor | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const titleTimerRef = useRef<number | null>(null);
  const pendingNoteRef = useRef<Note | null>(null);
  const pendingTitleRef = useRef<{ note: Note; title: string } | null>(null);
  const isHydratingRef = useRef(false);
  const navRef = useRef(onNavigateLinkedEntity);
  navRef.current = onNavigateLinkedEntity;

  const shapeUtils = useMemo(
    () => [ChartCardShapeUtil, createTriageLinkShapeUtil(navRef)],
    []
  );

  useEffect(() => {
    if (initialCanvasId && canvasNotes.some((n) => n.id === initialCanvasId)) {
      setSelectedId(initialCanvasId);
    } else if (!selectedId && canvasNotes[0]) {
      setSelectedId(canvasNotes[0].id);
    }
  }, [initialCanvasId, canvasNotes, selectedId]);

  const activeCanvas =
    canvasNotes.find((n) => n.id === selectedId) ?? canvasNotes[0] ?? null;

  // Sync tldraw dark/light preference with Triage theme
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.user.updateUserPreferences({
      colorScheme: theme === 'obsidian' ? 'dark' : 'light',
    });
  }, [theme, editorReady]);

  // Sync editable title input when active canvas switches
  useEffect(() => {
    setTitleDraft(activeCanvas?.title ?? '');
    setConfirmDeleteId(null);
    setSaveState('idle');
    setLoadError(null);
  }, [activeCanvas?.id]);

  // Persist snapshot immediately (used by debounce timer AND flush on switch/unmount/pagehide)
  const commitSnapshotNow = useCallback(
    (note: Note) => {
      const editor = editorRef.current;
      if (!editor) return;
      try {
        const rawSnapshot = getSnapshot(editor.store) as unknown as Record<string, unknown>;
        const { bodyMd, sizeBytes: bytes, exceedsWarnLimit, exceedsHardLimit } =
          serializeCanvasSnapshot(rawSnapshot);
        setSizeBytes(bytes);
        if (exceedsHardLimit) {
          // NEVER enqueue an oversized note that NoteSchema (250k chars) would reject!
          setSaveState('blocked_size');
          return;
        }
        setSaveState(exceedsWarnLimit ? 'warn_size' : 'local_saved');
        onSaveCanvasNote(note, { folder: CANVAS_FOLDER, bodyMd });
      } catch {
        setSaveState('blocked_size');
      }
    },
    [onSaveCanvasNote]
  );

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = pendingNoteRef.current;
    if (target) {
      pendingNoteRef.current = null;
      commitSnapshotNow(target);
    }
    if (titleTimerRef.current) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = null;
    }
    const pendingTitle = pendingTitleRef.current;
    if (pendingTitle) {
      pendingTitleRef.current = null;
      onSaveCanvasNote(pendingTitle.note, { title: pendingTitle.title.trim() || 'Untitled canvas' });
    }
  }, [commitSnapshotNow, onSaveCanvasNote]);

  // Persist current tldraw store snapshot into active Canvas note (debounced 900 ms)
  const schedulePersist = useCallback(
    (note: Note) => {
      if (isHydratingRef.current) return;
      pendingNoteRef.current = note;
      setSaveState('pending');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        pendingNoteRef.current = null;
        commitSnapshotNow(note);
      }, 900);
    },
    [commitSnapshotNow]
  );

  // Attach change listener to editor for active canvas + flush on switch/unmount/tab hide
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !activeCanvas) return;

    const parsed = parseCanvasSnapshot(activeCanvas.bodyMd);
    if (parsed.ok) {
      isHydratingRef.current = true;
      try {
        loadSnapshot(editor.store, parsed.snapshot as Parameters<typeof loadSnapshot>[1]);
      } catch {
        setLoadError('Could not load saved snapshot schema; started fresh.');
      } finally {
        isHydratingRef.current = false;
      }
    } else if (parsed.error !== 'EMPTY_CANVAS_BODY') {
      setLoadError(`Snapshot rejected (${parsed.error}).`);
    }

    const unlisten = editor.store.listen(
      () => {
        schedulePersist(activeCanvas);
      },
      { source: 'user', scope: 'document' }
    );

    const handlePageHide = () => flushPendingSave();
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      unlisten();
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushPendingSave();
    };
  }, [activeCanvas?.id, editorReady, schedulePersist, flushPendingSave]);

  const handleInsertChart = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const center = editor.getViewportPageBounds().center;
    const count = editor.getCurrentPageShapeIds().size;
    const dx = (count % 5) * 44 - 88;
    const dy = Math.floor((count % 10) / 5) * 40;
    editor.createShape({
      id: createShapeId(),
      type: 'triage-chart',
      x: center.x - 170 + (count === 0 ? 0 : dx),
      y: center.y - 130 + (count === 0 ? 0 : dy),
      props: {
        w: 340,
        h: 260,
        title: 'Study & Project Metrics',
        chartType: 'bar',
        dataText: 'label,value\nUnit 1,85\nUnit 2,92\nUnit 3,78\nUnit 4,88',
      },
    });
  };

  const handleInsertLink = (
    entityType: 'item' | 'note' | 'project',
    entityId: string,
    title: string,
    subtitle: string
  ) => {
    const editor = editorRef.current;
    if (!editor) return;
    const center = editor.getViewportPageBounds().center;
    const count = editor.getCurrentPageShapeIds().size;
    const dx = count === 0 ? 0 : ((count % 4) - 1) * 48 + 180;
    const dy = count === 0 ? 0 : (count % 4) * 32 - 40;
    editor.createShape({
      id: createShapeId(),
      type: 'triage-link',
      x: center.x - 120 + dx,
      y: center.y - 40 + dy,
      props: { w: 240, h: 78, entityType, entityId, title, subtitle },
    });
    setLinkPickerOpen(false);
  };

  const handleExportSvg = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const ids = Array.from(editor.getCurrentPageShapeIds());
    if (ids.length === 0) return;
    const result = await editor.getSvgString(ids, { background: true });
    if (!result) return;
    const blob = new Blob([result.svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (activeCanvas?.title || 'triage-canvas')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'triage-canvas';
    a.download = `${safeName}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const filteredCanvases = canvasNotes.filter(
    (c) => !search.trim() || c.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="flex h-full min-h-0">
      {/* Slim multi-canvas switcher */}
      <aside
        className="w-[216px] shrink-0 hidden md:flex flex-col h-full"
        style={{ borderRight: '1px solid var(--t-line)', backgroundColor: 'var(--t-sidebar)' }}
      >
        <div className="p-3 space-y-2" style={{ borderBottom: '1px solid var(--t-line)' }}>
          <div className="flex items-center gap-1.5">
            <div
              className="flex-1 h-7 px-2 rounded-[6px] flex items-center gap-1.5 text-xs"
              style={{ backgroundColor: 'var(--t-surface)' }}
            >
              <Search size={12} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Canvases..."
                className="bg-transparent w-full focus:outline-none"
                style={{ color: 'var(--t-ink-1)' }}
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                const id = await onCreateCanvas(`Canvas ${canvasNotes.length + 1}`);
                setSelectedId(id);
              }}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              title="New canvas"
            >
              <Plus size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto subtle-scroll p-2 space-y-0.5">
          {filteredCanvases.length === 0 ? (
            <div className="px-2.5 py-6 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
              {search.trim() ? `No canvases match "${search.trim()}"` : 'No canvases yet.'}
            </div>
          ) : (
            filteredCanvases.map((c) => {
              const active = c.id === activeCanvas?.id;
              const confirming = confirmDeleteId === c.id;
              return (
                <div
                  key={c.id}
                  className="group px-1.5 py-1 rounded-[6px] flex items-center justify-between gap-1 row-hover"
                  style={{ backgroundColor: active ? 'var(--t-active)' : 'transparent' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      flushPendingSave();
                      setSelectedId(c.id);
                    }}
                    className="flex-1 min-w-0 px-1 py-1 text-left cursor-pointer"
                  >
                    <div className="text-[13px] truncate" style={{ color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)' }}>
                      {c.title}
                    </div>
                    <div className="text-[10px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      v{c.version}
                    </div>
                  </button>
                  {confirming ? (
                    <div className="flex items-center gap-1 shrink-0 text-[10px]">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteCanvasNote(c);
                        }}
                        className="px-1.5 py-0.5 rounded font-medium cursor-pointer"
                        style={{ backgroundColor: 'var(--t-danger)', color: '#fff' }}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1 py-0.5 rounded cursor-pointer"
                        style={{ color: 'var(--t-ink-3)' }}
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.id)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                      title="Delete canvas"
                      aria-label={`Delete canvas ${c.title}`}
                    >
                      <Trash2 size={12} strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Canvas Workspace */}
      <div className="flex-1 min-w-0 flex flex-col h-full relative">
        {activeCanvas ? (
          <>
            <div
              className="h-10 px-3 md:px-4 flex items-center justify-between gap-2 shrink-0"
              style={{ borderBottom: '1px solid var(--t-line)', backgroundColor: 'var(--t-bg)' }}
            >
              {/* Mobile canvas switcher (< md) */}
              <select
                value={activeCanvas.id}
                onChange={(e) => {
                  flushPendingSave();
                  setSelectedId(e.target.value);
                }}
                aria-label="Switch canvas"
                className="md:hidden h-7 max-w-[130px] px-1.5 rounded-[6px] text-xs"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              >
                {canvasNotes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={titleDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setTitleDraft(next);
                  pendingTitleRef.current = { note: activeCanvas, title: next };
                  if (titleTimerRef.current) window.clearTimeout(titleTimerRef.current);
                  titleTimerRef.current = window.setTimeout(() => {
                    titleTimerRef.current = null;
                    pendingTitleRef.current = null;
                    onSaveCanvasNote(activeCanvas, { title: next.trim() || 'Untitled canvas' });
                  }, 500);
                }}
                onBlur={() => flushPendingSave()}
                className="hidden md:block bg-transparent text-xs font-medium focus:outline-none min-w-0 flex-1"
                style={{ color: 'var(--t-ink-1)' }}
                aria-label="Canvas title"
              />

              <div className="flex items-center gap-1.5 text-xs shrink-0">
                {loadError && (
                  <span className="text-[11px] font-mono-num mr-1" style={{ color: 'var(--t-danger)' }}>
                    {loadError}
                  </span>
                )}
                {saveState === 'blocked_size' && (
                  <span
                    className="flex items-center gap-1 text-[11px] font-mono-num mr-1"
                    style={{ color: 'var(--t-danger)' }}
                    title="Canvas exceeds 240 KB sync ceiling (NoteSchema max 250,000 chars). Export SVG or remove embedded images."
                  >
                    <AlertTriangle size={12} strokeWidth={1.5} />
                    <span>Save blocked &gt;240 KB</span>
                  </span>
                )}
                {saveState === 'warn_size' && (
                  <span
                    className="flex items-center gap-1 text-[11px] font-mono-num mr-1"
                    style={{ color: 'var(--t-warn)' }}
                    title={`Canvas is ${Math.round(sizeBytes / 1000)} KB (hard sync limit is 240 KB).`}
                  >
                    <AlertTriangle size={12} strokeWidth={1.5} />
                    <span>{Math.round(sizeBytes / 1000)} KB / 240 KB</span>
                  </span>
                )}
                {saveState === 'pending' && (
                  <span className="hidden sm:inline text-[11px] font-mono-num mr-1" style={{ color: 'var(--t-ink-3)' }}>
                    Saving…
                  </span>
                )}
                {saveState === 'local_saved' && (
                  <span className="hidden sm:inline text-[11px] font-mono-num mr-1" style={{ color: 'var(--t-ink-3)' }}>
                    Saved locally
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleInsertChart}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <BarChart3 size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">Chart card</span>
                </button>

                <button
                  type="button"
                  onClick={() => setLinkPickerOpen((o) => !o)}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <Link2 size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">Link record</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportSvg()}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <Download size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">SVG</span>
                </button>
              </div>
            </div>

            {linkPickerOpen && (
              <div
                className="absolute top-12 right-4 z-[1000] w-72 max-h-80 overflow-y-auto subtle-scroll rounded-[8px] p-2 space-y-1 text-xs"
                style={{
                  backgroundColor: 'var(--t-elevated)',
                  border: '1px solid var(--t-line-strong)',
                  boxShadow: 'var(--t-shadow-modal)',
                }}
              >
                <div className="px-2 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--t-ink-3)' }}>
                  Insert Triage link card
                </div>
                {items.slice(0, 6).map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => handleInsertLink('item', i.id, i.title, `${i.bucket} · ${i.status}`)}
                    className="w-full px-2 py-1.5 rounded text-left row-hover truncate cursor-pointer"
                  >
                    Item: {i.title}
                  </button>
                ))}
                {projects.slice(0, 5).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleInsertLink('project', p.id, p.name, p.domain)}
                    className="w-full px-2 py-1.5 rounded text-left row-hover truncate cursor-pointer"
                  >
                    Project: {p.name}
                  </button>
                ))}
              </div>
            )}

            {/* tldraw Canvas — Hobby watermark kept completely untouched! */}
            <div className="flex-1 min-h-0 relative isolate z-0">
              <Tldraw
                key={activeCanvas.id}
                shapeUtils={shapeUtils}
                licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
                onMount={(editor) => {
                  editorRef.current = editor;
                  editor.user.updateUserPreferences({
                    colorScheme: theme === 'obsidian' ? 'dark' : 'light',
                  });
                  setEditorReady((v) => !v);
                }}
              />
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="text-sm font-medium">Canvas Studio</div>
            <p className="text-xs max-w-sm m-0" style={{ color: 'var(--t-ink-3)' }}>
              Freehand ink, shapes, rich text, SVG chart cards, and linked Triage records — synced
              offline inside your Notes store with zero extra database tables.
            </p>
            <button
              type="button"
              onClick={async () => {
                const id = await onCreateCanvas('Architecture Board');
                setSelectedId(id);
              }}
              className="h-8 px-4 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              + New canvas
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
