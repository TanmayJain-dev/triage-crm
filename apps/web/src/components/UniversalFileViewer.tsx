import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  Check,
  Download,
  ExternalLink,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  History,
  Image as ImageIcon,
  Loader2,
  PenLine,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Sparkles,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatRelativeTime } from '@triage/shared';
import { getDriveFileContentUrl } from '../lib/drive.ts';
import {
  indexDriveFile,
  listDriveRevisions,
  overwriteDriveFileContent,
  restoreDriveRevision,
} from '../lib/academics.ts';
import type { DriveRevision } from '../lib/academics.ts';
import {
  fetchFileFast,
  getLocalCompanionStatus,
  invalidateCachedFile,
  openInNativeViewer,
} from '../lib/fileCache.ts';
import { TRIAGE_EASE } from '../lib/motion.ts';

const VideoPlayer = lazy(() => import('./VideoPlayer.tsx'));
const PdfReader = lazy(() => import('./PdfReader.tsx'));
const PdfAnnotator = lazy(() => import('./PdfAnnotator.tsx'));

export interface ViewableDriveFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  folderPath?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

interface UniversalFileViewerProps {
  file: ViewableDriveFile | null;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
  onFileUpdated?: () => void;
}

type FileKind =
  | 'pdf'
  | 'video'
  | 'audio'
  | 'image'
  | 'docx'
  | 'xlsx'
  | 'csv'
  | 'markdown'
  | 'text'
  | 'zip'
  | 'gworkspace'
  | 'drive-preview';

function detectFileKind(name: string, mimeType: string): FileKind {
  const lower = name.toLowerCase();
  if (mimeType.startsWith('application/vnd.google-apps.')) return 'gworkspace';
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (mimeType.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v|ogv)$/.test(lower)) return 'video';
  if (mimeType.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|flac|aac)$/.test(lower)) return 'audio';
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(lower)) return 'image';
  if (lower.endsWith('.docx') || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return 'docx';
  }
  if (
    lower.endsWith('.xlsx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return 'xlsx';
  }
  if (lower.endsWith('.csv') || mimeType === 'text/csv') return 'csv';
  if (lower.endsWith('.zip') || mimeType === 'application/zip' || mimeType === 'application/x-zip-compressed') {
    return 'zip';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    /\.(txt|json|py|ts|tsx|js|jsx|mjs|cjs|c|cpp|h|hpp|java|rs|go|sql|css|html|xml|yaml|yml|toml|ini|sh|env\.example|log|tex)$/.test(
      lower
    )
  ) {
    return 'text';
  }
  return 'drive-preview';
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.slice(0, 500);
}

function SafeMarkdownRead({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-2.5 text-[15px] leading-[1.7] max-w-[72ch] mx-auto" style={{ color: 'var(--t-ink-1)' }}>
      {lines.map((line, i) => {
        const t = line.trim();
        if (!t) return <div key={i} className="h-2" />;
        if (t.startsWith('### ')) {
          return (
            <h3 key={i} className="text-[16px] font-semibold tracking-[-0.01em] pt-2 m-0">
              {t.slice(4)}
            </h3>
          );
        }
        if (t.startsWith('## ')) {
          return (
            <h2 key={i} className="text-[18px] font-semibold tracking-[-0.015em] pt-2.5 m-0">
              {t.slice(3)}
            </h2>
          );
        }
        if (t.startsWith('# ')) {
          return (
            <h1 key={i} className="text-[22px] font-semibold tracking-[-0.02em] pt-2 m-0">
              {t.slice(2)}
            </h1>
          );
        }
        if (t.startsWith('- ') || t.startsWith('* ')) {
          return (
            <div key={i} className="flex items-start gap-2.5 pl-1">
              <span className="mt-2.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--t-accent)' }} />
              <span>{t.slice(2)}</span>
            </div>
          );
        }
        if (t.startsWith('```')) {
          return <hr key={i} className="my-2 border-0 border-t" style={{ borderColor: 'var(--t-line)' }} />;
        }
        return (
          <p key={i} className="m-0 whitespace-pre-wrap break-words">
            {line}
          </p>
        );
      })}
    </div>
  );
}

