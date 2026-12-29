import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  PanelRight,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { isCanvasNote } from '@triage/shared';
import type { Note } from '@triage/shared';
import { clearDraft, getDraft, saveDraftStrict } from '../db/dexie.ts';
import { fetchDriveFileBlobUrl, hasValidDriveToken } from '../lib/drive.ts';

interface NotesPdfViewProps {
  notes: Note[];
  initialNoteId?: string | null;
  onSaveNote: (note: Note, patch: Partial<Note>) => void;
  onCreateNote: (title: string, folder: string) => Promise<string | void> | void;
  onDeleteNote: (note: Note) => void;
  onExportJson: () => void;
}

export function NotesPdfView({
  notes,
  initialNoteId,
  onSaveNote,
  onCreateNote,
  onDeleteNote,
  onExportJson,
}: NotesPdfViewProps) {
  const markdownNotes = useMemo(
    () => notes.filter((n) => !n.deletedAt && !isCanvasNote(n)),
    [notes]
  );

  const [selectedNoteId, setSelectedNoteId] = useState<string>(
    initialNoteId || markdownNotes[0]?.id || ''
  );
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<string>('All');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftFolder, setDraftFolder] = useState('General');
  const [draftBody, setDraftBody] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const [pdfPaneOpen, setPdfPaneOpen] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('');
  const [driveFileIdInput, setDriveFileIdInput] = useState('');
  const [driveError, setDriveError] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialNoteId && markdownNotes.some((n) => n.id === initialNoteId)) {
      setSelectedNoteId(initialNoteId);
    }
  }, [initialNoteId, markdownNotes]);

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

  const selectedNote =
    markdownNotes.find((n) => n.id === selectedNoteId) ?? filteredNotes[0] ?? null;

  useEffect(() => {
    if (!selectedNote) return;
    setSelectedNoteId(selectedNote.id);
    let active = true;
    void Promise.all([
      getDraft(`note:${selectedNote.id}:title`),
      getDraft(`note:${selectedNote.id}:body`),
    ]).then(([tDraft, bDraft]) => {
      if (!active) return;
      const noteTime = new Date(selectedNote.updatedAt).getTime();
      const useTitleDraft =
        tDraft && new Date(tDraft.updatedAt).getTime() > noteTime ? tDraft.content : selectedNote.title;
      const useBodyDraft =
        bDraft && new Date(bDraft.updatedAt).getTime() > noteTime ? bDraft.content : selectedNote.bodyMd;
      setDraftTitle(useTitleDraft);
      setDraftFolder(selectedNote.folder || 'General');
      setDraftBody(useBodyDraft);
      setSaveState('saved');
    });
    return () => {
      active = false;
    };
  }, [selectedNote?.id]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [pdfBlobUrl]);

  const scheduleAutoSave = (note: Note, nextTitle: string, nextFolder: string, nextBody: string) => {
    setSaveState('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      onSaveNote(note, {
        title: nextTitle.trim() || 'Untitled note',
        folder: nextFolder.trim() || 'General',
        bodyMd: nextBody,
      });
      void clearDraft(`note:${note.id}:title`);
      void clearDraft(`note:${note.id}:body`);
      setSaveState('saved');
    }, 650);
  };

  const handleLocalPdfSelect = (file: File | undefined) => {
    if (!file) return;
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(URL.createObjectURL(file));
    setPdfFilename(file.name);
    setDriveError(null);
  };

  const handleLoadDrivePdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driveFileIdInput.trim()) return;
    setDriveError(null);
    try {
      const res = await fetchDriveFileBlobUrl(driveFileIdInput.trim(), new Date().toISOString());
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(res.blobUrl);
      setPdfFilename(`Drive PDF (${driveFileIdInput.trim().slice(0, 12)})`);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to fetch Drive PDF');
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Slim left note list — ZERO thick horizontal tab bar */}
      <aside
        className="w-[230px] shrink-0 hidden sm:flex flex-col h-full"
        style={{ borderRight: '1px solid var(--t-line)' }}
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
                placeholder="Filter notes..."
                className="bg-transparent w-full focus:outline-none"
                style={{ color: 'var(--t-ink-1)' }}
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                const createdId = await onCreateNote('Untitled note', folderFilter === 'All' ? 'General' : folderFilter);
                if (typeof createdId === 'string') setSelectedNoteId(createdId);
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
                  onClick={() => setSelectedNoteId(note.id)}
                  className="w-full px-2.5 py-2 rounded-[6px] text-left row-hover cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--t-active)' : 'transparent',
                  }}
                >
                  <div
                    className="text-[13px] truncate"
                    style={{ color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)', fontWeight: active ? 500 : 400 }}
                  >
                    {note.title}
                  </div>
                  <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                    {note.folder} · v{note.version}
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
            className="w-full h-7 px-2 rounded-[6px] flex items-center justify-center gap-1.5 text-xs font-mono-num row-hover cursor-pointer"
            style={{ color: 'var(--t-ink-3)' }}
          >
            <Download size={12} strokeWidth={1.5} />
            <span>Export Obsidian JSON</span>
          </button>
        </div>
      </aside>

      {/* Craft-inspired centered borderless ~68ch writing sheet */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-y-auto subtle-scroll">
        <div className="px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            {selectedNote && (
              <>
                <input
                  type="text"
                  value={draftFolder}
                  onChange={(e) => {
                    setDraftFolder(e.target.value);
                    scheduleAutoSave(selectedNote, draftTitle, e.target.value, draftBody);
                  }}
                  className="bg-transparent w-24 focus:outline-none"
                  style={{ color: 'var(--t-ink-2)' }}
                  aria-label="Note folder"
                />
                <span>·</span>
                <span>{saveState === 'saving' ? 'Saving...' : `Saved v${selectedNote.version}`}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {selectedNote && (
              <button
                type="button"
                onClick={() => onDeleteNote(selectedNote)}
                className="h-7 px-2 rounded-[6px] flex items-center gap-1 text-xs row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
                title="Delete note"
              >
                <Trash2 size={13} strokeWidth={1.5} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setPdfPaneOpen((o) => !o)}
              className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
              style={{
                backgroundColor: pdfPaneOpen ? 'var(--t-active)' : 'var(--t-surface)',
                color: pdfPaneOpen ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
              }}
            >
              <PanelRight size={13} strokeWidth={1.5} />
              <span>PDF viewer</span>
            </button>
          </div>
        </div>

        {selectedNote ? (
          <article className="w-full max-w-[68ch] mx-auto px-6 md:px-10 py-6 space-y-5 flex-1">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => {
                setDraftTitle(e.target.value);
                void saveDraftStrict(`note:${selectedNote.id}:title`, e.target.value);
                scheduleAutoSave(selectedNote, e.target.value, draftFolder, draftBody);
              }}
              placeholder="Note title"
              className="w-full bg-transparent text-[24px] font-medium tracking-[-0.02em] focus:outline-none"
              style={{ color: 'var(--t-ink-1)' }}
              aria-label="Note title"
            />

            <textarea
              value={draftBody}
              onChange={(e) => {
                setDraftBody(e.target.value);
                void saveDraftStrict(`note:${selectedNote.id}:body`, e.target.value);
                scheduleAutoSave(selectedNote, draftTitle, draftFolder, e.target.value);
              }}
              placeholder="Start writing in Markdown…"
              rows={20}
              className="w-full bg-transparent text-[15px] leading-[1.7] resize-none focus:outline-none"
              style={{ color: 'var(--t-ink-1)' }}
              aria-label="Note body"
            />
          </article>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <FileText size={22} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
            <div className="text-sm font-medium">No note selected</div>
            <button
              type="button"
              onClick={() => void onCreateNote('Untitled note', 'General')}
              className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              Create first note
            </button>
          </div>
        )}
      </div>

      {/* Optional Slide-Over PDF Viewer Pane (clean dropzone, NO fake white card!) */}
      {pdfPaneOpen && (
        <aside
          className="w-full sm:w-[440px] shrink-0 flex flex-col h-full p-4 space-y-3"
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

          {hasValidDriveToken() && (
            <form onSubmit={(e) => void handleLoadDrivePdf(e)} className="flex gap-1.5">
              <input
                type="text"
                value={driveFileIdInput}
                onChange={(e) => setDriveFileIdInput(e.target.value)}
                placeholder="Google Drive file ID"
                className="flex-1 h-7 px-2.5 rounded-[6px] text-xs font-mono-num focus:outline-none"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              />
              <button
                type="submit"
                className="h-7 px-2.5 rounded-[6px] text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              >
                Fetch
              </button>
            </form>
          )}

          {driveError && (
            <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
              {driveError}
            </div>
          )}

          {pdfBlobUrl ? (
            <iframe
              src={pdfBlobUrl}
              title={pdfFilename}
              className="flex-1 w-full rounded-[8px]"
              style={{ border: '1px solid var(--t-line)', backgroundColor: '#ffffff' }}
            />
          ) : (
            <label
              className="flex-1 rounded-[8px] flex flex-col items-center justify-center p-8 text-center gap-2.5 cursor-pointer row-hover"
              style={{ border: '1px dashed var(--t-line-strong)', color: 'var(--t-ink-3)' }}
            >
              <Upload size={18} strokeWidth={1.5} />
              <div className="text-xs font-medium" style={{ color: 'var(--t-ink-2)' }}>
                Drop or select a PDF to read beside your note
              </div>
              <div className="text-[11px]">
                Uses native browser PDF rendering via Blob URLs (zero pdf.js overhead).
              </div>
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
    </div>
  );
}
