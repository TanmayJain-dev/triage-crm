import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ClipboardPaste,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  GitCompare,
  ListPlus,
  Loader2,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime, safeExternalUrl } from '@triage/shared';
import type { Bucket, Capture, Item } from '@triage/shared';
import type { OutboxRecord, PendingBlobRecord, RejectedOpRecord } from '../db/dexie.ts';
import { LIST_EXIT, SNAP_SPRING } from '../lib/motion.ts';
import { ConflictCard } from './ConflictCard.tsx';
import type { ConflictCardState, ConflictResolution } from './ConflictCard.tsx';

interface AttentionViewProps {
  items: Item[];
  captures: Capture[];
  pendingBlobs: PendingBlobRecord[];
  rejectedOps: RejectedOpRecord[];
  stalledOps: OutboxRecord[];
  selectedId: string | null;
  debugMode: boolean;
  resolvingConflicts: Record<string, ConflictCardState>;
  bulkProgress: { done: number; total: number } | null;
  onSelect: (id: string) => void;
  onToggleDone: (item: Item) => void;
  onResolveConflict: (conflictItem: Item, resolution: ConflictResolution) => void;
  onBulkResolveConflicts: (conflictItems: Item[], resolution: ConflictResolution) => void;
  onQuickPasteCapture: (rawText: string) => void;
  onConvertCaptureToItem: (capture: Capture) => void;
  onConvertCaptureToNote: (capture: Capture) => void;
  onDismissCapture: (capture: Capture) => void;
  onDeletePendingBlob: (id: string) => void;
  onOpenAiWithText: (text: string) => void;
  onOpenSettings: () => void;
  onSimulateConflict: () => void;
}

const CHANNEL_LABELS: Record<Capture['channel'], string> = {
  telegram: 'Telegram',
  gmail: 'Gmail',
  pwa_share: 'Share',
  web_drop: 'Web',
  paste: 'Paste',
  manual: 'Manual',
};

function dotColor(bucket: Bucket): string {
  if (bucket === 'academic') return 'var(--t-dot-acad)';
  if (bucket === 'project') return 'var(--t-dot-eng)';
  if (bucket === 'career') return 'var(--t-dot-career)';
  return 'var(--t-dot-notice)';
}

