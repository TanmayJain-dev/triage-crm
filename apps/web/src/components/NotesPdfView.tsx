import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  Maximize2,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Suspense, lazy } from 'react';
import type { ViewableDriveFile } from './UniversalFileViewer.tsx';

const UniversalFileViewer = lazy(() => import('./UniversalFileViewer.tsx'));
const PdfReader = lazy(() => import('./PdfReader.tsx'));
import { formatRelativeTime, isCanvasNote } from '@triage/shared';
import type { Note } from '@triage/shared';
import { clearDraft, getDraft, getNoteById, saveDraftStrict } from '../db/dexie.ts';
import { getDriveFileContentUrl, getDriveStatus, listDriveFiles } from '../lib/drive.ts';
import type { DriveFileSummary } from '../lib/drive.ts';
import type { RouteFileRef } from '../lib/router.ts';
import { Select } from './Select.tsx';

interface NotesPdfViewProps {
  notes: Note[];
  notesLoaded?: boolean;
  initialNoteId?: string | null;
  initialFile?: RouteFileRef | null;
  onSelectNote?: (noteId: string | null, mode?: 'push' | 'replace') => void;
  onFileChange?: (file: RouteFileRef | null, mode?: 'push' | 'replace') => void;
  onSaveNote: (note: Note, patch: Partial<Note>) => void;
  onCreateNote: (title: string, folder: string) => Promise<string | void> | void;
  onDeleteNote: (note: Note) => void;
  onExportJson: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
}

/**
 * Safe React-only Markdown preview renderer (ZERO dangerouslySetInnerHTML!).
 */
function SafeMarkdownPreview({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-2.5 text-[15px] leading-[1.7]" style={{ color: 'var(--t-ink-1)' }}>
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-2" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h3 key={idx} className="text-[16px] font-semibold tracking-[-0.01em] pt-2 m-0">
              {trimmed.slice(4)}
            </h3>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h2 key={idx} className="text-[18px] font-semibold tracking-[-0.015em] pt-2 m-0">
              {trimmed.slice(3)}
            </h2>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h1 key={idx} className="text-[21px] font-semibold tracking-[-0.02em] pt-2 m-0">
              {trimmed.slice(2)}
            </h1>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-1">
              <span className="mt-2 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--t-ink-3)' }} />
              <span>{trimmed.slice(2)}</span>
            </div>
          );
        }
        return (
          <p key={idx} className="m-0 whitespace-pre-wrap break-words">
            {line}
          </p>
        );
      })}
    </div>
  );
}

