import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Highlighter,
  Loader2,
  Pen,
  Save,
  Type,
  Undo2,
} from 'lucide-react';
import { overwriteDriveFileContent } from '../lib/academics.ts';

interface PdfAnnotatorProps {
  src: string;
  fileId: string;
  fileName: string;
  onSaved: () => void;
  onError: (msg: string) => void;
}

type ToolMode = 'highlight' | 'pen' | 'text';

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

export function PdfAnnotator({ src, fileId, onSaved, onError }: PdfAnnotatorProps) {
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const rawBytesRef = useRef<Uint8Array | null>(null);
  const pdfDocRef = useRef<{ numPages: number; getPage: (n: number) => Promise<unknown>; destroy?: () => Promise<void> } | null>(null);

  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [numPages, setNumPages] = useState(1);
  const [pageNum, setPageNum] = useState(1);
  const [canvasSize, setCanvasSize] = useState({ w: 600, h: 800 });

  const [tool, setTool] = useState<ToolMode>('highlight');
  const [color, setColor] = useState<string>(COLORS[0]!.id);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [draftHighlight, setDraftHighlight] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draftPen, setDraftPen] = useState<Array<{ x: number; y: number }> | null>(null);
  const [pendingText, setPendingText] = useState<{ x: number; y: number; value: string } | null>(null);

  // Load PDF once using bundled self-hosted pdfjs worker
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [res, pdfjs] = await Promise.all([
          fetch(src, { credentials: 'include' }),
          import('pdfjs-dist'),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        rawBytesRef.current = bytes;

        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();

        // Pass a copy so pdfjs worker transfer doesn't detach rawBytesRef needed by pdf-lib!
        const loadingTask = pdfjs.getDocument({ data: bytes.slice() });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = {
          numPages: doc.numPages,
          getPage: (n: number) => doc.getPage(n),
          destroy: () => loadingTask.destroy(),
        };
        setNumPages(doc.numPages);
        setPageNum(1);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setLoading(false);
          onError('Could not open PDF for annotation. Try Read or Drive mode.');
        }
      }
    })();

    return () => {
      cancelled = true;
      void pdfDocRef.current?.destroy?.();
      pdfDocRef.current = null;
    };
  }, [src, onError]);

  // Render strictly 1 page at a time to keep RAM lean on 3.8 GB hardware
  const renderPage = useCallback(async (num: number) => {
    const doc = pdfDocRef.current;
    const canvas = baseCanvasRef.current;
    if (!doc || !canvas) return;
    setRendering(true);
    try {
      const page = (await doc.getPage(num)) as {
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        render: (params: { canvas: HTMLCanvasElement; viewport: { width: number; height: number } }) => { promise: Promise<void> };
      };
      const baseVp = page.getViewport({ scale: 1 });
      const targetWidth = Math.min(920, Math.max(320, window.innerWidth - 48));
      const scale = Math.min(1.6, targetWidth / baseVp.width);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      setCanvasSize({ w: canvas.width, h: canvas.height });
      await page.render({ canvas, viewport }).promise;
    } finally {
      setRendering(false);
    }
  }, []);

  useEffect(() => {
    if (!loading && pdfDocRef.current) {
      void renderPage(pageNum);
    }
  }, [loading, pageNum, renderPage]);

  const toNorm = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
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
    const p = toNorm(e.clientX, e.clientY);
    if (draftHighlight) {
      setDraftHighlight({ ...draftHighlight, x1: p.x, y1: p.y });
    } else if (draftPen) {
      setDraftPen([...draftPen, p]);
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
    } catch {
      setSaving(false);
      onError('Could not bake annotations into this PDF.');
    }
  };

  const pageMarks = annotations.filter((a) => a.page === pageNum);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
        <Loader2 size={15} className="animate-spin" />
        <span>Loading PDF pages for annotation…</span>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col" style={{ backgroundColor: '#121110' }}>
      {/* Annotator Toolbar */}
      <div
        className="shrink-0 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ backgroundColor: 'var(--t-surface)', borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'highlight', label: 'Highlight', icon: Highlighter },
              { id: 'pen', label: 'Pen', icon: Pen },
              { id: 'text', label: 'Note', icon: Type },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: tool === id ? 'var(--t-active)' : 'transparent',
                color: tool === id ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                border: tool === id ? '1px solid var(--t-line-strong)' : '1px solid transparent',
              }}
            >
              <Icon size={13} strokeWidth={1.5} />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}

          <div className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--t-line)' }} />

          <div className="flex items-center gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-label={c.label}
                onClick={() => setColor(c.id)}
                className="w-5 h-5 rounded-full cursor-pointer transition-transform"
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
            className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-40 ml-1"
            title="Undo last mark"
            aria-label="Undo"
          >
            <Undo2 size={13} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            disabled={pageMarks.length === 0}
            onClick={() => setAnnotations((prev) => prev.filter((a) => a.page !== pageNum))}
            className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-40"
            title="Clear marks on this page"
            aria-label="Clear page"
          >
            <Eraser size={13} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 font-mono-num">
            <button
              type="button"
              disabled={pageNum <= 1 || rendering}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Previous page"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="px-1 text-[11px]">
              {pageNum} / {numPages}
            </span>
            <button
              type="button"
              disabled={pageNum >= numPages || rendering}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
              aria-label="Next page"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <button
            type="button"
            disabled={annotations.length === 0 || saving}
            onClick={() => void handleSaveToDrive()}
            className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} strokeWidth={1.75} />}
            <span>Save ({annotations.length})</span>
          </button>
        </div>
      </div>

      {/* Page Stage */}
      <div className="flex-1 overflow-auto subtle-scroll p-4 flex justify-center items-start">
        <div
          className="relative shadow-2xl rounded-[4px] overflow-hidden"
          style={{ width: canvasSize.w, height: canvasSize.h, backgroundColor: '#ffffff' }}
        >
          <canvas ref={baseCanvasRef} className="block w-full h-full" />
          <svg
            ref={overlayRef}
            viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className="absolute inset-0 w-full h-full touch-none"
            style={{ cursor: tool === 'text' ? 'text' : 'crosshair' }}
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

          {pendingText && (
            <div
              className="absolute z-10 p-1 rounded-[6px] shadow-lg flex items-center gap-1"
              style={{
                left: `${Math.min(72, pendingText.x * 100)}%`,
                top: `${Math.min(88, pendingText.y * 100)}%`,
                backgroundColor: '#1a1917',
                border: '1px solid #c8a96e',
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
                className="h-6 px-2 text-xs bg-transparent text-white outline-none w-36"
              />
              <button
                type="button"
                onClick={handleCommitText}
                className="h-6 px-2 rounded text-[11px] font-medium cursor-pointer"
                style={{ backgroundColor: '#c8a96e', color: '#11100e' }}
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
