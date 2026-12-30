import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Hand,
  Highlighter,
  Loader2,
  Lock,
  Pen,
  RotateCcw,
  Save,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { overwriteDriveFileContent } from '../lib/academics.ts';

interface PdfAnnotatorProps {
  src: string;
  fileId: string;
  fileName: string;
  downloadUrl?: string;
  onFallbackDrivePreview?: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}

type ToolMode = 'pan' | 'highlight' | 'pen' | 'text';

interface HighlightMark {
  kind: 'highlight';
  page: number; // 1-indexed
  x: number; // normalized 0..1
  y: number; // normalized 0..1 (top-down)
  w: number;
  h: number;
  color: string;
}

interface PenMark {
  kind: 'pen';
  page: number;
  points: Array<{ x: number; y: number }>; // normalized 0..1 (top-down)
  color: string;
}

interface TextMark {
  kind: 'text';
  page: number;
  x: number;
  y: number;
  text: string;
  color: string;
}

type Annotation = HighlightMark | PenMark | TextMark;

const COLORS = [
  { id: '#f5c542', label: 'Brass Yellow', rgb: [0.96, 0.77, 0.26] as const },
  { id: '#ef6b6b', label: 'Coral Red', rgb: [0.94, 0.42, 0.42] as const },
  { id: '#52c48c', label: 'Sage Green', rgb: [0.32, 0.77, 0.55] as const },
  { id: '#18181b', label: 'Ink Black', rgb: [0.09, 0.09, 0.11] as const },
];

const MAX_CANVAS_PIXELS = 4_200_000;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.5;

function clampZoom(z: number): number {
  return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) * 100) / 100;
}

function getEffectiveDpr(cssW: number, cssH: number): number {
  const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
  const area = cssW * cssH;
  if (area <= 0) return baseDpr;
  return Math.max(0.5, Math.min(baseDpr, Math.sqrt(MAX_CANVAS_PIXELS / area)));
}

function isCancelledError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'RenderingCancelledException' || err.name === 'AbortException')
  );
}

