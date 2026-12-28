import { useEffect, useState } from 'react';
import { Download, FileText, Plus, Save, Upload } from 'lucide-react';
import type { Note } from '@triage/shared';
import { clearDraft, getDraft, saveDraftStrict } from '../db/dexie.ts';

interface NotesPdfViewProps {
  notes: Note[];
  onSaveNote: (note: Note, patch: Partial<Note>) => void;
  onCreateNote: (title: string, folder: string) => void;
  onExportJson: () => void;
}

export function NotesPdfView({
  notes,
  onSaveNote,
  onCreateNote,
  onExportJson,
}: NotesPdfViewProps) {
  const activeNotes = notes.filter((n) => !n.deletedAt);
  const [selectedNoteId, setSelectedNoteId] = useState<string>(activeNotes[0]?.id ?? '');
  const selectedNote =
    activeNotes.find((n) => n.id === selectedNoteId) ?? activeNotes[0] ?? null;

  const [draftTitle, setDraftTitle] = useState(selectedNote?.title ?? '');
  const [draftBody, setDraftBody] = useState(selectedNote?.bodyMd ?? '');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('MAIT-Sem4-Datesheet.pdf');
  const [savedNotice, setSavedNotice] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);

  useEffect(() => {
    if (!selectedNote) return;
    let active = true;
    setSelectedNoteId(selectedNote.id);
    void Promise.all([
      getDraft(`note:${selectedNote.id}:title`),
      getDraft(`note:${selectedNote.id}:body`),
    ]).then(([tDraft, bDraft]) => {
      if (!active) return;
      const hasDraft = Boolean(
        (tDraft && tDraft.content !== selectedNote.title) ||
          (bDraft && bDraft.content !== selectedNote.bodyMd)
      );
      setDraftTitle(tDraft?.content ?? selectedNote.title);
      setDraftBody(bDraft?.content ?? selectedNote.bodyMd);
      setDraftRestored(hasDraft);
    });
    return () => {
      active = false;
    };
  }, [selectedNote?.id]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const handleLocalPdfSelect = (file: File | undefined) => {
    if (!file) return;
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    const url = URL.createObjectURL(file);
    setPdfBlobUrl(url);
    setPdfFilename(file.name);
  };

  const handleSave = () => {
    if (!selectedNote) return;
    onSaveNote(selectedNote, {
      title: draftTitle.trim() || selectedNote.title,
      bodyMd: draftBody,
    });
    void clearDraft(`note:${selectedNote.id}:title`);
    void clearDraft(`note:${selectedNote.id}:body`);
    setDraftRestored(false);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1600);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 min-h-[600px] h-full pb-24">
      {/* Calm ~68ch Markdown pane (NO Heptabase cramped whiteboard stages!) */}
      <article
        className="p-6 md:p-8 space-y-5 overflow-y-auto subtle-scroll"
        style={{ borderRight: '1px solid var(--t-line)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 overflow-x-auto">
            {activeNotes.map((note) => {
              const active = note.id === selectedNote?.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => setSelectedNoteId(note.id)}
                  className="h-7 px-2.5 rounded-[7px] text-xs whitespace-nowrap ease-triage transition-colors cursor-pointer"
                  style={{
                    background: active ? 'var(--t-accent-soft)' : 'var(--t-surface)',
                    border: `1px solid ${active ? 'var(--t-accent-border)' : 'var(--t-line)'}`,
                    color: active ? 'var(--t-accent-text)' : 'var(--t-ink-2)',
                  }}
                >
                  {note.title.slice(0, 26)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onCreateNote('Untitled note', 'General')}
              className="h-7 px-2 rounded-[7px] flex items-center gap-1 text-xs cursor-pointer"
              style={{
                border: '1px solid var(--t-line-strong)',
                color: 'var(--t-ink-3)',
              }}
            >
              <Plus size={12} strokeWidth={1.5} />
              <span>New</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onExportJson}
            className="h-7 px-2.5 rounded-[7px] flex items-center gap-1.5 text-xs font-mono-num cursor-pointer"
            style={{
              border: '1px solid var(--t-line-strong)',
              background: 'var(--t-surface)',
              color: 'var(--t-ink-2)',
            }}
            title="Export JSON for scripts/export-obsidian.mjs"
          >
            <Download size={12} strokeWidth={1.5} />
            <span>Obsidian JSON</span>
          </button>
        </div>

        {selectedNote ? (
          <div className="space-y-4 max-w-[68ch]">
            <div
              className="flex items-center justify-between text-xs font-mono-num"
              style={{ color: 'var(--t-ink-3)' }}
            >
              <span>
                Triage/{selectedNote.folder}/{selectedNote.id.slice(0, 8)}.md
              </span>
              <span>v{selectedNote.version} · strict draft</span>
            </div>

            <input
              type="text"
              value={draftTitle}
              onChange={(e) => {
                setDraftTitle(e.target.value);
                void saveDraftStrict(`note:${selectedNote.id}:title`, e.target.value);
              }}
              className="w-full bg-transparent text-[20px] font-medium tracking-[-0.015em] focus:outline-none"
              style={{ color: 'var(--t-ink-1)' }}
              aria-label="Note title"
            />

            <textarea
              value={draftBody}
              onChange={(e) => {
                setDraftBody(e.target.value);
                void saveDraftStrict(`note:${selectedNote.id}:body`, e.target.value);
              }}
              rows={12}
              className="w-full rounded-[8px] p-3.5 text-[14px] leading-relaxed resize-y focus:outline-none"
              style={{
                background: 'var(--t-surface)',
                border: '1px solid var(--t-line-strong)',
                color: 'var(--t-ink-1)',
              }}
              aria-label="Note Markdown body"
            />

            <div className="flex items-center justify-between">
              <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                {savedNotice
                  ? 'Queued in strict outbox'
                  : draftRestored
                    ? 'Recovered unsaved draft from strict IDB'
                    : 'Autosaved to strict drafts'}
              </span>
              <button
                type="button"
                onClick={handleSave}
                className="h-8 px-3.5 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--t-accent)',
                  color: 'var(--t-accent-ink)',
                }}
              >
                <Save size={13} strokeWidth={1.5} />
                <span>Save note</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="py-12 text-sm" style={{ color: 'var(--t-ink-3)' }}>
            Create a note to start writing.
          </div>
        )}
      </article>

      {/* Split native PDF / Document viewer pane */}
      <div className="p-6 flex flex-col gap-4">
        <div
          className="flex items-center justify-between gap-2 text-xs font-mono-num"
          style={{ color: 'var(--t-ink-3)' }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <FileText size={13} strokeWidth={1.5} />
            <span className="truncate">{pdfFilename}</span>
          </span>
          <label
            className="h-7 px-2.5 rounded-[7px] flex items-center gap-1.5 cursor-pointer shrink-0"
            style={{
              border: '1px solid var(--t-line-strong)',
              background: 'var(--t-surface)',
              color: 'var(--t-ink-2)',
            }}
          >
            <Upload size={12} strokeWidth={1.5} />
            <span>Open local PDF</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => handleLocalPdfSelect(e.target.files?.[0])}
            />
          </label>
        </div>

        {pdfBlobUrl ? (
          <iframe
            src={pdfBlobUrl}
            title={pdfFilename}
            className="flex-1 min-h-[480px] w-full rounded-[10px]"
            style={{ border: '1px solid var(--t-line-strong)', background: '#faf9f6' }}
          />
        ) : (
          <div
            className="flex-1 rounded-[10px] p-6 space-y-4 overflow-hidden"
            style={{
              backgroundColor: 'rgba(250, 249, 246, 0.96)',
              color: '#1b1a18',
              border: '1px solid rgba(255,255,255,0.22)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.24)',
            }}
          >
            <div
              className="pb-3 flex items-center justify-between text-xs"
              style={{ borderBottom: '1px solid #ddd8ce', color: '#5c584f' }}
            >
              <span>Maharaja Agrasen Institute of Technology</span>
              <span className="font-mono-num">Ref: 2026/CSE/04</span>
            </div>
            <div className="text-[15px] font-medium">Revised Mid-Term Schedule — B.Tech CSE</div>
            <div className="space-y-2 text-xs font-mono-num">
              <div className="flex justify-between py-2" style={{ borderBottom: '1px solid #e9e4da' }}>
                <span>CIC-209 · Discrete Mathematics</span>
                <span>06 Jan · 09:30</span>
              </div>
              <div className="flex justify-between py-2" style={{ borderBottom: '1px solid #e9e4da' }}>
                <span>CIC-211 · Data Structures Lab</span>
                <span>08 Jan · 11:00</span>
              </div>
              <div
                className="flex justify-between py-2 px-2 rounded-[4px]"
                style={{ background: 'rgba(135,94,26,0.12)' }}
              >
                <span>Update · Room 402 (Block 4)</span>
                <span>Verified diff</span>
              </div>
            </div>
            <div className="pt-4 text-xs leading-relaxed" style={{ color: '#6b675e' }}>
              Google Drive PDFs load directly into the browser native viewer via Blob URLs with
              in-memory Bearer auth and a 50 MB Cache API cap. Open any local PDF above to preview
              immediately.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
