import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Maximize2,
  RotateCcw,
  Rows3,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  FAST_PDF_FULL_FETCH_LIMIT,
  getCachedResponse,
  putCachedBytes,
  resolveLocalMirrorUrl,
} from '../lib/fileCache.ts';

export interface PdfReaderProps {
  src: string;
  title: string;
  fileId?: string;
  fileVersion?: string;
  fileSizeBytes?: number;
  downloadUrl?: string;
  webViewLink?: string;
  onFallbackDrivePreview?: () => void;
  onSourceResolved?: (source: 'local-disk' | 'cache' | 'network') => void;
  onError?: (msg: string) => void;
}

type ViewMode = 'scroll' | 'page';
type ErrorKind = 'auth' | 'not_found' | 'invalid' | 'network';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const RANGE_CHUNK_SIZE = 1_048_576; // 1 MB (4x fewer Worker+Drive hops on large PDFs)
const SINGLE_MAX_PIXELS = 4_500_000;
const SCROLL_MAX_PIXELS = 3_200_000;

function clampZoom(z: number): number {
  return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) * 100) / 100;
}

function isCancelledError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'RenderingCancelledException' || err.name === 'AbortException')
  );
}

function getEffectiveDpr(cssW: number, cssH: number, maxPixels: number): number {
  const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
  const area = cssW * cssH;
  if (area <= 0) return baseDpr;
  const maxDprForArea = Math.sqrt(maxPixels / area);
  return Math.max(0.5, Math.min(baseDpr, maxDprForArea));
}

function classifyPdfError(err: unknown): { kind: ErrorKind; message: string } {
  if (err && typeof err === 'object') {
    const rec = err as { name?: string; status?: number; message?: string };
    if (rec.name === 'ResponseException') {
      if (rec.status === 401 || rec.status === 403) {
        return {
          kind: 'auth',
          message: 'Session or Google Drive access expired. Reconnect or open Drive preview.',
        };
      }
      if (rec.status === 404) {
        return {
          kind: 'not_found',
          message: 'This PDF could not be found in Google Drive (it may have been moved or deleted).',
        };
      }
    }
    if (rec.name === 'InvalidPDFException' || rec.name === 'FormatError') {
      return {
        kind: 'invalid',
        message: 'This file could not be read as a valid PDF. It may be corrupted or an unsupported format.',
      };
    }
  }
  return {
    kind: 'network',
    message: 'Could not load this PDF right now. Check your connection or try Drive preview.',
  };
}

interface ScrollPageSlotProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  defaultRatio: number;
  scrollRoot: HTMLDivElement | null;
  onRatioMeasured?: (pageNumber: number, ratio: number) => void;
  onVisibleChange: (pageNumber: number, ratio: number) => void;
}

function ScrollPageSlot({
  doc,
  pageNumber,
  containerWidth,
  zoom,
  defaultRatio,
  scrollRoot,
  onRatioMeasured,
  onVisibleChange,
}: ScrollPageSlotProps) {
  const slotRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const ratioRef = useRef(defaultRatio);

  const [nearViewport, setNearViewport] = useState(pageNumber <= 2);
  const [pageRatio, setPageRatio] = useState(defaultRatio);
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    ratioRef.current = pageRatio;
  }, [pageRatio]);

  // Mount/unmount canvas strictly when close to viewport to protect low-RAM devices
  useEffect(() => {
    const el = slotRef.current;
    if (!el || !scrollRoot) return;
    const mountObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setNearViewport(entry.isIntersecting);
      },
      { root: scrollRoot, rootMargin: '900px 0px' }
    );
    const activeObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting) {
          onVisibleChange(pageNumber, entry.intersectionRatio);
        } else {
          onVisibleChange(pageNumber, 0);
        }
      },
      { root: scrollRoot, threshold: [0, 0.25, 0.5, 0.75, 1] }
    );
    mountObs.observe(el);
    activeObs.observe(el);
    return () => {
      mountObs.disconnect();
      activeObs.disconnect();
    };
  }, [pageNumber, scrollRoot, onVisibleChange]);

  const targetCssW = Math.max(240, Math.floor(containerWidth * zoom));
  const targetCssH = Math.max(180, Math.round(targetCssW * pageRatio));

  useEffect(() => {
    if (!nearViewport) {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      return;
    }

    let cancelled = false;
    setRendering(true);
    let pageCleanup: (() => void) | null = null;

    void (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
        pageCleanup = () => page.cleanup();

        const baseVp = page.getViewport({ scale: 1 });
        const exactRatio = baseVp.height / Math.max(1, baseVp.width);
        if (Math.abs(exactRatio - ratioRef.current) > 0.01) {
          setPageRatio(exactRatio);
          onRatioMeasured?.(pageNumber, exactRatio);
        }

        const scale = targetCssW / Math.max(1, baseVp.width);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }

        const dpr = getEffectiveDpr(viewport.width, viewport.height, SCROLL_MAX_PIXELS);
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
        if (!cancelled && !isCancelledError(err)) {
          // Keep page placeholder visible; individual page errors shouldn't blank whole doc
        }
      } finally {
        pageCleanup?.();
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [doc, pageNumber, nearViewport, targetCssW, onRatioMeasured]);

  return (
    <div
      ref={slotRef}
      data-page={pageNumber}
      className="relative mx-auto rounded-[4px] overflow-hidden shrink-0"
      style={{
        width: targetCssW,
        height: targetCssH,
        backgroundColor: '#ffffff',
        border: '1px solid var(--t-line)',
        boxShadow: '0 2px 18px rgba(0,0,0,0.22)',
      }}
    >
      {nearViewport && <canvas ref={canvasRef} className="block w-full h-full" />}
      {rendering && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ backgroundColor: 'rgba(255,255,255,0.65)' }}
        >
          <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-zinc-500" />
        </div>
      )}
    </div>
  );
}

