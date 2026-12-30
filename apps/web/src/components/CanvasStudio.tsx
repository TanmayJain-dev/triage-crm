import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  Image as ImageIcon,
  Link2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  CANVAS_FOLDER,
  formatRelativeTime,
  isCanvasNote,
  parseCanvasSnapshot,
  parseChartData,
  serializeCanvasSnapshot,
} from '@triage/shared';
import type { Item, Note, Project } from '@triage/shared';
import { getDraft, getNoteById, saveDraftStrict } from '../db/dexie.ts';
import { Select } from './Select.tsx';

const CANVAS_SYNC_LIMIT_BYTES = 240_000; // Matches NoteSchema 250_000 char ceiling safely

/**
 * Extracts only the persistent `document` branch of a tldraw snapshot so camera/session
 * state never triggers sync pushes, conflicts, or viewport jumping on reload.
 */
function extractDocumentSnapshot(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const doc = raw['document'];
  if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
    return { document: doc };
  }
  if (Object.keys(raw).length === 0) return null;
  return raw;
}

function sanitizeFilename(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'triage-canvas'
  );
}

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    'triage-chart': {
      w: number;
      h: number;
      title: string;
      chartType: 'bar' | 'line' | 'pie';
      dataText: string;
      editing: boolean;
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
    editing: boolean;
  }
>;

const SERIES_COLORS = [
  'var(--t-dot-acad)',
  'var(--t-dot-eng)',
  'var(--t-dot-career)',
  'var(--t-dot-notice)',
  'var(--t-ink-2)',
  'var(--t-warn)',
];

function renderSvgChart(chartType: ChartType, raw: string) {
  const points = parseChartData(raw);
  if (points.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[11px] opacity-65">
        Click Edit data to add label,value rows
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
                fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
              />
              <text x={x + barW / 2} y={128} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.72}>
                {p.label.slice(0, 8)}
              </text>
              <text x={x + barW / 2} y={y - 4} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.88}>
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
    const coords = points.map((p, idx) => ({
      x: 20 + idx * stepX,
      y: 110 - (Math.max(0, p.value) / maxVal) * 90,
      ...p,
    }));
    const pathD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    return (
      <svg viewBox="0 0 280 140" className="w-full h-full">
        <path d={pathD} fill="none" stroke="var(--t-accent)" strokeWidth="2" strokeLinecap="round" />
        {coords.map((c, idx) => (
          <g key={idx}>
            <circle cx={c.x} cy={c.y} r={3.5} fill="var(--t-accent)" />
            <text x={c.x} y={128} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.72}>
              {c.label.slice(0, 7)}
            </text>
          </g>
        ))}
      </svg>
    );
  }

  const total = points.reduce((sum, p) => sum + Math.max(0, p.value), 0) || 1;
  let cumAngle = -Math.PI / 2;
  const cx = 84;
  const cy = 70;
  const r = 50;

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
        const fill = SERIES_COLORS[idx % SERIES_COLORS.length];
        return (
          <g key={idx}>
            <path d={d} fill={fill} />
            <rect x={152} y={18 + idx * 18} width={8} height={8} rx={2} fill={fill} />
            <text x={166} y={25 + idx * 18} fontSize="9.5" fill="currentColor" opacity={0.88}>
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
    editing: T.boolean,
  };

  override getDefaultProps(): TriageChartShape['props'] {
    return {
      w: 340,
      h: 220,
      title: 'Metrics chart',
      chartType: 'bar',
      dataText: 'label,value\nDM,88\nDSA,92\nOS,79\nCOA,84',
      editing: false,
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
            className="bg-transparent text-xs font-medium flex-1 min-w-0"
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
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                updateProps({
                  editing: !shape.props.editing,
                  h: !shape.props.editing ? Math.max(shape.props.h, 290) : 220,
                })
              }
              className="px-1.5 py-0.5 rounded cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
            >
              {shape.props.editing ? 'Done' : 'Edit data'}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-[120px]">
          {renderSvgChart(shape.props.chartType, shape.props.dataText)}
        </div>

        {shape.props.editing && (
          <textarea
            value={shape.props.dataText}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => updateProps({ dataText: e.target.value })}
            rows={4}
            className="w-full rounded px-2 py-1 text-[10px] font-mono-num resize-none subtle-scroll"
            style={{
              backgroundColor: 'var(--t-surface)',
              color: 'var(--t-ink-2)',
            }}
          />
        )}
      </HTMLContainer>
    );
  }

  override getIndicatorPath(shape: TriageChartShape): Path2D {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 10);
    return path;
  }
}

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
        title: 'Linked item',
        subtitle: 'Open record',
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