export function NotesPdfView({
  notes,
  notesLoaded = true,
  initialNoteId,
  initialFile,
  onSelectNote,
  onFileChange,
  onSaveNote,
  onCreateNote,
  onDeleteNote,
  onExportJson,
  onNotify,
}: NotesPdfViewProps) {
  const markdownNotes = useMemo(
    () => notes.filter((n) => !n.deletedAt && !isCanvasNote(n)),
    [notes]
  );

  const [selectedNoteId, setSelectedNoteId] = useState<string>(
    initialNoteId || markdownNotes[0]?.id || ''
  );
  const prevInitialNoteIdRef = useRef<string | null | undefined>(initialNoteId);
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<string>('All');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftFolder, setDraftFolder] = useState('General');
  const [draftBody, setDraftBody] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [previewMode, setPreviewMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [pdfPaneOpen, setPdfPaneOpen] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('');
  const [activeDriveFile, setActiveDriveFile] = useState<ViewableDriveFile | null>(null);
  const [fullViewerFile, setFullViewerFile] = useState<ViewableDriveFile | null>(() =>
    initialFile
      ? {
          id: initialFile.id,
          name: initialFile.name,
          mimeType: initialFile.mimeType,
          folderPath: initialFile.folderPath,
        }
      : null
  );
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFileSummary[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const pendingFlushRef = useRef<(() => void) | null>(null);
  const noteDirtyRef = useRef(false);

  const selectedNote =
    markdownNotes.find((n) => n.id === selectedNoteId) ??
    (notesLoaded || markdownNotes.length > 0 ? markdownNotes[0] ?? null : null);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingFlushRef.current) {
      const fn = pendingFlushRef.current;
      pendingFlushRef.current = null;
      fn();
    }
  }, []);

  // Sync only when initialNoteId prop genuinely changes (popstate / external jump),
  // NEVER clobbering user switches on Dexie autosave ticks.
  useEffect(() => {
    if (initialNoteId === prevInitialNoteIdRef.current) return;
    prevInitialNoteIdRef.current = initialNoteId;
    if (initialNoteId) {
      flushPendingSave();
      setSelectedNoteId(initialNoteId);
    }
  }, [initialNoteId, flushPendingSave]);

  // Sync fullViewerFile with URL ?file= on Back/Forward navigation
  useEffect(() => {
    if (!initialFile) {
      setFullViewerFile((prev) => (prev ? null : prev));
      return;
    }
    setFullViewerFile((prev) =>
      prev && prev.id === initialFile.id
        ? prev
        : {
            id: initialFile.id,
            name: initialFile.name,
            mimeType: initialFile.mimeType,
            folderPath: initialFile.folderPath,
          }
    );
  }, [initialFile?.id, initialFile?.name, initialFile?.mimeType, initialFile?.folderPath]);

  // Separate effect for PDF Blob URL cleanup (NEVER cancels pending note autosave!)
  useEffect(() => {
    return () => {
      if (pdfBlobUrl && pdfBlobUrl.startsWith('blob:')) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  useEffect(() => {
    if (!pdfPaneOpen) return;
    let active = true;
    void getDriveStatus().then((st) => {
      if (!active) return;
      if (st.error) {
        setDriveError(`Could not check Google Drive status (${st.error}).`);
      }
      setDriveConnected(st.connected);
      if (st.connected) {
        setDriveLoading(true);
        void listDriveFiles({ pageSize: 15 }).then((res) => {
          if (!active) return;
          setDriveLoading(false);
          if (res.ok) setDriveFiles(res.files);
          else setDriveError(res.error ?? 'Could not list Google Drive files.');
        });
      }
    });
    return () => {
      active = false;
    };
  }, [pdfPaneOpen]);

  // Flush pending note edits on unmount, pagehide, and visibilitychange
  useEffect(() => {
    const handleFlush = () => flushPendingSave();
    const handleVis = () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    };
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVis);
    return () => {
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVis);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  useEffect(() => {
    if (!selectedNote) return;
    setSelectedNoteId(selectedNote.id);
    setConfirmDelete(false);
    noteDirtyRef.current = false;
    let active = true;
    void Promise.all([
      getNoteById(selectedNote.id),
      getDraft(`note:${selectedNote.id}:title`),
      getDraft(`note:${selectedNote.id}:body`),
    ]).then(([fullNote, tDraft, bDraft]) => {
      if (!active || noteDirtyRef.current) return;
      const base = fullNote ?? selectedNote;
      const noteTime = new Date(base.updatedAt).getTime();
      const useTitleDraft =
        tDraft && new Date(tDraft.updatedAt).getTime() > noteTime ? tDraft.content : base.title;
      const useBodyDraft =
        bDraft && new Date(bDraft.updatedAt).getTime() > noteTime ? bDraft.content : base.bodyMd;
      setDraftTitle(useTitleDraft);
      setDraftFolder(base.folder || 'General');
      setDraftBody(useBodyDraft);
      setSaveState('saved');
    });
    return () => {
      active = false;
    };
  }, [selectedNote?.id]);

  const scheduleAutoSave = (note: Note, nextTitle: string, nextFolder: string, nextBody: string) => {
    noteDirtyRef.current = true;
    setSaveState('saving');
    const commit = () => {
      onSaveNote(note, {
        title: nextTitle.trim() || 'Untitled note',
        folder: nextFolder.trim() || 'General',
        bodyMd: nextBody,
      });
      void clearDraft(`note:${note.id}:title`);
      void clearDraft(`note:${note.id}:body`);
      setSaveState('saved');
    };
    pendingFlushRef.current = commit;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      pendingFlushRef.current = null;
      commit();
    }, 650);
  };

  const folders = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const n of markdownNotes) set.add(n.folder || 'General');
    return Array.from(set);
  }, [markdownNotes]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return markdownNotes.filter((n) => {
      if (folderFilter !== 'All' && n.folder !== folderFilter) return false;
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.bodyMd.toLowerCase().includes(q);
    });
  }, [markdownNotes, search, folderFilter]);

  const handleSelectNote = (id: string, mode: 'push' | 'replace' = 'push') => {
    if (id === selectedNote?.id) return;
    flushPendingSave();
    setSelectedNoteId(id);
    prevInitialNoteIdRef.current = id;
    onSelectNote?.(id, mode);
  };

  const handleLocalPdfSelect = (file: File | undefined) => {
    if (!file) return;
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(URL.createObjectURL(file));
    setPdfFilename(file.name);
    setActiveDriveFile(null);
    setDriveError(null);
  };

  const handleLoadDrivePdf = async (e: React.FormEvent) => {
    e.preventDefault();
    setDriveError(null);
    setDriveLoading(true);
    const res = await listDriveFiles({ query: driveQuery.trim() || undefined, pageSize: 15 });
    setDriveLoading(false);
    if (!res.ok) {
      setDriveError(res.error ?? 'Could not search Google Drive.');
      return;
    }
    setDriveFiles(res.files);
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Desktop slim note list */}
      <aside
        className="w-[232px] shrink-0 hidden sm:flex flex-col h-full"
        style={{ borderRight: '1px solid var(--t-line)', backgroundColor: 'var(--t-sidebar)' }}
      >
        <div className="p-3 space-y-2" style={{ borderBottom: '1px solid var(--t-line)' }}>
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex-1 h-7 px-2 rounded-[6px] flex items-center gap-1.5 text-xs"
              style={{ backgroundColor: 'var(--t-surface)' }}
            >
              <Search size={12} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes..."
                aria-label="Search notes"
                className="bg-transparent w-full"
                style={{ color: 'var(--t-ink-1)' }}
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                flushPendingSave();
                const createdId = await onCreateNote(
                  'Untitled note',
                  folderFilter === 'All' ? 'General' : folderFilter
                );
                if (typeof createdId === 'string') {
                  setSelectedNoteId(createdId);
                  prevInitialNoteIdRef.current = createdId;
                  onSelectNote?.(createdId, 'push');
                }
              }}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              title="New note"
              aria-label="New note"
            >
              <Plus size={14} strokeWidth={1.75} />
            </button>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto subtle-scroll pb-0.5">
            {folders.map((folder) => (
              <button
                key={folder}
                type="button"
                onClick={() => setFolderFilter(folder)}
                className="px-2 py-0.5 rounded text-[11px] whitespace-nowrap cursor-pointer"
                style={{
                  backgroundColor: folderFilter === folder ? 'var(--t-active)' : 'transparent',
                  color: folderFilter === folder ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                }}
              >
                {folder}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto subtle-scroll p-2 space-y-0.5">
          {filteredNotes.length === 0 ? (
            <div className="px-2 py-6 text-xs" style={{ color: 'var(--t-ink-3)' }}>
              No notes yet.
            </div>
          ) : (
            filteredNotes.map((note) => {
              const active = note.id === selectedNote?.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => handleSelectNote(note.id)}
                  className="w-full px-2.5 py-2 rounded-[6px] text-left row-hover cursor-pointer"
                  style={{ backgroundColor: active ? 'var(--t-active)' : 'transparent' }}
                >
                  <div
                    className="text-[13px] truncate"
                    style={{
                      color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                      fontWeight: active ? 500 : 400,
                    }}
                  >
                    {note.title}
                  </div>
                  <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--t-ink-3)' }}>
                    {note.folder} · {formatRelativeTime(note.updatedAt)}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="p-2.5" style={{ borderTop: '1px solid var(--t-line)' }}>
          <button
            type="button"
            onClick={onExportJson}
            className="w-full h-7 px-2 rounded-[6px] flex items-center justify-center gap-1.5 text-xs row-hover cursor-pointer"
            style={{ color: 'var(--t-ink-3)' }}
          >
            <Download size={12} strokeWidth={1.5} />
            <span>Export for Obsidian</span>
          </button>
        </div>
      </aside>

      {/* Craft-inspired centered borderless ~68ch writing sheet */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-y-auto subtle-scroll">
        <div className="px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
            {/* Mobile note switcher */}
            <div className="flex sm:hidden items-center gap-1.5">
              {markdownNotes.length > 0 && (
                <Select
                  value={selectedNote?.id ?? ''}
                  onChange={(nextId) => handleSelectNote(nextId)}
                  options={markdownNotes.map((n) => ({ value: n.id, label: n.title }))}
                  ariaLabel="Select note"
                  size="sm"
                  className="max-w-[176px]"
                />
              )}
              <button
                type="button"
                onClick={async () => {
                  flushPendingSave();
                  const createdId = await onCreateNote('Untitled note', 'General');
                  if (typeof createdId === 'string') {
                    setSelectedNoteId(createdId);
                    prevInitialNoteIdRef.current = createdId;
                    onSelectNote?.(createdId, 'push');
                  }
                }}
                className="h-7 w-7 rounded-[6px] flex items-center justify-center cursor-pointer"
                style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                aria-label="New note"
              >
                <Plus size={13} strokeWidth={1.75} />
              </button>
            </div>

            {selectedNote && (
              <div className="hidden sm:flex items-center gap-2">
                <input
                  type="text"
                  value={draftFolder}
                  onChange={(e) => {
                    setDraftFolder(e.target.value);
                    scheduleAutoSave(selectedNote, draftTitle, e.target.value, draftBody);
                  }}
                  className="bg-transparent w-24 text-xs"
                  style={{ color: 'var(--t-ink-2)' }}
                  aria-label="Note folder"
                />
                <span>·</span>
                <span className="font-mono-num">
                  {saveState === 'saving' ? 'Saving...' : `Saved ${formatRelativeTime(selectedNote.updatedAt)}`}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {selectedNote && (
              <>
                <button
                  type="button"
                  onClick={() => setPreviewMode((p) => !p)}
                  className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                  style={{
                    backgroundColor: previewMode ? 'var(--t-active)' : 'var(--t-surface)',
                    color: previewMode ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  }}
                >
                  {previewMode ? <Pencil size={12} strokeWidth={1.5} /> : <Eye size={12} strokeWidth={1.5} />}
                  <span>{previewMode ? 'Edit' : 'Preview'}</span>
                </button>

                {confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => {
                      flushPendingSave();
                      const fallback = markdownNotes.find((n) => n.id !== selectedNote.id)?.id ?? null;
                      onDeleteNote(selectedNote);
                      setConfirmDelete(false);
                      prevInitialNoteIdRef.current = fallback;
                      setSelectedNoteId(fallback ?? '');
                      onSelectNote?.(fallback, 'replace');
                    }}
                    className="h-7 px-2.5 rounded-[6px] text-xs font-medium cursor-pointer"
                    style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                  >
                    Confirm delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="h-7 px-2 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer"
                    style={{ color: 'var(--t-ink-3)' }}
                    title="Delete note"
                    aria-label="Delete note"
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setPdfPaneOpen((o) => !o)}
              className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
              style={{
                backgroundColor: pdfPaneOpen ? 'var(--t-active)' : 'var(--t-surface)',
                color: pdfPaneOpen ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
              }}
              aria-label="Toggle PDF viewer"
            >
              <PanelRight size={13} strokeWidth={1.5} />
              <span className="hidden sm:inline">PDF viewer</span>
            </button>
          </div>
        </div>

        {selectedNote ? (
          <article className="w-full max-w-[68ch] mx-auto px-5 md:px-10 py-6 space-y-5 flex-1">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => {
                setDraftTitle(e.target.value);
                void saveDraftStrict(`note:${selectedNote.id}:title`, e.target.value);
                scheduleAutoSave(selectedNote, e.target.value, draftFolder, draftBody);
              }}
              placeholder="Note title"
              className="w-full bg-transparent text-[24px] font-semibold tracking-[-0.02em]"
              style={{ color: 'var(--t-ink-1)' }}
              aria-label="Note title"
            />

            {previewMode ? (
              <SafeMarkdownPreview text={draftBody} />
            ) : (
              <textarea
                value={draftBody}
                onChange={(e) => {
                  setDraftBody(e.target.value);
                  void saveDraftStrict(`note:${selectedNote.id}:body`, e.target.value);
                  scheduleAutoSave(selectedNote, draftTitle, draftFolder, e.target.value);
                }}
                placeholder="Start writing in Markdown…"
                rows={20}
                className="w-full bg-transparent text-[15px] leading-[1.7] resize-none"
                style={{ color: 'var(--t-ink-1)' }}
                aria-label="Note body"
              />
            )}
          </article>
        ) : !notesLoaded && initialNoteId ? (
          <div className="flex-1 min-w-0 flex items-center justify-center p-6 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            Loading note...
          </div>
        ) : (
          <div className="flex-1 min-w-0 flex flex-col items-center justify-center p-6 text-center space-y-3">
            <FileText size={22} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
            <div className="text-sm font-medium">No note selected</div>
            <button
              type="button"
              onClick={async () => {
                const createdId = await onCreateNote('Untitled note', 'General');
                if (typeof createdId === 'string') {
                  setSelectedNoteId(createdId);
                  prevInitialNoteIdRef.current = createdId;
                  onSelectNote?.(createdId, 'push');
                }
              }}
              className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              Create first note
            </button>
          </div>
        )}
      </div>

      {/* Optional Slide-Over PDF Viewer Pane */}
      {pdfPaneOpen && (
        <aside
          className="fixed inset-0 z-[1050] sm:static sm:z-auto w-full sm:w-[360px] xl:w-[440px] shrink-0 flex flex-col h-[100dvh] sm:h-full p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4 space-y-3"
          style={{
            backgroundColor: 'var(--t-sidebar)',
            borderLeft: '1px solid var(--t-line)',
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-mono-num truncate" style={{ color: 'var(--t-ink-2)' }}>
              {pdfFilename || 'PDF viewer'}
            </span>
            <div className="flex items-center gap-1.5">
              <label
                className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs cursor-pointer row-hover"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              >
                <Upload size={12} strokeWidth={1.5} />
                <span>Open PDF</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => handleLocalPdfSelect(e.target.files?.[0])}
                />
              </label>
              {activeDriveFile && (
                <button
                  type="button"
                  onClick={() => {
                    setFullViewerFile(activeDriveFile);
                    onFileChange?.(
                      {
                        id: activeDriveFile.id,
                        name: activeDriveFile.name,
                        mimeType: activeDriveFile.mimeType,
                        folderPath: activeDriveFile.folderPath,
                      },
                      'push'
                    );
                  }}
                  className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                  style={{ color: 'var(--t-accent)' }}
                  title="Expand, annotate, or view history"
                  aria-label="Open in full viewer"
                >
                  <Maximize2 size={13} strokeWidth={1.5} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setPdfPaneOpen(false)}
                className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
                aria-label="Close PDF pane"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {driveConnected && (
            <div className="space-y-2">
              <form onSubmit={(e) => void handleLoadDrivePdf(e)} className="flex gap-1.5">
                <input
                  type="text"
                  value={driveQuery}
                  onChange={(e) => setDriveQuery(e.target.value)}
                  placeholder="Search Google Drive…"
                  className="flex-1 min-w-0 h-7 px-2.5 rounded-[6px] text-xs"
                  style={{
                    backgroundColor: 'var(--t-surface)',
                    color: 'var(--t-ink-1)',
                    border: '1px solid var(--t-line)',
                  }}
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-[6px] text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  {driveLoading ? '…' : 'Search'}
                </button>
              </form>
              {driveFiles.length > 0 && !pdfBlobUrl && (
                <div
                  className="max-h-36 overflow-y-auto subtle-scroll rounded-[6px] divide-y text-xs"
                  style={{ border: '1px solid var(--t-line)' }}
                >
                  {driveFiles
                    .filter(
                      (f) =>
                        f.mimeType === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
                    )
                    .slice(0, 8)
                    .map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          if (pdfBlobUrl && pdfBlobUrl.startsWith('blob:')) {
                            URL.revokeObjectURL(pdfBlobUrl);
                          }
                          setPdfBlobUrl(
                            f.modifiedTime
                              ? `${getDriveFileContentUrl(f.id)}?v=${encodeURIComponent(f.modifiedTime)}`
                              : getDriveFileContentUrl(f.id)
                          );
                          setPdfFilename(f.name);
                          setActiveDriveFile({
                            id: f.id,
                            name: f.name,
                            mimeType: f.mimeType,
                            sizeBytes: Number(f.size ?? 0),
                            modifiedTime: f.modifiedTime,
                            webViewLink: f.webViewLink,
                          });
                          setDriveError(null);
                        }}
                        className="w-full px-2.5 py-1.5 text-left truncate row-hover cursor-pointer"
                        style={{ color: 'var(--t-ink-1)' }}
                      >
                        {f.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {driveError && (
            <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
              {driveError}
            </div>
          )}

          {pdfBlobUrl ? (
            <div
              className="flex-1 min-h-0 w-full rounded-[8px] overflow-hidden"
              style={{ border: '1px solid var(--t-line)', backgroundColor: 'var(--t-bg)' }}
            >
              <Suspense
                fallback={
                  <div
                    className="h-full flex items-center justify-center text-xs font-mono-num"
                    style={{ color: 'var(--t-ink-3)' }}
                  >
                    Loading PDF reader...
                  </div>
                }
              >
                <PdfReader
                  src={pdfBlobUrl}
                  title={pdfFilename || 'PDF document'}
                  downloadUrl={
                    activeDriveFile
                      ? `${getDriveFileContentUrl(activeDriveFile.id)}?download=1&name=${encodeURIComponent(activeDriveFile.name)}`
                      : pdfBlobUrl
                  }
                  webViewLink={activeDriveFile?.webViewLink}
                  onFallbackDrivePreview={
                    activeDriveFile
                      ? () => {
                          setFullViewerFile(activeDriveFile);
                          onFileChange?.(
                            {
                              id: activeDriveFile.id,
                              name: activeDriveFile.name,
                              mimeType: activeDriveFile.mimeType,
                              folderPath: activeDriveFile.folderPath,
                            },
                            'push'
                          );
                        }
                      : undefined
                  }
                  onError={(msg) => setDriveError(msg)}
                />
              </Suspense>
            </div>
          ) : (
            <label
              className="flex-1 rounded-[8px] flex flex-col items-center justify-center p-8 text-center gap-2.5 cursor-pointer row-hover"
              style={{ border: '1px dashed var(--t-line-strong)', color: 'var(--t-ink-3)' }}
            >
              <Upload size={18} strokeWidth={1.5} />
              <div className="text-xs font-medium" style={{ color: 'var(--t-ink-2)' }}>
                Drop or select a PDF to read beside your note
              </div>
              <div className="text-[11px]">Streams smoothly on desktop and mobile.</div>
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => handleLocalPdfSelect(e.target.files?.[0])}
              />
            </label>
          )}
        </aside>
      )}

      {fullViewerFile && (
        <Suspense fallback={null}>
          <UniversalFileViewer
            file={fullViewerFile}
            onNotify={onNotify}
            onClose={() => {
              setFullViewerFile(null);
              onFileChange?.(null, 'replace');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