export function PdfReader({
  src,
  title,
  fileId,
  fileVersion = '',
  fileSizeBytes,
  downloadUrl,
  webViewLink,
  onFallbackDrivePreview,
  onSourceResolved,
  onError,
}: PdfReaderProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const singleCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const singleRenderTaskRef = useRef<RenderTask | null>(null);
  const visibleRatiosRef = useRef<Map<number, number>>(new Map());
  const suppressScrollSyncUntilRef = useRef(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onSourceResolvedRef = useRef(onSourceResolved);
  onSourceResolvedRef.current = onSourceResolved;

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [defaultRatio, setDefaultRatio] = useState(1.414);
  const [viewMode, setViewMode] = useState<ViewMode>('scroll');
  const [zoom, setZoom] = useState(1); // relative to fit-width
  const [containerWidth, setContainerWidth] = useState(640);
  const [singleCssSize, setSingleCssSize] = useState({ w: 320, h: 452 });
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [singleRendering, setSingleRendering] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [errorState, setErrorState] = useState<{ kind: ErrorKind; message: string } | null>(null);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [activePassword, setActivePassword] = useState<string | undefined>(undefined);

  const setScrollContainerNode = useCallback((node: HTMLDivElement | null) => {
    scrollContainerRef.current = node;
    setScrollEl(node);
  }, []);

  const prevSrcRef = useRef(src);
  useEffect(() => {
    if (prevSrcRef.current !== src) {
      prevSrcRef.current = src;
      setActivePassword(undefined);
      setPasswordInput('');
      setPasswordError(null);
      setPasswordNeeded(false);
    }
  }, [src]);

  // Track real viewport width via ResizeObserver (debounced for low-RAM responsiveness)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let timer: number | null = null;
    const measure = () => {
      const padding = window.innerWidth < 640 ? 20 : 40;
      const maxReadable = viewMode === 'page' ? 980 : 960;
      const next = Math.max(240, Math.min(maxReadable, Math.floor(el.clientWidth - padding)));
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
  }, [viewMode, doc]);

  // Load PDF document with Range streaming for HTTP URLs (falls back gracefully if 200)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadProgress(null);
    setErrorState(null);
    setPasswordNeeded(false);
    setDoc(null);
    setNumPages(0);
    visibleRatiosRef.current.clear();

    if (singleRenderTaskRef.current) {
      singleRenderTaskRef.current.cancel();
      singleRenderTaskRef.current = null;
    }
    if (loadingTaskRef.current) {
      void loadingTaskRef.current.destroy();
      loadingTaskRef.current = null;
    }

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (cancelled) return;
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }

        const isBlobOrData = src.startsWith('blob:') || src.startsWith('data:');
        let loadingTask: PDFDocumentLoadingTask;

        // Fast path 1: Local Desktop mirror (~/Triage/ via loopback HTTP 206 Range in ~1-5 ms)
        let localUrl: string | null = null;
        if (!isBlobOrData && fileId) {
          localUrl = await resolveLocalMirrorUrl(fileId, fileVersion);
        }

        if (localUrl) {
          onSourceResolvedRef.current?.('local-disk');
          loadingTask = pdfjs.getDocument({
            url: localUrl,
            rangeChunkSize: RANGE_CHUNK_SIZE,
            disableAutoFetch: false,
            disableStream: false,
            password: activePassword,
            useSystemFonts: true,
            verbosity: pdfjs.VerbosityLevel.ERRORS,
          });
        } else {
          // Fast path 2: Browser Cache API (offline & instant repeat opens)
          const cachedRes =
            !isBlobOrData && fileId ? await getCachedResponse(fileId, fileVersion) : null;

          if (cachedRes) {
            onSourceResolvedRef.current?.('cache');
            const cachedBytes = new Uint8Array(await cachedRes.arrayBuffer());
            if (cancelled) return;
            loadingTask = pdfjs.getDocument({
              data: cachedBytes,
              password: activePassword,
              useSystemFonts: true,
              verbosity: pdfjs.VerbosityLevel.ERRORS,
            });
          } else if (
            !isBlobOrData &&
            (!fileSizeBytes || fileSizeBytes <= FAST_PDF_FULL_FETCH_LIMIT)
          ) {
            // Fast path 3: Single streaming fetch for PDFs <= 8 MB (beats serial Range hops & caches offline!)
            onSourceResolvedRef.current?.('network');
            const res = await fetch(src, { credentials: 'include' });
            if (!res.ok) {
              const err = Object.assign(new Error(`HTTP ${res.status}`), {
                name: 'ResponseException',
                status: res.status,
              });
              throw err;
            }
            const buf = await res.arrayBuffer();
            if (cancelled) return;
            const bytes = new Uint8Array(buf);
            if (fileId) {
              void putCachedBytes(fileId, bytes, 'application/pdf', fileVersion);
            }
            loadingTask = pdfjs.getDocument({
              data: bytes,
              password: activePassword,
              useSystemFonts: true,
              verbosity: pdfjs.VerbosityLevel.ERRORS,
            });
          } else {
            // Large (>8 MB) uncached PDFs: 1 MB Range chunking
            onSourceResolvedRef.current?.(isBlobOrData ? 'cache' : 'network');
            loadingTask = pdfjs.getDocument({
              url: src,
              ...(isBlobOrData
                ? {}
                : {
                    withCredentials: true,
                    rangeChunkSize: RANGE_CHUNK_SIZE,
                    disableAutoFetch: true,
                    disableStream: true,
                  }),
              password: activePassword,
              useSystemFonts: true,
              verbosity: pdfjs.VerbosityLevel.ERRORS,
            });
          }
        }
        loadingTaskRef.current = loadingTask;

        loadingTask.onProgress = (progress: { loaded: number; total: number }) => {
          if (cancelled) return;
          if (progress.total > 0) {
            setLoadProgress(Math.min(100, Math.round((progress.loaded / progress.total) * 100)));
          }
        };

        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }

        // Measure page 1 aspect ratio immediately so placeholders match real proportions
        try {
          const p1 = await loadedDoc.getPage(1);
          const vp1 = p1.getViewport({ scale: 1 });
          if (!cancelled && vp1.width > 0) {
            setDefaultRatio(vp1.height / vp1.width);
          }
          p1.cleanup();
        } catch {
          // Keep A4 fallback ratio
        }

        if (cancelled) {
          void loadingTask.destroy();
          return;
        }

        setDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setPageNum(1);
        setPageInput('1');
        setPasswordError(null);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (err && typeof err === 'object' && (err as { name?: string }).name === 'PasswordException') {
          const code = (err as { code?: number }).code;
          setPasswordNeeded(true);
          setPasswordError(code === 2 ? 'Incorrect password — please try again.' : null);
          setLoading(false);
          return;
        }
        const classified = classifyPdfError(err);
        setErrorState(classified);
        setLoading(false);
        onErrorRef.current?.(classified.message);
      }
    })();

    return () => {
      cancelled = true;
      if (singleRenderTaskRef.current) {
        singleRenderTaskRef.current.cancel();
        singleRenderTaskRef.current = null;
      }
      if (loadingTaskRef.current) {
        void loadingTaskRef.current.destroy();
        loadingTaskRef.current = null;
      }
      const c = singleCanvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    };
  }, [src, fileId, fileVersion, fileSizeBytes, activePassword, reloadNonce]);

  // Single-page canvas render (strictly cancels prior renderTask before starting)
  useEffect(() => {
    if (!doc || viewMode !== 'page') return;
    let cancelled = false;
    setSingleRendering(true);
    let pageCleanup: (() => void) | null = null;

    if (singleRenderTaskRef.current) {
      singleRenderTaskRef.current.cancel();
      singleRenderTaskRef.current = null;
    }

    void (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) {
          page.cleanup();
          return;
        }
        pageCleanup = () => page.cleanup();

        const baseVp = page.getViewport({ scale: 1 });
        const targetCssW = Math.max(240, Math.floor(containerWidth * zoom));
        const scale = targetCssW / Math.max(1, baseVp.width);
        const viewport = page.getViewport({ scale });

        setSingleCssSize({ w: viewport.width, h: viewport.height });

        const canvas = singleCanvasRef.current;
        if (!canvas || cancelled) return;

        const dpr = getEffectiveDpr(viewport.width, viewport.height, SINGLE_MAX_PIXELS);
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
        singleRenderTaskRef.current = task;
        await task.promise;
        if (singleRenderTaskRef.current === task) singleRenderTaskRef.current = null;

        // Warm adjacent page metadata only (no extra canvas memory)
        if (!cancelled && pageNum < doc.numPages) {
          void doc.getPage(pageNum + 1).then((p) => p.cleanup()).catch(() => {});
        }
      } catch (err) {
        if (!cancelled && !isCancelledError(err)) {
          const classified = classifyPdfError(err);
          setErrorState(classified);
          onErrorRef.current?.(classified.message);
        }
      } finally {
        pageCleanup?.();
        if (!cancelled) setSingleRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      if (singleRenderTaskRef.current) {
        singleRenderTaskRef.current.cancel();
        singleRenderTaskRef.current = null;
      }
    };
  }, [doc, viewMode, pageNum, containerWidth, zoom]);

  const handleVisibleChange = useCallback((p: number, ratio: number) => {
    if (Date.now() < suppressScrollSyncUntilRef.current) return;
    if (ratio > 0) visibleRatiosRef.current.set(p, ratio);
    else visibleRatiosRef.current.delete(p);

    let bestPage = 0;
    let bestRatio = -1;
    visibleRatiosRef.current.forEach((r, pg) => {
      if (r > bestRatio || (r === bestRatio && pg < bestPage)) {
        bestRatio = r;
        bestPage = pg;
      }
    });
    if (bestPage > 0) {
      setPageNum(bestPage);
      setPageInput(String(bestPage));
    }
  }, []);

  const jumpToPage = useCallback(
    (next: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, Math.round(next)));
      setPageNum(clamped);
      setPageInput(String(clamped));
      if (viewMode === 'scroll') {
        suppressScrollSyncUntilRef.current = Date.now() + 450;
        const target = scrollContainerRef.current?.querySelector(`[data-page="${clamped}"]`);
        if (target instanceof HTMLElement) {
          target.scrollIntoView({ block: 'start', behavior: 'auto' });
        }
      } else if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    },
    [numPages, viewMode]
  );

  // Sync scroll position when switching from Page -> Scroll mode
  useEffect(() => {
    if (viewMode !== 'scroll' || !doc) return;
    const raf = window.requestAnimationFrame(() => {
      const target = scrollContainerRef.current?.querySelector(`[data-page="${pageNum}"]`);
      if (target instanceof HTMLElement) {
        suppressScrollSyncUntilRef.current = Date.now() + 300;
        target.scrollIntoView({ block: 'start', behavior: 'auto' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
    // Only run on mode toggle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode]);

  // Keyboard navigation
  useEffect(() => {
    if (!doc) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (viewMode === 'page') {
          e.preventDefault();
          jumpToPage(pageNum - 1);
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        if (viewMode === 'page') {
          e.preventDefault();
          jumpToPage(pageNum + 1);
        }
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => clampZoom(z + ZOOM_STEP));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => clampZoom(z - ZOOM_STEP));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, viewMode, pageNum, jumpToPage]);

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) jumpToPage(parsed);
    else setPageInput(String(pageNum));
  };

  const handleRetry = () => {
    setErrorState(null);
    setReloadNonce((n) => n + 1);
  };

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) return;
    setPasswordNeeded(false);
    setActivePassword(passwordInput);
    setReloadNonce((n) => n + 1);
  };

  // Horizontal swipe turns pages in single-page mode when fit-to-width
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (viewMode !== 'page' || zoom > 1.01 || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || viewMode !== 'page' || zoom > 1.01) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) {
      if (dx < 0 && pageNum < numPages) jumpToPage(pageNum + 1);
      else if (dx > 0 && pageNum > 1) jumpToPage(pageNum - 1);
    }
  };

  const handleRatioMeasured = useCallback((p: number, ratio: number) => {
    if (p === 1) setDefaultRatio(ratio);
  }, []);

  if (passwordNeeded) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center p-6 text-center gap-4"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
      >
        <div
          className="w-10 h-10 rounded-[10px] flex items-center justify-center"
          style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
        >
          <Lock size={18} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
        </div>
        <div className="space-y-1 max-w-sm">
          <div className="text-sm font-medium">Password-protected PDF</div>
          <p className="text-xs m-0" style={{ color: 'var(--t-ink-3)' }}>
            Enter the password to open <span className="break-all">{title}</span>.
          </p>
        </div>
        <form onSubmit={handleUnlock} className="flex items-center gap-2 w-full max-w-xs">
          <input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="PDF password"
            autoFocus
            className="flex-1 min-w-0 h-9 px-3 rounded-[7px] text-xs outline-none"
            style={{
              backgroundColor: 'var(--t-surface)',
              border: '1px solid var(--t-line-strong)',
              color: 'var(--t-ink-1)',
            }}
          />
          <button
            type="submit"
            className="h-9 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
          >
            Unlock
          </button>
        </form>
        {passwordError && (
          <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
            {passwordError}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {onFallbackDrivePreview && (
            <button
              type="button"
              onClick={onFallbackDrivePreview}
              className="h-9 px-3 rounded-[7px] text-xs row-hover cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
            >
              Open Drive preview
            </button>
          )}
          {downloadUrl && (
            <a
              href={downloadUrl}
              download={title}
              className="h-9 px-3 rounded-[7px] text-xs flex items-center gap-1.5 row-hover"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
            >
              <Download size={13} strokeWidth={1.5} />
              <span>Download</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  if (errorState) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center p-6 text-center gap-4"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
      >
        <div
          className="w-10 h-10 rounded-[10px] flex items-center justify-center"
          style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
        >
          <FileText size={18} strokeWidth={1.5} style={{ color: 'var(--t-danger)' }} />
        </div>
        <div className="space-y-1 max-w-sm">
          <div className="text-sm font-medium">Couldn&apos;t open PDF</div>
          <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--t-ink-3)' }}>
            {errorState.message}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleRetry}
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
              download={title}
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
          {webViewLink && (
            <a
              href={webViewLink}
              target="_blank"
              rel="noreferrer"
              className="h-9 px-3.5 rounded-[7px] text-xs flex items-center gap-1.5 row-hover"
              style={{
                backgroundColor: 'var(--t-surface)',
                border: '1px solid var(--t-line)',
                color: 'var(--t-ink-2)',
              }}
            >
              <ExternalLink size={13} strokeWidth={1.5} />
              <span>Drive</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="h-full flex flex-col-reverse sm:flex-col min-h-0"
      style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
    >
      {/* Reader Control Bar: bottom thumb-reach on mobile, sleek top bar on sm+ */}
      <div
        className="shrink-0 px-2 sm:px-3 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] sm:py-1.5 flex items-center justify-between gap-1.5 border-t sm:border-t-0 sm:border-b"
        style={{ backgroundColor: 'var(--t-elevated)', borderColor: 'var(--t-line)' }}
      >
        {/* Page navigation */}
        <div className="flex items-center gap-0.5 sm:gap-1 font-mono-num">
          <button
            type="button"
            disabled={loading || pageNum <= 1}
            onClick={() => jumpToPage(pageNum - 1)}
            className="h-9 w-9 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
            aria-label="Previous page"
          >
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>

          <form onSubmit={handlePageSubmit} className="flex items-center gap-1 text-[12px]">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={pageInput}
              disabled={loading || numPages <= 0}
              onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed) && parsed !== pageNum) jumpToPage(parsed);
                else setPageInput(String(pageNum || 1));
              }}
              aria-label="Page number"
              className="h-9 sm:h-7 w-10 text-center rounded-[6px] text-[12px] font-mono-num outline-none disabled:opacity-50"
              style={{
                backgroundColor: 'var(--t-surface)',
                border: '1px solid var(--t-line)',
                color: 'var(--t-ink-1)',
              }}
            />
            <span className="text-[11px] whitespace-nowrap px-0.5" style={{ color: 'var(--t-ink-3)' }}>
              / {numPages || '–'}
            </span>
          </form>

          <button
            type="button"
            disabled={loading || pageNum >= numPages}
            onClick={() => jumpToPage(pageNum + 1)}
            className="h-9 w-9 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
            aria-label="Next page"
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
        </div>

        {/* Zoom + view mode */}
        <div className="flex items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            disabled={loading || zoom <= MIN_ZOOM}
            onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
            className="h-9 w-9 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
            aria-label="Zoom out"
          >
            <ZoomOut size={15} strokeWidth={1.5} />
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => setZoom(1)}
            className="h-9 sm:h-7 min-w-[46px] px-2 rounded-[6px] text-[11px] font-mono-num row-hover cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: Math.abs(zoom - 1) < 0.01 ? 'var(--t-active)' : 'transparent',
              color: Math.abs(zoom - 1) < 0.01 ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
            }}
            title="Fit to width (0)"
            aria-label="Fit width"
          >
            {Math.abs(zoom - 1) < 0.01 ? 'Fit' : `${Math.round(zoom * 100)}%`}
          </button>

          <button
            type="button"
            disabled={loading || zoom >= MAX_ZOOM}
            onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
            className="h-9 w-9 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-35"
            aria-label="Zoom in"
          >
            <ZoomIn size={15} strokeWidth={1.5} />
          </button>

          <div className="w-px h-4 mx-0.5 sm:mx-1 hidden min-[370px]:block" style={{ backgroundColor: 'var(--t-line)' }} />

          <button
            type="button"
            disabled={loading}
            onClick={() => setViewMode((m) => (m === 'scroll' ? 'page' : 'scroll'))}
            className="h-9 w-9 sm:h-7 sm:w-auto sm:px-2 rounded-[6px] flex items-center justify-center gap-1 text-[11px] row-hover cursor-pointer disabled:opacity-40"
            style={{ color: 'var(--t-ink-2)' }}
            title={viewMode === 'scroll' ? 'Switch to single page view' : 'Switch to continuous scroll'}
            aria-label={viewMode === 'scroll' ? 'Single page view' : 'Continuous scroll view'}
          >
            {viewMode === 'scroll' ? (
              <>
                <Square size={14} strokeWidth={1.5} />
                <span className="hidden sm:inline">Page</span>
              </>
            ) : (
              <>
                <Rows3 size={14} strokeWidth={1.5} />
                <span className="hidden sm:inline">Scroll</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Document Viewport */}
      <div
        ref={setScrollContainerNode}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 min-h-0 overflow-auto subtle-scroll px-2.5 py-3 sm:px-5 sm:py-5"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-xs" style={{ color: 'var(--t-ink-3)' }}>
            <Loader2 size={18} strokeWidth={1.5} className="animate-spin" style={{ color: 'var(--t-accent)' }} />
            <div className="flex items-center gap-2 font-mono-num">
              <span>Rendering PDF…</span>
              {loadProgress !== null && <span>{loadProgress}%</span>}
            </div>
            {onFallbackDrivePreview && (
              <button
                type="button"
                onClick={onFallbackDrivePreview}
                className="mt-1 h-8 px-3 rounded-[6px] text-[11px] flex items-center gap-1.5 row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-2)', border: '1px solid var(--t-line)' }}
              >
                <Maximize2 size={11} strokeWidth={1.5} />
                <span>Use Drive preview instead</span>
              </button>
            )}
          </div>
        ) : doc && viewMode === 'scroll' ? (
          <div className="flex flex-col items-center gap-3 sm:gap-4 min-w-max mx-auto">
            {Array.from({ length: numPages }, (_, i) => (
              <ScrollPageSlot
                key={i + 1}
                doc={doc}
                pageNumber={i + 1}
                containerWidth={containerWidth}
                zoom={zoom}
                defaultRatio={defaultRatio}
                scrollRoot={scrollEl}
                onRatioMeasured={handleRatioMeasured}
                onVisibleChange={handleVisibleChange}
              />
            ))}
          </div>
        ) : (
          <div className="min-h-full flex items-start justify-center min-w-max mx-auto">
            <div
              className="relative rounded-[4px] overflow-hidden"
              style={{
                width: singleCssSize.w,
                height: singleCssSize.h,
                backgroundColor: '#ffffff',
                border: '1px solid var(--t-line)',
                boxShadow: '0 2px 18px rgba(0,0,0,0.22)',
              }}
            >
              <canvas ref={singleCanvasRef} className="block w-full h-full" />
              {singleRendering && (
                <div
                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                  style={{ backgroundColor: 'rgba(255,255,255,0.6)' }}
                >
                  <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-zinc-500" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default PdfReader;