export function PdfAnnotator({
  src,
  fileId,
  fileName,
  downloadUrl,
  onFallbackDrivePreview,
  onSaved,
  onError,
}: PdfAnnotatorProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const rawBytesRef = useRef<Uint8Array | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const renderGenRef = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [activePassword, setActivePassword] = useState<string | undefined>(undefined);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [numPages, setNumPages] = useState(1);
  const [pageNum, setPageNum] = useState(1);
  const [containerWidth, setContainerWidth] = useState(600);
  const [zoom, setZoom] = useState(1);
  const [canvasSize, setCanvasSize] = useState({ w: 320, h: 452 });

  const [tool, setTool] = useState<ToolMode>('highlight');
  const [color, setColor] = useState<string>(COLORS[0]!.id);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [draftHighlight, setDraftHighlight] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draftPen, setDraftPen] = useState<Array<{ x: number; y: number }> | null>(null);
  const [pendingText, setPendingText] = useState<{ x: number; y: number; value: string } | null>(null);

  // Measure actual stage width so PDF never overflows inside narrow panes or phones
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let timer: number | null = null;
    const measure = () => {
      const pad = window.innerWidth < 640 ? 20 : 36;
      const next = Math.max(240, Math.min(920, Math.floor(el.clientWidth - pad)));
      setContainerWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
    };
    measure();
    const ro = new ResizeObserver(() => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(measure, 100);
    });
    ro.observe(el);
    return () => {
      if (timer) window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [loading, loadError]);

  // Load PDF once using bundled self-hosted pdfjs worker
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPasswordNeeded(false);

    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }
    if (loadingTaskRef.current) {
      void loadingTaskRef.current.destroy();
      loadingTaskRef.current = null;
    }
    pdfDocRef.current = null;

    void (async () => {
      try {
        const [res, pdfjs] = await Promise.all([
          fetch(src, { credentials: 'include' }),
          import('pdfjs-dist'),
        ]);
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          throw new Error('AUTH_EXPIRED');
        }
        if (res.status === 404) {
          throw new Error('NOT_FOUND');
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const bytes = new Uint8Array(buf);
        rawBytesRef.current = bytes;

        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }

        // Pass a copy so pdfjs worker transfer doesn't detach rawBytesRef needed by pdf-lib
        const loadingTask = pdfjs.getDocument({
          data: bytes.slice(),
          password: activePassword,
          useSystemFonts: true,
          verbosity: pdfjs.VerbosityLevel.ERRORS,
        });
        loadingTaskRef.current = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setPageNum(1);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (err && typeof err === 'object' && (err as { name?: string }).name === 'PasswordException') {
          setPasswordNeeded(true);
          setLoading(false);
          return;
        }
        const msg =
          err instanceof Error && err.message === 'AUTH_EXPIRED'
            ? 'Session or Google Drive access expired. Reconnect or try Drive preview.'
            : err instanceof Error && err.message === 'NOT_FOUND'
              ? 'This PDF could not be found in Google Drive.'
              : 'Could not open PDF for annotation. Try Read or Drive mode.';
        setLoadError(msg);
        setLoading(false);
        onErrorRef.current(msg);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (loadingTaskRef.current) {
        void loadingTaskRef.current.destroy();
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;
      rawBytesRef.current = null;
      const c = baseCanvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    };
  }, [src, activePassword, reloadNonce]);

  // Render strictly 1 page at a time with DPR sharpness & cancellation guard
  const renderPage = useCallback(
    async (num: number) => {
      const doc = pdfDocRef.current;
      const canvas = baseCanvasRef.current;
      if (!doc || !canvas) return;

      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }

      const gen = ++renderGenRef.current;
      setRendering(true);
      let pageCleanup: (() => void) | null = null;
      try {
        const page = await doc.getPage(num);
        pageCleanup = () => page.cleanup();
        if (pdfDocRef.current !== doc || renderGenRef.current !== gen) return;

        const baseVp = page.getViewport({ scale: 1 });
        const targetCssW = Math.max(240, Math.floor(containerWidth * zoom));
        const scale = targetCssW / Math.max(1, baseVp.width);
        const viewport = page.getViewport({ scale });

        setCanvasSize({ w: viewport.width, h: viewport.height });

        const dpr = getEffectiveDpr(viewport.width, viewport.height);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = '100%';
        canvas.style.height = '100%';

        const task = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          background: 'rgb(255,255,255)',
        });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) renderTaskRef.current = null;
      } catch (err) {
        if (!isCancelledError(err) && renderGenRef.current === gen) {
          onErrorRef.current('Could not render this PDF page.');
        }
      } finally {
        pageCleanup?.();
        if (renderGenRef.current === gen) setRendering(false);
      }
    },
    [containerWidth, zoom]
  );

  useEffect(() => {
    if (!loading && !loadError && !passwordNeeded && pdfDocRef.current) {
      void renderPage(pageNum);
    }
  }, [loading, loadError, passwordNeeded, pageNum, renderPage]);

  const toNorm = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool === 'pan' || e.button !== 0) return;
    const p = toNorm(e.clientX, e.clientY);
    if (tool === 'text') {
      setPendingText({ x: p.x, y: p.y, value: '' });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'highlight') {
      setDraftHighlight({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    } else if (tool === 'pen') {
      setDraftPen([p]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftHighlight && !draftPen) return;
    const p = toNorm(e.clientX, e.clientY);
    if (draftHighlight) {
      setDraftHighlight((prev) => (prev ? { ...prev, x1: p.x, y1: p.y } : null));
    } else if (draftPen) {
      setDraftPen((prev) => (prev ? [...prev, p] : [p]));
    }
  };

  const handlePointerUp = () => {
    if (draftHighlight) {
      const x = Math.min(draftHighlight.x0, draftHighlight.x1);
      const y = Math.min(draftHighlight.y0, draftHighlight.y1);
      const w = Math.abs(draftHighlight.x1 - draftHighlight.x0);
      const h = Math.abs(draftHighlight.y1 - draftHighlight.y0);
      if (w > 0.01 && h > 0.008) {
        setAnnotations((prev) => [...prev, { kind: 'highlight', page: pageNum, x, y, w, h, color }]);
      }
      setDraftHighlight(null);
    } else if (draftPen && draftPen.length > 1) {
      setAnnotations((prev) => [...prev, { kind: 'pen', page: pageNum, points: draftPen, color }]);
      setDraftPen(null);
    } else {
      setDraftPen(null);
    }
  };

  const handleCommitText = () => {
    if (!pendingText || !pendingText.value.trim()) {
      setPendingText(null);
      return;
    }
    setAnnotations((prev) => [
      ...prev,
      { kind: 'text', page: pageNum, x: pendingText.x, y: pendingText.y, text: pendingText.value.trim(), color },
    ]);
    setPendingText(null);
  };

  const handleSaveToDrive = async () => {
    if (!rawBytesRef.current || annotations.length === 0) return;
    if (activePassword) {
      onError('Saving annotations onto a password-protected PDF is not supported yet.');
      return;
    }
    setSaving(true);
    try {
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.load(rawBytesRef.current.slice());
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const pages = pdfDoc.getPages();

      const colorRgb = (hex: string) => {
        const found = COLORS.find((c) => c.id === hex)?.rgb ?? [0.96, 0.77, 0.26];
        return rgb(found[0], found[1], found[2]);
      };

      for (const ann of annotations) {
        const page = pages[ann.page - 1];
        if (!page) continue;
        const { width, height } = page.getSize();
        if (ann.kind === 'highlight') {
          page.drawRectangle({
            x: ann.x * width,
            y: height - (ann.y + ann.h) * height,
            width: ann.w * width,
            height: ann.h * height,
            color: colorRgb(ann.color),
            opacity: 0.34,
          });
        } else if (ann.kind === 'pen') {
          for (let i = 1; i < ann.points.length; i++) {
            const a = ann.points[i - 1]!;
            const b = ann.points[i]!;
            page.drawLine({
              start: { x: a.x * width, y: height - a.y * height },
              end: { x: b.x * width, y: height - b.y * height },
              thickness: 2,
              color: colorRgb(ann.color),
              opacity: 0.9,
            });
          }
        } else if (ann.kind === 'text') {
          page.drawText(ann.text, {
            x: ann.x * width,
            y: Math.max(8, height - ann.y * height - 11),
            size: 11,
            font,
            color: colorRgb(ann.color),
          });
        }
      }

      const outBytes = await pdfDoc.save();
      const upload = await overwriteDriveFileContent(
        fileId,
        new Blob([outBytes.slice()], { type: 'application/pdf' }),
        'application/pdf'
      );
      setSaving(false);
      if (!upload.ok) {
        onError(`Could not save annotated PDF (${upload.error ?? 'error'}).`);
        return;
      }
      setAnnotations([]);
      onSaved();
    } catch (err) {
      setSaving(false);
      const msg =
        err instanceof Error && /WinAnsi/i.test(err.message)
          ? 'Use basic letters and symbols for baked PDF notes.'
          : 'Could not bake annotations into this PDF.';
      onError(msg);
    }
  };

  const pageMarks = annotations.filter((a) => a.page === pageNum);

  if (loading) {
    return (
      <div
        className="h-full flex items-center justify-center gap-2 text-xs"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-3)' }}
      >
        <Loader2 size={15} className="animate-spin" style={{ color: 'var(--t-accent)' }} />
        <span>Loading PDF pages for annotation…</span>
      </div>
    );
  }

  if (passwordNeeded) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center p-6 text-center gap-3"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
      >
        <Lock size={20} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
        <div className="text-sm font-medium">Password-protected PDF</div>
        <p className="text-xs m-0 max-w-xs" style={{ color: 'var(--t-ink-3)' }}>
          Unlock to preview pages. Saving baked annotations back to encrypted PDFs is not supported yet.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!passwordInput) return;
            setActivePassword(passwordInput);
            setReloadNonce((n) => n + 1);
          }}
          className="flex items-center gap-2 w-full max-w-xs"
        >
          <input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="PDF password"
            className="flex-1 min-w-0 h-9 px-3 rounded-[7px] text-xs outline-none"
            style={{
              backgroundColor: 'var(--t-surface)',
              border: '1px solid var(--t-line-strong)',
              color: 'var(--t-ink-1)',
            }}
          />
          <button
            type="submit"
            className="h-9 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
          >
            Unlock
          </button>
        </form>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center p-6 text-center gap-3"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
      >
        <div className="text-sm font-medium max-w-sm">{loadError}</div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="h-9 px-3.5 rounded-[7px] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
          >
            <RotateCcw size={13} strokeWidth={1.5} />
            <span>Retry</span>
          </button>
          {onFallbackDrivePreview && (
            <button
              type="button"
              onClick={onFallbackDrivePreview}
              className="h-9 px-3.5 rounded-[7px] text-xs row-hover cursor-pointer"
              style={{
                backgroundColor: 'var(--t-surface)',
                border: '1px solid var(--t-line-strong)',
                color: 'var(--t-ink-1)',
              }}
            >
              Open Drive preview
            </button>
          )}
          {downloadUrl && (
            <a
              href={downloadUrl}
              download={fileName}
              className="h-9 px-3.5 rounded-[7px] text-xs flex items-center gap-1.5 row-hover"
              style={{
                backgroundColor: 'var(--t-surface)',
                border: '1px solid var(--t-line)',
                color: 'var(--t-ink-2)',
              }}
            >
              <Download size={13} strokeWidth={1.5} />
              <span>Download</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="h-full flex flex-col min-h-0"
      style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
    >
      {/* Annotator Toolbar: cleanly wraps/scrolls on 390px with >=32px targets */}
      <div
        className="shrink-0 px-2.5 sm:px-3 py-1.5 flex flex-col gap-1.5 lg:flex-row lg:items-center lg:justify-between text-xs border-b"
        style={{ backgroundColor: 'var(--t-elevated)', borderColor: 'var(--t-line)' }}
      >
        {/* Row 1: Tools + colors + undo/clear */}
        <div className="flex items-center gap-1 overflow-x-auto subtle-scroll pb-0.5 lg:pb-0">
          {(
            [
              { id: 'pan', label: 'Pan', icon: Hand },
              { id: 'highlight', label: 'Highlight', icon: Highlighter },
              { id: 'pen', label: 'Pen', icon: Pen },
              { id: 'text', label: 'Note', icon: Type },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              className="h-8 sm:h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              style={{
                backgroundColor: tool === id ? 'var(--t-active)' : 'transparent',
                color: tool === id ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                border: tool === id ? '1px solid var(--t-line-strong)' : '1px solid transparent',
              }}
              aria-pressed={tool === id}
            >
              <Icon size={13} strokeWidth={1.5} />
              <span>{label}</span>
            </button>
          ))}

          <div className="w-px h-4 mx-1 shrink-0" style={{ backgroundColor: 'var(--t-line)' }} />

          <div className="flex items-center gap-1.5 shrink-0 px-0.5">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-label={c.label}
                onClick={() => setColor(c.id)}
                className="w-5 h-5 rounded-full cursor-pointer transition-transform shrink-0"
                style={{
                  backgroundColor: c.id,
                  outline: color === c.id ? '2px solid var(--t-ink-1)' : 'none',
                  outlineOffset: 1,
                }}
              />
            ))}
          </div>

          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
            className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35 shrink-0 ml-0.5"
            title="Undo last mark"
            aria-label="Undo"
          >
            <Undo2 size={14} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            disabled={pageMarks.length === 0}
            onClick={() => setAnnotations((prev) => prev.filter((a) => a.page !== pageNum))}
            className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35 shrink-0"
            title="Clear marks on this page"
            aria-label="Clear page"
          >
            <Eraser size={14} strokeWidth={1.5} />
          </button>
        </div>

        {/* Row 2 on mobile / right group on desktop: Zoom + Page + Save */}
        <div className="flex items-center justify-between lg:justify-end gap-1.5">
          <div className="flex items-center gap-0.5 font-mono-num">
            <button
              type="button"
              disabled={pageNum <= 1 || rendering}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Previous page"
            >
              <ChevronLeft size={15} strokeWidth={1.5} />
            </button>
            <span className="px-1 text-[11px] whitespace-nowrap">
              {pageNum} / {numPages}
            </span>
            <button
              type="button"
              disabled={pageNum >= numPages || rendering}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Next page"
            >
              <ChevronRight size={15} strokeWidth={1.5} />
            </button>

            <div className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--t-line)' }} />

            <button
              type="button"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z - 0.25))}
              className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Zoom out"
            >
              <ZoomOut size={14} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="h-8 sm:h-7 px-1.5 rounded-[6px] text-[11px] row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-2)' }}
              aria-label="Fit width"
            >
              {Math.abs(zoom - 1) < 0.01 ? 'Fit' : `${Math.round(zoom * 100)}%`}
            </button>
            <button
              type="button"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z + 0.25))}
              className="h-8 w-8 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Zoom in"
            >
              <ZoomIn size={14} strokeWidth={1.5} />
            </button>
          </div>

          <button
            type="button"
            disabled={annotations.length === 0 || saving}
            onClick={() => void handleSaveToDrive()}
            className="h-8 sm:h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} strokeWidth={1.75} />}
            <span>Save ({annotations.length})</span>
          </button>
        </div>
      </div>

      {/* Page Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 overflow-auto subtle-scroll p-3 pb-[calc(16px+env(safe-area-inset-bottom))] sm:p-5 flex justify-center items-start"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div
          className="relative rounded-[4px] overflow-hidden shrink-0"
          style={{
            width: canvasSize.w,
            height: canvasSize.h,
            backgroundColor: '#ffffff',
            border: '1px solid var(--t-line)',
            boxShadow: '0 2px 18px rgba(0,0,0,0.22)',
          }}
        >
          <canvas ref={baseCanvasRef} className="block w-full h-full" />
          <svg
            ref={overlayRef}
            viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`absolute inset-0 w-full h-full ${tool === 'pan' ? 'pointer-events-none' : 'touch-none'}`}
            style={{ cursor: tool === 'text' ? 'text' : tool === 'pan' ? 'grab' : 'crosshair' }}
          >
            {pageMarks.map((m, idx) => {
              if (m.kind === 'highlight') {
                return (
                  <rect
                    key={idx}
                    x={m.x * canvasSize.w}
                    y={m.y * canvasSize.h}
                    width={m.w * canvasSize.w}
                    height={m.h * canvasSize.h}
                    fill={m.color}
                    fillOpacity={0.34}
                    rx={2}
                  />
                );
              }
              if (m.kind === 'pen') {
                const d = m.points
                  .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x * canvasSize.w} ${pt.y * canvasSize.h}`)
                  .join(' ');
                return (
                  <path
                    key={idx}
                    d={d}
                    fill="none"
                    stroke={m.color}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              }
              return (
                <text
                  key={idx}
                  x={m.x * canvasSize.w}
                  y={m.y * canvasSize.h + 12}
                  fill={m.color}
                  fontSize={14}
                  fontFamily="IBM Plex Sans, sans-serif"
                  fontWeight={500}
                >
                  {m.text}
                </text>
              );
            })}

            {draftHighlight && (
              <rect
                x={Math.min(draftHighlight.x0, draftHighlight.x1) * canvasSize.w}
                y={Math.min(draftHighlight.y0, draftHighlight.y1) * canvasSize.h}
                width={Math.abs(draftHighlight.x1 - draftHighlight.x0) * canvasSize.w}
                height={Math.abs(draftHighlight.y1 - draftHighlight.y0) * canvasSize.h}
                fill={color}
                fillOpacity={0.3}
                rx={2}
              />
            )}

            {draftPen && draftPen.length > 1 && (
              <path
                d={draftPen
                  .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x * canvasSize.w} ${pt.y * canvasSize.h}`)
                  .join(' ')}
                fill="none"
                stroke={color}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>

          {rendering && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none"
              style={{ backgroundColor: 'rgba(255,255,255,0.55)' }}
            >
              <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-zinc-500" />
            </div>
          )}

          {pendingText && (
            <div
              className="absolute z-10 p-1 rounded-[6px] shadow-lg flex items-center gap-1"
              style={{
                left: `${Math.min(56, pendingText.x * 100)}%`,
                top: `${Math.min(86, pendingText.y * 100)}%`,
                backgroundColor: 'var(--t-elevated)',
                border: '1px solid var(--t-accent)',
              }}
            >
              <input
                autoFocus
                value={pendingText.value}
                onChange={(e) => setPendingText({ ...pendingText, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitText();
                  if (e.key === 'Escape') setPendingText(null);
                }}
                placeholder="Type note…"
                className="h-7 px-2 text-xs bg-transparent outline-none w-32 sm:w-36"
                style={{ color: 'var(--t-ink-1)' }}
              />
              <button
                type="button"
                onClick={handleCommitText}
                className="h-7 px-2.5 rounded text-[11px] font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
              >
                Add
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default PdfAnnotator;