function formatDue(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export function AttentionView({
  items,
  captures,
  pendingBlobs,
  rejectedOps,
  stalledOps,
  selectedId,
  debugMode,
  resolvingConflicts,
  bulkProgress,
  onSelect,
  onToggleDone,
  onResolveConflict,
  onBulkResolveConflicts,
  onQuickPasteCapture,
  onConvertCaptureToItem,
  onConvertCaptureToNote,
  onDismissCapture,
  onDeletePendingBlob,
  onOpenAiWithText,
  onOpenSettings,
  onSimulateConflict,
}: AttentionViewProps) {
  const [pasteText, setPasteText] = useState('');
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);

  const activeItems = items.filter((i) => !i.deletedAt && i.status !== 'archived');
  const conflicts = activeItems.filter((i) => i.kind === 'conflict_review' && i.status !== 'done');
  const inboxItems = activeItems.filter(
    (i) => i.kind !== 'conflict_review' && i.status === 'inbox'
  );
  const inboxCaptures = captures.filter((c) => !c.deletedAt && c.triageState === 'inbox');

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    onQuickPasteCapture(pasteText.trim());
    setPasteText('');
  };

  const openBlob = (blobRec: PendingBlobRecord, download: boolean) => {
    const blob = new Blob([blobRec.buffer], { type: blobRec.mimeType });
    const url = URL.createObjectURL(blob);
    if (download) {
      const a = document.createElement('a');
      a.href = url;
      a.download = blobRec.name;
      a.click();
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
  };

  return (
    <div className="max-w-[920px] mx-auto px-5 md:px-8 py-6 space-y-7">
      {/* Alert strip for rejected or stalled sync changes */}
      {(rejectedOps.length > 0 || stalledOps.length > 0) && (
        <div
          className="rounded-[8px] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
          style={{
            backgroundColor: 'var(--t-elevated)',
            border: '1px solid var(--t-line-strong)',
          }}
        >
          <span className="flex items-center gap-2">
            <AlertTriangle size={14} strokeWidth={1.5} style={{ color: 'var(--t-warn)' }} />
            <span>
              {rejectedOps.length > 0
                ? `${rejectedOps.length} change${rejectedOps.length === 1 ? '' : 's'} could not sync`
                : `${stalledOps.length} change${stalledOps.length === 1 ? '' : 's'} paused after retries`}
            </span>
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-7 px-2.5 rounded-[6px] text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
          >
            Review in Settings
          </button>
        </div>
      )}

      {/* Quick paste-to-capture box */}
      <form
        onSubmit={handlePasteSubmit}
        className="space-y-2 pb-5"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center justify-between text-xs" style={{ color: 'var(--t-ink-3)' }}>
          <span className="flex items-center gap-1.5">
            <ClipboardPaste size={13} strokeWidth={1.5} />
            <span>Paste a notice, message, or link into Inbox</span>
          </span>
          {debugMode && (
            <button
              type="button"
              onClick={onSimulateConflict}
              className="flex items-center gap-1.5 text-xs row-hover px-2 py-1 rounded cursor-pointer"
              style={{ color: 'var(--t-ink-3)' }}
            >
              <GitCompare size={12} strokeWidth={1.5} />
              <span>Simulate conflict</span>
            </button>
          )}
        </div>
        <textarea
          rows={2}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && pasteText.trim()) {
              e.preventDefault();
              onQuickPasteCapture(pasteText.trim());
              setPasteText('');
            }
          }}
          placeholder="Paste circular text, email snippet, or quick note..."
          className="w-full rounded-[7px] px-3 py-2 text-[13px] leading-relaxed resize-none"
          style={{
            backgroundColor: 'var(--t-surface)',
            color: 'var(--t-ink-1)',
            border: '1px solid var(--t-line)',
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
            Ctrl+Enter to save
          </span>
          <div className="flex items-center gap-2">
            {pasteText.trim() && (
              <button
                type="button"
                onClick={() => onOpenAiWithText(pasteText.trim())}
                className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-2)' }}
              >
                <Terminal size={12} strokeWidth={1.5} />
                <span>Preview with AI</span>
              </button>
            )}
            <button
              type="submit"
              disabled={!pasteText.trim()}
              className="h-7 px-3 rounded-[6px] text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              Add to inbox
            </button>
          </div>
        </div>
      </form>

      {/* Sync Conflicts First */}
      <AnimatePresence initial={false}>
        {conflicts.length > 0 && (
          <motion.section
            key="conflicts-section"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={SNAP_SPRING}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium" style={{ color: 'var(--t-accent)' }}>
                Sync conflicts ({conflicts.length})
              </div>

              {bulkProgress ? (
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-mono-num"
                  style={{ color: 'var(--t-ink-2)' }}
                >
                  <Loader2 size={12} strokeWidth={1.75} className="animate-spin" style={{ color: 'var(--t-accent)' }} />
                  <span>
                    Resolving {bulkProgress.done} of {bulkProgress.total}…
                  </span>
                </span>
              ) : conflicts.length >= 2 ? (
                confirmBulkOpen ? (
                  <div className="flex items-center gap-1.5 text-xs">
                    <span style={{ color: 'var(--t-ink-2)' }}>Keep latest on all {conflicts.length}?</span>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmBulkOpen(false);
                        onBulkResolveConflicts(conflicts, 'keep_server');
                      }}
                      className="h-7 px-2.5 rounded-[6px] font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                    >
                      Keep all latest
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkOpen(false)}
                      className="h-7 px-2 rounded-[6px] row-hover cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkOpen(true)}
                    className="h-7 px-2.5 rounded-[6px] text-xs row-hover cursor-pointer"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                      border: '1px solid var(--t-line)',
                    }}
                  >
                    Resolve all ({conflicts.length})
                  </button>
                )
              ) : null}
            </div>

            <div className="space-y-3">
              <AnimatePresence mode="popLayout" initial={false}>
                {conflicts.map((conflict) => (
                  <ConflictCard
                    key={conflict.id}
                    item={conflict}
                    state={resolvingConflicts[conflict.id]}
                    onResolve={(res) => onResolveConflict(conflict, res)}
                  />
                ))}
              </AnimatePresence>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Pending Shared Files (pendingBlobs) */}
      {pendingBlobs.length > 0 && (
        <section className="space-y-1">
          <div className="text-xs font-medium px-2 pb-1.5" style={{ color: 'var(--t-ink-3)' }}>
            Shared files ({pendingBlobs.length})
          </div>
          <div style={{ borderTop: '1px solid var(--t-line)' }}>
            <AnimatePresence mode="popLayout" initial={false}>
              {pendingBlobs.map((blob) => (
                <motion.div
                  key={blob.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={LIST_EXIT}
                  transition={SNAP_SPRING}
                  className="px-2 py-2.5 flex items-center justify-between gap-3 text-xs"
                  style={{ borderBottom: '1px solid var(--t-line)' }}
                >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText size={14} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] truncate">{blob.name}</div>
                    <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      {Math.max(1, Math.round(blob.sizeBytes / 1024))} KB · {formatRelativeTime(blob.createdAt)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openBlob(blob, false)}
                    className="h-7 px-2 rounded-[6px] row-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => openBlob(blob, true)}
                    className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                    style={{ color: 'var(--t-ink-2)' }}
                    title="Download file"
                    aria-label="Download file"
                  >
                    <Download size={13} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePendingBlob(blob.id)}
                    className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                    style={{ color: 'var(--t-danger)' }}
                    title="Remove file"
                    aria-label="Remove file"
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                  </button>
                </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Incoming Captures with Full Lifecycle */}
      {inboxCaptures.length > 0 && (
        <section className="space-y-1">
          <div className="text-xs font-medium px-2 pb-1.5" style={{ color: 'var(--t-ink-3)' }}>
            Incoming captures ({inboxCaptures.length})
          </div>
          <div style={{ borderTop: '1px solid var(--t-line)' }}>
            <AnimatePresence mode="popLayout" initial={false}>
              {inboxCaptures.map((cap) => {
                const safeLink = safeExternalUrl(cap.sourceUrl);
                return (
                  <motion.div
                    key={cap.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={LIST_EXIT}
                    transition={SNAP_SPRING}
                    className="px-2 py-3 space-y-2.5"
                    style={{ borderBottom: '1px solid var(--t-line)' }}
                  >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        <span
                          className="px-1.5 py-0.5 rounded"
                          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                        >
                          {CHANNEL_LABELS[cap.channel]}
                        </span>
                        <span>{formatRelativeTime(cap.updatedAt)}</span>
                        {safeLink && (
                          <a
                            href={safeLink}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 hover:underline"
                            style={{ color: 'var(--t-ink-2)' }}
                          >
                            <span>Source</span>
                            <ExternalLink size={10} strokeWidth={1.5} />
                          </a>
                        )}
                      </div>
                      <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {(cap.rawText ?? '').slice(0, 320)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onConvertCaptureToItem(cap)}
                      className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                      style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                    >
                      <ListPlus size={12} strokeWidth={1.5} />
                      <span>Convert to item</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onConvertCaptureToNote(cap)}
                      className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                      style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                    >
                      <FilePlus2 size={12} strokeWidth={1.5} />
                      <span>Convert to note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAiWithText(cap.rawText ?? '')}
                      className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                      style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                    >
                      <Terminal size={12} strokeWidth={1.5} />
                      <span>Propose with AI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissCapture(cap)}
                      className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer ml-auto"
                      style={{ color: 'var(--t-ink-3)' }}
                      title="Dismiss capture"
                    >
                      <X size={12} strokeWidth={1.5} />
                      <span>Dismiss</span>
                    </button>
                  </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Inbox Items */}
      <section className="space-y-1">
        <div className="text-xs font-medium px-2 pb-1.5" style={{ color: 'var(--t-ink-3)' }}>
          Inbox items ({inboxItems.length})
        </div>

        {inboxItems.length === 0 ? (
          <div className="py-10 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
            Inbox zero. New captures and high-priority notices will appear here.
          </div>
        ) : (
          <div style={{ borderTop: '1px solid var(--t-line)' }}>
            <AnimatePresence mode="popLayout" initial={false}>
              {inboxItems.map((item) => {
                const selected = item.id === selectedId;
                const isDone = item.status === 'done';
                return (
                  <motion.div
                    key={item.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={LIST_EXIT}
                    transition={SNAP_SPRING}
                    onClick={() => onSelect(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(item.id);
                      }
                    }}
                    className="w-full px-2 py-2.5 flex items-center justify-between gap-4 text-left row-hover cursor-pointer"
                    style={{
                      borderBottom: '1px solid var(--t-line)',
                      backgroundColor: selected ? 'var(--t-active)' : 'transparent',
                    }}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDone(item);
                        }}
                        className="mt-0.5 shrink-0 cursor-pointer"
                        style={{ color: isDone ? 'var(--t-ok)' : 'var(--t-ink-3)' }}
                        aria-label={isDone ? 'Mark as incomplete' : 'Mark as complete'}
                      >
                      {isDone ? (
                        <CheckCircle2 size={16} strokeWidth={1.5} />
                      ) : (
                        <Circle size={16} strokeWidth={1.5} />
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="text-[14px] leading-snug">{item.title}</div>
                      {item.bodyMd && (
                        <div className="text-xs truncate mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                          {item.bodyMd}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: dotColor(item.bucket) }}
                    />
                    <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      {formatDue(item.dueAt)}
                    </span>
                  </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </section>
    </div>
  );
}