export interface CanvasStudioProps {
  notes: Note[];
  notesLoaded?: boolean;
  items: Item[];
  projects: Project[];
  theme: 'obsidian' | 'paper';
  initialCanvasId?: string | null;
  onSelectCanvas?: (canvasId: string | null, mode?: 'push' | 'replace') => void;
  onCreateCanvas: (title: string) => Promise<string>;
  onSaveCanvasNote: (note: Note, patch: Partial<Note>) => Promise<void> | void;
  onDeleteCanvasNote: (note: Note) => void;
  onNavigateLinkedEntity: (entityType: 'item' | 'note' | 'project', entityId: string) => void;
}

export default function CanvasStudio({
  notes,
  notesLoaded = true,
  items,
  projects,
  theme,
  initialCanvasId,
  onSelectCanvas,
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
  const prevInitialCanvasIdRef = useRef<string | null | undefined>(initialCanvasId);
  const [search, setSearch] = useState('');
  const [sizeExceededMsg, setSizeExceededMsg] = useState<string | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [mountedEditor, setMountedEditor] = useState<Editor | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const editorRef = useRef<Editor | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const titleTimerRef = useRef<number | null>(null);
  const linkBtnRef = useRef<HTMLButtonElement | null>(null);
  const navRef = useRef(onNavigateLinkedEntity);
  navRef.current = onNavigateLinkedEntity;

  // CRITICAL: Shield persistence callbacks in refs so App re-renders never re-trigger
  // loadSnapshot() or store.listen() cleanup loops while typing/drawing!
  const onSaveRef = useRef(onSaveCanvasNote);
  onSaveRef.current = onSaveCanvasNote;

  const hydratedEditorRef = useRef<Editor | null>(null);
  const isHydratingRef = useRef<boolean>(false);
  const isDirtyRef = useRef<boolean>(false);
  const lastPersistedBodyRef = useRef<string>('');
  const persistChainRef = useRef<Promise<void>>(Promise.resolve());

  const activeCanvas =
    canvasNotes.find((n) => n.id === selectedId) ??
    (notesLoaded || canvasNotes.length > 0 ? canvasNotes[0] ?? null : null);

  const activeCanvasRef = useRef<Note | null>(activeCanvas);
  activeCanvasRef.current = activeCanvas;

  // Sync local title draft only when switching boards
  useEffect(() => {
    setDraftTitle(activeCanvas?.title ?? '');
  }, [activeCanvas?.id]);

  const shapeUtils = useMemo(
    () => [ChartCardShapeUtil, createTriageLinkShapeUtil(navRef)],
    []
  );

  // Sync only when initialCanvasId prop genuinely changes (popstate / external jump),
  // NEVER snapping back on autosave ticks or clobbering cold-load URLs before Dexie loads!
  useEffect(() => {
    if (initialCanvasId === prevInitialCanvasIdRef.current) return;
    prevInitialCanvasIdRef.current = initialCanvasId;
    if (initialCanvasId) {
      if (titleTimerRef.current && activeCanvasRef.current) {
        window.clearTimeout(titleTimerRef.current);
        titleTimerRef.current = null;
      }
      setSelectedId(initialCanvasId);
    }
  }, [initialCanvasId]);

  useEffect(() => {
    if (!selectedId && notesLoaded && canvasNotes[0]) {
      setSelectedId(canvasNotes[0].id);
    }
  }, [selectedId, notesLoaded, canvasNotes]);

  useEffect(() => {
    if (!mountedEditor) return;
    mountedEditor.user.updateUserPreferences({
      colorScheme: theme === 'obsidian' ? 'dark' : 'light',
    });
  }, [theme, mountedEditor]);

  // Serialize writes through a promise chain so rapid saves never race on stale note.version
  const enqueueBodyPersist = useCallback(
    (boardId: string, bodyMd: string, sizeBytes: number, prevBodyMd: string) => {
      persistChainRef.current = persistChainRef.current
        .then(async () => {
          const freshNote = (await getNoteById(boardId)) ?? activeCanvasRef.current;
          if (!freshNote || freshNote.id !== boardId) return;

          if (sizeBytes > CANVAS_SYNC_LIMIT_BYTES) {
            await saveDraftStrict(`canvas:${freshNote.id}:oversized`, bodyMd);
            setSizeExceededMsg(
              `Board is ${Math.round(sizeBytes / 1024)} KB (sync limit 240 KB). Kept locally — export SVG/PNG or remove large embedded images to sync.`
            );
            return;
          }

          setSizeExceededMsg(null);
          await onSaveRef.current(freshNote, { folder: CANVAS_FOLDER, bodyMd });
        })
        .catch(() => {
          isDirtyRef.current = true;
          if (lastPersistedBodyRef.current === bodyMd) {
            lastPersistedBodyRef.current = prevBodyMd;
          }
          setSizeExceededMsg('Could not save the latest canvas edit right now. Make another change or retry shortly.');
        });
    },
    []
  );

  const commitEditorSnapshot = useCallback(
    (editor: Editor, boardId: string, force = false) => {
      if (!force && !isDirtyRef.current) return;
      if (isHydratingRef.current) return;

      const rawSnapshot = getSnapshot(editor.store) as unknown as Record<string, unknown>;
      const docOnly = extractDocumentSnapshot(rawSnapshot) ?? {};
      const { bodyMd, sizeBytes } = serializeCanvasSnapshot(docOnly);

      if (!force && bodyMd === lastPersistedBodyRef.current) {
        isDirtyRef.current = false;
        return;
      }

      const prevBodyMd = lastPersistedBodyRef.current;
      lastPersistedBodyRef.current = bodyMd;
      isDirtyRef.current = false;
      enqueueBodyPersist(boardId, bodyMd, sizeBytes, prevBodyMd);
    },
    [enqueueBodyPersist]
  );

  // Hydrate EXACTLY ONCE per mounted <Tldraw> editor instance & attach clean document listener.
  // Never depends on onSaveCanvasNote or activeCanvas object identity!
  const activeBoardId = activeCanvas?.id ?? null;
  useEffect(() => {
    const editor = mountedEditor;
    if (!editor || !activeBoardId) return;

    let cancelled = false;
    isDirtyRef.current = false;
    lastPersistedBodyRef.current = '';

    const captureBaseline = () => {
      try {
        const raw = getSnapshot(editor.store) as unknown as Record<string, unknown>;
        const docOnly = extractDocumentSnapshot(raw) ?? {};
        lastPersistedBodyRef.current = serializeCanvasSnapshot(docOnly).bodyMd;
      } catch {
        lastPersistedBodyRef.current = '';
      }
    };

    if (hydratedEditorRef.current !== editor) {
      hydratedEditorRef.current = editor;
      void (async () => {
        const [fullRow, oversizedDraft] = await Promise.all([
          getNoteById(activeBoardId),
          getDraft(`canvas:${activeBoardId}:oversized`),
        ]);
        if (cancelled || editorRef.current !== editor) return;

        const sourceBody =
          oversizedDraft &&
          new Date(oversizedDraft.updatedAt).getTime() > new Date(fullRow?.updatedAt ?? 0).getTime()
            ? oversizedDraft.content
            : fullRow?.bodyMd ?? '';

        const parsed = parseCanvasSnapshot(sourceBody);
        if (parsed.ok) {
          const docOnly = extractDocumentSnapshot(parsed.snapshot);
          if (docOnly) {
            isHydratingRef.current = true;
            try {
              loadSnapshot(editor.store, docOnly as Parameters<typeof loadSnapshot>[1]);
            } catch {
              // Fresh or incompatible board stays usable instead of crashing
            } finally {
              isHydratingRef.current = false;
            }
          }
        }
        captureBaseline();
      })();
    }

    const unlisten = editor.store.listen(
      () => {
        if (isHydratingRef.current) return;
        isDirtyRef.current = true;
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          if (editorRef.current === editor) {
            commitEditorSnapshot(editor, activeBoardId);
          }
        }, 1200);
      },
      { source: 'user', scope: 'document' }
    );

    return () => {
      cancelled = true;
      unlisten();
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        // Snapshot synchronously BEFORE tldraw tears down on board switch/unmount
        if (isDirtyRef.current && !isHydratingRef.current) {
          try {
            commitEditorSnapshot(editor, activeBoardId);
          } catch {
            // Editor already disposed
          }
        }
      }
    };
  }, [activeBoardId, mountedEditor, commitEditorSnapshot]);

  const flushTitleSave = useCallback((boardId: string, nextTitle: string) => {
    if (titleTimerRef.current) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = null;
    }
    const cleaned = nextTitle.trim();
    if (!cleaned) return;
    const current = activeCanvasRef.current;
    if (!current || current.id !== boardId || current.title === cleaned) return;
    void onSaveRef.current(current, { title: cleaned });
  }, []);

  const handleSelectBoard = useCallback(
    (nextId: string, mode: 'push' | 'replace' = 'push') => {
      if (nextId === activeCanvasRef.current?.id) return;
      if (titleTimerRef.current && activeCanvasRef.current) {
        flushTitleSave(activeCanvasRef.current.id, draftTitle);
      }
      prevInitialCanvasIdRef.current = nextId;
      setSelectedId(nextId);
      onSelectCanvas?.(nextId, mode);
    },
    [draftTitle, flushTitleSave, onSelectCanvas]
  );

  const handleInsertChart = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const center = editor.getViewportPageBounds().center;
    editor.createShape({
      id: createShapeId(),
      type: 'triage-chart',
      x: center.x - 170,
      y: center.y - 110,
      props: {
        w: 340,
        h: 220,
        title: 'Study & project metrics',
        chartType: 'bar',
        dataText: 'label,value\nUnit 1,85\nUnit 2,92\nUnit 3,78\nUnit 4,88',
        editing: false,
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
    editor.createShape({
      id: createShapeId(),
      type: 'triage-link',
      x: center.x - 120,
      y: center.y - 40,
      props: { w: 240, h: 78, entityType, entityId, title, subtitle },
    });
    setLinkPickerOpen(false);
  };

  const handleExportSvg = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const ids = Array.from(editor.getCurrentPageShapeIds());
    if (ids.length === 0) {
      setSizeExceededMsg('Add something to the board before exporting.');
      return;
    }
    try {
      const result = await editor.getSvgString(ids, { background: true });
      if (!result) {
        setSizeExceededMsg('Could not generate SVG export.');
        return;
      }
      const blob = new Blob([result.svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeFilename(activeCanvas?.title || 'triage-canvas')}.svg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setSizeExceededMsg('Could not export SVG for this board.');
    }
  };

  const handleExportPng = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const ids = Array.from(editor.getCurrentPageShapeIds());
    if (ids.length === 0) {
      setSizeExceededMsg('Add something to the board before exporting.');
      return;
    }
    try {
      const { blob } = await editor.toImage(ids, { format: 'png', background: true, scale: 2 });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeFilename(activeCanvas?.title || 'triage-canvas')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Fallback to SVG if PNG rasterization is unavailable
      await handleExportSvg();
    }
  };

  const filteredCanvases = canvasNotes.filter(
    (c) => !search.trim() || c.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  const linkPopoverPos = linkBtnRef.current?.getBoundingClientRect();

  return (
    <div className="flex h-full min-h-0">
      {/* Desktop multi-canvas switcher */}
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
                placeholder="Boards..."
                aria-label="Search boards"
                className="bg-transparent w-full"
                style={{ color: 'var(--t-ink-1)' }}
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                if (titleTimerRef.current && activeCanvasRef.current) {
                  flushTitleSave(activeCanvasRef.current.id, draftTitle);
                }
                const id = await onCreateCanvas(`Board ${canvasNotes.length + 1}`);
                prevInitialCanvasIdRef.current = id;
                setSelectedId(id);
                onSelectCanvas?.(id, 'push');
              }}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              title="New board"
              aria-label="New board"
            >
              <Plus size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto subtle-scroll p-2 space-y-0.5">
          {filteredCanvases.map((c) => {
            const active = c.id === activeCanvas?.id;
            const confirming = confirmDeleteId === c.id;
            return (
              <div
                key={c.id}
                className="group px-2.5 py-2 rounded-[6px] flex items-center justify-between gap-2 row-hover"
                style={{ backgroundColor: active ? 'var(--t-active)' : 'transparent' }}
              >
                <button
                  type="button"
                  onClick={() => handleSelectBoard(c.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="text-[13px] truncate" style={{ color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)' }}>
                    {c.title}
                  </div>
                  <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {formatRelativeTime(c.updatedAt)}
                  </div>
                </button>
                {confirming ? (
                  <button
                    type="button"
                    onClick={() => {
                      const wasActive = c.id === activeCanvas?.id;
                      if (wasActive && titleTimerRef.current) {
                        window.clearTimeout(titleTimerRef.current);
                        titleTimerRef.current = null;
                      }
                      const fallback = canvasNotes.find((n) => n.id !== c.id)?.id ?? null;
                      onDeleteCanvasNote(c);
                      setConfirmDeleteId(null);
                      if (wasActive) {
                        prevInitialCanvasIdRef.current = fallback;
                        setSelectedId(fallback ?? '');
                        onSelectCanvas?.(fallback, 'replace');
                      }
                    }}
                    className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer shrink-0"
                    style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                  >
                    Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(c.id)}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 cursor-pointer"
                    style={{ color: 'var(--t-ink-3)' }}
                    title="Delete board"
                    aria-label={`Delete ${c.title}`}
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Canvas Workspace */}
      <div className="flex-1 min-w-0 flex flex-col h-full relative">
        {activeCanvas ? (
          <>
            <div
              className="min-h-10 px-3 md:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
              style={{ borderBottom: '1px solid var(--t-line)', backgroundColor: 'var(--t-bg)' }}
            >
              {/* Mobile board picker + rename + new/delete */}
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {canvasNotes.length > 1 && (
                  <Select
                    value={activeCanvas.id}
                    onChange={(nextId) => handleSelectBoard(nextId)}
                    options={canvasNotes.map((c) => ({ value: c.id, label: c.title }))}
                    ariaLabel="Select board"
                    size="sm"
                    className="md:hidden max-w-[140px]"
                  />
                )}

                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDraftTitle(nextVal);
                    if (titleTimerRef.current) window.clearTimeout(titleTimerRef.current);
                    titleTimerRef.current = window.setTimeout(() => {
                      flushTitleSave(activeCanvas.id, nextVal);
                    }, 700);
                  }}
                  onBlur={() => flushTitleSave(activeCanvas.id, draftTitle)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  className="bg-transparent text-xs font-medium min-w-0 flex-1"
                  style={{ color: 'var(--t-ink-1)' }}
                  aria-label="Board title"
                />
              </div>

              <div className="flex items-center gap-1.5 text-xs shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    if (titleTimerRef.current && activeCanvasRef.current) {
                      flushTitleSave(activeCanvasRef.current.id, draftTitle);
                    }
                    const id = await onCreateCanvas(`Board ${canvasNotes.length + 1}`);
                    prevInitialCanvasIdRef.current = id;
                    setSelectedId(id);
                    onSelectCanvas?.(id, 'push');
                  }}
                  className="md:hidden h-7 px-2 rounded-[6px] flex items-center gap-1 cursor-pointer"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  <Plus size={12} strokeWidth={1.75} />
                  <span>New</span>
                </button>

                {confirmDeleteId === activeCanvas.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (titleTimerRef.current) {
                        window.clearTimeout(titleTimerRef.current);
                        titleTimerRef.current = null;
                      }
                      const fallback = canvasNotes.find((n) => n.id !== activeCanvas.id)?.id ?? null;
                      onDeleteCanvasNote(activeCanvas);
                      setConfirmDeleteId(null);
                      prevInitialCanvasIdRef.current = fallback;
                      setSelectedId(fallback ?? '');
                      onSelectCanvas?.(fallback, 'replace');
                    }}
                    className="md:hidden h-7 px-2 rounded-[6px] text-[11px] font-medium cursor-pointer"
                    style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                  >
                    Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(activeCanvas.id)}
                    className="md:hidden h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-3)' }}
                    aria-label={`Delete ${activeCanvas.title}`}
                    title="Delete board"
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleInsertChart}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <BarChart3 size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">Chart</span>
                </button>

                <button
                  ref={linkBtnRef}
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
                  onClick={() => void handleExportPng()}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <ImageIcon size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">PNG</span>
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

            {sizeExceededMsg && (
              <div
                className="px-4 py-2 text-xs flex items-center gap-2 shrink-0"
                style={{
                  backgroundColor: 'var(--t-elevated)',
                  borderBottom: '1px solid var(--t-line)',
                  color: 'var(--t-warn)',
                }}
              >
                <AlertTriangle size={13} strokeWidth={1.5} className="shrink-0" />
                <span>{sizeExceededMsg}</span>
              </div>
            )}

            {/* Portal Link record popover to document.body (z-[2000]) so tldraw style panel never covers it */}
            {linkPickerOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  className="fixed inset-0 z-[2000]"
                  onClick={() => setLinkPickerOpen(false)}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="fixed w-72 max-h-80 overflow-y-auto subtle-scroll rounded-[8px] p-2 space-y-1 text-xs"
                    style={{
                      top: (linkPopoverPos?.bottom ?? 56) + 6,
                      right: Math.max(12, window.innerWidth - (linkPopoverPos?.right ?? window.innerWidth - 16)),
                      backgroundColor: 'var(--t-elevated)',
                      border: '1px solid var(--t-line-strong)',
                      boxShadow: 'var(--t-shadow-modal)',
                      color: 'var(--t-ink-1)',
                    }}
                  >
                    <div className="px-2 py-1 text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
                      Link a Triage record
                    </div>
                    {items.slice(0, 8).map((i) => (
                      <button
                        key={i.id}
                        type="button"
                        onClick={() => handleInsertLink('item', i.id, i.title, `${i.bucket} · ${i.status}`)}
                        className="w-full px-2 py-1.5 rounded text-left row-hover truncate cursor-pointer"
                      >
                        Item: {i.title}
                      </button>
                    ))}
                    {projects.slice(0, 6).map((p) => (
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
                </div>,
                document.body
              )}

            {/* tldraw Canvas — isolated stacking context keeps Page 1 / toolbars below Triage drawers; watermark untouched */}
            <div className="flex-1 min-h-0 relative isolate z-0 overflow-hidden triage-canvas-host">
              <Tldraw
                key={activeCanvas.id}
                shapeUtils={shapeUtils}
                licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
                onMount={(editor) => {
                  editorRef.current = editor;
                  editor.user.updateUserPreferences({
                    colorScheme: theme === 'obsidian' ? 'dark' : 'light',
                  });
                  setMountedEditor(editor);
                }}
              />
            </div>
          </>
        ) : !notesLoaded && initialCanvasId ? (
          <div className="flex-1 flex items-center justify-center p-8 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            Loading board...
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="text-sm font-medium">Canvas</div>
            <p className="text-xs max-w-sm m-0" style={{ color: 'var(--t-ink-3)' }}>
              Sketch architecture diagrams, annotate ideas, build quick charts, and link your tasks
              and projects on an infinite whiteboard.
            </p>
            <button
              type="button"
              onClick={async () => {
                const id = await onCreateCanvas('Architecture board');
                prevInitialCanvasIdRef.current = id;
                setSelectedId(id);
                onSelectCanvas?.(id, 'push');
              }}
              className="h-8 px-4 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              + New board
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