export function UniversalFileViewer({
  file,
  onClose,
  onNotify,
  onFileUpdated,
}: UniversalFileViewerProps) {
  const kind = useMemo(() => (file ? detectFileKind(file.name, file.mimeType) : 'drive-preview'), [file]);
  const baseContentUrl = file ? getDriveFileContentUrl(file.id) : '';
  const drivePreviewUrl = file ? `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/preview` : '';

  const [pdfMode, setPdfMode] = useState<'native' | 'drive' | 'annotate'>('native');
  const [forceDrivePreview, setForceDrivePreview] = useState(false);

  // Shared content states
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState('');
  const [draftText, setDraftText] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const contentUrl = useMemo(() => {
    if (!file) return '';
    const v = encodeURIComponent(`${file.modifiedTime ?? '0'}-${reloadNonce}`);
    return `${baseContentUrl}?v=${v}`;
  }, [file, baseContentUrl, reloadNonce]);

  const downloadUrl = useMemo(() => {
    if (!file) return '';
    return `${contentUrl}&download=1&name=${encodeURIComponent(file.name)}`;
  }, [file, contentUrl]);

  // DOCX
  const [docxHtml, setDocxHtml] = useState('');

  // XLSX / CSV
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }>>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  // ZIP
  const [zipEntries, setZipEntries] = useState<Array<{ path: string; size: number; bytes: Uint8Array }>>([]);
  const [zipFilter, setZipFilter] = useState('');
  const [selectedZipPath, setSelectedZipPath] = useState<string | null>(null);
  const [zipPreviewUrl, setZipPreviewUrl] = useState<string | null>(null);
  const [zipPreviewText, setZipPreviewText] = useState<string | null>(null);

  // Image
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [checkerBg, setCheckerBg] = useState(false);
  const [imageObjectUrl, setImageObjectUrl] = useState<string | null>(null);
  const [fileSource, setFileSource] = useState<'local-disk' | 'cache' | 'network' | null>(null);
  const [nativeOpenAvailable, setNativeOpenAvailable] = useState(false);

  useEffect(() => {
    void getLocalCompanionStatus().then((s) => setNativeOpenAvailable(Boolean(s.hasNativeOpen)));
  }, []);

  useEffect(() => {
    return () => {
      if (imageObjectUrl) URL.revokeObjectURL(imageObjectUrl);
    };
  }, [imageObjectUrl]);

  // Version history + RAG index
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<DriveRevision[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [restoringRevId, setRestoringRevId] = useState<string | null>(null);
  const [indexing, setIndexing] = useState(false);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Clean up blob preview URLs
  useEffect(() => {
    return () => {
      if (zipPreviewUrl) URL.revokeObjectURL(zipPreviewUrl);
    };
  }, [zipPreviewUrl]);

  // Escape closes viewer
  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (historyOpen) setHistoryOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [file, historyOpen, onClose]);

  const fileId = file?.id ?? null;

  // Reset UI mode only when opening a different file
  useEffect(() => {
    if (!fileId) return;
    setPdfMode('native');
    setForceDrivePreview(false);
    setEditing(false);
    setHistoryOpen(false);
    setZoom(1);
    setRotation(0);
  }, [fileId]);

  // Load file content when file or reload changes
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setError(null);
    setLoading(false);
    setFileSource(null);
    setDocxHtml('');
    setSheets([]);
    setActiveSheetIdx(0);
    setZipEntries([]);
    setSelectedZipPath(null);
    setZipPreviewText(null);
    setImageObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setZipPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    const version = file.modifiedTime ?? '';
    const offlineErrorMsg =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You are offline and this file is not saved on this device yet. Reconnect once or sync your local Triage folder.'
        : null;

    if (kind === 'image') {
      setLoading(true);
      void fetchFileFast({ fileId: file.id, src: contentUrl, version, mimeType: file.mimeType })
        .then(async ({ response, source }) => {
          const blob = await response.blob();
          if (cancelled) return;
          setFileSource(source);
          setImageObjectUrl(URL.createObjectURL(blob));
          setLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setError(offlineErrorMsg ?? 'Could not load this image from Google Drive.');
          setLoading(false);
        });
    } else if (kind === 'text' || kind === 'markdown' || kind === 'csv') {
      setLoading(true);
      void fetchFileFast({ fileId: file.id, src: contentUrl, version, mimeType: file.mimeType })
        .then(async ({ response, source }) => {
          setFileSource(source);
          return response.text();
        })
        .then((txt) => {
          if (cancelled) return;
          setTextContent(txt);
          setDraftText(txt);
          if (kind === 'csv') {
            setSheets([{ name: file.name, rows: parseCsvRows(txt) }]);
          }
          setLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setError(offlineErrorMsg ?? 'Could not load file text from Google Drive.');
          setLoading(false);
        });
    } else if (kind === 'docx') {
      setLoading(true);
      void (async () => {
        try {
          const [fast, mammothMod, purifyMod] = await Promise.all([
            fetchFileFast({ fileId: file.id, src: contentUrl, version, mimeType: file.mimeType }),
            import('mammoth'),
            import('dompurify'),
          ]);
          const buf = await fast.response.arrayBuffer();
          const mammoth = mammothMod.default ?? mammothMod;
          const result = await mammoth.convertToHtml({ arrayBuffer: buf });
          const DOMPurify = purifyMod.default ?? purifyMod;
          const safe = DOMPurify.sanitize(result.value, { USE_PROFILES: { html: true } });
          if (!cancelled) {
            setFileSource(fast.source);
            setDocxHtml(safe);
            setLoading(false);
          }
        } catch {
          if (!cancelled) {
            setError(offlineErrorMsg ?? 'Could not parse this DOCX locally. Try Drive preview.');
            setLoading(false);
          }
        }
      })();
    } else if (kind === 'xlsx') {
      setLoading(true);
      void (async () => {
        try {
          const [fast, xlsxMod] = await Promise.all([
            fetchFileFast({ fileId: file.id, src: contentUrl, version, mimeType: file.mimeType }),
            import('read-excel-file/browser'),
          ]);
          const blob = await fast.response.blob();
          const readXlsxFile = xlsxMod.default;
          const parsedSheets = await readXlsxFile(blob);
          const mapped = parsedSheets.map((s) => ({
            name: s.sheet,
            rows: s.data.slice(0, 500).map((r) => r.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))),
          }));
          if (!cancelled) {
            setFileSource(fast.source);
            setSheets(mapped);
            setActiveSheetIdx(0);
            setLoading(false);
          }
        } catch {
          if (!cancelled) {
            setError(offlineErrorMsg ?? 'Could not parse this spreadsheet locally. Try Drive preview.');
            setLoading(false);
          }
        }
      })();
    } else if (kind === 'zip') {
      setLoading(true);
      void (async () => {
        try {
          const [fast, fflate] = await Promise.all([
            fetchFileFast({ fileId: file.id, src: contentUrl, version, mimeType: file.mimeType }),
            import('fflate'),
          ]);
          const bytes = new Uint8Array(await fast.response.arrayBuffer());
          const unzipped = fflate.unzipSync(bytes);
          const entries = Object.entries(unzipped)
            .filter(([p]) => !p.endsWith('/'))
            .slice(0, 250)
            .map(([path, data]) => ({ path, size: data.byteLength, bytes: data }));
          if (!cancelled) {
            setFileSource(fast.source);
            setZipEntries(entries);
            setLoading(false);
          }
        } catch {
          if (!cancelled) {
            setError(offlineErrorMsg ?? 'Could not inspect this archive (it may be encrypted or >25 MB).');
            setLoading(false);
          }
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [file, kind, contentUrl, reloadNonce]);

  const loadRevisions = useCallback(async () => {
    if (!file) return;
    setRevisionsLoading(true);
    const list = await listDriveRevisions(file.id);
    setRevisions(list);
    setRevisionsLoading(false);
  }, [file]);

  const handleToggleHistory = () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next) void loadRevisions();
  };

  const handleSaveText = async () => {
    if (!file) return;
    setSaving(true);
    const mime = kind === 'markdown' ? 'text/markdown; charset=utf-8' : kind === 'csv' ? 'text/csv; charset=utf-8' : file.mimeType || 'text/plain; charset=utf-8';
    const res = await overwriteDriveFileContent(file.id, draftText, mime);
    setSaving(false);
    if (!res.ok) {
      onNotify?.(`Could not save changes (${res.error ?? 'error'}).`, 'error');
      return;
    }
    await invalidateCachedFile(file.id);
    setTextContent(draftText);
    if (kind === 'csv') setSheets([{ name: file.name, rows: parseCsvRows(draftText) }]);
    setEditing(false);
    onNotify?.('Saved to Google Drive. Previous version kept in History.', 'success');
    onFileUpdated?.();
    if (historyOpen) void loadRevisions();
  };

  const handleReplaceFile = async (replacement: File | undefined) => {
    if (replaceInputRef.current) replaceInputRef.current.value = '';
    if (!file || !replacement) return;
    setSaving(true);
    const res = await overwriteDriveFileContent(
      file.id,
      replacement,
      replacement.type || file.mimeType || 'application/octet-stream'
    );
    setSaving(false);
    if (!res.ok) {
      onNotify?.(`Could not replace file (${res.error ?? 'error'}).`, 'error');
      return;
    }
    await invalidateCachedFile(file.id);
    onNotify?.('File replaced in-place. Previous version kept in History.', 'success');
    setReloadNonce((n) => n + 1);
    onFileUpdated?.();
    if (historyOpen) void loadRevisions();
  };

  const handleRestoreRevision = async (revId: string) => {
    if (!file) return;
    setRestoringRevId(revId);
    const res = await restoreDriveRevision(file.id, revId);
    setRestoringRevId(null);
    if (!res.ok) {
      onNotify?.('Could not restore that revision.', 'error');
      return;
    }
    await invalidateCachedFile(file.id);
    onNotify?.('Restored previous version.', 'success');
    setReloadNonce((n) => n + 1);
    onFileUpdated?.();
    void loadRevisions();
  };

  const handleIndexNow = async () => {
    if (!file) return;
    setIndexing(true);
    const res = await indexDriveFile({
      fileId: file.id,
      name: file.name,
      folderPath: file.folderPath ?? '',
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes ?? 0,
      modifiedTime: file.modifiedTime ?? null,
    });
    setIndexing(false);
    if (!res.ok) {
      onNotify?.('Could not index this file right now.', 'error');
    } else if (res.ocrPending && res.reason === 'GEMINI_NOT_CONFIGURED') {
      onNotify?.('Indexed filename. Add GEMINI_API_KEY on Worker for scanned PDF/image OCR.', 'info');
    } else {
      onNotify?.('Indexed for contextual search.', 'success');
    }
  };

  const handleSelectZipEntry = (entry: { path: string; size: number; bytes: Uint8Array }) => {
    setSelectedZipPath(entry.path);
    setZipPreviewText(null);
    setZipPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    const lower = entry.path.toLowerCase();
    if (/\.(png|jpe?g|webp|gif|svg)$/.test(lower)) {
      const mime = lower.endsWith('.svg')
        ? 'image/svg+xml'
        : lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
            ? 'image/webp'
            : lower.endsWith('.gif')
              ? 'image/gif'
              : 'image/jpeg';
      setZipPreviewUrl(URL.createObjectURL(new Blob([entry.bytes.slice()], { type: mime })));
    } else if (lower.endsWith('.pdf')) {
      setZipPreviewUrl(URL.createObjectURL(new Blob([entry.bytes.slice()], { type: 'application/pdf' })));
    } else if (entry.size <= 350_000) {
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(entry.bytes);
      setZipPreviewText(decoded);
    }
  };

  const downloadZipEntry = (entry: { path: string; bytes: Uint8Array }) => {
    const url = URL.createObjectURL(new Blob([entry.bytes.slice()], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.path.split('/').pop() || 'file';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const KindIcon =
    kind === 'zip'
      ? Archive
      : kind === 'xlsx' || kind === 'csv'
        ? FileSpreadsheet
        : kind === 'image'
          ? ImageIcon
          : kind === 'text'
            ? FileCode
            : FileText;

  const filteredZip = zipEntries.filter(
    (e) => !zipFilter.trim() || e.path.toLowerCase().includes(zipFilter.trim().toLowerCase())
  );

  const canTextEdit = kind === 'markdown' || kind === 'text' || kind === 'csv';
  const useDriveIframe = forceDrivePreview || kind === 'drive-preview' || kind === 'gworkspace' || (kind === 'pdf' && pdfMode === 'drive');

  return (
    <AnimatePresence>
      {file && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 h-[100dvh] z-[1700] flex flex-col pt-[env(safe-area-inset-top)]"
          style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
          role="dialog"
          aria-modal="true"
          aria-label={file.name}
        >
          {/* Compact Top Toolbar: pinned Close button + un-cramped 390px layout */}
          <div
            className="shrink-0"
            style={{ backgroundColor: 'var(--t-sidebar)', borderBottom: '1px solid var(--t-line)' }}
          >
            <div className="h-12 px-3 sm:px-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <KindIcon size={15} strokeWidth={1.5} className="shrink-0" style={{ color: 'var(--t-accent)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium truncate">
                    {file.name}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {file.folderPath && <span className="hidden sm:inline truncate max-w-[260px]">{file.folderPath}</span>}
                    {file.sizeBytes ? (
                      <span>
                        <span className="hidden sm:inline">· </span>
                        {formatBytes(file.sizeBytes)}
                      </span>
                    ) : null}
                    {fileSource && fileSource !== 'network' && (
                      <span
                        className="px-1.5 py-0.2 rounded-full text-[10px]"
                        style={{
                          backgroundColor: 'color-mix(in srgb, var(--t-ok) 14%, transparent)',
                          color: 'var(--t-ok)',
                        }}
                      >
                        {fileSource === 'local-disk' ? 'Local disk' : 'Cached offline'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Desktop inline controls */}
              <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                {kind === 'pdf' && (
                  <div
                    className="flex items-center p-0.5 rounded-[7px] text-[11px]"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    {(['native', 'annotate', 'drive'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setForceDrivePreview(false);
                          setPdfMode(m);
                        }}
                        className="h-6 px-2.5 rounded-[5px] cursor-pointer transition-colors"
                        style={{
                          backgroundColor: pdfMode === m && !forceDrivePreview ? 'var(--t-active)' : 'transparent',
                          color: pdfMode === m && !forceDrivePreview ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                        }}
                      >
                        {m === 'native' ? 'Read' : m === 'annotate' ? 'Annotate' : 'Drive'}
                      </button>
                    ))}
                  </div>
                )}

                {canTextEdit && !editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftText(textContent);
                      setEditing(true);
                    }}
                    className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)', border: '1px solid var(--t-line)' }}
                  >
                    <PenLine size={12} strokeWidth={1.5} />
                    <span>Edit</span>
                  </button>
                )}

                {canTextEdit && editing && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="h-7 px-2.5 rounded-[6px] text-xs row-hover cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveText()}
                      className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
                    >
                      {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} strokeWidth={1.75} />}
                      <span>Save</span>
                    </button>
                  </>
                )}

                {kind === 'docx' && (
                  <button
                    type="button"
                    onClick={() => replaceInputRef.current?.click()}
                    className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)', border: '1px solid var(--t-line)' }}
                    title="Upload edited DOCX to replace in-place (keeps version history)"
                  >
                    <Upload size={12} strokeWidth={1.5} />
                    <span className="hidden md:inline">Replace</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleIndexNow()}
                  disabled={indexing}
                  className="h-7 px-2 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer disabled:opacity-50"
                  style={{ color: 'var(--t-ink-2)' }}
                  title="Index content for contextual search"
                  aria-label="Index for search"
                >
                  {indexing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} strokeWidth={1.5} />}
                  <span className="hidden lg:inline">Index</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleHistory}
                  className="h-7 px-2 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer"
                  style={{
                    backgroundColor: historyOpen ? 'var(--t-active)' : 'transparent',
                    color: historyOpen ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  }}
                  title="Version history"
                  aria-label="Version history"
                >
                  <History size={13} strokeWidth={1.5} />
                  <span className="hidden md:inline">History</span>
                </button>

                {nativeOpenAvailable && (
                  <button
                    type="button"
                    onClick={() => void openInNativeViewer(file.id)}
                    className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer"
                    style={{ color: 'var(--t-ink-2)', border: '1px solid var(--t-line)' }}
                    title="Open in system viewer (e.g. Evince — lowest RAM)"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} />
                    <span>System app</span>
                  </button>
                )}

                <a
                  href={downloadUrl}
                  download={file.name}
                  className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover"
                  style={{ color: 'var(--t-ink-2)' }}
                  title="Download"
                  aria-label="Download"
                >
                  <Download size={14} strokeWidth={1.5} />
                </a>

                {file.webViewLink && (
                  <a
                    href={file.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover"
                    style={{ color: 'var(--t-ink-2)' }}
                    title="Open in Google Drive"
                    aria-label="Open in Google Drive"
                  >
                    <ExternalLink size={14} strokeWidth={1.5} />
                  </a>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="h-9 w-9 sm:h-7 sm:w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer shrink-0"
                style={{ color: 'var(--t-ink-2)' }}
                aria-label="Close viewer"
              >
                <X size={17} strokeWidth={1.5} />
              </button>
            </div>

            {/* Mobile secondary action strip (keeps Close button always visible on 390px) */}
            <div
              className="flex sm:hidden items-center justify-between gap-2 px-3 py-1.5 border-t overflow-x-auto subtle-scroll"
              style={{ borderColor: 'var(--t-line)' }}
            >
              <div className="flex items-center gap-1.5 shrink-0">
                {kind === 'pdf' && (
                  <div
                    className="flex items-center p-0.5 rounded-[7px] text-[11px]"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    {(['native', 'annotate', 'drive'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setForceDrivePreview(false);
                          setPdfMode(m);
                        }}
                        className="h-7 px-2.5 rounded-[5px] cursor-pointer transition-colors"
                        style={{
                          backgroundColor: pdfMode === m && !forceDrivePreview ? 'var(--t-active)' : 'transparent',
                          color: pdfMode === m && !forceDrivePreview ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                        }}
                      >
                        {m === 'native' ? 'Read' : m === 'annotate' ? 'Annotate' : 'Drive'}
                      </button>
                    ))}
                  </div>
                )}

                {canTextEdit && !editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftText(textContent);
                      setEditing(true);
                    }}
                    className="h-8 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)', border: '1px solid var(--t-line)' }}
                  >
                    <PenLine size={12} strokeWidth={1.5} />
                    <span>Edit</span>
                  </button>
                )}

                {canTextEdit && editing && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="h-8 px-2.5 rounded-[6px] text-xs row-hover cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveText()}
                      className="h-8 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
                    >
                      {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} strokeWidth={1.75} />}
                      <span>Save</span>
                    </button>
                  </>
                )}

                {kind === 'docx' && (
                  <button
                    type="button"
                    onClick={() => replaceInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)', border: '1px solid var(--t-line)' }}
                  >
                    <Upload size={12} strokeWidth={1.5} />
                    <span>Replace</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleIndexNow()}
                  disabled={indexing}
                  className="h-8 w-8 rounded-[6px] flex items-center justify-center row-hover cursor-pointer disabled:opacity-50"
                  style={{ color: 'var(--t-ink-2)' }}
                  aria-label="Index for search"
                >
                  {indexing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} strokeWidth={1.5} />}
                </button>
                <button
                  type="button"
                  onClick={handleToggleHistory}
                  className="h-8 w-8 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                  style={{
                    backgroundColor: historyOpen ? 'var(--t-active)' : 'transparent',
                    color: historyOpen ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  }}
                  aria-label="Version history"
                >
                  <History size={14} strokeWidth={1.5} />
                </button>
                {nativeOpenAvailable && (
                  <button
                    type="button"
                    onClick={() => void openInNativeViewer(file.id)}
                    className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer"
                    style={{ color: 'var(--t-ink-2)', border: '1px solid var(--t-line)' }}
                    title="Open in system viewer (e.g. Evince — lowest RAM)"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} />
                    <span>System app</span>
                  </button>
                )}

                <a
                  href={downloadUrl}
                  download={file.name}
                  className="h-8 w-8 rounded-[6px] flex items-center justify-center row-hover"
                  style={{ color: 'var(--t-ink-2)' }}
                  aria-label="Download"
                >
                  <Download size={14} strokeWidth={1.5} />
                </a>
                {file.webViewLink && (
                  <a
                    href={file.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="h-8 w-8 rounded-[6px] flex items-center justify-center row-hover"
                    style={{ color: 'var(--t-ink-2)' }}
                    aria-label="Open in Google Drive"
                  >
                    <ExternalLink size={14} strokeWidth={1.5} />
                  </a>
                )}
              </div>
            </div>

            <input
              ref={replaceInputRef}
              type="file"
              className="hidden"
              onChange={(e) => void handleReplaceFile(e.target.files?.[0])}
            />
          </div>

          {/* Body + optional History Drawer */}
          <div className="flex-1 min-h-0 flex relative overflow-hidden">
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              {loading ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                  <Loader2 size={15} className="animate-spin" />
                  <span>Loading {file.name}…</span>
                </div>
              ) : error && !useDriveIframe ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-3">
                  <div className="text-sm font-medium">{error}</div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setForceDrivePreview(true)}
                      className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
                    >
                      Open Drive preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      className="h-8 px-3.5 rounded-[7px] text-xs row-hover cursor-pointer"
                      style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : useDriveIframe ? (
                <iframe
                  src={drivePreviewUrl}
                  title={file.name}
                  className="w-full h-full border-0"
                  style={{ backgroundColor: 'var(--t-bg)' }}
                />
              ) : kind === 'pdf' && pdfMode === 'annotate' ? (
                <Suspense
                  fallback={
                    <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Preparing PDF annotator…</span>
                    </div>
                  }
                >
                  <PdfAnnotator
                    src={contentUrl}
                    fileId={file.id}
                    fileName={file.name}
                    downloadUrl={downloadUrl}
                    onFallbackDrivePreview={() => setForceDrivePreview(true)}
                    onSaved={() => {
                      void invalidateCachedFile(file.id);
                      onNotify?.('Annotations saved to Google Drive. Previous PDF kept in History.', 'success');
                      setPdfMode('native');
                      setReloadNonce((n) => n + 1);
                      onFileUpdated?.();
                      if (historyOpen) void loadRevisions();
                    }}
                    onError={(msg) => onNotify?.(msg, 'error')}
                  />
                </Suspense>
              ) : kind === 'pdf' ? (
                <Suspense
                  fallback={
                    <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Preparing PDF reader…</span>
                    </div>
                  }
                >
                  <PdfReader
                    key={`${file.id}-${reloadNonce}`}
                    src={contentUrl}
                    fileId={file.id}
                    fileVersion={file.modifiedTime ?? ''}
                    fileSizeBytes={file.sizeBytes}
                    title={file.name}
                    downloadUrl={downloadUrl}
                    webViewLink={file.webViewLink}
                    onFallbackDrivePreview={() => setForceDrivePreview(true)}
                    onSourceResolved={setFileSource}
                    onError={(msg) => onNotify?.(msg, 'error')}
                  />
                </Suspense>
              ) : kind === 'video' || kind === 'audio' ? (
                <Suspense
                  fallback={
                    <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Opening player…</span>
                    </div>
                  }
                >
                  <VideoPlayer
                    src={contentUrl}
                    title={file.name}
                    mode={kind}
                    webViewLink={file.webViewLink}
                    onFallbackDrivePreview={() => setForceDrivePreview(true)}
                  />
                </Suspense>
              ) : kind === 'image' ? (
                <div className="h-full flex flex-col">
                  <div
                    className="h-10 shrink-0 px-3 flex items-center justify-center gap-1.5 text-xs"
                    style={{ borderBottom: '1px solid var(--t-line)', backgroundColor: 'var(--t-surface)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}
                      className="h-7 w-7 rounded flex items-center justify-center row-hover cursor-pointer"
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} strokeWidth={1.5} />
                    </button>
                    <span className="font-mono-num w-12 text-center">{Math.round(zoom * 100)}%</span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
                      className="h-7 w-7 rounded flex items-center justify-center row-hover cursor-pointer"
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (r + 90) % 360)}
                      className="h-7 w-7 rounded flex items-center justify-center row-hover cursor-pointer"
                      aria-label="Rotate"
                    >
                      <RotateCw size={14} strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setRotation(0);
                      }}
                      className="h-7 px-2 rounded row-hover cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setCheckerBg((b) => !b)}
                      className="h-7 px-2 rounded row-hover cursor-pointer"
                      style={{ color: checkerBg ? 'var(--t-accent)' : 'var(--t-ink-3)' }}
                    >
                      Backdrop
                    </button>
                  </div>
                  <div
                    className="flex-1 overflow-auto flex items-center justify-center p-6"
                    style={{
                      backgroundColor: checkerBg ? 'var(--t-active)' : 'var(--t-bg)',
                    }}
                  >
                    <img
                      src={imageObjectUrl ?? contentUrl}
                      alt={file.name}
                      decoding="async"
                      style={{
                        transform: `scale(${zoom}) rotate(${rotation}deg)`,
                        transformOrigin: 'center center',
                        transition: 'transform 140ms ease-out',
                        maxWidth: zoom === 1 ? '100%' : 'none',
                        maxHeight: zoom === 1 ? '100%' : 'none',
                      }}
                      className="rounded-[4px] select-none"
                    />
                  </div>
                </div>
              ) : kind === 'docx' ? (
                <div className="h-full overflow-y-auto subtle-scroll px-4 sm:px-8 py-8">
                  <div className="max-w-[760px] mx-auto rounded-[10px] p-6 sm:p-10 space-y-4" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                      <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        DOCX reader · Replace file to save edits with revision history
                      </span>
                      <button
                        type="button"
                        onClick={() => setForceDrivePreview(true)}
                        className="text-[11px] underline underline-offset-2 cursor-pointer"
                        style={{ color: 'var(--t-accent)' }}
                      >
                        Switch to Drive preview
                      </button>
                    </div>
                    <div
                      className="prose prose-sm max-w-none leading-relaxed text-[14px] space-y-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:p-1.5 [&_th]:border [&_th]:p-1.5 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
                      style={{ color: 'var(--t-ink-1)' }}
                      // Output sanitized with DOMPurify USE_PROFILES: { html: true }
                      dangerouslySetInnerHTML={{ __html: docxHtml }}
                    />
                  </div>
                </div>
              ) : kind === 'xlsx' || (kind === 'csv' && !editing) ? (
                <div className="h-full flex flex-col">
                  {sheets.length > 1 && (
                    <div
                      className="h-9 shrink-0 px-3 flex items-center gap-1 overflow-x-auto subtle-scroll"
                      style={{ borderBottom: '1px solid var(--t-line)', backgroundColor: 'var(--t-surface)' }}
                    >
                      {sheets.map((s, idx) => (
                        <button
                          key={s.name}
                          type="button"
                          onClick={() => setActiveSheetIdx(idx)}
                          className="h-6 px-2.5 rounded-[5px] text-xs whitespace-nowrap cursor-pointer"
                          style={{
                            backgroundColor: idx === activeSheetIdx ? 'var(--t-active)' : 'transparent',
                            color: idx === activeSheetIdx ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                          }}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex-1 overflow-auto subtle-scroll">
                    <table className="w-full border-collapse text-xs font-mono-num">
                      <tbody>
                        {(sheets[activeSheetIdx]?.rows ?? []).map((row, ri) => (
                          <tr
                            key={ri}
                            style={{
                              backgroundColor: ri === 0 ? 'var(--t-surface)' : ri % 2 === 0 ? 'transparent' : 'var(--t-hover)',
                            }}
                          >
                            <td
                              className="px-2 py-1.5 text-right select-none sticky left-0"
                              style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)', borderRight: '1px solid var(--t-line)', backgroundColor: 'var(--t-sidebar)' }}
                            >
                              {ri + 1}
                            </td>
                            {row.map((cell, ci) => (
                              <td
                                key={ci}
                                className="px-2.5 py-1.5 whitespace-nowrap max-w-[260px] truncate"
                                style={{
                                  borderBottom: '1px solid var(--t-line)',
                                  borderRight: '1px solid var(--t-line)',
                                  fontWeight: ri === 0 ? 600 : 400,
                                  color: ri === 0 ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                                }}
                                title={cell}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : kind === 'zip' ? (
                <div className="h-full flex flex-col sm:flex-row">
                  <div
                    className="w-full sm:w-[300px] h-[42%] sm:h-full shrink-0 flex flex-col"
                    style={{ borderRight: '1px solid var(--t-line)', borderBottom: '1px solid var(--t-line)', backgroundColor: 'var(--t-sidebar)' }}
                  >
                    <div className="p-2.5" style={{ borderBottom: '1px solid var(--t-line)' }}>
                      <div
                        className="h-7 px-2 rounded-[6px] flex items-center gap-1.5 text-xs"
                        style={{ backgroundColor: 'var(--t-surface)' }}
                      >
                        <Search size={12} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
                        <input
                          value={zipFilter}
                          onChange={(e) => setZipFilter(e.target.value)}
                          placeholder={`Filter ${zipEntries.length} files…`}
                          className="bg-transparent w-full text-xs"
                          style={{ color: 'var(--t-ink-1)' }}
                        />
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto subtle-scroll p-1.5 space-y-0.5">
                      {filteredZip.map((entry) => {
                        const active = selectedZipPath === entry.path;
                        return (
                          <div
                            key={entry.path}
                            className="flex items-center justify-between gap-1 rounded-[6px] px-2 py-1.5 row-hover"
                            style={{ backgroundColor: active ? 'var(--t-active)' : 'transparent' }}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectZipEntry(entry)}
                              className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-xs cursor-pointer"
                            >
                              <Folder size={12} strokeWidth={1.5} className="shrink-0" style={{ color: 'var(--t-ink-3)' }} />
                              <span className="truncate" style={{ color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)' }}>
                                {entry.path}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadZipEntry(entry)}
                              className="p-1 rounded hover:opacity-80 cursor-pointer shrink-0"
                              style={{ color: 'var(--t-ink-3)' }}
                              title={`Extract ${entry.path} (${formatBytes(entry.size)})`}
                              aria-label="Download inner file"
                            >
                              <Download size={11} strokeWidth={1.5} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex-1 min-w-0 h-full overflow-auto subtle-scroll p-4">
                    {!selectedZipPath ? (
                      <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                        Select any file inside the archive to preview it.
                      </div>
                    ) : zipPreviewUrl && selectedZipPath.toLowerCase().endsWith('.pdf') ? (
                      <Suspense
                        fallback={
                          <div className="h-full flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                            <Loader2 size={14} className="animate-spin" />
                            <span>Loading PDF…</span>
                          </div>
                        }
                      >
                        <PdfReader src={zipPreviewUrl} title={selectedZipPath} />
                      </Suspense>
                    ) : zipPreviewUrl ? (
                      <div className="h-full flex items-center justify-center">
                        <img src={zipPreviewUrl} alt={selectedZipPath} className="max-w-full max-h-full rounded-[6px]" />
                      </div>
                    ) : zipPreviewText !== null ? (
                      <pre
                        className="text-xs font-mono-num leading-relaxed whitespace-pre-wrap break-words"
                        style={{ color: 'var(--t-ink-1)' }}
                      >
                        {zipPreviewText}
                      </pre>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                        Binary file — click the download icon beside it to extract.
                      </div>
                    )}
                  </div>
                </div>
              ) : editing ? (
                <textarea
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  className="w-full h-full p-5 sm:p-8 bg-transparent font-mono-num text-[13px] leading-[1.7] resize-none outline-none"
                  style={{ color: 'var(--t-ink-1)' }}
                  spellCheck={kind === 'markdown'}
                  aria-label="Edit file content"
                />
              ) : kind === 'markdown' ? (
                <div className="h-full overflow-y-auto subtle-scroll px-5 sm:px-10 py-8">
                  <SafeMarkdownRead text={textContent} />
                </div>
              ) : (
                <div className="h-full overflow-auto subtle-scroll p-4 sm:p-6">
                  <pre
                    className="text-[12.5px] font-mono-num leading-[1.65] whitespace-pre-wrap break-words max-w-5xl mx-auto"
                    style={{ color: 'var(--t-ink-1)' }}
                  >
                    {textContent || '(Empty file)'}
                  </pre>
                </div>
              )}
            </div>

            {/* Version History Slide-Over */}
            <AnimatePresence>
              {historyOpen && (
                <motion.aside
                  initial={{ x: 280, opacity: 0.7 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: 280, opacity: 0 }}
                  transition={{ duration: 0.16, ease: TRIAGE_EASE }}
                  className="w-[280px] shrink-0 h-full overflow-y-auto subtle-scroll p-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-3 absolute right-0 top-0 bottom-0 z-20 sm:static"
                  style={{
                    backgroundColor: 'var(--t-elevated)',
                    borderLeft: '1px solid var(--t-line-strong)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Version history</span>
                    <button
                      type="button"
                      onClick={() => setHistoryOpen(false)}
                      className="p-1 rounded row-hover cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                      aria-label="Close history"
                    >
                      <X size={13} strokeWidth={1.5} />
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--t-ink-3)' }}>
                    Every in-place save creates a native Google Drive revision you can roll back to anytime.
                  </p>
                  {revisionsLoading ? (
                    <div className="flex items-center gap-2 text-xs py-4" style={{ color: 'var(--t-ink-3)' }}>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Loading revisions…</span>
                    </div>
                  ) : revisions.length === 0 ? (
                    <div className="text-xs py-4" style={{ color: 'var(--t-ink-3)' }}>
                      No previous revisions available for this file type.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {revisions.map((rev, idx) => (
                        <div
                          key={rev.id}
                          className="p-2.5 rounded-[8px] space-y-1.5"
                          style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium flex items-center gap-1">
                              {idx === 0 && <Check size={11} style={{ color: 'var(--t-accent)' }} />}
                              {idx === 0 ? 'Current' : `Revision ${revisions.length - idx}`}
                            </span>
                            <span className="font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                              {formatBytes(Number(rev.size ?? 0))}
                            </span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                            {formatRelativeTime(rev.modifiedTime)}
                          </div>
                          {idx > 0 && (
                            <button
                              type="button"
                              disabled={restoringRevId === rev.id}
                              onClick={() => void handleRestoreRevision(rev.id)}
                              className="w-full h-7 rounded-[6px] flex items-center justify-center gap-1.5 text-[11px] row-hover cursor-pointer disabled:opacity-50"
                              style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                            >
                              {restoringRevId === rev.id ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : (
                                <RotateCcw size={11} strokeWidth={1.5} />
                              )}
                              <span>Restore</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default UniversalFileViewer;
